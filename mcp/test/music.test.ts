// play_music: the match, Feishin's stored settings (LevelDB), and the tool over stdio against a fake Feishin remote
// (a WebSocket server answering as Feishin 1.17 does), a fake music folder, and fake mpv, gdbus and yt-dlp that
// only log what they are asked: nothing plays, no real player is touched.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { type Item, localLibrary, rank, score } from '../src/music/find.ts';
import { localStorageItem, unsnappy } from '../src/music/leveldb.ts';
import { pickRandom } from '../src/music/play.ts';

const here = import.meta.dirname;
const textOf = (r: any) => r.content.map((c: any) => c.text).join('');

test('the match forgives accents, case, a typo and a word cut short, and prefers the exact title', () => {
  const items: Item[] = [
    { kind: 'album', name: 'Discovery (Deluxe Edition)', artist: 'Daft Punk', id: '2' },
    { kind: 'album', name: 'Discovery', artist: 'Daft Punk', id: '1' },
    { kind: 'album', name: 'Homework', artist: 'Daft Punk', id: '3' },
    { kind: 'playlist', name: 'Chill du soir', artist: '', id: '4' },
  ];
  assert.deepEqual(
    rank(items, 'discovry', 'daft punk').map((i) => i.id),
    ['1', '2'],
  );
  assert.deepEqual(
    rank(items, 'chill').map((i) => i.id),
    ['4'],
  );
  assert.deepEqual(rank(items, 'Thriller', 'Michael Jackson'), []);
  assert.equal(score('Été indien', 'ete INDIEN'), 1);
});

test('the music folder: albums, artists, songs and playlists', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bmo-music-'));
  await mkdir(join(root, 'Daft Punk', 'Discovery'), { recursive: true });
  await writeFile(join(root, 'Daft Punk', 'Discovery', '01 - One More Time.flac'), '');
  await writeFile(join(root, 'Daft Punk', 'Discovery', 'cover.jpg'), '');
  await writeFile(join(root, 'chill.m3u'), '');
  const lib = localLibrary(root)
    .map((i) => `${i.kind}:${i.name}:${i.artist}`)
    .sort();
  assert.deepEqual(lib, [
    'album:Discovery:Daft Punk',
    'artist:Daft Punk:',
    'playlist:chill:',
    'song:One More Time:Daft Punk',
  ]);
});

test('Snappy: a literal, then a copy of it', () => {
  assert.equal(unsnappy(Buffer.from([12, 0x08, 0x61, 0x62, 0x63, 0x15, 0x03])).toString(), 'abcabcabcabc');
});

// Feishin's localStorage as Chromium writes it: one log record per write batch, the newest wins
const vint = (n: number) => {
  const o: number[] = [];
  for (; n >= 128; n >>= 7) o.push((n & 127) | 128);
  o.push(n);
  return Buffer.from(o);
};
function logRecord(seq: number, key: string, value: string) {
  const k = Buffer.from(`_file://\0\x01${key}`, 'latin1');
  const v = Buffer.concat([Buffer.from([1]), Buffer.from(value, 'latin1')]);
  const head = Buffer.alloc(12);
  head.writeBigUInt64LE(BigInt(seq));
  head.writeUInt32LE(1, 8);
  const batch = Buffer.concat([head, Buffer.from([1]), vint(k.length), k, vint(v.length), v]);
  const rec = Buffer.alloc(7);
  rec.writeUInt16LE(batch.length, 4);
  rec[6] = 1;
  return Buffer.concat([rec, batch]);
}
async function feishinConfig(dir: string, remote: object) {
  const db = join(dir, 'feishin', 'Local Storage', 'leveldb');
  await mkdir(db, { recursive: true });
  const old = JSON.stringify({ state: { remote: { enabled: false, port: 1 } } });
  const now = JSON.stringify({ state: { remote } });
  await writeFile(
    join(db, '000003.log'),
    Buffer.concat([logRecord(5, 'store_settings', old), logRecord(9, 'store_settings', now)]),
  );
  return db;
}

