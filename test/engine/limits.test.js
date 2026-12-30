import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { start } from '../../src/main.js';
import { fakeMarp, KEY, newFolder, removeFolder, runServer, testConfig } from '../support/run.js';

const MB = 1024 * 1024;
const until = async (what, ok, ms = 60_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((d) => setTimeout(d, 250))) if (await ok()) return;
  assert.fail(`waited too long: ${what}`);
};
const kindOf = async (s, name) => (await (await s.call('marp', 'GET', '/v1/kinds')).json()).kinds.find((k) => k.name === name);

describe('limits', { concurrency: true }, () => {
test('a full kind loses its oldest files, and the disk space comes back', async () => {
  const s = await runServer({ engineTuning: { reclaimSeconds: 3 } });
  try {
    const limit = (maxBytes) => s.call('marp', 'PUT', '/v1/kinds/map-tiles', { body: JSON.stringify({ workersMayWrite: false, keep: false, maxBytes }) }).then((r) => r.json());
    await limit(null);
    await s.call('marp', 'PUT', '/v1/kinds/pictures', { body: '{"workersMayWrite":false}' });
    await s.call('marp', 'PUT', '/v1/files/pictures/kept', { body: 'kept' });
    for (const wanted of [{ maxBytes: 1 }, { keep: false }, { keep: false, maxBytes: 1 }]) {
      const refused = await s.call('marp', 'PUT', '/v1/kinds/pictures', { body: JSON.stringify({ workersMayWrite: false, ...wanted }) });
      assert.deepEqual([refused.status, (await refused.json()).error.code], [409, 'KEPT_FOR_GOOD']);
    }
    assert.deepEqual((({ keep, maxBytes, files }) => ({ keep, maxBytes, files }))(await kindOf(s, 'pictures')), { keep: true, maxBytes: null, files: 1 });
    for (let i = 10; i < 30; i += 1) await s.call('marp', 'PUT', `/v1/files/map-tiles/${i}`, { body: randomBytes(4 * MB) });
    assert.deepEqual((({ files, bytes }) => ({ files, bytes }))(await kindOf(s, 'map-tiles')), { files: 20, bytes: 80 * MB });

    const onDisk = () => readdirSync(join(s.dataDir, 'files')).filter((f) => f.startsWith('marp-map-tiles_') && f.endsWith('.dat')).reduce((n, f) => n + statSync(join(s.dataDir, 'files', f)).size, 0);
    assert.ok(onDisk() >= 80 * MB);
    const answer = await limit(20 * MB);
    assert.deepEqual(answer.removed, { files: 16, bytes: 64 * MB, more: false });
    const { files } = await (await s.call('marp', 'GET', '/v1/files/map-tiles')).json();
    assert.deepEqual(files.map((f) => f.path), ['26', '27', '28', '29']);
    assert.equal((await s.call('person', 'GET', '/v1/files/pictures/kept')).status, 200);
    await until('the disk space to come back', () => onDisk() < 25 * MB);
    assert.equal((await s.call('person', 'GET', '/v1/files/map-tiles/29')).status, 200);

    // Going past the limit by storing, rather than by lowering it.
    await s.call('marp', 'PUT', '/v1/files/map-tiles/30', { body: randomBytes(5 * MB) });
    await until('the oldest to go', async () => (await kindOf(s, 'map-tiles')).files === 4);
    assert.equal((await s.call('person', 'GET', '/v1/files/map-tiles/26')).status, 404);
    assert.equal((await s.call('marp', 'PUT', '/v1/files/map-tiles/huge', { body: randomBytes(21 * MB), headers: { 'x-marp-sha256': 'a'.repeat(64) } }).catch(() => ({ status: 413 }))).status, 413);
    assert.equal((await kindOf(s, 'map-tiles')).files, 4);
  } finally { await s.end(); }
});

test('a restart remembers the limit, the count and the order', async () => {
  const marp = await fakeMarp();
  const dataDir = newFolder();
  const settings = await testConfig(dataDir, marp.url);
  const headers = { 'x-marp-files-key': KEY };
  let server = await start(settings, { say: () => {} });
  try {
    let at = `http://127.0.0.1:${server.port}`;
    await fetch(`${at}/v1/kinds/map-tiles`, { method: 'PUT', headers, body: JSON.stringify({ workersMayWrite: false, maxBytes: 350 }) });
    for (const name of ['z', 'm', 'a']) { await fetch(`${at}/v1/files/map-tiles/${name}`, { method: 'PUT', headers, body: 'x'.repeat(100) }); await new Promise((d) => setTimeout(d, 1100)); }
    await server.stop();
    server = await start(settings, { say: () => {} });
    at = `http://127.0.0.1:${server.port}`;
    await fetch(`${at}/v1/files/map-tiles/new`, { method: 'PUT', headers, body: 'x'.repeat(100) });
    await until('the oldest to go', async () => (await fetch(`${at}/v1/files/map-tiles/z`, { headers })).status === 404);
    const { files } = await (await fetch(`${at}/v1/files/map-tiles`, { headers })).json();
    assert.deepEqual(files.map((f) => f.path), ['a', 'm', 'new']);
  } finally { await server.stop(); marp.close(); await removeFolder(dataDir); }
});
});
