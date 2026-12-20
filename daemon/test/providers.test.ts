// The API and local brains end to end: a daemon in a sandbox, a client on its socket, and fake model servers
// that stream like OpenAI's and speak tools. The real bmo-pc MCP server runs; only harmless tools are called.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { trim } from '../src/providers/ai-sdk.ts';
import { type Client, type Daemon, type FakeServer, fakeOpenAI, startDaemon } from './fakes.ts';

const KEY = 'sk-test-SECRET-0123456789-1a2b';

let ai: FakeServer;
before(async () => {
  ai = await fakeOpenAI();
});
after(() => ai.close());

// a daemon on the fake OpenAI with a key, and a client that saw its welcome
async function onOpenAI(o: Parameters<typeof startDaemon>[0] = {}): Promise<{ d: Daemon; c: Client }> {
  const d = await startDaemon(o);
  const c = await d.client();
  await c.next('config');
  c.send({ type: 'setUrl', provider: 'openai', url: `${ai.url}/v1/` });
  await c.next('config');
  c.send({ type: 'setKey', provider: 'openai', key: ` ${KEY.slice(0, 10)} \n${KEY.slice(10)}\n` });
  const cf = await c.next('config');
  assert.equal(cf.providers.find((p: any) => p.id === 'openai').key, '•••• 1a2b');
  c.send({ type: 'set', provider: 'openai', model: 'model-a' });
  const cf2 = await c.next('config');
  assert.deepEqual([cf2.provider, cf2.model], ['openai', 'model-a']);
  return { d, c };
}

const lastBody = () => ai.seen.filter((s) => s.body?.stream).at(-1)!.body;

test('OpenAI: streams, counts, keeps the key out of everything but the request', async () => {
  ai.script([{ text: ['Beep ', 'boop!'] }]);
  const { d, c } = await onOpenAI();
  try {
    c.send({ type: 'say', text: 'salut' });
    const done = await c.next('done');
    assert.equal(done.text, 'Beep boop!');
    assert.deepEqual(
      c.evs.filter((e) => e.type === 'delta').map((e) => e.text),
      ['Beep ', 'boop!'],
    );
    // no price known (models.dev unreachable, no cache): tokens, no cost
    assert.deepEqual(
      [done.stats.in, done.stats.out, done.stats.unpriced, done.stats.estimated],
      [1000, 50, true, undefined],
    );
    const req = ai.seen.at(-1)!;
    // the key, cleaned of its spaces and line breaks, only as the request's bearer
    assert.equal(req.headers.authorization, `Bearer ${KEY}`);
    assert.equal(req.body.model, 'model-a');
    assert.match(req.body.messages[0].content, /You are BMO/);
    assert.equal(req.body.messages.at(-1).content, 'salut');
    assert.ok(req.body.tools.some((t: any) => t.function.name === 'run_shell'));
    assert.ok(req.body.tools.some((t: any) => t.function.name === 'load_skill'));
    await d.stop();
    for (const f of ['history.json', 'config/heybmo/providers.json'])
      assert.doesNotMatch(await readFile(join(d.dir, f), 'utf8'), /SECRET/);
    assert.doesNotMatch(JSON.stringify(c.evs) + d.log(), /SECRET/);
    // in the (fake) keyring, under service=heybmo provider=openai
    const ring = JSON.parse(await readFile(join(d.dir, 'keyring.json'), 'utf8'));
    assert.equal(ring['service=heybmo provider=openai'], KEY);
  } finally {
    await d.stop();
  }
});

