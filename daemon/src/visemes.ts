// A sentence's phonemes (espeak IPA, each with its start and length: Piper's own, or the expressive voice's, put on
// its sound by forced alignment) to the mouth shapes the face draws, the way a studio does dialogue: a few shapes,
// each held long enough to read; the lips shut on m, b and p and the teeth on the lip for f and v, however short,
// taking their time from the sound before; the quick consonants in between take the next vowel's shape with the jaw
// half shut, so the mouth opens once a syllable and does not flap; the tongue shows on l, n and th; and the sound's
// own loudness says how wide he opens and when he is silent. The face leads the sound and blends (lipsync.mjs).
import type { Viseme } from '../../shared/protocol.ts';

export type Phoneme = [ipa: string, start: number, dur: number];
// a shape from ms after the sentence's sound starts, and how wide it opens (0 to 1)
export type Key = [ms: number, shape: Viseme, amp: number];

// A shape per sound; 'next' takes the following sound's shape (h, a stress mark before its vowel), 'prev' keeps
// the one before (a length mark, a word gap inside a phrase)
const TABLE: Record<string, Viseme | 'next' | 'prev'> = {
  p: 'closed',
  b: 'closed',
  m: 'closed',
  f: 'fv',
  v: 'fv',
  a: 'open',
  ɑ: 'open',
  æ: 'open',
  ɐ: 'open',
  ɒ: 'open',
  ʌ: 'mid',
  ɛ: 'mid',
  e: 'mid',
  ə: 'mid',
  ɜ: 'mid',
  ᵻ: 'mid',
  i: 'wide',
  ɪ: 'wide',
  o: 'round',
  ɔ: 'round',
  ɚ: 'round',
  ɝ: 'round',
  u: 'pucker',
  ʊ: 'pucker',
  w: 'pucker',
  ɥ: 'pucker',
  y: 'pucker',
  ø: 'round',
  œ: 'round',
  ɹ: 'pucker',
  r: 'pucker',
  ʃ: 'pucker',
  ʒ: 'pucker',
  l: 'tongue',
  ɫ: 'tongue',
  n: 'tongue',
  ɲ: 'tongue',
  θ: 'th',
  ð: 'th',
  h: 'next',
  ʔ: 'next',
  ˈ: 'next',
  ˌ: 'next',
  // French's r, in the throat: the mouth stays half open
  ʁ: 'mid',
  // the tilde of a nasal vowel (ɑ̃, ɔ̃, ɛ̃, œ̃), a character of its own after it
  '\u{303}': 'prev',
  ː: 'prev',
  ʲ: 'prev',
  ' ': 'prev',
};
// the quick consonants the lips do not shape (any sound not in the table is one, with its teeth together)
const WEAK = new Set([...'tdszkɡgŋɾxçjɹrʁʃʒ']);
const REST = /^[\^$_.,!?;:…—–-]+$/;
// a word gap this long (ms) is a pause: the mouth closes
const PAUSE = 120;
// no shape is shorter than this (ms): two frames at 30 a second, so the mouth never flickers
export const MIN_MS = 60;
// the lips shut (m, b, p) and the teeth on the lip (f, v) last at least this long, taken from the sound before
const STRONG_MS = 66;
// quick consonants under this long together take the next vowel's shape, the jaw half shut
const WEAK_MS = 90;
const SOFT = 0.6;
// the tongue shows on an l, an n or a th at least this long
const TONGUE_MS = 45;
// the sound's loudness, in dB under its loudest 10 ms: under QUIET for 100 ms he is silent; over LOUD he is not
const QUIET = -40;
const LOUD = -35;
const STRONG = new Set<Viseme>(['closed', 'fv']);
const TONGUE = new Set<Viseme>(['tongue', 'th']);
// the vowels' shapes, the most open first: of two short ones that join, the more open stays
const OPEN: Viseme[] = ['open', 'mid', 'round', 'wide', 'pucker'];

// The loudness of a sentence's sound (s16 mono) every 10 ms, in dB under its loudest
export function envelope(pcm: Buffer, sr: number): number[] {
  const hop = Math.round(sr / 100);
  const out: number[] = [];
  for (let i = 0; i + hop * 2 <= pcm.length; i += hop * 2) {
    let sum = 0;
    for (let j = 0; j < hop; j++) sum += pcm.readInt16LE(i + j * 2) ** 2;
    out.push(10 * Math.log10(sum / hop + 1));
  }
  const top = Math.max(...out, 0);
  if (top < 20) return []; // no sound at all: the marks alone
  return out.map((d) => Math.round(d - top));
}

type Seg = { at: number; end: number; shape: Viseme; weak?: boolean; soft?: boolean };

