/**
 * Pure deterministic Forza Horizon-grade driving physics, camera feel & driving juice helpers.
 * Zero Three.js dependencies so every transfer curve is unit-tested with node:test.
 */

export interface ChassisTransferState {
  pitchRad: number;
  rollRad: number;
  heaveM: number;
  prevSpeedMs: number;
}

export interface MicroShakeOffset {
  x: number;
  y: number;
}

export interface ExhaustBackfireCheck {
  prevGear: number;
  currGear: number;
  prevThrottle: number;
  currThrottle: number;
  rpm: number;
  speedKmh: number;
  cooldownSec: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function wrapAngleRad(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

/**
 * Shortest-arc angular interpolation for smooth Forza spring-damped chase camera yaw.
 */
export function lerpAngleRad(current: number, target: number, alpha: number): number {
  const diff = wrapAngleRad(target - current);
  return wrapAngleRad(current + diff * clamp(alpha, 0, 1));
}

/**
 * Spring-damped chase yaw: lags gently behind car heading (default rate 7.5/s)
 * so rear-end slip angle shows up ~150ms early as a natural counter-steer cue.
 */
export function stepChaseYaw(
  cameraYaw: number,
  carYaw: number,
  dt: number,
  rate = 7.5
): number {
  const safeDt = clamp(dt, 0.001, 0.1);
  const alpha = 1 - Math.exp(-rate * safeDt);
  return lerpAngleRad(cameraYaw, carYaw, alpha);
}

/**
 * Forza-style speed-sensitive maximum steering angle (radians):
 * Scales from 32° (0.56 rad) at standstill down to 6° (0.10 rad) at 320 km/h
 * via Math.pow(speedRatio, 1.3), preventing high-speed snap spin-outs.
 */
export function computeSpeedSensitiveMaxSteer(
  speedKmh: number,
  sensitivity = 1.0,
  stabilityAssist = 0.5
): number {
  const speedRatio = clamp(Math.max(0, speedKmh) / 320, 0, 1);
  const baseMax = lerp(0.56, 0.10, Math.pow(speedRatio, 1.3));
  // Keep default (sensitivity=1.0, stabilityAssist=0.5) at exact 1.0x while letting Smooth/Sharp presets clearly diverge
  const assistCalm = 1.0 - (stabilityAssist - 0.5) * 0.42 * speedRatio;
  const sensScale = clamp(0.28 + sensitivity * 0.72, 0.45, 1.48);
  return clamp(baseMax * assistCalm * sensScale, 0.055, 0.64);
}

/**
 * Speed-scaled active rear wing aero downforce (Newtons equivalent):
 * downforce = 0.018 * speedKmh^2 modulated smoothly by live rear wing angle (-6° DRS .. +30° airbrake).
 */
export function computeWingAeroDownforce(speedKmh: number, wingAngleDeg: number): number {
  const s = Math.max(0, Math.min(speedKmh, 480));
  const base = 0.018 * s * s;
  // 8° standard cruise = 1.0x; -6° DRS = 0.78x; 14-30° corner/airbrake = up to 1.36x
  const wingFactor = clamp(0.86 + (wingAngleDeg / 28) * 0.48, 0.76, 1.38);
  return base * wingFactor;
}

/**
 * Forza-style lateral velocity damping coefficient (1/s):
 * Strong tracking resistance (8.5 on asphalt, 4.2 on dirt/sand/jungle) when gripping,
 * relaxing smoothly during intentional drifts/handbrake slides while remaining catchable.
 */
export function computeLateralGripDamping(
  surfaceType: 'asphalt' | 'dirt' | 'sand' | 'jungle',
  driftRequested: boolean,
  handbrake: boolean,
  isCounterSteering: boolean
): number {
  const baseGrip = surfaceType === 'asphalt' ? 8.5 : 4.2;
  if (handbrake) return baseGrip * 0.05;
  if (driftRequested) return baseGrip * (isCounterSteering ? 0.16 : 0.11);
  return baseGrip;
}

/**
 * Forza-style speed-driven FOV:
 * Smoothly widens chase camera FOV from 58° at 0 km/h up to 74° at 280 km/h
 * and surges to 80° during Shift Nitro/Boost thrust (plus subtle supersonic stretch).
 */
export function computeSpeedFov(speedKmh: number, mach = 0, boostActive = false): number {
  const s = Math.max(0, speedKmh);
  const norm = clamp(s / 280, 0, 1);
  const eased = norm * norm * (3 - 2 * norm);
  const baseRoadFov = 58 + eased * 16; // 58° at 0 km/h -> 74° at 280 km/h
  const boostBump = boostActive ? 6.0 : 0; // Surges to 80° under Shift Nitro/Boost
  const supersonicExtra = mach > 1.0 ? clamp((mach - 1.0) * 3.2, 0, 4.5) : 0;
  return clamp(baseRoadFov + boostBump + supersonicExtra, 58, 84.5);
}

/**
 * Computes chase camera drift velocity-vector swing (radians):
 * During a slide, smoothly swings the camera ~8°–14° toward the car's horizontal velocity
 * so the player looks down the road where they're sliding rather than rigidly locked behind the bumper.
 */
export function computeChaseDriftSwingRad(driftAngleRad: number, speedKmh: number): number {
  if (speedKmh < 30) return 0;
  const speedBlend = clamp((speedKmh - 30) / 70, 0, 1);
  // 8°..14° max (~0.14..0.245 rad) proportional to drift slip
  return clamp(-driftAngleRad * 0.42 * speedBlend, -0.245, 0.245);
}

/**
 * Continuous tire thermal build-up (0.0 -> 1.0):
 * Heats up over ~0.8s during high slip / wheelspin and cools down over ~1.5s when rolling straight
 * (cools rapidly when wading through water).
 */
export function stepTireHeat(
  currentHeat: number,
  absSlipRad: number,
  wheelspinIntensity: number,
  isAirborne: boolean,
  inWater: boolean,
  dt: number
): number {
  const safeDt = clamp(dt, 0.001, 0.1);
  if (inWater) {
    return clamp(currentHeat - safeDt / 0.35, 0, 1);
  }
  const slipDrive = isAirborne ? 0 : clamp((absSlipRad - 0.14) / 0.30, 0, 1);
  const heatDrive = Math.max(slipDrive, isAirborne ? 0 : clamp(wheelspinIntensity, 0, 1));
  if (heatDrive > 0.12) {
    // Heats from 0.0 -> 1.0 in ~0.8s under sustained high slip
    const rate = (1.0 / 0.8) * (0.45 + heatDrive * 0.65);
    return clamp(currentHeat + rate * safeDt, 0, 1);
  }
  // Cools from 1.0 -> 0.0 in ~1.5s when rolling straight
  return clamp(currentHeat - (1.0 / 1.5) * safeDt, 0, 1);
}

/**
 * Simcade Auto Counter-Steer Assist (Self-Aligning Front Wheels):
 * When slip angle exceeds 10° (0.1745 rad) and forward speed > 35 km/h, blends a 60% self-aligning
 * counter-steer angle toward the car's horizontal velocity vector with player input.
 */
export function computeAutoCounterSteerAssist(
  slipAngleRad: number,
  speedKmh: number,
  maxSteerAngle: number
): number {
  const absSlip = Math.abs(slipAngleRad);
  const slipThreshold = 0.1745; // 10°
  if (absSlip <= slipThreshold || speedKmh <= 35) return 0;
  const engage = clamp((absSlip - slipThreshold) / 0.14, 0, 1);
  const speedScale = clamp((speedKmh - 35) / 45, 0, 1);
  // Aligns front wheels 60% toward the horizontal velocity vector (same sign as preSlip = opposite lock)
  return clamp(slipAngleRad * 0.60 * engage * speedScale, -maxSteerAngle, maxSteerAngle);
}

/**
 * Progressive 42°–45° Spinout Cushion:
 * Returns { extraRearRestoring, extraYawDamp } that stay 0 in the 18°–42° drift sweet spot
 * and ramp up strongly past 42° (0.733 rad) so the car leans against a stable cushion instead of spinning 180°.
 */
export function computeSpinoutCushion(
  absSlipRad: number,
  holdingLowSpeedHandbrakeSpin: boolean
): { extraRearRestoring: number; extraYawDamp: number } {
  if (holdingLowSpeedHandbrakeSpin) {
    return { extraRearRestoring: 0, extraYawDamp: 0 };
  }
  const startRad = 0.72; // ~41.2°
  if (absSlipRad <= startRad) {
    return { extraRearRestoring: 0, extraYawDamp: 0 };
  }
  const excess = clamp((absSlipRad - startRad) / 0.28, 0, 1.5);
  return {
    extraRearRestoring: excess * excess * 0.68,
    extraYawDamp: excess * 4.8,
  };
}

/**
 * Two-Zone Water Hydrodynamic Drag Factor:
 * - Shallow (0.05m..0.65m): smooth 20%..35% hydrodynamic drag (never bogs down to 8 km/h!)
 * - Deep (>0.80m): heavy drag while floating before auto-rescue
 */
export function computeWaterDragFactor(waterDepthM: number): number {
  if (waterDepthM < 0.05) return 0;
  if (waterDepthM <= 0.65) {
    const t = clamp((waterDepthM - 0.05) / 0.60, 0, 1);
    return lerp(0.20, 0.35, t);
  }
  return clamp(0.35 + (waterDepthM - 0.65) * 1.4, 0.35, 0.85);
}

/**
 * Subtle speed-proportional high-frequency road-vibration micro-shake above 180 km/h
 * (zero on smooth asphalt below 180 km/h, zero when airborne, plus tactile rumble on dirt/off-road).
 */
export function computeRoadMicroShake(
  speedKmh: number,
  isAirborne: boolean,
  isOffRoad: boolean,
  timeSec: number
): MicroShakeOffset {
  if (isAirborne) return { x: 0, y: 0 };
  const s = Math.max(0, speedKmh);
  const asphaltFactor = s > 180 ? clamp((s - 180) / 180, 0, 1.35) : 0;
  const offRoadFactor = isOffRoad && s > 15 ? clamp((s - 15) / 110, 0, 1.0) : 0;
  const amp = asphaltFactor * 0.022 + offRoadFactor * 0.032;
  if (amp <= 0.00001) return { x: 0, y: 0 };

  const hx =
    Math.sin(timeSec * 53.0) * 0.55 +
    Math.sin(timeSec * 97.0 + 1.3) * 0.30 +
    Math.cos(timeSec * 141.0) * 0.15;
  const hy =
    Math.cos(timeSec * 61.0 + 0.7) * 0.55 +
    Math.sin(timeSec * 113.0 + 2.1) * 0.30 +
    Math.sin(timeSec * 157.0) * 0.15;
  return { x: hx * amp, y: hy * amp * 0.85 };
}

/**
 * Steps chase-camera longitudinal inertia offset (meters):
 * - Positive offset pulls camera slightly back during hard acceleration / nitro (+0.62m max)
 * - Negative offset pitches camera slightly closer under heavy braking (-0.48m max)
 */
export function stepCameraLongitudinalInertia(
  currentOffsetM: number,
  longitudinalAccelG: number,
  boostActive: boolean,
  braking: boolean,
  dt: number
): number {
  const safeDt = clamp(dt, 0.001, 0.1);
  let target = clamp(longitudinalAccelG * 0.34, -0.42, 0.48);
  if (boostActive) target = Math.max(target, 0.58);
  if (braking && longitudinalAccelG < -0.15) {
    target = Math.min(target, clamp(longitudinalAccelG * 0.38 - 0.08, -0.48, 0));
  }
  const alpha = 1 - Math.exp(-5.8 * safeDt);
  return currentOffsetM + (target - currentOffsetM) * alpha;
}

/**
 * Pure visual suspension body transfer for the McLaren visual root (chassisGroup):
 * - Nose dive (+pitchX) under braking, rear squat (-pitchX) under hard launch/throttle
 * - Subtle outward body roll (rollZ) during high-G corners
 * - Never alters physics collider position or orientation.
 */
export function stepChassisBodyTransfer(
  state: ChassisTransferState,
  speedMs: number,
  lateralG: number,
  isAirborne: boolean,
  boostActive: boolean,
  dt: number
): ChassisTransferState {
  const safeDt = clamp(dt, 0.001, 0.1);
  const rawAccelMs2 = (speedMs - state.prevSpeedMs) / safeDt;
  const accelG = isAirborne ? 0 : clamp(rawAccelMs2 / 9.81, -2.2, 2.2);

  // Positive X rotation pitches nose down (dive on braking); negative X pitches nose up (squat on launch)
  const targetPitch = isAirborne
    ? 0
    : clamp(-accelG * 0.026 - (boostActive ? 0.014 : 0), -0.052, 0.058);
  const targetRoll = isAirborne ? 0 : clamp(-lateralG * 0.024, -0.058, 0.058);
  const targetHeave = isAirborne ? 0 : clamp(-Math.abs(accelG) * 0.012 - Math.abs(lateralG) * 0.008, -0.036, 0.015);

  const pitchAlpha = 1 - Math.exp(-10.5 * safeDt);
  const rollAlpha = 1 - Math.exp(-9.0 * safeDt);
  const heaveAlpha = 1 - Math.exp(-11.0 * safeDt);

  return {
    pitchRad: state.pitchRad + (targetPitch - state.pitchRad) * pitchAlpha,
    rollRad: state.rollRad + (targetRoll - state.rollRad) * rollAlpha,
    heaveM: state.heaveM + (targetHeave - state.heaveM) * heaveAlpha,
    prevSpeedMs: speedMs,
  };
}

/**
 * Computes deep crimson P1 GTR taillight emissive intensity:
 * subtle running lights when cruising (0.6 Day / 2.4 Night) -> intense HDR crimson flare
 * under braking (9.5 Day / 12.0 Night) so brake activation reads clearly.
 */
export function computeTaillightEmissive(isBraking: boolean, nightBoost = false): number {
  if (isBraking) return nightBoost ? 12.0 : 9.5;
  return nightBoost ? 2.4 : 0.6;
}

/**
 * Returns true when an authentic high-RPM downshift, upshift at speed, or sudden high-RPM throttle lift
 * should trigger an exhaust backfire pop/crackle burst.
 */
export function shouldTriggerExhaustBackfire(c: ExhaustBackfireCheck): boolean {
  if (c.cooldownSec > 0) return false;
  if (c.speedKmh < 45) return false;
  // Crisp high-RPM downshift or full-throttle upshift pop
  if (c.currGear !== c.prevGear && c.currGear >= 1 && c.rpm >= 4400) {
    return true;
  }
  // Sharp throttle lift-off overrun pop at high RPM
  if (c.prevThrottle > 0.62 && c.currThrottle < 0.14 && c.rpm >= 5800) {
    return true;
  }
  return false;
}
