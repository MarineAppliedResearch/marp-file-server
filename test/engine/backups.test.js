import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { run } from '../../scripts/backups.js';
import { FOLDER } from '../../src/backups.js';
import { start } from '../../src/main.js';
import { fakeMarp, KEY, newFolder, removeFolder, testConfig } from '../support/run.js';

/** Null while a new version is taking the place of the old one. */
const textOf = (path) => { try { return readFileSync(path, 'utf8'); } catch { return null; } };
/** Windows can hold a folder for a moment after the program using it has ended. */
async function move(from, to) {
  for (let tries = 0; ; tries += 1) try { renameSync(from, to); return; } catch (error) { if (tries >= 40) throw error; await sleep(250); }
}
const encoded = (path) => path.split('/').map(encodeURIComponent).join('/');

/** A file server, and a "drive" that is a folder two others can be swapped with. */
async function running(work, { backUp = ['raw-files'] } = {}) {
  const marp = await fakeMarp();
  const folders = [newFolder(), newFolder()];
  const at = { drive: folders[1], folders };
  at.settings = { ...await testConfig(folders[0], marp.url), minFreeBytes: 0, backupRetryMs: 300, backupSaveMs: 50, drives: async () => at.drives ?? [{ path: at.drive, name: 'Test drive', kind: 'disk' }] };
  at.begin = async () => { at.server = await start(at.settings, { say: () => {} }); at.settings.port = at.server.port; };
  at.end = async () => { const { server } = at; at.server = null; await server?.stop(); };
  at.call = (method, path, body, key = KEY) => fetch(`http://127.0.0.1:${at.server.port}${path}`, { method, body: body && typeof body === 'object' && !Buffer.isBuffer(body) ? JSON.stringify(body) : body, headers: { 'x-marp-files-key': key } });
  at.json = async (...asked) => { const res = await at.call(...asked); return { status: res.status, body: await res.json().catch(() => null) }; };
  at.add = (more = {}) => at.json('POST', '/v1/backups', { folder: at.drive, kinds: backUp, ...more });
  at.backups = async () => (await at.json('GET', '/v1/backups')).body.backups;
  at.until = async (what, ok) => { let last; for (let i = 0; i < 300; i += 1) { [last] = await at.backups(); if (ok(last)) return last; await sleep(100); } return assert.fail(`waited too long: ${what}. ${JSON.stringify(last)}`); };
  at.copied = (n) => at.until(`${n} copies`, (s) => s.state === 'running' && s.files === n && s.waiting === 0);
  at.put = async (path, text, kind = 'raw-files') => assert.equal((await at.call('PUT', `/v1/files/${kind}/${encoded(path)}`, text)).status, 201);
  at.get = async (path, kind = 'raw-files') => { const res = await at.call('GET', `/v1/files/${kind}/${encoded(path)}`); return res.ok ? res.text() : null; };
  at.tool = (...args) => run(at.settings, args, () => {});
  at.newServer = async () => { await at.end(); folders.push(newFolder()); at.settings.dataDir = folders.at(-1); await at.begin(); };
  at.kinds = async () => {
    await at.call('PUT', '/v1/kinds/raw-files', { workersMayWrite: false });
    await at.call('PUT', '/v1/kinds/map-tiles', { workersMayWrite: false, maxBytes: 1000 });
  };
  await at.begin();
  try {
    await at.kinds();
    const added = await at.add();
    assert.equal(added.status, 201, JSON.stringify(added.body));
    [{ id: at.id, path: at.copies }] = added.body.backups;
    await work(at);
  } finally { await at.end(); marp.close(); for (const f of folders) await removeFolder(f); }
}

