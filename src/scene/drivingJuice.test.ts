import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAutoCounterSteerAssist,
  computeChaseDriftSwingRad,
  computeLateralGripDamping,
  computeRoadMicroShake,
  computeSpeedFov,
  computeSpeedSensitiveMaxSteer,
  computeSpinoutCushion,
  computeTaillightEmissive,
  computeWaterDragFactor,
  computeWingAeroDownforce,
  shouldTriggerExhaustBackfire,
  stepCameraLongitudinalInertia,
  stepChaseYaw,
  stepChassisBodyTransfer,
  stepTireHeat,
} from './drivingJuice';

test('computeSpeedFov smoothly widens from 58 at rest to 74 at 280 km/h and 80 under Shift boost', () => {
  assert.equal(computeSpeedFov(0), 58);
  const mid = computeSpeedFov(140);
  assert.ok(mid > 65 && mid < 67, `Expected mid-speed FOV near 66, got ${mid}`);
  assert.equal(computeSpeedFov(280), 74);
  assert.equal(computeSpeedFov(280, 0, true), 80);
});

test('computeChaseDriftSwingRad swings camera 8-14 deg toward horizontal velocity during slides', () => {
  assert.equal(computeChaseDriftSwingRad(0.4, 20), 0);
  const swing = computeChaseDriftSwingRad(0.55, 130);
  assert.ok(Math.abs(swing) >= 0.14 && Math.abs(swing) <= 0.246, `Expected 8-14 deg swing, got ${swing}`);
});

test('stepTireHeat heats up over ~0.8s of high slip and cools over ~1.5s straight (fast in water)', () => {
  let heat = 0;
  for (let i = 0; i < 48; i++) {
    heat = stepTireHeat(heat, 0.52, 0.85, false, false, 1 / 60);
  }
  assert.ok(heat > 0.82, `Expected hot tires after 0.8s sustained slip, got ${heat}`);
  for (let i = 0; i < 90; i++) {
    heat = stepTireHeat(heat, 0.02, 0, false, false, 1 / 60);
  }
  assert.ok(heat < 0.08, `Expected cooled tires after 1.5s straight roll, got ${heat}`);
  let wetHeat = 0.9;
  for (let i = 0; i < 24; i++) {
    wetHeat = stepTireHeat(wetHeat, 0.4, 0.5, false, true, 1 / 60);
  }
  assert.equal(wetHeat, 0, 'Water must quench tireHeat rapidly');
});

test('computeAutoCounterSteerAssist blends 60% self-aligning angle above 10 deg slip & 35 km/h', () => {
  assert.equal(computeAutoCounterSteerAssist(0.10, 120, 0.5), 0);
  assert.equal(computeAutoCounterSteerAssist(0.45, 25, 0.5), 0);
  const assist = computeAutoCounterSteerAssist(0.50, 120, 0.55);
  assert.ok(assist > 0.25 && assist < 0.32, `Expected ~60% of 0.50 rad = ~0.30, got ${assist}`);
});

test('computeSpinoutCushion engages progressively past 42 deg slip unless holding low-speed handbrake spin', () => {
  const sweetSpot = computeSpinoutCushion(0.55, false);
  assert.equal(sweetSpot.extraRearRestoring, 0);
  assert.equal(sweetSpot.extraYawDamp, 0);
  const deep = computeSpinoutCushion(0.92, false);
  assert.ok(deep.extraRearRestoring > 0.25 && deep.extraYawDamp > 2.5);
  const intentionalSpin = computeSpinoutCushion(0.92, true);
  assert.equal(intentionalSpin.extraRearRestoring, 0);
});

test('computeWaterDragFactor returns 20-35% drag in shallow water and heavy drag in deep water', () => {
  assert.equal(computeWaterDragFactor(0.02), 0);
  const shallow = computeWaterDragFactor(0.35);
  assert.ok(shallow >= 0.20 && shallow <= 0.35, `Expected 0.20..0.35 shallow drag, got ${shallow}`);
  assert.ok(computeWaterDragFactor(1.1) > 0.75);
});

test('computeSpeedSensitiveMaxSteer scales from 0.56 rad at rest down to 0.10 rad at 320 km/h', () => {
  assert.ok(Math.abs(computeSpeedSensitiveMaxSteer(0, 1.0, 0.5) - 0.56) < 0.001);
  assert.ok(Math.abs(computeSpeedSensitiveMaxSteer(320, 1.0, 0.5) - 0.10) < 0.001);
  const at200 = computeSpeedSensitiveMaxSteer(200, 1.0, 0.5);
  assert.ok(at200 < 0.34 && at200 > 0.22, `Expected calm high-speed steer limit at 200 km/h, got ${at200}`);
});

test('computeWingAeroDownforce scales quadratically with speed and responds to active rear wing angle', () => {
  const lowSpeed = computeWingAeroDownforce(60, 8);
  const highSpeed = computeWingAeroDownforce(240, 8);
  assert.ok(highSpeed / lowSpeed > 15.5, 'Downforce should scale with speed^2');
  const drs = computeWingAeroDownforce(260, -6);
  const airbrake = computeWingAeroDownforce(260, 28);
  assert.ok(airbrake > drs * 1.45, 'Deployed airbrake wing should produce significantly more downforce than DRS');
});

