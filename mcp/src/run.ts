// Running a command for a tool, and turning what it gave into the tool's answer (secrets masked).
import { execFile, spawn } from 'node:child_process';
import { type Island, tell } from './island.ts';
import { maskSecrets } from './safety/mask.ts';

// characters of command output handed back to the model
const OUT_MAX = 20000;

export type Run = { code: number; out: string };

export function run(
  cmd: string,
  args: string[],
  opts: { timeout?: number; cwd?: string; input?: string } = {},
): Promise<Run> {
  return new Promise((done) => {
    const child = execFile(
      cmd,
      args,
      { timeout: opts.timeout ?? 15000, cwd: opts.cwd, maxBuffer: 8 << 20 },
      (err, stdout, stderr) => {
        // a command this PC does not have: the chat may offer the package it comes in
        if ((err as NodeJS.ErrnoException | null)?.code === 'ENOENT' && !cmd.includes('/'))
          tell({ type: 'missing', program: cmd }).catch(() => {});
        const out = (stdout + (stderr ? (stdout ? '\n' : '') + stderr : '')).trim();
        done({
          code: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
          out: out || (err && !stdout && !stderr ? String(err.message) : out),
        });
      },
    );
    child.stdin?.on('error', () => {}); // EPIPE: it ended without reading its input
    if (opts.input !== undefined) child.stdin?.end(opts.input);
  });
}

// Runs a command, handing its output to the Island (masked, at most ten times a second) as it comes; Stop or the
// time limit ends it
export function stream(cmd: string, args: string[], cwd: string, io: Island | null, ms = 600000): Promise<Run> {
  return new Promise((done) => {
    // its own process group: Stop ends every stage of a pipeline, not only bash (they would hold the pipe open)
    const p = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    let out = '';
    let shown = '';
    let tick: ReturnType<typeof setTimeout> | undefined;
    let ended = false;
    const flush = () => {
      tick = undefined;
      if (shown) io?.out(maskSecrets(shown));
      shown = '';
    };
    const take = (t: string) => {
      if (ended) return;
      out = (out + t).slice(-2 * OUT_MAX);
      if (!io) return;
      shown = (shown + t).slice(-OUT_MAX);
      tick ??= setTimeout(flush, 100);
    };
    // whole characters, even when one is split across two reads
    p.stdout.setEncoding('utf8');
    p.stderr.setEncoding('utf8');
    p.stdout.on('data', take);
    p.stderr.on('data', take);
    // pkexec's root group refuses the signal (EPERM), and a failed spawn has no pid; what ignores SIGTERM gets SIGKILL
    const kill = (sig: NodeJS.Signals = 'SIGTERM') => {
      try {
        process.kill(-(p.pid as number), sig);
      } catch {
        p.kill(sig);
      }
      if (sig === 'SIGTERM') setTimeout(kill, 3000, 'SIGKILL').unref();
    };
    const t = setTimeout(kill, ms);
    io?.onStop(kill);
    p.on('error', (e: NodeJS.ErrnoException) => {
      out += String(e.message);
      if (e.code === 'ENOENT' && !cmd.includes('/')) tell({ type: 'missing', program: cmd }).catch(() => {});
    });
    const end = (code: number | null) => {
      if (ended) return;
      ended = true;
      clearTimeout(t);
      clearTimeout(tick);
      flush();
      io?.done(code ?? 1);
      done({ code: code ?? 1, out: out.trim() });
    };
    p.on('close', end);
    // something left running in the background (firefox &, setsid) holds the pipes open: answer once bash is gone,
    // and keep draining them so the app never gets SIGPIPE
    p.on('exit', (code) => setTimeout(end, 500, code));
  });
}

// What goes back to the model, its secrets masked; tail: a long output keeps its end (a command's newest lines)
export const text = (raw: string, isError = false, tail = false) => {
  const s = maskSecrets(raw);
  const cut = tail ? '[… cut]\n' + s.slice(-OUT_MAX) : s.slice(0, OUT_MAX) + '\n[… cut]';
  return {
    content: [{ type: 'text' as const, text: s.length > OUT_MAX ? cut : s }],
    isError,
  };
};
export const ok = (r: Run) => text(r.out || (r.code === 0 ? 'ok' : 'failed'), r.code !== 0, true);
export const refused = text('Denied by the user.', true);
// the card had no answer: the user did not say no
export const unanswered = text(
  'Nobody answered the card in time: nothing was done. Do not say the user refused; ask again if it still matters.',
  true,
);
export const refusal = (yes: boolean | null) => (yes === null ? unanswered : refused);
