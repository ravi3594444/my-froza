import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeFloatingOriginCell,
  InterpolatedPose,
  interpolatePoseBuffers,
  packPoseIntoBuffer,
  POSE_STRIDE,
} from './physicsProtocol';
import { AdaptiveQualityGovernor } from '../scene/adaptiveGovernor';
import {
  resolveOpenWorldCollision,
  setOpenWorldTreeColliders,
} from './openWorldMap';
import { CoastalTrack } from './trackMath';
import { VehicleSimulation } from './vehiclePhysics';

function makeEmptyPose(): InterpolatedPose {
  return {
    posX: 0,
    posY: 0,
    posZ: 0,
    fwdX: 0,
    fwdY: 0,
    fwdZ: 1,
    upX: 0,
    upY: 1,
    upZ: 0,
    leftX: 1,
    leftY: 0,
    leftZ: 0,
    headingYaw: 0,
    bodyHeave: 0,
    bodyPitch: 0,
    bodyRoll: 0,
    altitudeAgl: 0,
    steerAngle: 0,
    wheelSpinRad: 0,
    wheelOffsetY: [0, 0, 0, 0],
    wingLift: 0,
    wingAngleDeg: 0,
    brakeTemp: 0,
    brakeLightIntensity: 0,
    speedMs: 0,
    speedKmh: 0,
    mach: 0,
    rpm: 1200,
    gear: 1,
    boostActive: false,
    isDrifting: false,
    driftAngle: 0,
    driftIntensity: 0,
    isAirborne: false,
    airTimeSec: 0,
  };
}

test('Float64 pose packing and interpolation produce smooth orthonormal frames and snap on teleports', () => {
  const track = new CoastalTrack(360, 'openworld');
  const sim = new VehicleSimulation(track, 3, 'solo');
  const prev = new Float64Array(POSE_STRIDE);
  const curr = new Float64Array(POSE_STRIDE);
  const out = makeEmptyPose();

  packPoseIntoBuffer(sim.state, prev);
  for (let i = 0; i < 15; i++) {
    sim.step(1 / 60, { throttle: 1, brake: 0, steer: 0.35, handbrake: false }, true);
  }
  packPoseIntoBuffer(sim.state, curr);

  interpolatePoseBuffers(prev, curr, 0.5, out);
  assert.ok(
    Math.abs(out.posZ - (prev[2] + curr[2]) * 0.5) < 1e-6,
    'Midpoint interpolation must match exact midpoint position'
  );
  // Basis frame must remain strictly unit-length and orthogonal
  const fwdLen = Math.hypot(out.fwdX, out.fwdY, out.fwdZ);
  const upLen = Math.hypot(out.upX, out.upY, out.upZ);
  const leftLen = Math.hypot(out.leftX, out.leftY, out.leftZ);
  const dotFU = out.fwdX * out.upX + out.fwdY * out.upY + out.fwdZ * out.upZ;
  assert.ok(Math.abs(fwdLen - 1) < 1e-5 && Math.abs(upLen - 1) < 1e-5 && Math.abs(leftLen - 1) < 1e-5);
  assert.ok(Math.abs(dotFU) < 1e-5, 'Interpolated basis must remain orthonormal');

  // Verify teleport (> 45m jump) snaps directly to destination without flying through hills
  sim.teleportToBiome('lagoon');
  packPoseIntoBuffer(sim.state, curr);
  interpolatePoseBuffers(prev, curr, 0.25, out);
  assert.equal(out.posX, curr[0], 'Teleport must snap immediately to target X');
  assert.equal(out.posZ, curr[2], 'Teleport must snap immediately to target Z');
});

test('Camera-relative floating origin quantizes into stable 64m cells keeping GPU coordinates near zero', () => {
  const cell = computeFloatingOriginCell(312.4, -278.9, 64);
  assert.equal(cell.originX, 320);
  assert.equal(cell.originZ, -256);
  // Relative GPU coordinate stays strictly within [-32, +32] meters!
  assert.ok(Math.abs(312.4 - cell.originX) <= 32);
  assert.ok(Math.abs(-278.9 - cell.originZ) <= 32);
});

test('AdaptiveQualityGovernor steps down smoothly on lag spikes and recovers with hysteresis', () => {
  const gov = new AdaptiveQualityGovernor(false, 2);
  assert.equal(gov.getProfile().tier, 3);
  assert.equal(gov.getProfile().csmCascades, 3);

  // Feed sustained slow frames (36ms ~ 27 FPS) -> must step down
  let steppedDown = false;
  for (let i = 0; i < 40; i++) {
    if (gov.recordFrame(36)) steppedDown = true;
  }
  assert.equal(steppedDown, true, 'Governor must step down when frame times exceed 22.5ms');
  assert.ok(gov.getProfile().tier < 3);

  // Software WebGL governor stays locked on tier 0 without flapping
  const swGov = new AdaptiveQualityGovernor(true, 1);
  assert.equal(swGov.getProfile().tier, 0);
  assert.equal(swGov.recordFrame(8), false);
});

