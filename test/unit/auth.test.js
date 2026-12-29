import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAuth, MarpUnreachable, REMEMBER_MS } from '../../src/auth.js';

const key = 'k'.repeat(40);

function setup(answers) {
  let time = 0; const asked = [];
  const whoIs = createAuth({ key, now: () => time, ask: async (c) => { asked.push(c); const a = answers(c); if (a instanceof Error) throw a; return a; } });
  return { whoIs, asked, pass: (ms) => { time += ms; } };
}

test('MARP is known by its key, and a wrong key is nobody', async () => {
  const { whoIs, asked } = setup(() => null);
  assert.deepEqual(await whoIs({ 'x-marp-files-key': key }), { is: 'marp' });
  assert.equal(await whoIs({ 'x-marp-files-key': 'wrong' }), null);
  assert.equal(asked.length, 0);
});

test('a wrong key is refused even beside a good sign-in', async () => {
  const { whoIs } = setup(() => ({ type: 'user' }));
  assert.equal(await whoIs({ 'x-marp-files-key': 'wrong', cookie: 'a=b' }), null);
});

test('no sign-in at all is nobody, without troubling MARP', async () => {
  const { whoIs, asked } = setup(() => ({ type: 'user' }));
  assert.equal(await whoIs({}), null);
  assert.equal(asked.length, 0);
});

test('a GPU worker is told apart from a person and from another program', async () => {
  const { whoIs } = setup((c) => ({ w: { type: 'service', permissions: ['jobs:execute'] }, p: { type: 'user', permissions: ['jobs:execute'] }, s: { type: 'service', permissions: [] } })[c.authorization]);
  assert.equal((await whoIs({ authorization: 'w' })).is, 'worker');
  assert.equal((await whoIs({ authorization: 'p' })).is, 'person');
  assert.equal((await whoIs({ authorization: 's' })).is, 'service');
});

test('R7: signing out is noticed within 30 seconds', async () => {
  let signedIn = true;
  const { whoIs, asked, pass } = setup(() => (signedIn ? { type: 'user' } : null));
  assert.equal(REMEMBER_MS, 30_000);
  await whoIs({ cookie: 'a=b' }); signedIn = false;
  pass(REMEMBER_MS - 1); assert.ok(await whoIs({ cookie: 'a=b' })); assert.equal(asked.length, 1);
  pass(1); assert.equal(await whoIs({ cookie: 'a=b' }), null);
});

test('a page of pictures asks MARP once', async () => {
  const { whoIs, asked } = setup(() => ({ type: 'user' }));
  await Promise.all(Array.from({ length: 60 }, () => whoIs({ cookie: 'a=b' })));
  assert.equal(asked.length, 1);
});

test('MARP being down is not remembered as a refusal', async () => {
  let up = false;
  const { whoIs } = setup(() => (up ? { type: 'user' } : new MarpUnreachable('down')));
  await assert.rejects(whoIs({ cookie: 'a=b' }), MarpUnreachable);
  up = true;
  assert.ok(await whoIs({ cookie: 'a=b' }));
});
