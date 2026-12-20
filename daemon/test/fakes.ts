// What the daemon's tests run against: a fake `secret-tool`, fake OpenAI-compatible and Anthropic servers that
// stream like the real ones, and a daemon in its own temp folders with a client on its socket.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createConnection, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { ServerEvent } from '../../shared/protocol.ts';
import { Approvals } from '../src/approvals.ts';
import { Conversation } from '../src/conversation.ts';
import type { Brains } from '../src/providers/hub.ts';

// libsecret's command, keeping secrets in <dir>/keyring.json; down: no secret service (an error on stderr)
const SECRET_TOOL = `#!/usr/bin/env node
const fs = require('fs');
const file = process.env.FAKE_KEYRING;
if (process.env.FAKE_KEYRING_DOWN) {
  console.error('secret-tool: Cannot autolaunch D-Bus without X11 $DISPLAY');
  process.exit(1);
}
const [cmd, ...rest] = process.argv.slice(2);
let label = '';
if (rest[0] === '--label') { label = rest[1]; rest.splice(0, 2); }
const attrs = [];
for (let i = 0; i < rest.length; i += 2) attrs.push(rest[i] + '=' + rest[i + 1]);
const id = attrs.join(' ');
let ring = {};
try { ring = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
if (cmd === 'store') {
  ring[id] = fs.readFileSync(0, 'utf8');
  fs.writeFileSync(file, JSON.stringify(ring));
} else if (cmd === 'lookup') {
  if (!(id in ring)) process.exit(1);
  process.stdout.write(ring[id]);
} else if (cmd === 'clear') {
  delete ring[id];
  fs.writeFileSync(file, JSON.stringify(ring));
}
`;

export async function fakeSecretTool(dir: string, o: { down?: boolean } = {}): Promise<() => void> {
  const bin = join(dir, 'bin');
  await mkdir(bin, { recursive: true });
  await writeFile(join(bin, 'secret-tool'), SECRET_TOOL);
  await chmod(join(bin, 'secret-tool'), 0o755);
  const saved = { PATH: process.env.PATH, FAKE_KEYRING: process.env.FAKE_KEYRING, DOWN: process.env.FAKE_KEYRING_DOWN };
  process.env.PATH = `${bin}:${process.env.PATH}`;
  process.env.FAKE_KEYRING = join(dir, 'keyring.json');
  if (o.down) process.env.FAKE_KEYRING_DOWN = '1';
  return () => {
    process.env.PATH = saved.PATH;
    if (saved.FAKE_KEYRING === undefined) delete process.env.FAKE_KEYRING;
    else process.env.FAKE_KEYRING = saved.FAKE_KEYRING;
    if (saved.DOWN === undefined) delete process.env.FAKE_KEYRING_DOWN;
  };
}

// ── Fake model servers ──

// What the fake model does for one request: words to stream, tool calls to make, an HTTP error, a delay, a
// stream that never ends (for abort), no usage (a local server that does not count)
export type Script = {
  text?: string[];
  calls?: { name: string; args: object }[];
  status?: number;
  error?: string;
  delayMs?: number;
  hang?: boolean;
  noUsage?: boolean;
};
// A request as the fake saw it
export type Seen = { path: string; headers: IncomingMessage['headers']; body: any };

export type FakeServer = {
  url: string;
  seen: Seen[];
  // what the next requests get, in order; the last one repeats
  script: (s: Script[] | ((req: Seen) => Script)) => void;
  // /models
  models: unknown;
  close: () => Promise<void>;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fakeServer(
  handle: (req: Seen, s: Script, res: ServerResponse) => Promise<void>,
  models: (f: FakeServer) => unknown,
): Promise<FakeServer> {
  let plan: Script[] | ((req: Seen) => Script) = [{ text: ['hello'] }];
  const f: FakeServer = {
    url: '',
    seen: [],
    script: (s) => {
      plan = s;
    },
    models: null,
    close: () => new Promise((r) => server.close(() => r())),
  };
  const server: Server = createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const seen: Seen = { path: req.url ?? '', headers: req.headers, body: raw ? JSON.parse(raw) : null };
    f.seen.push(seen);
    if (req.method === 'GET') {
      const m = models(f);
      if (typeof m === 'number') {
        res.writeHead(m, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: 'no' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(m));
      return;
    }
    const s = typeof plan === 'function' ? plan(seen) : plan.length > 1 ? plan.shift()! : plan[0];
    if (s.delayMs) await sleep(s.delayMs);
    if (s.status) {
      res
        .writeHead(s.status, { 'content-type': 'application/json' })
        .end(JSON.stringify({ error: { message: s.error ?? 'error', type: 'error' } }));
      return;
    }
    await handle(seen, s, res);
  });
  server.keepAliveTimeout = 1;
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as { port: number }).port;
  f.url = `http://127.0.0.1:${port}`;
  return f;
}

