// play_music: finds an album, a playlist, an artist or a song by name and plays it. The user's default player first
// when it has a command that searches (mpris.ts: Dux Music), then Feishin when it is installed (its server's search,
// through its remote control; first when it is the default player), then the music folder (played by mpv), or on
// request YouTube Music (yt-dlp finds it, mpv plays it) or a Spotify link (MPRIS OpenUri). Searching shows no card;
// playing does, as the music category of Settings › Approvals says (off, ask, allowed).
import { spawn } from 'node:child_process';
import { loadTrust } from '../../../shared/trust.ts';
import { type Answer, accessOff, gate, tell } from '../island.ts';
import { refusal, run, text } from '../run.ts';
import { launch } from '../tools/apps.ts';
import { feishinRemote, openFeishin, playFeishin, type Remote, type Session, searchFeishin } from './feishin.ts';
import { type Item, type Kind, localLibrary, musicDir, rank } from './find.ts';
import { defaultPlayer, LIBRARIES, players, sameApp } from './mpris.ts';

export const SOURCES = ['player', 'feishin', 'local', 'youtube', 'spotify'] as const;
const FEISHIN = 'org.jeffvli.feishin';
export type Ask = {
  action: 'play' | 'search' | 'random';
  kind: Kind | 'any';
  name: string;
  artist?: string;
  source?: (typeof SOURCES)[number];
};
// what was found: where, the items to play, the other matches, and how to play them
type Found = { where: string; items: Item[]; others: Item[]; play: () => Promise<string> };

// a source that has nothing: why, for the answer
function miss(notes: string[], why: string): null {
  notes.push(why);
  return null;
}

const line = (it: Item) => `${it.kind} "${it.name}"${it.artist && it.kind !== 'artist' ? ` by ${it.artist}` : ''}`;

// A Spotify link as its URI (spotify:album:…), else ''
export function spotifyUri(s: string): string {
  const m =
    s.match(/^spotify:(album|playlist|artist|track):([A-Za-z0-9]+)$/) ??
    s.match(/^https:\/\/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(album|playlist|artist|track)\/([A-Za-z0-9]+)/);
  return m ? `spotify:${m[1]}:${m[2]}` : '';
}

// mpv in the background, out of BMO's way (its MPRIS plugin lets media_control drive it); an error, or ''
function mpv(target: string): Promise<string> {
  return new Promise((done) => {
    const p = spawn('mpv', ['--no-video', '--force-window=no', '--really-quiet', '--', target], {
      detached: true,
      stdio: 'ignore',
    });
    p.once('spawn', () => {
      p.unref();
      done('');
    });
    p.once('error', () => {
      tell({ type: 'missing', program: 'mpv' }).catch(() => {});
      done('mpv is not installed (Settings › System › Dependencies › Music).');
    });
  });
}

// Feishin's remote, Feishin opened first when it is not running (the Flatpak, else a native install): its music was
// asked for, and a small local model would stop at "is Feishin running?" instead of opening it itself
async function reach(r: Remote): Promise<Session> {
  try {
    return await openFeishin(r);
  } catch (e) {
    if (!/does not answer/.test((e as Error).message)) throw e;
  }
  if ((await launch('gtk-launch', 'org.jeffvli.feishin')).code && (await launch('gtk-launch', 'feishin')).code)
    throw new Error('Feishin is not running and could not be opened.');
  for (const t0 = Date.now(); ; ) {
    await new Promise((res) => setTimeout(res, 1000));
    try {
      return await openFeishin(r);
    } catch (e) {
      if (Date.now() - t0 > 30000) throw e;
    }
  }
}

// One album at random among albums (of one artist when given: matched on the artist's name), with rnd for the tests
export function pickRandom(albums: Item[], artist = '', rnd = Math.random): Item | null {
  const pool = artist ? albums.filter((it) => rank([{ ...it, name: it.artist, artist: '' }], artist).length) : albums;
  return pool.length ? pool[Math.floor(rnd() * pool.length)] : null;
}
const randomFound = (where: string, it: Item, play: () => Promise<string>): Found => ({
  where,
  items: [it],
  others: [],
  play,
});

