import assert from 'node:assert/strict';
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
