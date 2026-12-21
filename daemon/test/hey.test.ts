// The hey gag: the roll in code (one in five, never two messages in a row, Spider-Verse only), a bare greeting answered
// by the daemon, and any other greeting found by the model, whose <hey/> plays the face (taken out of the stream).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmod, mkdtemp, writeFile } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import type { Conversation } from '../src/conversation.ts';
import { HEY_NOTE, heyRoll } from '../src/hey.ts';
import { RizzMark, rizzNote } from '../src/rizz.ts';
import { streamingConversation } from './fakes.ts';

const hit = () => 0.1,
  miss = () => 0.5;

test('hey: a bare greeting, any case, punctuation, maybe bmo, needs no model', () => {
  for (const t of ['salut', 'Hey!', 'BONJOUR.', 'hello bmo', 'Coucou BMO !', 'yo', 'hi?!', '  salut, bmo…  ', 'hey 👋'])
    assert.equal(heyRoll(t, 'spiderverse', false, hit), 'bare', t);
});

test('hey: any other message on a won roll goes to the model, which says whether it greets', () => {
  for (const t of ['bonsoir', 'salut BMO ça va ?', 'good morning', 'wesh', 'hello there', 'mets de la musique, salut'])
    assert.equal(heyRoll(t, 'spiderverse', false, hit), 'ask', t);
});

test('hey: one in five, never two messages in a row, only in Spider-Verse', () => {
  assert.equal(heyRoll('salut', 'spiderverse', false, miss), null);
  assert.equal(
    heyRoll('salut', 'spiderverse', false, () => 0.199),
    'bare',
  );
  assert.equal(
    heyRoll('salut', 'spiderverse', false, () => 0.2),
    null,
  );
  // the previous message got it: no roll at all
  let rolled = 0;
  assert.equal(
    heyRoll('bonsoir', 'spiderverse', true, () => {
      rolled++;
      return 0;
    }),
    null,
  );
  assert.equal(rolled, 0);
  for (const look of ['smooth', undefined, '']) assert.equal(heyRoll('salut', look, false, hit), null);
});

test('hey: the mark is taken out of the stream, even cut between chunks', () => {
  const m = new RizzMark();
  assert.equal(m.push('<h') + m.push('ey/>Bonsoir') + m.push(' <b>') + m.end(), 'Bonsoir <b>');
  assert.ok(m.hey);
  assert.ok(!m.found);
  const both = new RizzMark();
  assert.equal(both.push('<hey/><rizz/>Salut !') + both.end(), 'Salut !');
  assert.ok(both.hey && both.found);
});

const say = (c: { conv: Conversation }, text: string, look = 'spiderverse') =>
  c.conv.say(text, [], look, false, false, '', true);

test("hey: a greeting the model finds plays the face once, its words untouched; the next message can't", async () => {
  const c = await streamingConversation(hit, '<hey/><say>Good evening!</say>Bonsoir ! Ça va bien.');
  await say(c, 'bonsoir bmo, ça va ?');
  assert.ok(c.asked[0].includes(HEY_NOTE));
  assert.equal(c.evs.filter((e) => e.type === 'hey').length, 1);
  assert.equal((c.evs.at(-1) as { text: string }).text, 'Bonsoir ! Ça va bien.');
  // the next one, a won roll again: no note, no face
  await say(c, 'wesh');
  assert.ok(!c.asked[1].includes('<hey/>'));
  assert.equal(c.evs.filter((e) => e.type === 'hey').length, 1);
  // then it may come again
  await say(c, 'good morning');
  assert.ok(c.asked[2].includes(HEY_NOTE));
});