async function fromFeishin(a: Ask, notes: string[]): Promise<Found | null> {
  const r = feishinRemote();
  if (!r) return miss(notes, 'Feishin is not installed.');
  if (!r.enabled)
    return miss(notes, "Feishin's remote control is off: the user turns it on in Feishin › Settings › Remote control.");
  try {
    const s = await reach(r);
    if (a.action === 'random') {
      // shortcut: the first 500 albums only, page through hasMore if a library is bigger
      let albums: Item[];
      try {
        albums = await searchFeishin(s, 'album', '');
      } finally {
        s.close();
      }
      const it = pickRandom(albums, a.artist);
      if (!it) return miss(notes, a.artist ? `Feishin has no album by "${a.artist}".` : 'Feishin has no album.');
      return randomFound('Feishin', it, () => withFeishin(r, [it]));
    }
    let all: Item[];
    // an album that no title matches, its artist given ("un album de C418"): that artist's albums
    let byArtist = a.kind === 'artist';
    try {
      const kinds: Kind[] = a.kind === 'any' ? ['album', 'playlist', 'song'] : [a.kind];
      const term = a.kind === 'artist' ? a.artist || a.name : a.name;
      all = (await Promise.all(kinds.map((k) => searchFeishin(s, k, term)))).flat();
      byArtist ||= a.kind === 'album' && !!a.artist && !rank(all, a.name, a.artist).length;
      // the remote searches album titles only: an artist is found in the whole list
      // shortcut: the first 500 albums only, page through hasMore if a library is bigger
      if (byArtist) all = await searchFeishin(s, 'album', '');
    } finally {
      s.close();
    }
    let items: Item[];
    if (byArtist) {
      // the albums of that artist, under the artist's name as Feishin spells it
      const want = a.artist || a.name;
      items = rank(
        all.map((it) => ({ ...it, name: it.artist, artist: '' })),
        want,
      ).slice(0, 20);
      items = all.filter((it) => items.some((x) => x.id === it.id));
      if (!items.length) {
        // a name the model took for an artist is often an album's title ("qalf"): the titles are the same list
        const titled = rank(all, a.name);
        if (!titled.length) return miss(notes, `Feishin has no album or artist "${want}".`);
        return {
          where: 'Feishin',
          items: titled.slice(0, 1),
          others: titled.slice(1, 8),
          play: () => withFirst(r, sameTitle(titled)),
        };
      }
      const artist: Item = { kind: 'artist', name: items[0].artist, artist: '', id: '' };
      return { where: 'Feishin', items: [artist], others: items, play: () => withFeishin(r, items) };
    }
    items = rank(all, a.name, a.artist);
    if (!items.length) return miss(notes, `Feishin found nothing for "${a.name}".`);
    return {
      where: 'Feishin',
      items: items.slice(0, 1),
      others: items.slice(1, 8),
      play: () => withFirst(r, sameTitle(items)),
    };
  } catch (e) {
    return miss(notes, (e as Error).message);
  }
}

// The best match and the copies of it (same title, same artist: a library often holds an album twice, one of them
// with no songs on its server)
const sameTitle = (items: Item[]): Item[] =>
  items.filter((x) => plain(x.name) === plain(items[0].name) && plain(x.artist) === plain(items[0].artist));

// Plays the first of the candidates that reaches Feishin's queue; the last one's error when none does
async function withFirst(r: NonNullable<ReturnType<typeof feishinRemote>>, candidates: Item[]): Promise<string> {
  let err = '';
  for (const it of candidates) {
    err = await withFeishin(r, [it]);
    if (!err) return '';
  }
  return err;
}

async function withFeishin(r: NonNullable<ReturnType<typeof feishinRemote>>, items: Item[]) {
  try {
    const s = await openFeishin(r);
    try {
      return await playFeishin(s, items);
    } finally {
      s.close();
    }
  } catch (e) {
    return (e as Error).message;
  }
}

