import { VehicleState } from './vehiclePhysics';

export interface EngineAudioTargets {
  rpmNorm: number;
  baseFreq: number;
  filterCutoff: number;
  exhaustBarkFreq: number;
  engineVol: number;
  screamVol: number;
  turboBoost: number;
  turboFreq: number;
  turboVol: number;
  windVol: number;
  screechVol: number;
  screechFreq: number;
  triggerBlowOff: boolean;
  triggerOverrun: boolean;
  triggerLandingStrength: number;
}

/**
 * Pure deterministic DSP target calculation for the McLaren P1 GTR twin-turbo V8 synth
 * (unit-tested in node:test without requiring a browser AudioContext).
 */
export function computeEngineAudioTargets(
  st: Pick<
    VehicleState,
    | 'rpm'
    | 'speedKmh'
    | 'isDrifting'
    | 'driftAngle'
    | 'driftIntensity'
    | 'isAirborne'
    | 'lastEvent'
    | 'lastLandingImpact'
    | 'mach'
  >,
  throttle: number,
  prevThrottle: number,
  prevBoost: number,
  dt = 1 / 60
): EngineAudioTargets {
  const clampedThrottle = Math.max(0, Math.min(1, throttle));
  const rpmNorm = Math.max(0, Math.min(1, (st.rpm - 1100) / 7700));

  // Cross-plane/flat-plane 3.8L V8 firing fundamental (42 Hz idle rumble -> 238 Hz 8800 RPM wail)
  const baseFreq = 42 + rpmNorm * 196;
  const filterCutoff = 340 + rpmNorm * 2200 + clampedThrottle * 1150;
  const exhaustBarkFreq = 220 + rpmNorm * 580 + clampedThrottle * 140;
  const engineVol = 0.28 + clampedThrottle * 0.3 + rpmNorm * 0.2;
  const screamVol = Math.max(0, (rpmNorm - 0.36) / 0.64) * (0.16 + clampedThrottle * 0.24);

  // Twin-turbo boost pressure builds under throttle + RPM, dumps rapidly on lift
  const targetBoost = clampedThrottle * (0.25 + rpmNorm * 0.75);
  const boostRate = targetBoost > prevBoost ? 3.8 : 7.5;
  const turboBoost = prevBoost + (targetBoost - prevBoost) * Math.min(1, boostRate * dt);
  const speedNorm = Math.min(1, Math.log1p(Math.max(0, st.speedKmh) / 180) / Math.log1p(123480 / 180));
  const turboFreq = 1350 + turboBoost * 2450 + speedNorm * 1900;
  const turboVol = turboBoost * 0.065 + speedNorm * 0.055;

  // Off-throttle blow-off valve flutter & exhaust overrun crackles
  const liftedThrottle = prevThrottle > 0.42 && clampedThrottle < 0.14;
  const triggerBlowOff = liftedThrottle && prevBoost > 0.34 && st.rpm > 3200;
  const triggerOverrun = liftedThrottle && st.rpm > 4100 && st.speedKmh > 45;

  // Aerodynamic wind rush above 75 km/h
  const windRatio = Math.max(0, Math.min(1, (st.speedKmh - 75) / 280));
  const windVol = windRatio * windRatio * 0.16;

  // Dual-band tire screech (muted cleanly while airborne!)
  const driftPower =
    !st.isAirborne && (st.isDrifting || st.driftIntensity > 0.2)
      ? Math.min(1, Math.max(Math.abs(st.driftAngle) * 2.35, st.driftIntensity))
      : 0;
  const screechVol = driftPower * 0.18;
  const screechFreq = 1120 + Math.min(1, st.speedKmh / 240) * 680;

  const triggerLandingStrength =
    st.lastEvent === 'landing' ? Math.max(0.25, Math.min(1.0, st.lastLandingImpact || 0.55)) : 0;

  return {
    rpmNorm,
    baseFreq,
    filterCutoff,
    exhaustBarkFreq,
    engineVol,
    screamVol,
    turboBoost,
    turboFreq,
    turboVol,
    windVol,
    screechVol,
    screechFreq,
    triggerBlowOff,
    triggerOverrun,
    triggerLandingStrength,
  };
}

