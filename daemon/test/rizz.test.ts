// The rizz gag: the one-in-five roll in code, the note only on a won roll, the model's <rizz/> mark that says the
// message is one for it (taken out of the stream), his line at the start of the reply or the model's own, and an
// update run by a quick command.
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ServerEvent } from '../../shared/protocol.ts';
import { Approvals } from '../src/approvals.ts';
import { Conversation } from '../src/conversation.ts';
import type { Brains } from '../src/providers/hub.ts';
import { ownLine, RIZZ_LINES, RizzMark, rizzLang, rizzNote, rizzRoll } from '../src/rizz.ts';

// a seeded generator, so the roll's count is the same at every run
function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

const dice =
  (...r: number[]) =>
  () =>
    r.shift() ?? 0.9;

test("rizz: one time in five, rolled in code; then half his line, half the model's own", () => {
  assert.equal(
    rizzRoll(() => 0.2),
    null,
  );
  assert.equal(rizzRoll(dice(0.1, 0.6)), 'line');
  assert.equal(rizzRoll(dice(0.1, 0.4)), 'own');
  const rand = mulberry32(42);
  let n = 0;
  for (let i = 0; i < 10000; i++) if (rizzRoll(rand)) n++;
  // 2000 expected, sigma 40
  assert.ok(n > 1880 && n < 2120, String(n));
});

test("rizz: his line in the message's language, else the setting's", () => {
  assert.equal(rizzLang('fais les mises à jour', 'auto'), 'fr');
  assert.equal(rizzLang('can you update the system for me', 'fr'), 'en');
  assert.equal(rizzLang('you are the one with the rizz', 'auto'), 'en');
  assert.equal(rizzLang('rizz', 'en'), 'en');
  assert.equal(rizzLang('rizz', 'fr'), 'fr');
  assert.equal(rizzLang('rizz', 'auto'), 'fr');
});

