import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import http from 'node:http';
import { after, before, test } from 'node:test';
import { runServer } from '../support/run.js';

const sha = (b) => createHash('sha256').update(b).digest('hex');
let s;

before(async () => {
  s = await runServer();
  for (const [kind, workersMayWrite] of [['pictures', false], ['gpu-results', true]]) {
    const res = await s.call('marp', 'PUT', `/v1/kinds/${kind}`, { body: JSON.stringify({ workersMayWrite }) });
    assert.equal(res.status, 200);
  }
});
after(() => s?.end());

test('R4: stores, fetches, describes and deletes a file', async () => {
  const body = randomBytes(12_000);
  const put = await s.call('marp', 'PUT', '/v1/files/pictures/ab/one.jpg', { body, headers: { 'content-type': 'image/jpeg' } });
  assert.equal(put.status, 201);
  assert.deepEqual(await put.json(), { kind: 'pictures', path: 'ab/one.jpg', size: body.length, sha256: sha(body) });

  const got = await s.call('person', 'GET', '/v1/files/pictures/ab/one.jpg');
  assert.equal(got.status, 200);
  assert.equal(got.headers.get('content-type'), 'image/jpeg');
  assert.equal(got.headers.get('x-marp-sha256'), sha(body));
  assert.ok(Buffer.from(await got.arrayBuffer()).equals(body));

  const head = await s.call('person', 'HEAD', '/v1/files/pictures/ab/one.jpg');
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-length'), String(body.length));

  const again = await s.call('person', 'GET', '/v1/files/pictures/ab/one.jpg', { headers: { 'if-none-match': got.headers.get('etag') } });
  assert.equal(again.status, 304);

  assert.equal((await s.call('marp', 'DELETE', '/v1/files/pictures/ab/one.jpg')).status, 204);
  assert.equal((await s.call('person', 'GET', '/v1/files/pictures/ab/one.jpg')).status, 404);
});

test('R4: awkward names and an empty file survive', async () => {
  for (const [name, body] of [["a b+c'(1)*!é&=.txt", 'x'], ['empty.bin', '']]) {
    const path = `/v1/files/pictures/${encodeURIComponent(name)}`;
    assert.equal((await s.call('marp', 'PUT', path, { body, headers: { 'content-length': String(Buffer.byteLength(body)) } })).status, 201, name);
    const got = await s.call('person', 'GET', path);
    assert.equal(got.status, 200, name);
    assert.equal(await got.text(), body);
    const { files } = await (await s.call('marp', 'GET', `/v1/files/pictures?prefix=${encodeURIComponent(name)}`)).json();
    assert.deepEqual(files.map((f) => f.path), [name]);
    await s.call('marp', 'DELETE', path);
  }
});

test('R4: lists a page at a time, and only for MARP', async () => {
  for (const n of [1, 2, 3]) await s.call('marp', 'PUT', `/v1/files/pictures/list/${n}`, { body: 'x' });
  const first = await (await s.call('marp', 'GET', '/v1/files/pictures?prefix=list/&limit=2')).json();
  assert.deepEqual(first.files.map((f) => f.path), ['list/1', 'list/2']);
  const second = await (await s.call('marp', 'GET', `/v1/files/pictures?prefix=list/&limit=2&after=${first.next}`)).json();
  assert.deepEqual(second.files.map((f) => f.path), ['list/3']);
  assert.equal(second.next, null);
  assert.equal((await s.call('person', 'GET', '/v1/files/pictures')).status, 403);
});

test('R5: a large file goes in parts, and a download can carry on from the middle', async () => {
  const body = randomBytes(40 * 1024 * 1024 + 123);
  const put = await s.call('marp', 'PUT', '/v1/files/pictures/large.tar', { body, headers: { 'x-marp-sha256': sha(body) } });
  assert.equal(put.status, 201);
  const got = await s.call('person', 'GET', '/v1/files/pictures/large.tar');
  assert.equal(got.headers.get('x-marp-sha256'), sha(body));
  assert.ok(Buffer.from(await got.arrayBuffer()).equals(body));
  const rest = await s.call('person', 'GET', '/v1/files/pictures/large.tar', { headers: { range: 'bytes=30000000-' } });
  assert.equal(rest.status, 206);
  assert.equal(rest.headers.get('content-range'), `bytes 30000000-${body.length - 1}/${body.length}`);
  assert.ok(Buffer.from(await rest.arrayBuffer()).equals(body.subarray(30_000_000)));
});

