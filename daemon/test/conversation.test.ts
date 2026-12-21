// The conversation with a fake claude and a fake clock: the 10-minute rule (across restarts too), clear, delete
// and what it makes the model forget, a reply cut short.

import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ServerEvent } from '../../shared/protocol.ts';
import { defaultTrust, saveTrust } from '../../shared/trust.ts';
import { Approvals } from '../src/approvals.ts';
import { Conversation } from '../src/conversation.ts';
import { loadHistory } from '../src/history.ts';
import { ClaudeCliBrain, type ClaudeSaved, type CliFactory } from '../src/providers/claude-cli.ts';
import type { Brains } from '../src/providers/hub.ts';
import type { SessionHandlers } from '../src/session.ts';

const MIN = 60 * 1000;

// a voice that says nothing
const silent = { warm() {}, begin: () => 'u', add() {}, end() {}, line() {}, stop() {}, close() {}, setEngine() {} };

// the brains, as the conversation sees them: the claude CLI only, on the subscription's first model
function fakeBrains(saved: Record<string, unknown>, cli: CliFactory): Brains {
  let brain: ClaudeCliBrain | null = null;
  const settings = {
    provider: 'claude',
    model: 'claude-opus-5-5',
    pins: [],
    failover: { on: false, chain: [] },
    speed: {
      quick: false,
      profile: true,
      routing: { on: false, small: { provider: 'claude', model: 'claude-haiku-5-5' } },
    },
  };
  const make = () => {
    brain ??= new ClaudeCliBrain((saved.claude ?? null) as Partial<ClaudeSaved> | null, 'mcp', cli);
    return brain;
  };
  return {
    settings,
    current: () => ({ provider: settings.provider, model: settings.model }),
    select: (p: string, model: string) => {
      Object.assign(settings, { provider: p, model });
      return true;
    },
    ready: () => true,
    info: () => ({ tools: true, vision: true, window: 0 }),
    tools: async () => false,
    vision: () => true,
    price: () => null,
    window: () => 0,
    menu: () => [],
    providers: () => [],
    overrides: () => ({}),
    brain: make,
    snapshot: () => (brain ? { ...saved, claude: brain.snapshot() } : saved),
    reset: () => {
      saved = {};
      brain?.reset();
    },
    close: () => brain?.close(),
    // a bmo-pc tool the daemon calls itself (a quick command, a brief): its name back
    call: async (tool: string) => ({ ok: true, text: `<${tool} answer>` }),
  } as unknown as Brains;
}

// a turn's queue runs on: the promises and timers of this moment settle
const tick = () => new Promise((r) => setTimeout(r, 5));

// a conversation on `file`, its clock at `clock.t`; each claude start is kept with its session arguments
function open(file: string, clock: { t: number }, saved: Awaited<ReturnType<typeof loadHistory>> = null) {
  const evs: ServerEvent[] = [];
  const starts: string[][] = [];
  const writes: unknown[] = [];
  let on!: SessionHandlers;
  let running = false;
  const conv = new Conversation(saved, {
    broadcast: (e) => evs.push(e),
    approvals: new Approvals(() => {}),
    speaker: silent,
    touch: () => {},
    historyFile: file,
    now: () => clock.t,
    brains: fakeBrains(Conversation.savedBrains(saved), (args, h) => {
      on = h;
      return {
        write: (m: unknown) => {
          writes.push(m);
          if (running) return;
          running = true;
          const a = args();
          const i = a.findIndex((x) => x === '--session-id' || x === '--resume');
          starts.push(a.slice(i, i + 2));
        },
        stop: () => {
          running = false;
        },
      };
    }),
  });
  const reply = async (text: string) => {
    on.delta(text);
    on.result({
      isError: false,
      status: 0,
      error: '',
      result: text,
      cost: 0.01,
      tokensIn: 1,
      tokensOut: 1,
      contextWindow: 0,
    });
    await tick();
  };
  const say = async (text: string) => {
    conv.say(text);
    await tick();
    clock.t += 1000;
  };
  const saved_ = async () => {
    await tick();
    await conv.flush();
    return JSON.parse(await readFile(file, 'utf8'));
  };
  return { conv, evs, starts, writes, reply, say, saved: saved_, on: () => on };
}

const tmp = async () => join(await mkdtemp(join(tmpdir(), 'bmo-c-')), 'history.json');

