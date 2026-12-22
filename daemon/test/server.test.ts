// Self-check of the daemon's socket protocol, with a fake `claude` on PATH.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { access, chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';

const FAKE = `#!/usr/bin/env node
let n;
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const t = JSON.parse(l).message.content;
  const out = (o) => console.log(JSON.stringify(o));
  out({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'mcp__bmo-pc__volume' }] } });
  for (const w of ['écho ', t]) out({ type: 'stream_event', event: { delta: { type: 'text_delta', text: w } } });
  n = (n || 0) + 1;
  out({ type: 'result', result: 'écho ' + t, total_cost_usd: 0.01 * n, usage: { input_tokens: 100, output_tokens: 20 }, modelUsage: { m: { contextWindow: 1000 } } });
});
`;

const exists = (p: string) =>
  access(p).then(
    () => true,
    () => false,
  );

test('the client starts the daemon, which quits when idle', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bmo-d-'));
  await writeFile(join(dir, 'claude'), FAKE);
  await chmod(join(dir, 'claude'), 0o755);
  const env = {
    ...process.env,
    PATH: dir + ':' + process.env.PATH,
    XDG_RUNTIME_DIR: dir,
    // the brains' settings and caches in the test's folder, and no models.dev fetch
    XDG_CONFIG_HOME: dir,
    XDG_CACHE_HOME: dir,
    BMO_MODELS_DEV_URL: 'http://127.0.0.1:9/none',
    HOME: dir,
    BMO_IDLE_MS: '1500',
  };
  const cli = spawn(process.execPath, [join(import.meta.dirname, '../src/main.ts'), 'trois'], { env });
  let out = '';
  cli.stdout.on('data', (b) => {
    out += b;
  });
  await new Promise((r) => cli.on('exit', r));
  assert.equal(out, 'écho trois\n');
  assert.equal(
    await access(join(dir, 'heybmo.sock')).then(
      () => true,
      () => false,
    ),
    true,
  );
  // idle 1.5 s, then it closes its conversation and its socket
  for (let i = 0; i < 200 && (await exists(join(dir, 'heybmo.sock'))); i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(await exists(join(dir, 'heybmo.sock')), false);
});

test('say, stream, history, reset, client command', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bmo-d-'));
  await writeFile(join(dir, 'claude'), FAKE);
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
    const c = createConnection(join(dir, 'heybmo.sock')).on('error', () => {}); // the daemon is killed at the end
    const evs: any[] = [];
    const lines = createInterface({ input: c });
    // every event is kept, so one that lands before we wait for it is not lost
    let seen = 0;
    const waiters: (() => void)[] = [];
    lines.on('line', (l) => {
      evs.push(JSON.parse(l));
      for (const w of waiters.splice(0)) w();
    });
    const next = (type: string): Promise<any> =>
      new Promise((r) => {
        const look = () => {
          while (seen < evs.length) {
            const e = evs[seen++];
            if (e.type === type) return r(e);
          }
          waiters.push(look);
        };
        look();
      });
    assert.deepEqual((await next('history')).messages, []);
    // a line that is JSON but no object is ignored, the daemon goes on
    c.write('null\n42\n');
    c.write(JSON.stringify({ type: 'say', text: 'salut' }) + '\n');
    assert.equal((await next('done')).text, 'écho salut');
    assert.deepEqual(
      evs.map((e) => e.type),
      ['history', 'config', 'trust', 'dictionary', 'briefs', 'user', 'tool', 'delta', 'delta', 'done'],
    );
    assert.equal(evs[1].model, 'claude-sonnet-5-5');
    assert.equal(evs[6].name, 'volume');
    // the cost the CLI reports adds up; each reply gets its own share
    assert.deepEqual(evs[9].stats, {
      ...evs[9].stats,
      in: 100,
      out: 20,
      cost: 0.01,
      conv: 0.01,
      ctx: 120,
      window: 1000,
    });
    c.write(JSON.stringify({ type: 'say', text: 'encore' }) + '\n');
    const st2 = (await next('done')).stats;
    assert.equal(+st2.cost.toFixed(4), 0.01);
    assert.equal(+st2.conv.toFixed(4), 0.02);
    // another model: config goes out, the conversation goes on
    c.write(JSON.stringify({ type: 'set', model: 'claude-haiku-5-5', fast: true }) + '\n');
    const cf = await next('config');
    assert.equal(cf.model, 'claude-haiku-5-5');
    assert.equal(cf.fast, true);
    // a picture that is not one is refused, the text still goes
    c.write(JSON.stringify({ type: 'say', text: 'vu', images: ['/etc/passwd'] }) + '\n');
    assert.match((await next('error')).message, /Picture skipped/);
    assert.equal((await next('done')).text, 'écho vu');

    const cli = spawn(process.execPath, [join(import.meta.dirname, '../src/main.ts'), 'deux'], { env });
    let out = '';
    cli.stdout.on('data', (b) => {
      out += b;
    });
    await new Promise((r) => cli.on('exit', r));
    assert.equal(out, 'écho deux\n');

    const c2 = createConnection(join(dir, 'heybmo.sock')).on('error', () => {});
    const h = await new Promise<any>((r) => createInterface({ input: c2 }).once('line', (l) => r(JSON.parse(l))));
    assert.deepEqual(
      h.messages.map((m: any) => m.text),
      ['salut', 'écho salut', 'encore', 'écho encore', 'vu', 'écho vu', 'deux', 'écho deux'],
    );
    assert.ok(h.messages.every((m: any) => m.at > 0));
    // a second daemon leaves the running one alone
    const d2 = spawn(process.execPath, [join(import.meta.dirname, '../src/main.ts'), '--serve'], { env });
    assert.equal(await new Promise((r) => d2.on('exit', r)), 0);
    c2.write(JSON.stringify({ type: 'reset' }) + '\n');
    assert.deepEqual((await next('history')).messages, []);
    // Settings › Clear history: `heybmo --clear`, which ends once it is done
    c.write(JSON.stringify({ type: 'say', text: 're' }) + '\n');
    assert.equal((await next('done')).text, 'écho re');
    const clr = spawn(process.execPath, [join(import.meta.dirname, '../src/main.ts'), '--clear'], { env });
    assert.equal(await new Promise((r) => clr.on('exit', r)), 0);
    assert.deepEqual((await next('history')).messages, []);
    c.end();
    c2.end();
  } finally {
    d.kill();
  }
});

