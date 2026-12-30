/** Starts a real file server on spare ports, with a throwaway folder and a stand-in for MARP. */

import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { start } from '../../src/main.js';

export const KEY = 'test-key-'.repeat(5);

/** Who each made-up sign-in belongs to. */
const PEOPLE = {
  'session=person': { type: 'user', id: 1, permissions: [] },
  'Bearer worker': { type: 'service', id: 2, permissions: ['jobs:execute'] },
};

export async function fakeMarp({ name = 'Test MARP', heartbeatSeconds = 2 } = {}) {
  const joins = [];
  const heartbeats = [];
  const credentials = new Set();
  const marp = { joins, heartbeats, credentials, state: 'in use', sees: [] };
  const server = http.createServer(async (req, res) => {
    if (req.method === 'POST') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      const say = (status, answer) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(answer));
      if (req.url === '/api/v2/file-servers/join') {
        joins.push(body);
        const credential = `Bearer svc_${joins.length}`;
        credentials.add(credential);
        return say(201, { credential: credential.slice(7), marp_name: name, state: marp.state });
      }
      if (!credentials.has(req.headers.authorization)) return say(401, {});
      heartbeats.push(body);
      return say(200, { state: marp.state, marp_name: name, heartbeat_seconds: heartbeatSeconds, ...(marp.program ? { program: { commit: marp.program.commit, release: marp.program.release } } : {}) });
    }
    if (marp.program && credentials.has(req.headers.authorization) && req.url.startsWith('/api/v2/file-servers/program')) {
      const sha256 = req.url.split('/')[5];
      const { bytes, ...listing } = marp.program;
      if (!sha256) { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(listing)); return; }
      res.writeHead(bytes.has(sha256) ? 200 : 404).end(bytes.get(sha256));
      return;
    }
    marp.sees.push(req.headers.cookie || req.headers.authorization);
    const principal = req.url === '/api/v2/auth/principal' && PEOPLE[req.headers.cookie || req.headers.authorization];
    res.writeHead(principal ? 200 : 401, { 'content-type': 'application/json' }).end(JSON.stringify(principal ? { principal } : {}));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return Object.assign(marp, { url: new URL(`http://127.0.0.1:${server.address().port}`), close: () => { server.closeAllConnections(); server.close(); } });
}

export const newFolder = () => mkdtempSync(join(tmpdir(), 'marp-files-'));
/** Windows can hold a folder for a moment after the program using it has ended. */
export async function removeFolder(dir) {
  for (let tries = 0; ; tries += 1) {
    try { rmSync(dir, { recursive: true, force: true }); return; } catch (error) { if (tries >= 40) throw error; }
    await new Promise((done) => setTimeout(done, 250));
  }
}

/**
 * Ten ports nothing else is using. The tenth is held open for as long as the tests run, so
 * that two runs side by side never choose the same ten.
 */
export async function sparePorts() {
  const free = (port) => new Promise((done) => {
    const server = http.createServer().once('error', () => done(null)).listen(port, '127.0.0.1', () => done(server));
  });
  for (;;) {
    const first = 12_000 + Math.floor(Math.random() * 1_800) * 10; // below what Windows and Linux hand out themselves
    const held = await free(first + 9);
    if (!held) continue;
    held.unref();
    const others = await Promise.all(Array.from({ length: 9 }, (_, i) => free(first + i)));
    await Promise.all(others.map((server) => server && new Promise((done) => server.close(done))));
    if (others.every(Boolean)) return first;
    held.close();
  }
}

export const testConfig = async (dataDir, marpUrl) => ({
  host: '127.0.0.1', port: 0, tls: null, dataDir, key: KEY, marpUrl, allowUntrustedCert: false, minFreeBytes: 1024 ** 3, enginePort: await sparePorts(), phoneEveryMs: 200,
});

export async function runServer({ say = () => {}, ...settings } = {}) {
  const marp = await fakeMarp();
  const dataDir = newFolder();
  const running = await start({ ...await testConfig(dataDir, marp.url), ...settings }, { say });
  const base = `http://127.0.0.1:${running.port}`;
  const as = { marp: { 'x-marp-files-key': KEY }, person: { cookie: 'session=person' }, worker: { authorization: 'Bearer worker' }, stranger: { cookie: 'session=nobody' }, none: {} };
  const call = (who, method, path, { body, headers, ...rest } = {}) => fetch(base + path, { method, body, headers: { ...as[who], ...headers }, ...rest });
  return { ...running, base, dataDir, call, fake: marp, end: async () => { await running.stop(); marp.close(); await removeFolder(dataDir); } };
}