test('hey: a lost roll or the smooth look asks nothing; a message the model finds no greeting in plays nothing', async () => {
  const lost = await streamingConversation(miss, 'Bonsoir !');
  await say(lost, 'bonsoir');
  assert.ok(!lost.asked[0].includes('<hey/>'));
  const smooth = await streamingConversation(hit, 'Bonsoir !');
  await say(smooth, 'bonsoir', 'smooth');
  assert.ok(!smooth.asked[0].includes('<hey/>'));
  const no = await streamingConversation(hit, 'Il est 13 h.');
  await say(no, 'quelle heure est-il');
  assert.ok(no.asked[0].includes(HEY_NOTE));
  assert.equal(no.evs.filter((e) => e.type === 'hey').length, 0);
});

test('hey: both rolls won: both notes, both gags when the model marks both', async () => {
  const c = await streamingConversation(hit, '<hey/><rizz/><say>Hi!</say>Salut, je lance la mise à jour.');
  await say(c, 'salut bmo, fais les mises à jour');
  assert.ok(c.asked[0].includes(HEY_NOTE) && c.asked[0].includes(rizzNote(true)));
  assert.deepEqual(
    c.evs.filter((e) => e.type === 'hey' || e.type === 'rizz').map((e) => e.type),
    ['hey', 'rizz'],
  );
});

test('hey: a bare greeting in Spider-Verse is answered at once, without the model, and kept', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bmo-h-'));
  // a claude that only echoes, and leaves a mark when it gets a greeting
  await writeFile(
    join(dir, 'claude'),
    `#!/usr/bin/env node
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const t = JSON.parse(l).message.content;
  console.log(JSON.stringify({ type: 'result', result: 'écho ' + t, total_cost_usd: 0, usage: {} }));
});
`,
  );
  await chmod(join(dir, 'claude'), 0o755);
  const env = {
    ...process.env,
    PATH: dir + ':' + process.env.PATH,
    XDG_RUNTIME_DIR: dir,
    // the brains' settings and caches in the test's folder, and no models.dev fetch
    XDG_CONFIG_HOME: dir,
    XDG_CACHE_HOME: dir,
    BMO_MODELS_DEV_URL: 'http://127.0.0.1:9/none',
    BMO_HISTORY: join(dir, 'history.json'),
  };
  const d = spawn(process.execPath, [join(import.meta.dirname, '../src/main.ts'), '--serve'], {
    env,
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  await new Promise((r) => d.stderr!.once('data', r));
  try {
    const c = createConnection(join(dir, 'heybmo.sock')).on('error', () => {});
    const evs: any[] = [];
    let wake = () => {};
    createInterface({ input: c }).on('line', (l) => {
      evs.push(JSON.parse(l));
      wake();
    });
    const done = () =>
      new Promise<any>((r) => {
        const look = () => {
          const i = evs.findIndex((e) => e.type === 'done');
          if (i < 0) wake = look;
          else r(evs.splice(0, i + 1));
        };
        look();
      });
    // the draw is random: say salut until the face comes (1 in 5; 80 misses in a row would be about 1 in 10^8)
    let got: any[] = [];
    for (let i = 0; i < 80 && !got.some((e) => e.type === 'hey'); i++) {
      c.write(JSON.stringify({ type: 'say', text: 'Salut !', look: 'spiderverse' }) + '\n');
      got = await done();
    }
    assert.deepEqual(
      got.filter((e) => !['history', 'config', 'trust', 'dictionary', 'briefs'].includes(e.type)).map((e) => e.type),
      ['user', 'hey', 'done'],
    );
    assert.equal(got.at(-1).text, 'hey');
    const c2 = createConnection(join(dir, 'heybmo.sock')).on('error', () => {});
    const h = await new Promise<any>((r) => createInterface({ input: c2 }).once('line', (l) => r(JSON.parse(l))));
    assert.deepEqual(
      h.messages.slice(-2).map((m: any) => [m.role, m.text]),
      [
        ['user', 'Salut !'],
        ['bmo', 'hey'],
      ],
    );
    // smooth: the model answers
    c.write(JSON.stringify({ type: 'say', text: 'salut', look: 'smooth' }) + '\n');
    assert.equal((await done()).at(-1).text, 'écho salut');
    c.end();
    c2.end();
  } finally {
    d.kill();
  }
});
