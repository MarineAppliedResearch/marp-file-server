import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import https from 'node:https';
import { test } from 'node:test';
import { askMarp } from '../../src/auth.js';
import { makeCertificate } from '../../src/certificate.js';
import { certificateOf } from '../../src/trust.js';

async function secureMarp(made, run) {
  const server = https.createServer(made, (req, res) => { res.end(JSON.stringify({ principal: { type: 'user', id: 1 } })); });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  try { await run(`https://127.0.0.1:${server.address().port}`); } finally { server.closeAllConnections(); server.close(); }
}

test('makes a certificate of its own that others can read', () => {
  const { cert } = makeCertificate('files-1');
  const read = new X509Certificate(cert);
  assert.match(read.subject, /MARP File Server files-1/);
  assert.equal(read.verify(read.publicKey), true);
  assert.ok(new Date(read.validTo) > new Date(Date.now() + 19 * 365 * 86400e3));
});

test('R5: trusts the certificate it remembered, and no other', async () => {
  const mine = makeCertificate('a');
  const other = makeCertificate('a');
  await secureMarp(mine, async (at) => {
    const certificate = await certificateOf(at);
    assert.equal(new X509Certificate(certificate).fingerprint256, new X509Certificate(mine.cert).fingerprint256);
    assert.deepEqual(await askMarp(() => ({ marpUrl: at, certificate }))({ cookie: 'a' }), { type: 'user', id: 1 });
    await assert.rejects(askMarp(() => ({ marpUrl: at }))({ cookie: 'a' }), /could not be asked/);
    await assert.rejects(askMarp(() => ({ marpUrl: at, certificate: other.cert }))({ cookie: 'a' }), /could not be asked/);
  });
});