test('within 10 minutes BMO resumes; later a new conversation starts, the old exchanges stay', async () => {
  const f = await tmp();
  const clock = { t: 1_000_000 };
  let c = open(f, clock);
  await c.say('un');
  await c.reply('r1');
  clock.t += 9 * MIN;
  await c.say('deux');
  await c.reply('r2');
  // the same session: claude ran once
  assert.equal(c.starts.length, 1);
  assert.equal(c.starts[0][0], '--session-id');
  const first = c.starts[0][1];
  // 10 minutes idle while the daemon runs: a new session
  clock.t += 10 * MIN;
  await c.say('trois');
  await c.reply('r3');
  assert.equal(c.starts.length, 2);
  assert.equal(c.starts[1][0], '--session-id');
  assert.notEqual(c.starts[1][1], first);
  const users = (await c.saved()).history.filter((m: { role: string }) => m.role === 'user');
  assert.deepEqual(
    users.map((m: { text: string }) => m.text),
    ['un', 'deux', 'trois'],
  );
  // the conversation's id on each question: the same for the first two, another one for the third
  assert.equal(users[1].session, users[0].session);
  assert.notEqual(users[2].session, users[0].session);
  const second = c.starts[1][1];

  // a restart (daemon, DMS, reboot) 9 minutes later: the file's clock says resume
  await c.conv.close();
  clock.t += 9 * MIN;
  c = open(f, clock, await loadHistory(f));
  assert.equal((c.conv.welcome()[0] as { messages: unknown[] }).messages.length, 6);
  await c.say('quatre');
  assert.deepEqual(c.starts[0], ['--resume', second]);
  await c.reply('r4');
  // a restart 10 minutes later: a new conversation
  await c.conv.close();
  clock.t += 10 * MIN;
  c = open(f, clock, await loadHistory(f));
  await c.say('cinq');
  assert.equal(c.starts[0][0], '--session-id');
  assert.notEqual(c.starts[0][1], second);
  const u = c.evs.find((e) => e.type === 'user') as { session: string };
  assert.notEqual(u.session, users[2].session);
});

test('clear: everything goes, from the file at once, and the next message starts a new session', async () => {
  const f = await tmp();
  const clock = { t: 1_000_000 };
  const c = open(f, clock);
  await c.say('un');
  await c.reply('r1');
  await c.conv.clear();
  const s = await c.saved();
  assert.deepEqual([s.history, s.turns], [[], 0]);
  assert.deepEqual(c.evs.at(-1), { type: 'history', messages: [] });
  await c.say('deux');
  assert.equal(c.starts.length, 2);
  assert.equal(c.starts[1][0], '--session-id');
  assert.notEqual(c.starts[1][1], c.starts[0][1]);
});

test('new: the timeline stays, the next message starts a new session, even said during a reply', async () => {
  const f = await tmp();
  const clock = { t: 1_000_000 };
  const c = open(f, clock);
  await c.say('un');
  await c.reply('r1');
  await c.conv.startNew();
  assert.equal((await c.saved()).forget, true);
  await c.say('deux');
  // asked during the reply: that reply ends in its own conversation
  await c.conv.startNew();
  await c.reply('r2');
  await c.say('trois');
  await c.reply('r3');
  assert.equal(c.starts.length, 3);
  assert.ok(c.starts.every((s) => s[0] === '--session-id'));
  const users = (await c.saved()).history.filter((m: { role: string }) => m.role === 'user');
  assert.deepEqual(
    users.map((m: { text: string }) => m.text),
    ['un', 'deux', 'trois'],
  );
  assert.equal(new Set(users.map((m: { session: string }) => m.session)).size, 3);
  const r2 = (await c.saved()).history.find((m: { text: string }) => m.text === 'r2');
  assert.ok(r2);
});

