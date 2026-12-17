import test from 'node:test';
import assert from 'node:assert/strict';
import { CoastalTrack } from './trackMath';
import {
  getOpenWorldDriveHeight,
  junglePassX,
  OPEN_WORLD_BUILDINGS,
  OPEN_WORLD_JUMP_RAMPS,
  setOpenWorldTreeColliders,
} from './openWorldMap';
import { CONTROL_PRESETS } from './types';
import { VehicleSimulation } from './vehiclePhysics';

function followCenterlineSteer(track: CoastalTrack, sim: VehicleSimulation): number {
  const ahead = track.sampleAt(sim.state.s + 14, 0, false);
  const dx = ahead.point.x - sim.state.position.x;
  const dz = ahead.point.z - sim.state.position.z;
  const targetYaw = Math.atan2(dx, dz);
  let err = targetYaw - sim.state.headingYaw;
  while (err > Math.PI) err -= Math.PI * 2;
  while (err < -Math.PI) err += Math.PI * 2;
  return Math.max(-1, Math.min(1, err * 2.4));
}

test('Vehicle accelerates cleanly, shifts gears, and keeps all 4 tires in contact on slopes', () => {
  const track = new CoastalTrack(360);
  const sim = new VehicleSimulation(track, 3);

  for (let i = 0; i < 240; i++) {
    const steer = followCenterlineSteer(track, sim);
    sim.step(1 / 60, { throttle: 1, brake: 0, steer, handbrake: false }, true);
  }

  assert.ok(sim.state.speedKmh > 210, `Expected high speed > 210 km/h, got ${sim.state.speedKmh}`);
  assert.ok(sim.state.gear >= 4, `Expected gear >= 4, got ${sim.state.gear}`);

  // Verify tires remain flush on sloped road surface (avg wheel Y matches chassis contact plane)
  const avgWheelY =
    sim.state.wheelSurfaceY.reduce((a, b) => a + b, 0) / 4;
  assert.ok(
    Math.abs(sim.state.position.y - avgWheelY) < 0.01,
    `Chassis ground Y (${sim.state.position.y}) drifted from 4-wheel road average (${avgWheelY})`
  );
  // Check suspension compression is active & physically bounded
  for (const c of sim.state.suspensionCompression) {
    assert.ok(c >= 0 && c <= 0.12, `Suspension compression out of bounds: ${c}`);
  }
});

test('Hard braking heats carbon-ceramic discs and deploys active rear airbrake', () => {
  const track = new CoastalTrack(360);
  const sim = new VehicleSimulation(track, 3);

  // Build speed cleanly along the highway first
  for (let i = 0; i < 180; i++) {
    const steer = followCenterlineSteer(track, sim);
    sim.step(1 / 60, { throttle: 1, brake: 0, steer, handbrake: false }, true);
  }
  const peakSpeed = sim.state.speedKmh;
  const wingBeforeBrake = sim.state.wingAngleDeg;

  // Slam brakes into a coastal corner
  for (let i = 0; i < 45; i++) {
    const steer = followCenterlineSteer(track, sim);
    sim.step(1 / 60, { throttle: 0, brake: 1, steer, handbrake: false }, true);
  }

  assert.ok(sim.state.speedKmh < peakSpeed - 60, 'Braking must significantly reduce speed');
  assert.ok(sim.state.brakeTemp > 0.5, `Expected heated brake rotors > 0.5, got ${sim.state.brakeTemp}`);
  assert.ok(
    sim.state.wingAngleDeg > wingBeforeBrake + 8,
    `Expected active airbrake pitch up (${sim.state.wingAngleDeg} vs ${wingBeforeBrake})`
  );
});

test('Drifting builds slip angle and recovers cleanly when releasing handbrake', () => {
  const track = new CoastalTrack(360);
  const sim = new VehicleSimulation(track, 3);

  for (let i = 0; i < 120; i++) {
    sim.step(1 / 60, { throttle: 1, brake: 0, steer: 0, handbrake: false }, true);
  }
  let peakDriftAngle = 0;
  let enteredDrift = false;
  for (let i = 0; i < 24; i++) {
    sim.step(1 / 60, { throttle: 0.9, brake: 0, steer: 1, handbrake: true }, true);
    peakDriftAngle = Math.max(peakDriftAngle, Math.abs(sim.state.driftAngle));
    if (sim.state.isDrifting) enteredDrift = true;
  }

  assert.equal(enteredDrift, true, 'Car should enter drift state with steer + handbrake');
  assert.ok(peakDriftAngle > 0.15, `Drift slip angle should be non-trivial, got ${peakDriftAngle}`);
  assert.ok(sim.state.driftScore > 0, 'Drifting should accrue drift score');

  for (let i = 0; i < 60; i++) {
    sim.step(1 / 60, { throttle: 0.7, brake: 0, steer: 0, handbrake: false }, true);
  }
  assert.equal(sim.state.isDrifting, false, 'Drift should settle cleanly after release');
});

