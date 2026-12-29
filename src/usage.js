/**
 * What each kind of file uses, and removing the oldest files of a kind that is over its limit.
 *
 * Files are remembered in the order they were stored, so the oldest is always the first.
 *
 * @module usage
 */

/** A full kind is brought down to this much of its limit, so it is not removing one file for every new one. */
export const REDUCE_TO = 0.9;
const AT_ONCE = 16;

export class Usage {
  constructor({ store, kinds, say = console.error }) {
    Object.assign(this, { store, kinds, say });
    this.all = new Map();
  }

  /** Counts what is already stored. Needed once, before anything is served. */
  async load() {
    for (const { name } of this.kinds.list()) {
      const found = [];
      for (let after = ''; after !== null;) {
        const page = await this.store.list(name, { after });
        found.push(...page.files);
        after = page.next;
      }
      found.sort((a, b) => (a.modified < b.modified ? -1 : a.modified > b.modified ? 1 : 0));
      const kind = this.#kind(name);
      for (const { path, size } of found) { kind.files.set(path, size); kind.bytes += size; }
      this.#rotateSoon(name);
    }
  }

  #kind(name) {
    if (!this.all.has(name)) this.all.set(name, { files: new Map(), bytes: 0, storing: new Map(), removing: new Map(), rotating: null, lastRotation: null });
    return this.all.get(name);
  }

  of(name) {
    const { files, bytes, lastRotation } = this.#kind(name);
    return { files: files.size, bytes, lastRotation };
  }

  /** Runs `work`, which stores a file, keeping it apart from a removal of the same path. */
  async whileStoring(name, path, work) {
    const kind = this.#kind(name);
    kind.storing.set(path, (kind.storing.get(path) || 0) + 1);
    try {
      await kind.removing.get(path);
      const stored = await work();
      kind.bytes += stored.size - (kind.files.get(path) || 0);
      kind.files.delete(path); // so that it goes back in as the newest
      kind.files.set(path, stored.size);
      return stored;
    } finally {
      const left = kind.storing.get(path) - 1;
      if (left) kind.storing.set(path, left); else kind.storing.delete(path);
      this.#rotateSoon(name);
    }
  }

  forget(name, path) {
    const kind = this.#kind(name);
    kind.bytes -= kind.files.get(path) || 0;
    kind.files.delete(path);
  }

  #rotateSoon(name) {
    this.rotate(name).catch((error) => this.say(`Could not remove old ${name}: ${error.message}`)); // tried again at the next file
  }

  /** Removes the oldest files of a kind that is over its limit. One run at a time for each kind. */
  rotate(name) {
    const kind = this.#kind(name);
    kind.rotating ??= this.#rotate(name, kind).finally(() => { kind.rotating = null; });
    return kind.rotating;
  }

  async #rotate(name, kind) {
    const removed = { files: 0, bytes: 0 };
    const limit = this.kinds.get(name)?.maxBytes ?? null;
    if (limit === null || kind.bytes <= limit) return removed;
    while (kind.bytes > limit * REDUCE_TO) {
      const batch = [];
      let expected = kind.bytes;
      for (const [path, size] of kind.files) {
        if (batch.length === AT_ONCE || expected <= limit * REDUCE_TO) break;
        if (kind.storing.has(path)) continue;
        batch.push([path, size]);
        expected -= size;
      }
      if (!batch.length) break;
      await Promise.all(batch.map(async ([path, size]) => {
        const work = this.store.remove(name, path);
        kind.removing.set(path, work.catch(() => {}));
        try { await work; } finally { kind.removing.delete(path); }
        this.forget(name, path);
        removed.files += 1; removed.bytes += size;
      }));
    }
    kind.lastRotation = { at: new Date().toISOString(), ...removed };
    return removed;
  }
}
