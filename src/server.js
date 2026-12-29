/**
 * The file server's API. This is the only part the network can reach.
 *
 * @module server
 */

import { readFileSync } from 'node:fs';
import { statfs } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import { pipeline } from 'node:stream/promises';
import { MarpUnreachable } from './auth.js';
import { PART_BYTES, StoreError } from './engine/store.js';
import { isKindName } from './kinds.js';

const PASSED_BACK = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified'];
const PASSED_ON = ['range', 'if-none-match', 'if-modified-since', 'if-range'];

const refuse = (status, code, message) => new StoreError(status, code, message);

/** A file's path from its address, or an error. Nothing may climb out of its kind. */
export function filePath(encoded) {
  let path;
  try { path = encoded.split('/').map(decodeURIComponent).join('/'); } catch { throw refuse(400, 'BAD_PATH', 'That is not a valid file path.'); }
  const bad = !path || Buffer.byteLength(path) > 900
    || /[\u0000-\u001f\u007f\\]/.test(path)
    || path.split('/').some((part) => part === '' || part === '.' || part === '..');
  if (bad) throw refuse(400, 'BAD_PATH', 'That is not a valid file path.');
  return path;
}

function reply(res, status, body) {
  const text = body === undefined ? '' : JSON.stringify(body);
  res.writeHead(status, { ...(text ? { 'content-type': 'application/json' } : {}), 'content-length': Buffer.byteLength(text), 'cache-control': 'no-store' });
  res.end(text);
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 64 * 1024) throw refuse(413, 'TOO_LARGE', 'That is too much to read.');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString()); } catch { throw refuse(400, 'BAD_JSON', 'The request is not valid JSON.'); }
}

/**
 * @param {object} parts
 * @param {import('./engine/store.js').Store} parts.store
 * @param {import('./kinds.js').Kinds} parts.kinds
 * @param {import('./usage.js').Usage} parts.usage
 * @param {{state: string, restarts: number}} parts.engine
 * @param {(headers: object) => Promise<object|null>} parts.whoIs see `createAuth`.
 * @param {string} parts.dataDir
 * @param {number} parts.minFreeBytes
 * @param {string} parts.version
 * @param {{cert: string, key: string}|null} [parts.tls]
 */