test('Collision with traffic car triggers realistic collision slowdown and recovery reset restores centerline', () => {
  const track = new CoastalTrack(360);
  const sim = new VehicleSimulation(track, 3);

  // Place player directly behind traffic[0] at high speed
  const target = sim.traffic[0];
  const behindFrame = track.sampleAt(target.s - 3.0, target.lateral, true);
  sim.state.s = target.s - 3.0;
  sim.state.lateral = target.lateral;
  sim.state.position = { ...behindFrame.point };
  sim.state.headingYaw = Math.atan2(behindFrame.forward.x, behindFrame.forward.z);
  sim.state.velX = Math.sin(sim.state.headingYaw) * 68;
  sim.state.velZ = Math.cos(sim.state.headingYaw) * 68;
  sim.state.speedMs = 68;
  sim.state.hitCooldown = 0;

  sim.step(1 / 60, { throttle: 1, brake: 0, steer: 0, handbrake: false }, true);

  assert.ok(sim.state.speedMs < 55, `Expected collision slowdown from 68 m/s, got ${sim.state.speedMs}`);
  assert.ok(sim.state.collisionFlash > 0.3, 'Expected collision flash feedback');

  // Verify resetOnTrack cleanly centers car and zeros velocity
  sim.state.distanceTraveled = 120;
  sim.resetOnTrack();
  assert.equal(sim.state.speedMs, 0);
  assert.equal(sim.state.lateral, 0);
  assert.equal(sim.state.isDrifting, false);
});

test('Solo mode removes all traffic cleanly and re-enabling spawns McLaren rivals safely clear of player', () => {
  const track = new CoastalTrack(360, 'straight');
  const sim = new VehicleSimulation(track, 3, true);

  assert.ok(sim.traffic.length >= 14, 'Rivals mode should spawn McLaren competitors');
  assert.ok(
    sim.traffic.every((c) => c.bodyStyle === 'mclaren'),
    'Every competitor car should be a McLaren rival'
  );

  // Switch to Solo (empty road) and verify zero cars persist even after reset
  sim.setTrafficEnabled(false);
  assert.equal(sim.traffic.length, 0, 'Solo mode should remove all competitor cars');
  sim.resetToStart(3);
  assert.equal(sim.traffic.length, 0, 'Resetting in Solo mode must keep the highway empty');

  // Drive partway down the straightaway, then re-enable McLaren Rivals mid-run
  for (let i = 0; i < 120; i++) {
    sim.step(1 / 60, { throttle: 1, brake: 0, steer: 0, handbrake: false }, true);
  }
  const playerS = sim.state.s;
  sim.setTrafficEnabled(true);
  assert.ok(sim.traffic.length >= 14, 'Re-enabling rivals should repopulate McLaren fleet');

  for (const car of sim.traffic) {
    let ds = Math.abs(car.s - playerS);
    ds = Math.min(ds, track.totalLength - ds);
    assert.ok(
      ds >= 40,
      `Competitor spawned too close to player (ds=${ds.toFixed(1)}m at playerS=${playerS.toFixed(1)}m)`
    );
  }
});

test('McLaren P1 GTR reaches Mach 100 on Endless Square with toroidal wrap, zero barriers, and clean high-speed collision', () => {
  const track = new CoastalTrack(360, 'freeroam');
  const sim = new VehicleSimulation(track, 3, false);

  // Test 360° real 2D drift / donut physics on Endless Square
  for (let i = 0; i < 90; i++) {
    sim.step(1 / 60, { throttle: 1, brake: 0, steer: 0, handbrake: false }, true);
  }
  let peakLatSlide = 0;
  for (let i = 0; i < 60; i++) {
    sim.step(1 / 60, { throttle: 1, brake: 0, steer: 1, handbrake: true }, true);
    peakLatSlide = Math.max(peakLatSlide, Math.abs(sim.state.lateralVelMs));
  }
  assert.ok(
    peakLatSlide > 4.0,
    `Expected real sideways 2D tire slide velocity > 4 m/s during drift, got ${peakLatSlide.toFixed(2)}`
  );

  // Reset and unleash Mach 100 with Boost on Endless Square
  sim.resetToStart(3);
  for (let i = 0; i < 14 * 60; i++) {
    sim.step(1 / 60, { throttle: 1, brake: 0, steer: 0, handbrake: false, boost: true }, true);
  }

  assert.ok(
    sim.state.mach >= 98.0,
    `Expected hypersonic Mach >= 98 with boost, got Mach ${sim.state.mach.toFixed(2)} (${sim.state.speedKmh.toFixed(0)} km/h)`
  );
  assert.ok(
    Math.abs(sim.state.position.x) <= 400 && Math.abs(sim.state.position.z) <= 400,
    `Endless Square toroidal wrap must keep coordinates inside [-400, 400] at Mach 100 (got x=${sim.state.position.x}, z=${sim.state.position.z})`
  );
  assert.ok(
    sim.state.distanceTraveled > 40000,
    `Expected cumulative distance > 40 km during Mach 100 run, got ${sim.state.distanceTraveled.toFixed(0)}m`
  );

  // Verify sub-stepping catches traffic collision cleanly on Straight Highway at >1,200 km/h
  const straight = new CoastalTrack(360, 'straight');
  const sSim = new VehicleSimulation(straight, 3, true);
  const rival = sSim.traffic[0];
  const f = straight.sampleAt(rival.s - 8.0, rival.lateral, true);
  sSim.state.s = rival.s - 8.0;
  sSim.state.lateral = rival.lateral;
  sSim.state.position = { ...f.point };
  sSim.state.headingYaw = Math.atan2(f.forward.x, f.forward.z);
  sSim.state.velX = 0;
  sSim.state.velZ = 345; // 1,242 km/h
  sSim.state.speedMs = 345;
  sSim.state.hitCooldown = 0;

  sSim.step(0.05, { throttle: 1, brake: 0, steer: 0, handbrake: false }, true);
  assert.ok(
    sSim.state.speedMs < 260 && sSim.state.collisionFlash > 0.3,
    `Sub-stepping must catch collision at 1,242 km/h without tunneling (speedMs=${sSim.state.speedMs.toFixed(1)})`
  );
});

