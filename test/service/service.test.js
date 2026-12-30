/**
 * Really installs the file server as a service, kills it, and waits for it to come back. Only
 * for a machine that is thrown away afterwards, which is why it will not run outside CI.
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

const service = (command) => {
  const args = ['scripts/service.js', command];
  return process.platform === 'win32' ? execFileSync(process.execPath, args, { stdio: 'inherit' }) : execFileSync('sudo', [process.execPath, ...args], { stdio: 'inherit' });
};
const up = () => fetch('http://127.0.0.1:3100/healthz').then((r) => r.ok, () => false);
const until = async (what, wanted, seconds = 200) => {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(1000)) if (await up() === wanted) return;
  assert.fail(`waited too long: ${what}${existsSync('data/server.log') ? `\n${readFileSync('data/server.log', 'utf8')}` : ''}`);
};

test('it starts as a service, comes back after being killed, and can be removed', { skip: !process.env.CI && 'only for a throwaway machine' }, async () => {
  assert.equal(existsSync('.env'), false);
  writeFileSync('.env', `MARP_URL=http://127.0.0.1:9\nMARP_FILES_KEY=${'k'.repeat(40)}\nMARP_FILES_MIN_FREE_GB=1\n`);
  service('install');
  await until('it to start', true);
  // The file server itself, and then what looks after it.
  const running = () => { try { return JSON.parse(readFileSync('data/running.json', 'utf8')).server; } catch { return null; } };
  const { pid } = JSON.parse(readFileSync('data/keeper.json', 'utf8'));
  for (const kill of [running(), pid]) {
    const before = running();
    process.kill(kill, 'SIGKILL');
    for (const end = Date.now() + 200_000; !running() || running() === before; await sleep(500)) assert.ok(Date.now() < end, 'a new one never started');
    await until('it to come back', true);
  }
  service('status');
  service('remove');
  await until('it to stop', false, 60);
  assert.match(readFileSync('data/server.log', 'utf8').trim().split('\n').at(-1), /Stopping/, 'it was cut off');
  await sleep(70_000);
  assert.equal(await up(), false); // and it stays stopped
});
