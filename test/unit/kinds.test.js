import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { Kinds } from '../../src/kinds.js';

let dir;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'marp-kinds-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const LIMIT = 1000;
const add = (kinds, name, wanted, files = 0) => {
  const settled = kinds.settle(name, { workersMayWrite: false, maxBytes: null, ...wanted }, files);
  if (!settled.refused) kinds.set(name, settled);
  return settled;
};

test('a new kind is kept for good unless it is given a limit, or said not to be', () => {
  const kinds = new Kinds(dir);
  assert.equal(add(kinds, 'raw-files', {}).keep, true);
  assert.equal(add(kinds, 'map-tiles', { maxBytes: LIMIT }).keep, false);
  assert.equal(add(kinds, 'pictures', { keep: false }).keep, false);
});

test('a kind kept for good is refused a limit, and is left as it was', () => {
  const kinds = new Kinds(dir);
  assert.match(add(kinds, 'raw-files', { keep: true, maxBytes: LIMIT }).refused, /kept for good/);
  assert.equal(kinds.get('raw-files'), null);
  add(kinds, 'raw-files', {});
  assert.match(add(kinds, 'raw-files', { maxBytes: LIMIT }, 5).refused, /kept for good/);
  assert.match(add(kinds, 'raw-files', { keep: true, maxBytes: LIMIT }, 5).refused, /kept for good/);
  assert.deepEqual([kinds.get('raw-files').keep, kinds.get('raw-files').maxBytes], [true, null]);
});

test('files kept for good cannot be made removable, even in one step with a limit', () => {
  const kinds = new Kinds(dir);
  add(kinds, 'raw-files', {});
  assert.match(add(kinds, 'raw-files', { keep: false }, 1).refused, /stays that way/);
  assert.match(add(kinds, 'raw-files', { keep: false, maxBytes: LIMIT }, 1).refused, /stays that way/);
  // With nothing in it, a mistake made when adding it can be put right.
  assert.equal(add(kinds, 'raw-files', { keep: false, maxBytes: LIMIT }, 0).keep, false);
});

test('files that can be made again may lose and regain their limit, and may become kept', () => {
  const kinds = new Kinds(dir);
  add(kinds, 'map-tiles', { maxBytes: LIMIT });
  assert.equal(add(kinds, 'map-tiles', {}, 5).keep, false);
  assert.equal(add(kinds, 'map-tiles', { maxBytes: LIMIT }, 5).maxBytes, LIMIT);
  assert.equal(add(kinds, 'map-tiles', { keep: true }, 5).keep, true);
});

test('kinds saved before this rule are kept for good when they had no limit', () => {
  writeFileSync(join(dir, 'kinds.json'), JSON.stringify({ 'map-tiles': { workersMayWrite: false, maxBytes: LIMIT }, models: { workersMayWrite: true, maxBytes: null }, older: { workersMayWrite: false } }));
  const kinds = new Kinds(dir);
  assert.deepEqual(['map-tiles', 'models', 'older'].map((k) => kinds.get(k).keep), [false, true, true]);
});

test('what is kept is remembered after a restart', () => {
  add(new Kinds(dir), 'raw-files', {});
  assert.match(add(new Kinds(dir), 'raw-files', { maxBytes: LIMIT }, 1).refused, /kept for good/);
});

test('a shared limit is refused for anything kept, unknown, or already limited', () => {
  const kinds = new Kinds(dir);
  const want = (name, names) => { const settled = kinds.settleLimit(name, { kinds: names, maxBytes: LIMIT, reduceToPercent: 90, takeFrom: 'listed-order' }); if (!settled.refused) kinds.setLimit(name, settled); return settled.refused; };
  add(kinds, 'full-frames', { keep: false }); add(kinds, 'thumbnails', { keep: false }); add(kinds, 'raw-files', {}); add(kinds, 'map-tiles', { maxBytes: LIMIT });
  assert.match(want('pictures', ['thumbnails', 'raw-files']), /kept for good/);
  assert.match(want('pictures', ['thumbnails', 'nothing']), /not set up/);
  assert.match(want('pictures', ['thumbnails', 'map-tiles']), /limit of its own/);
  assert.equal(want('pictures', ['full-frames', 'thumbnails']), undefined);
  assert.match(want('others', ['thumbnails']), /already under/);
  assert.equal(want('pictures', ['full-frames', 'thumbnails']), undefined); // changing it is fine
  assert.match(add(kinds, 'thumbnails', { keep: true }).refused, /shared limit pictures/);
  assert.match(add(kinds, 'thumbnails', { maxBytes: 5 }).refused, /shared limit pictures/);
  assert.deepEqual(new Kinds(dir).limitOf('thumbnails').kinds, ['full-frames', 'thumbnails']);
});