test('High-speed and supersonic drifting holds deep controllable slip angle, builds strong smoke intensity, and recovers cleanly', () => {
  const track = new CoastalTrack(360, 'freeroam');
  const sim = new VehicleSimulation(track, 3, false);

  // Blast past 700+ km/h (> Mach 0.6) then initiate a full high-speed drift!
  for (let i = 0; i < 4 * 60; i++) {
    sim.step(1 / 60, { throttle: 1, brake: 0, steer: 0, handbrake: false, boost: true }, true);
  }
  assert.ok(
    sim.state.speedKmh > 650,
    `Expected high speed > 650 km/h before drift test, got ${sim.state.speedKmh.toFixed(0)} km/h`
  );

  let peakSlip = 0;
  let peakIntensity = 0;
  let driftedAtHighSpeed = false;
  for (let i = 0; i < 75; i++) {
    sim.step(1 / 60, { throttle: 1, brake: 0, steer: 1, handbrake: true, boost: false }, true);
    peakSlip = Math.max(peakSlip, Math.abs(sim.state.driftAngle));
    peakIntensity = Math.max(peakIntensity, sim.state.driftIntensity);
    if (sim.state.isDrifting && sim.state.speedKmh > 550) {
      driftedAtHighSpeed = true;
    }
  }

  assert.equal(driftedAtHighSpeed, true, 'Car must enter active drift state above 550 km/h');
  assert.ok(
    peakSlip > 0.25 && peakSlip < 1.15,
    `Expected deep controllable high-speed drift slip angle (0.25..1.15 rad), got ${peakSlip.toFixed(2)}`
  );
  assert.ok(
    peakIntensity > 0.6,
    `Expected strong driftIntensity > 0.6 for dense tire smoke, got ${peakIntensity.toFixed(2)}`
  );

  // Release steering & handbrake and verify smooth straightline catch
  for (let i = 0; i < 65; i++) {
    sim.step(1 / 60, { throttle: 0.8, brake: 0, steer: 0, handbrake: false, boost: false }, true);
  }
  assert.ok(
    Math.abs(sim.state.driftAngle) < 0.14,
    `High-speed drift must settle smoothly straight on release, got ${sim.state.driftAngle.toFixed(2)} rad`
  );
});

test('Open World Danger-Sign ramp launches car into true 3D ballistic flight and lands with suspension compression', () => {
  const track = new CoastalTrack(360, 'openworld');
  const sim = new VehicleSimulation(track, 3, false);

  // Align car 70m south of Jungle Ridge Danger Sign (z = 284) heading up the ramp
  sim.teleportToBiome('jungle');
  let reachedAirborne = false;
  let peakAltitudeAgl = 0;
  let peakAirTime = 0;
  let landedCleanly = false;
  let recordedJumpDist = 0;

  for (let i = 0; i < 7 * 60; i++) {
    sim.step(1 / 60, { throttle: 1, brake: 0, steer: 0, handbrake: false, boost: false }, true);
    if (sim.state.isAirborne) {
      reachedAirborne = true;
      peakAltitudeAgl = Math.max(peakAltitudeAgl, sim.state.altitudeAgl);
      peakAirTime = Math.max(peakAirTime, sim.state.airTimeSec);
    }
    if (sim.state.lastEvent === 'landing') {
      landedCleanly = true;
      recordedJumpDist = Math.max(recordedJumpDist, sim.state.lastJumpDistanceM);
    }
  }

  assert.equal(reachedAirborne, true, 'Driving over Jungle Ridge Danger Sign must launch the car airborne');
  assert.ok(
    peakAltitudeAgl > 1.2,
    `Expected clear ballistic jump altitude > 1.2m AGL, got ${peakAltitudeAgl.toFixed(2)}m`
  );
  assert.ok(
    peakAirTime > 0.45,
    `Expected realistic air time > 0.45s off ramp, got ${peakAirTime.toFixed(2)}s`
  );
  assert.equal(landedCleanly, true, 'Car must touch back down cleanly and trigger landing event');
  assert.ok(
    recordedJumpDist > 12,
    `Expected measurable jump distance > 12m, got ${recordedJumpDist.toFixed(1)}m`
  );
});

