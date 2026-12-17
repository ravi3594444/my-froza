import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearChunkTreeColliders,
  getLagoonWaterInfo,
  getOpenWorldBiome,
  getOpenWorldDriveHeight,
  getOpenWorldRoadProximity,
  getOpenWorldTerrainHeight,
  getOpenWorldVisualTerrainY,
  highlandPassZ,
  junglePassX,
  LAGOON_CENTER_X,
  LAGOON_CENTER_Z,
  LAGOON_WATER_Y,
  OPEN_WORLD_BUILDINGS,
  OPEN_WORLD_JUMP_RAMPS,
  OPEN_WORLD_SPAWNS,
  resolveOpenWorldCollision,
  sampleOpenWorld,
  setChunkTreeColliders,
  setOpenWorldTreeColliders,
} from './openWorldMap';

test('Open World covers all 5 distinct biomes with valid heights and orthonormal normals', () => {
  const biomes = ['city', 'jungle', 'lagoon', 'highlands', 'coast'] as const;
  for (const b of biomes) {
    const sp = OPEN_WORLD_SPAWNS[b];
    const sample = sampleOpenWorld(sp.x, sp.z);
    assert.equal(sample.biome, b, `Spawn ${b} should sit inside its own biome`);
    assert.ok(Number.isFinite(sample.y) && sample.y > 2, `Spawn ${b} should be above ocean water`);
    const nLen = Math.hypot(sample.normal.x, sample.normal.y, sample.normal.z);
    assert.ok(Math.abs(nLen - 1) < 1e-4, `Normal at ${b} should be unit-length`);
    assert.ok(sample.normal.y > 0.72, `Spawn ${b} should be on smooth drivable slope`);
  }

  // Highlands & Jungle terrain should feature real 3D vertical elevation relief (not flat)
  let minY = Infinity;
  let maxY = -Infinity;
  for (let x = -400; x <= 400; x += 40) {
    for (let z = -340; z <= 400; z += 40) {
      const y = getOpenWorldTerrainHeight(x, z);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
  }
  assert.ok(maxY - minY > 24, `Expected >= 24m of 3D terrain elevation relief, got ${(maxY - minY).toFixed(1)}m`);
});

test('Visual terrain mesh is cleanly depressed beneath all paved roads and Crystal Lagoon/River Bridge has valid depth', () => {
  // Verify ZERO terrain overlap across City, Jungle Pass, Highland Pass, and River Bridge
  const testPts: Array<[number, number, string]> = [
    [0, 0, 'Downtown Center'],
    [115, 148, 'Lagoon Waterfront Road'],
    [junglePassX(242), 242, 'Jungle Pass'],
    [junglePassX(320), 320, 'Upper Jungle Pass'],
    [278, highlandPassZ(278), 'Highland Pass'],
    [192, highlandPassZ(192), 'Crystal River Bridge'],
  ];
  for (const [x, z, label] of testPts) {
    const driveY = getOpenWorldDriveHeight(x, z);
    const visTerrainY = getOpenWorldVisualTerrainY(x, z);
    assert.ok(
      visTerrainY < driveY - 0.3,
      `${label}: visual terrain (${visTerrainY.toFixed(2)}) must sit well below drive asphalt (${driveY.toFixed(2)})`
    );
  }

  // Emerald Lagoon Pond has deep crystal water at its center
  const lagoonCenter = getLagoonWaterInfo(LAGOON_CENTER_X, LAGOON_CENTER_Z);
  assert.equal(lagoonCenter.inWater, true);
  assert.ok(lagoonCenter.depth > 2.5, `Lagoon center depth should exceed 2.5m, got ${lagoonCenter.depth.toFixed(2)}m`);

  // Crystal River Bridge deck sits safely above the flowing river below
  const bridgeX = 192;
  const bridgeZ = highlandPassZ(bridgeX);
  const bridgeInfo = getLagoonWaterInfo(bridgeX, bridgeZ);
  assert.equal(bridgeInfo.isBridgeDeck, true, 'East Highland Pass over Crystal River must be a bridge deck');
  assert.ok(
    getOpenWorldDriveHeight(bridgeX, bridgeZ) > LAGOON_WATER_Y + 5.0,
    'River Bridge deck must clear water level by at least 5m'
  );
});

test('Downtown skyscrapers never block paved city boulevards or spawn points, and resolve solid collisions', () => {
  assert.ok(OPEN_WORLD_BUILDINGS.length >= 20, 'City should have at least 20 skyscrapers');

  // Every spawn point must be completely clear of buildings & deep water
  for (const sp of Object.values(OPEN_WORLD_SPAWNS)) {
    const res = resolveOpenWorldCollision(sp.x, sp.z, 1.5);
    assert.equal(res.hit, false, `Spawn ${sp.biome} must not intersect any building or deep water`);
  }

  // Every building center must stay outside paved roads
  for (const b of OPEN_WORLD_BUILDINGS) {
    const road = getOpenWorldRoadProximity(b.x, b.z);
    assert.equal(road.onRoad, false, `Building #${b.id} at (${b.x},${b.z}) must not sit on a road`);
  }

  // Driving into a building triggers clean outward AABB deflection
  const firstB = OPEN_WORLD_BUILDINGS[0];
  const insideHit = resolveOpenWorldCollision(firstB.x + firstB.width * 0.45, firstB.z, 1.45);
  assert.equal(insideHit.hit, true);
  assert.equal(insideHit.kind, 'building');
  assert.ok(insideHit.x >= firstB.x + firstB.width * 0.5 + 1.4, 'Car should be pushed cleanly outside building wall');

  // Driving past island beach shoreline clamps back onto land
  const shoreHit = resolveOpenWorldCollision(590, 0, 1.45);
  assert.equal(shoreHit.hit, true);
  assert.equal(shoreHit.kind, 'shore');
  assert.ok(shoreHit.x < 560, 'Car should stay on coastal beach above ocean');

  // Biome classifier returns expected zones
  assert.equal(getOpenWorldBiome(0, 0), 'city');
  assert.equal(getOpenWorldBiome(-60, 310), 'jungle');
  assert.equal(getOpenWorldBiome(LAGOON_CENTER_X, LAGOON_CENTER_Z), 'lagoon');
  assert.equal(getOpenWorldBiome(320, 60), 'highlands');
  assert.equal(getOpenWorldBiome(0, -300), 'coast');
});

test('Chunk-scoped tree colliders clear completely on chunk unload so zero invisible walls remain', () => {
  setOpenWorldTreeColliders([]);
  setChunkTreeColliders('chunk_test_a', [{ x: 18, z: 24, radius: 0.6 }]);
  setChunkTreeColliders('chunk_test_b', [{ x: -18, z: 24, radius: 0.6 }]);

  assert.equal(resolveOpenWorldCollision(18.5, 24, 1.04).hit, true, 'Loaded chunk A tree must collide');
  assert.equal(resolveOpenWorldCollision(-18.5, 24, 1.04).hit, true, 'Loaded chunk B tree must collide');

  clearChunkTreeColliders('chunk_test_a');
  assert.equal(
    resolveOpenWorldCollision(18.5, 24, 1.04).hit,
    false,
    'Unloaded chunk A must leave ZERO invisible walls behind'
  );
  assert.equal(
    resolveOpenWorldCollision(-18.5, 24, 1.04).hit,
    true,
    'Unloading chunk A must preserve loaded chunk B colliders'
  );

  setOpenWorldTreeColliders([]);
});

test('Danger-Sign jump ramp blocks side and rear under-deck impacts while leaving front entry open', () => {
  const ramp = OPEN_WORLD_JUMP_RAMPS.find((r) => r.id === 'downtown-express')!;
  const groundY = getOpenWorldTerrainHeight(ramp.x, ramp.z);

  // Hitting the high side wall at ground level must deflect horizontally instead of teleporting onto the +2.75m deck
  const sideHit = resolveOpenWorldCollision(
    ramp.x + ramp.width * 0.5 + 0.3,
    ramp.z + ramp.length * 0.25,
    1.04,
    groundY
  );
  assert.equal(sideHit.hit, true, 'Side impact below elevated ramp deck must deflect horizontally');
  assert.equal(sideHit.kind, 'building');
  assert.ok(sideHit.nx > 0.9, 'Side wall normal must push car cleanly outward laterally');

  // Hitting the vertical rear face at ground level must deflect rearward
  const rearHit = resolveOpenWorldCollision(
    ramp.x,
    ramp.z + ramp.length * 0.5 + 0.3,
    1.04,
    groundY
  );
  assert.equal(rearHit.hit, true, 'Rear impact against vertical back of ramp must deflect');
  assert.ok(rearHit.nz > 0.9, 'Rear wall normal must push car cleanly outward away from launch lip');

  // Entering from the low front entry apron must NEVER block normal ramp launches
  const frontEntry = resolveOpenWorldCollision(
    ramp.x,
    ramp.z - ramp.length * 0.5 + 0.5,
    1.04,
    groundY
  );
  assert.equal(frontEntry.hit, false, 'Front ramp entry apron must remain unobstructed');
});

test('Tree & boulder colliders enforce true 3D height bounds and Crystal River Bridge has no floating off-deck shelf', () => {
  setOpenWorldTreeColliders([
    { x: 24, z: 32, radius: 0.65, baseY: 18.0, height: 8.5 },
  ]);

  // Ground-level impact inside trunk height collides cleanly
  assert.equal(
    resolveOpenWorldCollision(24.4, 32, 1.04, 18.2).hit,
    true,
    'Car at ground height must collide with solid tree trunk'
  );

  // Flying OVER the tree above baseY + height must sail cleanly overhead with zero mid-air sky wall!
  assert.equal(
    resolveOpenWorldCollision(24.0, 32, 1.04, 27.2).hit,
    false,
    'Airborne car flying above tree height must NEVER hit an infinite-height sky pillar'
  );

  // Driving underneath a tree perched high on a cliff above the car must not collide
  assert.equal(
    resolveOpenWorldCollision(24.0, 32, 1.04, 14.0).hit,
    false,
    'Car far below a cliff-top tree must not collide with its trunk'
  );
  setOpenWorldTreeColliders([]);

  // Off-deck riverbank spots beside Crystal River Bridge must closely match visual terrain (no 13m floating sky floor!)
  const bridgeX = 196;
  const bridgeCenterZ = highlandPassZ(bridgeX);
  const offDeckZ = bridgeCenterZ + 16.5; // Outside the 10.1m perpendicular bridge deck width, over the riverbank
  const offDeckDriveY = getOpenWorldDriveHeight(bridgeX, offDeckZ);
  const offDeckVisY = getOpenWorldVisualTerrainY(bridgeX, offDeckZ);
  assert.ok(
    Math.abs(offDeckDriveY - offDeckVisY) < 0.25,
    `Off-deck riverbank beside Crystal River Bridge must not have a floating physics floor (driveY=${offDeckDriveY.toFixed(2)}, visY=${offDeckVisY.toFixed(2)})`
  );
});


