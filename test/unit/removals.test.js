import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { Removals } from '../../src/removals.js';

let path;
beforeEach(() => { path = join(mkdtempSync(join(tmpdir(), 'marp-removals-')), 'removals.jsonl'); });
afterEach(() => rmSync(join(path, '..'), { recursive: true, force: true }));
const file = (n) => ({ name: 'thumbnails', path: `${n}.jpg` });

test('MARP gets everything since it last asked, a page at a time', async () => {
  const removals = new Removals(path);
  assert.deepEqual(removals.since(0, 10), { removed: [], last: 0, more: false, complete: true });
  await removals.add([file(1), file(2), file(3)]);
  const first = removals.since(0, 2);
  assert.deepEqual([first.removed.map((r) => r.path), first.last, first.more, first.complete], [['1.jpg', '2.jpg'], 2, true, true]);
  const rest = removals.since(first.last, 2);
  assert.deepEqual([rest.removed.map((r) => r.path), rest.last, rest.more], [['3.jpg'], 3, false]);
  assert.deepEqual(removals.since(3, 2).removed, []);
});

test('numbers carry on after a restart, even one that cut a line short', async () => {
  await new Removals(path).add([file(1), file(2)]);
  appendFileSync(path, '[3,17');
  const again = new Removals(path);
  assert.equal(again.since(0, 10).last, 2);
});

test('when it has forgotten some, or MARP is ahead of it, it says so', async () => {
  const removals = new Removals(path, 4);
  for (let n = 1; n <= 12; n += 1) await removals.add([file(n)]);
  assert.equal(removals.since(0, 10).complete, false);
  assert.equal(removals.since(11, 10).complete, true);
  assert.equal(new Removals(path, 4).since(11, 10).removed[0].path, '12.jpg');
  assert.equal(removals.since(99, 10).complete, false);
});