test('computeLateralGripDamping uses 8.5 on asphalt and 4.2 on dirt/sand when gripping', () => {
  assert.equal(computeLateralGripDamping('asphalt', false, false, false), 8.5);
  assert.equal(computeLateralGripDamping('sand', false, false, false), 4.2);
  assert.equal(computeLateralGripDamping('dirt', false, false, false), 4.2);
  assert.ok(computeLateralGripDamping('asphalt', true, true, false) < 1.0);
});

test('stepChaseYaw lags smoothly behind car yaw and wraps cleanly across PI boundary', () => {
  const next = stepChaseYaw(0, 0.5, 1 / 60, 7.5);
  assert.ok(next > 0.04 && next < 0.09, `Expected gentle spring lag, got ${next}`);
  const wrapped = stepChaseYaw(Math.PI - 0.05, -Math.PI + 0.05, 1 / 30, 7.5);
  assert.ok(Math.abs(wrapped) > 3.0, `Expected shortest arc across PI, got ${wrapped}`);
});

test('computeRoadMicroShake stays zero below 180 km/h on smooth asphalt and engages above 180 km/h', () => {
  assert.deepEqual(computeRoadMicroShake(120, false, false, 1.23), { x: 0, y: 0 });
  assert.deepEqual(computeRoadMicroShake(300, true, false, 1.23), { x: 0, y: 0 });
  const fast = computeRoadMicroShake(290, false, false, 1.23);
  assert.ok(Math.abs(fast.x) > 0 || Math.abs(fast.y) > 0);
  const dirt = computeRoadMicroShake(80, false, true, 0.77);
  assert.ok(Math.abs(dirt.x) > 0 || Math.abs(dirt.y) > 0);
});

test('stepCameraLongitudinalInertia pulls back under launch/boost and pitches closer under heavy braking', () => {
  let offset = 0;
  for (let i = 0; i < 30; i++) {
    offset = stepCameraLongitudinalInertia(offset, 1.4, true, false, 1 / 60);
  }
  assert.ok(offset > 0.38, `Expected positive pull-back on launch/boost, got ${offset}`);

  let brakeOffset = 0;
  for (let i = 0; i < 30; i++) {
    brakeOffset = stepCameraLongitudinalInertia(brakeOffset, -1.6, false, true, 1 / 60);
  }
  assert.ok(brakeOffset < -0.32, `Expected negative pitch-in on heavy braking, got ${brakeOffset}`);
});

test('stepChassisBodyTransfer produces rear squat on launch, nose dive on braking, and cornering roll', () => {
  let st = { pitchRad: 0, rollRad: 0, heaveM: 0, prevSpeedMs: 0 };
  for (let i = 1; i <= 15; i++) {
    st = stepChassisBodyTransfer(st, i * 0.25, 0, false, false, 1 / 60);
  }
  assert.ok(st.pitchRad < -0.015, `Expected rear squat negative pitchRad, got ${st.pitchRad}`);

  let brakeSt = { pitchRad: 0, rollRad: 0, heaveM: 0, prevSpeedMs: 50 };
  for (let i = 1; i <= 15; i++) {
    brakeSt = stepChassisBodyTransfer(brakeSt, 50 - i * 0.3, 1.5, false, false, 1 / 60);
  }
  assert.ok(brakeSt.pitchRad > 0.015, `Expected nose dive positive pitchRad, got ${brakeSt.pitchRad}`);
  assert.ok(Math.abs(brakeSt.rollRad) > 0.015, `Expected cornering roll, got ${brakeSt.rollRad}`);
});

test('computeTaillightEmissive stays subtle while cruising and flares brightly under braking', () => {
  assert.equal(computeTaillightEmissive(false, false), 0.6);
  assert.equal(computeTaillightEmissive(true, false), 9.5);
  assert.equal(computeTaillightEmissive(false, true), 2.4);
  assert.equal(computeTaillightEmissive(true, true), 12.0);
});

test('shouldTriggerExhaustBackfire detects high-RPM downshifts, upshifts, and throttle lifts', () => {
  assert.equal(
    shouldTriggerExhaustBackfire({
      prevGear: 4,
      currGear: 3,
      prevThrottle: 0.2,
      currThrottle: 0.1,
      rpm: 5600,
      speedKmh: 145,
      cooldownSec: 0,
    }),
    true
  );
  assert.equal(
    shouldTriggerExhaustBackfire({
      prevGear: 4,
      currGear: 4,
      prevThrottle: 0.9,
      currThrottle: 0.0,
      rpm: 7100,
      speedKmh: 210,
      cooldownSec: 0,
    }),
    true
  );
  assert.equal(
    shouldTriggerExhaustBackfire({
      prevGear: 3,
      currGear: 3,
      prevThrottle: 0.8,
      currThrottle: 0.8,
      rpm: 7100,
      speedKmh: 210,
      cooldownSec: 0,
    }),
    false
  );
});