function createExhaustSaturationCurve(amount = 18): Float32Array<ArrayBuffer> {
  const samples = 1024;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    // Warm asymmetric tube/exhaust harmonic saturation (rich even+odd V8 harmonics without harsh buzz)
    curve[i] = Math.tanh((x + 0.08 * x * x) * (1 + amount * 0.14));
  }
  return curve;
}

function createCannonOverdriveCurve(amount = 35): Float32Array<ArrayBuffer> {
  const samples = 1024;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  const deg = Math.PI / 180;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = ((3 + amount) * x * 20 * deg) / (Math.PI + amount * Math.abs(x));
  }
  return curve;
}

/**
 * Procedural Web Audio synthesizer for the McLaren P1 GTR:
 * - 4-oscillator 3.8L twin-turbo V8 (sub-bass rumble + dual detuned banks + flat-plane screamer)
 * - Warm asymmetric WaveShaper exhaust saturation + dual-formant dynamic filter
 * - Twin-turbo spool + off-throttle blow-off valve flutter + overrun exhaust crackles
 * - Dual-band drift tire screech + high-speed aerodynamic wind rush
 * - DCT upshift pop, downshift blip, coilover jump landing thud, sonic boom & collision impact
 */
export class EngineAudioSynth {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private subOsc: OscillatorNode | null = null;
  private engineOsc1: OscillatorNode | null = null;
  private engineOsc2: OscillatorNode | null = null;
  private screamOsc: OscillatorNode | null = null;
  private screamGain: GainNode | null = null;
  private hybridOsc: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private barkFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;
  private hybridGain: GainNode | null = null;
  private screechGain: GainNode | null = null;
  private screechFilter: BiquadFilterNode | null = null;
  private screechHiFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private screechSrc: AudioBufferSourceNode | null = null;
  private windSrc: AudioBufferSourceNode | null = null;
  private jetRoarSrc: AudioBufferSourceNode | null = null;
  private jetRoarGain: GainNode | null = null;
  private jetRoarFilter: BiquadFilterNode | null = null;
  private jetTurbineOsc: OscillatorNode | null = null;
  private jetTurbineGain: GainNode | null = null;
  private cannonInput: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private brownNoiseBuffer: AudioBuffer | null = null;
  private boostHoldSec = 0;