// OpenAI's chat completions, streamed as SSE: words, then tool calls, then usage
export function fakeOpenAI(): Promise<FakeServer> {
  return fakeServer(
    async (req, s, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const chunk = (delta: object, finish: string | null = null, usage?: object) =>
        res.write(
          `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: req.body.model, choices: [{ index: 0, delta, finish_reason: finish }], ...(usage ? { usage } : {}) })}\n\n`,
        );
      if (!req.body.stream) {
        // the tools probe: a plain completion
        res.end();
        return;
      }
      chunk({ role: 'assistant', content: '' });
      for (const w of s.text ?? []) {
        chunk({ content: w });
        await sleep(5);
      }
      if (s.hang) {
        await new Promise((r) => res.on('close', r));
        return;
      }
      for (const [i, c] of (s.calls ?? []).entries())
        chunk({
          tool_calls: [
            {
              index: i,
              id: `call_${i}_${Date.now()}`,
              type: 'function',
              function: { name: c.name, arguments: JSON.stringify(c.args) },
            },
          ],
        });
      chunk({}, s.calls?.length ? 'tool_calls' : 'stop');
      if (!s.noUsage)
        res.write(
          `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: req.body.model, choices: [], usage: { prompt_tokens: 1000, completion_tokens: 50, total_tokens: 1050 } })}\n\n`,
        );
      res.end('data: [DONE]\n\n');
    },
    (f) => f.models ?? { object: 'list', data: [{ id: 'model-a', object: 'model' }] },
  );
}

// Anthropic's messages API, streamed as SSE
export function fakeAnthropic(): Promise<FakeServer> {
  return fakeServer(
    async (_req, s, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const ev = (type: string, data: object) =>
        res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      ev('message_start', {
        message: {
          id: 'msg_1',
          type: 'message',
          role: 'assistant',
          model: 'claude-x',
          content: [],
          stop_reason: null,
          usage: { input_tokens: 2000, output_tokens: 1 },
        },
      });
      let i = 0;
      if (s.text?.length) {
        ev('content_block_start', { index: i, content_block: { type: 'text', text: '' } });
        for (const w of s.text) ev('content_block_delta', { index: i, delta: { type: 'text_delta', text: w } });
        ev('content_block_stop', { index: i });
        i++;
      }
      if (s.hang) {
        await new Promise((r) => res.on('close', r));
        return;
      }
      for (const c of s.calls ?? []) {
        ev('content_block_start', {
          index: i,
          content_block: { type: 'tool_use', id: `toolu_${i}_${Date.now()}`, name: c.name, input: {} },
        });
        ev('content_block_delta', {
          index: i,
          delta: { type: 'input_json_delta', partial_json: JSON.stringify(c.args) },
        });
        ev('content_block_stop', { index: i });
        i++;
      }
      ev('message_delta', {
        delta: { stop_reason: s.calls?.length ? 'tool_use' : 'end_turn' },
        usage: { output_tokens: 40 },
      });
      ev('message_stop', {});
      res.end();
    },
    (f) =>
      f.models ?? {
        data: [{ id: 'claude-x', display_name: 'Claude X', type: 'model' }],
        has_more: false,
      },
  );
}

// ── A daemon in a sandbox ──

export type Daemon = {
  dir: string;
  pid: number;
  env: NodeJS.ProcessEnv;
  client: () => Promise<Client>;
  // what the daemon wrote on stderr
  log: () => string;
  stop: () => Promise<void>;
};
export type Client = {
  socket: Socket;
  evs: any[];
  send: (o: object) => void;
  // the next event of that type not yet taken (waits for it)
  next: (type: string, ms?: number) => Promise<any>;
  end: () => void;
};