test('widgets: show_widget is kept on the exchange, override and changes relay', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bmo-d-'));
  await writeFile(join(dir, 'claude'), FAKE);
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
    const open = () => {
      const c = createConnection(join(dir, 'heybmo.sock')).on('error', () => {});
      const evs: any[] = [];
      createInterface({ input: c }).on('line', (l) => evs.push(JSON.parse(l)));
      const next = (type: string) =>
        new Promise<any>((r) => {
          const t = setInterval(() => {
            const i = evs.findIndex((e) => e.type === type);
            if (i >= 0) {
              clearInterval(t);
              r(evs.splice(i, 1)[0]);
            }
          }, 10);
        });
      return { c, next, say: (o: object) => c.write(JSON.stringify(o) + '\n') };
    };
    const a = open(),
      b = open();
    a.say({ type: 'say', text: 'son' });
    const at = (await a.next('user')).at;
    await a.next('done');
    // the tool (b) asks for a card: every client sees it, and the exchange keeps it
    b.say({ type: 'widget', name: 'audio' });
    b.say({ type: 'widget', name: 'nope' });
    assert.equal((await a.next('widget')).name, 'audio');
    // bmo_act's skate: relayed to every client with its tricks checked
    b.say({ type: 'act', move: 'skate', trick: 'kickflip', tricks: ['manual', 'moonwalk'] });
    assert.deepEqual(await a.next('act'), {
      type: 'act',
      move: 'skate',
      mood: '',
      tricks: ['kickflip', 'manual'],
    });
    // the weather tool's numbers: relayed for the Island's scene, checked
    b.say({ type: 'weather', code: 95, wind: 20, day: false, temp: 18, extra: 1 });
    assert.deepEqual(await a.next('weather'), { type: 'weather', code: 95, wind: 20, day: false, temp: 18 });
    // the Island says the user kept their value: the tool hears it
    a.say({ type: 'override', key: 'volume', value: 47 });
    assert.deepEqual(await b.next('override'), { type: 'override', key: 'volume', value: '47' });
    a.say({ type: 'changes', at, changes: ['Volume 47% → 30%'] });
    await new Promise((r) => setTimeout(r, 100));
    const c = open();
    const u = (await c.next('history')).messages[0];
    assert.deepEqual([u.widgets, u.changes], [['audio'], ['Volume 47% → 30%']]);
    for (const x of [a, b, c]) x.c.end();
  } finally {
    d.kill();
  }
});