test('Solid Semi-Truck OBB collision prevents ghosting/teleporting through trucks even during hitCooldown', () => {
  const track = new CoastalTrack(360, 'openworld');
  const sim = new VehicleSimulation(track, 3, 'traffic');
  setOpenWorldTreeColliders([]);
  sim.teleportToBiome('city');

  // Place a heavy 18-wheeler semi-truck directly ahead of the player car
  const truck = sim.traffic.find((t) => t.vehicleClass === 'semi') ?? sim.traffic[0];
  assert.ok(truck, 'Traffic must contain at least one semi-truck');
  truck.vehicleClass = 'semi';
  truck.halfLength = 8.4;
  truck.halfWidth = 1.48;
  truck.speedMs = 0;
  const fx = Math.sin(sim.state.headingYaw);
  const fz = Math.cos(sim.state.headingYaw);
  truck.frame.forward = { x: fx, y: 0, z: fz };
  truck.x = sim.state.position.x + fx * 16;
  truck.z = sim.state.position.z + fz * 16;
  truck.y = sim.state.position.y;

  // Drive full throttle straight into the truck across 90 fixed steps (well past initial touch into hitCooldown > 0)
  sim.state.velX = fx * 42;
  sim.state.velZ = fz * 42;
  sim.state.speedMs = 42;
  let everPenetratedCore = false;
  for (let i = 0; i < 90; i++) {
    // Keep truck stationary at its exact spot to test pure OBB barrier solidity
    truck.speedMs = 0;
    truck.frame.forward = { x: fx, y: 0, z: fz };
    sim.step(1 / 120, { throttle: 1, brake: 0, steer: 0, handbrake: false }, true);
    const dx = sim.state.position.x - truck.x;
    const dz = sim.state.position.z - truck.z;
    const tFx = truck.frame.forward.x;
    const tFz = truck.frame.forward.z;
    const tRx = tFz;
    const tRz = -tFx;
    const localF = dx * tFx + dz * tFz;
    const localR = dx * tRx + dz * tRz;
    // Player car center must NEVER enter inside the truck's physical steel hull
    if (Math.abs(localF) < truck.halfLength - 0.15 && Math.abs(localR) < truck.halfWidth - 0.15) {
      everPenetratedCore = true;
    }
  }
  assert.equal(
    everPenetratedCore,
    false,
    'Car must never penetrate or teleport through a semi-truck OBB hull'
  );
  // Car must not have passed through to the far side of the truck
  const finalFwd =
    (sim.state.position.x - truck.x) * fx + (sim.state.position.z - truck.z) * fz;
  assert.ok(
    finalFwd < 0,
    `Car must stay deflected in front of the truck (got localF=${finalFwd.toFixed(2)}m)`
  );
});

test('Solid Tree Trunk spatial-hash colliders stop and deflect the car cleanly in Open World', () => {
  const track = new CoastalTrack(360, 'openworld');
  const sim = new VehicleSimulation(track, 3, 'solo');
  sim.teleportToBiome('lagoon');

  const fx = Math.sin(sim.state.headingYaw);
  const fz = Math.cos(sim.state.headingYaw);
  const treeX = sim.state.position.x + fx * 12;
  const treeZ = sim.state.position.z + fz * 12;
  const treeRadius = 0.72;
  setOpenWorldTreeColliders([{ x: treeX, z: treeZ, radius: treeRadius }]);

  // Direct spatial-hash collision check
  const directHit = resolveOpenWorldCollision(treeX - fx * 0.4, treeZ - fz * 0.4, 1.05);
  assert.equal(directHit.hit, true);
  assert.equal(directHit.kind, 'tree');

  // Drive straight into the tree trunk and assert the car never passes through its center
  sim.state.velX = fx * 34;
  sim.state.velZ = fz * 34;
  sim.state.speedMs = 34;
  let passedThroughTree = false;
  for (let i = 0; i < 70; i++) {
    sim.step(1 / 120, { throttle: 1, brake: 0, steer: 0, handbrake: false }, true);
    const dist = Math.hypot(sim.state.position.x - treeX, sim.state.position.z - treeZ);
    if (dist < treeRadius + 0.5) {
      passedThroughTree = true;
    }
  }
  assert.equal(passedThroughTree, false, 'Car must never drive through a solid tree trunk');
  const finalAlong = (sim.state.position.x - treeX) * fx + (sim.state.position.z - treeZ) * fz;
  assert.ok(
    finalAlong < 0,
    `Car must bounce off the front of the tree trunk instead of teleporting past (along=${finalAlong.toFixed(2)}m)`
  );

  // Clean up shared static collider grid after test
  setOpenWorldTreeColliders([]);
});
