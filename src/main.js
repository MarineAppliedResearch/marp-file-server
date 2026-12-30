/** `npm start`: starts the storage engine, then the file server in front of it. */

import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { askMarp, createAuth } from './auth.js';
import { readConfig } from './config.js';
import { Copies } from './copies.js';
import { Engine } from './engine/process.js';
import { installedProgram } from './engine/release.js';
import { Store } from './engine/store.js';
import { Files } from './files.js';
import { Kinds, writeWhole } from './kinds.js';
import { Log } from './log.js';
import { Removals } from './removals.js';
import { createFileServer } from './server.js';
import { Uploads } from './uploads.js';
import { Usage } from './usage.js';

const here = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));

/** This server's own name, made once and kept with its files. */
function serverId(configDir) {
  const path = join(configDir, 'server.json');
  if (!existsSync(path)) writeWhole(path, { id: randomUUID() });
  return JSON.parse(readFileSync(path, 'utf8')).id;
}

export async function start(config, { say = console.log } = {}) {
  const program = installedProgram(here('engine'));
  if (!program) throw new Error('The storage engine is not installed. Run: npm run engine:install');

  let store;
  const engine = new Engine({
    program, say, dataDir: config.dataDir, firstPort: config.enginePort, minFreeBytes: config.minFreeBytes, tuning: config.engineTuning,
    ready: (signal) => store.waitUntilReady({ signal }),
  });
  store = new Store({ port: engine.ports.s3, ...engine.secrets });

  const kinds = new Kinds(engine.configDir);
  const { configDir } = engine;
  const id = serverId(configDir);
  const removals = new Removals(join(configDir, 'removals.jsonl'));
  const usage = new Usage({ store, kinds, removals, viewsFile: join(configDir, 'views.jsonl'), viewGapMs: config.viewGapMs, say });
  const copies = new Copies({ dir: config.copyDir ?? null, dataDir: config.dataDir, configDir, serverId: id, store, kinds, retryMs: config.copyRetryMs, say });
  const files = new Files({ store, usage, copies });
  const uploads = new Uploads({
    dir: join(config.dataDir, 'uploads'), files, minFreeBytes: config.minFreeBytes, say,
    freeBytes: async () => { const s = await statfs(config.dataDir); return s.bavail * s.bsize; },
  });
  const server = createFileServer({
    store, engine, kinds, usage, files, uploads, removals, copies, id, say,
    whoIs: createAuth({ key: config.key, ask: askMarp(config) }),
    dataDir: config.dataDir, minFreeBytes: config.minFreeBytes, tls: config.tls,
    version: JSON.parse(readFileSync(here('package.json'), 'utf8')).version,
  });

  let saving;
  const stop = async () => {
    clearInterval(saving);
    server.closeAllConnections();
    if (server.listening) await new Promise((done) => server.close(done));
    await uploads.close();
    await usage.close();
    await copies.stop();
    await usage.saveViews();
    store.close();
    await engine.stop();
    await uploads.settled();
  };
  try {
    await engine.start();
    await usage.load();
    uploads.load();
    copies.start();
    saving = setInterval(() => usage.saveViews().catch((error) => say(`Could not save what was viewed: ${error.message}`)), 60_000);
    await new Promise((done, failed) => { server.once('error', failed); server.listen(config.port, config.host, done); });
  } catch (error) {
    await stop();
    throw error;
  }
  const { address, port } = server.address();
  say(`MARP File Server is ready at ${config.tls ? 'https' : 'http'}://${address}:${port}`);
  return { server, engine, store, usage, uploads, copies, stop, port };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    if (existsSync(here('.env'))) process.loadEnvFile(here('.env'));
    // As a service there is no window to print in.
    const config = readConfig();
    if (process.argv.includes('--log')) {
      mkdirSync(config.dataDir, { recursive: true });
      const log = new Log(join(config.dataDir, 'server.log'));
      for (const name of ['log', 'error']) console[name] = (...text) => log.say(text.map((t) => (t instanceof Error ? t.stack : String(t))).join(' '));
    }
    const running = await start(config);
    let ending = false;
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK']) {
      process.on(signal, async () => { if (ending) return; ending = true; console.log('Stopping.'); await running.stop(); process.exit(0); });
    }
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