test('tools: a call goes through bmo-pc, the result goes back to the model', async () => {
  ai.script([
    { text: ['Watch! '], calls: [{ name: 'bmo_act', args: { move: 'wave', mood: 'happy' } }] },
    { text: ['Done.'] },
  ]);
  const { d, c } = await onOpenAI();
  try {
    c.send({ type: 'say', text: 'wave' });
    const tool = await c.next('tool', 20000);
    assert.equal(tool.name, 'bmo_act');
    assert.equal(tool.input, '{"move":"wave","mood":"happy"}');
    assert.deepEqual(await c.next('toolDone', 20000), { type: 'toolDone', id: tool.id, ok: true });
    const act = await c.next('act');
    assert.deepEqual([act.move, act.mood], ['wave', 'happy']);
    const done = await c.next('done', 20000);
    assert.equal(done.text, 'Watch! Done.');
    // two requests of 1000 in and 50 out: the tokens add up, the context holds the last one only
    assert.deepEqual([done.stats.in, done.stats.ctx], [2000, 1050]);
    const msgs = lastBody().messages;
    assert.equal(msgs.at(-2).tool_calls[0].function.name, 'bmo_act');
    assert.equal(msgs.at(-1).role, 'tool');
    assert.match(JSON.stringify(msgs.at(-1).content), /ok/);
    // the exchange's topic, as with claude
    c.send({ type: 'reset' });
  } finally {
    await d.stop();
  }
});

test('approvals: run_shell asks the chat; yes runs it, no refuses it', async () => {
  ai.script([
    { calls: [{ name: 'run_shell', args: { command: 'env echo bmo-ran', why: 'to test' } }] },
    { text: ['It printed.'] },
    { calls: [{ name: 'run_shell', args: { command: 'env echo nope', why: 'to test' } }] },
    { text: ['Okay, I will not.'] },
  ]);
  const { d, c } = await onOpenAI();
  try {
    c.send({ type: 'say', text: 'run it' });
    const ask = await c.next('ask', 20000);
    assert.equal(ask.detail, 'env echo bmo-ran');
    c.send({ type: 'answer', id: ask.id, yes: true });
    const done = await c.next('done', 20000);
    assert.equal(done.text, 'It printed.');
    assert.equal(done.cmds[0].state, 'done');
    assert.match(done.cmds[0].out, /bmo-ran/);
    assert.match(JSON.stringify(lastBody().messages.at(-1)), /bmo-ran/);
    c.send({ type: 'say', text: 'again' });
    const ask2 = await c.next('ask', 20000);
    c.send({ type: 'answer', id: ask2.id, yes: false });
    const done2 = await c.next('done', 20000);
    assert.equal(done2.cmds[0].state, 'denied');
    assert.match(JSON.stringify(lastBody().messages.at(-1)), /refused|denied|no/i);
  } finally {
    await d.stop();
  }
});

test('errors: a refused key, 429, 500, no key, nothing listening, each in words with a way to fix it', async () => {
  const { d, c } = await onOpenAI();
  const port = await new Promise<number>((r) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const p = (s.address() as any).port;
      s.close(() => r(p));
    });
  });
  try {
    const cases: [object, RegExp, string | undefined][] = [
      [{ status: 401, error: `Incorrect API key provided: ${KEY}` }, /^OpenAI refused the key \(401\)/, 'settings'],
      [{ status: 429, error: 'Rate limit reached' }, /too many requests or no credit left \(429\)/, undefined],
      [{ status: 500 }, /OpenAI had a problem on its side \(500\)/, undefined],
      [{ status: 404, error: 'The model `model-a` does not exist' }, /does not know the model "model-a"/, 'settings'],
    ];
    for (const [s, re, fix] of cases) {
      ai.script([s]);
      c.send({ type: 'say', text: 'x' });
      const e = await c.next('error', 20000);
      assert.match(e.message, re);
      assert.doesNotMatch(e.message, /SECRET/);
      assert.equal(e.fix, fix);
    }
    c.send({ type: 'clearKey', provider: 'openai' });
    assert.equal((await c.next('config')).providers.find((p: any) => p.id === 'openai').key, '');
    c.send({ type: 'say', text: 'x' });
    assert.match((await c.next('error')).message, /No OpenAI key yet/);
    // a local server that does not run
    c.send({ type: 'setUrl', provider: 'ollama', url: `http://127.0.0.1:${port}/v1` });
    c.send({ type: 'set', provider: 'ollama', model: 'llama3.2' });
    await c.next('config');
    c.send({ type: 'say', text: 'x' });
    const down = await c.next('error', 20000);
    assert.equal(down.message, `Ollama is not running at http://127.0.0.1:${port}/v1.`);
    assert.equal(down.fix, 'settings');
    c.send({ type: 'setUrl', provider: 'ollama', url: 'ftp://nope' });
    assert.match((await c.next('tested')).message, /not an http/);
  } finally {
    await d.stop();
  }
});

