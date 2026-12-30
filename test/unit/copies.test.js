import assert from 'node:assert/strict';
import { test } from 'node:test';
import { copyName, readList } from '../../src/copies.js';

test('a copy has a name that both Windows and Linux allow, and that no two paths share', () => {
  assert.equal(copyName('cruise-1/Dive 1.out'), 'cruise-1/Dive 1.out');
  const awkward = ['a:b', 'a%3ab', 'a?', 'con', 'CON.txt', 'nul/x', 'end.', 'end ', 'q"*<>|', 'back\\slash'];
  const names = awkward.map(copyName);
  assert.equal(new Set(names.map((n) => n.toLowerCase())).size, awkward.length);
  for (const name of names) for (const part of name.split('/')) assert.doesNotMatch(part, /[<>:"|?*\\]|[. ]$|^(con|nul)(\.|$)/i);
  assert.ok(copyName('x'.repeat(900)).length < 100);
});

test('the last line about a file is the one that counts', () => {
  const at = (path, more) => JSON.stringify({ kind: 'raw', path, file: `raw/${path}`, ...more });
  const { copies, deleted } = readList([at('a', { size: 1 }), at('b', { size: 1 }), at('a', { size: 1, aside: 'deleted/x', replaced: true }), at('a', { size: 2 }), at('b', { size: 1, aside: 'deleted/y' }), '{"kind":"raw","pa'].join('\n'));
  assert.deepEqual([...copies.keys()], ['raw/a']);
  assert.equal(copies.get('raw/a').size, 2);
  assert.equal(deleted.length, 2);
});
