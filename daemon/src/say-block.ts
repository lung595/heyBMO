// What BMO says aloud is not what his screen shows: the model writes a short spoken version first, in English or in
// French (Settings › Spoken language), in a <say mood="…">…</say> block (the mood sets how the expressive voice
// sounds), then the reply in the user's language. This module splits the stream as it comes: the
// block's words go to the voice sentence by sentence, the rest to the screen and the history, never the tags.
// A tag cut between two chunks ("<sa" + "y>") is held back until it is whole; a block anywhere in the reply is
// taken (the model may write it after a tool), and one left open at the end is closed there.
import { frenchNumbers } from './french.ts';

const OPEN = /<say(?:\s[^<>]*)?>/i;
const CLOSE = '</say>';
// The moods the model may put on the block; the expressive voice's exaggeration follows them (speech-expressive.py)
export const SPOKEN_MOODS = ['excited', 'happy', 'sad', 'question', 'proud', 'sleepy', 'neutral'] as const;
export type SpokenMood = (typeof SPOKEN_MOODS)[number];

// The longest end of s that could still grow into tag (case-insensitive): held back until the next chunk
function partialTail(s: string, tag: string): number {
  const low = s.toLowerCase();
  for (let n = Math.min(tag.length - 1, low.length); n > 0; n--) if (tag.startsWith(low.slice(-n))) return n;
  return 0;
}

// The longest end of s that could still grow into an opening tag, attributes and all ("<sa", '<say mood="ex')
function openTail(s: string): number {
  const m = /<(?:s(?:a(?:y(?:\s[^<>]{0,60})?)?)?)?$/i.exec(s);
  return m ? s.length - m.index : 0;
}

