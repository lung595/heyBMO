// Any MPRIS player, never the desktop's: media_control and play_music over stdio against a private session bus
// (dbus-daemon) where fake-mpris.py plays a player, a fake xdg-mime naming the default player, a fake gtk-launch that
// starts the fake player, and a fake dmusic (Dux Music's command) answering from a small library.
import assert from 'node:assert/strict';
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { sameApp } from '../src/music/mpris.ts';

const here = import.meta.dirname;
const textOf = (r: any) => r.content.map((c: any) => c.text).join('');
// python3 with GObject and a dbus-daemon: the fake player needs both
const can = (() => {
  try {
    execFileSync('python3', ['-c', 'import gi; gi.require_version("Gio", "2.0")']);
    execFileSync('dbus-daemon', ['--version']);
    return true;
  } catch {
    return false;
  }
})();

const LIBRARY = {
  'libraries.list': [
    { id: 'lib1', enabled: true, available: true, capabilities: ['browse'] },
    { id: 'yt', enabled: true, available: true, capabilities: ['onlineCatalog'] },
  ],
  'browse.search': {
    albums: [
      { id: 'al1', name: 'QALF infinity', artist: 'Damso' },
      { id: 'al2', name: 'Ipséité', artist: 'Damso' },
    ],
    artists: [{ id: 'ar1', name: 'Damso' }],
    tracks: [{ id: 't1', title: '911', artist: 'Damso' }],
  },
  'browse.albums': [{ id: 'al1', name: 'QALF infinity', artist: 'Damso' }],
  'player.play': {},
};

let bus: ChildProcess;
let address = '';
let dir = '';
before(async () => {
  if (!can) return;
  dir = await mkdtemp(join(tmpdir(), 'bmo-mpris-'));
  bus = spawn('dbus-daemon', ['--session', '--nofork', '--print-address=1'], { stdio: ['ignore', 'pipe', 'ignore'] });
  address = await new Promise((ok) => createInterface({ input: bus.stdout! }).once('line', ok));
  const bin = join(dir, 'bin');
  await mkdir(bin);
  for (const [name, body] of Object.entries({
    'xdg-mime': 'echo "$FAKE_DEFAULT"',
    // the default player's app: the fake player comes on the bus
    'gtk-launch': `[ "$1" = org.example.Fake ] && python3 ${join(here, 'fake-mpris.py')} fake "$(dirname "$0")/player" >/dev/null 2>&1 &`,
    dmusic: `node -e 'const l = ${JSON.stringify(JSON.stringify(LIBRARY))}; console.log(JSON.stringify(JSON.parse(l)[process.argv[1]] ?? null))' "$2"`,
  })) {
    await writeFile(join(bin, name), `#!/bin/sh\necho "${name} $*" >> "$(dirname "$0")/log"\n${body}\n`);
    await chmod(join(bin, name), 0o755);
  }
});
after(() => bus?.kill());

async function desk(def: string) {
  const cfg = await mkdtemp(join(dir, 'cfg-'));
  await mkdir(join(cfg, 'heybmo'));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [join(here, '../src/main.ts')],
      env: {
        ...process.env,
        BMO_CONFIRM: 'yes',
        DBUS_SESSION_BUS_ADDRESS: address,
        FAKE_DEFAULT: def,
        XDG_CONFIG_HOME: cfg,
        XDG_RUNTIME_DIR: cfg,
        XDG_CACHE_HOME: cfg,
        XDG_DATA_HOME: cfg,
        CLAUDE_CONFIG_DIR: cfg,
        // the PC's own Feishin (its Flatpak config is under HOME) stays out
        HOME: cfg,
        PATH: `${join(dir, 'bin')}:${process.env.PATH}`,
      } as any,
    }),
  );
  return c;
}
const media = (c: Client, args: Record<string, unknown>) => c.callTool({ name: 'media_control', arguments: args });
const lines = async (f: string) => (await readFile(join(dir, 'bin', f), 'utf8').catch(() => '')).trim().split('\n');