// HOME, XDG folders, history and socket in a temp folder, with a fake `dms` (the Island is not opened), a fake
// `secret-tool` (keyringDown: no secret service) and, when given, a fake `claude`; extra: more environment
export async function startDaemon(
  o: {
    extra?: NodeJS.ProcessEnv;
    dir?: string;
    claude?: string;
    keyringDown?: boolean;
    speed?: boolean;
    // a fake dms of the test's (it logs its calls in bin/dms.log first); else one that only logs
    dms?: string;
  } = {},
): Promise<Daemon> {
  const dir = o.dir ?? (await mkdtemp(join(tmpdir(), 'bmo-p-')));
  // the brains answer every message as picked, unless a test asks for the speed settings (quick commands, the
  // automatic model); a daemon started again on the same dir keeps the settings it saved
  const settings = join(dir, 'config', 'heybmo', 'providers.json');
  if (!o.speed && !existsSync(settings)) {
    await mkdir(join(settings, '..'), { recursive: true });
    await writeFile(settings, JSON.stringify({ speed: { quick: false, routing: { on: false } } }));
  }
  const bin = join(dir, 'bin');
  await mkdir(bin, { recursive: true });
  await writeFile(join(bin, 'secret-tool'), SECRET_TOOL);
  await writeFile(join(bin, 'dms'), `#!/bin/sh\necho "$@" >> "$(dirname "$0")/dms.log"\n${o.dms ?? ''}`);
  if (o.claude) await writeFile(join(bin, 'claude'), o.claude);
  for (const f of ['secret-tool', 'dms', ...(o.claude ? ['claude'] : [])]) await chmod(join(bin, f), 0o755);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    FAKE_KEYRING: join(dir, 'keyring.json'),
    ...(o.keyringDown ? { FAKE_KEYRING_DOWN: '1' } : {}),
    HOME: dir,
    XDG_RUNTIME_DIR: dir,
    XDG_CONFIG_HOME: join(dir, 'config'),
    XDG_CACHE_HOME: join(dir, 'cache'),
    XDG_DATA_HOME: join(dir, 'data'),
    BMO_HISTORY: join(dir, 'history.json'),
    BMO_MODELS_DEV_URL: 'http://127.0.0.1:9/none',
    ...o.extra,
  };
  delete env.BMO_CONFIRM;
  const d = spawn(process.execPath, [join(import.meta.dirname, '../src/main.ts'), '--serve'], {
    env,
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let log = '';
  d.stderr.on('data', (b) => {
    log += b;
  });
  await new Promise<void>((r, j) => {
    const t = setTimeout(() => j(new Error(`daemon did not start: ${log}`)), 10000);
    const look = () => {
      if (log.includes('listening')) {
        clearTimeout(t);
        d.stderr.off('data', look);
        r();
      }
    };
    d.stderr.on('data', look);
  });
  const client = async (): Promise<Client> => {
    const socket = createConnection(join(dir, 'heybmo.sock')).on('error', () => {});
    await new Promise((r) => socket.once('connect', r));
    const evs: any[] = [];
    const waiters: (() => void)[] = [];
    createInterface({ input: socket }).on('line', (l) => {
      evs.push(JSON.parse(l));
      for (const w of waiters.splice(0)) w();
    });
    const taken = new Set<any>();
    const next = (type: string, ms = 10000) =>
      new Promise<any>((r, j) => {
        // a wait that timed out takes nothing more: the event it missed stays for the next wait (a card polled for
        // every 500 ms was taken by an old wait, never answered, under load)
        let over = false;
        const t = setTimeout(() => {
          over = true;
          j(new Error(`no ${type} event; got ${evs.map((e) => e.type).join(',')}\n${log.slice(-2000)}`));
        }, ms);
        const look = () => {
          if (over) return;
          const e = evs.find((x) => x.type === type && !taken.has(x));
          if (e) {
            taken.add(e);
            clearTimeout(t);
            r(e);
          } else waiters.push(look);
        };
        look();
      });
    return {
      socket,
      evs,
      send: (o) => socket.write(`${JSON.stringify(o)}\n`),
      next,
      end: () => socket.end(),
    };
  };
  return {
    dir,
    pid: d.pid ?? 0,
    env,
    client,
    log: () => log,
    stop: () =>
      new Promise<void>((r) => {
        if (d.exitCode !== null) return r();
        const t = setTimeout(() => d.kill('SIGKILL'), 3000);
        d.once('exit', () => {
          clearTimeout(t);
          r();
        });
        d.kill();
      }),
  };
}

// a voice that says nothing
const silent = { warm() {}, begin: () => 'u', add() {}, end() {}, line() {}, stop() {}, close() {}, setEngine() {} };

// a conversation whose brain streams `reply` in small pieces and keeps what it was asked; quick: the quick
// commands on, their install_updates finding nothing to update (the gags' tests)
export async function streamingConversation(rand: () => number, reply: string, quick = false) {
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