// One sentence's shapes, starting and ending at rest. env: the sound's envelope(), which sets how wide he opens
// and keeps the mouth with the sound where the marks are off
export function visemes(phonemes: Phoneme[], env: number[] = []): Key[] {
  const segs: Seg[] = [];
  let pending = -1; // where an h or a stress mark started: the next sound's shape starts there
  const ms = (i: number) => [Math.round(phonemes[i][1] * 1000), Math.round((phonemes[i][1] + phonemes[i][2]) * 1000)];
  const gap = (i: number) => phonemes[i][0] === ' ' || REST.test(phonemes[i][0]);
  for (let i = 0; i < phonemes.length; i++) {
    const [at, end] = ms(i);
    const c = phonemes[i][0];
    const last = segs[segs.length - 1];
    if (gap(i)) {
      // a comma, a word gap and what follows them are one silence: a pause when long enough, or at either end
      let j = i;
      while (j + 1 < phonemes.length && gap(j + 1)) j++;
      const to = ms(j)[1];
      if (to - at >= PAUSE || i === 0 || j === phonemes.length - 1) segs.push({ at, end: to, shape: 'rest' });
      else if (last) last.end = Math.max(last.end, to);
      i = j;
      continue;
    }
    const s = TABLE[c] ?? TABLE[c.normalize('NFD')[0]] ?? 'wide';
    if (s === 'next') pending = pending < 0 ? at : pending;
    else if (s === 'prev') {
      if (last) last.end = Math.max(last.end, end);
    } else {
      segs.push({ at: pending < 0 ? at : pending, end, shape: s, weak: !(c in TABLE) || WEAK.has(c) });
      pending = -1;
    }
  }
  if (!segs.length) return [[0, 'rest', 1]];
  // the shapes tile the sentence: each one lasts until the next starts
  for (let i = 0; i < segs.length - 1; i++) segs[i].end = segs[i + 1].at;
  const end = Math.max(segs[segs.length - 1].end, env.length * 10);
  if (segs[0].at > 0) segs.unshift({ at: 0, end: segs[0].at, shape: 'rest' });
  if (segs[segs.length - 1].shape !== 'rest') segs.push({ at: segs[segs.length - 1].end, end, shape: 'rest' });
  else segs[segs.length - 1].end = end;

  withSound(segs, env);
  coarticulate(segs);
  hold(segs);

  const loud = (s: Seg) => Math.max(QUIET, ...env.slice(Math.floor(s.at / 10), Math.ceil(s.end / 10)));
  const keys: Key[] = [];
  for (const s of segs) {
    const fixed = !OPEN.includes(s.shape) || !env.length;
    const amp = s.soft ? SOFT : fixed ? 1 : Math.min(1, Math.max(0.6, 1 + loud(s) / 20));
    const last = keys[keys.length - 1];
    if (last && last[1] === s.shape && Math.abs(last[2] - amp) < 0.08) continue;
    keys.push([s.at, s.shape, Math.round(amp * 100) / 100]);
  }
  return keys;
}

// The marks against the sound itself: a rest starts only once the sound is quiet (a held "daaa" keeps the mouth
// open to its end), and 100 ms of silence inside a shape is a rest
function withSound(segs: Seg[], env: number[]): void {
  if (!env.length) return;
  const at = (ms: number) => env[Math.min(env.length - 1, Math.floor(ms / 10))] ?? QUIET;
  for (let i = 1; i < segs.length; i++) {
    const s = segs[i];
    if (s.shape !== 'rest' || segs[i - 1].shape === 'rest') continue;
    let from = s.at;
    while (from < s.end && at(from) > LOUD) from += 10;
    segs[i - 1].end = s.at = from;
  }
  // and it ends as soon as the sound is back, when the marks come late
  for (let i = 0; i < segs.length - 1; i++) {
    const s = segs[i];
    if (s.shape !== 'rest' || segs[i + 1].shape === 'rest') continue;
    let to = s.end;
    while (to > s.at && at(to - 10) > LOUD) to -= 10;
    s.end = segs[i + 1].at = to;
  }
  for (let i = segs.length - 1; i >= 0; i--) {
    if (segs[i].shape === 'rest' && segs[i].end <= segs[i].at) segs.splice(i, 1);
  }
  if (segs[0].shape !== 'rest') segs.unshift({ at: 0, end: 0, shape: 'rest' });
  // silences of 100 ms or more, 20 ms in from each end
  for (let a = 0; a < env.length; a++) {
    if (env[a] >= QUIET) continue;
    let b = a;
    while (b < env.length && env[b] < QUIET) b++;
    if (b - a >= 10) paint(segs, a * 10 + 20, b * 10 - 20);
    a = b;
  }
}