test('media_control: no player, then the default one opened by play; what plays, a skip, its volume, plain refusals', {
  skip: !can,
}, async () => {
  const c = await desk('org.example.Fake.desktop');
  try {
    assert.equal(
      textOf(await media(c, { action: 'list' })),
      'No player is running (the default one is org.example.Fake).',
    );
    const status = await media(c, { action: 'status' });
    assert.equal(status.isError, false);
    assert.match(textOf(status), /^Nothing plays: no player is running/);
    assert.equal((await media(c, { action: 'next' })).isError, true);
    // play with none running: the default player's app opens, and plays
    const play = await media(c, { action: 'play' });
    assert.equal(textOf(play), 'Fake Player: play done.');
    assert.ok((await lines('log')).includes('gtk-launch org.example.Fake'));
    assert.equal(
      textOf(await media(c, { action: 'status' })),
      'Fake Player: playing · "One More Time" by Daft Punk (Discovery) · volume 50%',
    );
    assert.equal(textOf(await media(c, { action: 'next', player: 'fake' })), 'Fake Player: next done.');
    const back = await media(c, { action: 'previous' });
    assert.equal(back.isError, true);
    assert.equal(textOf(back), 'Fake Player cannot go back a track right now.');
    assert.equal(textOf(await media(c, { action: 'volume', value: 30 })), 'Fake Player: volume 30% done.');
    assert.match(textOf(await media(c, { action: 'list' })), /^\* Fake Player: playing/);
    assert.equal((await media(c, { action: 'pause', player: 'vlc' })).isError, true);
    assert.deepEqual(await lines('player'), ['Play', 'Next', 'Volume 0.3']);
  } finally {
    await c.close();
  }
});

test("play_music: the default player's own search (Dux Music) finds and plays by name, an artist, a random album", {
  skip: !can,
}, async () => {
  const c = await desk('io.github.conava.DuxMusic.desktop');
  const play = (args: Record<string, unknown>) => c.callTool({ name: 'play_music', arguments: args });
  try {
    const r = await play({ kind: 'album', name: 'qalf' });
    assert.equal(r.isError, false, textOf(r));
    assert.match(textOf(r), /^Playing album "QALF infinity" by Damso on Dux Music\./);
    assert.match(textOf(await play({ kind: 'artist', name: 'damso' })), /^Playing artist "Damso" on Dux Music/);
    assert.match(textOf(await play({ action: 'random' })), /^Playing album "QALF infinity" by Damso on Dux Music/);
    const calls = (await lines('log')).filter((l) => l.startsWith('dmusic ipc player.play'));
    assert.deepEqual(calls, [
      'dmusic ipc player.play album=lib1:al1 --json',
      'dmusic ipc player.play library=lib1 artist=ar1 --json',
      'dmusic ipc player.play album=lib1:al1 --json',
    ]);
    // only the library it can browse was searched
    assert.ok(!(await lines('log')).some((l) => /browse\.search library=yt/.test(l)));
    const none = await play({ kind: 'album', name: 'Thriller' });
    assert.equal(none.isError, true);
    assert.match(textOf(none), /^Dux Music found nothing for "Thriller"\./);
    assert.doesNotMatch(textOf(none), /Feishin/);
  } finally {
    await c.close();
  }
});

test('play_music: a default player with no search says so plainly, never that Feishin is missing', {
  skip: !can,
}, async () => {
  const c = await desk('org.example.Fake.desktop');
  try {
    const r = await c.callTool({ name: 'play_music', arguments: { kind: 'album', name: 'Discovery' } });
    assert.equal(r.isError, true);
    assert.match(textOf(r), /^Fake Player, the default player, has no search by name BMO can use/);
    assert.doesNotMatch(textOf(r), /Feishin/);
  } finally {
    await c.close();
  }
});

test("a player's DesktopEntry and the default app's id: the same app whatever the case or the Flatpak prefix", () => {
  assert.ok(sameApp('io.github.conava.DuxMusic', 'io.github.conava.DuxMusic'));
  assert.ok(sameApp('spotify', 'com.spotify.Client'));
  assert.ok(sameApp('VLC', 'vlc'));
  assert.ok(sameApp('org.gnome.Rhythmbox3', 'org.gnome.rhythmbox3'));
  assert.ok(!sameApp('', 'vlc'));
  assert.ok(!sameApp('mpv', 'vlc'));
});

test('play_music source player: no default player set is said, never an empty error', { skip: !can }, async () => {
  const c = await desk('');
  try {
    const r = await c.callTool({ name: 'play_music', arguments: { kind: 'album', name: 'x', source: 'player' } });
    assert.equal(r.isError, true);
    assert.equal(textOf(r), 'No default music player is set (xdg-mime for audio/mpeg).');
  } finally {
    await c.close();
  }
});
