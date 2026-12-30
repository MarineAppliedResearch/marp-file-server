import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { MarpUnreachable } from '../../src/auth.js';
import { api } from '../../src/api.js';
import { createFileServer } from '../../src/server.js';

/** The API over a pretend store, for refusals that are awkward to cause for real. */
async function serve(given, run) {
  const stored = [];
  const usage = { mostBytes: () => Infinity, viewed: () => {} };
  const all = {
    files: { put: async (kind, path, body, about) => { for await (const _ of body); stored.push(path); return { size: about.size, sha256: 'x' }; } },
    store: {
      get: async () => ({ status: 200, headers: { 'content-type': 'text/html', 'x-secret': 'internal' }, sha256: 'abc', stream: Readable.from(['<script>']) }),
    },
    kinds: { get: () => ({ workersMayWrite: false }) },
    usage,
    engine: { state: 'running', restarts: 0 },
    whoIs: async () => ({ is: 'marp' }), dataDir: tmpdir(), minFreeBytes: 0, version: '0', say: () => {}, ...given,
  };
  const area = { ...all, record: { id: 'first' }, routes: api(all) };
  const areas = { manager: area, whose: () => ({ area }) };
  const server = createFileServer({ areas, parts: { engine: all.engine }, version: '0', say: () => {} });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  try { await run(`http://127.0.0.1:${server.address().port}`, stored); } finally { server.closeAllConnections(); server.close(); }
}

test('a full disk refuses new files and stores nothing', () => serve({ minFreeBytes: Number.MAX_SAFE_INTEGER }, async (at, stored) => {
  const res = await fetch(`${at}/v1/files/pictures/a`, { method: 'PUT', body: 'x' });
  assert.equal(res.status, 507);
  assert.deepEqual(stored, []);
}));

test('MARP being down is said to be that, not a bad sign-in', () => serve({ whoIs: async () => { throw new MarpUnreachable('down'); } }, async (at) => {
  assert.equal((await fetch(`${at}/v1/files/pictures/a`)).status, 503);
}));

test('a stored web page cannot run as part of MARP, and engine headers stay inside', () => serve({}, async (at) => {
  const res = await fetch(`${at}/v1/files/pictures/a.html`);
  assert.match(res.headers.get('content-security-policy'), /sandbox/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-secret'), null);
}));

test('health says when storage is not running', () => serve({ engine: { state: 'restarting', restarts: 1 } }, async (at) => {
  assert.equal((await fetch(`${at}/healthz`)).status, 503);
}));

test('an unexpected failure gives nothing away', () => serve({ whoIs: async () => { throw new Error('secret detail'); } }, async (at) => {
  const res = await fetch(`${at}/v1/status`);
  assert.equal(res.status, 500);
  assert.doesNotMatch(await res.text(), /secret detail/);
}));
