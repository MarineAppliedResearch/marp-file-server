/** `npm start`: starts the storage engine, then the file server in front of it. */

import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { askMarp, createAuth } from './auth.js';
import { readConfig } from './config.js';
import { Engine } from './engine/process.js';
import { installedProgram } from './engine/release.js';
import { Store } from './engine/store.js';
import { Kinds } from './kinds.js';
import { createFileServer } from './server.js';
import { Usage } from './usage.js';

const here = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));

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
  const usage = new Usage({ store, kinds });
  const server = createFileServer({
    store, engine, kinds, usage,
    whoIs: createAuth({ key: config.key, ask: askMarp(config) }),
    dataDir: config.dataDir, minFreeBytes: config.minFreeBytes, tls: config.tls,
    version: JSON.parse(readFileSync(here('package.json'), 'utf8')).version,
  });

  const stop = async () => {
    server.closeAllConnections();
    if (server.listening) await new Promise((done) => server.close(done));
    store.close();
    await engine.stop();
  };
  try {
    await engine.start();
    await usage.load();
    await new Promise((done, failed) => { server.once('error', failed); server.listen(config.port, config.host, done); });
  } catch (error) {
    await stop();
    throw error;
  }
  const { address, port } = server.address();
  say(`MARP File Server is ready at ${config.tls ? 'https' : 'http'}://${address}:${port}`);
  return { server, engine, store, stop, port };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    if (existsSync(here('.env'))) process.loadEnvFile(here('.env'));
    const running = await start(readConfig());
    let ending = false;
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK']) {
      process.on(signal, async () => { if (ending) return; ending = true; console.log('Stopping.'); await running.stop(); process.exit(0); });
    }
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
