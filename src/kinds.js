/**
 * The kinds of file MARP keeps here, such as `map-tiles`: whether GPU workers may store and
 * delete each one, whether it is kept for good, and how much space it may use.
 *
 * Only files that can be made again may have a limit, because the oldest go when it is reached.
 * A kind is kept for good unless MARP gives it a limit, or says otherwise, when it adds it.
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
    // Written before a kind could be kept for good: one with no limit was.
    for (const about of this.all.values()) about.keep ??= (about.maxBytes ?? null) === null;
  }

  get(name) { return this.all.get(name) || null; }

  list() { return [...this.all].map(([name, about]) => ({ name, ...about })); }

  /**
   * What a kind would become, or why it may not.
   *
   * @param {string} name
   * @param {{workersMayWrite: boolean, keep?: boolean, maxBytes: number|null}} wanted
   * @param {number} files - How many it holds now.
   * @returns {{workersMayWrite: boolean, keep: boolean, maxBytes: number|null}|{refused: string}}
   */
  settle(name, { workersMayWrite, keep, maxBytes }, files) {
    const now = this.get(name);
    if (now?.keep && files && keep === false) return { refused: `${name} holds files that are kept for good, so it stays that way.` };
    const kept = keep ?? now?.keep ?? maxBytes === null;
    if (kept && maxBytes !== null) return { refused: `${name} is kept for good, so it cannot have a size limit.` };
    return { workersMayWrite, keep: kept, maxBytes };
  }

  set(name, { workersMayWrite, keep, maxBytes }) {
    this.all.set(name, { workersMayWrite, keep, maxBytes });
    // Written beside and swapped in, so a crash cannot leave half a file.
    writeFileSync(`${this.path}.new`, JSON.stringify(Object.fromEntries(this.all), null, 2));
    renameSync(`${this.path}.new`, this.path);
  }
}