test("Feishin's settings: the newest value of a localStorage key", async () => {
  const db = await feishinConfig(await mkdtemp(join(tmpdir(), 'bmo-fs-')), { enabled: true, port: 4333 });
  assert.deepEqual(JSON.parse(localStorageItem(db, 'store_settings') ?? ''), {
    state: { remote: { enabled: true, port: 4333 } },
  });
  assert.equal(localStorageItem(db, 'store_authentication'), null);
});

test('a torn .log (Feishin still writing it, or a crash) neither hangs nor loses its whole records', async () => {
  const db = await feishinConfig(await mkdtemp(join(tmpdir(), 'bmo-fs-')), { enabled: true, port: 4333 });
  const log = join(db, '000003.log');
  // a batch that ends inside a key's length (its continuation bit set)
  const head = Buffer.alloc(12);
  head.writeUInt32LE(1, 8);
  const cut = Buffer.concat([head, Buffer.from([1, 0x85])]);
  const rec = Buffer.alloc(7);
  rec[6] = 1;
  // the record's header says more than the file has: the whole records before it count
  rec.writeUInt16LE(cut.length + 50, 4);
  await writeFile(log, Buffer.concat([await readFile(log), rec, cut]));
  assert.equal(JSON.parse(localStorageItem(db, 'store_settings') ?? '').state.remote.port, 4333);
  // a whole record whose batch is cut: the file does not parse, so it is skipped
  rec.writeUInt16LE(cut.length, 4);
  await writeFile(log, Buffer.concat([rec, cut]));
  assert.equal(localStorageItem(db, 'store_settings'), null);
});

