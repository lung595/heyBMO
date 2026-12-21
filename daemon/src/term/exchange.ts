// The conversation as the terminal holds it: one exchange per question, built from the daemon's history and its
// live events (the reply's words, each tool and command with its outcome, the numbers), and the cards an
// exchange shows. The internal [BMO did: …] line is never part of a reply here either (action-log.ts drops it at
// the daemon; an older history may still hold one).

import { TOPICS } from '../../../qml/chat/exchanges.mjs';
import type { Cmd, Message, Stats } from '../../../shared/protocol.ts';
import { dropDid } from '../action-log.ts';

export type Tool = { id?: string; name: string; input?: string; ok?: boolean };
export type Ex = {
  at: number;
  ask: string;
  reply: string;
  tools: Tool[];
  cmds: Cmd[];
  stats?: Stats;
  by: string;
  interrupted: boolean;
  session: string;
  // the reply is coming
  live: boolean;
  error?: { message: string; fix?: string };
  // when each command started and ended (ms), measured here
  times: Record<string, { start: number; end?: number }>;
};

// The tools behind a command's card (their card is the command's)
const ASKED = ['run_shell', 'read_file', 'write_file'];
const CATEGORY: Record<string, string> = {
  clipboard: 'clipboard',
  notifications: 'notifications',
  list_windows: 'windows',
  focus_window: 'windows',
  move_window: 'windows',
  screenshot: 'windows',
  system_info: 'systemRead',
  notes: 'notes',
  web_search: 'web',
  web_read: 'web',
  weather: 'systemRead',
  agenda: 'agenda',
};
export const toolName = (n: string): string => n.replace(/^mcp__.+?__/, '');

export const newEx = (at: number, ask: string, session = ''): Ex => ({
  at,
  ask,
  reply: '',
  tools: [],
  cmds: [],
  by: '',
  interrupted: false,
  session,
  live: false,
  times: {},
});

// The daemon's history as exchanges; a reply still streaming fills the last one
export function fromHistory(messages: Message[], busy = false, reply = '', cmds: Cmd[] = []): Ex[] {
  const list: Ex[] = [];
  for (const m of messages) {
    if (m.role === 'user') {
      const e = newEx(m.at, m.text, m.session ?? '');
      e.tools = m.did?.length
        ? m.did.map((t) => ({ ...t, name: toolName(t.name) }))
        : (m.tools ?? []).map((name) => ({ name: toolName(name), ok: true }));
      list.push(e);
    } else {
      const e = list.at(-1);
      if (!e) continue;
      e.reply = dropDid(m.text).trim();
      e.stats = m.stats;
      e.cmds = m.cmds ?? [];
      e.by = m.by ?? '';
      e.interrupted = !!m.interrupted;
    }
  }
  const last = list.at(-1);
  if (busy && last) Object.assign(last, { reply: reply, cmds, live: true });
  return list;
}

// A command changed (asked, running, done): kept with its output so far and its times
export function withCmd(e: Ex, cmd: Omit<Cmd, 'out'>, now = Date.now()): void {
  const i = e.cmds.findIndex((c) => c.id === cmd.id);
  const old = i < 0 ? { out: '' } : e.cmds[i];
  e.cmds[i < 0 ? e.cmds.length : i] = { ...old, ...cmd } as Cmd;
  e.times[cmd.id] ??= { start: now };
  const t = e.times[cmd.id];
  if (cmd.state === 'running' && i >= 0 && e.cmds[i].state !== 'running') t.start = now;
  if (cmd.state === 'done' || cmd.state === 'denied') t.end ??= now;
}
export function withOutput(e: Ex, id: string, text: string): void {
  const c = e.cmds.find((x) => x.id === id);
  if (c) c.out = (c.out + text).slice(-20000);
}

export type Card =
  { key: string; kind: 'cmd'; cmd: Cmd; ms?: number; running: number } | { key: string; kind: 'tool'; tool: Tool };

// The cards of an exchange, in order: the commands with their state, and every other tool call
export function cardsOf(e: Ex, now = Date.now()): Card[] {
  const covered = (t: Tool) =>
    e.cmds.length > 0 && (ASKED.includes(t.name) || e.cmds.some((c) => c.kind && c.kind === CATEGORY[t.name]));
  const tools: Card[] = e.tools.filter((t) => !covered(t)).map((t, i) => ({ key: `t${i}`, kind: 'tool', tool: t }));
  const cmds: Card[] = e.cmds.map((c) => {
    const t = e.times[c.id];
    return {
      key: c.id,
      kind: 'cmd',
      cmd: c,
      ...(t?.end !== undefined ? { ms: t.end - t.start } : {}),
      running: t && c.state === 'running' ? now - t.start : 0,
    };
  });
  return [...tools, ...cmds];
}

// The main argument of a tool's input: its first text value ("backflip"), else the input itself
export function mainArg(input?: string): string {
  if (!input) return '';
  try {
    const v = JSON.parse(input);
    if (typeof v === 'string') return v;
    const first = Object.values(v ?? {}).find((x) => typeof x === 'string' || typeof x === 'number');
    return first === undefined ? input : String(first);
  } catch {
    return input;
  }
}

// What you asked, oldest first, each once in a row (↑ walks back through it)
export const asked = (list: Ex[]): string[] => list.map((e) => e.ask).filter((a, i, l) => a && a !== l[i - 1]);

// The exchange's word for the panel's top edge (the Island's rail): its first tool's, else its first three words
export function topicOf(e: Ex): string {
  const t = (TOPICS as Record<string, string[]>)[e.tools[0]?.name ?? '']?.[1];
  return t ?? e.ask.split(/\s+/).slice(0, 3).join(' ');
}