// rest from ms a to b, over whatever shapes were there
function paint(segs: Seg[], a: number, b: number): void {
  for (let i = segs.length - 1; i >= 0; i--) {
    const s = segs[i];
    if (s.end <= a || s.at >= b || s.shape === 'rest') continue;
    const parts: Seg[] = [];
    if (s.at < a) parts.push({ ...s, end: a });
    parts.push({ at: Math.max(s.at, a), end: Math.min(s.end, b), shape: 'rest' });
    if (s.end > b) parts.push({ ...s, at: b });
    segs.splice(i, 1, ...parts);
  }
  merge(segs);
}

function merge(segs: Seg[]): void {
  for (let i = segs.length - 1; i > 0; i--) {
    const a = segs[i - 1];
    const b = segs[i];
    if (a.shape !== b.shape || !!a.soft !== !!b.soft || !!a.weak !== !!b.weak) continue;
    a.end = b.end;
    segs.splice(i, 1);
  }
}

// Quick consonants (and a tongue too short to see) take the shape of the vowel that follows, or of the one before
// at the end of a phrase, with the jaw half shut; a long run of them keeps its own shape
function coarticulate(segs: Seg[]): void {
  for (const s of segs)
    if (TONGUE.has(s.shape) && s.end - s.at < TONGUE_MS) Object.assign(s, { shape: 'wide', weak: true });
  for (let i = 0; i < segs.length; i++) {
    if (!segs[i].weak) continue;
    let j = i;
    while (j + 1 < segs.length && segs[j + 1].weak) j++;
    if (segs[j].end - segs[i].at < WEAK_MS) {
      const next = segs[j + 1];
      const prev = segs[i - 1];
      const open = (s?: Seg) => s && s.shape !== 'rest' && !STRONG.has(s.shape);
      const to = open(next) ? next : open(prev) ? prev : null;
      if (to) for (let k = i; k <= j; k++) Object.assign(segs[k], { shape: to.shape, soft: true });
    }
    for (let k = i; k <= j; k++) segs[k].weak = false;
    i = j;
  }
  merge(segs);
}

// No shape too short to read: the lips shut, the teeth on the lip and the tongue start earlier, on the sound
// before; a short vowel takes the time it lacks from a vowel beside it (a diphthong keeps its two shapes), or joins it
function hold(segs: Seg[]): void {
  const len = (s: Seg) => s.end - s.at;
  const vowel = (s: Seg) => OPEN.includes(s.shape);
  for (let i = 1; i < segs.length; i++) {
    const s = segs[i];
    const p = segs[i - 1];
    // (and the jaw half shut on a quick consonant between two vowels, which is what makes syllables)
    const need = STRONG.has(s.shape) ? STRONG_MS : TONGUE.has(s.shape) || (s.soft && !p.soft && vowel(p)) ? MIN_MS : 0;
    if (!need || STRONG.has(p.shape) || TONGUE.has(p.shape)) continue;
    const from = Math.max(s.end - need, p.at + (p.shape === 'rest' ? 0 : STRONG.has(s.shape) ? 40 : MIN_MS));
    if (from < s.at) p.end = s.at = from;
  }
  for (let i = 1; i < segs.length - 1; ) {
    const s = segs[i];
    const lacks = MIN_MS - len(s);
    const free = [i + 1, i - 1].filter((k) => vowel(segs[k]));
    if (lacks <= 0 || !vowel(s) || !free.length) {
      i++;
      continue;
    }
    const lender = s.soft ? undefined : free.find((k) => len(segs[k]) - lacks >= MIN_MS);
    if (lender !== undefined) {
      if (lender > i) s.end = segs[lender].at = s.end + lacks;
      else s.at = segs[lender].end = s.at - lacks;
      i++;
      continue;
    }
    // joined to the longer one: a vowel's own shape stays over a consonant's borrowed one, and of two short
    // vowels the more open
    const n = segs[free.reduce((a, b) => (len(segs[b]) > len(segs[a]) ? b : a))];
    const wins = !s.soft && (n.soft || (len(n) < 2 * MIN_MS && OPEN.indexOf(s.shape) < OPEN.indexOf(n.shape)));
    if (wins) Object.assign(n, { shape: s.shape, soft: false });
    if (n.at >= s.end) n.at = s.at;
    else n.end = s.end;
    segs.splice(i, 1);
    merge(segs);
    i = Math.max(1, i - 1);
  }
  for (let i = segs.length - 1; i >= 0; i--) if (segs[i].end <= segs[i].at) segs.splice(i, 1);
}
