// The hey gag: in the Spider-Verse look (the face comes with its HEY! comic panel), a greeting now and then gets BMO's
// hey face. The dice are rolled here, before the turn, never by the model: one time in five, never two messages in a
// row. What a greeting is, is the model's call, as for the rizz gag (rizz.ts), not a word list: on a won roll only, a
// note asks it to start its reply with <hey/> when the message greets, in any language and anywhere in it ("bonsoir",
// "salut BMO ça va", "wesh", "good morning"). A message that is nothing but a plain greeting needs no model at all.

// nothing but salut, hey, bonjour, hello, coucou, yo or hi, maybe then bmo, with any punctuation around
const BARE =
  /^(?:salut|hey|bonjour|hello|coucou|yo|hi)(?![\p{L}\p{N}])[\s\p{P}\p{S}]*(?:bmo(?![\p{L}\p{N}])[\s\p{P}\p{S}]*)?$/iu;

export const HEY_MARK = '<hey/>';
// what the model is told, after the message, on a won roll (with the rizz gag's note too when its roll won as well)
export const HEY_NOTE = `[System note, hidden from the user. First decide: does the message above greet you, in any language or wording, wherever it comes in the message (hello, bonsoir, coucou, wesh, good morning, "salut BMO ça va", "hello there")? If so: your reply starts with ${HEY_MARK} (before any other mark), then answer as usual. If not: never write ${HEY_MARK}.]`;

// null: no gag this time (not that look, the previous message got it, or the roll lost); bare: the message is nothing
// but a greeting, the face plays and the daemon answers 'hey' itself; ask: the model says whether it greets (HEY_NOTE)
export type HeyRoll = 'bare' | 'ask' | null;
export function heyRoll(text: string, look: unknown, last: boolean, rand = Math.random): HeyRoll {
  if (look !== 'spiderverse' || last || rand() >= 0.2) return null;
  return BARE.test(text.trim()) ? 'bare' : 'ask';
}
