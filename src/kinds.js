/**
 * The kinds of file MARP keeps here, such as `map-tiles`: whether GPU workers may store and
 * delete each one, and how much space it may use. Null is no limit, and nothing removed.
 *
 * @module kinds
 */

import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const NAME = /^[a-z][a-z0-9-]{1,39}$/;

/** `system` is this server's own. */
export const isKindName = (name) => NAME.test(name) && !name.endsWith('-') && name !== 'system';

export class Kinds {
  constructor(configDir) {
    this.path = join(configDir, 'kinds.json');
    this.all = new Map(existsSync(this.path) ? Object.entries(JSON.parse(readFileSync(this.path, 'utf8'))) : []);
  }

  get(name) { return this.all.get(name) || null; }

  list() { return [...this.all].map(([name, about]) => ({ name, ...about })); }

  set(name, { workersMayWrite, maxBytes }) {
    this.all.set(name, { workersMayWrite, maxBytes });
    // Written beside and swapped in, so a crash cannot leave half a file.
    writeFileSync(`${this.path}.new`, JSON.stringify(Object.fromEntries(this.all), null, 2));
    renameSync(`${this.path}.new`, this.path);
  }
}