// A fake Feishin remote: logs in with u:p, answers searches from its library, acks plays
const LIBRARY: Record<string, object[]> = {
  albums: [
    { id: 'al-dlx', name: 'Discovery (Deluxe)', albumArtistName: 'Daft Punk' },
    { id: 'al-1', name: 'Discovery', albumArtistName: 'Daft Punk' },
    { id: 'al-2', name: 'Homework', albumArtistName: 'Daft Punk' },
    // an album whose songs Feishin's fetch drops (Jellyfin songs pointing to another album id)
    { id: 'al-empty', name: 'Ghost Album', albumArtistName: 'Nobody' },
    // the same album twice, the first with no songs on the server
    { id: 'al-twin-empty', name: 'Twin', albumArtistName: 'Someone' },
    { id: 'al-twin', name: 'Twin', albumArtistName: 'Someone' },
  ],
  playlists: [{ id: 'pl-1', name: 'Chill' }],
  tracks: [{ id: 'tr-1', name: 'One More Time', artistName: 'Daft Punk' }],
};
async function fakeFeishin(port = 0) {
  const got: any[] = [];
  const srv = createServer();
  srv.on('upgrade', (req, sock) => {
    const acc = createHash('sha1')
      .update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');
    sock.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${acc}\r\n\r\n`,
    );
    const send = (o: object) => {
      const b = Buffer.from(JSON.stringify(o));
      const h =
        b.length < 126 ? Buffer.from([0x81, b.length]) : Buffer.from([0x81, 126, b.length >> 8, b.length & 255]);
      sock.write(Buffer.concat([h, b]));
    };
    let buf = Buffer.alloc(0);
    sock.on('error', () => {});
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        if (buf.length < 2) return;
        let len = buf[1] & 127,
          p = 2;
        if (len === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          p = 4;
        }
        if (buf.length < p + 4 + len) return;
        const mask = buf.subarray(p, p + 4);
        const data = Buffer.from(buf.subarray(p + 4, p + 4 + len)).map((x, i) => x ^ mask[i % 4]);
        const op = buf[0] & 15;
        buf = buf.subarray(p + 4 + len);
        if (op === 8) return void sock.end();
        if (op !== 1) continue;
        const m = JSON.parse(data.toString());
        got.push(m);
        if (m.event === 'authenticate') {
          if (m.header === `Basic ${Buffer.from('u:p').toString('base64')}`) send({ event: 'state', data: {} });
          else sock.end(Buffer.from([0x88, 2, 0x0f, 0xa4]));
        } else if (m.event.endsWith('-request')) {
          const list = m.event.replace('-request', '');
          const items = (LIBRARY[list] as any[]).filter((x) =>
            // Feishin's search reads titles only, never the artist
            String(x.name).toLowerCase().includes(m.searchTerm.toLowerCase()),
          );
          send({ event: `${list}-response`, data: { requestId: m.requestId, hasMore: false, items } });
        } else if (m.event.startsWith('play-')) {
          // Feishin acks first, then fetches the songs and broadcasts its queue
          send({ event: 'operation-ack', data: { requestId: m.requestId } });
          if (m.playType === 'now')
            send({ event: 'queue-state', data: { items: /empty/.test(m.id) ? [] : [{ name: 'a song' }] } });
        }
      }
    });
  });
  await new Promise<void>((r) => srv.listen(port, '127.0.0.1', r));
  return { got, port: (srv.address() as AddressInfo).port, close: () => srv.close() };
}

// a client over stdio with its own config, music folder and fake programs
async function desk(confirm: string, remote: object, approvals?: object) {
  const dir = await mkdtemp(join(tmpdir(), 'bmo-play-'));
  const bin = join(dir, 'bin');
  await mkdir(bin);
  for (const [name, body] of Object.entries({
    mpv: '',
    gdbus: '',
    'gtk-launch': '',
    'yt-dlp': 'echo \'{"entries": [{"url": "https://music.youtube.com/browse/MPREb_x"}]}\'',
  })) {
    await writeFile(join(bin, name), `#!/bin/sh\necho "${name} $*" >> "$(dirname "$0")/log"\n${body}\n`);
    await chmod(join(bin, name), 0o755);
  }
  // no default player, and not in the log: the user's (Dux Music, say) never answers a test
  await writeFile(join(bin, 'xdg-mime'), '#!/bin/sh\n');
  await chmod(join(bin, 'xdg-mime'), 0o755);
  await feishinConfig(dir, remote);
  const music = join(dir, 'Musique');
  await mkdir(join(music, 'Air', 'Moon Safari'), { recursive: true });
  await writeFile(join(music, 'Air', 'Moon Safari', '01 La femme d’argent.mp3'), '');
  await writeFile(join(dir, 'user-dirs.dirs'), `XDG_MUSIC_DIR="${music}"\n`);
  await mkdir(join(dir, 'heybmo'));
  if (approvals) await writeFile(join(dir, 'heybmo', 'approvals.json'), JSON.stringify(approvals));
  const env = {
    ...process.env,
    BMO_CONFIRM: confirm,
    XDG_CONFIG_HOME: dir,
    XDG_RUNTIME_DIR: dir,
    XDG_CACHE_HOME: dir,
    XDG_DATA_HOME: dir,
    CLAUDE_CONFIG_DIR: dir,
    // no session bus: the desktop's players are never read
    DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nonexistent',
    PATH: `${bin}:${process.env.PATH}`,
  };
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(
    new StdioClientTransport({ command: process.execPath, args: [join(here, '../src/main.ts')], env: env as any }),
  );
  // mpv starts in the background: its line may come a moment after the answer
  const log = async (lines = 0) => {
    for (let i = 0; ; i++) {
      const t = (await readFile(join(bin, 'log'), 'utf8').catch(() => '')).trim();
      if (i > 40 || t.split('\n').filter(Boolean).length >= lines) return t;
      await new Promise((w) => setTimeout(w, 50));
    }
  };
  return { c, log, music };
}
const play = (c: Client, args: Record<string, unknown>) => c.callTool({ name: 'play_music', arguments: args });

test('Feishin: logs in with its own stored login, finds the album on its server and plays it', async () => {
  const fs = await fakeFeishin();
  const { c, log } = await desk('yes', { enabled: true, port: fs.port, username: 'u', password: 'p' });
  try {
    const r = await play(c, { kind: 'album', name: 'Discovery', artist: 'Daft Punk' });
    assert.equal(r.isError, false, textOf(r));
    assert.match(
      textOf(r),
      /^Playing album "Discovery" by Daft Punk on Feishin\.\nOther matches: album "Discovery \(Deluxe\)"/,
    );
    assert.deepEqual(
      fs.got.filter((m) => m.event === 'play-album').map((m) => [m.id, m.playType]),
      [['al-1', 'now']],
    );
    // an artist: all their albums, the first now and the rest after
    fs.got.length = 0;
    assert.match(
      textOf(await play(c, { kind: 'artist', name: 'daft punk' })),
      /^Playing artist "Daft Punk" on Feishin/,
    );
    assert.deepEqual(
      fs.got.filter((m) => m.event === 'play-album').map((m) => m.playType),
      ['now', 'last', 'last'],
    );
    // an album named by its artist alone (a small model's "un album de Daft Punk"): that artist's albums
    fs.got.length = 0;
    assert.match(
      textOf(await play(c, { kind: 'album', name: 'Daft Punk', artist: 'Daft Punk' })),
      /^Playing artist "Daft Punk" on Feishin/,
    );
    // a playlist, searched only: nothing plays
    fs.got.length = 0;
    assert.equal(
      textOf(await play(c, { action: 'search', kind: 'playlist', name: 'chill' })),
      'Found on Feishin: playlist "Chill"',
    );
    assert.equal(fs.got.filter((m) => m.event.startsWith('play-')).length, 0);
    assert.equal(await log(), '');
  } finally {
    await c.close();
    fs.close();
  }
});

test('a name taken for an artist is an album title: it plays, and the answer offers to remember the name', async () => {
  const fs = await fakeFeishin();
  const { c } = await desk('yes', { enabled: true, port: fs.port, username: 'u', password: 'p' });
  try {
    const r = await play(c, { kind: 'artist', name: 'discov', source: 'feishin' });
    assert.equal(r.isError, false, textOf(r));
    assert.match(textOf(r), /^Playing album "Discovery" by Daft Punk on Feishin\./);
    assert.match(
      textOf(r),
      /The user said "discov", not its title: .*memory remember "discov" means album "Discovery"/,
    );
    // the exact title needs no nickname
    assert.doesNotMatch(
      textOf(await play(c, { kind: 'album', name: 'Discovery', source: 'feishin' })),
      /memory remember/,
    );
    // a name that is neither an artist nor a title says so
    assert.match(
      textOf(await play(c, { kind: 'artist', name: 'zzzz', source: 'feishin' })),
      /no album or artist "zzzz"/,
    );
  } finally {
    await c.close();
    fs.close();
  }
});

test('an album held twice, one copy with no songs: the copy that has songs plays', async () => {
  const fs = await fakeFeishin();
  const { c } = await desk('yes', { enabled: true, port: fs.port, username: 'u', password: 'p' });
  try {
    const r = await play(c, { kind: 'album', name: 'Twin', source: 'feishin' });
    assert.equal(r.isError, false, textOf(r));
    assert.deepEqual(
      fs.got.filter((m) => m.event === 'play-album').map((m) => m.id),
      ['al-twin-empty', 'al-twin'],
    );
  } finally {
    await c.close();
    fs.close();
  }
});

test('a misspelt title still finds the album', async () => {
  const { rank } = await import('../src/music/find.ts');
  const lib = [
    { kind: 'album', name: 'QALF infinity', artist: 'Damso', id: '1' },
    { kind: 'album', name: 'Homework', artist: 'Daft Punk', id: '2' },
  ] as const;
  for (const said of ['qalf', 'qlaf', 'kalf', 'qalff', 'qa lf', 'qalf infiniti', 'qalf inifnity', 'QALF Infinity'])
    assert.equal(rank([...lib], said)[0]?.id, '1', said);
  assert.deepEqual(rank([...lib], 'zebra'), []);
});

test('Feishin acks an album but its queue stays empty: an error, not "Playing"', async () => {
  const fs = await fakeFeishin();
  const { c } = await desk('yes', { enabled: true, port: fs.port, username: 'u', password: 'p' });
  try {
    const r = await play(c, { kind: 'album', name: 'Ghost Album', source: 'feishin' });
    assert.equal(r.isError, true, textOf(r));
    assert.match(textOf(r), /accepted "Ghost Album" but put no song in its queue/);
  } finally {
    await c.close();
    fs.close();
  }
});

test('Feishin not running: play_music opens it and waits for its remote', async () => {
  const port = await new Promise<number>((r) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo;
      s.close(() => r(port));
    });
  });
  const { c, log } = await desk('yes', { enabled: true, port, username: 'u', password: 'p' });
  let fs: Awaited<ReturnType<typeof fakeFeishin>> | undefined;
  try {
    const asked = play(c, { kind: 'album', name: 'Discovery', artist: 'Daft Punk' });
    // Feishin "starts" once gtk-launch was asked for it
    assert.equal(await log(1), 'gtk-launch org.jeffvli.feishin');
    fs = await fakeFeishin(port);
    const r = await asked;
    assert.equal(r.isError, false, textOf(r));
    assert.match(textOf(r), /^Playing album "Discovery" by Daft Punk on Feishin/);
  } finally {
    await c.close();
    fs?.close();
  }
});

