import assert from 'node:assert/strict';
import test from 'node:test';
import { CoastalTrack } from './trackMath';
import { VehicleSimulation } from './vehiclePhysics';
import { evaluateStoryChapter, STORY_CHAPTERS } from './storyCampaign';

test('Story Campaign has 5 chapters covering Morning, Sunset, Night, Trucks, Rivals, and Drift Park', () => {
  assert.equal(STORY_CHAPTERS.length, 5);
  assert.equal(STORY_CHAPTERS[0].timeOfDay, 'morning');
  assert.equal(STORY_CHAPTERS[1].trafficMode, 'traffic');
  assert.equal(STORY_CHAPTERS[2].trackMode, 'freeroam');
  assert.equal(STORY_CHAPTERS[2].timeOfDay, 'sunset');
  assert.equal(STORY_CHAPTERS[3].timeOfDay, 'night');
  assert.equal(STORY_CHAPTERS[3].trafficMode, 'rivals');
  assert.equal(STORY_CHAPTERS[4].targetMach, 3.0);
});

test('evaluateStoryChapter computes partial progress and completion accurately', () => {
  const ch1 = STORY_CHAPTERS[0];
  const half = evaluateStoryChapter(ch1, {
    completedLaps: 0,
    topSpeedKmh: 280,
    maxMach: 0.23,
    overtakes: 0,
    driftScore: 0,
  });
  assert.equal(half.completed, false);
  assert.equal(half.progressRatio, 0.5);

  const done = evaluateStoryChapter(ch1, {
    completedLaps: 1,
    topSpeedKmh: 310,
    maxMach: 0.25,
    overtakes: 0,
    driftScore: 0,
  });
  assert.equal(done.completed, true);
  assert.equal(done.progressRatio, 1);

  const ch5 = STORY_CHAPTERS[4];
  const ch5Done = evaluateStoryChapter(ch5, {
    completedLaps: 0,
    topSpeedKmh: 4000,
    maxMach: 3.4,
    overtakes: 5,
    driftScore: 0,
  });
  assert.equal(ch5Done.completed, true);
});

test('Highway traffic mode spawns 18-wheeler semi-trucks and box trucks with realistic envelopes', () => {
  const track = new CoastalTrack(220, 'straight');
  const sim = new VehicleSimulation(track, 3, 'traffic');

  const semis = sim.traffic.filter((v) => v.vehicleClass === 'semi');
  const boxTrucks = sim.traffic.filter((v) => v.vehicleClass === 'boxtruck');
  assert.ok(semis.length >= 2, `expected at least 2 semi-trucks, got ${semis.length}`);
  assert.ok(boxTrucks.length >= 1, `expected at least 1 box truck, got ${boxTrucks.length}`);

  for (const semi of semis) {
    assert.ok(semi.halfLength > 5.5, 'semi-truck halfLength should reflect full tractor+trailer length');
    assert.ok(semi.halfWidth > 1.2, 'semi-truck halfWidth should be wider than passenger cars');
  }

  sim.setTrafficMode('rivals');
  assert.ok(sim.traffic.every((v) => v.vehicleClass === 'mclaren'), 'rivals mode should spawn only McLarens');

  sim.setTrafficMode('solo');
  assert.equal(sim.traffic.length, 0, 'solo mode should clear all traffic');
});
