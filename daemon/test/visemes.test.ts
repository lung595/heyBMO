// Phonemes to mouth shapes, on timings Piper gave for "Beemo is here.", then the studio's rules one by one.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { envelope, MIN_MS, type Phoneme, visemes } from '../src/visemes.ts';

const BEEMO: Phoneme[] = [
  ['^', 0, 0.04],
  ['b', 0.04, 0.0464],
  ['ˈ', 0.0864, 0.0348],
  ['i', 0.1212, 0.0464],
  ['ː', 0.1676, 0.0464],
  ['m', 0.214, 0.0348],
  ['o', 0.2488, 0.0464],
  ['ʊ', 0.2952, 0.0348],
  [' ', 0.33, 0.058],
  ['ɪ', 0.388, 0.0232],
  ['z', 0.4112, 0.0813],
  [' ', 0.4925, 0.0232],
  ['h', 0.5157, 0.0464],
  ['ˈ', 0.5621, 0.058],
  ['ɪ', 0.6201, 0.0697],
  ['ɹ', 0.6898, 0.0697],
  ['.', 0.7595, 0.0464],
  ['$', 0.8059, 0.1],
];

test('a sentence: lips shut on b and m long enough to be seen, o rounds then puckers, rest at both ends', () => {
  assert.deepEqual(visemes(BEEMO), [
    [0, 'rest', 1],
    [20, 'closed', 1],
    [86, 'wide', 1],
    [183, 'closed', 1],
    [249, 'round', 1],
    [309, 'pucker', 1],
    [388, 'wide', 1],
    // the r of "here": a weak consonant, the jaw half shut on the vowel's shape
    [690, 'wide', 0.6],
    [760, 'rest', 1],
  ]);
});

test('shapes go forward and are held; h and a stress mark open for what follows; f and v take their time from the vowel before', () => {
  const v = visemes([
    ['^', 0, 0.04],
    ['h', 0.04, 0.06],
    ['ˈ', 0.1, 0.05],
    ['a', 0.15, 0.1],
    ['f', 0.25, 0.02],
    ['ɪ', 0.27, 0.08],
    ['v', 0.35, 0.07],
    [' ', 0.42, 0.2],
    ['p', 0.62, 0.06],
    ['ɑ', 0.68, 0.1],
    ['!', 0.78, 0.05],
  ]);
  assert.deepEqual(
    v.map((x) => x[1]),
    ['rest', 'open', 'fv', 'wide', 'fv', 'rest', 'closed', 'open', 'rest'],
  );
  assert.equal(v[1][0], 40, 'the h opens the mouth for the a');
  assert.equal(v[2][0], 204, 'a 20 ms f is on for 66 ms, taken from the a');
  for (let i = 1; i < v.length - 1; i++) assert.ok(v[i + 1][0] - v[i][0] >= MIN_MS, JSON.stringify(v[i]));
  // a long word gap closes the mouth, and the lips shut before the p sounds
  assert.deepEqual(v[5], [420, 'rest', 1]);
  assert.deepEqual(v[6], [614, 'closed', 1]);
});

// "the light no"
test('the tongue shows on th, l and n when they last; a quick n is a weak consonant like t', () => {
  const v = visemes([
    ['^', 0, 0.04],
    ['ð', 0.04, 0.07],
    ['ə', 0.11, 0.08],
    [' ', 0.19, 0],
    ['l', 0.19, 0.08],
    ['ˈ', 0.27, 0],
    ['a', 0.27, 0.1],
    ['ɪ', 0.37, 0.08],
    ['t', 0.45, 0.05],
    [' ', 0.5, 0],
    ['n', 0.5, 0.03],
    ['o', 0.53, 0.12],
    ['.', 0.65, 0.1],
  ]);
  assert.deepEqual(v, [
    [0, 'rest', 1],
    [40, 'th', 1],
    [110, 'mid', 1],
    [190, 'tongue', 1],
    [270, 'open', 1],
    [370, 'wide', 1],
    // t and a 30 ms n: the o's shape already, half open
    [450, 'round', 0.6],
    [530, 'round', 1],
    [650, 'rest', 1],
  ]);
});

test('the loudness: a quiet vowel opens less, the mouth rests in a silence the marks missed', () => {
  const said: Phoneme[] = [
    ['^', 0, 0.04],
    ['a', 0.04, 0.2],
    ['ɪ', 0.24, 0.2],
    [' ', 0.44, 0],
    ['o', 0.44, 0.4],
    ['.', 0.84, 0.06],
  ];
  const db = (n: number, d: number) => Array(n).fill(d);
  // loud a, an ɪ 8 dB under it, an o cut by 220 ms of silence
  const env = [...db(4, -60), ...db(20, 0), ...db(20, -8), ...db(8, -3), ...db(22, -60), ...db(10, -2), ...db(6, -60)];
  assert.deepEqual(visemes(said, env), [
    [0, 'rest', 1],
    [40, 'open', 1],
    [240, 'wide', 0.6],
    [440, 'round', 0.85],
    [540, 'rest', 1],
    [720, 'round', 0.9],
    [840, 'rest', 1],
  ]);
});

test('the envelope: dB under the loudest every 10 ms, none for a sound that is all silence', () => {
  const pcm = Buffer.alloc(22050 * 2 * 0.1);
  for (let i = 0; i < 1102; i++) pcm.writeInt16LE(i % 2 ? 8000 : -8000, (1103 + i) * 2);
  assert.deepEqual(envelope(pcm, 22050), [-78, -78, -78, -78, -20, 0, 0, 0, 0]);
  assert.deepEqual(envelope(Buffer.alloc(4410), 22050), []);
});

test('nothing to say: the mouth stays at rest', () => {
  assert.deepEqual(visemes([]), [[0, 'rest', 1]]);
});

// espeak's "ʒə ʁəvjˈɛ̃ dəmˈɛ̃" and the sounds English has not, the tilde of a nasal vowel a character of its own
test('French: ɥ puckers, ɲ shows the tongue, ʁ is a quick consonant, a nasal vowel keeps its shape', () => {
  const at = (...ipa: string[]) =>
    visemes([
      ['^', 0, 0.04],
      ...ipa.map((c, i): Phoneme => [c, 0.04 + i * 0.1, c === '\u{303}' ? 0 : 0.1]),
      ['.', 1, 0.1],
    ])
      .map((k) => k[1])
      .slice(1, -1);
  assert.deepEqual(at('ɥ', 'i'), ['pucker', 'wide']); // huit
  assert.deepEqual(at('a', 'ɲ', 'o'), ['open', 'tongue', 'round']); // agneau
  assert.deepEqual(at('b', 'ɔ', '\u{303}'), ['closed', 'round']); // bon
  assert.deepEqual(at('v', 'ɑ', '\u{303}'), ['fv', 'open']); // vent
  assert.deepEqual(at('v', 'ɛ', '\u{303}'), ['fv', 'mid']); // vin
  assert.deepEqual(at('b', 'œ', '\u{303}'), ['closed', 'round']); // brun
  // a quick ʁ takes the next vowel's shape, the jaw half shut
  const [, r] = visemes([
    ['^', 0, 0.04],
    ['ʁ', 0.04, 0.06],
    ['u', 0.1, 0.1],
    ['.', 0.2, 0.1],
  ]);
  assert.deepEqual(r, [40, 'pucker', 0.6]);
});
