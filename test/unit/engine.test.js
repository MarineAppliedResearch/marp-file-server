import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { engineArgs, enginePorts } from '../../src/engine/process.js';
import { buildFor, verifyDownload } from '../../src/engine/release.js';

const args = engineArgs({ ports: enginePorts(21330), filesDir: '/f', s3Config: '/c', minFreeBytes: 0 });

test('R3: the engine is bound to this computer and reports nothing', () => {
  assert.ok(args.includes('-ip.bind=127.0.0.1'));
  assert.ok(args.includes('-ip=127.0.0.1'));
  assert.ok(args.includes('-master.telemetry=false'));
  assert.ok(!args.some((a) => /\.ip\.bind=/.test(a)), 'no part of it is bound separately');
});

test('R3: the parts of the engine that are not used are off', () => {
  assert.ok(args.includes('-s3.port.iceberg=0'));
  assert.ok(args.includes('-s3.port.lance=0'));
});

test('R2: a download that is not the pinned file is refused', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'marp-files-'));
  try {
    writeFileSync(join(dir, 'x'), 'not the engine');
    await assert.rejects(verifyDownload(join(dir, 'x'), buildFor('linux', 'x64').sha256), /not the expected file/);
  } finally { rmSync(dir, { recursive: true }); }
});

test('R1: there is a build for Windows and for Linux, and a plain error otherwise', () => {
  assert.ok(buildFor('win32', 'x64'));
  assert.ok(buildFor('linux', 'x64'));
  assert.throws(() => buildFor('sunos', 'x64'), /Supported/);
});