test('RWD counter-steer drift holds controllable sustained slip angle under opposite lock + throttle', () => {
  const track = new CoastalTrack(360, 'freeroam');
  const sim = new VehicleSimulation(track, 3, false);

  // Accelerate to ~150 km/h
  for (let i = 0; i < 105; i++) {
    sim.step(1 / 60, { throttle: 1, brake: 0, steer: 0, handbrake: false }, true);
  }
  // Flick right & tap handbrake to kick rear out
  for (let i = 0; i < 22; i++) {
    sim.step(1 / 60, { throttle: 0.9, brake: 0, steer: 1, handbrake: true }, true);
  }
  const initialDriftSign = Math.sign(sim.state.driftAngle);
  assert.ok(Math.abs(sim.state.driftAngle) > 0.2, 'Kick-out must initiate rear slip');

  // Now hold opposite-lock counter-steer (-steer) with throttle to sustain controlled Forza drift
  let sustainedFrames = 0;
  for (let i = 0; i < 50; i++) {
    sim.step(
      1 / 60,
      { throttle: 0.85, brake: 0, steer: -1, handbrake: false },
      true
    );
    if (Math.abs(sim.state.driftAngle) > 0.14 && Math.abs(sim.state.driftAngle) < 1.25) {
      sustainedFrames++;
    }
  }
  assert.ok(
    sustainedFrames >= 12,
    `Counter-steering under throttle should sustain a balanced drift without instant spinout (got ${sustainedFrames} frames, sign=${initialDriftSign})`
  );
});

test('High-speed natural hill crest launches car cleanly airborne at 120Hz fixed step (no ground glue bug)', () => {
  const track = new CoastalTrack(360, 'openworld');
  const sim = new VehicleSimulation(track, 3, 'solo');

  // Position car on East Highland Pass heading East (+X) over the natural mountain crest (x = 245..295, well before the ramp at x = 324)
  sim.teleportToBiome('highlands');
  sim.state.position.x = 242;
  sim.state.position.z = 0;
  sim.state.headingYaw = Math.PI * 0.5;
  sim.solveGroundContactAndSuspension(1 / 120, 0, 0, true);
  sim.state.velX = 76; // ~274 km/h
  sim.state.velZ = 0;
  sim.state.speedMs = 76;

  let caughtAir = false;
  let peakAgl = 0;
  for (let i = 0; i < 160; i++) {
    // Stop before reaching the ramp at x = 324 so we test ONLY natural hill crest flight!
    if (sim.state.position.x > 308) break;
    sim.step(1 / 120, { throttle: 1, brake: 0, steer: 0, handbrake: false }, true);
    if (sim.state.isAirborne) {
      caughtAir = true;
      peakAgl = Math.max(peakAgl, sim.state.altitudeAgl);
    }
  }

  assert.equal(caughtAir, true, 'High-speed driving over natural Highland hill crest must catch air at 120Hz');
  assert.ok(
    peakAgl > 0.3,
    `Expected clear hill-crest airtime > 0.30m AGL, got ${peakAgl.toFixed(3)}m`
  );
});

test('Danger-Sign ramp preserves full takeoff velocity at 120Hz fixed step and achieves heroic ballistic arc', () => {
  const track = new CoastalTrack(360, 'openworld');
  const sim = new VehicleSimulation(track, 3, 'solo');
  sim.teleportToBiome('jungle');

  let peakAgl = 0;
  let peakAirTime = 0;
  for (let i = 0; i < 120 * 6; i++) {
    sim.step(1 / 120, { throttle: 1, brake: 0, steer: 0, handbrake: false, boost: false }, true);
    if (sim.state.isAirborne) {
      peakAgl = Math.max(peakAgl, sim.state.altitudeAgl);
      peakAirTime = Math.max(peakAirTime, sim.state.airTimeSec);
    }
  }

  assert.ok(
    peakAgl > 2.0,
    `Expected heroic ramp launch altitude > 2.0m AGL at 120Hz, got ${peakAgl.toFixed(2)}m`
  );
  assert.ok(
    peakAirTime > 0.6,
    `Expected heroic ramp airtime > 0.60s at 120Hz, got ${peakAirTime.toFixed(2)}s`
  );
});

test('Normal keyboard W + D steering stays planted with high grip instead of breaking into unwanted drift', () => {
  const track = new CoastalTrack(360, 'freeroam');
  const sim = new VehicleSimulation(track, 3, 'solo');

  // Accelerate to ~135 km/h
  for (let i = 0; i < 90; i++) {
    sim.step(1 / 120, { throttle: 1, brake: 0, steer: 0, handbrake: false }, true);
  }
  let unwantedDriftFrames = 0;
  let peakSlip = 0;
  for (let i = 0; i < 90; i++) {
    sim.step(1 / 120, { throttle: 1, brake: 0, steer: 1, handbrake: false }, true);
    peakSlip = Math.max(peakSlip, Math.abs(sim.state.driftAngle));
    if (sim.state.isDrifting) unwantedDriftFrames++;
  }

  assert.equal(
    unwantedDriftFrames,
    0,
    `Normal W + D cornering must stay planted without breaking traction (got ${unwantedDriftFrames} drift frames, peakSlip=${peakSlip.toFixed(3)})`
  );
  assert.ok(
    peakSlip < 0.14,
    `Normal W + D grip slip angle should stay crisp < 0.14 rad, got ${peakSlip.toFixed(3)}`
  );
});

