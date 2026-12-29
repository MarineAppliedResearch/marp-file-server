import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readConfig } from '../../src/config.js';

const good = { MARP_URL: 'https://marp.example.org', MARP_FILES_KEY: 'k'.repeat(32) };

test('starts on this computer only unless told otherwise', () => {
  assert.equal(readConfig(good).host, '127.0.0.1');
});

test('refuses to listen on the network without a certificate', () => {
  assert.throws(() => readConfig({ ...good, MARP_FILES_HOST: '0.0.0.0' }), /needs a certificate/);
});

test('reports every problem at once', () => {
  assert.throws(() => readConfig({ MARP_FILES_PORT: 'x' }), (e) => /MARP_URL/.test(e.message) && /MARP_FILES_KEY/.test(e.message) && /MARP_FILES_PORT/.test(e.message));
});
