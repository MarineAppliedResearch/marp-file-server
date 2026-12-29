/** `npm run engine:install`: fetches the storage engine into ./engine. */
import { fileURLToPath } from 'node:url';
import { installEngine } from '../src/engine/release.js';

await installEngine(fileURLToPath(new URL('../engine', import.meta.url)));