test('High-speed building crash uses CCD anti-tunneling, low restitution, and NEVER launches car skyward', () => {
  const track = new CoastalTrack(360, 'openworld');
  const sim = new VehicleSimulation(track, 3, 'solo');
  sim.teleportToBiome('city');

  // Aim car directly into a Downtown building block at high speed with a large lag-spike dt (0.12s capped to 0.033s)
  // First Downtown building sits around x ~ 28..45, z ~ 28..45
  sim.state.position.x = 12;
  sim.state.position.z = 36;
  sim.state.headingYaw = Math.PI * 0.5;
  sim.solveGroundContactAndSuspension(1 / 60, 0, 0, true);
  sim.state.velX = 92; // ~331 km/h direct impact
  sim.state.velZ = 0;
  sim.state.speedMs = 92;
  sim.state.velY = 4.5; // Even if pre-loaded with upward velocity, wall crash must suppress sky-launch!

  let maxVelY = -Infinity;
  let maxAgl = 0;
  let maxAbsYawVel = 0;
  for (let i = 0; i < 40; i++) {
    // Feed lag-spike dt (0.12s) to verify dt cap + CCD anti-tunneling
    sim.step(0.12, { throttle: 1, brake: 0, steer: 0, handbrake: false }, true);
    maxVelY = Math.max(maxVelY, sim.state.velY);
    maxAgl = Math.max(maxAgl, sim.state.altitudeAgl);
    maxAbsYawVel = Math.max(maxAbsYawVel, Math.abs(sim.state.yawVel));
    assert.ok(
      Number.isFinite(sim.state.position.x) &&
        Number.isFinite(sim.state.position.y) &&
        Number.isFinite(sim.state.position.z),
      'Position must remain strictly finite after high-speed crash'
    );
  }

  assert.ok(
    maxAgl < 1.2,
    `High-speed wall crash must NEVER catapult car skyward (maxAgl=${maxAgl.toFixed(2)}m, maxVelY=${maxVelY.toFixed(2)})`
  );
  assert.ok(
    maxAbsYawVel <= 10.01,
    `Crash angular velocity must stay bounded <= 10 rad/s (got ${maxAbsYawVel.toFixed(2)})`
  );
});

test('Hard jump landing compresses suspension smoothly without bouncing back skyward', () => {
  const track = new CoastalTrack(360, 'openworld');
  const sim = new VehicleSimulation(track, 3, 'solo');
  sim.teleportToBiome('lagoon');
  sim.solveGroundContactAndSuspension(1 / 60, 0, 0, true);

  // Drop car from 7m altitude at steep downward impact speed
  sim.state.isAirborne = true;
  sim.state.airTimeSec = 0.85;
  sim.state.position.y = sim.state.groundY + 7.0;
  sim.state.velY = -18.5;
  sim.state.velZ = 32;
  sim.state.speedMs = 32;

  let landed = false;
  let postLandingReboundAgl = 0;
  for (let i = 0; i < 90; i++) {
    sim.step(1 / 60, { throttle: 0.4, brake: 0, steer: 0, handbrake: false }, true);
    if (!landed && !sim.state.isAirborne) {
      landed = true;
      assert.ok(
        sim.state.velY <= 0.5,
        `Touchdown must absorb downward momentum instead of bouncing skyward (velY=${sim.state.velY.toFixed(2)})`
      );
    } else if (landed) {
      postLandingReboundAgl = Math.max(postLandingReboundAgl, sim.state.altitudeAgl);
    }
    for (let w = 0; w < 4; w++) {
      assert.ok(
        sim.state.suspensionCompression[w] <= 0.121,
        `Wheel ${w} suspension compression must stay safely clamped <= 0.12m (got ${sim.state.suspensionCompression[w]})`
      );
    }
  }

  assert.equal(landed, true, 'Car must land cleanly on the road');
  assert.ok(
    postLandingReboundAgl < 0.2,
    `Post-landing suspension must settle cleanly without catapulting (reboundAgl=${postLandingReboundAgl.toFixed(2)}m)`
  );
});