test('R6: a damaged upload is refused and the good file stays, small and large', async () => {
  for (const size of [100, 20 * 1024 * 1024]) {
    const good = randomBytes(size);
    const path = `/v1/files/pictures/keep-${size}`;
    assert.equal((await s.call('marp', 'PUT', path, { body: good, headers: { 'x-marp-sha256': sha(good) } })).status, 201);
    const bad = await s.call('marp', 'PUT', path, { body: randomBytes(size), headers: { 'x-marp-sha256': sha(good) } });
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).error.code, 'UPLOAD_DAMAGED');
    assert.ok(Buffer.from(await (await s.call('person', 'GET', path)).arrayBuffer()).equals(good));
  }
});

test('R6: an upload that breaks off leaves nothing behind', async () => {
  for (const size of [1000, 40 * 1024 * 1024]) {
    const path = `/v1/files/pictures/broken-${size}`;
    await new Promise((done) => {
      const req = http.request(s.base + path, { method: 'PUT', headers: { 'x-marp-files-key': 'test-key-'.repeat(5), 'content-length': size, 'x-marp-sha256': 'a'.repeat(64) } });
      req.on('error', done);
      req.write(Buffer.alloc(Math.floor(size / 2)), () => setTimeout(() => { req.destroy(); done(); }, 300));
    });
    await new Promise((done) => setTimeout(done, 300));
    assert.equal((await s.call('person', 'GET', path)).status, 404);
  }
  assert.equal((await s.call('marp', 'GET', '/v1/status')).status, 200);
});

test('a large file without its sha256 is refused', async () => {
  const res = await s.call('marp', 'PUT', '/v1/files/pictures/unchecked', { body: Buffer.alloc(17 * 1024 * 1024) }).catch((e) => e);
  // The server closes without reading the rest, which some clients see as a broken connection.
  if (res.status) assert.equal(res.status, 400);
  assert.equal((await s.call('person', 'GET', '/v1/files/pictures/unchecked')).status, 404);
});

test('R7: who may do what', async () => {
  await s.call('marp', 'PUT', '/v1/files/pictures/p', { body: 'x' });
  await s.call('marp', 'PUT', '/v1/files/gpu-results/g', { body: 'x' });
  const cases = [
    ['none', 'GET', 'pictures/p', 401], ['stranger', 'GET', 'pictures/p', 401],
    ['person', 'GET', 'pictures/p', 200], ['person', 'GET', 'gpu-results/g', 200], ['worker', 'GET', 'pictures/p', 200],
    ['none', 'PUT', 'pictures/n', 401], ['person', 'PUT', 'gpu-results/n', 403], ['worker', 'PUT', 'pictures/n', 403], ['worker', 'PUT', 'gpu-results/n', 201],
    ['none', 'DELETE', 'pictures/p', 401], ['person', 'DELETE', 'gpu-results/g', 403], ['worker', 'DELETE', 'pictures/p', 403], ['worker', 'DELETE', 'gpu-results/n', 204],
  ];
  for (const [who, method, path, status] of cases) {
    const res = await s.call(who, method, `/v1/files/${path}`, method === 'PUT' ? { body: 'x' } : {});
    assert.equal(res.status, status, `${who} ${method} ${path}`);
    await res.arrayBuffer();
  }
  for (const who of ['person', 'worker']) {
    assert.equal((await s.call(who, 'GET', '/v1/status')).status, 403);
    assert.equal((await s.call(who, 'PUT', '/v1/kinds/mine', { body: '{"workersMayWrite":true}' })).status, 403);
  }
});

test('R3: the engine refuses anyone without its own passwords', async () => {
  const { ports } = s.engine;
  const direct = await fetch(`http://127.0.0.1:${ports.s3}/marp-pictures/p`);
  assert.equal(direct.status, 403);
  assert.equal((await fetch(`http://127.0.0.1:${ports.filer}/buckets/marp-pictures/p`)).status, 401);
});
