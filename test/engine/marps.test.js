import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { run as marpsCommand } from '../../scripts/marps.js';
import { start } from '../../src/main.js';
import { fakeMarp, KEY, newFolder, removeFolder, testConfig } from '../support/run.js';

let first; let second; let dataDir; let settings; let server; let base;
const begin = async () => { server = await start(settings, { say: () => {} }); settings.port = server.port; base = `http://127.0.0.1:${server.port}`; };
const call = (key, method, path, body, headers = {}) => fetch(base + path, { method, body: body && typeof body !== 'string' ? JSON.stringify(body) : body, headers: { ...(key ? { 'x-marp-files-key': key } : {}), ...headers } });
async function until(what, ready, seconds = 60) {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const answer = await ready();
    if (answer) return answer;
    if (Date.now() > end) throw new Error(`Gave up waiting for ${what}.`);
    await new Promise((done) => setTimeout(done, 50));
  }
}

before(async () => {
  [first, second] = await Promise.all([fakeMarp({ name: 'One' }), fakeMarp({ name: 'Two' })]);
  dataDir = newFolder();
  settings = await testConfig(dataDir, first.url);
  await begin();
});
after(async () => { await server?.stop(); first?.close(); second?.close(); await removeFolder(dataDir); });

let other; // the second MARP's key, which only the join carries
let area;

test('R2, R4: it joins its MARP with no code, and phones home', async () => {
  await until('a heartbeat', () => first.heartbeats.length > 1);
  const [join] = first.joins;
  assert.equal(first.joins.length, 1);
  assert.equal(join.key, KEY);
  assert.equal(join.port, server.port);
  assert.ok(join.server_id && join.name && join.version);
  const beat = first.heartbeats.at(-1);
  assert.ok(beat.disk.total_bytes > beat.disk.free_bytes);
  assert.equal(beat.storage_state, 'running');
  assert.equal(beat.key, undefined);
});

test('R4: the MARP that manages it adds another, which it joins with a key of its own', async () => {
  assert.equal((await call(KEY, 'POST', '/v1/marps', { url: 'not an address' })).status, 400);
  assert.equal((await call(KEY, 'POST', '/v1/marps', { url: first.url.origin })).status, 409);
  const added = await call(KEY, 'POST', '/v1/marps', { url: second.url.origin });
  assert.equal(added.status, 201);
  area = (await added.json()).id;
  await until('the second MARP to be joined', () => second.joins.length);
  other = second.joins[0].key;
  assert.notEqual(other, KEY);
  assert.equal(second.joins[0].area, area);
});

test('R1: neither MARP can see, change or count what the other keeps', async () => {
  for (const [key, text] of [[KEY, 'from one'], [other, 'from two']]) {
    assert.equal((await call(key, 'PUT', '/v1/kinds/pictures', { workersMayWrite: false, maxBytes: 1_000_000 })).status, 200);
    assert.equal((await call(key, 'PUT', '/v1/files/pictures/a', text)).status, 201);
  }
  assert.equal((await call(other, 'PUT', '/v1/files/pictures/only-two', 'x')).status, 201);
  assert.equal(await (await call(KEY, 'GET', '/v1/files/pictures/a')).text(), 'from one');
  assert.equal(await (await call(other, 'GET', '/v1/files/pictures/a')).text(), 'from two');
  assert.equal((await call(KEY, 'GET', '/v1/files/pictures/only-two')).status, 404);
  assert.equal((await (await call(KEY, 'GET', '/v1/kinds')).json()).kinds[0].files, 1);
  assert.equal((await call(KEY, 'DELETE', '/v1/files/pictures/a')).status, 204);
  assert.equal(await (await call(other, 'GET', '/v1/files/pictures/a')).text(), 'from two');
});

test('R1: a sign-in is shown to no other MARP than the one it is said to be from', async () => {
  first.sees.length = 0; second.sees.length = 0;
  assert.equal(await (await call(null, 'GET', `/v1/files/pictures/a?marp=${area}`, undefined, { cookie: 'session=person' })).text(), 'from two');
  assert.deepEqual([first.sees.length, second.sees.length], [0, 1]);
  assert.equal((await call(null, 'GET', '/v1/files/pictures/a', undefined, { cookie: 'session=person' })).status, 404);
  assert.deepEqual([first.sees.length, second.sees.length], [1, 1]);
  assert.equal((await call(null, 'GET', '/v1/files/pictures/a?marp=nobody', undefined, { cookie: 'session=person' })).status, 401);
});

test('only the first MARP manages the server', async () => {
  assert.deepEqual((await (await call(other, 'GET', '/v1/marps')).json()).marps.map((m) => m.id), [area]);
  assert.equal((await (await call(KEY, 'GET', '/v1/marps')).json()).marps.length, 2);
  assert.equal((await call(other, 'POST', '/v1/marps', { url: 'https://192.0.2.1:1' })).status, 403);
  assert.equal((await call(other, 'PUT', '/v1/marps/first', { phoneHome: false })).status, 403);
  assert.equal((await call(other, 'DELETE', `/v1/marps/${area}`)).status, 403);
  assert.equal((await call(null, 'GET', '/v1/marps', undefined, { cookie: 'session=person' })).status, 403);
  assert.ok(!(await (await call(KEY, 'GET', '/v1/marps')).text()).includes(other));
});

test('R4: phoning can be turned off for one MARP and on again', async () => {
  assert.equal((await call(other, 'PUT', `/v1/marps/${area}`, { phoneHome: false })).status, 200);
  await new Promise((done) => setTimeout(done, 300));
  const [was, one] = [second.heartbeats.length, first.heartbeats.length];
  await until('the first to be phoned', () => first.heartbeats.length > one + 2);
  assert.equal(second.heartbeats.length, was);
  await call(KEY, 'PUT', `/v1/marps/${area}`, { phoneHome: true });
  await until('the second to be phoned again', () => second.heartbeats.length > was);
  assert.equal(second.joins.length, 1);
});

test('it joins again with the same key when MARP has forgotten it', async () => {
  second.credentials.clear();
  await until('joining again', () => second.joins.length === 2);
  assert.equal(second.joins[1].key, other);
});

test('a restart keeps both MARPs and their files, and the command shows them', async () => {
  await server.stop();
  const joined = [first.joins.length, second.joins.length];
  const beats = second.heartbeats.length;
  await begin();
  assert.equal(await (await call(other, 'GET', '/v1/files/pictures/a')).text(), 'from two');
  await until('a heartbeat', () => second.heartbeats.length > beats);
  assert.deepEqual([first.joins.length, second.joins.length], joined);
  const said = [];
  await marpsCommand(settings, [], (text) => said.push(text));
  assert.match(said[0], /One\), manages this server/);
  assert.match(said[0], /Two\)\n.*joined\. 2 files/);
});

test('a MARP with files here is not dropped, and one without can be', async () => {
  assert.equal((await call(KEY, 'DELETE', `/v1/marps/${area}`)).status, 409);
  assert.equal((await call(KEY, 'DELETE', '/v1/marps/first')).status, 409);
  await call(other, 'POST', '/v1/delete/pictures', { paths: ['a', 'only-two'] });
  assert.equal((await call(KEY, 'DELETE', `/v1/marps/${area}`)).status, 204);
  assert.equal((await call(other, 'GET', '/v1/status')).status, 401);
});