test('the card says no: nothing plays; music off: not even a search', async () => {
  const fs = await fakeFeishin();
  const remote = { enabled: true, port: fs.port, username: 'u', password: 'p' };
  const a = await desk('no', remote);
  const b = await desk('yes', remote, { music: 'off' });
  try {
    assert.match(textOf(await play(a.c, { kind: 'song', name: 'one more time' })), /Denied/);
    assert.equal(fs.got.filter((m) => m.event.startsWith('play-')).length, 0);
    const off = await play(b.c, { action: 'search', name: 'Discovery' });
    assert.equal(off.isError, true);
    assert.match(textOf(off), /turned music playback off/);
  } finally {
    await a.c.close();
    await b.c.close();
    fs.close();
  }
});

test('Feishin remote off: the music folder, played by mpv; a wrong login says so', async () => {
  const { c, log, music } = await desk('yes', { enabled: false, port: 1 });
  try {
    const r = await play(c, { kind: 'album', name: 'moon safari' });
    assert.match(textOf(r), /^Playing album "Moon Safari" by Air on the music folder\./);
    assert.equal(
      await log(1),
      `mpv --no-video --force-window=no --really-quiet -- ${join(music, 'Air', 'Moon Safari')}`,
    );
    const none = await play(c, { name: 'Thriller' });
    assert.equal(none.isError, true);
    assert.match(textOf(none), /remote control is off[\s\S]*Nothing in the music folder/);
  } finally {
    await c.close();
  }
  const fs = await fakeFeishin();
  const d = await desk('yes', { enabled: true, port: fs.port, username: 'u', password: 'nope' });
  try {
    assert.match(textOf(await play(d.c, { source: 'feishin', name: 'Discovery' })), /refused the remote login/);
  } finally {
    await d.c.close();
    fs.close();
  }
});

