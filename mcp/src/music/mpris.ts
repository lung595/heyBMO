// Any music player that speaks MPRIS, over the session bus with busctl (systemd's, there wherever niri runs): which
// players run, the user's default one (the app xdg-mime gives audio files to), what each plays, its controls and its
// own volume, and the default one started when none runs. MPRIS has no search: a player plays something by name only
// through its own command, here Dux Music's (`dmusic ipc`); any other one is said plainly to have none.
import { run } from '../run.ts';
import { launch } from '../tools/apps.ts';
import type { Item } from './find.ts';

const PATH = '/org/mpris/MediaPlayer2';
const ROOT = 'org.mpris.MediaPlayer2';
const PLAYER = 'org.mpris.MediaPlayer2.Player';
const busctl = (...a: string[]) => run('busctl', ['--user', '--json=short', ...a]);

export type Player = {
  bus: string;
  name: string;
  // its .desktop id, without .desktop ('' when it says none)
  desktop: string;
  status: string;
  title: string;
  artist: string;
  album: string;
  // 0 to 100, null when it has none
  volume: number | null;
};

// one property's value (busctl's JSON: a variant is {type, data}), null when the player does not have it
type Variant = { type: string; data: unknown };
async function prop(bus: string, iface: string, name: string): Promise<unknown> {
  const r = await busctl('get-property', bus, PATH, iface, name);
  try {
    return r.code ? null : JSON.parse(r.out).data;
  } catch {
    return null;
  }
}

const str = (v: Variant | undefined): string =>
  Array.isArray(v?.data) ? v.data.join(', ') : typeof v?.data === 'string' ? v.data : '';

