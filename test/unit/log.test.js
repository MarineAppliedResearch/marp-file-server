import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Log } from '../../src/log.js';

test('a full log starts afresh and keeps the one before it, so it never fills the disk', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'marp-log-'));
  const path = join(dir, 'a.log');
  const log = new Log(path, 100);
  for (let i = 0; i < 25; i += 1) log.write(`${String(i).padStart(9)}\n`);
  await new Promise((done) => log.end(done));
  assert.equal(readFileSync(path, 'utf8').trim().split(/\s+/).at(-1), '24');
  assert.ok(readFileSync(path).length <= 100 && readFileSync(`${path}.old`).length <= 100);
  rmSync(dir, { recursive: true, force: true });
});