test('delete: one exchange from the file at once; one of the current session makes the next message start anew', async () => {
  const f = await tmp();
  const clock = { t: 1_000_000 };
  const c = open(f, clock);
  await c.say('old');
  await c.reply('r-old');
  clock.t += 20 * MIN;
  await c.say('a');
  await c.reply('ra');
  await c.say('b');
  await c.reply('rb');
  const ats = (await c.saved()).history
    .filter((m: { role: string }) => m.role === 'user')
    .map((m: { at: number }) => m.at);
  const current = c.starts[1][1];
  // an exchange of an older conversation: the session BMO resumes never had it
  await c.conv.delete(ats[0]);
  assert.deepEqual(c.evs.at(-1), { type: 'deleted', at: ats[0], busy: false });
  assert.deepEqual(
    (await c.saved()).history.map((m: { text: string }) => m.text),
    ['a', 'ra', 'b', 'rb'],
  );
  await c.say('c');
  await c.reply('rc');
  assert.equal(c.starts.length, 2);
  // an exchange of the current one: claude cannot forget it, so the next message starts a new session
  await c.conv.delete(ats[1]);
  assert.deepEqual(
    (await c.saved()).history.map((m: { text: string }) => m.text),
    ['b', 'rb', 'c', 'rc'],
  );
  assert.equal((await c.saved()).forget, true);
  await c.conv.delete(12345); // nothing there: nothing happens
  await c.say('d');
  assert.equal(c.starts.length, 3);
  assert.equal(c.starts[2][0], '--session-id');
  assert.notEqual(c.starts[2][1], current);
  // the reply still streaming for the exchange deleted: it stops
  c.on().delta('so ');
  const at = (c.evs.findLast((e) => e.type === 'user') as { at: number }).at;
  await c.conv.delete(at);
  assert.deepEqual(c.evs.at(-1), { type: 'deleted', at, busy: false });
  const s = await c.saved();
  assert.equal(s.reply, undefined);
  assert.equal(s.forget, true);
  assert.deepEqual(
    s.history.map((m: { text: string }) => m.text),
    ['b', 'rb', 'c', 'rc'],
  );
});

test('a reply cut short is kept: the daemon stopped mid-reply, or claude died', async () => {
  const f = await tmp();
  const clock = { t: 1_000_000 };
  let c = open(f, clock);
  await c.say('raconte');
  c.on().delta('il était ');
  // the daemon quits mid-reply (SIGTERM, idle): the words so far are written
  await c.conv.close();
  const back = (await loadHistory(f))!;
  assert.deepEqual(back.history.at(-1), {
    role: 'bmo',
    text: 'il était',
    at: back.history.at(-1)!.at,
    cmds: [],
    interrupted: true,
  });
  // claude may have kept the question: the next message tries to resume it
  assert.equal(back.turns, 1);
  c = open(f, clock, back);
  await c.say('encore');
  assert.equal(c.starts[0][0], '--resume');
  c.on().delta('une ');
  c.on().exit('claude quit (1)');
  // written within half a second
  for (let i = 0; i < 200 && (await loadHistory(f))?.history.at(-1)?.text !== 'une'; i++)
    await new Promise((r) => setTimeout(r, 25));
  const h2 = (await loadHistory(f))!.history;
  assert.deepEqual([h2.at(-1)!.text, h2.at(-1)!.interrupted], ['une', true]);
  assert.deepEqual(c.evs.at(-1), { type: 'error', message: 'claude quit (1)', fix: 'settings' });
});

test('a set during a reply waits for its end; one that changes nothing is ignored', async () => {
  const f = await tmp();
  const clock = { t: 1_000_000 };
  const c = open(f, clock);
  c.conv.set({ model: 'claude-opus-5-5', fast: false, chatLang: 'fr' });
  assert.equal(c.evs.filter((e) => e.type === 'config').length, 0);
  await c.say('un');
  c.on().delta('mot ');
  c.conv.set({ model: 'claude-haiku-5-5' });
  assert.deepEqual(
    c.evs.filter((e) => e.type === 'error' || e.type === 'config'),
    [],
  );
  await c.reply('fin');
  const cf = c.evs.at(-1) as { type: string; model: string };
  assert.deepEqual([cf.type, cf.model], ['config', 'claude-haiku-5-5']);
});

test('a reply stopped before claude got the message: nothing is sent and the turn ends', {
  timeout: 5000,
}, async () => {
  const written: string[] = [];
  const brain = new ClaudeCliBrain(null, 'mcp', () => ({ write: (l: string) => written.push(l), stop() {} }));
  const stop = new AbortController();
  stop.abort();
  const turn = {
    at: 1,
    model: 'm',
    text: 'hi',
    pictures: [],
    instructions: '',
    tools: false,
    fast: false,
    carry: null,
  };
  const end = await brain.run({ ...turn, signal: stop.signal }, { delta() {}, tool() {}, toolEnd() {} });
  assert.equal(end.text, '');
  assert.deepEqual(written, []);
});

