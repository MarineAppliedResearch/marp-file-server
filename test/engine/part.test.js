import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { fakeMarp, KEY, newFolder, removeFolder, sparePorts } from '../support/run.js';

const here = (path) => fileURLToPath(new URL(`../../${path}`, import.meta.url));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

let marp; let dataDir;
before(async () => { marp = await fakeMarp(); dataDir = newFolder(); });
after(async () => { marp.close(); await removeFolder(dataDir); });

async function begin(more = {}) {
  const ports = await sparePorts();
  const child = fork(here('src/part.js'), { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  const said = new Promise((done) => { child.on('message', (m) => { if (m.state !== 'installing') done(m); }); });
  child.send({ engineDir: here('engine'), settings: { MARP_URL: marp.url.origin, MARP_FILES_KEY: KEY, MARP_FILES_DATA: dataDir, MARP_FILES_PORT: String(ports + 8), MARP_FILES_ENGINE_PORT: String(ports), MARP_FILES_MIN_FREE_GB: '1', ...more } });
  return { child, said: await said, ports };
}

test('as part of another program it is the same server, and stops when that program does', async () => {
  const { child, said, ports } = await begin();
  assert.deepEqual(said, { state: 'ready', port: ports + 8 });
  assert.equal((await fetch(`http://127.0.0.1:${said.port}/healthz`)).status, 200);
  const { engine } = JSON.parse(readFileSync(join(dataDir, 'running.json'), 'utf8'));
  const ended = new Promise((done) => child.once('exit', done));
  child.disconnect(); // as when the parent is killed
  await ended;
  assert.equal(alive(engine), false);
});

test('settings that are wrong are said to the parent', async () => {
  const { said } = await begin({ MARP_FILES_KEY: 'short' });
  assert.equal(said.state, 'failed');
  assert.match(said.message, /MARP_FILES_KEY/);
});