// The default player's own search (mpris.ts LIBRARIES); a player with none is said to have none, plainly
async function fromPlayer(a: Ask, notes: string[], def: string, asked = false): Promise<Found | null> {
  // asked by name (source player): Feishin's own source when it is the default, else why none
  if (def === FEISHIN) return asked ? fromFeishin(a, notes) : null;
  if (!def) return asked ? miss(notes, 'No default music player is set (xdg-mime for audio/mpeg).') : null;
  const lib = LIBRARIES[def];
  if (!lib) {
    const name = (await players()).find((p) => sameApp(p.desktop, def))?.name || def;
    return miss(
      notes,
      `${name}, the default player, has no search by name BMO can use: media_control plays, pauses and skips what it has.`,
    );
  }
  try {
    if (a.action === 'random') {
      const it = pickRandom(await lib.albums(), a.artist);
      if (!it) return miss(notes, `${lib.name} has no album${a.artist ? ` by "${a.artist}"` : ''}.`);
      return randomFound(lib.name, it, () => lib.play(it));
    }
    const term = a.kind === 'artist' ? a.artist || a.name : a.name;
    const all = await lib.search(term);
    const ranked = (list: Item[]) => (a.kind === 'artist' ? rank(list, term) : rank(list, a.name, a.artist));
    // a name taken for one kind is often another's ("qalf" an artist): any kind, when that kind has nothing
    let items = ranked(all.filter((it) => a.kind === 'any' || it.kind === a.kind));
    if (!items.length && a.kind !== 'any') items = ranked(all);
    if (!items.length) return miss(notes, `${lib.name} found nothing for "${term}".`);
    return { where: lib.name, items: items.slice(0, 1), others: items.slice(1, 8), play: () => lib.play(items[0]) };
  } catch (e) {
    return miss(notes, (e as Error).message);
  }
}

function fromLocal(a: Ask, notes: string[]): Found | null {
  if (a.action === 'random') {
    const it = pickRandom(
      localLibrary().filter((x) => x.kind === 'album'),
      a.artist,
    );
    if (!it) return miss(notes, `The music folder (${musicDir()}) has no album${a.artist ? ` by "${a.artist}"` : ''}.`);
    return randomFound('the music folder', it, () => mpv(it.id));
  }
  const all = localLibrary().filter((it) => a.kind === 'any' || it.kind === a.kind);
  const items = a.kind === 'artist' ? rank(all, a.artist || a.name) : rank(all, a.name, a.artist);
  if (!items.length) return miss(notes, `Nothing in the music folder (${musicDir()}) matches "${a.name}".`);
  return {
    where: 'the music folder',
    items: items.slice(0, 1),
    others: items.slice(1, 8),
    play: () => mpv(items[0].id),
  };
}

// YouTube Music's own search: its first album or playlist, or its songs for a song, an artist or anything
async function fromYoutube(a: Ask, notes: string[]): Promise<Found | null> {
  const section = a.kind === 'album' ? 'albums' : a.kind === 'playlist' ? 'community+playlists' : 'songs';
  const q = encodeURIComponent([a.name, a.artist].filter(Boolean).join(' ')).replace(/%20/g, '+');
  const url = `https://music.youtube.com/search?q=${q}#${section}`;
  const name = [a.name, a.artist].filter(Boolean).join(' ');
  if (section === 'songs') {
    // mpv plays the search itself: the songs it finds, the best first
    const it: Item = { kind: a.kind === 'any' ? 'song' : a.kind, name, artist: '', id: url };
    return { where: 'YouTube Music', items: [it], others: [], play: () => mpv(url) };
  }
  const r = await run('yt-dlp', ['--flat-playlist', '-J', '--playlist-end', '1', url], { timeout: 30000 });
  let first = '';
  try {
    first = String(JSON.parse(r.out).entries?.[0]?.url ?? '');
  } catch {}
  if (!first) return miss(notes, r.code ? `yt-dlp failed: ${r.out.split('\n').pop()}` : 'YouTube Music found nothing.');
  const it: Item = { kind: a.kind as Kind, name, artist: '', id: first };
  return { where: 'YouTube Music (its first match)', items: [it], others: [], play: () => mpv(first) };
}

