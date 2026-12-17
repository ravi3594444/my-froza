import test from 'node:test';
import assert from 'node:assert/strict';
import { SpatialChunkStreamer } from './openWorldStreamer';

test('SpatialChunkStreamer loads only nearby/in-view biome chunks and leaves distant behind-camera chunks unloaded', () => {
  const streamer = new SpatialChunkStreamer<{ id: string }>();
  const built: string[] = [];
  const disposed: string[] = [];

  const register = (id: string, cx: number, cz: number, radius: number) => {
    streamer.registerChunk({
      id,
      cx,
      cz,
      radius,
      loadDist: 210,
      unloadDist: 280,
      build: () => {
        built.push(id);
        return { id };
      },
      dispose: (inst) => {
        disposed.push(inst.id);
      },
    });
  };

  register('city', 0, 0, 140);
  register('lagoon', 140, 165, 110);
  register('coast', -80, -340, 120);

  // Player in Lagoon facing North (+Z): Lagoon & nearby City load, distant South Coast behind camera stays unloaded!
  streamer.update(115, 150, 0, 1, 115, 160);
  const s1 = streamer.getStats();
  assert.ok(s1.loadedIds.includes('lagoon'), 'Lagoon must be loaded when standing in it');
  assert.ok(!s1.loadedIds.includes('coast'), 'Far South Coast behind camera must stay unloaded');
  assert.equal(disposed.length, 0);
});

test('SpatialChunkStreamer unloads behind-camera chunks and invokes GPU dispose when driving far away, then reloads on return', () => {
  const streamer = new SpatialChunkStreamer<{ id: string }>();
  const disposed: string[] = [];

  streamer.registerChunk({
    id: 'lagoon',
    cx: 140,
    cz: 165,
    radius: 100,
    loadDist: 200,
    unloadDist: 260,
    build: () => ({ id: 'lagoon' }),
    dispose: (inst) => disposed.push(inst.id),
  });
  streamer.registerChunk({
    id: 'coast',
    cx: -80,
    cz: -340,
    radius: 110,
    loadDist: 200,
    unloadDist: 260,
    build: () => ({ id: 'coast' }),
    dispose: (inst) => disposed.push(inst.id),
  });

  // Start at Lagoon
  streamer.update(115, 155, 0, 1, 115, 165);
  assert.deepEqual(streamer.getStats().loadedIds, ['lagoon']);

  // Drive/teleport to South Coast looking South (-Z): Lagoon is far behind -> MUST unload & dispose!
  streamer.update(-60, -330, 0, -1, -60, -340);
  const s2 = streamer.getStats();
  assert.deepEqual(s2.loadedIds, ['coast']);
  assert.deepEqual(disposed, ['lagoon']);
  assert.equal(s2.totalDisposals, 1);

  // Teleport back to Lagoon: Coast unloads & disposes, Lagoon rebuilds cleanly!
  streamer.update(115, 155, 0, 1, 115, 165);
  const s3 = streamer.getStats();
  assert.deepEqual(s3.loadedIds, ['lagoon']);
  assert.deepEqual(disposed, ['lagoon', 'coast']);
  assert.equal(s3.totalBuilds, 3);
  assert.equal(s3.totalDisposals, 2);

  streamer.disposeAll();
  assert.equal(streamer.getStats().loadedIds.length, 0);
  assert.equal(streamer.getStats().totalDisposals, 3);
});