test('Hitting a roadside tree near a steep Jungle embankment or slamming a jump ramp side NEVER causes invisible flying', () => {
  const track = new CoastalTrack(360, 'openworld');
  const sim = new VehicleSimulation(track, 3, 'solo');

  // Case 1: Place a solid tree right beside the steep Jungle Pass earthen embankment and ram it at 180 km/h
  const testZ = 250;
  const roadX = junglePassX(testZ);
  const treeX = roadX + 8.5;
  setOpenWorldTreeColliders([{ x: treeX, z: testZ, radius: 0.55 }]);

  sim.teleportToBiome('jungle');
  sim.state.position.x = roadX + 3.0;
  sim.state.position.z = testZ;
  sim.state.headingYaw = Math.PI * 0.5;
  sim.solveGroundContactAndSuspension(1 / 120, 0, 0, true);
  sim.state.velX = 50; // 180 km/h toward tree & embankment
  sim.state.velZ = 0;
  sim.state.speedMs = 50;

  let maxTreeCrashAgl = 0;
  let treeCrashWentAirborne = false;
  for (let i = 0; i < 60; i++) {
    sim.step(1 / 60, { throttle: 0.6, brake: 0, steer: 0, handbrake: false }, true);
    maxTreeCrashAgl = Math.max(maxTreeCrashAgl, sim.state.altitudeAgl);
    if (sim.state.isAirborne) treeCrashWentAirborne = true;
  }
  setOpenWorldTreeColliders([]);

  assert.equal(
    treeCrashWentAirborne,
    false,
    `Roadside tree crash near embankment must NEVER launch car into invisible flight (maxAgl=${maxTreeCrashAgl.toFixed(2)}m)`
  );
  assert.ok(
    maxTreeCrashAgl < 0.15,
    `Roadside tree crash must remain firmly grounded (maxAgl=${maxTreeCrashAgl.toFixed(2)}m)`
  );

  // Case 2: Ram the tall concrete side wall of the Downtown Express jump ramp at 160 km/h
  const ramp = OPEN_WORLD_JUMP_RAMPS.find((r) => r.id === 'downtown-express')!;
  sim.teleportToBiome('city');
  sim.state.position.x = ramp.x + ramp.width * 0.5 + 4.5;
  sim.state.position.z = ramp.z + ramp.length * 0.3;
  sim.state.headingYaw = -Math.PI * 0.5;
  sim.solveGroundContactAndSuspension(1 / 120, 0, 0, true);
  sim.state.velX = -45;
  sim.state.velZ = 0;
  sim.state.speedMs = 45;

  let rampSideWentAirborne = false;
  let maxRampSideAgl = 0;
  for (let i = 0; i < 50; i++) {
    sim.step(1 / 60, { throttle: 0.5, brake: 0, steer: 0, handbrake: false }, true);
    maxRampSideAgl = Math.max(maxRampSideAgl, sim.state.altitudeAgl);
    if (sim.state.isAirborne) rampSideWentAirborne = true;
  }

  assert.equal(
    rampSideWentAirborne,
    false,
    `Hitting the side of a jump ramp must deflect horizontally instead of flying (maxAgl=${maxRampSideAgl.toFixed(2)}m)`
  );
});

test('Adjustable vehicle control presets smoothly scale steering yaw response and acceleration', () => {
  const trackSmooth = new CoastalTrack(360, 'freeroam');
  const simSmooth = new VehicleSimulation(trackSmooth, 3, 'solo');
  simSmooth.setControlSettings(CONTROL_PRESETS.smooth);

  const trackSharp = new CoastalTrack(360, 'freeroam');
  const simSharp = new VehicleSimulation(trackSharp, 3, 'solo');
  simSharp.setControlSettings(CONTROL_PRESETS.sharp);

  // Accelerate for 2 seconds straight
  for (let i = 0; i < 120; i++) {
    simSmooth.step(1 / 60, { throttle: 1, brake: 0, steer: 0, handbrake: false }, true);
    simSharp.step(1 / 60, { throttle: 1, brake: 0, steer: 0, handbrake: false }, true);
  }
  const smoothAccelSpeed = simSmooth.state.speedKmh;
  const sharpAccelSpeed = simSharp.state.speedKmh;
  assert.ok(
    smoothAccelSpeed < sharpAccelSpeed - 30,
    `Smooth preset should accelerate noticeably calmer than Sharp (smooth=${smoothAccelSpeed.toFixed(1)}, sharp=${sharpAccelSpeed.toFixed(1)})`
  );

  // Match speed to 140 km/h and apply an abrupt full-lock keyboard steer tap for 0.35s
  for (const sim of [simSmooth, simSharp]) {
    sim.state.velX = 0;
    sim.state.velZ = 39;
    sim.state.speedMs = 39;
    sim.state.headingYaw = 0;
    sim.state.yawVel = 0;
  }
  let peakYawSmooth = 0;
  let peakYawSharp = 0;
  for (let i = 0; i < 21; i++) {
    simSmooth.step(1 / 60, { throttle: 0.7, brake: 0, steer: 1, handbrake: false }, true);
    simSharp.step(1 / 60, { throttle: 0.7, brake: 0, steer: 1, handbrake: false }, true);
    peakYawSmooth = Math.max(peakYawSmooth, Math.abs(simSmooth.state.yawVel));
    peakYawSharp = Math.max(peakYawSharp, Math.abs(simSharp.state.yawVel));
  }

  assert.ok(
    peakYawSmooth < peakYawSharp * 0.75,
    `Smooth preset must tame steering yaw velocity vs Sharp (smooth=${peakYawSmooth.toFixed(3)}, sharp=${peakYawSharp.toFixed(3)})`
  );
  assert.ok(
    peakYawSmooth > 0.25 && peakYawSmooth < 1.35,
    `Smooth preset yaw rate must stay controllable and responsive (got ${peakYawSmooth.toFixed(3)} rad/s)`
  );
});

