/**
 * Which storage engine this server runs, and how it is fetched.
 *
 * The version and its fingerprints are pinned together. To update the engine, change both
 * and run the engine tests.
 *
 * @module engine/release
 */

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chmodSync, createReadStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';

export const VERSION = '4.59';

const BUILDS = {
  'win32-x64': {
    file: 'windows_amd64.zip',
    program: 'weed.exe',
    sha256: '319d9bcf31f5b3bf011519c141a7670cb03db219240353c5a5703f72f8a94481',
  },
  'linux-x64': {
    file: 'linux_amd64.tar.gz',
    program: 'weed',
    sha256: '6d4d63ecde9772b34aea4a23d159179dab050ad5d0163d2718d619c88728d8ab',
  },
};

/** The build for a machine, or a plain error naming what is supported. */
export function buildFor(platform = process.platform, arch = process.arch) {
  const build = BUILDS[`${platform}-${arch}`];
  if (!build) throw new Error(`No storage engine for ${platform}-${arch}. Supported: ${Object.keys(BUILDS).join(', ')}.`);
  return build;
}

/** Where the engine program is, or null when it has not been installed at this version. */
export function installedProgram(dir) {
  const { program } = buildFor();
  const path = join(dir, program);
  const marker = join(dir, 'VERSION');
  if (!existsSync(path) || !existsSync(marker)) return null;
  return readFileSync(marker, 'utf8').trim() === VERSION ? path : null;
}

/** The sha256 of a file on disk. */
export async function sha256File(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

/** Refuses a download that is not exactly the release that was tested. */
export async function verifyDownload(path, expected) {
  const actual = await sha256File(path);
  if (actual !== expected) throw new Error(`The storage engine download is not the expected file (sha256 ${actual}). Nothing was installed.`);
}

/**
 * Downloads in pieces side by side, each retried on its own.
 *
 * One plain request for this file has been seen to run too slowly to finish.
 */
async function download(url, path, say, pieces = 8, attempts = 4) {
  const head = await fetch(url, { method: 'HEAD' });
  const size = Number(head.headers.get('content-length'));
  if (!head.ok || !size) throw new Error(`Could not reach ${url} (${head.status}).`);

  const out = await open(path, 'w');
  try {
    const step = Math.ceil(size / pieces);
    let done = 0;
    await Promise.all(Array.from({ length: pieces }, async (_, i) => {
      const from = i * step;
      const to = Math.min(size, from + step) - 1;
      for (let attempt = 1; ; attempt += 1) {
        try {
          const res = await fetch(url, { headers: { range: `bytes=${from}-${to}` }, signal: AbortSignal.timeout(300_000) });
          if (res.status !== 206) throw new Error(`status ${res.status}`);
          const body = Buffer.from(await res.arrayBuffer());
          if (body.length !== to - from + 1) throw new Error('cut short');
          await out.write(body, 0, body.length, from);
          done += body.length;
          say(`  ${Math.round((done / size) * 100)}%`);
          return;
        } catch (error) {
          if (attempt >= attempts) throw new Error(`Download failed: ${error.message}`);
        }
      }
    }));
  } finally {
    await out.close();
  }
}

/** Fetches, checks and unpacks the engine. Safe to run again. */
export async function installEngine(dir, say = console.log) {
  const present = installedProgram(dir);
  if (present) { say(`Storage engine ${VERSION} is already installed.`); return present; }

  const build = buildFor();
  const work = `${dir}.partial`;
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  const archive = join(work, build.file);

  say(`Fetching storage engine ${VERSION}...`);
  await download(`https://github.com/seaweedfs/seaweedfs/releases/download/${VERSION}/${build.file}`, archive, say);
  await verifyDownload(archive, build.sha256);

  // Windows has its own tar, which also reads zip. Named in full because Git for Windows
  // puts a different tar first on the path, and that one does not.
  const tar = process.platform === 'win32' ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  execFileSync(tar, ['-xf', archive, '-C', work], { stdio: 'inherit' });
  rmSync(archive);
  if (!existsSync(join(work, build.program))) throw new Error('The storage engine download did not hold the program.');
  if (process.platform !== 'win32') chmodSync(join(work, build.program), 0o755);
  writeFileSync(join(work, 'VERSION'), `${VERSION}\n`);

  rmSync(dir, { recursive: true, force: true });
  renameSync(work, dir);
  say('Storage engine installed.');
  return join(dir, build.program);
}
