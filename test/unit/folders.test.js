import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { drives, folderPath, isWithin, linuxMounts, look, make } from '../../src/folders.js';
import { newFolder, removeFolder } from '../support/run.js';

test('the drives of this computer are found, with their room', async () => {
  const found = await drives();
  assert.ok(found.length);
  const mine = found.find((d) => isWithin(process.cwd(), d.path));
  assert.ok(mine.totalBytes > mine.freeBytes && mine.freeBytes > 0);
});

test('on Linux, only disks a person might mean are shown', () => {
  const found = linuxMounts(['/dev/sda2 / ext4 rw 0 0', 'proc /proc proc rw 0 0', 'tmpfs /run tmpfs rw 0 0', '/dev/sda1 /boot/efi vfat rw 0 0', '/dev/loop1 /snap/core/1 squashfs ro 0 0',
    '/dev/sdb1 /media/me/My\\040Backup exfat rw 0 0', 'nas:/x /mnt/nas nfs4 rw 0 0', 'gd: /mnt/drive fuse.rclone rw 0 0', ''].join('\n'));
  assert.deepEqual(found.map((d) => [d.path, d.name, d.kind]), [['/', null, 'disk'], ['/media/me/My Backup', 'My Backup', 'removable'], ['/mnt/nas', 'nas', 'network'], ['/mnt/drive', 'drive', 'network']]);
});

test('only folders are listed, never files, and a new one can be made', async () => {
  const dir = newFolder();
  try {
    for (const name of ['b10', 'b9', '.hidden', '$RECYCLE.BIN', 'System Volume Information']) mkdirSync(join(dir, name));
    writeFileSync(join(dir, 'private.txt'), 'x');
    symlinkSync(join(dir, 'b9'), join(dir, 'link'), 'junction');
    const seen = await look(dir);
    assert.deepEqual(seen.folders.map((f) => f.name), ['b9', 'b10', 'link']);
    assert.equal(seen.folders[0].folder, join(dir, 'b9'));
    assert.ok(seen.freeBytes > 0);
    assert.equal((await look(seen.folders[0].folder)).up, dir);
    assert.equal((await make(dir, 'New one')).folder, join(dir, 'New one'));
    await assert.rejects(make(dir, 'New one'), { status: 409 });
    for (const name of ['../up', 'a/b', 'a\\b', '', ' ', '..', 'con', 'end.', 'x:y']) await assert.rejects(make(dir, name), { status: 400 }, name);
    await assert.rejects(look(join(dir, 'gone')), { status: 404 });
  } finally { await removeFolder(dir); }
});

test('a path must be whole, and on this computer', () => {
  for (const path of ['', 'here', '../up', null, 7, ...(process.platform === 'win32' ? ['\\\\elsewhere\\share', '//elsewhere/share', '\\\\?\\C:\\x', '\\\\.\\pipe\\x'] : [])]) assert.throws(() => folderPath(path), { status: 400 }, String(path));
});

test('a folder that only begins the same is not inside', () => {
  assert.equal(isWithin(join('/a', 'data'), join('/a', 'data')), true);
  assert.equal(isWithin(join('/a', 'data', 'x'), join('/a', 'data')), true);
  assert.equal(isWithin(join('/a', 'data-2'), join('/a', 'data')), false);
});
