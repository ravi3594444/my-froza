import assert from 'node:assert/strict';
import test from 'node:test';
import { computeReflectedCameraState } from './stradaRoadMirror';

test('computeReflectedCameraState mirrors camera position, forward ray, and up vector across flat road plane', () => {
  const out = computeReflectedCameraState({
    position: { x: 10, y: 18, z: -5 },
    forward: { x: 0, y: -0.2, z: 0.98 },
    up: { x: 0, y: 0.98, z: 0.2 },
    planePoint: { x: 10, y: 16, z: -5 },
    planeNormal: { x: 0, y: 1, z: 0 },
    fov: 50,
  });

  // 2m above plane -> mirrored 2m below plane (y = 14)
  assert.ok(Math.abs(out.position.x - 10) < 1e-6);
  assert.ok(Math.abs(out.position.y - 14) < 1e-6);
  assert.ok(Math.abs(out.position.z - -5) < 1e-6);

  // Downward pitch (-0.2) reflects upward (+0.2)
  assert.ok(Math.abs(out.lookAt.y - (14 + 0.2)) < 1e-6);
  assert.ok(Math.abs(out.lookAt.z - (-5 + 0.98)) < 1e-6);

  // Up vector reflects cleanly across Y plane
  assert.ok(Math.abs(out.up.y - -0.98) < 1e-6);
  // Includes Strada's +4 degree margin
  assert.equal(out.fov, 54);
});

test('computeReflectedCameraState handles unnormalized and sloped normals without NaN', () => {
  const out = computeReflectedCameraState({
    position: { x: 0, y: 5, z: 0 },
    forward: { x: 0, y: 0, z: 1 },
    up: { x: 0, y: 1, z: 0 },
    planePoint: { x: 0, y: 3, z: 0 },
    planeNormal: { x: 0.2, y: 2.0, z: 0 },
    fov: 108,
  });

  assert.ok(Number.isFinite(out.position.x));
  assert.ok(Number.isFinite(out.position.y));
  assert.ok(Number.isFinite(out.lookAt.y));
  assert.ok(out.position.y < 3);
  assert.equal(out.fov, 110);
});
