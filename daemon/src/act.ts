// bmo_act's message, checked before it goes out to the chats: a named move (and how many times in a row), a mood,
// keys of his own, a look, the skateboard's tricks.
import {
  type Key,
  LOOKS,
  type Look,
  MAX_TIMES,
  MAX_TRICKS,
  MOODS,
  MOVES,
  type Mood,
  type Move,
  type ServerEvent,
  TRICKS,
  type Trick,
} from '../../shared/protocol.ts';

// A key's numbers and their ranges: angles in radians, lift in body heights
const KEY_RANGES: Record<string, [number, number]> = {
  turn: [-12.6, 12.6],
  flip: [-12.6, 12.6],
  roll: [-12.6, 12.6],
  lift: [0, 1.5],
  lean: [-1.2, 1.2],
  armL: [-0.5, 3.1],
  armR: [-0.5, 3.1],
};

const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => list.includes(v as T);

// At most 24 keys, t finite, increasing, from 0 to 8 s; numbers clamped, the rest dropped; undefined when no key is left
export function cleanKeys(keys: unknown): Key[] | undefined {
  if (!Array.isArray(keys)) return undefined;
  const out: Key[] = [];
  let last = -1;
  for (const k of keys.slice(0, 24)) {
    if (!k || typeof k.t !== 'number' || !(k.t >= 0 && k.t > last && k.t <= 8)) continue;
    const c: Record<string, number | string> = { t: k.t };
    for (const [f, [lo, hi]] of Object.entries(KEY_RANGES))
      if (Number.isFinite(k[f])) c[f] = Math.min(hi, Math.max(lo, k[f]));
    if (oneOf(MOODS, k.mood)) c.mood = k.mood;
    out.push(c as Key);
    last = k.t;
  }
  return out.length ? out : undefined;
}

// The tricks for move skate: trick, then the list's, known ones only, at most MAX_TRICKS; undefined for none
export function cleanTricks(trick: unknown, tricks: unknown): Trick[] | undefined {
  const all = [trick, ...(Array.isArray(tricks) ? tricks : [])].filter((t): t is Trick => oneOf(TRICKS, t));
  return all.length ? all.slice(0, MAX_TRICKS) : undefined;
}

// The moves that make no sense twice in a row: a scene, a gag, a ride (its combo is its own repeat)
const ONCE: Move[] = ['recharge', 'fart', 'rizz', 'skate'];

// How many times in a row: a whole number from 1 to MAX_TIMES (more is MAX_TIMES), 1 for anything else
export function cleanTimes(move: Move | '', times: unknown): number {
  if (!move || ONCE.includes(move) || typeof times !== 'number' || !Number.isFinite(times)) return 1;
  return Math.max(1, Math.min(MAX_TIMES, Math.floor(times)));
}

export function actEvent(m: {
  move?: unknown;
  mood?: unknown;
  keys?: unknown;
  look?: unknown;
  trick?: unknown;
  tricks?: unknown;
  times?: unknown;
}): ServerEvent {
  const move = oneOf<Move>(MOVES, m.move) ? m.move : '';
  const ev: ServerEvent = {
    type: 'act',
    move,
    mood: oneOf<Mood>(MOODS, m.mood) ? m.mood : '',
    keys: cleanKeys(m.keys),
    look: oneOf<Look>(LOOKS, m.look) ? m.look : undefined,
  };
  const tricks = move === 'skate' ? cleanTricks(m.trick, m.tricks) : undefined;
  // keys of his own replace the move: nothing to repeat
  const times = ev.keys ? 1 : cleanTimes(move, m.times);
  return { ...ev, ...(tricks ? { tricks } : {}), ...(times > 1 ? { times } : {}) };
}

// The weather tool's message: a WMO code (a whole number, 0 to 99), the wind in km/h, day or night and the
// temperature in the user's unit (rounded; left out when it is not a number); null for anything else
export function weatherEvent(m: Record<string, unknown>): ServerEvent | null {
  const { code, wind, day, temp } = m;
  if (!Number.isInteger(code) || (code as number) < 0 || (code as number) > 99) return null;
  if (typeof wind !== 'number' || !Number.isFinite(wind) || wind < 0 || typeof day !== 'boolean') return null;
  const t = typeof temp === 'number' && Number.isFinite(temp) ? { temp: Math.round(temp) } : {};
  return { type: 'weather', code: code as number, wind, day, ...t };
}
