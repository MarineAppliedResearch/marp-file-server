import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isKindName } from '../../src/kinds.js';
import { filePath } from '../../src/server.js';

test('ordinary paths, spaces and accents are kept', () => {
  assert.equal(filePath('ab/c%20d/%C3%A9.jpg'), 'ab/c d/é.jpg');
});

test('nothing may climb out of its kind', () => {
  for (const bad of ['', 'a//b', 'a/../b', '%2e%2e/b', 'a%2f..%2fb', 'a%5cb', 'a%00b', '%zz', 'a/']) {
    assert.throws(() => filePath(bad), (e) => e.status === 400, bad);
  }
});

test('kind names are plain, and this server keeps its own', () => {
  assert.ok(isKindName('map-tiles'));
  for (const bad of ['system', 'A', 'a', '-a', 'a-', 'a/b', '../x']) assert.ok(!isKindName(bad), bad);
});
