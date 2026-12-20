// llama-server in router mode, run by the daemon when a local model is first asked: one process on 127.0.0.1 and a
// free port that serves every folder of llama/models under its name, loads a model at its first request (two at
// most: the main one and the routing one) and, in Settings › Local AI › Memory's onUse, lets it sleep after the idle
// time (the weights and the cache leave the VRAM and the RAM); else it keeps it until the daemon stops it (the chat
// closed, or the daemon quits). Stopped by its own PID only.
import { type ChildProcess, spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import type { LocalKeep } from '../../../shared/protocol.ts';
import { named } from '../names.ts';
import { BrainError } from '../providers/types.ts';
import type { Engine } from './engine.ts';

export type Memory = { keep: LocalKeep; idleMin: number };
// BMO's prompt and tools take about 9k tokens (llama-server.log, 2026-12-20): 16k left the conversation 7k, a few
// turns with tools. 32k and one slot: picks.ts doubles the KV cache measured at 16k, exact for full-attention models
// and more than enough for sliding-window ones, whose global layers alone grow (Gemma 4 12B: 8.1 GB at 16k)
export const CONTEXT = 32768;

// A server left by a daemon that died without stopping it (its PID in server.pid): stopped if that PID still runs
// this engine's llama-server, and only then
export function reap(pidFile: string, exe: string): void {
  try {
    const pid = Number(readFileSync(pidFile, 'utf8'));
    if (pid > 1 && readlinkSync(`/proc/${pid}/exe`) === exe) process.kill(pid, 'SIGTERM');
  } catch {}
}

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const s = createServer();
    s.once('error', fail).listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => done(port));
    });
  });
}

export function serverArgs(models: string, port: number, m: Memory): string[] {
  return [
    ...['--models-dir', models, '--host', '127.0.0.1', '--port', String(port), '--no-webui'],
    ...['--models-max', '2', '-c', String(CONTEXT), '-np', '1', '--reasoning', 'off'],
    ...['--sleep-idle-seconds', m.keep === 'onUse' ? String(Math.max(60, Math.round(m.idleMin * 60))) : '-1'],
  ];
}

export class Runner {
  private child: ChildProcess | null = null;
  private base = '';
  private starting: Promise<string> | null = null;
  private readonly engine: () => Engine | null;
  private readonly models: string;
  private readonly memory: () => Memory;
  private readonly log: string;

  constructor(o: { engine: () => Engine | null; models: string; memory: () => Memory; log: string }) {
    this.engine = o.engine;
    this.models = o.models;
    this.memory = o.memory;
    this.log = o.log;
  }

  running(): boolean {
    return !!this.child;
  }

  // the server's OpenAI base URL, started if needed
  url(): Promise<string> {
    if (this.child && this.base) return Promise.resolve(this.base);
    this.starting ??= this.start().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  private async start(): Promise<string> {
    const engine = this.engine();
    if (!engine) throw new BrainError('down', 'The local AI is not installed yet: Settings › Local AI.');
    const exe = join(engine.dir, 'llama-server');
    const pidFile = join(dirname(this.log), 'server.pid');
    reap(pidFile, exe);
    const port = await freePort();
    mkdirSync(dirname(this.log), { recursive: true });
    const fd = openSync(this.log, 'w');
    // shown as bmo-local-ai; its /proc/PID/exe stays exe, which reap() compares
    const child = spawn(named('bmo-local-ai', exe), serverArgs(this.models, port, this.memory()), {
      cwd: engine.dir,
      stdio: ['ignore', fd, fd],
    });
    closeSync(fd);
    if (child.pid) writeFileSync(pidFile, String(child.pid));
    // known at once, so a stop() while it starts still reaches it
    this.child = child;
    const exited = new Promise<void>((done) => child.once('exit', () => done()));
    child.once('exit', () => {
      if (this.child === child) {
        this.child = null;
        this.base = '';
      }
    });
    child.once('error', () => {});
    const base = `http://127.0.0.1:${port}`;
    for (const t0 = Date.now(); ; ) {
      const up = await fetch(`${base}/health`, { signal: AbortSignal.timeout(1000) }).then(
        (r) => r.ok,
        () => false,
      );
      if (this.child !== child) throw new BrainError('down', 'The local AI was stopped.');
      if (up) break;
      if (child.exitCode !== null || child.signalCode !== null || Date.now() - t0 > 20000) {
        this.stop();
        throw new BrainError('down', `The local AI did not start (its log: ${this.log}).`);
      }
      await Promise.race([exited, new Promise((r) => setTimeout(r, 100))]);
    }
    this.base = `${base}/v1`;
    return this.base;
  }

  // the model is loaded now rather than at the first message
  async load(model: string): Promise<void> {
    const base = (await this.url()).replace(/\/v1$/, '');
    await fetch(`${base}/models/load`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model }),
    }).catch(() => {});
  }

  stop(): void {
    const c = this.child;
    this.child = null;
    this.base = '';
    if (c && c.exitCode === null && c.signalCode === null) {
      c.kill('SIGTERM');
      setTimeout(() => c.exitCode === null && c.signalCode === null && c.kill('SIGKILL'), 3000).unref();
    }
  }
}
