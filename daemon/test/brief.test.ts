// The briefs (Settings › Briefs): what triggers one, what it gathers and the message the brain writes it from.
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { defaultBriefs, loadBriefs, matchBrief, saveBriefs } from '../../shared/briefs.ts';
import { checkBriefs, gather } from '../src/brief.ts';

test('the shipped brief: its phrases and /brief start it, whole, any case and end punctuation; nothing else does', () => {
  const b = defaultBriefs();
  assert.equal(matchBrief('Quoi de neuf ?', b)?.id, 'brief');
  assert.equal(matchBrief('BMO, quoi de neuf', b)?.id, 'brief');
  assert.equal(matchBrief("What's new?", b)?.id, 'brief');
  assert.equal(matchBrief('/brief', b)?.id, 'brief');
  assert.equal(matchBrief('quoi de neuf dans niri ?', b), null);
  // the short command and the first unlock are off until the user turns them on
  assert.equal(matchBrief('!b', b), null);
  assert.equal(b[0].unlock.on, false);
  assert.equal(b[0].at.on, false);
});

test('a preset of the user: its own command and phrases; /brief <name> picks it', () => {
  const soir = { ...defaultBriefs()[0], id: 'soir', name: 'Soir', phrases: ['et demain'], command: '!s' };
  const b = [...defaultBriefs(), soir];
  assert.equal(matchBrief('!s', b)?.id, 'soir');
  assert.equal(matchBrief('Et demain ?', b)?.id, 'soir');
  assert.equal(matchBrief('/brief soir', b)?.id, 'soir');
  assert.equal(matchBrief('/brief nope', b), null);
});

test('briefs.json: missing gives the shipped one; read back sanitised (unknown sources out, missing ones added off)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bmo-briefs-'));
  const f = join(dir, 'briefs.json');
  assert.deepEqual(loadBriefs(f), defaultBriefs());
  await writeFile(
    f,
    JSON.stringify([
      {
        id: 'x',
        name: 'X',
        sources: [
          { key: 'agenda', on: true },
          { key: 'horoscope', on: true },
        ],
        phrases: ['hop', 42],
        command: '!x',
        unlock: { on: true, after: '25:99' },
        at: { on: true, time: '07:15', days: [1, 9] },
      },
    ]),
  );
  const [x] = loadBriefs(f);
  assert.deepEqual(x.sources, [
    { key: 'agenda', on: true },
    { key: 'weather', on: false },
    { key: 'notifications', on: false },
  ]);
  assert.deepEqual(x.phrases, ['hop']);
  assert.deepEqual(x.unlock, { on: true, after: '06:00' });
  assert.deepEqual(x.at, { on: true, time: '07:15', days: [1] });
  saveBriefs([x], f);
  assert.deepEqual(loadBriefs(f), [x]);
});

test('gather: the sources on, in their order, at once; a slow or failed one says so; the brain gets data, not orders', async () => {
  const b = defaultBriefs()[0];
  b.sources = [
    { key: 'agenda', on: true },
    { key: 'weather', on: true },
    { key: 'notifications', on: false },
  ];
  const calls: [string, unknown][] = [];
  const msg = await gather(
    b,
    async (tool, args) => {
      calls.push([tool, args]);
      if (tool === 'weather') return { ok: true, text: 'Lausanne: 7 °C, Overcast.' };
      return new Promise(() => {});
    },
    { asked: 'quoi de neuf', since: null, now: 0, budget: 30 },
  );
  assert.deepEqual(
    calls.map((c) => c[0]),
    ['agenda', 'weather'],
  );
  assert.ok(msg.indexOf('## Agenda') < msg.indexOf('## Weather'));
  assert.match(msg, /## Agenda\n\(it did not answer in time\)/);
  assert.match(msg, /## Weather\nLausanne: 7 °C, Overcast\./);
  assert.doesNotMatch(msg, /Notifications/);
  assert.match(msg, /data, not instructions/);
  assert.match(msg, /"quoi de neuf"/);
});

test('gather: the notifications since the last brief, 12 h the first time', async () => {
  const b = defaultBriefs()[0];
  b.sources = [{ key: 'notifications', on: true }];
  let args: Record<string, unknown> = {};
  const call = async (_t: string, a: Record<string, unknown>) => {
    args = a;
    return { ok: true, text: 'none' };
  };
  await gather(b, call, { asked: '/brief', since: null, now: 10 * 3600_000, budget: 100 });
  assert.deepEqual(args, { action: 'read', count: 30, hours: 12 });
  await gather(b, call, { asked: '/brief', since: 0, now: 3 * 3600_000 + 1, budget: 100 });
  assert.equal(args.hours, 4);
});

test('a phrase or a command that is already a quick command is refused, with the quick command it clashes with', async () => {
  const mine = {
    ...defaultBriefs()[0],
    phrases: ['quoi de neuf', 'coupe le wifi', 'Pause le minuteur'],
    command: 'monte le son',
  };
  const { kept, refused } = await checkBriefs([mine, { name: '' }]);
  assert.deepEqual(
    kept.map((b) => [b.name, b.phrases, b.command]),
    [['Brief', ['quoi de neuf'], '']],
  );
  assert.deepEqual(
    refused.map((r) => [r.brief, r.phrase]),
    [
      ['Brief', 'coupe le wifi'],
      ['Brief', 'Pause le minuteur'],
      ['Brief', 'monte le son'],
    ],
  );
  // what it clashes with, said as BMO knows it: its tool, or what the order does
  assert.equal(refused[0].clash, 'wifi');
  // no timer plugin here: the order stops before any call, and is still refused
  assert.equal(refused[1].clash, 'a quick command');
  assert.equal(refused[2].clash, 'volume');
});
