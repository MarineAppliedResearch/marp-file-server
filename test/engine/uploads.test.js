import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import http from 'node:http';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { start } from '../../src/main.js';
import { fakeMarp, KEY, newFolder, removeFolder, testConfig } from '../support/run.js';

const MB = 1024 * 1024;
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const as = { marp: { 'x-marp-files-key': KEY }, worker: { authorization: 'Bearer worker' }, person: { cookie: 'session=person' } };

async function running(work) {
  const marp = await fakeMarp();
  const dataDir = newFolder();
  const settings = await testConfig(dataDir, marp.url);
  const at = { dataDir };
  const begin = async () => { at.server = await start(settings, { say: () => {} }); at.base = `http://127.0.0.1:${at.server.port}`; };
  at.restart = async () => { await at.server.stop(); await begin(); };
  at.call = async (who, method, path, body) => { const r = await fetch(at.base + path, { method, body: body && !Buffer.isBuffer(body) ? JSON.stringify(body) : body, headers: as[who] }); const text = await r.text(); return { status: r.status, body: text ? JSON.parse(text) : null }; };
  at.ends = async (id, who = 'worker') => { for (let i = 0; i < 300; i += 1) { const { body } = await at.call(who, 'GET', `/v1/uploads/${id}`); if (['stored', 'failed'].includes(body.state)) return body; await sleep(100); } return assert.fail('it never finished'); };
  await begin();
  try {
    await at.call('marp', 'PUT', '/v1/kinds/models', { workersMayWrite: true });
    await at.call('marp', 'PUT', '/v1/kinds/raw-files', { workersMayWrite: false });
    await work(at);
  } finally { await at.server.stop(); marp.close(); await removeFolder(dataDir); }
}

/** Sends the first part of what it promises, then breaks the connection. */
const breakAfter = (at, path, data, promised) => new Promise((done) => {
  const req = http.request(at.base + path, { method: 'PUT', headers: { ...as.worker, 'content-length': promised } });
  req.once('error', done);
  req.write(data, () => setTimeout(() => { req.destroy(); done(); }, 300));
});

describe('large uploads', { concurrency: true }, () => {
test('an upload carries on after a broken connection and a restart, and arrives whole', () => running(async (at) => {
  const data = randomBytes(40 * MB);
  const about = { kind: 'models', path: 'run 1/best.pt', size: data.length, sha256: sha256(data), type: 'application/x-model' };
  const { status, body: { id } } = await at.call('worker', 'POST', '/v1/uploads', about);
  assert.equal(status, 201);
  await breakAfter(at, `/v1/uploads/${id}?from=0`, data.subarray(0, 10 * MB), data.length);
  await sleep(200);
  assert.equal((await at.call('worker', 'GET', `/v1/uploads/${id}`)).body.received, 10 * MB);
  assert.equal((await at.call('worker', 'GET', '/v1/files/models')).status, 403);
  assert.equal((await fetch(`${at.base}/v1/files/models/run%201/best.pt`, { headers: as.person })).status, 404); // nobody sees half a file

  const wrong = await at.call('worker', 'PUT', `/v1/uploads/${id}?from=5`, data.subarray(5, 10));
  assert.deepEqual([wrong.status, wrong.body.error.code, wrong.body.error.received], [409, 'WRONG_PLACE', 10 * MB]);
  await at.call('worker', 'PUT', `/v1/uploads/${id}?from=${10 * MB}`, data.subarray(10 * MB, 25 * MB));
  await at.restart();

  // A worker that restarted too, and has lost the number, asks again and gets the same one.
  const again = await at.call('worker', 'POST', '/v1/uploads', about);
  assert.deepEqual([again.body.id, again.body.received], [id, 25 * MB]);
  const last = await at.call('worker', 'PUT', `/v1/uploads/${id}?from=${25 * MB}`, data.subarray(25 * MB));
  assert.equal(last.status, 200);
  assert.equal((await at.ends(id)).state, 'stored');
  const got = await fetch(`${at.base}/v1/files/models/run%201/best.pt`, { headers: as.person });
  assert.equal(sha256(Buffer.from(await got.arrayBuffer())), about.sha256);
  assert.deepEqual([got.headers.get('content-type'), got.headers.get('x-marp-sha256')], [about.type, about.sha256]);
  assert.deepEqual(readdirSync(join(at.dataDir, 'uploads')).filter((n) => n.endsWith('.part')), []);
}));

test('a damaged upload is not kept, and only its owner may touch one', () => running(async (at) => {
  const data = randomBytes(3 * MB);
  const about = { kind: 'models', path: 'a.pt', size: data.length, sha256: sha256('something else') };
  const { id } = (await at.call('worker', 'POST', '/v1/uploads', about)).body;
  await at.call('worker', 'PUT', `/v1/uploads/${id}`, data);
  const ended = await at.ends(id);
  assert.deepEqual([ended.state, ended.error.code], ['failed', 'UPLOAD_DAMAGED']);
  assert.deepEqual((await at.call('marp', 'POST', '/v1/check/models', { paths: ['a.pt'] })).body.missing, ['a.pt']);
  const second = (await at.call('worker', 'POST', '/v1/uploads', about)).body.id;
  assert.notEqual(second, id); // a failed one is begun afresh
  assert.equal((await at.call('worker', 'PUT', `/v1/uploads/${second}`, Buffer.concat([data, data]))).status, 400);
  assert.equal((await at.call('person', 'GET', `/v1/uploads/${second}`)).status, 404);
  assert.equal((await at.call('marp', 'GET', `/v1/uploads/${second}`)).status, 200);
  assert.equal((await at.call('worker', 'DELETE', `/v1/uploads/${second}`)).status, 204);
  assert.equal((await at.call('worker', 'GET', `/v1/uploads/${second}`)).status, 404);
}));

test('what may not be stored is refused before any of it is sent', () => running(async (at) => {
  const about = { kind: 'models', path: 'a.pt', size: 5, sha256: 'a'.repeat(64) };
  const status = async (who, change) => (await at.call(who, 'POST', '/v1/uploads', { ...about, ...change })).status;
  assert.equal(await status('worker', { kind: 'raw-files' }), 403);
  assert.equal(await status('person', {}), 403);
  assert.equal(await status('worker', { path: '../up' }), 400);
  assert.equal(await status('worker', { sha256: 'x' }), 400);
  assert.equal(await status('worker', { size: -1 }), 400);
  assert.equal(await status('worker', { type: 'a\nb' }), 400);
  assert.equal(await status('worker', { size: 1e15 }), 507);
  assert.equal(await status('marp', { kind: 'nothing' }), 404);
  const empty = await at.call('marp', 'POST', '/v1/uploads', { ...about, path: 'empty', size: 0, sha256: sha256('') });
  assert.equal((await at.ends(empty.body.id, 'marp')).state, 'stored');
}));
});