test('Head-on building rebound projects signed local speedMs and R-reset clears jump ramp side walls', () => {
  const track = new CoastalTrack(360, 'openworld');
  const sim = new VehicleSimulation(track, 3, 'solo');

  // 1. Drive head-on straight into Downtown building #0 (+X wall face from -X side)
  const b0 = OPEN_WORLD_BUILDINGS[0];
  sim.state.position.x = b0.x - b0.width * 0.5 - 2.2;
  sim.state.position.z = b0.z;
  sim.state.headingYaw = Math.PI * 0.5; // facing +X directly into building wall
  sim.solveGroundContactAndSuspension(1 / 120, 0, 0, true);
  sim.state.velX = 35;
  sim.state.velZ = 0;
  sim.state.speedMs = 35;

  let sawRebound = false;
  for (let i = 0; i < 12; i++) {
    sim.step(1 / 60, { throttle: 0, brake: 0, steer: 0, handbrake: false }, true);
    if (sim.state.velX < -0.1) {
      sawRebound = true;
      assert.ok(
        sim.state.speedMs < 0,
        `Rebounding backwards along -heading must produce negative speedMs (got ${sim.state.speedMs.toFixed(2)})`
      );
      break;
    }
  }
  assert.equal(sawRebound, true, 'Head-on building impact should rebound cleanly with signed speedMs');

  // 2. Place car overlapping high side wall of a jump ramp below its elevated deck and press resetOnTrack()
  const ramp = OPEN_WORLD_JUMP_RAMPS.find((r) => r.id === 'downtown-express')!;
  sim.state.position.x = ramp.x + ramp.width * 0.5 + 0.2;
  sim.state.position.z = ramp.z + ramp.length * 0.3;
  sim.state.position.y = getOpenWorldDriveHeight(ramp.x + ramp.width + 4, ramp.z);
  sim.resetOnTrack();

  assert.ok(
    Math.abs(sim.state.position.x - ramp.x) >= ramp.width * 0.5 + 0.9,
    `resetOnTrack must push car clear of ramp side wall (x=${sim.state.position.x.toFixed(2)})`
  );
});

test('Airborne car flying over or dropping directly onto a tree NEVER gets stuck in the sky', () => {
  const track = new CoastalTrack(360, 'openworld');
  const sim = new VehicleSimulation(track, 3, 'solo');

  const tx = 20;
  const tz = -30;
  const baseY = getOpenWorldDriveHeight(tx, tz);
  setOpenWorldTreeColliders([
    { x: tx, z: tz, radius: 0.6, baseY, height: 8.5 },
    { x: tx + 2.4, z: tz + 1.8, radius: 0.6, baseY, height: 8.5 },
  ]);

  // Case 1: Flying fast over the tree at baseY + 11m must sail overhead with zero momentum loss
  sim.teleportToBiome('city');
  sim.state.position.x = tx;
  sim.state.position.z = tz - 4.0;
  sim.state.position.y = baseY + 11.0;
  sim.state.isAirborne = true;
  sim.state.altitudeAgl = 11.0;
  sim.state.velX = 0;
  sim.state.velZ = 42;
  sim.state.velY = 0;
  sim.state.speedMs = 42;
  sim.state.headingYaw = 0;

  for (let i = 0; i < 15; i++) {
    sim.step(1 / 60, { throttle: 0.5, brake: 0, steer: 0, handbrake: false }, true);
  }
  assert.ok(
    sim.state.position.z > tz + 2.0 && sim.state.velZ > 35,
    `Flying above tree must pass cleanly overhead without hitting a sky wall (z=${sim.state.position.z.toFixed(2)}, velZ=${sim.state.velZ.toFixed(1)})`
  );

  // Case 2: Dropping nearly straight down directly onto the tree trunk from 10m up must deflect cleanly and land on ground!
  sim.state.position.x = tx;
  sim.state.position.z = tz;
  sim.state.position.y = baseY + 10.0;
  sim.state.isAirborne = true;
  sim.state.airTimeSec = 0.4;
  sim.state.altitudeAgl = 10.0;
  sim.state.velX = 0.05;
  sim.state.velZ = 0.05;
  sim.state.velY = -1.0;
  sim.state.speedMs = 0.07;

  let landed = false;
  for (let i = 0; i < 150; i++) {
    sim.step(1 / 60, { throttle: 0, brake: 0, steer: 0, handbrake: false }, true);
    if (!sim.state.isAirborne && sim.state.altitudeAgl < 0.05) {
      landed = true;
      break;
    }
  }
  setOpenWorldTreeColliders([]);

  assert.equal(
    landed,
    true,
    `Car dropping onto a tree from the sky must smoothly slide off and land cleanly on ground (isAirborne=${sim.state.isAirborne}, agl=${sim.state.altitudeAgl.toFixed(2)}m)`
  );
  assert.ok(
    Math.hypot(sim.state.position.x - tx, sim.state.position.z - tz) >= 1.4,
    'Car must slide clear of the tree trunk upon landing'
  );
});

test('Foot-brake S + Steer at high speed performs smooth ABS trail-braking without abrupt drift snap', () => {
  const track = new CoastalTrack(360, 'freeroam');
  const sim = new VehicleSimulation(track, 3, 'solo');

  sim.state.velX = 0;
  sim.state.velZ = 46;
  sim.state.speedMs = 46;
  sim.state.speedKmh = 165.6;
  sim.state.headingYaw = 0;

  let peakSlipRad = 0;
  let peakYawAccelJump = 0;
  let prevYawVel = 0;
  for (let i = 0; i < 36; i++) {
    sim.step(1 / 60, { throttle: 0, brake: 1, steer: 1, handbrake: false }, true);
    peakSlipRad = Math.max(peakSlipRad, Math.abs(sim.state.driftAngle));
    peakYawAccelJump = Math.max(peakYawAccelJump, Math.abs(sim.state.yawVel - prevYawVel));
    prevYawVel = sim.state.yawVel;
  }

  assert.ok(
    peakSlipRad < 0.34,
    `ABS foot-brake + steer must stay mild trail-brake (<19 deg), got ${(peakSlipRad * 57.3).toFixed(1)} deg`
  );
  assert.ok(
    peakYawAccelJump < 0.35,
    `Foot-brake + steer must not inject an abrupt yaw spike (got ${peakYawAccelJump.toFixed(3)})`
  );
  assert.ok(sim.state.speedKmh < 130, 'ABS foot-brake must smoothly decelerate the car');
});

