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

export async function fakeMarp() {
  const server = http.createServer((req, res) => {
    const principal = req.url === '/api/v2/auth/principal' && PEOPLE[req.headers.cookie || req.headers.authorization];
    res.writeHead(principal ? 200 : 401, { 'content-type': 'application/json' }).end(JSON.stringify(principal ? { principal } : {}));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return { url: new URL(`http://127.0.0.1:${server.address().port}`), close: () => { server.closeAllConnections(); server.close(); } };
}

export const newFolder = () => mkdtempSync(join(tmpdir(), 'marp-files-'));
/** Windows can hold a folder for a moment after the program using it has ended. */
export async function removeFolder(dir) {
  for (let tries = 0; ; tries += 1) {
    try { rmSync(dir, { recursive: true, force: true }); return; } catch (error) { if (tries >= 40) throw error; }
    await new Promise((done) => setTimeout(done, 250));
  }
}

/** Every server in a run gets its own ports, so tests can run side by side. */
let nextPorts = 24330 + (process.pid % 200) * 40;
export const sparePorts = () => { nextPorts += 10; return nextPorts - 10; };

export const testConfig = (dataDir, marpUrl, enginePort = sparePorts()) => ({
  host: '127.0.0.1', port: 0, tls: null, dataDir, key: KEY, marpUrl, allowUntrustedCert: false, minFreeBytes: 1024 ** 3, enginePort,
});

export async function runServer({ say = () => {} } = {}) {
  const marp = await fakeMarp();
  const dataDir = newFolder();
  const running = await start(testConfig(dataDir, marp.url), { say });
  const base = `http://127.0.0.1:${running.port}`;
  const as = { marp: { 'x-marp-files-key': KEY }, person: { cookie: 'session=person' }, worker: { authorization: 'Bearer worker' }, stranger: { cookie: 'session=nobody' }, none: {} };
  const call = (who, method, path, { body, headers, ...rest } = {}) => fetch(base + path, { method, body, headers: { ...as[who], ...headers }, ...rest });
  return { ...running, base, dataDir, call, end: async () => { await running.stop(); marp.close(); await removeFolder(dataDir); } };
}
