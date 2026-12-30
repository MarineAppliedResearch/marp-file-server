import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { run } from '../../scripts/copies.js';
import { start } from '../../src/main.js';
import { fakeMarp, KEY, newFolder, removeFolder, testConfig } from '../support/run.js';

/** Null while a new version is taking the place of the old one. */
const textOf = (path) => { try { return readFileSync(path, 'utf8'); } catch { return null; } };

async function running(work) {
  const marp = await fakeMarp();
  const folders = [newFolder(), newFolder()];
  const at = { copies: folders[1], said: [] };
  at.settings = { ...await testConfig(folders[0], marp.url), copyDir: folders[1], copyRetryMs: 300 };
  at.begin = async () => { at.server = await start(at.settings, { say: (t) => at.said.push(t) }); at.settings.port = at.server.port; };
  at.call = (method, path, body) => fetch(`http://127.0.0.1:${at.server.port}${path}`, { method, body: body && typeof body === 'object' && !Buffer.isBuffer(body) ? JSON.stringify(body) : body, headers: { 'x-marp-files-key': KEY } });
  at.status = async () => (await (await at.call('GET', '/v1/status')).json()).secondCopy;
  at.until = async (what, ok) => { let last; for (let i = 0; i < 300; i += 1) { last = await at.status(); if (ok(last)) return last; await sleep(100); } return assert.fail(`waited too long: ${what}. ${JSON.stringify(last)}`); };
  at.copied = (n) => at.until(`${n} copies`, (s) => s.state === 'running' && s.files === n && s.waiting === 0);
  at.tool = (...args) => run({ ...at.settings, key: KEY }, args, () => {});
  at.newDisk = async () => { await at.server.stop(); folders.push(newFolder()); at.settings.dataDir = folders.at(-1); await at.begin(); };
  await at.begin();
  try {
    await at.call('PUT', '/v1/kinds/raw-files', { workersMayWrite: false });
    await at.call('PUT', '/v1/kinds/map-tiles', { workersMayWrite: false, maxBytes: 1e6 });
    await work(at);
  } finally { await at.server.stop(); marp.close(); for (const f of folders) await removeFolder(f); }
}

