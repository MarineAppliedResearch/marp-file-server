import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { start } from '../../src/main.js';
import { fakeMarp, KEY, newFolder, removeFolder, runServer, testConfig } from '../support/run.js';

const json = (value) => ({ body: JSON.stringify(value) });
const until = async (what, ok, ms = 30_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await ok()) return;
  assert.fail(`waited too long: ${what}`);
};

/** Thumbnails and full frames set up as MARP has them. */
async function pictures(call, maxBytes = 1000) {
  for (const kind of ['full-frames', 'thumbnails']) assert.equal((await call('PUT', `/v1/kinds/${kind}`, json({ workersMayWrite: false, keep: false, removeFirst: 'least-viewed' }))).status, 200);
  const res = await call('PUT', '/v1/limits/pictures', json({ kinds: ['full-frames', 'thumbnails'], maxBytes }));
  assert.equal(res.status, 200);
  return res.json();
}

describe('pictures and many files at once', { concurrency: true }, () => {
test('thumbnails and full frames share a limit, and MARP is told what went', async () => {
  const s = await runServer();
  const call = (...a) => s.call('marp', ...a);
  try {
    await pictures(call);
    for (let n = 1; n <= 4; n += 1) await call('PUT', `/v1/files/thumbnails/t${n}`, { body: 'x'.repeat(100) });
    for (let n = 1; n <= 7; n += 1) await call('PUT', `/v1/files/full-frames/f${n}`, { body: 'x'.repeat(100) });
    const removals = async (after = 0) => (await call('GET', `/v1/removals?after=${after}`)).json();
    await until('full frames to go', async () => (await removals()).removed.length === 2);
    const { removed, last, server, complete } = await removals();
    assert.deepEqual(removed.map((r) => `${r.kind}/${r.path}`), ['full-frames/f1', 'full-frames/f2']);
    assert.equal(complete, true);
    assert.equal((await (await call('GET', '/v1/status')).json()).id, server);
    assert.deepEqual((await removals(last)).removed, []);
    let limit;
    await until('the removal to finish', async () => { [limit] = (await (await call('GET', '/v1/limits')).json()).limits; return limit.lastRotation !== null; });
    assert.deepEqual([limit.name, limit.bytes, limit.lastRotation.files], ['pictures', 900, 2]);

    assert.equal((await call('PUT', '/v1/files/thumbnails/huge', { body: 'x'.repeat(1001) })).status, 413);
    assert.equal((await call('PUT', '/v1/kinds/thumbnails', json({ workersMayWrite: false, maxBytes: 10 }))).status, 409);
    assert.equal((await s.call('person', 'GET', '/v1/removals')).status, 403);
    assert.equal((await s.call('person', 'PUT', '/v1/limits/pictures', json({}))).status, 403);
    for (const bad of [{ kinds: [] }, { maxBytes: 0 }, { reduceToPercent: 20 }, { takeFrom: 'x' }]) assert.equal((await call('PUT', '/v1/limits/pictures', json({ kinds: ['thumbnails'], maxBytes: 5, ...bad }))).status, 400);
  } finally { await s.end(); }
});

test('the least recently viewed go first, and a restart remembers who looked', async () => {
  const marp = await fakeMarp();
  const dataDir = newFolder();
  const settings = { ...await testConfig(dataDir, marp.url), viewGapMs: 0 };
  let server = await start(settings, { say: () => {} });
  const call = (method, path, { body } = {}) => fetch(`http://127.0.0.1:${server.port}${path}`, { method, body, headers: { 'x-marp-files-key': KEY } });
  try {
    await pictures(call);
    for (const n of [1, 2, 3, 4, 5]) { await call('PUT', `/v1/files/thumbnails/t${n}`, { body: 'x'.repeat(100) }); }
    await sleep(1100);
    await (await call('GET', '/v1/files/thumbnails/t1')).text();
    await call('HEAD', '/v1/files/thumbnails/t2'); // a check, not somebody looking
    await server.stop();
    server = await start(settings, { say: () => {} });
    const { removed } = await (await call('PUT', '/v1/limits/pictures', json({ kinds: ['full-frames', 'thumbnails'], maxBytes: 200 }))).json();
    assert.equal(removed.files, 4);
    const { files } = await (await call('GET', '/v1/files/thumbnails')).json();
    assert.deepEqual(files.map((f) => f.path), ['t1']);
  } finally { await server.stop(); marp.close(); await removeFolder(dataDir); }
});

test('many files are checked for and deleted in one request', async () => {
  const s = await runServer();
  const call = (...a) => s.call('marp', ...a);
  try {
    await call('PUT', '/v1/kinds/crops', json({ workersMayWrite: true }));
    const paths = [1, 10].flatMap((set) => Array.from({ length: 120 }, (_, i) => `dataset-${set}/crop ${i}.jpg`));
    for (let i = 0; i < paths.length; i += 40) await Promise.all(paths.slice(i, i + 40).map((path) => call('PUT', `/v1/files/crops/${path.split('/').map(encodeURIComponent).join('/')}`, { body: path })));
    const check = async (list) => (await call('POST', '/v1/check/crops', json({ paths: list }))).json();
    assert.deepEqual(await check([...paths, 'nothing', '../up']), { have: 240, missing: ['nothing', '../up'] });
    assert.deepEqual(await (await call('POST', '/v1/delete/crops', json({ prefix: 'dataset-1/' }))).json(), { deleted: 120, more: false });
    assert.deepEqual((await check(paths)).missing, paths.slice(0, 120)); // dataset-10 is another folder
    assert.deepEqual(await (await call('POST', '/v1/delete/crops', json({ paths: [paths[120], paths[120], 'nothing'] }))).json(), { deleted: 1, more: false });
    assert.equal((await call('GET', `/v1/files/crops/${encodeURI(paths[120])}`)).status, 404);
    const [crops] = (await (await call('GET', '/v1/kinds')).json()).kinds;
    assert.equal(crops.files, 119);
    for (const bad of [{}, { paths: 'x' }, { paths: [1] }, { prefix: '' }, { prefix: '/' }, { prefix: 'dataset-10' }, { paths: Array(10_001).fill('x') }]) assert.equal((await call('POST', '/v1/delete/crops', json(bad))).status, 400);
    assert.equal((await s.call('worker', 'POST', '/v1/delete/crops', json({ prefix: 'dataset-10/' }))).status, 403);
    assert.equal((await s.call('worker', 'POST', '/v1/check/crops', json({ paths }))).status, 403);
  } finally { await s.end(); }
});
});
