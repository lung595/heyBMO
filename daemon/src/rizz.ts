// The rizz gag: asked for the system's updates, complimented, flirted with or told "rizz", BMO now and then (one
// time in five) raises a brow, puts on his rizz face and teases: "T'es en manque hein !". Half the time the model
// writes a cheeky line of its own instead. The dice are rolled here, before the turn, never by the model; what the
// message is about is the model's call, not a word list: on a winning roll only, a note asks it to start its reply
// with <rizz/> when the message is one of those (no cost the other four times in five, and the prompt stays cached).
// A quick command that updates the system needs no model to say so.
import type { Lang } from '../../shared/protocol.ts';
import { clearLang, firstSentence, looksEnglish } from './say-block.ts';

// the line at the start of his reply and in his bubble, in the reply's language, and what he says aloud
export const RIZZ_LINES = { fr: "T'es en manque hein !", en: 'Feeling needy, huh?' };

export const RIZZ_MARK = '<rizz/>';
// what the model is told, after the message (a small model heeds it best there, asked to decide first), on a won
// roll. own: a flirt gets a line of the model's own, marked <rizz own/>; an update always gets his. On Gemma 4 12B,
// with phrasings it had never seen: 25 of 26 right
const ASK =
  '[System note, hidden from the user. First decide: is the message above (a) about updating the PC or checking what is new to install on it as a whole (updates, upgrade, "du nouveau", "maj"; not one app named to install), or (b) a compliment, a flirt, a "bg" or "rizz" for you?';
// Settings › Spoken language (auto: the block's own rules say which)
const SPOKEN_LINE: Record<Lang, string> = { en: ' in English', fr: ' in French', auto: '' };
export const rizzNote = (own: boolean, spoken: Lang = 'en'): string =>
  own
    ? `${ASK} If (a): the very first characters of your reply are ${RIZZ_MARK}. If (b): the very first characters of your reply are <rizz own/>, then the text on your screen starts with one short cheeky line of your own, alone on its first line, in the language of your reply (at most eight words), teasing the user the way "T'es en manque hein !" ("Feeling needy, huh?") does, and your <say> block starts with that line${SPOKEN_LINE[spoken]}. If neither: never write either tag.]`
    : `${ASK} If (a) or (b): the very first characters of your reply are ${RIZZ_MARK}. If neither: never write ${RIZZ_MARK}.]`;

export type RizzRoll = 'line' | 'own' | null;
// one time in five; then half the time his line, half the time the model's own
export const rizzRoll = (rand = Math.random): RizzRoll => (rand() >= 0.2 ? null : rand() < 0.5 ? 'own' : 'line');

// his line's language: the message's words, else the reply language setting
export const rizzLang = (text: string, chatLang: Lang): 'fr' | 'en' =>
  looksEnglish(text) ? 'en' : clearLang(text) === 'fr' || chatLang !== 'en' ? 'fr' : 'en';

const MARK = /<(?:rizz(\s+own)?|(hey))\s*\/?>[ \t]*\n?/gi;
// Takes the mark out of the stream wherever it comes, and the hey gag's <hey/> (hey.ts); a mark cut between two
// chunks is held back until whole
export class RizzMark {
  found = false;
  // <rizz own/>: the line that follows is the model's own
  own = false;
  // <hey/>: the message greets
  hey = false;
  private held = '';
  push(chunk: string): string {
    const s = (this.held + chunk).replace(MARK, (_, own, hey) => {
      if (hey) this.hey = true;
      else {
        this.found = true;
        this.own ||= !!own;
      }
      return '';
    });
    const m = /<(?:r(?:i(?:z(?:z(?:\s+(?:o(?:w(?:n)?)?)?)?(?:\s*\/?)?)?)?)?|h(?:e(?:y(?:\s*\/?)?)?)?)?$/i.exec(s);
    this.held = m ? s.slice(m.index) : '';
    return m ? s.slice(0, m.index) : s;
  }
  end(): string {
    const h = this.held;
    this.held = '';
    return h;
  }
}

// The model's own line once it is whole: the first line of its text, or at the reply's end its first sentence;
// '' when it is too long for a bubble; null: not whole yet
export function ownLine(shown: string, end: boolean): string | null {
  const s = shown.trimStart();
  const nl = s.indexOf('\n');
  const line = nl >= 0 ? s.slice(0, nl) : end ? firstSentence(s) : null;
  if (line === null) return null;
  const l = line.replace(/[*_`#>]/g, '').trim();
  return l.length <= 60 ? l : '';
}
