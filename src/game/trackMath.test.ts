import test from 'node:test';
import assert from 'node:assert/strict';
import { CoastalTrack, ROAD_HALF_WIDTH } from './trackMath';

test('CoastalTrack forms a closed smooth loop with positive length', () => {
  const track = new CoastalTrack(360);
  assert.ok(track.totalLength > 1000, `Expected length > 1000m, got ${track.totalLength}`);

  const start = track.sampleAt(0, 0, false);
  const end = track.sampleAt(track.totalLength - 0.001, 0, false);
  const gap = Math.hypot(
    start.point.x - end.point.x,
    start.point.y - end.point.y,
    start.point.z - end.point.z
  );
  assert.ok(gap < 0.1, `Closed loop start/end gap too large: ${gap}`);
});

test('CoastalTrack frames remain orthonormal with banking and elevation slopes', () => {
  const track = new CoastalTrack(360);
  let minElevation = Infinity;
  let maxElevation = -Infinity;
  let maxBank = 0;

  for (let i = 0; i < 120; i++) {
    const s = (i / 120) * track.totalLength;
    const f = track.sampleAt(s, 0, false);

    const fLen = Math.hypot(f.forward.x, f.forward.y, f.forward.z);
    const rLen = Math.hypot(f.right.x, f.right.y, f.right.z);
    const uLen = Math.hypot(f.up.x, f.up.y, f.up.z);
    assert.ok(Math.abs(fLen - 1) < 1e-4);
    assert.ok(Math.abs(rLen - 1) < 1e-4);
    assert.ok(Math.abs(uLen - 1) < 1e-4);

    // Orthogonality check
    const dotFR = f.forward.x * f.right.x + f.forward.y * f.right.y + f.forward.z * f.right.z;
    const dotFU = f.forward.x * f.up.x + f.forward.y * f.up.y + f.forward.z * f.up.z;
    assert.ok(Math.abs(dotFR) < 1e-4);
    assert.ok(Math.abs(dotFU) < 1e-4);
    assert.ok(f.up.y > 0.85, 'Road normal must point generally upward');

    minElevation = Math.min(minElevation, f.point.y);
    maxElevation = Math.max(maxElevation, f.point.y);
    maxBank = Math.max(maxBank, Math.abs(f.bankAngle));
  }

  assert.ok(maxElevation - minElevation > 15, 'Track should have real cliffside elevation climbs');
  assert.ok(maxBank > 0.05, 'Track should have banked coastal corners');
});

test('CoastalTrack world projection accurately recovers s and lateral offset', () => {
  const track = new CoastalTrack(360);
  const targetS = track.totalLength * 0.37;
  const targetLat = 3.2;
  const sample = track.sampleAt(targetS, targetLat, false);

  const proj = track.projectWorld(sample.point.x, sample.point.z, targetS - 5);
  assert.ok(Math.abs(proj.s - targetS) < 1.5, `Expected s ~ ${targetS}, got ${proj.s}`);
  assert.ok(Math.abs(proj.lateral - targetLat) < 0.35, `Expected lateral ~ ${targetLat}, got ${proj.lateral}`);
  assert.ok(Math.abs(proj.lateral) < ROAD_HALF_WIDTH);
});

test('CoastalTrack includes a long high-speed straightaway from the start line', () => {
  const track = new CoastalTrack(560);
  assert.ok(track.totalLength > 1800, `Expected extended circuit > 1800m, got ${track.totalLength}`);

  // Check continuous low-curvature straight from s = 0 to s = 300m
  let maxAbsCurv = 0;
  for (let s = 0; s <= 300; s += 10) {
    const f = track.sampleAt(s, 0, false);
    maxAbsCurv = Math.max(maxAbsCurv, Math.abs(f.curvature));
  }
  assert.ok(maxAbsCurv < 0.0025, `Main straight should have minimal curvature, got ${maxAbsCurv}`);
});

test('CoastalTrack straight mode has zero curvature, wider 3-lane road, and seamless C2 wrap', () => {
  const straight = new CoastalTrack(480, 'straight');
  assert.equal(straight.mode, 'straight');
  assert.equal(straight.isClosedLoop, false);
  assert.equal(straight.laneOffsets.length, 3);
  assert.ok(straight.totalLength >= 2400);

  for (let s = 0; s < straight.totalLength; s += 80) {
    const f = straight.sampleAt(s, 0, false);
    assert.equal(f.curvature, 0, 'Straight mode must have strictly zero curvature');
    assert.equal(f.bankAngle, 0, 'Straight mode must have zero banking');
    assert.equal(f.point.x, 0, 'Centerline must remain strictly at x = 0');
  }

  // Verify exact seamless height & slope match at wrap boundary s = 0 vs s = totalLength
  const f0 = straight.sampleExtended(0, 0);
  const fEnd = straight.sampleExtended(straight.totalLength, 0);
  assert.ok(Math.abs(f0.point.y - fEnd.point.y) < 1e-6);
  assert.ok(Math.abs(f0.slopeGrade - fEnd.slopeGrade) < 1e-6);

  const proj = straight.projectWorld(-4.4, 1250);
  assert.ok(Math.abs(proj.s - 1250) < 0.01);
  assert.ok(Math.abs(proj.lateral - 4.4) < 0.01);
});
