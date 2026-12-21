// The briefs (Settings › Briefs), in ~/.config/heybmo/briefs.json (0600): presets the user makes, each with its
// sources (on or off, in order) and what starts it: phrases and a short command said whole in the chat (matched
// before the quick commands), `/brief [name]`, the first unlock of the day after an hour, a time on some days. The
// daemon gathers the sources on and the brain writes one short brief from them (daemon/src/brief.ts).
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { savePrivate } from './trust.ts';

// A phrase or command that is one of BMO's own quick commands (daemon/src/quick.ts), refused: the brief would take it
// over. clash: that command (daemon/src/brief.ts checkBriefs)
export type Refused = { brief: string; phrase: string; clash: string };

export const BRIEF_SOURCES = ['weather', 'agenda', 'notifications'] as const;
export type BriefSource = (typeof BRIEF_SOURCES)[number];
export type Brief = {
  id: string;
  name: string;
  sources: { key: BriefSource; on: boolean }[];
  phrases: string[];
  // "" none; else said whole ("!b")
  command: string;
  // the first unlock of the day, after this hour
  unlock: { on: boolean; after: string };
  // a time of day, on these days (1 Monday … 7 Sunday)
  at: { on: boolean; time: string; days: number[] };
};

// The shipped preset: its phrases and /brief start it; the command, the unlock and the time wait for the user
export const defaultBriefs = (): Brief[] => [
  {
    id: 'brief',
    name: 'Brief',
    sources: BRIEF_SOURCES.map((key) => ({ key, on: true })),
    phrases: ['quoi de neuf', 'mon brief', 'brief du matin', "what's new", 'my brief', 'morning brief'],
    command: '',
    unlock: { on: false, after: '06:00' },
    at: { on: false, time: '07:30', days: [1, 2, 3, 4, 5] },
  },
];

export const briefsFile = (): string =>
  join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'heybmo', 'briefs.json');

const HOUR = /^([01]\d|2[0-3]):[0-5]\d$/;
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
type Raw = Record<string, unknown>;

// One preset as the page or the file gave it, every value checked; null when it has no name
export function cleanBrief(v: unknown): Brief | null {
  if (!v || typeof v !== 'object') return null;
  const j = v as Raw;
  const name = text(j.name, 40);
  if (!name) return null;
  const id = text(j.id, 40).replace(/[^\w-]/g, '') || name.toLowerCase().replace(/[^\w]+/g, '-');
  const given = Array.isArray(j.sources) ? (j.sources as Raw[]) : [];
  const sources: Brief['sources'] = [];
  for (const s of given)
    if (BRIEF_SOURCES.includes(s?.key as BriefSource) && !sources.some((x) => x.key === s.key))
      sources.push({ key: s.key as BriefSource, on: s.on === true });
  for (const key of BRIEF_SOURCES) if (!sources.some((x) => x.key === key)) sources.push({ key, on: false });
  const phrases = (Array.isArray(j.phrases) ? j.phrases : [])
    .map((p) => text(p, 60))
    .filter((p) => p)
    .slice(0, 12);
  const u = (j.unlock ?? {}) as Raw;
  const a = (j.at ?? {}) as Raw;
  const days = (Array.isArray(a.days) ? a.days : []).filter(
    (d): d is number => Number.isInteger(d) && d >= 1 && d <= 7,
  );
  return {
    id,
    name,
    sources,
    phrases,
    command: text(j.command, 12),
    unlock: { on: u.on === true, after: HOUR.test(String(u.after)) ? String(u.after) : '06:00' },
    at: { on: a.on === true, time: HOUR.test(String(a.time)) ? String(a.time) : '07:30', days: [...new Set(days)] },
  };
}

// No file: the shipped preset; a file the user emptied: none
export function loadBriefs(file = briefsFile()): Brief[] {
  let j: unknown;
  try {
    j = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return defaultBriefs();
  }
  if (!Array.isArray(j)) return defaultBriefs();
  const out: Brief[] = [];
  for (const v of j.slice(0, 12)) {
    const b = cleanBrief(v);
    if (b && !out.some((x) => x.id === b.id)) out.push(b);
  }
  return out;
}

export const saveBriefs = (b: Brief[], file = briefsFile()): void => savePrivate(file, b);

// What was said, as a phrase is compared: lower case, one space, no "BMO," before it, no end punctuation
export const said = (t: string): string =>
  t
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:hey )?bmo[ ,!]+/, '')
    .replace(/[\s?!.…]+$/, '');

// The preset a message starts, said whole: `/brief` (the first), `/brief <name>`, a command or a phrase
export function matchBrief(message: string, briefs: Brief[]): Brief | null {
  const m = said(message);
  const slash = m.match(/^\/brief(?: (.+))?$/);
  if (slash)
    return slash[1]
      ? (briefs.find((b) => said(b.name) === slash[1] || b.id === slash[1]) ?? null)
      : (briefs[0] ?? null);
  return briefs.find((b) => (b.command && said(b.command) === m) || b.phrases.some((p) => said(p) === m)) ?? null;
}
