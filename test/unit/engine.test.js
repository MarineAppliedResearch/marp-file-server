import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { engineArgs, enginePorts } from '../../src/engine/process.js';
import { brotliCompressSync } from 'node:zlib';
import { buildFor, engineProgram, PACKED, unpack } from '../../src/engine/release.js';

const args = engineArgs({ ports: enginePorts(21330), filesDir: '/f', s3Config: '/c', minFreeBytes: 0 });

test('R3: the engine is bound to this computer and reports nothing', () => {
  assert.ok(args.includes('-ip.bind=127.0.0.1'));
  assert.ok(args.includes('-ip=127.0.0.1'));
  assert.ok(args.includes('-master.telemetry=false'));
  assert.ok(!args.some((a) => /\.ip\.bind=/.test(a)), 'no part of it is bound separately');
});

test('R3: the parts of the engine that are not used are off', () => {
  assert.ok(args.includes('-s3.port.iceberg=0'));
  assert.ok(args.includes('-s3.port.lance=0'));
});

const folder = async (use) => {
  const dir = mkdtempSync(join(tmpdir(), 'marp-files-'));
  try { await use(dir); } finally { rmSync(dir, { recursive: true }); }
};

test('there is a program for Windows and for Linux, and a plain error otherwise', () => {
  assert.match(buildFor('win32', 'x64').program, /^weed-[\d.]+\.exe$/);
  assert.match(buildFor('linux', 'x64').program, /^weed-[\d.]+\d$/);
  assert.throws(() => buildFor('sunos', 'x64'), /Supported/);
});

test('both come with this server, and are exactly what was tested', async () => {
  await folder((dir) => Promise.all([['win32', 'x64'], ['linux', 'x64']].map(async ([platform, arch]) => {
    const build = buildFor(platform, arch);
    await unpack(join(PACKED, build.packed), join(dir, build.program), build);
    assert.equal(statSync(join(dir, build.program)).size, build.size);
  })));
});

test('one that is not what was tested, or is cut short, is refused and not kept', async () => {
  await folder(async (dir) => {
    const good = brotliCompressSync(Buffer.from('something else'));
    for (const [name, bytes] of [['other', good], ['short', good.subarray(0, -4)]]) {
      writeFileSync(join(dir, name), bytes);
      await assert.rejects(unpack(join(dir, name), join(dir, 'weed'), buildFor('linux', 'x64')), /could not be unpacked/);
      assert.equal(existsSync(join(dir, 'weed')), false);
    }
  });
});

test('it is unpacked once, by servers starting together too, and older ones go', async () => {
  await folder(async (dir) => {
    writeFileSync(join(dir, 'weed-1.0.exe'), 'older');
    writeFileSync(join(dir, 'weed.exe'), 'older still');
    const said = [];
    const [one, two] = await Promise.all([engineProgram(dir, (t) => said.push(t)), unpackedBesides(dir)]);
    assert.equal(one, two);
    assert.deepEqual(readdirSync(dir), [buildFor().program]);
    const { mtimeMs } = statSync(one);
    await engineProgram(dir, (t) => said.push(t));
    assert.equal(statSync(one).mtimeMs, mtimeMs);
    assert.equal(said.length, 1);
  });
});

test('one that another server is still unpacking is left alone, and one abandoned long ago goes', async () => {
  await folder(async (dir) => {
    const { program } = buildFor();
    writeFileSync(join(dir, `${program}.1.new`), 'being written');
    writeFileSync(join(dir, `${program}.2.new`), 'abandoned');
    const yesterday = Date.now() / 1000 - 86400;
    utimesSync(join(dir, `${program}.2.new`), yesterday, yesterday);
    await engineProgram(dir);
    assert.deepEqual(readdirSync(dir).sort(), [program, `${program}.1.new`]);
  });
});

/** Another program doing the same at the same moment. */
const unpackedBesides = (dir) => new Promise((done, failed) => {
  const at = new URL('../../src/engine/release.js', import.meta.url).href;
  execFile(process.execPath, ['--input-type=module', '-e', `import { engineProgram } from ${JSON.stringify(at)}; process.stdout.write(await engineProgram(process.argv[1]));`, dir], (error, out) => (error ? failed(error) : done(out)));
});

test('nothing in this server fetches a program', () => {
  const src = new URL('../../src/', import.meta.url);
  for (const file of readdirSync(src, { recursive: true })) {
    if (file.endsWith('.js')) assert.doesNotMatch(readFileSync(new URL(file.replaceAll('\\', '/'), src), 'utf8'), /releases\/download/, file);
  }
});
