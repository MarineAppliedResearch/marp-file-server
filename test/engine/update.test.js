/** A newer version coming from MARP, with the real program and its real storage engine. */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Keeper } from '../../src/keeper.js';
import { choose } from '../../src/programs.js';
import { fakeMarp, KEY, newFolder, removeFolder, sparePorts } from '../support/run.js';

const root = fileURLToPath(new URL('../..', import.meta.url)).replace(/[\\/]$/, '');
const COMMIT = 'c'.repeat(40);
const filesIn = (path) => (statSync(join(root, path)).isDirectory() ? readdirSync(join(root, path)).flatMap((name) => filesIn(`${path}/${name}`)) : [path]);

/** This very program as a newer version, with some of its files changed. */
function newer(changed = {}) {
  const bytes = new Map();
  const files = ['package.json', ...['src', 'assets', 'vendor'].flatMap(filesIn)].map((path) => {
    const body = changed[path] ? Buffer.from(changed[path](readFileSync(join(root, path), 'utf8'))) : readFileSync(join(root, path));
    const sha256 = createHash('sha256').update(body).digest('hex');
    bytes.set(sha256, body);
    return { path, size: body.length, sha256 };
  });
  return { commit: COMMIT, release: Math.floor(Date.now() / 1000) + 1000, files, bytes };
}

async function kept(work, { program } = {}) {
  const marp = await fakeMarp({ heartbeatSeconds: 1 });
  const dataDir = newFolder();
  const first = await sparePorts();
  const said = [];
  const env = { ...process.env, MARP_URL: marp.url.origin, MARP_FILES_KEY: KEY, MARP_FILES_DATA: dataDir, MARP_FILES_PORT: String(first), MARP_FILES_ENGINE_PORT: String(first + 1), MARP_FILES_MIN_FREE_GB: '1', MARP_FILES_HOST: '127.0.0.1', MARP_FILES_COPY_DIR: '', MARP_ALLOW_UNTRUSTED_CERT: '' };
  const keeper = new Keeper({ root, dataDir, env, args: ['--log'], say: (t) => said.push(t), waitMs: 200 });
  const running = keeper.run();
  const call = (method, path, body) => fetch(`http://127.0.0.1:${first}${path}`, { method, body, headers: { 'x-marp-files-key': KEY } });
  const until = async (what, ok) => { for (let i = 0; i < 600; i += 1) { if (await ok().catch(() => false)) return; await new Promise((r) => setTimeout(r, 100)); } assert.fail(`waited too long: ${what}. ${said.join(' ')} ${JSON.stringify(marp.heartbeats.at(-1))} ${readFileSync(join(dataDir, 'server.log'), 'utf8').slice(-1500)}`); };
  try {
    await until('it to start', async () => (await call('GET', '/healthz')).ok);
    await call('PUT', '/v1/kinds/models', '{"workersMayWrite":false}');
    assert.equal((await call('PUT', '/v1/files/models/a', 'kept throughout')).status, 201);
    marp.program = program;
    await work({ marp, dataDir, said, until, call, last: () => marp.heartbeats.at(-1) });
    await until('its file', async () => await (await call('GET', '/v1/files/models/a')).text() === 'kept throughout');
  } finally {
    await keeper.stop(); await running; marp.close(); await removeFolder(dataDir);
  }
}

describe('a newer version from MARP', { concurrency: true }, () => {
  test('is fetched, checked and changed to by itself, and says so', () => kept(async ({ marp, until, last, dataDir }) => {
    await until('the change', async () => last().commit === COMMIT && last().update_state === 'current');
    assert.ok(marp.heartbeats.some((h) => h.update_state === 'restarting'), 'MARP is told before it goes');
    assert.equal(choose({ root, dataDir }).commit, COMMIT);
    assert.equal(choose({ root, dataDir }).trying, false);
    // From stopping to being ready again. The engine was made ready before that.
    const log = readFileSync(join(dataDir, 'server.log'), 'utf8');
    assert.doesNotMatch(log.slice(log.indexOf('Changing to version')), /Unpacking/);
    assert.equal(readdirSync(join(dataDir, 'programs', COMMIT, 'vendor', 'seaweedfs')).filter((n) => n.startsWith('weed-')).length, 1, 'the engine for other systems is not fetched');
  }, { program: newer() }));

  test('that does not start is given up, and MARP is told why', () => kept(async ({ until, last, said }) => {
    await until('it to be given up', async () => last().update_state === 'failed');
    assert.notEqual(last().commit, COMMIT);
    assert.match(last().update_reason, /cannot work/);
    assert.match(said.join(' '), /Going back/);
  }, { program: newer({ 'src/areas.js': (text) => `${text}\nthrow new Error('this version cannot work');\n` }) }));

  test('that was damaged on the way is never run', async () => {
    const program = newer({ 'src/log.js': (text) => `${text}\n// newer\n` });
    const { sha256 } = program.files.find((f) => f.path === 'src/log.js');
    program.bytes.set(sha256, Buffer.from('something else'));
    await kept(async ({ until, last, dataDir }) => {
      await until('it to be refused', async () => last().update_state === 'failed');
      assert.match(last().update_reason, /src\/log.js did not arrive as it was sent/);
      assert.equal(existsSync(join(dataDir, 'programs', COMMIT)), false);
    }, { program });
  });

  test('with a path that leads out of its folder is refused', async () => {
    const program = newer();
    program.files.push({ path: '../../outside.js', size: 1, sha256: 'a'.repeat(64) });
    await kept(async ({ until, last }) => {
      await until('it to be refused', async () => last().update_state === 'failed');
      assert.match(last().update_reason, /list of files is not right/);
    }, { program });
  });
});
