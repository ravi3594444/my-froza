import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDangerSignStars,
  computeSpeedTrapStars,
  HorizonSkillChainManager,
} from './skillChain';
import { OPEN_WORLD_SPEED_TRAPS } from './openWorldMap';

test('HorizonSkillChainManager builds multiplier up to 10x, banks cleanly after 3.0s idle, and shatters on crash', () => {
  const mgr = new HorizonSkillChainManager({
    speedTraps: {},
    dangerSigns: {},
    bestSkillChain: 0,
    duelsWon: 0,
  });

  for (let i = 0; i < 6; i++) {
    mgr.addSkillEvent('E-DRIFT', 300, 0.5);
  }
  assert.equal(mgr.points, 1800);
  assert.ok(mgr.multiplier >= 4, `Multiplier should climb (got ${mgr.multiplier}x)`);

  // Step 3.1s idle -> banks points * multiplier
  const expectedBank = mgr.points * mgr.multiplier;
  for (let i = 0; i < 65; i++) {
    mgr.step({
      dt: 0.05,
      activeDriving: true,
      speedKmh: 90,
      isDrifting: false,
      driftAngleDeg: 0,
      handbrake: false,
      isAirborne: false,
      carX: 0,
      carZ: 0,
      isOpenWorld: true,
      nearestRivalDistM: 100,
    });
  }
  assert.equal(mgr.bankedTotal, expectedBank);
  assert.equal(mgr.points, 0);
  assert.equal(mgr.status, 'banked');

  // New chain shatters on hard crash
  mgr.addSkillEvent('NEAR MISS', 500, 1.0);
  assert.equal(mgr.points, 500);
  mgr.shatterOnCrash();
  assert.equal(mgr.points, 0);
  assert.equal(mgr.status, 'broken');
});

test('Speed Trap triggers 1-3 Star rating, personal best, and Rival Street Duel activates and completes', () => {
  const trap = OPEN_WORLD_SPEED_TRAPS[0];
  assert.equal(computeSpeedTrapStars(trap.starSpeedsKmh[2] + 5, trap), 3);
  assert.equal(computeSpeedTrapStars(trap.starSpeedsKmh[1] + 2, trap), 2);
  assert.equal(computeSpeedTrapStars(trap.starSpeedsKmh[0] + 1, trap), 1);
  assert.equal(computeDangerSignStars(100), 3);
  assert.equal(computeDangerSignStars(65), 2);

  const mgr = new HorizonSkillChainManager({
    speedTraps: {},
    dangerSigns: {},
    bestSkillChain: 0,
    duelsWon: 0,
  });

  // Blast through Speed Trap gate at 3-star speed
  const res = mgr.step({
    dt: 0.016,
    activeDriving: true,
    speedKmh: trap.starSpeedsKmh[2] + 12,
    isDrifting: false,
    driftAngleDeg: 0,
    handbrake: false,
    isAirborne: false,
    carX: trap.x,
    carZ: trap.z,
    isOpenWorld: true,
    nearestRivalDistM: 18,
  });
  assert.equal(res.speedTrapTriggered?.id, trap.id);
  assert.equal(mgr.banner?.stars, 3);
  assert.equal(mgr.banner?.isPersonalBest, true);
  assert.equal(mgr.duel.promptAvailable, true);

  // Trigger Rival Street Duel and arrive at target landmark
  assert.equal(mgr.startRivalDuel(trap.x, trap.z), true);
  assert.equal(mgr.duel.active, true);
  mgr.step({
    dt: 0.016,
    activeDriving: true,
    speedKmh: 160,
    isDrifting: false,
    driftAngleDeg: 0,
    handbrake: false,
    isAirborne: false,
    carX: mgr.duel.targetX,
    carZ: mgr.duel.targetZ,
    isOpenWorld: true,
    nearestRivalDistM: 50,
  });
  assert.equal(mgr.duel.active, false);
  assert.equal(mgr.duel.result, 'won');
});
