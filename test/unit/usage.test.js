import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Usage } from '../../src/usage.js';

/** A store that only remembers what was removed. `slow` holds removals until released. */
function setup(maxBytes, { slow = false } = {}) {
  const removed = [];
  const waiting = [];
  const limits = { tiles: { maxBytes }, kept: { maxBytes: null } };
  const store = {
    remove: async (kind, path) => { if (slow) await new Promise((done) => waiting.push(done)); removed.push(path); },
    list: async () => ({ files: [], next: null }),
  };
  const usage = new Usage({ store, kinds: { get: (k) => limits[k], list: () => Object.keys(limits).map((name) => ({ name })) }, say: () => {} });
  const add = (kind, path, size) => usage.whileStoring(kind, path, async () => ({ size }));
  return { usage, store, removed, waiting, limits, add };
}

test('past the limit, the oldest go until nine tenths of it is used', async () => {
  const { usage, removed, add } = setup(1000);
  for (let i = 1; i <= 10; i += 1) await add('tiles', `t${i}`, 100);
  assert.deepEqual(removed, []);
  await add('tiles', 't11', 100);
  await usage.rotate('tiles');
  assert.deepEqual(removed, ['t1', 't2']);
  assert.equal(usage.of('tiles').bytes, 900);
  assert.equal(usage.of('tiles').files, 9);
});

test('a file stored again becomes the newest, and is counted once', async () => {
  const { usage, removed, add } = setup(300);
  await add('tiles', 'a', 100); await add('tiles', 'b', 100); await add('tiles', 'a', 150);
  assert.equal(usage.of('tiles').bytes, 250);
  await add('tiles', 'c', 100);
  await usage.rotate('tiles');
  assert.deepEqual(removed, ['b']);
});

test('a kind with no limit never loses a file', async () => {
  const { usage, removed, add } = setup(1);
  for (let i = 0; i < 50; i += 1) await add('kept', `k${i}`, 1e12);
  await usage.rotate('kept');
  assert.deepEqual(removed, []);
});

test('a lowered limit applies at once', async () => {
  const { usage, removed, limits, add } = setup(1000);
  for (let i = 1; i <= 10; i += 1) await add('tiles', `t${i}`, 100);
  limits.tiles.maxBytes = 500;
  assert.deepEqual(await usage.rotate('tiles'), { files: 6, bytes: 600 });
  assert.equal(removed.length, 6);
});

test('a file being stored again is not removed under it', async () => {
  const { usage, waiting, limits, add } = setup(1000, { slow: true });
  await add('tiles', 'a', 600); await add('tiles', 'b', 300);
  limits.tiles.maxBytes = 500;
  const rotation = usage.rotate('tiles');
  await new Promise((done) => setImmediate(done));
  let stored = false;
  const again = usage.whileStoring('tiles', 'a', async () => { stored = true; return { size: 50 }; });
  await new Promise((done) => setImmediate(done));
  assert.equal(stored, false, 'it waits for the removal to finish');
  while (waiting.length) waiting.shift()();
  await rotation; await again;
  assert.equal(usage.of('tiles').bytes, 350);
});

test('after a restart the order is by when each was stored', async () => {
  const { usage, store, removed } = setup(250);
  store.list = async (kind) => ({ files: kind === 'tiles' ? [{ path: 'a', size: 100, modified: '2026-03-01' }, { path: 'b', size: 100, modified: '2026-01-01' }, { path: 'c', size: 100, modified: '2026-02-01' }] : [], next: null });
  await usage.load();
  await usage.rotate('tiles');
  assert.deepEqual(removed, ['b']);
});
