import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { computeEngineAudioTargets, EngineAudioSynth } from './engineAudio';
import {
  createForzaAtmosphereUniforms,
  FORZA_ATMOSPHERE_FOG_PRESETS,
  updateForzaAtmosphereUniforms,
} from '../scene/atmosphericFog';

test('computeEngineAudioTargets scales V8 frequency, turbo boost, blow-off flutter, wind rush, and landing thud', () => {
  const idle = computeEngineAudioTargets(
    {
      rpm: 1300,
      speedKmh: 0,
      isDrifting: false,
      driftAngle: 0,
      driftIntensity: 0,
      isAirborne: false,
      lastEvent: 'none',
      lastLandingImpact: 0,
      mach: 0,
    },
    0,
    0,
    0,
    1 / 60
  );
  assert.ok(idle.baseFreq > 40 && idle.baseFreq < 60, `Expected idle V8 rumble 40..60Hz, got ${idle.baseFreq}`);
  assert.equal(idle.windVol, 0);
  assert.equal(idle.triggerBlowOff, false);

  const wot = computeEngineAudioTargets(
    {
      rpm: 8100,
      speedKmh: 265,
      isDrifting: true,
      driftAngle: 0.42,
      driftIntensity: 0.78,
      isAirborne: false,
      lastEvent: 'none',
      lastLandingImpact: 0,
      mach: 0.21,
    },
    1.0,
    1.0,
    0.7,
    1 / 60
  );
  assert.ok(wot.baseFreq > 200, `Expected high-RPM V8 frequency > 200Hz, got ${wot.baseFreq}`);
  assert.ok(wot.screamVol > 0.2, `Expected flat-plane screamer active at 8100 RPM, got ${wot.screamVol}`);
  assert.ok(wot.windVol > 0.05, `Expected wind rush at 265 km/h, got ${wot.windVol}`);
  assert.ok(wot.screechVol > 0.1, `Expected tire screech while drifting, got ${wot.screechVol}`);

  // Lifting throttle from high boost triggers blow-off valve flutter + overrun crackles
  const lift = computeEngineAudioTargets(
    {
      rpm: 6200,
      speedKmh: 160,
      isDrifting: false,
      driftAngle: 0,
      driftIntensity: 0,
      isAirborne: true,
      lastEvent: 'none',
      lastLandingImpact: 0,
      mach: 0.13,
    },
    0.0,
    0.9,
    0.72,
    1 / 60
  );
  assert.equal(lift.triggerBlowOff, true);
  assert.equal(lift.triggerOverrun, true);
  assert.equal(lift.screechVol, 0, 'Tire screech must stay silent while airborne');

  // Touchdown triggers landing coilover thud scaled by landing impact
  const landing = computeEngineAudioTargets(
    {
      rpm: 5200,
      speedKmh: 185,
      isDrifting: false,
      driftAngle: 0,
      driftIntensity: 0,
      isAirborne: false,
      lastEvent: 'landing',
      lastLandingImpact: 0.85,
      mach: 0.15,
    },
    0.5,
    0.5,
    0.4,
    1 / 60
  );
  assert.ok(landing.triggerLandingStrength >= 0.8, `Expected strong landing thud, got ${landing.triggerLandingStrength}`);

  // EngineAudioSynth handles headless Node environment gracefully without throwing
  const synth = new EngineAudioSynth();
  synth.unlockFromGesture();
  assert.equal(synth.isEnabled(), true);
  synth.dispose();
});

test('Forza volumetric atmospheric shader fog presets produce valid finite uniforms across all times of day', () => {
  const sun = new THREE.Vector3(-0.36, 0.28, 0.89);
  const uniforms = createForzaAtmosphereUniforms('morning', sun);
  assert.ok(Math.abs(uniforms.uAtmosSunDir.value.length() - 1) < 1e-5);
  assert.ok(uniforms.uAtmosDensity.value > 0 && uniforms.uAtmosSunScatter.value > 0.3);

  for (const tod of ['morning', 'sunset', 'night'] as const) {
    const preset = FORZA_ATMOSPHERE_FOG_PRESETS[tod];
    updateForzaAtmosphereUniforms(uniforms, tod, new THREE.Vector3(1, 0.4, 2));
    assert.ok(Number.isFinite(uniforms.uAtmosDensity.value) && uniforms.uAtmosDensity.value > 0);
    assert.equal(uniforms.uAtmosValleyStrength.value, preset.valleyStrength);
    assert.ok(Math.abs(uniforms.uAtmosSunDir.value.length() - 1) < 1e-5);
  }
});
