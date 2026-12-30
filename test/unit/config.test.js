import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readConfig } from '../../src/config.js';

const good = { MARP_URL: 'https://marp.example.org', MARP_FILES_KEY: 'k'.repeat(32) };

test('starts on this computer only unless told otherwise', () => {
  assert.equal(readConfig(good).host, '127.0.0.1');
});

test('on the network it always has a certificate, its own if it is given none', () => {
  assert.equal(readConfig({ ...good, MARP_FILES_HOST: '0.0.0.0' }).tls, 'own');
  assert.equal(readConfig(good).tls, null);
});

test('needs only the address of MARP, or not even that', () => {
  assert.equal(readConfig({ MARP_URL: good.MARP_URL }).key, null);
  assert.equal(readConfig({}).marpUrl, null);
  assert.throws(() => readConfig({ MARP_FILES_KEY: good.MARP_FILES_KEY }), /MARP_URL/);
});

test('reports every problem at once', () => {
  assert.throws(() => readConfig({ MARP_URL: 'x', MARP_FILES_KEY: 'x', MARP_FILES_PORT: 'x' }), (e) => /MARP_URL/.test(e.message) && /MARP_FILES_KEY/.test(e.message) && /MARP_FILES_PORT/.test(e.message));
});