describe('second copies', { concurrency: true }, () => {
test('files kept for good are copied as plain files, and a lost disk is put back from them', () => running(async (at) => {
  const big = randomBytes(20 * 1024 * 1024);
  const { createHash } = await import('node:crypto');
  await fetch(`http://127.0.0.1:${at.server.port}/v1/files/raw-files/cruise%201/big.raw`, { method: 'PUT', body: big, headers: { 'x-marp-files-key': KEY, 'x-marp-sha256': createHash('sha256').update(big).digest('hex') } });
  // Two names Windows cannot tell apart, one it does not allow, and a file where a folder is.
  const small = { 'cruise 1/Dive.out': 'upper', 'cruise 1/dive.out': 'lower', 'cruise 1/a:b?.out': 'awkward' };
  for (const [path, text] of Object.entries(small)) assert.equal((await at.call('PUT', `/v1/files/raw-files/${path.split('/').map(encodeURIComponent).join('/')}`, text)).status, 201);
  await at.call('PUT', '/v1/files/map-tiles/1', 'can be made again');
  const status = await at.copied(4);
  assert.deepEqual([status.sameDisk, status.missing, status.bytes], [true, 0, big.length + 17]);
  assert.ok(readFileSync(join(at.copies, 'raw-files/cruise 1/big.raw')).equals(big));
  assert.equal(existsSync(join(at.copies, 'map-tiles')), false);
  assert.deepEqual(await at.tool('check'), { good: 4, bad: 0 });

  // The disk is replaced, so the server starts with nothing.
  await at.newDisk();
  const refused = await at.until('it to refuse a folder that is not its own', (s) => s.state === 'unavailable');
  assert.match(refused.reason, /another file server/);
  assert.deepEqual(await at.tool('restore'), { restored: 4, failed: 0 });
  await at.tool('adopt');
  await at.copied(4);
  for (const [path, text] of Object.entries(small)) assert.equal(await (await at.call('GET', `/v1/files/raw-files/${path.split('/').map(encodeURIComponent).join('/')}`)).text(), text);
  assert.ok(Buffer.from(await (await at.call('GET', '/v1/files/raw-files/cruise%201/big.raw')).arrayBuffer()).equals(big));
  assert.deepEqual(await at.tool('restore'), { restored: 0, failed: 0 });
  assert.equal(readdirSync(join(at.copies, 'copying')).length, 0);
}));

test('a file deleted or replaced by mistake can be put back', () => running(async (at) => {
  await at.call('PUT', '/v1/files/raw-files/a', 'first');
  await at.copied(1);
  await at.call('PUT', '/v1/files/raw-files/a', 'second');
  await at.until('the new version to be copied', () => textOf(join(at.copies, 'raw-files/a')) === 'second');
  await at.copied(1);
  await at.tool('restore-deleted', 'raw-files', 'a');
  assert.equal(await (await at.call('GET', '/v1/files/raw-files/a')).text(), 'first');
  await at.until('the copy to follow', () => textOf(join(at.copies, 'raw-files/a')) === 'first');
  await at.copied(1);
  assert.equal((await at.call('DELETE', '/v1/files/raw-files/a')).status, 204);
  await at.copied(0);
  assert.equal(existsSync(join(at.copies, 'raw-files/a')), false);
  assert.deepEqual(await at.tool('restore'), { restored: 0, failed: 0 }); // deleted on purpose, so it does not come back by itself
  await at.tool('restore-deleted', 'raw-files', 'a');
  assert.equal(await (await at.call('GET', '/v1/files/raw-files/a')).text(), 'first');
}));

test('an unplugged disk holds nothing up, and what it missed is made good when it is back', () => running(async (at) => {
  await at.call('PUT', '/v1/files/raw-files/before', 'before');
  await at.call('PUT', '/v1/files/raw-files/doomed', 'doomed');
  await at.copied(2);
  await at.server.stop();
  renameSync(at.copies, `${at.copies}-away`);
  await at.begin();
  const away = await at.until('it to notice', (s) => s.state === 'unavailable');
  assert.match(away.reason, /no folder/);
  assert.equal((await at.call('PUT', '/v1/files/raw-files/during', 'during')).status, 201);
  assert.equal((await at.call('DELETE', '/v1/files/raw-files/doomed')).status, 204);
  await sleep(700);
  assert.equal(existsSync(at.copies), false); // never made on the wrong disk
  renameSync(`${at.copies}-away`, at.copies);
  await at.until('it to catch up', (s) => s.state === 'running' && s.files === 2 && !s.waiting);
  assert.equal(readFileSync(join(at.copies, 'raw-files/during'), 'utf8'), 'during');
  assert.equal(existsSync(join(at.copies, 'raw-files/doomed')), false);
}));

test('files missing from the server are reported, and their copies left alone', () => running(async (at) => {
  await at.call('PUT', '/v1/files/raw-files/a', 'a');
  await at.copied(1);
  await at.server.store.remove('raw-files', 'a'); // lost, not deleted by MARP
  await at.server.stop(); await at.begin();
  await at.until('it to be noticed', (s) => s.missing === 1);
  assert.equal(readFileSync(join(at.copies, 'raw-files/a'), 'utf8'), 'a');
  writeFileSync(join(at.copies, 'raw-files/a'), 'b');
  assert.deepEqual(await at.tool('check'), { good: 0, bad: 1 });
  assert.deepEqual(await at.tool('restore'), { restored: 0, failed: 1 }); // a damaged copy is refused on arrival
  mkdirSync(join(at.copies, 'raw-files'), { recursive: true });
}));
});