describe('backups', { concurrency: true }, () => {
test('chosen files are copied as plain files, and a rebuilt server restores them', () => running(async (at) => {
  const big = randomBytes(20 * 1024 * 1024);
  await fetch(`http://127.0.0.1:${at.server.port}/v1/files/raw-files/cruise%201/big.raw`, { method: 'PUT', body: big, headers: { 'x-marp-files-key': KEY, 'x-marp-sha256': createHash('sha256').update(big).digest('hex') } });
  // Two names Windows cannot tell apart, one it does not allow, and a file where a folder is.
  const small = { 'cruise 1/Dive.out': 'upper', 'cruise 1/dive.out': 'lower', 'cruise 1/a:b?.out': 'awkward' };
  for (const [path, text] of Object.entries(small)) await at.put(path, text);
  await at.put('1', 'can be made again', 'map-tiles');
  const status = await at.copied(4);
  assert.deepEqual([status.sameDisk, status.missing, status.bytes, status.kinds, status.name], [true, 0, big.length + 17, ['raw-files'], `Test drive · ${at.drive.split(/[\\/]/).at(-1)}`]);
  assert.ok(status.totalBytes > status.freeBytes);
  assert.ok(at.copies.startsWith(join(at.drive, FOLDER, 'Test MARP')));
  assert.ok(readFileSync(join(at.copies, 'raw-files/cruise 1/big.raw')).equals(big));
  assert.equal(existsSync(join(at.copies, 'map-tiles')), false);
  assert.deepEqual(await at.tool('check'), { good: 4, bad: 0 });

  // The computer is replaced, so the server starts with nothing and knows of no backup.
  await at.newServer();
  assert.deepEqual(await at.backups(), []);
  const found = await at.add();
  assert.deepEqual([found.status, found.body.error.code, found.body.error.found[0].marp], [409, 'BACKUP_FOUND', 'Test MARP']);
  const carried = await at.add({ carryOn: found.body.error.found[0].dir });
  assert.equal(carried.status, 201);
  await at.until('it to see what is missing', (s) => s.missing === 4);
  assert.deepEqual(await at.tool('restore'), { restored: 4, failed: 0 });
  await at.copied(4);
  for (const [path, text] of Object.entries(small)) assert.equal(await at.get(path), text);
  assert.ok(Buffer.from(await (await at.call('GET', '/v1/files/raw-files/cruise%201/big.raw')).arrayBuffer()).equals(big));
  assert.deepEqual(await at.tool('restore'), { restored: 0, failed: 0 });
  assert.equal((await at.backups())[0].missing, 0);
  assert.equal(readdirSync(join(at.copies, 'copying')).length, 0);
}));

test('files whose names differ only in capitals never share a copy, however many go at once', () => running(async (at) => {
  const names = Array.from({ length: 60 }, (_, i) => [`dive ${i} a`, `dive ${i} A`]).flat();
  await at.json('PUT', `/v1/backups/${at.id}`, { kinds: [] });
  for (const name of names) await at.put(name, name);
  await at.json('PUT', `/v1/backups/${at.id}`, { kinds: ['raw-files'] });
  await at.copied(names.length);
  await sleep(200);
  assert.deepEqual(await at.tool('check'), { good: names.length, bad: 0 });
}));

test('the list is written as soon as copying is done, even where it is gathered for longer', () => running(async (at) => {
  await at.end();
  at.settings.backupSaveMs = 60_000;                       // as on Google Drive
  await at.begin();
  for (const name of ['a', 'b']) await at.put(name, name);
  await at.copied(2);                                      // which is not said until the list has them
  assert.deepEqual(await at.tool('check'), { good: 2, bad: 0 });
}));

test('a file deleted or replaced by mistake can be put back', () => running(async (at) => {
  await at.put('a', 'first');
  await at.copied(1);
  await at.put('a', 'second');
  await at.until('the new version to be copied', () => textOf(join(at.copies, 'raw-files/a')) === 'second');
  await sleep(200);
  await at.tool('restore-deleted', 'raw-files', 'a');
  assert.equal(await at.get('a'), 'first');
  await at.until('the copy to follow', () => textOf(join(at.copies, 'raw-files/a')) === 'first');
  await at.copied(1);
  assert.equal((await at.call('DELETE', '/v1/files/raw-files/a')).status, 204);
  await at.copied(0);
  assert.equal(existsSync(join(at.copies, 'raw-files/a')), false);
  assert.deepEqual(await at.tool('restore'), { restored: 0, failed: 0 }); // deleted on purpose, so it does not come back by itself
  await sleep(200);
  await at.tool('restore-deleted', 'raw-files', 'a');
  assert.equal(await at.get('a'), 'first');
}));

test('an unplugged drive holds nothing up, and what it missed is made good when it is back', () => running(async (at) => {
  for (const name of ['before', 'doomed', 'again']) await at.put(name, name);
  await at.copied(3);
  await at.end();                                  // Windows will not move a folder in use
  await move(at.drive, `${at.drive}-away`);
  await at.begin();
  const away = await at.until('it to notice', (s) => s.state === 'unavailable');
  assert.match(away.reason, /not there/);
  assert.equal(away.freeBytes, null);
  await at.put('during', 'during');
  for (const name of ['doomed', 'again']) assert.equal((await at.call('DELETE', `/v1/files/raw-files/${name}`)).status, 204);
  await at.put('again', 'stored again');
  await sleep(700);
  assert.equal(existsSync(at.drive), false);              // never made on the wrong disk
  await at.end(); await at.begin();                // what it owes the drive is remembered
  mkdirSync(at.drive);                                     // as an empty mount point is there without its drive
  await sleep(700);
  assert.deepEqual(readdirSync(at.drive), []);
  await removeFolder(at.drive);
  await move(`${at.drive}-away`, at.drive);
  await at.until('it to catch up', (s) => s.state === 'running' && s.files === 3 && !s.waiting && textOf(join(at.copies, 'raw-files/again')) === 'stored again');
  assert.equal(textOf(join(at.copies, 'raw-files/during')), 'during');
  await at.until('the deletion', () => !existsSync(join(at.copies, 'raw-files/doomed')));
  assert.equal((await at.backups())[0].missing, 0);
}));

test('a drive unplugged while it runs is noticed, and found again under another letter', () => running(async (at) => {
  at.folders.push(newFolder());
  const inside = join(at.drive, 'Backups');
  mkdirSync(inside);
  await at.call('DELETE', `/v1/backups/${at.id}`);
  assert.equal((await at.add({ folder: inside })).status, 201);
  await at.put('a', 'a');
  await at.copied(1);
  const other = at.folders.at(-1);
  await at.end();
  await move(inside, join(other, 'Backups'));
  at.drives = [{ path: other, name: 'Test drive', kind: 'removable' }];
  await at.begin();
  const back = await at.until('it to be found', (s) => s.state === 'running');
  assert.equal(back.folder, join(other, 'Backups'));
  await at.put('b', 'b');
  await at.copied(2);
  // Now the folder goes while it is running.
  await sleep(300);
  await removeFolder(join(other, 'Backups'));
  await at.until('it to notice', (s) => s.state === 'unavailable');
  await at.put('c', 'c');
  assert.equal(existsSync(join(other, 'Backups')), false);
}));

test('files missing from the server are reported, and only a good copy is restored', () => running(async (at) => {
  for (const name of ['lost', 'bad copy']) await at.put(name, name);
  await at.copied(2);
  for (const name of ['lost', 'bad copy']) await at.server.store.remove('raw-files', name); // lost, not deleted by MARP
  await at.end(); await at.begin();
  await at.until('it to be noticed', (s) => s.missing === 2);
  assert.equal(textOf(join(at.copies, 'raw-files/lost')), 'lost');
  writeFileSync(join(at.copies, 'raw-files/bad copy'), 'BAD COPY');
  assert.deepEqual(await at.tool('check'), { good: 1, bad: 1 });
  assert.deepEqual(await at.tool('restore'), { restored: 1, failed: 1 });
  assert.equal(await at.get('lost'), 'lost');
  assert.equal(await at.get('bad copy'), null);
}));

test('a kind is backed up from when it is chosen, and files that went to a limit go from the backup too', () => running(async (at) => {
  await at.put('old', 'x'.repeat(400), 'map-tiles');
  await sleep(1100);                                       // the oldest goes first, to the second
  assert.equal((await at.json('PUT', `/v1/backups/${at.id}`, { kinds: ['raw-files', 'map-tiles', 'not-here-yet'] })).status, 200);
  await at.copied(1);
  await at.put('new', 'y'.repeat(400), 'map-tiles');
  await at.put('newer', 'z'.repeat(400), 'map-tiles');
  await at.until('the oldest to go', (s) => s.files === 2 && !s.waiting && !existsSync(join(at.copies, 'map-tiles/old')));
  assert.equal(existsSync(join(at.copies, 'deleted')), false);
  await at.call('PUT', '/v1/kinds/not-here-yet', { workersMayWrite: false });
  await at.put('a', 'a', 'not-here-yet');
  await at.copied(3);
  // Taken off: what is there stays, and nothing new goes.
  await at.json('PUT', `/v1/backups/${at.id}`, { kinds: ['raw-files'] });
  await at.put('b', 'b', 'not-here-yet');
  await at.put('raw', 'raw');
  await at.copied(4);
  assert.equal(existsSync(join(at.copies, 'not-here-yet/a')), true);
  assert.equal(existsSync(join(at.copies, 'not-here-yet/b')), false);
}));

test('each MARP has a folder of its own, and only the one that manages the server chooses where', () => running(async (at) => {
  const second = await fakeMarp({ name: 'Second MARP' });
  try {
    const { id } = (await at.json('POST', '/v1/marps', { url: second.url.origin })).body;
    const { key } = at.server.areas.get(id).record;
    const asSecond = (...asked) => at.json(...asked, ...(asked.length < 3 ? [undefined] : []), key);
    assert.equal((await asSecond('GET', '/v1/folders')).status, 403);
    assert.equal((await asSecond('POST', '/v1/backups', { folder: at.drive, kinds: [] })).status, 403);
    assert.equal((await asSecond('DELETE', `/v1/backups/${at.id}`)).status, 403);
    const [seen] = (await asSecond('GET', '/v1/backups')).body.backups;
    assert.deepEqual([seen.state, seen.folder, seen.path], ['off', undefined, undefined]);

    for (const [who, text] of [[KEY, 'mine'], [key, 'theirs']]) { await at.call('PUT', '/v1/kinds/raw-files', { workersMayWrite: false }, who); await at.call('PUT', '/v1/files/raw-files/a', text, who); }
    await at.copied(1);
    assert.equal((await asSecond('PUT', `/v1/backups/${at.id}`, { kinds: ['raw-files'] })).status, 200);
    for (let i = 0; i < 100 && (await asSecond('GET', '/v1/backups')).body.backups[0].files !== 1; i += 1) await sleep(100);
    assert.deepEqual(readdirSync(join(at.drive, FOLDER)).map((dir) => textOf(join(at.drive, FOLDER, dir, 'raw-files/a'))).sort(), ['mine', 'theirs']);

    // Handed over, the second one manages it.
    assert.equal((await asSecond('PUT', `/v1/marps/${id}`, { manages: true })).status, 403);
    assert.equal((await at.json('PUT', `/v1/marps/${id}`, { manages: true })).body.manages, true);
    assert.equal((await asSecond('GET', '/v1/folders')).status, 200);
    assert.equal((await at.json('GET', '/v1/folders')).status, 403);
    await at.end(); await at.begin();
    assert.equal(at.server.areas.manager.record.id, id);
  } finally { second.close(); }
}));

test('a folder that cannot be used is refused, and nothing is left there', () => running(async (at) => {
  const refused = async (folder, status, more) => assert.equal((await at.add({ folder, ...more })).status, status, folder);
  await refused(at.settings.dataDir, 409);                 // where the files are
  await refused(join(at.settings.dataDir, 'config'), 409);
  await refused(join(at.drive, 'gone'), 404);
  await refused(at.drive, 409);                            // it goes there already
  await refused(at.copies, 409);                           // the same, by the folder it made
  await refused('relative', 400);
  assert.equal((await at.backups()).length, 1);
  await at.put('a', 'a');
  await at.copied(1);
  // Stopped, and started again in the same place, it carries on with what is there.
  assert.equal((await at.call('DELETE', `/v1/backups/${at.id}`)).status, 204);
  assert.deepEqual(await at.backups(), []);
  assert.equal(textOf(join(at.copies, 'raw-files/a')), 'a');
  assert.equal((await at.add()).status, 201);
  await at.copied(1);
  assert.deepEqual(readdirSync(join(at.drive, FOLDER)).length, 1);
}));
});