function fromSpotify(a: Ask, notes: string[]): Found | null {
  const uri = spotifyUri(a.name);
  if (!uri)
    return miss(
      notes,
      'Spotify plays only a link here (spotify:album:… or open.spotify.com/…): it has no search without its paid-account API.',
    );
  const kind = uri.split(':')[1] as Kind | 'track';
  const it: Item = { kind: kind === 'track' ? 'song' : kind, name: uri, artist: '', id: uri };
  return {
    where: 'Spotify',
    items: [it],
    others: [],
    play: async () => {
      const r = await run('gdbus', [
        'call',
        '--session',
        '--dest',
        'org.mpris.MediaPlayer2.spotify',
        '--object-path',
        '/org/mpris/MediaPlayer2',
        '--method',
        'org.mpris.MediaPlayer2.Player.OpenUri',
        uri,
      ]);
      return r.code ? 'Spotify is not running (open it first).' : '';
    },
  };
}

// The user said a shorter name than the title that played ("qalf" for "QALF infinity"): a name they use, which
// memory can keep so the next time needs no search. '' when the name is the title, or for a link
const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
export function nickname(said: string, it: Item, where: string): string {
  if (!said || spotifyUri(said) || plain(said) === plain(it.name)) return '';
  return `\nThe user said "${said}", not its title: if that is how they name it, offer memory remember "${said}" means ${line(it)} on ${where}.`;
}

export async function playMusic(a: Ask): Promise<Answer> {
  const off = accessOff('music');
  if (off) return off;
  const access = loadTrust().music;
  const notes: string[] = [];
  const source = a.source ?? (spotifyUri(a.name) ? 'spotify' : undefined);
  if (a.action === 'random' && (source === 'spotify' || source === 'youtube'))
    return text('A random album comes from the player, Feishin or the music folder only.', true);
  if (a.action !== 'random' && !a.name) return text('Give the title, the artist or a Spotify link in name.', true);
  let f: Found | null = null;
  if (source === 'spotify') f = fromSpotify(a, notes);
  else if (source === 'youtube') f = await fromYoutube(a, notes);
  else if (source)
    f =
      source === 'player'
        ? await fromPlayer(a, notes, await defaultPlayer(), true)
        : source === 'feishin'
          ? await fromFeishin(a, notes)
          : fromLocal(a, notes);
  else {
    // the default player, Feishin when it is there (first when it is the default), then the music folder
    const def = await defaultPlayer();
    for (const s of def === FEISHIN ? ['feishin', 'player'] : ['player', 'feishin']) {
      if (s === 'feishin' && !feishinRemote()) continue;
      f = s === 'player' ? await fromPlayer(a, notes, def) : await fromFeishin(a, notes);
      if (f) break;
    }
    f ??= fromLocal(a, notes);
  }
  if (!f) return text(`${notes.join('\n')}${source ? '' : '\nYouTube Music (source youtube) can look further.'}`, true);
  const others = f.others.length ? `\nOther matches: ${f.others.map(line).join('; ')}` : '';
  if (a.action === 'search') return text(`Found on ${f.where}: ${f.items.map(line).join('; ')}${others}`);
  const what = `${line(f.items[0])} on ${f.where}`;
  const { yes, io } = await gate(
    { title: access === 'allowed' ? `Play ${what}` : `Play ${what}?`, detail: f.items[0].id || what, kind: 'music' },
    access === 'allowed',
  );
  if (!yes) return refusal(yes);
  const err = await f.play();
  io?.done(err ? 1 : 0, err || undefined);
  return err ? text(err, true) : text(`Playing ${what}.${others}${nickname(a.name, f.items[0], f.where)}`);
}