test('Two-zone water physics allows shallow Lagoon wading and auto-rescues buoyantly from deep water after 1.2s', () => {
  const track = new CoastalTrack(360, 'openworld');
  const sim = new VehicleSimulation(track, 3, 'solo');
  sim.teleportToBiome('lagoon');

  // Deep Emerald Lagoon center (>2.5m depth): must float buoyantly, then auto-rescue dry onto road after ~1.2s
  sim.state.position.x = 168;
  sim.state.position.z = 178;
  sim.state.velX = 16;
  sim.state.velZ = 0;
  sim.state.speedMs = 16;
  sim.state.headingYaw = Math.PI * 0.5;
  sim.solveGroundContactAndSuspension(1 / 60, 0, 0, true);

  let sawBuoyantFloat = false;
  let sawAutoRescue = false;
  for (let i = 0; i < 110; i++) {
    sim.step(1 / 60, { throttle: 0.6, brake: 0, steer: 0, handbrake: false }, true);
    if (sim.state.waterDepth > 0.8 && sim.state.waterBuoyancyTimer > 0.25) {
      sawBuoyantFloat = true;
      assert.ok(
        sim.state.position.y > sim.state.groundY + 1.0,
        'Deep water must apply upward Archimedes buoyancy instead of driving along the riverbed'
      );
    }
    if (sim.state.lastEvent === 'water_rescue') {
      sawAutoRescue = true;
      break;
    }
  }
  assert.equal(sawBuoyantFloat, true, 'Deep water must float the car buoyantly before rescue');
  assert.equal(sawAutoRescue, true, 'Deep water must trigger smooth auto-rescue after ~1.2s');
  assert.equal(sim.state.inWater, false, 'Auto-rescue must place the car dry on the nearest road');
  assert.ok(sim.state.speedKmh > 10, 'Auto-rescue must leave the car rolling cleanly forward');
});

test('Forza Brake-Then-Reverse requires stop + 0.18s pause before R engages and caps Reverse strictly at 32 km/h', () => {
  const track = new CoastalTrack(360, 'openworld');
  const sim = new VehicleSimulation(track, 3, 'solo');
  sim.teleportToBiome('city');

  // Accelerate cleanly forward to ~90 km/h
  for (let i = 0; i < 180; i++) {
    sim.step(1 / 60, { throttle: 1, brake: 0, steer: 0, handbrake: false }, true);
  }
  assert.ok(sim.state.speedKmh > 60, `Expected forward speed > 60 km/h (got ${sim.state.speedKmh.toFixed(1)})`);

  // Hold S / brake while moving forward (>3 km/h): must stay in forward gears (NEVER 'R') until stopped!
  let stopped = false;
  for (let i = 0; i < 240; i++) {
    sim.step(1 / 60, { throttle: 0, brake: 1, steer: 0, handbrake: false }, true);
    if (sim.state.speedMs > 3.0 / 3.6) {
      assert.notEqual(
        sim.state.gearLabel,
        'R',
        `Must NEVER display R while braking forward at ${sim.state.speedKmh.toFixed(1)} km/h`
      );
      assert.ok(sim.state.gear >= 1, 'Forward gears must remain engaged during foot braking');
    } else if (sim.state.speedKmh < 0.5) {
      stopped = true;
      break;
    }
  }
  assert.equal(stopped, true, 'Foot brake must bring car cleanly to a stop');
  assert.notEqual(sim.state.gearLabel, 'R', 'Reverse must not engage immediately before the 0.18s pause');

  // Hold S for 0.10s (<0.18s): still NOT in Reverse
  for (let i = 0; i < 6; i++) {
    sim.step(1 / 60, { throttle: 0, brake: 1, steer: 0, handbrake: false }, true);
  }
  assert.notEqual(sim.state.gearLabel, 'R', 'Reverse must wait for the full 0.18s brake-stop pause');

  // Hold S for another 4 seconds: engages R and caps top reverse speed strictly <= 32 km/h with zero drift/smoke
  let maxRevKmh = 0;
  for (let i = 0; i < 240; i++) {
    sim.step(1 / 60, { throttle: 0, brake: 1, steer: 0, handbrake: false }, true);
    maxRevKmh = Math.max(maxRevKmh, sim.state.speedKmh);
  }
  assert.equal(sim.state.gear, -1, 'Reverse gear (-1) must engage after 0.18s hold');
  assert.equal(sim.state.gearLabel, 'R', 'Gear label must display R in reverse');
  assert.ok(
    maxRevKmh >= 24 && maxRevKmh <= 32.2,
    `Reverse top speed must cap smoothly at 32 km/h (got ${maxRevKmh.toFixed(1)} km/h)`
  );
  assert.equal(sim.state.isDrifting, false, 'Reverse must never trigger drifting');
  assert.equal(sim.state.driftIntensity, 0, 'Reverse must keep driftIntensity at 0');
});