// a raw daemon of the test's own, with every event kept so one that lands before it is awaited is not lost
function daemonDir(dir: string, idleMs: string) {
  return {
    ...process.env,
    PATH: dir + ':' + process.env.PATH,
    XDG_RUNTIME_DIR: dir,
    XDG_CONFIG_HOME: dir,
    XDG_CACHE_HOME: dir,
    BMO_MODELS_DEV_URL: 'http://127.0.0.1:9/none',
    BMO_HISTORY: join(dir, 'history.json'),
    BMO_IDLE_MS: idleMs,
  };
}
function client(sock: string) {
  const c = createConnection(sock).on('error', () => {});
  const evs: any[] = [];
  let closed = false;
  c.on('close', () => {
    closed = true;
  });
  createInterface({ input: c }).on('line', (l) => evs.push(JSON.parse(l)));
  const next = (type: string, ms = 20000) =>
    new Promise<any>((r, no) => {
      const end = Date.now() + ms;
      const t = setInterval(() => {
        const i = evs.findIndex((e) => e.type === type);
        if (i >= 0 || closed || Date.now() > end) {
          clearInterval(t);
          if (i >= 0) r(evs.splice(i, 1)[0]);
          else no(new Error(closed ? `socket closed before ${type}` : `no ${type}`));
        }
      }, 10);
    });
  return { c, next, closed: () => closed, say: (o: object) => c.write(JSON.stringify(o) + '\n') };
}

test('daemons started together: one keeps the socket, a spare one that quits never deletes it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bmo-d-'));
  await writeFile(join(dir, 'claude'), FAKE);
  await chmod(join(dir, 'claude'), 0o755);
  const env = daemonDir(dir, '1500');
  const sock = join(dir, 'heybmo.sock');
  const start = async () => {
    const d = spawn(process.execPath, [join(import.meta.dirname, '../src/main.ts'), '--serve'], {
      env,
      stdio: 'ignore',
    });
    for (let i = 0; i < 400 && !(await exists(sock)); i++) await new Promise((r) => setTimeout(r, 25));
    return d;
  };
  // two started together: both saw no daemon, the second one's socket replaced the first one's
  const ds = [await start()];
  await rm(sock);
  ds.push(await start());
  try {
    const a = client(sock);
    await a.next('history');
    // the chat's daemon is kept busy; a spare one quits after 1.5 s with nothing to do
    const t = setInterval(() => a.say({ type: 'local', action: 'noop' }), 300);
    await new Promise((r) => setTimeout(r, 3500));
    clearInterval(t);
    assert.equal(a.closed(), false);
    assert.equal(await exists(sock), true);
    const b = client(sock);
    await b.next('history', 5000);
    a.c.end();
    b.c.end();
  } finally {
    for (const d of ds) d.kill();
  }
});

// a claude that answers after 2.5 s
const SLOW = `#!/usr/bin/env node
require('readline').createInterface({ input: process.stdin }).on('line', () => {
  const out = (o) => console.log(JSON.stringify(o));
  setTimeout(() => {
    out({ type: 'stream_event', event: { delta: { type: 'text_delta', text: 'lent' } } });
    out({ type: 'result', result: 'lent', usage: { input_tokens: 1, output_tokens: 1 } });
  }, 2500);
});
`;

test('the idle quit waits for a long turn, and for an open chat', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bmo-d-'));
  await writeFile(join(dir, 'claude'), SLOW);
  await chmod(join(dir, 'claude'), 0o755);
  const d = spawn(process.execPath, [join(import.meta.dirname, '../src/main.ts'), '--serve'], {
    env: daemonDir(dir, '1000'),
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  await new Promise((r) => d.stderr!.once('data', r));
  try {
    const a = client(join(dir, 'heybmo.sock'));
    await a.next('history');
    await a.next('config');
    // a turn longer than the idle time (no chat open, as from the terminal)
    a.say({ type: 'say', text: 'vite' });
    assert.equal((await a.next('done')).text, 'lent');
    // an open chat with nothing said keeps the daemon up
    // with the chat's settings, applied before the voice loads
    a.say({ type: 'warm', on: true, voice: 'off', chatLang: 'en' });
    assert.equal((await a.next('config')).voice, 'off');
    await new Promise((r) => setTimeout(r, 2500));
    assert.equal(a.closed(), false);
    a.c.end();
  } finally {
    d.kill();
  }
});