export async function players(): Promise<Player[]> {
  const r = await busctl('call', 'org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'ListNames');
  let names: string[] = [];
  try {
    names = JSON.parse(r.out).data[0];
  } catch {}
  // playerctld only relays the others
  const buses = names.filter((n) => n.startsWith(`${ROOT}.`) && n !== `${ROOT}.playerctld`);
  return Promise.all(
    buses.map(async (bus) => {
      const [name, desktop, status, metadata, volume] = await Promise.all([
        prop(bus, ROOT, 'Identity'),
        prop(bus, ROOT, 'DesktopEntry'),
        prop(bus, PLAYER, 'PlaybackStatus'),
        prop(bus, PLAYER, 'Metadata'),
        prop(bus, PLAYER, 'Volume'),
      ]);
      const meta = (metadata ?? {}) as Record<string, Variant>;
      return {
        bus,
        name: (name as string) || bus.slice(ROOT.length + 1),
        desktop: String(desktop ?? '').replace(/\.desktop$/, ''),
        status: (status as string) ?? 'Stopped',
        title: str(meta['xesam:title']),
        artist: str(meta['xesam:artist']),
        album: str(meta['xesam:album']),
        volume: typeof volume === 'number' ? Math.round(volume * 100) : null,
      };
    }),
  );
}

// the app the user opens audio files with, as its .desktop id ('' when none is set)
export async function defaultPlayer(): Promise<string> {
  const r = await run('xdg-mime', ['query', 'default', 'audio/mpeg']);
  return r.code ? '' : r.out.trim().replace(/\.desktop$/, '');
}

// A player's MPRIS DesktopEntry and an app id are the same app: equal, or one a part of the other's (Spotify's
// Flatpak is com.spotify.Client and says "spotify"), whatever the case
export const sameApp = (desktop: string, app: string): boolean => {
  const [d, a] = [desktop.toLowerCase(), app.toLowerCase()];
  return !!d && !!a && (d === a || a.split('.').includes(d) || d.split('.').includes(a));
};

// The player meant: one named (its name, bus or app id), else the one playing, the default app's, one paused, the
// first; null when none fits
export function pick(all: Player[], def: string, want = ''): Player | null {
  const w = want.toLowerCase().replace(/\s+/g, '');
  if (w)
    return (
      all.find((p) => [p.name, p.bus, p.desktop].some((s) => s.toLowerCase().replace(/\s+/g, '').includes(w))) ?? null
    );
  return (
    all.find((p) => p.status === 'Playing') ??
    all.find((p) => sameApp(p.desktop, def)) ??
    all.find((p) => p.status === 'Paused') ??
    all[0] ??
    null
  );
}

// The default player started (its app opened) and found on the bus (its app, or any player that was not there), or
// an error
export async function startDefault(def: string, wait = 15000): Promise<Player | string> {
  if (!def) return 'No player is running, and no default music player is set (xdg-mime for audio/mpeg).';
  const before = new Set((await players()).map((p) => p.bus));
  if ((await launch('gtk-launch', def)).code) return `No player is running, and ${def} could not be opened.`;
  for (const t0 = Date.now(); Date.now() - t0 < wait; ) {
    await new Promise((res) => setTimeout(res, 500));
    const p = (await players()).find((x) => sameApp(x.desktop, def) || !before.has(x.bus));
    if (p) return p;
  }
  return `${def} was opened but shows no player on the bus (no MPRIS).`;
}

export const ACTIONS = ['play', 'pause', 'playPause', 'next', 'previous', 'stop'] as const;
// what the player must say it can do for each control
const CAN: Record<(typeof ACTIONS)[number], string> = {
  play: 'CanPlay',
  pause: 'CanPause',
  playPause: 'CanControl',
  next: 'CanGoNext',
  previous: 'CanGoPrevious',
  stop: 'CanControl',
};
const METHOD = {
  play: 'Play',
  pause: 'Pause',
  playPause: 'PlayPause',
  next: 'Next',
  previous: 'Previous',
  stop: 'Stop',
};
const WORDS = {
  play: 'play',
  pause: 'pause',
  playPause: 'play or pause',
  next: 'skip to the next track',
  previous: 'go back a track',
  stop: 'stop',
};

// A control on a player: '' done, else why not, in plain words
export async function control(p: Player, action: (typeof ACTIONS)[number]): Promise<string> {
  if ((await prop(p.bus, PLAYER, CAN[action])) === false) return `${p.name} cannot ${WORDS[action]} right now.`;
  const r = await busctl('call', p.bus, PATH, PLAYER, METHOD[action]);
  return r.code ? `${p.name} did not take ${action}: ${r.out}` : '';
}

// The player's own volume, 0 to 100 ('' done, else why not)
export async function setVolume(p: Player, v: number): Promise<string> {
  if (p.volume === null) return `${p.name} has no volume of its own: the volume tool sets the PC's.`;
  const r = await busctl(
    'set-property',
    p.bus,
    PATH,
    PLAYER,
    'Volume',
    'd',
    String(Math.max(0, Math.min(100, v)) / 100),
  );
  return r.code ? `${p.name} did not take the volume: ${r.out}` : '';
}

export const nowLine = (p: Player): string =>
  `${p.name}: ${p.status.toLowerCase()}${p.title ? ` · "${p.title}"${p.artist ? ` by ${p.artist}` : ''}${p.album ? ` (${p.album})` : ''}` : ''}${p.volume === null ? '' : ` · volume ${p.volume}%`}`;

// A player's own command that finds music by name and plays it, by its app id
export type Library = {
  name: string;
  search: (term: string) => Promise<Item[]>;
  albums: () => Promise<Item[]>;
  play: (it: Item) => Promise<string>;
};

// Dux Music: `dmusic ipc` (its daemon starts on the first call) searches each library it can browse (folders,
// Subsonic, Jellyfin) and plays by id; ids here are library:id
type Entry = { id: string; name?: string; title?: string; artist?: string };
type Lib = { id: string; enabled?: boolean; available?: boolean; capabilities?: string[] };
type Hits = { albums?: Entry[]; artists?: Entry[]; playlists?: Entry[]; tracks?: Entry[] };
const dmusic = async (method: string, args: Record<string, string> = {}): Promise<unknown> => {
  const r = await run('dmusic', ['ipc', method, ...Object.entries(args).map(([k, v]) => `${k}=${v}`), '--json'], {
    timeout: 30000,
  });
  if (r.code) throw new Error(`Dux Music: ${r.out.split('\n').pop()}`);
  return JSON.parse(r.out);
};
const browsable = async (): Promise<string[]> =>
  ((await dmusic('libraries.list')) as Lib[])
    .filter((l) => l.enabled !== false && l.available !== false && l.capabilities?.includes('browse'))
    .map((l) => String(l.id));
const DUX: Library = {
  name: 'Dux Music',
  async search(term) {
    const found = await Promise.all(
      (await browsable()).map(async (lib) => {
        const d = (await dmusic('browse.search', { library: lib, query: term, limit: '20' })) as Hits;
        const id = (x: Entry) => `${lib}:${x.id}`;
        return [
          ...(d.albums ?? []).map(
            (x): Item => ({ kind: 'album', name: x.name ?? '', artist: x.artist ?? '', id: id(x) }),
          ),
          ...(d.artists ?? []).map((x): Item => ({ kind: 'artist', name: x.name ?? '', artist: '', id: id(x) })),
          ...(d.playlists ?? []).map((x): Item => ({ kind: 'playlist', name: x.name ?? '', artist: '', id: id(x) })),
          ...(d.tracks ?? []).map(
            (x): Item => ({ kind: 'song', name: x.title ?? '', artist: x.artist ?? '', id: id(x) }),
          ),
        ];
      }),
    );
    return found.flat();
  },
  async albums() {
    const all = await Promise.all(
      (await browsable()).map(async (lib) =>
        ((await dmusic('browse.albums', { library: lib })) as Entry[]).map(
          (x): Item => ({ kind: 'album', name: x.name ?? '', artist: x.artist ?? '', id: `${lib}:${x.id}` }),
        ),
      ),
    );
    return all.flat();
  },
  async play(it) {
    const [lib, id] = [it.id.slice(0, it.id.indexOf(':')), it.id.slice(it.id.indexOf(':') + 1)];
    const args: Record<string, string> =
      it.kind === 'album'
        ? { album: it.id }
        : it.kind === 'playlist'
          ? { playlist: it.id }
          : it.kind === 'artist'
            ? { library: lib, artist: id }
            : { tracks: it.id };
    try {
      await dmusic('player.play', args);
      return '';
    } catch (e) {
      return (e as Error).message;
    }
  },
};
export const LIBRARIES: Record<string, Library> = { 'io.github.conava.DuxMusic': DUX };
