import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import http from 'node:http';
import { test } from 'node:test';
import { KEY, runServer } from '../support/run.js';

const MB = 1024 * 1024;
const SIZE = 5300 * MB; // past the 5 GB that one S3 upload can hold

/** The same made-up bytes every time, a megabyte at a time, each one different. */
function* pieces() {
  for (let i = 0; i < SIZE / MB; i += 1) { const piece = Buffer.alloc(MB, i % 251); piece.writeUInt32LE(i); yield piece; }
}

test('R9: a file over 5 GB is stored and fetched whole', async (t) => {
  const s = await runServer();
  try {
    await s.call('marp', 'PUT', '/v1/kinds/datasets', { body: '{"workersMayWrite":false}' });
    const hash = createHash('sha256');
    for (const piece of pieces()) hash.update(piece);
    const sha256 = hash.digest('hex');

    let began = Date.now();
    const status = await new Promise((done, failed) => {
      const req = http.request(`${s.base}/v1/files/datasets/large.tar`, { method: 'PUT', headers: { 'x-marp-files-key': KEY, 'content-length': SIZE, 'x-marp-sha256': sha256 } }, (res) => { res.resume(); done(res.statusCode); });
      req.on('error', failed);
      (async () => { for (const piece of pieces()) if (!req.write(piece)) await new Promise((d) => req.once('drain', d)); req.end(); })();
    });
    assert.equal(status, 201);
    t.diagnostic(`stored at ${Math.round(SIZE / MB / ((Date.now() - began) / 1000))} MB a second`);

    began = Date.now();
    const got = await s.call('person', 'GET', '/v1/files/datasets/large.tar');
    const back = createHash('sha256');
    let size = 0;
    for await (const chunk of got.body) { back.update(chunk); size += chunk.length; }
    assert.equal(size, SIZE);
    assert.equal(back.digest('hex'), sha256);
    t.diagnostic(`fetched at ${Math.round(SIZE / MB / ((Date.now() - began) / 1000))} MB a second`);
  } finally { await s.end(); }
});
