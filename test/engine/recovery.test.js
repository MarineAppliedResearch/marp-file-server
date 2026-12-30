import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { start } from '../../src/main.js';
import { fakeMarp, KEY, newFolder, removeFolder, runServer, sparePorts, testConfig } from '../support/run.js';

const until = async (what, ok, ms = 60_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((d) => setTimeout(d, 200))) if (await ok()) return;
  assert.fail(`waited too long: ${what}`);
};

describe('recovery', { concurrency: true }, () => {
test('R8: a crashed engine comes back with its files', async () => {
  const s = await runServer();
  try {
    await s.call('marp', 'PUT', '/v1/kinds/pictures', { body: '{"workersMayWrite":false}' });
    await s.call('marp', 'PUT', '/v1/files/pictures/p', { body: 'kept' });
    process.kill(s.engine.child.pid, 'SIGKILL');
    await until('restart', () => s.engine.restarts === 1 && s.engine.state === 'running');
    assert.equal(await (await s.call('person', 'GET', '/v1/files/pictures/p')).text(), 'kept');
    assert.equal((await fetch(`${s.base}/healthz`)).status, 200);
  } finally { await s.end(); }
});

test('R8: a killed server starts again with its files, and a folder is never shared', async () => {
  const marp = await fakeMarp();
  const dataDir = newFolder();
  const main = fileURLToPath(new URL('../../src/main.js', import.meta.url));
  const web = await sparePorts();
  const env = { ...process.env, MARP_URL: marp.url.href, MARP_FILES_KEY: KEY, MARP_FILES_DATA: dataDir, MARP_FILES_PORT: String(web), MARP_FILES_ENGINE_PORT: String(await sparePorts()), MARP_FILES_MIN_FREE_GB: '1' };
  const child = spawn(process.execPath, [main], { env, stdio: 'ignore' });
  let second;
  try {
    const at = `http://127.0.0.1:${web}`;
    const headers = { 'x-marp-files-key': KEY };
    await until('first start', () => fetch(`${at}/healthz`).then((r) => r.ok, () => false));
    await fetch(`${at}/v1/kinds/pictures`, { method: 'PUT', headers, body: '{"workersMayWrite":false}' });
    assert.equal((await fetch(`${at}/v1/files/pictures/p`, { method: 'PUT', headers, body: 'kept' })).status, 201);

    await assert.rejects(start(await testConfig(dataDir, marp.url), { say: () => {} }), /Another file server/);

    assert.ok(existsSync(join(dataDir, 'running.json')), 'being refused must not disturb the server already there');
    const gone = new Promise((done) => child.once('exit', done));
    child.kill('SIGKILL');
    await gone;

    second = await start(await testConfig(dataDir, marp.url), { say: () => {} });
    const got = await fetch(`http://127.0.0.1:${second.port}/v1/files/pictures/p`, { headers });
    assert.equal(await got.text(), 'kept');
  } finally {
    child.kill('SIGKILL');
    await second?.stop();
    marp.close();
    await removeFolder(dataDir);
  }
});

// Windows ends the engine with its server and Linux may not, so this makes a leftover itself.
test('R8: an engine left behind is stopped, and a stranger with its number is not', async () => {
  const marp = await fakeMarp();
  for (const leftover of [true, false]) {
    const dataDir = newFolder();
    mkdirSync(join(dataDir, 'files'), { recursive: true });
    const idle = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', '--', leftover ? `-dir=${join(dataDir, 'files')}` : 'something-else'], { stdio: 'ignore' });
    let running;
    try {
      writeFileSync(join(dataDir, 'running.json'), JSON.stringify({ server: leftover ? 2 ** 30 : idle.pid, script: 'main.js', engine: idle.pid }));
      running = await start(await testConfig(dataDir, marp.url), { say: () => {} });
      await new Promise((done) => setTimeout(done, 200));
      assert.equal(idle.exitCode !== null || idle.signalCode !== null, leftover);
    } finally {
      idle.kill('SIGKILL');
      await running?.stop();
      await removeFolder(dataDir);
    }
  }
  marp.close();
});
});
