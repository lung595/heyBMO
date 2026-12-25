// BMO's processes under his own names: the hidden desktop entries and icons the daemon installs (written only when
// they change), the links the native programs run through, and the names processes take.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { mkdtemp, readlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { desktopEntry, NAMES, named, onPath, type ProcessName, showNames } from '../src/names.ts';
import { startDaemon } from './fakes.ts';

const ICONS = join(import.meta.dirname, '../../assets/icons');
const names = Object.keys(NAMES) as ProcessName[];
const comm = (pid: number) => readFileSync(`/proc/${pid}/comm`, 'utf8').trim();

test('every name fits the kernel and has its icon, an SVG of plain shapes', () => {
  assert.deepEqual(readdirSync(ICONS).sort(), names.map((n) => `hey${n}.svg`).sort());
  for (const name of names) {
    assert.ok(name.length <= 15, name);
    const svg = readFileSync(join(ICONS, `hey${name}.svg`), 'utf8');
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 48 48">/);
    // what Qt's SVG renderer (DMS's) draws the same everywhere: no mask, filter, CSS, text or picture
    assert.doesNotMatch(svg, /<(mask|filter|style|text|image|use)\b|\b(class|style)=/);
  }
});

test('the entries and the icons are written once, and again when changed', async () => {
  const data = await mkdtemp(join(tmpdir(), 'bmo-names-'));
  const entry = (n: string) => join(data, 'applications', `${n}.desktop`);
  const icon = (n: string) => join(data, 'icons/hicolor/scalable/apps', `hey${n}.svg`);
  showNames(data);
  for (const n of names) {
    assert.equal(readFileSync(entry(n), 'utf8'), desktopEntry(n));
    assert.equal(readFileSync(icon(n), 'utf8'), readFileSync(join(ICONS, `hey${n}.svg`), 'utf8'));
  }
  assert.equal(
    desktopEntry('bmo-voice-lite'),
    '[Desktop Entry]\nType=Application\nName=BMO Voice Lite\nIcon=heybmo-voice-lite\nExec=true\nNoDisplay=true\n',
  );
  // unchanged files are left alone (DMS reloads its entries on every write)
  utimesSync(entry('bmo'), 1000, 1000);
  utimesSync(icon('bmo'), 1000, 1000);
  writeFileSync(entry('bmo-ears'), '[Desktop Entry]\nName=old\n');
  showNames(data);
  assert.equal(statSync(entry('bmo')).mtimeMs, 1000_000);
  assert.equal(statSync(icon('bmo')).mtimeMs, 1000_000);
  assert.equal(readFileSync(entry('bmo-ears'), 'utf8'), desktopEntry('bmo-ears'));
});

test('a native program runs through a link named after its role, to what was found', async () => {
  const bin = join(await mkdtemp(join(tmpdir(), 'bmo-bin-')), 'bin');
  const sh = onPath('sh', '/nonexistent::/usr/bin:/bin');
  assert.ok(sh?.endsWith('/sh'));
  assert.equal(onPath('no-such-bmo-program', '/usr/bin:/bin'), null);
  assert.equal(named('bmo-ears', sh as string, bin), join(bin, 'bmo-ears'));
  assert.equal(await readlink(join(bin, 'bmo-ears')), sh);
  // a target that moved (BMO_WHISPER, another claude on PATH) moves the link
  named('bmo-ears', process.execPath, bin);
  assert.equal(await readlink(join(bin, 'bmo-ears')), process.execPath);
  // a missing program is spawned as it is, so its error names it
  assert.equal(named('bmo-local-ai', '/nonexistent/llama-server', bin), '/nonexistent/llama-server');
  assert.ok(!existsSync(join(bin, 'bmo-local-ai')));
});

test('the daemon is called bmo and installs its entries; the MCP server is bmo-pc', async () => {
  const d = await startDaemon();
  try {
    assert.equal(comm(d.pid), 'bmo');
    assert.equal(readFileSync(`/proc/${d.pid}/cmdline`, 'utf8').replace(/\0+$/, ''), 'bmo');
    // the title leaves the environment whole: what stops the user's daemon (and never a test's) reads HOME there
    assert.ok(readFileSync(`/proc/${d.pid}/environ`, 'utf8').split('\0').includes(`HOME=${d.dir}`));
    // the entries are written once the socket listens: give a loaded machine a moment
    const entry = join(d.dir, 'data/applications/bmo-brain.desktop');
    for (let i = 0; i < 100 && !existsSync(entry); i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(readFileSync(entry, 'utf8'), desktopEntry('bmo-brain'));
  } finally {
    await d.stop();
  }
  const mcp = spawn(process.execPath, [join(import.meta.dirname, '../../mcp/src/main.ts')], { stdio: 'pipe' });
  try {
    let name = '';
    for (let i = 0; i < 100 && name !== 'bmo-pc'; i++) {
      await new Promise((r) => setTimeout(r, 50));
      name = comm(mcp.pid as number);
    }
    assert.equal(name, 'bmo-pc');
  } finally {
    mcp.kill();
  }
});

test('the voice workers name themselves before their heavy imports', () => {
  for (const [file, name] of [
    ['speech-worker.py', 'bmo-voice-lite'],
    ['speech-expressive.py', 'bmo-voice'],
    ['speech-voxcpm2.py', 'bmo-voice'],
    ['speech-fish.py', 'bmo-voice'],
    ['speech-rvc.py', 'bmo-voice'],
  ]) {
    const src = readFileSync(join(import.meta.dirname, '../src', file), 'utf8');
    const at = src.indexOf(`ctypes.CDLL(None).prctl(15, b"${name}", 0, 0, 0)`);
    assert.ok(at > 0, file);
    assert.ok(at < src.indexOf('# noqa: E402'), file);
  }
});