  private enabled = true;
  private initialized = false;
  private userGestureUnlocked = false;
  private prevGear = 1;
  private prevThrottle = 0;
  private turboBoost = 0;
  private wasSupersonic = false;
  private lastBlowOffTime = -10;
  private lastOverrunTime = -10;
  private lastLandingTime = -10;
  private lastSplashTime = -10;

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(next: boolean): void {
    this.enabled = next;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(next ? 0.44 : 0, this.ctx.currentTime, 0.04);
    }
  }

  public toggle(): boolean {
    this.userGestureUnlocked = true;
    this.setEnabled(!this.enabled);
    if (this.enabled) {
      this.ensureStarted();
    }
    return this.enabled;
  }

  public unlockFromGesture(): void {
    this.userGestureUnlocked = true;
    this.ensureStarted();
  }

  public ensureStarted(): void {
    if (!this.enabled || !this.userGestureUnlocked) return;
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    if (!this.initialized) {
      try {
        const ctx = new AudioCtx();
        this.ctx = ctx;

        // Master bus with studio DynamicsCompressor so V8 roar, shifts & landings hit hard without clipping
        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.value = -12;
        compressor.knee.value = 14;
        compressor.ratio.value = 4.5;
        compressor.attack.value = 0.004;
        compressor.release.value = 0.14;
        compressor.connect(ctx.destination);

        const master = ctx.createGain();
        master.gain.value = 0.44;
        master.connect(compressor);
        this.masterGain = master;

        // Warm exhaust saturation shaper + dual-stage formant filter
        const shaper = ctx.createWaveShaper();
        shaper.curve = createExhaustSaturationCurve(18);
        shaper.oversample = '2x';

        const bark = ctx.createBiquadFilter();
        bark.type = 'peaking';
        bark.frequency.value = 320;
        bark.Q.value = 1.8;
        bark.gain.value = 6.5;

        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 420;
        filter.Q.value = 2.6;

        const engGain = ctx.createGain();
        engGain.gain.value = 0.001;

        // 1. Sub-harmonic V8 exhaust rumble
        const subOsc = ctx.createOscillator();
        subOsc.type = 'triangle';
        subOsc.frequency.value = 26;
        const subGain = ctx.createGain();
        subGain.gain.value = 0.65;
        subOsc.connect(subGain);
        subGain.connect(shaper);

        // 2. Dual slightly-detuned V8 cylinder banks
        const osc1 = ctx.createOscillator();
        osc1.type = 'sawtooth';
        osc1.frequency.value = 52;
        const osc1Gain = ctx.createGain();
        osc1Gain.gain.value = 0.55;
        osc1.connect(osc1Gain);
        osc1Gain.connect(shaper);

        const osc2 = ctx.createOscillator();
        osc2.type = 'sawtooth';
        osc2.frequency.value = 52.6;
        const osc2Gain = ctx.createGain();
        osc2Gain.gain.value = 0.48;
        osc2.connect(osc2Gain);
        osc2Gain.connect(shaper);

        // 3. High-RPM flat-plane screamer upper harmonic
        const scrOsc = ctx.createOscillator();
        scrOsc.type = 'sawtooth';
        scrOsc.frequency.value = 104;
        const scrGain = ctx.createGain();
        scrGain.gain.value = 0.02;
        scrOsc.connect(scrGain);
        scrGain.connect(shaper);

        shaper.connect(bark);
        bark.connect(filter);
        filter.connect(engGain);
        engGain.connect(master);

        // 4. Twin-turbo spool + IPAS electric whine
        const hybOsc = ctx.createOscillator();
        hybOsc.type = 'sine';
        hybOsc.frequency.value = 1450;
        const hybGain = ctx.createGain();
        hybGain.gain.value = 0.001;
        hybOsc.connect(hybGain);
        hybGain.connect(master);

        // Shared white noise buffer for tire screech & blow-off flutter
        const bufSize = Math.floor(ctx.sampleRate * 2.0);
        const noiseBuf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
        const data = noiseBuf.getChannelData(0);
        for (let i = 0; i < bufSize; i++) {
          data[i] = Math.random() * 2 - 1;
        }
        this.noiseBuffer = noiseBuf;

        // Rich brown noise buffer for chest-thumping exhaust cannon blasts & continuous rocket jet afterburner roar (zero tinny hiss!)
        const brownBuf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
        const bData = brownBuf.getChannelData(0);
        let lastOut = 0.0;
        for (let i = 0; i < bufSize; i++) {
          const white = Math.random() * 2 - 1;
          lastOut = (lastOut + 0.035 * white) / 1.035;
          bData[i] = Math.max(-1, Math.min(1, lastOut * 3.8));
        }
        this.brownNoiseBuffer = brownBuf;

        // Heavy Sub-Bass Exhaust Cannon Bus: WaveShaperNode (amount = 35) -> DynamicsCompressorNode + 35ms acoustic slapback tail
        const cannonIn = ctx.createGain();
        cannonIn.gain.value = 1.0;
        const cannonShaper = ctx.createWaveShaper();
        cannonShaper.curve = createCannonOverdriveCurve(35);
        cannonShaper.oversample = '2x';
        const cannonComp = ctx.createDynamicsCompressor();
        cannonComp.threshold.value = -14;
        cannonComp.knee.value = 10;
        cannonComp.ratio.value = 6.5;
        cannonComp.attack.value = 0.002;
        cannonComp.release.value = 0.12;

        const slapDelay = ctx.createDelay(0.1);
        slapDelay.delayTime.value = 0.035;
        const slapFilter = ctx.createBiquadFilter();
        slapFilter.type = 'lowpass';
        slapFilter.frequency.value = 540;
        const slapGain = ctx.createGain();
        slapGain.gain.value = 0.28;

        cannonIn.connect(cannonShaper);
        cannonShaper.connect(cannonComp);
        cannonShaper.connect(slapDelay);
        slapDelay.connect(slapFilter);
        slapFilter.connect(slapGain);
        slapGain.connect(cannonComp);
        cannonComp.connect(master);

        // Continuous Shift Rocket Jet Afterburner Roar (380 Hz low-passed brown noise + 1800 -> 3200 Hz turbo turbine whistle)
        const jetRoarSrc = ctx.createBufferSource();
        jetRoarSrc.buffer = brownBuf;
        jetRoarSrc.loop = true;
        const jetFilter = ctx.createBiquadFilter();
        jetFilter.type = 'lowpass';
        jetFilter.frequency.value = 380;
        jetFilter.Q.value = 1.1;
        const jetGain = ctx.createGain();
        jetGain.gain.value = 0;
        jetRoarSrc.connect(jetFilter);
        jetFilter.connect(jetGain);
        jetGain.connect(master);

        const jetTurbine = ctx.createOscillator();
        jetTurbine.type = 'sine';
        jetTurbine.frequency.value = 1800;
        const jetTurbineGain = ctx.createGain();
        jetTurbineGain.gain.value = 0;
        jetTurbine.connect(jetTurbineGain);
        jetTurbineGain.connect(master);

        // Dual-band tire screech
        const screechSrc = ctx.createBufferSource();
        screechSrc.buffer = noiseBuf;
        screechSrc.loop = true;

        const scFilter = ctx.createBiquadFilter();
        scFilter.type = 'bandpass';
        scFilter.frequency.value = 1280;
        scFilter.Q.value = 6.2;

        const scHiFilter = ctx.createBiquadFilter();
        scHiFilter.type = 'bandpass';
        scHiFilter.frequency.value = 2480;
        scHiFilter.Q.value = 7.5;

        const scGain = ctx.createGain();
        scGain.gain.value = 0;
        screechSrc.connect(scFilter);
        screechSrc.connect(scHiFilter);
        scFilter.connect(scGain);
        scHiFilter.connect(scGain);
        scGain.connect(master);

        // High-speed aerodynamic wind rush
        const windSrc = ctx.createBufferSource();
        windSrc.buffer = noiseBuf;
        windSrc.loop = true;
        const wFilter = ctx.createBiquadFilter();
        wFilter.type = 'lowpass';
        wFilter.frequency.value = 620;
        wFilter.Q.value = 0.8;
        const wGain = ctx.createGain();
        wGain.gain.value = 0;
        windSrc.connect(wFilter);
        wFilter.connect(wGain);
        wGain.connect(master);

        subOsc.start();
        osc1.start();
        osc2.start();
        scrOsc.start();
        hybOsc.start();
        screechSrc.start();
        windSrc.start();
        jetRoarSrc.start();
        jetTurbine.start();

        this.subOsc = subOsc;
        this.engineOsc1 = osc1;
        this.engineOsc2 = osc2;
        this.screamOsc = scrOsc;
        this.screamGain = scrGain;
        this.hybridOsc = hybOsc;
        this.engineFilter = filter;
        this.barkFilter = bark;
        this.engineGain = engGain;
        this.hybridGain = hybGain;
        this.screechFilter = scFilter;
        this.screechHiFilter = scHiFilter;
        this.screechGain = scGain;
        this.windFilter = wFilter;
        this.windGain = wGain;
        this.screechSrc = screechSrc;
        this.windSrc = windSrc;
        this.jetRoarSrc = jetRoarSrc;
        this.jetRoarFilter = jetFilter;
        this.jetRoarGain = jetGain;
        this.jetTurbineOsc = jetTurbine;
        this.jetTurbineGain = jetTurbineGain;
        this.cannonInput = cannonIn;
        this.initialized = true;
      } catch {
        // AudioContext blocked or unavailable in headless environment
      }
    }

    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  public update(st: VehicleState, throttle: number, active: boolean, dt = 1 / 60): void {
    const safeDt = Math.max(0.001, Math.min(0.1, dt));
    const targets = computeEngineAudioTargets(st, throttle, this.prevThrottle, this.turboBoost, safeDt);
    this.turboBoost = targets.turboBoost;
    this.prevThrottle = throttle;

    if (!active || !this.enabled) {
      this.prevGear = st.gear;
      this.wasSupersonic = st.mach >= 1.0;
    }

    if (
      !this.initialized ||
      !this.ctx ||
      !this.subOsc ||
      !this.engineOsc1 ||
      !this.engineOsc2 ||
      !this.screamOsc ||
      !this.screamGain ||
      !this.engineFilter ||
      !this.barkFilter ||
      !this.engineGain ||
      !this.hybridOsc ||
      !this.hybridGain ||
      !this.screechGain ||
      !this.screechFilter ||
      !this.screechHiFilter ||
      !this.windGain ||
      !this.windFilter
    ) {
      return;
    }

    const now = this.ctx.currentTime;
    if (!active || !this.enabled) {
      this.engineGain.gain.setTargetAtTime(0, now, 0.06);
      this.hybridGain.gain.setTargetAtTime(0, now, 0.06);
      this.screechGain.gain.setTargetAtTime(0, now, 0.05);
      this.windGain.gain.setTargetAtTime(0, now, 0.06);
      this.jetRoarGain?.gain.setTargetAtTime(0, now, 0.05);
      this.jetTurbineGain?.gain.setTargetAtTime(0, now, 0.05);
      this.boostHoldSec = 0;
      return;
    }

    // Smooth V8 firing harmonics + flat-plane upper scream
    this.subOsc.frequency.setTargetAtTime(targets.baseFreq * 0.5, now, 0.025);
    this.engineOsc1.frequency.setTargetAtTime(targets.baseFreq, now, 0.025);
    this.engineOsc2.frequency.setTargetAtTime(targets.baseFreq * 1.012, now, 0.025);
    this.screamOsc.frequency.setTargetAtTime(targets.baseFreq * 2.005, now, 0.025);
    this.screamGain.gain.setTargetAtTime(targets.screamVol, now, 0.035);

    this.engineFilter.frequency.setTargetAtTime(targets.filterCutoff, now, 0.035);
    this.barkFilter.frequency.setTargetAtTime(targets.exhaustBarkFreq, now, 0.04);
    this.engineGain.gain.setTargetAtTime(targets.engineVol, now, 0.035);

    // Twin-turbo spool + IPAS hybrid whine
    this.hybridOsc.frequency.setTargetAtTime(targets.turboFreq, now, 0.04);
    this.hybridGain.gain.setTargetAtTime(targets.turboVol, now, 0.05);

    // Continuous Shift Rocket Jet Afterburner Roar (380 Hz brown-noise rumble + rising 1800 -> 3200 Hz turbine whistle!)
    if (st.boostActive) {
      this.boostHoldSec = Math.min(3.0, this.boostHoldSec + safeDt);
      const spoolNorm = Math.min(1.0, this.boostHoldSec / 1.45);
      this.jetRoarFilter?.frequency.setTargetAtTime(380 + spoolNorm * 60, now, 0.06);
      this.jetRoarGain?.gain.setTargetAtTime(0.42, now, 0.04);
      this.jetTurbineOsc?.frequency.setTargetAtTime(1800 + spoolNorm * 1400, now, 0.06);
      this.jetTurbineGain?.gain.setTargetAtTime(0.085, now, 0.05);
    } else {
      this.boostHoldSec = Math.max(0, this.boostHoldSec - safeDt * 2.5);
      this.jetRoarGain?.gain.setTargetAtTime(0, now, 0.07);
      this.jetTurbineGain?.gain.setTargetAtTime(0, now, 0.07);
    }

    // Dual-band drift tire screech
    this.screechFilter.frequency.setTargetAtTime(targets.screechFreq, now, 0.04);
    this.screechHiFilter.frequency.setTargetAtTime(targets.screechFreq * 1.88, now, 0.04);
    this.screechGain.gain.setTargetAtTime(targets.screechVol, now, 0.035);

    // High-speed aerodynamic wind rush
    this.windFilter.frequency.setTargetAtTime(380 + Math.min(1800, st.speedKmh * 4.5), now, 0.06);
    this.windGain.gain.setTargetAtTime(targets.windVol, now, 0.06);

    // DCT upshift exhaust crack & downshift blip
    if (st.gear > this.prevGear && st.gear > 0 && st.speedKmh > 45) {
      this.triggerShiftPop(1.0);
    } else if (st.gear < this.prevGear && st.gear >= 1 && st.speedKmh > 40) {
      this.triggerShiftPop(0.65);
    }
    this.prevGear = st.gear;

    // Off-throttle twin-turbo blow-off valve flutter ("pssh-tu-tu-tu")
    if (targets.triggerBlowOff && now - this.lastBlowOffTime > 0.45) {
      this.lastBlowOffTime = now;
      this.triggerTurboBlowOff(this.turboBoost);
    }

    // Exhaust overrun burbles / crackles on high-RPM throttle lift
    if (targets.triggerOverrun && now - this.lastOverrunTime > 0.65) {
      this.lastOverrunTime = now;
      this.triggerOverrunCrackles();
    }

    // Heavy coilover suspension thud on jump/crest touchdown
    if (targets.triggerLandingStrength > 0 && now - this.lastLandingTime > 0.28) {
      this.lastLandingTime = now;
      this.triggerLandingThud(targets.triggerLandingStrength);
    }

    // Deep sub-bass sonic boom thump when punching through Mach 1.0
    const isSupersonic = st.mach >= 1.0;
    if (isSupersonic && !this.wasSupersonic) {
      this.triggerSonicBoom();
    }
    this.wasSupersonic = isSupersonic;

    if (st.lastEvent === 'barrier' || st.lastEvent === 'traffic') {
      this.triggerCollisionImpact(st.lastEvent === 'traffic' ? 1.0 : 0.65);
    }

    if (st.lastEvent === 'splash' && now - this.lastSplashTime > 0.45) {
      this.lastSplashTime = now;
      this.playWaterSplash(Math.max(0.45, Math.min(1.2, st.waterSplashImpulse || 0.75)));
    }
  }

  /**
   * Heavy Sub-Bass Supra Shotgun / Anti-Lag Cannon Bang:
   *  - Layer 1: Triangle + Sine oscillators sweeping 130 Hz -> 32 Hz over 0.13s at high gain (0.9)
   *  - Layer 2: Brown-noise burst through BiquadFilterNode lowpass sweeping 950 Hz -> 160 Hz over 0.14s (zero hiss above 1200 Hz!)
   *  - Layer 3: Driven hard through WaveShaperNode overdrive (amount = 35) -> DynamicsCompressorNode + 35ms acoustic slapback tail!
   */
  public playExhaustCannonBang(intensity = 1.0): void {
    if (!this.ctx || !this.cannonInput || !this.enabled) return;
    const now = this.ctx.currentTime;
    const amp = Math.max(0.35, Math.min(1.25, intensity));
    const pitchJitter = 0.92 + Math.random() * 0.16;

    // 1. Sub-Bass Cannon Thump (Triangle + Sine: 130 Hz -> 32 Hz over 0.13s at high gain 0.9)
    const subSine = this.ctx.createOscillator();
    const subTri = this.ctx.createOscillator();
    const subG = this.ctx.createGain();
    subSine.type = 'sine';
    subTri.type = 'triangle';
    subSine.frequency.setValueAtTime(130 * pitchJitter, now);
    subSine.frequency.exponentialRampToValueAtTime(32, now + 0.13);
    subTri.frequency.setValueAtTime(130 * pitchJitter, now);
    subTri.frequency.exponentialRampToValueAtTime(32, now + 0.13);

    subG.gain.setValueAtTime(0.9 * amp, now);
    subG.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

    subSine.connect(subG);
    subTri.connect(subG);
    subG.connect(this.cannonInput);
    subSine.start(now);
    subTri.start(now);
    subSine.stop(now + 0.15);
    subTri.stop(now + 0.15);

    // 2. Explosive Muzzle Blast (Low-pass brown noise sweeping 950 Hz -> 160 Hz over 0.14s, zero hiss above 1200 Hz)
    const buf = this.brownNoiseBuffer ?? this.noiseBuffer;
    if (buf) {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(950 * pitchJitter, now);
      lp.frequency.exponentialRampToValueAtTime(160, now + 0.14);
      lp.Q.value = 1.4;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.85 * amp, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.145);

      src.connect(lp);
      lp.connect(ng);
      ng.connect(this.cannonInput);
      src.start(now);
      src.stop(now + 0.16);
    }
  }

  /**
   * Deep water plunge ker-splash + whitewater spray + hot-exhaust steam hiss.
   */
  public playWaterSplash(intensity = 0.85): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || !this.enabled) return;
    const now = this.ctx.currentTime;
    const amp = Math.max(0.3, Math.min(1.25, intensity));

    // Low water displacement plunge
    const plunge = this.ctx.createBufferSource();
    plunge.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'bandpass';
    lp.frequency.setValueAtTime(340, now);
    lp.frequency.exponentialRampToValueAtTime(1150, now + 0.14);
    lp.frequency.exponentialRampToValueAtTime(280, now + 0.48);
    lp.Q.value = 0.9;
    const pg = this.ctx.createGain();
    pg.gain.setValueAtTime(0.01, now);
    pg.gain.linearRampToValueAtTime(0.42 * amp, now + 0.035);
    pg.gain.exponentialRampToValueAtTime(0.001, now + 0.52);
    plunge.connect(lp);
    lp.connect(pg);
    pg.connect(this.masterGain);
    plunge.start(now);
    plunge.stop(now + 0.55);

    // Hot titanium exhaust steam hiss
    const hiss = this.ctx.createBufferSource();
    hiss.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 3600;
    const hg = this.ctx.createGain();
    hg.gain.setValueAtTime(0.14 * amp, now + 0.04);
    hg.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
    hiss.connect(hp);
    hp.connect(hg);
    hg.connect(this.masterGain);
    hiss.start(now + 0.04);
    hiss.stop(now + 0.38);
  }

  /**
   * Subtle distant Night Festival firework sky thump & sparkle crackle.
   */
  public playDistantFireworkBurst(intensity = 0.65): void {
    if (!this.ctx || !this.masterGain || !this.enabled) return;
    const now = this.ctx.currentTime;
    const amp = Math.max(0.15, Math.min(0.85, intensity)) * 0.38;

    const thump = this.ctx.createOscillator();
    const tg = this.ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(74 + Math.random() * 14, now);
    thump.frequency.exponentialRampToValueAtTime(26, now + 0.24);
    tg.gain.setValueAtTime(amp, now);
    tg.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
    thump.connect(tg);
    tg.connect(this.masterGain);
    thump.start(now);
    thump.stop(now + 0.28);

    if (this.noiseBuffer) {
      const crackle = this.ctx.createBufferSource();
      crackle.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 2600 + Math.random() * 900;
      bp.Q.value = 2.4;
      const cg = this.ctx.createGain();
      cg.gain.setValueAtTime(0.001, now + 0.04);
      cg.gain.linearRampToValueAtTime(amp * 0.45, now + 0.08);
      cg.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
      crackle.connect(bp);
      bp.connect(cg);
      cg.connect(this.masterGain);
      crackle.start(now + 0.04);
      crackle.stop(now + 0.44);
    }
  }

  private triggerTurboBlowOff(strength: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || !this.enabled) return;
    const now = this.ctx.currentTime;
    const amp = Math.max(0.10, Math.min(0.28, strength * 0.28));
    // Crisp 4-pulse "stu-tu-tu-tu" compressor surge flutter
    for (let i = 0; i < 4; i++) {
      const start = now + i * 0.056;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(3400 - i * 440, start);
      bp.Q.value = 5.4;
      const g = this.ctx.createGain();
      const pulseAmp = amp * (1 - i * 0.20);
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(pulseAmp, start + 0.011);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.052);
      src.connect(bp);
      bp.connect(g);
      g.connect(this.masterGain);
      src.start(start);
      src.stop(start + 0.058);
    }
  }

  private triggerOverrunCrackles(): void {
    if (!this.ctx || !this.masterGain || !this.enabled) return;
    const now = this.ctx.currentTime;
    const delays = [0.04, 0.13, 0.24];
    for (let i = 0; i < delays.length; i++) {
      const t = now + delays[i];
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(125 + i * 18, t);
      osc.frequency.exponentialRampToValueAtTime(36, t + 0.055);
      g.gain.setValueAtTime(0.18 - i * 0.035, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.065);
    }
  }

  private triggerLandingThud(strength: number): void {
    if (!this.ctx || !this.masterGain || !this.enabled) return;
    const now = this.ctx.currentTime;
    // Heavy coilover suspension chassis slam
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(88 + strength * 28, now);
    osc.frequency.exponentialRampToValueAtTime(24, now + 0.22);
    g.gain.setValueAtTime(0.46 * strength, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.26);

    // Short tire slap noise transient on asphalt touchdown
    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 520;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.26 * strength, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      src.connect(lp);
      lp.connect(ng);
      ng.connect(this.masterGain);
      src.start(now);
      src.stop(now + 0.12);
    }
  }

  private triggerSonicBoom(): void {
    if (!this.ctx || !this.masterGain || !this.enabled) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(115, now);
    osc.frequency.exponentialRampToValueAtTime(24, now + 0.34);
    g.gain.setValueAtTime(0.48, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.38);
  }

  private triggerShiftPop(strength = 1.0): void {
    if (!this.ctx || !this.masterGain || !this.enabled) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(165, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.1);
    g.gain.setValueAtTime(0.32 * strength, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.12);
  }

  public triggerCollisionImpact(strength: number): void {
    if (!this.ctx || !this.masterGain || !this.enabled) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(95 + strength * 45, now);
    osc.frequency.exponentialRampToValueAtTime(28, now + 0.22);
    g.gain.setValueAtTime(0.36 * strength, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.24);
  }

  public dispose(): void {
    try {
      this.subOsc?.stop();
      this.engineOsc1?.stop();
      this.engineOsc2?.stop();
      this.screamOsc?.stop();
      this.hybridOsc?.stop();
      this.screechSrc?.stop();
      this.windSrc?.stop();
      this.jetRoarSrc?.stop();
      this.jetTurbineOsc?.stop();
      this.ctx?.close();
    } catch {
      // Ignore cleanup errors
    }
    this.screechSrc = null;
    this.windSrc = null;
    this.jetRoarSrc = null;
    this.jetTurbineOsc = null;
    this.cannonInput = null;
    this.ctx = null;
    this.initialized = false;
  }
}