function moodOf(tag: string): SpokenMood | undefined {
  const m = /\bmood\s*=\s*["']?([a-z]+)/i.exec(tag)?.[1]?.toLowerCase();
  return SPOKEN_MOODS.find((x) => x === m);
}

export type SayParts = { shown: string; said: string };

export class SayFilter {
  // inside a block now
  inside = false;
  private held = '';
  // a block was opened during this reply, and the mood it said
  found = false;
  mood: SpokenMood | undefined;
  // the screen's text, whole, and the spoken text, whole (both without tags)
  shown = '';
  said = '';
  // the screen's text after a block does not start with the blank lines that followed it
  private afterBlock = true;

  // one chunk of the stream: what is new for the screen and for the voice
  push(chunk: string): SayParts {
    let s = this.held + chunk;
    this.held = '';
    const parts = { shown: '', said: '' };
    while (s) {
      const open = this.inside ? null : OPEN.exec(s);
      const i = this.inside ? s.toLowerCase().indexOf(CLOSE) : (open?.index ?? -1);
      const n = i >= 0 ? 0 : this.inside ? partialTail(s, CLOSE) : openTail(s);
      const text = i >= 0 ? s.slice(0, i) : s.slice(0, s.length - n);
      if (this.inside) parts.said += text;
      else this.show(parts, text);
      if (i < 0) {
        this.held = s.slice(s.length - n);
        break;
      }
      s = s.slice(i + (open ? open[0].length : CLOSE.length));
      this.inside = !this.inside;
      if (open) {
        this.found = true;
        this.mood = moodOf(open[0]);
      } else this.afterBlock = true;
    }
    this.said += parts.said;
    return parts;
  }

  // the end of the reply: what was held back goes where it belongs
  end(): SayParts {
    const parts = { shown: '', said: '' };
    if (this.inside) parts.said = this.held;
    else this.show(parts, this.held);
    this.held = '';
    this.said += parts.said;
    return parts;
  }

  private show(parts: SayParts, text: string): void {
    if (this.afterBlock && /(^|\s)$/.test(this.shown)) text = text.replace(/^\s+/, '');
    if (!text) return;
    this.afterBlock = false;
    parts.shown += text;
    this.shown += text;
  }
}

// A whole text without its blocks: a reply that came in one piece, or the history's copy
export function splitSay(text: string): SayParts {
  const f = new SayFilter();
  f.push(text);
  f.end();
  return { shown: f.shown.trim(), said: f.said.trim() };
}

// Cuts spoken text into sentences as it streams: a sentence is whole once its end mark is followed by a space
// or a line break; flush() gives the rest. With minWords, a shorter sentence waits to go with the next one (short
// sentences are where the expressive voice glitches most). With a smaller firstWords, the first one goes from that
// many words, and over LONG words it goes in two at a comma: the voice starts sooner, the rest is made meanwhile.
// A French and an English sentence never go together: each is said in its own language
export class Sentences {
  private buf = '';
  private short = '';
  private first = true;
  private readonly minWords: number;
  private readonly firstWords: number;
  constructor(minWords = 0, firstWords = minWords) {
    this.minWords = minWords;
    this.firstWords = firstWords;
  }
  push(text: string): string[] {
    return this.join(this.cut(text));
  }
  flush(): string[] {
    const s = this.buf.trim();
    this.buf = '';
    const out = this.join(s ? [s] : []);
    if (this.short) out.push(this.short);
    this.short = '';
    return out;
  }
  private join(list: string[]): string[] {
    const out: string[] = [];
    for (const s of list) {
      const [before, lang] = [clearLang(this.short), clearLang(s)];
      if (before && lang && before !== lang) {
        out.push(this.short);
        this.short = '';
        this.first = false;
      }
      const t = this.short ? `${this.short} ${s}` : s;
      this.short = t.split(/\s+/).length < (this.first ? this.firstWords : this.minWords) ? t : '';
      if (this.short) continue;
      out.push(...(this.first && this.firstWords < this.minWords ? halved(t, this.firstWords) : [t]));
      this.first = false;
    }
    return out;
  }
  private cut(text: string): string[] {
    this.buf += text;
    const out: string[] = [];
    const re = /[.!?…]+["')\]]*\s+|\n+/g;
    let from = 0;
    for (let m = re.exec(this.buf); m; m = re.exec(this.buf)) {
      const s = this.buf.slice(from, m.index + m[0].length).trim();
      if (s) out.push(s);
      from = m.index + m[0].length;
    }
    this.buf = this.buf.slice(from);
    return out;
  }
}

// A first sentence over LONG words in two, at its first comma with min words on each side (else whole): its first
// part is made in half the time. Not a shorter one: its halves are said as two sentences, the pause at the comma as
// long as a full stop's (0.73 s, 0.46 s said whole), for 0.2 s sooner
const LONG = 24;
function halved(s: string, min: number): string[] {
  const w = s.split(/\s+/);
  const i = w.length > LONG ? w.findIndex((x, k) => k + 1 >= min && w.length - k - 1 >= min && x.endsWith(',')) : -1;
  return i < 0 ? [s] : [w.slice(0, i + 1).join(' '), w.slice(i + 1).join(' ')];
}

// Numbers in words, said the way people say them: the model writes most in words already, not the codes,
// addresses and versions it copies ("Livebox-1234", "192.168.1.254"), which the voices misread and the expressive
// voice's check then rejects
export const ONES =
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(
    ' ',
  );
export const TENS = ' ten twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
export function inWords(n: number): string {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : '');
  for (const [v, name] of [
    [1e9, 'billion'],
    [1e6, 'million'],
    [1e3, 'thousand'],
    [100, 'hundred'],
  ] as const)
    if (n >= v) return `${inWords(Math.floor(n / v))} ${name}${n % v ? ` ${inWords(n % v)}` : ''}`;
  return '';
}
const digits = (d: string) => [...d].map((c) => ONES[Number(c)]).join(' ');
export const pair = (n: number): string => (n < 10 ? `oh ${ONES[n]}` : inWords(n));
// four digits in pairs, like a year or a model ("twenty twenty-six", "fifty eighty"); longer than nine: one by one
function number(d: string): string {
  const n = Number(d);
  if (d.length > 9) return digits(d);
  if (d.length !== 4 || n < 1100 || n % 1000 === 0 || (n >= 2000 && n < 2010)) return inWords(n);
  return `${inWords(Math.floor(n / 100))} ${n % 100 ? pair(n % 100) : 'hundred'}`;
}
const IRREGULAR: Record<string, string> = {
  one: 'first',
  two: 'second',
  three: 'third',
  five: 'fifth',
  eight: 'eighth',
  nine: 'ninth',
  twelve: 'twelfth',
};
const ordinal = (n: number) =>
  inWords(n).replace(/[a-z]+$/, (w) => IRREGULAR[w] ?? (w.endsWith('y') ? `${w.slice(0, -1)}ieth` : `${w}th`));

export function spokenNumbers(text: string): string {
  return text
    .replace(/\b\d+(?:\.\d+){2,}\b/g, (m) => m.split('.').map(digits).join(' dot ')) // 192.168.1.254
    .replace(/\b(\d{1,2}):(\d{2})\b/g, (_, h, m) => `${inWords(+h)} ${m === '00' ? "o'clock" : pair(+m)}`)
    .replace(/(\d)\s?%/g, '$1 percent')
    .replace(/\b(\d+)(?:st|nd|rd|th)\b/gi, (_, n) => ordinal(+n))
    .replace(/\b\d{1,3}(?:,\d{3})+\b/g, (m) => m.replaceAll(',', ''))
    .replace(/\b(\d+)\.(\d+)([A-Za-z]*)/g, (_, a, b, w) => `${number(a)} point ${digits(b)}${w ? ` ${w}` : ''}`)
    .replace(/\b([A-Za-z]+)-?(\d+)\b/g, (_, w, d) => `${w} ${d.length > 2 ? digits(d) : inWords(+d)}`) // a code: wlan0, Livebox-1234
    .replace(/\b(\d+)([A-Za-z]+)\b/g, (_, d, w) => `${number(d)} ${w}`) // 5G, 10GB
    .replace(/\d+/g, number);
}

// Text as the voices should read it: no markdown, no code ticks, no emoji or links, his name as it sounds in the
// sentence's language (espeak spells B-M-O otherwise), and numbers in words
export function speakable(text: string, lang: SpokenLang = 'en'): string {
  const fr = lang === 'fr';
  const name = fr ? 'Bimo' : 'Beemo';
  const bare = text.replace(/https?:\/\/\S+/g, fr ? 'le lien' : 'the link');
  return (fr ? frenchNumbers(bare) : spokenNumbers(bare))
    .replace(/[`*_#>|~«»]/g, '')
    .replace(/\p{Extended_Pictographic}|\u{FE0F}|\u{200D}/gu, '')
    .replace(/\b(hey)\s*BMO\b/gi, `$1 ${name}`)
    .replace(/\bB\.?M\.?O\b/gi, name)
    .replace(/\s+/g, ' ')
    .trim();
}

// The language of a sentence, from its small words. The words both languages use ("a", "on", "me", "plus") say nothing
export type SpokenLang = 'fr' | 'en';
const wordSet = (s: string) => new Set(s.split(' '));
const EN_WORDS = wordSet(
  "the is are you your to and it of i in what this that with for my we he she they not be was have has do now can will at from here there it's i'm you're don't let's all yes",
);
const FR_WORDS = wordSet(
  'le la les est et tu vous nous de un une je ton mon ma ça pas en du des au aux pour va mis il elle sur dans avec que qui ne se ce cette ou où oui non mais très bien sont suis merci voilà quel quelle bonne toi',
);
const ELISION = /^(?:[cdjlmnst]|qu)'\p{L}/u; // c'est, l'heure, j'ai
const ACCENT = /[àâçéèêëîïôûùœ]/i;
function count(text: string): { en: number; fr: number } {
  const n = { en: 0, fr: 0 };
  for (const w of text
    .toLowerCase()
    .replaceAll('’', "'")
    .match(/[\p{L}']+/gu) ?? []) {
    if (EN_WORDS.has(w)) n.en++;
    else if (FR_WORDS.has(w) || ELISION.test(w)) n.fr++;
  }
  return n;
}
// a title, whose words say nothing of the sentence's: in quotes, or a run of capitals after the first word ("BMO lance
// The Dark Side of the Moon !")
const TITLE = /["“«][^"”»]*["”»]|(?<=\S\s+)\p{Lu}[\p{L}'’]*(?:\s+(?:\p{Ll}{1,3}\s+){0,3}\p{Lu}[\p{L}'’]*)+/gu;
// null: nothing in it tells ("Okay!", "Pause.")
export function clearLang(text: string): SpokenLang | null {
  const { en, fr } = count(text.replace(TITLE, ''));
  if (fr > en || (fr === en && ACCENT.test(text))) return 'fr';
  return en > fr ? 'en' : null;
}

// A rough guess that a whole reply is English: its small words clearly outnumber the French ones, and no accent shows
export function looksEnglish(text: string): boolean {
  const { en, fr } = count(text);
  return !ACCENT.test(text) && en >= 2 && en > 2 * fr;
}

// The first whole sentence of a text, '' when there is none
export const firstSentence = (s: string): string => new Sentences().push(`${s} `)[0] ?? '';

// (la, de, un, que are Spanish or Italian too)
const ONLY_FRENCH = /(?:^|\s)(?:est|les|des|du|une|et|je|tu|vous|pas|pour|(?:[cdjlnst]|qu)['’]\p{L}+)(?=\s)/iu;
// The model forgot the block: say nothing, unless the reply is English, or French when he speaks it, and starts with a
// short sentence, which is then said alone (a long reply would not be BMO's short spoken version)
export function fallbackLine(shown: string, french = false): string {
  const fr = french && clearLang(shown) === 'fr' && ONLY_FRENCH.test(shown);
  if (!fr && !looksEnglish(shown)) return '';
  const first = firstSentence(shown.replace(/`[^`]*`/g, fr ? 'ça' : 'this'));
  return first.length <= 120 ? first : '';
}
