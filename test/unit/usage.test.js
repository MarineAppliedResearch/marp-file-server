import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Usage } from '../../src/usage.js';

/** A store that only remembers what was removed. `slow` holds removals until released. */
function setup(maxBytes, { slow = false } = {}) {
  const removed = [];
  const waiting = [];
  const limits = { tiles: { maxBytes }, kept: { maxBytes: null } };
  const store = {
    removeMany: async (kind, paths) => { if (slow) await new Promise((done) => waiting.push(done)); removed.push(...paths); return new Set(); },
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

/** Thumbnails and full frames under one limit, as MARP has them. */
function shared(takeFrom, maxBytes = 1000) {
  const removed = [];
  const told = [];
  const about = { removeFirst: 'least-viewed', keep: false, maxBytes: null };
  const limit = { name: 'pictures', kinds: ['full-frames', 'thumbnails'], maxBytes, reduceToPercent: 50, takeFrom };
  const usage = new Usage({
    store: { removeMany: async (kind, paths) => { removed.push(...paths.map((p) => `${kind}/${p}`)); return new Set(); } },
    kinds: { get: () => about, list: () => [], limitOf: () => limit },
    removals: { add: async (files) => { told.push(...files.map((f) => `${f.name}/${f.path}`)); } }, viewGapMs: 0, say: () => {},
  });
  const add = async (kind, path, size = 100) => { await usage.whileStoring(kind, path, async () => ({ size })); await new Promise((d) => setTimeout(d, 2)); };
  return { usage, removed, told, add, limit };
}

test('under a shared limit, the kind listed first goes first, whatever its age', async () => {
  const { usage, removed, told, add } = shared('listed-order');
  for (const n of [1, 2, 3, 4, 5]) await add('thumbnails', `t${n}`);
  for (const n of [1, 2, 3, 4, 5, 6]) await add('full-frames', `f${n}`);
  await usage.rotate('thumbnails');
  assert.deepEqual(removed, [1, 2, 3, 4, 5, 6].map((n) => `full-frames/f${n}`));
  assert.deepEqual(told, removed);
  assert.equal(usage.of('thumbnails').files, 5);
});

test('under a shared limit, whichever is oldest can go first instead', async () => {
  const { usage, removed, add } = shared('oldest-of-all');
  for (const n of [1, 2, 3, 4, 5]) { await add('thumbnails', `t${n}`); await add('full-frames', `f${n}`); }
  await add('thumbnails', 'last');
  await usage.rotate('full-frames');
  assert.deepEqual(removed.sort(), ['full-frames/f1', 'full-frames/f2', 'full-frames/f3', 'thumbnails/t1', 'thumbnails/t2', 'thumbnails/t3']);
});

test('a file that was looked at outlives older and newer ones that were not', async () => {
  const { usage, removed, add } = shared('listed-order');
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) await add('full-frames', `f${n}`);
  usage.viewed('full-frames', 'f1');
  usage.viewed('full-frames', 'not there');
  await add('full-frames', 'f11');
  await usage.rotate('full-frames');
  assert.deepEqual(removed, [2, 3, 4, 5, 6, 7].map((n) => `full-frames/f${n}`));
});

test('raising the limit part way stops the removing', async () => {
  const { usage, removed, add, limit } = shared('listed-order', 10_000);
  for (let n = 0; n < 900; n += 1) await usage.whileStoring('full-frames', `f${n}`, async () => ({ size: 10 }));
  usage.store.removeMany = async (kind, paths) => { removed.push(...paths); limit.maxBytes = 1_000_000; return new Set(); };
  limit.maxBytes = 1000;
  await usage.rotate('full-frames');
  assert.equal(removed.length, 500); // the one batch already begun
});

test('storing waits for removing, so a limit is never passed by much', async () => {
  const { usage, limit } = shared('listed-order', 10_000);
  let most = 0;
  usage.store.removeMany = async () => { await new Promise((d) => setTimeout(d, 5)); return new Set(); };
  let n = 0;
  await Promise.all(Array.from({ length: 20 }, async () => {
    while (n < 3000) {
      await usage.whileStoring('thumbnails', `t${n++}`, async () => ({ size: 10 }));
      most = Math.max(most, usage.of('thumbnails').bytes);
    }
  }));
  assert.ok(most <= limit.maxBytes * 1.02 + 200, String(most));
});

test('when nothing can be removed, files are still taken in', async () => {
  const { usage, add } = shared('listed-order', 300);
  usage.store.removeMany = async () => { throw new Error('storage is away'); };
  for (let i = 0; i < 6; i += 1) await add('thumbnails', `t${i}`);
  assert.equal(usage.of('thumbnails').files, 6);
});

test('a long removal answers with how far it has got, and carries on', async () => {
  const { usage, limit } = shared('listed-order', 100_000);
  usage.store.removeMany = async () => { await new Promise((d) => setTimeout(d, 30)); return new Set(); };
  for (let n = 0; n < 5000; n += 1) await usage.whileStoring('thumbnails', `t${n}`, async () => ({ size: 10 }));
  limit.maxBytes = 1000;
  const soon = await usage.rotateFor('thumbnails', 80);
  assert.equal(soon.more, true);
  assert.ok(soon.files >= 500 && soon.files < 4000, String(soon.files));
  const done = await usage.rotateFor('thumbnails', 60_000);
  assert.deepEqual([done.more, usage.of('thumbnails').bytes], [false, 500]);
});
