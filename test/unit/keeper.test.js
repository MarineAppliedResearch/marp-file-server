import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Keeper } from '../../src/keeper.js';
import { choose, failureOf, folderOf, readState, tryNext } from '../../src/programs.js';

const [A, B, C] = ['a', 'b', 'c'].map((x) => x.repeat(40));
/** Stand-ins for the file server. Each writes down that it ran. */
const WORKS = "process.send({ state: 'ready' }); process.send({ state: 'answered' }); setInterval(() => {}, 1000);";
const CRASHES = "throw new Error('this one is broken');";
const DEAF = "process.send({ state: 'ready' }); setInterval(() => {}, 1000);";
const HANGS = 'setInterval(() => {}, 1000);';

async function kept(work, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'marp-keeper-'));
  const at = { root: join(dir, 'installed'), dataDir: join(dir, 'data'), said: [] };
  at.program = (folder, commit, release, body) => {
    mkdirSync(join(folder, 'src'), { recursive: true });
    writeFileSync(join(folder, 'package.json'), '{}');
    writeFileSync(join(folder, 'release.json'), JSON.stringify({ commit, release }));
    writeFileSync(join(folder, 'src', 'main.js'), `require('fs').appendFileSync(${JSON.stringify(join(dir, 'ran.txt'))}, ${JSON.stringify(commit[0])}); if (!process.connected) process.exit(0); process.on('disconnect', () => process.exit(0));\n${body}`);
  };
  at.came = (commit, release, body) => { at.program(folderOf(at.dataDir, commit), commit, release, body); tryNext(at.dataDir, commit); };
  at.ran = () => { try { return readFileSync(join(dir, 'ran.txt'), 'utf8'); } catch { return ''; } };
  at.until = async (what, ok) => { for (let i = 0; i < 400; i += 1) { if (ok()) return; await new Promise((r) => setTimeout(r, 25)); } assert.fail(`waited too long: ${what}. It ran ${at.ran()}, and said ${at.said.join(' ')}`); };
  at.start = () => { at.keeper = new Keeper({ root: at.root, dataDir: at.dataDir, say: (t) => at.said.push(t), waitMs: 50, startMs: 1500, answerMs: 1000, ...options }); at.running = at.keeper.run(); };
  mkdirSync(at.dataDir, { recursive: true });
  at.program(at.root, A, 1, WORKS);
  try { await work(at); } finally { await at.keeper?.stop(); await at.running; rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
}

test('it starts the file server again whenever it ends', () => kept(async (at) => {
  at.program(at.root, A, 1, "setTimeout(() => process.exit(1), 50);");
  at.start();
  await at.until('three starts', () => at.ran().length >= 3);
}));

test('a newer version that works is kept, and is the one that starts from then on', () => kept(async (at) => {
  at.came(B, 2, WORKS);
  at.start();
  await at.until('it to be kept', () => !readState(at.dataDir).trying);
  assert.equal(at.ran(), 'b');
  assert.equal(choose(at).commit, B);
}));

for (const [what, body, why] of [['crashes', CRASHES, /this one is broken/], ['never starts', HANGS, /did not start in time/], ['MARP does not answer', DEAF, /MARP did not answer/]]) {
  test(`a newer version that ${what} is given up, and the one before it runs again`, () => kept(async (at) => {
    at.came(B, 2, WORKS);
    at.start();
    await at.until('the first to be kept', () => !readState(at.dataDir).trying);
    await at.keeper.stop(); await at.running;
    at.came(C, 3, body);
    at.start();
    await at.until('it to go back', () => at.ran() === 'bcb');
    assert.match(failureOf(at.dataDir, C).reason, why);
    assert.equal(choose(at).commit, B);
  }));
}

test('with nothing from MARP that works, the installed one runs', () => kept(async (at) => {
  at.came(B, 2, CRASHES);
  at.start();
  await at.until('it to go back', () => at.ran() === 'ba');
}));

test('one installed since is newer than what came from MARP, so it runs', () => kept(async (at) => {
  at.came(B, 2, WORKS);
  at.program(at.root, C, 3, WORKS);
  assert.equal(choose(at).folder, at.root);
}));

test('only the version before the last is kept beside it', () => kept(async (at) => {
  for (const [commit, release] of [['1'.repeat(40), 2], ['2'.repeat(40), 3], [B, 4]]) {
    at.came(commit, release, WORKS);
    at.start();
    await at.until('it to be kept', () => !readState(at.dataDir).trying);
    await at.keeper.stop(); await at.running;
  }
  assert.deepEqual([1, 2].map((n) => existsSync(folderOf(at.dataDir, String(n).repeat(40)))), [false, true]);
}));