test('a [BMO did: …] line the brain writes itself is never shown nor kept, even cut across deltas', async () => {
  const f = await tmp();
  const c = open(f, { t: 1_000_000 });
  await c.say('fais le regard');
  c.on().delta('[BMO di');
  c.on().delta('d: rizz]\n\nVoilà, un regard.\n[1] reste');
  c.on().delta('\n[BMO did: bmo_act {"move":"wave"} → ok]');
  c.on().result({
    isError: false,
    status: 0,
    error: '',
    result: '',
    cost: 0,
    tokensIn: 1,
    tokensOut: 1,
    contextWindow: 0,
  });
  await tick();
  const shown = c.evs
    .filter((e) => e.type === 'delta')
    .map((e) => (e as { text: string }).text)
    .join('');
  assert.equal(shown, 'Voilà, un regard.\n[1] reste\n');
  const done = c.evs.find((e) => e.type === 'done') as { text: string };
  assert.equal(done.text, 'Voilà, un regard.\n[1] reste');
  const kept = (await c.saved()).history.find((m: { role: string }) => m.role === 'bmo');
  assert.equal(kept.text, 'Voilà, un regard.\n[1] reste');
});

test('Settings › Approvals changed between two messages: the brain is told, so an earlier refusal does not stick', async () => {
  const f = await tmp();
  const was = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = f;
  try {
    saveTrust({ ...defaultTrust(), web: 'off' });
    const c = open(f, { t: 1_000_000 });
    await c.say('cherche les notes de niri');
    assert.doesNotMatch(JSON.stringify(c.writes.at(-1)), /Approvals changed/);
    await c.reply('Le web est désactivé.');
    saveTrust({ ...defaultTrust(), web: 'allowed' });
    await c.say('cherche les notes de niri');
    assert.match(
      JSON.stringify(c.writes.at(-1)),
      /Settings › Approvals changed since the last message: web is now allowed/,
    );
    await c.reply('ok');
    // nothing changed since: no note
    await c.say('merci');
    assert.doesNotMatch(JSON.stringify(c.writes.at(-1)), /Approvals changed/);
  } finally {
    if (was === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = was;
  }
});

test('a message from the bmo terminal tells the brain its folder; the history keeps only the words', async () => {
  const f = await tmp();
  const c = open(f, { t: 1_000_000 });
  c.conv.say('liste les fichiers', [], undefined, false, false, '/home/me/projet');
  await tick();
  assert.match(JSON.stringify(c.writes.at(-1)), /Written in a terminal in \/home\/me\/projet: run commands there/);
  await c.reply('ok');
  await c.say('et maintenant');
  assert.doesNotMatch(JSON.stringify(c.writes.at(-1)), /Written in a terminal/);
  const users = (await c.saved()).history.filter((m: { role: string }) => m.role === 'user');
  assert.equal(users[0].text, 'liste les fichiers');
});

test("a brief's phrase: the daemon gathers its sources and the brain writes it from them; the chat keeps the words", async () => {
  const f = await tmp();
  const was = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = f;
  try {
    const c = open(f, { t: 1_000_000 });
    await c.say('Quoi de neuf ?');
    const sent = JSON.parse(String(c.writes.at(-1))).message.content as string;
    assert.match(sent, /\(Brief "Brief": the user asked for it with "Quoi de neuf \?"/);
    assert.match(
      sent,
      /## Weather\n<weather answer>\n\n## Agenda\n<agenda answer>\n\n## Notifications\n<notifications answer>/,
    );
    const rows = c.evs.filter((e) => e.type === 'tool').map((e) => (e as { name: string }).name);
    assert.deepEqual(rows.sort(), ['agenda', 'notifications', 'weather']);
    await c.reply('Il fait 7 °C.');
    const users = (await c.saved()).history.filter((m: { role: string }) => m.role === 'user');
    assert.equal(users.at(-1).text, 'Quoi de neuf ?');
    // not a brief: the message goes as it is
    await c.say('quoi de neuf dans niri');
    assert.doesNotMatch(JSON.stringify(c.writes.at(-1)), /## Weather/);
  } finally {
    if (was === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = was;
  }
});