test('a Spotify link goes to Spotify over MPRIS; YouTube Music through yt-dlp and mpv', async () => {
  const { c, log } = await desk('yes', { enabled: false, port: 1 });
  try {
    const r = await play(c, { name: 'https://open.spotify.com/intl-fr/album/2noRn2Aes5aoNVsU6iWThc?si=x' });
    assert.match(textOf(r), /^Playing album "spotify:album:2noRn2Aes5aoNVsU6iWThc" on Spotify/);
    assert.match(
      await log(),
      /^gdbus call --session --dest org\.mpris\.MediaPlayer2\.spotify .*OpenUri spotify:album:2noRn2Aes5aoNVsU6iWThc$/,
    );
    assert.match(textOf(await play(c, { source: 'spotify', name: 'Discovery' })), /plays only a link/);
    await play(c, { source: 'youtube', kind: 'album', name: 'Discovery', artist: 'Daft Punk' });
    const lines = (await log(3)).split('\n');
    assert.match(lines[1], /^yt-dlp .*search\?q=Discovery\+Daft\+Punk#albums$/);
    assert.match(lines[2], /^mpv .* -- https:\/\/music\.youtube\.com\/browse\/MPREb_x$/);
  } finally {
    await c.close();
  }
});

test('a random album: any of them, or one of the artist named', () => {
  const al = (name: string, artist: string): Item => ({ kind: 'album', name, artist, id: name });
  const all = [al('Volume Alpha', 'C418'), al('Discovery', 'Daft Punk'), al('Volume Beta', 'C418')];
  assert.equal(pickRandom(all, '', () => 0.5)?.name, 'Discovery');
  assert.equal(pickRandom(all, 'c418', () => 0.99)?.name, 'Volume Beta');
  assert.equal(pickRandom(all, 'Nobody'), null);
  assert.equal(pickRandom([]), null);
});
