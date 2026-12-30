import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import http from 'node:http';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { runServer } from '../support/run.js';

const MB = 1024 * 1024;
const TOTAL = 4 * 1024;                          // MB: the largest file a GPU worker sends today
const piece = randomBytes(8 * MB);
/** The file from `start` to `end`, in MB, made as it goes: each 8 MB begins with its own number. */
async function* bytes(start, end) {
  for (let at = start; at < end; at += 8) { const b = Buffer.from(piece); b.writeUInt32LE(at); yield b; }
}

test('a 4 GB upload broken half way carries on and arrives whole', { timeout: 300_000 }, async () => {
  const hash = createHash('sha256');
  for await (const b of bytes(0, TOTAL)) hash.update(b);
  const sha256 = hash.digest('hex');
  const s = await runServer();
  try {
    await s.call('marp', 'PUT', '/v1/kinds/models', { body: '{"workersMayWrite":true}' });
    const { id } = await (await s.call('worker', 'POST', '/v1/uploads', { body: JSON.stringify({ kind: 'models', path: 'best.pt', size: TOTAL * MB, sha256 }) })).json();
    const send = (start, end, breakAt = null) => new Promise((done, failed) => {
      const req = http.request(`${s.base}/v1/uploads/${id}?from=${start * MB}`, { method: 'PUT', headers: { authorization: 'Bearer worker', 'content-length': (end - start) * MB } }, (res) => { res.resume(); res.once('end', () => done(res.statusCode)); });
      req.once('error', (error) => (breakAt === null ? failed(error) : done(null)));
      (async () => { for await (const b of bytes(start, breakAt ?? end)) if (!req.write(b)) await new Promise((d) => req.once('drain', d)); if (breakAt === null) req.end(); else req.destroy(); })().catch(failed);
    });
    const began = performance.now();
    await send(0, TOTAL, TOTAL / 2);
    await sleep(500);
    const state = async () => (await s.call('worker', 'GET', `/v1/uploads/${id}`)).json();
    const { received } = await state();
    assert.ok(received > 0 && received < TOTAL * MB, String(received));
    const from = Math.floor(received / MB / 8) * 8;
    // Carries on from the very byte, part way through a piece.
    const first = Buffer.concat(await Array.fromAsync(bytes(from, from + 8))).subarray(received - from * MB);
    assert.equal((await s.call('worker', 'PUT', `/v1/uploads/${id}?from=${received}`, { body: first })).status, 200);
    assert.equal(await send(from + 8, TOTAL), 200);
    const sent = performance.now();
    let now;
    while ((now = await state()).state === 'storing') await sleep(250);
    assert.equal(now.state, 'stored', JSON.stringify(now.error));
    const stored = performance.now();
    const back = createHash('sha256');
    for await (const chunk of (await s.call('person', 'GET', '/v1/files/models/best.pt')).body) back.update(chunk);
    assert.equal(back.digest('hex'), sha256);
    console.log(`broken at ${(received / MB).toFixed(0)} MB; sent in ${((sent - began) / 1000).toFixed(0)} s, stored in another ${((stored - sent) / 1000).toFixed(0)} s, memory ${(process.memoryUsage().rss / MB).toFixed(0)} MB`);
  } finally { await s.end(); }
});
