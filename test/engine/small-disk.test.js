import assert from 'node:assert/strict';
import { statfs } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { runServer } from '../support/run.js';

// The engine sets space aside for each kind of file. It once took so much for the first that
// a small disk had none left for the second.
test('a small disk has room for many kinds of file', async () => {
  const s = await runServer({ engineTuning: { maxVolumes: 10 } });
  try {
    for (let n = 1; n <= 8; n += 1) {
      await s.call('marp', 'PUT', `/v1/kinds/kind-${n}`, { body: '{"workersMayWrite":false}' });
      const res = await s.call('marp', 'PUT', `/v1/files/kind-${n}/a`, { body: 'x' });
      assert.equal(res.status, 201, `kind ${n}: ${await res.text()}`);
    }
  } finally { await s.end(); }
});

test('a disk with little room to spare still takes a file of every kind, down to its limit', async () => {
  // Room for about fourteen of the engine's 1 GB volumes. Each kind of file has one of its own.
  // No closer to the limit than that, as other programs use the disk meanwhile.
  const { bavail, bsize } = await statfs(tmpdir());
  const minFreeBytes = Math.max(0, Math.floor(bavail * bsize / 1024 ** 3) - 14) * 1024 ** 3;
  const s = await runServer({ minFreeBytes });
  try {
    for (let i = 0; i < 24; i += 1) {
      await s.call('marp', 'PUT', `/v1/kinds/kind-${i}`, { body: '{"workersMayWrite":false}' });
      const r = await s.call('marp', 'PUT', `/v1/files/kind-${i}/a`, { body: 'x' });
      assert.equal(r.status, 201, `kind ${i}: ${await r.text()}`);
    }
  } finally { await s.end(); }
});