test('abort: the reply stops, the words so far stay; a switch while it streams applies at its end', async () => {
  ai.script([{ text: ['Once upon '], hang: true }, { text: ['Next.'] }]);
  const { d, c } = await onOpenAI();
  try {
    c.send({ type: 'say', text: 'tell a long story' });
    await c.next('delta');
    c.send({ type: 'set', provider: 'openai', model: 'model-b' });
    c.send({ type: 'abort' });
    const done = await c.next('done');
    assert.equal(done.text, 'Once upon');
    // no error came for the switch: it waited for the reply's end
    assert.ok(!c.evs.some((e) => e.type === 'error'));
    assert.equal((await c.next('config')).model, 'model-b');
    // the next message goes on with the new model, with the cut reply in the context
    c.send({ type: 'say', text: 'and then' });
    assert.equal((await c.next('done')).text, 'Next.');
    assert.equal(lastBody().model, 'model-b');
    assert.deepEqual(
      lastBody()
        .messages.slice(1)
        .map((m: any) => m.content),
      ['tell a long story', 'Once upon ', 'and then'],
    );
  } finally {
    await d.stop();
  }
});

test('a slow server still answers; one that gives no usage gets guessed tokens', async () => {
  ai.script([{ delayMs: 1500, text: ['Slow ', 'hello'], noUsage: true }]);
  const { d, c } = await onOpenAI();
  try {
    c.send({ type: 'say', text: 'hi' });
    const done = await c.next('done', 20000);
    assert.equal(done.text, 'Slow hello');
    assert.equal(done.stats.estimated, true);
    assert.ok(done.stats.out > 0 && done.stats.in > 0);
  } finally {
    await d.stop();
  }
});

test('a restarted daemon goes on with the same messages, from the history file', async () => {
  ai.script([{ text: ['First.'] }, { text: ['Second.'] }]);
  const { d, c } = await onOpenAI();
  await c.next('history');
  c.send({ type: 'say', text: 'one' });
  await c.next('done');
  await d.stop();
  const d2 = await startDaemon({ dir: d.dir });
  try {
    const c2 = await d2.client();
    const cf = await c2.next('config');
    assert.deepEqual([cf.provider, cf.model], ['openai', 'model-a']);
    c2.send({ type: 'say', text: 'two' });
    assert.equal((await c2.next('done')).text, 'Second.');
    assert.deepEqual(
      lastBody()
        .messages.slice(1)
        .map((m: any) => m.content),
      ['one', 'First.', 'two'],
    );
  } finally {
    await d2.stop();
  }
});

test('heybmo "…": a failed turn prints the error and exits 1; the daemon log keeps no request', async () => {
  ai.script([{ status: 500, error: 'boom' }]);
  const { d } = await onOpenAI();
  try {
    const cli = spawn(process.execPath, [join(import.meta.dirname, '../src/main.ts'), 'secret question'], {
      env: d.env,
    });
    let err = '';
    cli.stderr.on('data', (b) => {
      err += b;
    });
    const code = await new Promise((r) => cli.on('exit', r));
    assert.equal(code, 1);
    assert.match(err, /OpenAI had a problem on its side \(500\)/);
    assert.doesNotMatch(d.log(), /secret question|SECRET/);
  } finally {
    await d.stop();
  }
});

test("the local AI's history: the oldest exchanges go, whole, past its characters; the last one stays", () => {
  const ex = (at: number, n: number) => ({ at, messages: [{ role: 'user' as const, content: 'x'.repeat(n) }] });
  const all = [ex(1, 500), ex(2, 500), ex(3, 500)];
  assert.deepEqual(
    trim(all).map((x) => x.at),
    [1, 2, 3],
  );
  assert.deepEqual(
    trim(all, 1200).map((x) => x.at),
    [2, 3],
  );
  assert.deepEqual(
    trim(all, 10).map((x) => x.at),
    [3],
  );
});
