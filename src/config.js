/**
 * Reads and checks the settings. Everything wrong is reported at once, before anything starts.
 *
 * @module config
 */

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

export function readConfig(env = process.env) {
  const problems = [];
  const number = (name, fallback, min, max) => {
    const value = env[name] ? Number(env[name]) : fallback;
    if (!Number.isInteger(value) || value < min || value > max) problems.push(`${name} must be a whole number from ${min} to ${max}.`);
    return value;
  };

  let marpUrl = null;
  try { marpUrl = new URL(env.MARP_URL); } catch { problems.push('MARP_URL must be the address of MARP, such as https://marp.example.org.'); }
  if (marpUrl && !['http:', 'https:'].includes(marpUrl.protocol)) problems.push('MARP_URL must start with http:// or https://.');

  const key = env.MARP_FILES_KEY || '';
  if (key.length < 32) problems.push('MARP_FILES_KEY must be at least 32 characters.');

  const host = env.MARP_FILES_HOST || '127.0.0.1';
  const cert = env.MARP_FILES_TLS_CERT || null;
  const certKey = env.MARP_FILES_TLS_KEY || null;
  if (Boolean(cert) !== Boolean(certKey)) problems.push('Set both MARP_FILES_TLS_CERT and MARP_FILES_TLS_KEY, or neither.');
  for (const file of [cert, certKey]) if (file && !existsSync(file)) problems.push(`There is no file at ${file}.`);
  // The key and everybody's sign-in would cross the network in the open.
  if (!LOOPBACK.has(host) && !cert) problems.push('Listening beyond this computer needs a certificate: set MARP_FILES_TLS_CERT and MARP_FILES_TLS_KEY.');

  const config = {
    host,
    port: number('MARP_FILES_PORT', 3100, 1, 65535),
    tls: cert ? { cert, key: certKey } : null,
    dataDir: resolve(env.MARP_FILES_DATA || './data'),
    key,
    marpUrl,
    allowUntrustedCert: env.MARP_ALLOW_UNTRUSTED_CERT === 'yes',
    minFreeBytes: number('MARP_FILES_MIN_FREE_GB', 20, 0, 1_000_000) * 1024 ** 3,
    enginePort: number('MARP_FILES_ENGINE_PORT', 21330, 1024, 65527),
  };
  if (problems.length) throw new Error(`The settings need fixing:\n  - ${problems.join('\n  - ')}`);
  return config;
}
