// The expressive voice's CUDA cache filled ahead, so that it loads in ~10 s from the first time, not ~25 s. CUDA's
// driver prepares ~0.5 GB of GPU code for M3, kept in a cache of the voice's own (cudaEnv, speech.ts), but a load
// writes only a third to half of what it prepares. So the worker loads alone (speech-expressive.py --load) until a
// load adds under 5 MB (3 to 5 loads, ~2 min of GPU), and a marker records it with the driver's version: a new driver
// throws the cache away. The installer runs it at the end of the voice's install (steps.ts); a voice installed before
// waits for BMO to be idle (Prefill, server.ts).
import type { ChildProcess } from 'node:child_process';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { lstat, mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { VoiceDevice, VoiceEngine, VoiceMode } from '../../../shared/protocol.ts';
import { CACHE_DIR } from '../config.ts';

export const CUDA_DIR = join(CACHE_DIR, 'cuda');
const MARKER = 'heybmo-prefilled';
const MAX_LOADS = 6;
const GROWN = 5 * 2 ** 20;
// BMO is idle this long after the user's last word, message or opening of the Island
export const QUIET_MS = 2 * 60_000;
// the GPU is someone else's (a game, a model) above this use
const BUSY_GPU = 20;

// the worker's CUDA cache: its own, up to 4 GiB (in the shared ~/.nv one, 1 GiB, every CUDA program pushes some out)
export const cudaEnv = (dir = CUDA_DIR) => ({ CUDA_CACHE_PATH: dir, CUDA_CACHE_MAXSIZE: String(2 ** 32) });

// Intel's: the GPU code its driver compiles for the voice (torch 2.11 ships none made ahead for every Intel GPU: on an
// Arc B390, ~7 min at the first load), kept in a cache of the voice's own, up to 4 GiB (its shared one keeps 1 GiB)
// (the driver caches nothing in a folder that is not there: it does not make it, and every load compiled again)
export function neoEnv(dir = join(CACHE_DIR, 'neo')) {
  mkdirSync(dir, { recursive: true });
  return { NEO_CACHE_PERSISTENT: '1', NEO_CACHE_DIR: dir, NEO_CACHE_MAX_SIZE: String(2 ** 32) };
}

// What torch.compile builds Intel's code against (Level Zero's headers and loader), from the voice's own folder where
// the system has none
export function sysEnv(home: string): Record<string, string> {
  const sys = join(home, 'sys');
  if (!existsSync(sys)) return {};
  const add = (name: string, dir: string) => [join(sys, dir), process.env[name]].filter(Boolean).join(':');
  return {
    CPATH: add('CPATH', 'include'),
    LIBRARY_PATH: add('LIBRARY_PATH', 'lib64'),
    LD_LIBRARY_PATH: add('LD_LIBRARY_PATH', 'lib64'),
  };
}

// the NVIDIA driver's version ("620.85.02"), '' without one
export function driverVersion(file = '/proc/driver/nvidia/version'): string {
  try {
    return readFileSync(file, 'utf8').match(/\s(\d+\.\d+(?:\.\d+)?)\s/)?.[1] ?? '';
  } catch {
    return '';
  }
}

// filled for this driver
export function prefilled(dir = CUDA_DIR, driver = driverVersion()): boolean {
  try {
    return readFileSync(join(dir, MARKER), 'utf8') === driver;
  } catch {
    return false;
  }
}

// The size of a folder, its links not followed (the files are BMO's own, not what they point to)
export async function du(path: string): Promise<number> {
  const s = await lstat(path).catch(() => null);
  if (!s) return 0;
  if (!s.isDirectory()) return s.isSymbolicLink() ? 0 : s.size;
  let n = 0;
  for (const e of await readdir(path).catch(() => [])) n += await du(join(path, e));
  return n;
}

// Loads until one adds under 5 MB, or 6 have run; then the marker. load(n) runs a worker that loads the voice and
// quits: false when it failed or was stopped, and then no marker (the next time goes on from the cache as it is)
export async function prefill(
  load: (n: number) => Promise<boolean>,
  dir = CUDA_DIR,
  driver = driverVersion(),
): Promise<boolean> {
  let size = await du(dir);
  for (let n = 1; n <= MAX_LOADS; n++) {
    if (!(await load(n))) return false;
    const grew = (await du(dir)) - size;
    size += grew;
    if (grew < GROWN) break;
  }
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, MARKER), driver);
  return true;
}