test('rizz: the mark is taken out wherever it comes, even cut between chunks', () => {
  const m = new RizzMark();
  const out = ['<say>Hi!</say><ri', 'zz/>\nSal', 'ut <', 'b>'].map((s) => m.push(s)).join('') + m.end();
  assert.equal(out, '<say>Hi!</say>Salut <b>');
  assert.ok(m.found);
  assert.ok(!m.own);
  const own = new RizzMark();
  assert.equal(own.push('<rizz o') + own.push('wn/>Hey') + own.end(), 'Hey');
  assert.ok(own.own);
  const none = new RizzMark();
  assert.equal(none.push('2 < 3') + none.end(), '2 < 3');
  assert.ok(!none.found);
  assert.match(rizzNote(false), /^\[System note[\s\S]*about updating the PC[\s\S]*a flirt[\s\S]*<rizz\/>/);
  assert.doesNotMatch(rizzNote(false), /own/);
  assert.match(rizzNote(true), /<rizz own\/>, then[\s\S]*cheeky line of your own/);
});

test("rizz: the model's own line, once whole", () => {
  assert.equal(ownLine("T'es accro à BMO, hein", false), null);
  assert.equal(ownLine("**T'es accro à BMO, hein ?**\nMerci !", false), "T'es accro à BMO, hein ?");
  assert.equal(ownLine("T'es accro à BMO ? Merci !", true), "T'es accro à BMO ?");
  assert.equal(ownLine(`${'bla '.repeat(20)}\nok`, false), '');
});

// a voice that says nothing
const silent = { warm() {}, begin: () => 'u', add() {}, end() {}, line() {}, stop() {}, close() {}, setEngine() {} };

// a conversation whose brain streams `reply` in small pieces and keeps what it was asked
async function open(rand: () => number, reply: string, quick = false) {
  const evs: ServerEvent[] = [];
  const asked: string[] = [];
  const brain = {
    run: async (t: { text: string }, h: { delta: (s: string) => void }) => {
      asked.push(t.text);
      for (let i = 0; i < reply.length; i += 7) h.delta(reply.slice(i, i + 7));
      return { text: reply, tokensIn: 1, tokensOut: 1, cost: 0, window: 0 };
    },
    reset() {},
    forget: () => true,
    snapshot: () => ({}),
    close() {},
    setEngine() {},
  };
  const settings = {
    provider: 'claude',
    model: 'm',
    pins: [],
    failover: { on: false, chain: [] },
    speed: {
      quick,
      profile: false,
      routing: { on: false, small: { provider: 'claude', model: 'claude-haiku-5-5' } },
    },
  };
  const brains = {
    settings,
    current: () => ({ provider: 'claude', model: 'm' }),
    ready: () => true,
    info: () => ({ tools: true, vision: true, window: 0 }),
    tools: async () => false,
    vision: () => true,
    price: () => null,
    window: () => 0,
    menu: () => [],
    providers: () => [],
    overrides: () => ({}),
    brain: () => brain,
    // install_updates for the quick command: nothing to update
    call: async () => ({
      ok: true,
      text: 'system packages: done\nFlatpak apps: done\nrestart needed: no\nchanges: none',
    }),
    snapshot: () => ({}),
    reset() {},
    close() {},
    setEngine() {},
  } as unknown as Brains;
  const file = join(await mkdtemp(join(tmpdir(), 'bmo-r-')), 'history.json');
  const conv = new Conversation(null, {
    broadcast: (e) => evs.push(e),
    approvals: new Approvals(() => {}),
    speaker: silent,
    touch: () => {},
    brains,
    historyFile: file,
    rand,
  });
  return { conv, evs, asked };
}

// a message from a chat that shows BMO (the open Island, his window): the gag may play there
const seen = (c: { conv: Conversation }, text: string) => c.conv.say(text, [], undefined, false, false, '', true);

test('rizz: a won roll asks the model; its mark puts his line in front of the reply, kept in the history', async () => {
  const c = await open(dice(0.1, 0.6), '<say>On it! Updates coming.</say><rizz/>Je lance la mise à jour.');
  await seen(c, 'regarde si y a du nouveau pour fedora');
  assert.ok(c.asked[0].includes(rizzNote(false)));
  const rizz = c.evs.filter((e) => e.type === 'rizz');
  assert.deepEqual(rizz, [{ type: 'rizz', line: "T'es en manque hein !", said: RIZZ_LINES.en }]);
  const done = c.evs.at(-1) as { text: string };
  assert.equal(done.text, "T'es en manque hein !\n\nJe lance la mise à jour.");
  const h = (c.conv.welcome()[0] as { messages: { role: string; text: string }[] }).messages;
  assert.equal(h.at(-1)?.text, done.text);
});

test("rizz: a flirt may get the model's own line, played once it is whole, said in English", async () => {
  const c = await open(
    dice(0.1, 0.1),
    "<rizz own/>\n<say>Somebody's smitten, huh? Thanks, friend!</say>T'es accro à BMO ou quoi ?\nMerci, c'est gentil.",
  );
  await seen(c, 'waouh t ki toi le bg');
  assert.ok(c.asked[0].includes(rizzNote(true)));
  const rizz = c.evs.filter((e) => e.type === 'rizz');
  assert.deepEqual(rizz, [{ type: 'rizz', line: "T'es accro à BMO ou quoi ?", said: "Somebody's smitten, huh?" }]);
  assert.equal((c.evs.at(-1) as { text: string }).text, "T'es accro à BMO ou quoi ?\nMerci, c'est gentil.");
});

test('rizz: on the own roll, an update marked <rizz/> still gets his line', async () => {
  const c = await open(dice(0.1, 0.1), '<rizz/><say>On it!</say>Je regarde.');
  await seen(c, 'des patchs à poser ?');
  assert.ok(c.asked[0].endsWith(rizzNote(true)));
  assert.equal((c.evs.at(-1) as { text: string }).text, "T'es en manque hein !\n\nJe regarde.");
});

test('rizz: a won roll the model finds no reason for, or a lost one: no gag, the reply untouched', async () => {
  const won = await open(dice(0.1, 0.6), '<say>Hi!</say>Salut !');
  await seen(won, 'salut');
  assert.ok(won.asked[0].includes(rizzNote(false)));
  assert.equal(won.evs.filter((e) => e.type === 'rizz').length, 0);
  assert.equal((won.evs.at(-1) as { text: string }).text, 'Salut !');
  const lost = await open(() => 0.5, '<say>Thanks!</say>Merci !');
  await seen(lost, "t'es trop beau");
  assert.ok(!lost.asked[0].includes('rizz'));
  assert.equal(lost.evs.filter((e) => e.type === 'rizz').length, 0);
});

test('rizz: an update run by a quick command, on a won roll: his line, with no model', async () => {
  const c = await open(dice(0.1, 0.1), '', true);
  await seen(c, 'mets a jour pc');
  assert.equal(c.asked.length, 0);
  assert.deepEqual(
    c.evs.filter((e) => e.type === 'rizz'),
    [{ type: 'rizz', line: "T'es en manque hein !", said: RIZZ_LINES.en }],
  );
  assert.match((c.evs.at(-1) as { text: string }).text, /^T'es en manque hein !\n\nRien à mettre à jour/);
});

test('rizz: never with no chat in view (a voice key, heybmo): no note, no line, the dice not even rolled', async () => {
  let rolls = 0;
  const won = () => {
    rolls++;
    return 0.1;
  };
  const model = await open(won, '<rizz/><say>On it!</say>Je lance la mise à jour.');
  // Talk to BMO's words: dictated, no look, not seen
  await model.conv.say('fais les mises à jour', [], undefined, true);
  assert.ok(!model.asked[0].includes('rizz'));
  assert.equal(model.evs.filter((e) => e.type === 'rizz').length, 0);
  assert.equal((model.evs.at(-1) as { text: string }).text, 'Je lance la mise à jour.');
  assert.equal(rolls, 0);
  const quick = await open(dice(0.1, 0.1), '', true);
  await quick.conv.say('mets a jour pc', [], undefined, true);
  assert.equal(quick.evs.filter((e) => e.type === 'rizz').length, 0);
  assert.match((quick.evs.at(-1) as { text: string }).text, /^Rien à mettre à jour/);
});