export function createFileServer({ store, kinds, usage, engine, whoIs, dataDir, minFreeBytes, version, tls = null, say = console.error }) {
  const startedAt = new Date().toISOString();

  const disk = async () => {
    const s = await statfs(dataDir);
    return { totalBytes: s.blocks * s.bsize, freeBytes: s.bavail * s.bsize };
  };

  const signedIn = async (req) => {
    const who = await whoIs(req.headers);
    if (!who) throw refuse(401, 'SIGN_IN_NEEDED', 'Sign in to MARP first.');
    return who;
  };
  const marpOnly = async (req) => {
    if ((await signedIn(req)).is !== 'marp') throw refuse(403, 'NOT_ALLOWED', 'Only MARP may do that.');
  };
  const mayWrite = async (req, kind) => {
    const who = await signedIn(req);
    if (who.is === 'marp' || (who.is === 'worker' && kinds.get(kind)?.workersMayWrite)) return;
    throw refuse(403, 'NOT_ALLOWED', 'You may not store or delete these files.');
  };
  const known = (kind) => {
    if (!kinds.get(kind)) throw refuse(404, 'NO_SUCH_KIND', 'MARP has not set up that kind of file.');
  };

  async function storeFile(req, res, kind, path) {
    const size = Number(req.headers['content-length']);
    if (!/^\d+$/.test(req.headers['content-length'] || '') || !Number.isSafeInteger(size)) throw refuse(411, 'SIZE_NEEDED', 'Say how large the file is, with content-length.');
    const sha256 = req.headers['x-marp-sha256']?.toLowerCase() || null;
    if (sha256 && !/^[0-9a-f]{64}$/.test(sha256)) throw refuse(400, 'BAD_SHA256', 'x-marp-sha256 is not a sha256.');
    if (!sha256 && size > PART_BYTES) throw refuse(400, 'SHA256_NEEDED', 'Files over 16 MB must be sent with x-marp-sha256.');
    const { maxBytes } = kinds.get(kind);
    if (maxBytes != null && size > maxBytes) throw refuse(413, 'OVER_LIMIT', `That file is larger than everything ${kind} may use.`);
    if ((await disk()).freeBytes - size < minFreeBytes) throw refuse(507, 'DISK_FULL', 'The file server is too full to take that file.');
    const stored = await usage.whileStoring(kind, path, () => store.put(kind, path, req, { size, sha256, type: req.headers['content-type'] || 'application/octet-stream' }));
    reply(res, 201, { kind, path, ...stored });
  }

  const describe = (name) => ({ name, maxBytes: null, ...kinds.get(name), ...usage.of(name) });

  async function sendFile(req, res, kind, path) {
    const headers = Object.fromEntries(PASSED_ON.filter((h) => req.headers[h]).map((h) => [h, req.headers[h]]));
    const file = await store.get(kind, path, { method: req.method, headers });
    const out = Object.fromEntries(PASSED_BACK.filter((h) => file.headers[h]).map((h) => [h, file.headers[h]]));
    if (file.sha256) out['x-marp-sha256'] = file.sha256;
    out['cache-control'] = 'private, no-cache';
    // A stored web page must never run as though it were part of MARP.
    out['x-content-type-options'] = 'nosniff';
    out['content-security-policy'] = "sandbox; default-src 'none'";
    res.writeHead(file.status, out);
    await pipeline(file.stream, res);
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://file-server');
    const { method } = req;
    if (url.pathname === '/healthz' && method === 'GET') return reply(res, engine.state === 'running' ? 200 : 503, { ok: engine.state === 'running' });

    const [, v1, area, kind, ...rest] = url.pathname.split('/');
    if (v1 !== 'v1') throw refuse(404, 'NOT_FOUND', 'There is nothing at that address.');

    if (area === 'status' && kind === undefined && method === 'GET') {
      await marpOnly(req);
      return reply(res, 200, { version, startedAt, storage: { state: engine.state, restarts: engine.restarts }, disk: { ...await disk(), keepFreeBytes: minFreeBytes } });
    }
    if (area === 'kinds' && !rest.length) {
      await marpOnly(req);
      if (kind === undefined && method === 'GET') return reply(res, 200, { kinds: kinds.list().map(({ name }) => describe(name)) });
      if (kind !== undefined && method === 'PUT') {
        if (!isKindName(kind)) throw refuse(400, 'BAD_KIND', 'A kind is 2 to 40 lower-case letters, digits and hyphens.');
        const { workersMayWrite, keep, maxBytes = null } = await readJson(req);
        if (typeof workersMayWrite !== 'boolean') throw refuse(400, 'BAD_KIND', 'Say whether workersMayWrite is true or false.');
        if (maxBytes !== null && (!Number.isSafeInteger(maxBytes) || maxBytes < 1)) throw refuse(400, 'BAD_KIND', 'maxBytes is a whole number of bytes, or null for no limit.');
        if (keep !== undefined && typeof keep !== 'boolean') throw refuse(400, 'BAD_KIND', 'keep is true for files that cannot be made again, or false.');
        const settled = kinds.settle(kind, { workersMayWrite, keep, maxBytes }, usage.of(kind).files);
        if (settled.refused) throw refuse(409, 'KEPT_FOR_GOOD', settled.refused);
        await store.ensureKind(kind);
        kinds.set(kind, settled);
        const removed = await usage.rotate(kind);
        return reply(res, 200, { ...describe(kind), removed });
      }
    }
    if (area === 'files' && kind !== undefined) {
      if (!rest.length && method === 'GET') {
        await marpOnly(req);
        known(kind);
        const limit = Number(url.searchParams.get('limit') || 1000);
        if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw refuse(400, 'BAD_LIMIT', 'limit is a number from 1 to 1000.');
        return reply(res, 200, await store.list(kind, { limit, after: url.searchParams.get('after') || '', prefix: url.searchParams.get('prefix') || '' }));
      }
      if (rest.length) {
        if (method === 'GET' || method === 'HEAD') { await signedIn(req); known(kind); return sendFile(req, res, kind, filePath(rest.join('/'))); }
        if (method === 'PUT') { await mayWrite(req, kind); known(kind); return storeFile(req, res, kind, filePath(rest.join('/'))); }
        if (method === 'DELETE') { await mayWrite(req, kind); known(kind); const path = filePath(rest.join('/')); await store.remove(kind, path); usage.forget(kind, path); return reply(res, 204); }
      }
    }
    throw refuse(404, 'NOT_FOUND', 'There is nothing at that address.');
  }

  const listener = (req, res) => {
    handle(req, res).catch((error) => {
      if (res.headersSent || res.destroyed) { res.destroy(); return; }
      let known = error;
      if (error instanceof MarpUnreachable) known = refuse(503, 'MARP_UNREACHABLE', 'MARP is not answering, so nobody can be checked.');
      else if (!(error instanceof StoreError)) { say(error); known = refuse(500, 'FAILED', 'Something went wrong on the file server.'); }
      // Whatever is left of a refused upload is not read, so the connection cannot be reused.
      if (!req.complete) { res.setHeader('connection', 'close'); res.once('finish', () => req.destroy()); }
      reply(res, known.status, { error: { code: known.code, message: known.message } });
    });
  };

  const options = { requestTimeout: 0, headersTimeout: 30_000 }; // a large upload may take hours
  const server = tls ? https.createServer({ ...options, cert: readFileSync(tls.cert), key: readFileSync(tls.key) }, listener) : http.createServer(options, listener);
  server.timeout = 120_000; // with nothing at all moving, so a dead connection does not last for ever
  return server;
}