// the cache is worth filling: the voice would be loaded (Voice not Off, the engine Expressive or Auto: Light never loads
// it), its files there, on CUDA (no other GPU keeps such a cache), on AC power. Switched to Expressive later, the next
// tick starts it
export function wantPrefill(
  mode: VoiceMode,
  engine: VoiceEngine,
  m: { installed: boolean; device: VoiceDevice | ''; battery: boolean },
): boolean {
  return mode !== 'off' && engine !== 'light' && m.installed && m.device === 'cuda' && !m.battery;
}

// What the daemon knows when it thinks of filling the cache. wanted: wantPrefill, and not filled for this driver; voice: the expressive worker loaded; localAI: the local AI awake; busy: a reply
// runs; quietMs: since the user's last word, message or opening of the Island; needMb: the VRAM the voice holds and a
// margin (AUTO_FREE_MB); gpu: the GPU now, asked last (nvidia-smi is slow)
export type Idle = {
  wanted: boolean;
  voice: boolean;
  localAI: boolean;
  busy: boolean;
  quietMs: number;
  needMb: number;
  gpu: () => { freeMb: number; use: number };
};

// Not while a voice, the local AI or a game holds the GPU, nor a reply runs, nor before the user is gone two minutes
export function mayPrefill(s: Idle): boolean {
  if (!s.wanted || s.voice || s.localAI || s.busy || s.quietMs < QUIET_MS) return false;
  const g = s.gpu();
  return g.freeMb >= s.needMb && g.use < BUSY_GPU;
}

// the GPU's free VRAM and use (%), none when nvidia-smi fails
export function gpuNow(): { freeMb: number; use: number } {
  try {
    const [free, use] = execFileSync(
      'nvidia-smi',
      ['--query-gpu=memory.free,utilization.gpu', '--format=csv,noheader,nounits'],
      { encoding: 'utf8', timeout: 3000 },
    )
      .split('\n')[0]
      .split(',')
      .map(Number);
    return { freeMb: free || 0, use: Number.isFinite(use) ? use : 100 };
  } catch {
    return { freeMb: 0, use: 100 };
  }
}

// idle: what the daemon knows; spawn: the worker loading the voice alone
type Hooks = {
  idle: () => Idle;
  spawn: () => ChildProcess;
  dir?: string;
  driver?: string;
  log?: (line: string) => void;
};

// The daemon's: fills the cache once, when BMO is idle (tick, every minute); a load stops at once when the user comes
// back (stop). Two loads that fail and it gives up until the daemon starts again
export class Prefill {
  private child: ChildProcess | null = null;
  private running = false;
  private failed = 0;
  private readonly o: Hooks;
  constructor(o: Hooks) {
    this.o = o;
  }

  // the daemon stays up for it
  awake(): boolean {
    return this.running || (this.failed < 2 && this.o.idle().wanted);
  }

  tick(): void {
    if (this.running || this.failed >= 2 || !mayPrefill(this.o.idle())) return;
    this.running = true;
    const log = this.o.log ?? ((l: string) => console.error(l));
    log('bmo: voice cache: filling it');
    prefill((n) => this.load(n), this.o.dir, this.o.driver)
      .then((done) => log(done ? 'bmo: voice cache: filled' : 'bmo: voice cache: stopped, again when BMO is idle'))
      .catch((e) => log(`bmo: voice cache: ${e?.message}`))
      .finally(() => {
        this.running = false;
      });
  }

  // the user is back: the load ends now (its VRAM with it)
  stop(): void {
    this.child?.kill('SIGKILL');
  }

  private load(n: number): Promise<boolean> {
    if (n > 1 && !mayPrefill(this.o.idle())) return Promise.resolve(false);
    return new Promise((r) => {
      const c = this.o.spawn();
      this.child = c;
      let over = false;
      const end = (code: number | null) => {
        if (over) return;
        over = true;
        this.child = null;
        // killed (stop) is no failure
        if (code !== 0 && code !== null) this.failed++;
        r(code === 0);
      };
      c.on('error', () => end(1));
      c.on('exit', end);
    });
  }
}
