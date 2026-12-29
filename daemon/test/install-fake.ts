// The installer with fakes only, for the daemon's tests (install.test.ts) and the page's (test/qml/install.test.ts):
// a temp folder for BMO's, the commands it would run kept (pkexec, git, cmake… none runs), a probe that finds what
// the test says, a download that writes a byte, and the local AI's engine as a flag.
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { InstallState, ServerEvent } from '../../shared/protocol.ts';
import { effective, ITEMS, nameFor } from '../src/install/catalog.ts';
import type { Power, Probe } from '../src/install/detect.ts';
import { Installer, type Runner } from '../src/install/installer.ts';
import type { Hardware } from '../src/local/hardware.ts';

export const ROOT = join(import.meta.dirname, '../..');
export const tmp = () => mkdtemp(join(tmpdir(), 'bmo-install-'));
export const GPU: Hardware = {
  gpus: [{ vendor: 'nvidia', name: 'NVIDIA GeForce RTX 5080', vramMiB: 16303, shared: false }],
  ramMiB: 64000,
  ramGBs: 96,
  cores: 16,
  glibc: '2.42',
  vulkan: true,
  nvidia: { driver: 580, cap: 12 },
};
export const AMD: Hardware = {
  ...GPU,
  gpus: [{ vendor: 'amd', name: 'Radeon 780M', vramMiB: 4096, shared: true }],
  nvidia: null,
};
export const INTEL: Hardware = {
  ...GPU,
  gpus: [{ vendor: 'intel', name: 'Intel GPU', vramMiB: 31000, shared: true }],
  nvidia: null,
};
export const NONE: Hardware = { ...GPU, gpus: [], vulkan: false, nvidia: null };

// ── The installer, with fakes ──

export type Fake = {
  inst: Installer;
  data: string;
  ran: string[][];
  found: Set<string>;
  pc: { power: Power; online: boolean; freeMB: number; hw: Hardware; manager: Probe['manager']; atomic: boolean };
  states: InstallState[];
  // how many times the first run started (BMO's default shortcut)
  firstRuns: number;
  engine: { ok: boolean };
  // what the next root command does: 0 installs the packages, else its exit code and output
  sys: { code: number; out: string }[];
  // what dnf's dry run of a removal prints
  dry: string;
  // how long a root command takes, ms
  slow: number;
  dl: (
    url: string,
    file: string,
    o: { signal?: AbortSignal; progress?: (d: number, t: number) => void },
  ) => Promise<void>;
  build: { code: number };
};

export const BASE = ['git', 'node', 'pw-play', 'pw-record', 'secret-tool', 'claude', 'pkexec', 'nmcli', 'uv'];

export async function fake(o: { found?: string[]; hw?: Hardware; data?: string } = {}): Promise<Fake> {
  const data = o.data ?? (await tmp());
  const f = {
    data,
    ran: [] as string[][],
    found: new Set(o.found ?? BASE),
    pc: {
      power: { battery: null, onBattery: false } as Power,
      online: true,
      freeMB: 500000,
      hw: o.hw ?? GPU,
      manager: 'dnf' as Probe['manager'],
      atomic: false,
    },
    states: [] as InstallState[],
    firstRuns: 0,
    engine: { ok: false },
    sys: [] as { code: number; out: string }[],
    dry: '',
    slow: 0,
    dl: async (_url: string, file: string) => {
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, 'x');
    },
    build: { code: 0 },
  } as unknown as Fake;
  const run: Runner = async (argv, ro) => {
    f.ran.push(argv);
    const touch = async (p: string) => {
      await mkdir(dirname(p), { recursive: true });
      await writeFile(p, '');
    };
    if (argv.includes('--assumeno')) return { code: 1, out: f.dry };
    if (argv[0] === 'pkexec') {
      const r = f.sys.shift() ?? { code: 0, out: '' };
      if (f.slow) await new Promise((done) => setTimeout(done, f.slow));
      ro.line?.('Installing…');
      if (r.code === 0 && argv[2] === 'install')
        for (const i of ITEMS) {
          const e = effective(i.id, f.pc.hw, { worker: true, whisperBinary: false });
          if (e.kind === 'sys' && (e.pkgs ?? []).some((p) => argv.includes(nameFor('dnf', p))))
            for (const b of [...(e.bins ?? []), ...(e.files ?? [])]) f.found.add(b);
        }
      if (r.code === 0 && argv[2] === 'remove') for (const b of ['playerctl']) f.found.delete(b);
      return r;
    }
    // podman's store: an image pulled is found, one removed is not
    if (argv[0] === 'podman' && argv[1] === 'pull') f.found.add(argv[2]);
    if (argv[0] === 'podman' && argv[1] === 'rmi') f.found.delete(argv.at(-1) ?? '');
    // as uv does on Fedora, whose /etc/uv/uv.toml says "manual"
    if (argv[1] === 'venv' && ro.env?.UV_PYTHON_DOWNLOADS !== 'automatic')
      return { code: 2, out: "error: No interpreter found: Python downloads are set to 'manual'" };
    if (argv[1] === 'venv') await touch(join(argv.at(-1) ?? '', 'bin', 'python'));
    if (argv[0] === 'git') await mkdir(join(argv.at(-1) ?? '', '.git'), { recursive: true });
    if (argv[0] === 'cmake' && argv[1] === '--build') {
      ro.line?.('[ 42%] Building CXX object');
      if (f.build.code) return { code: f.build.code, out: 'ggml-vulkan.cpp: error: vulkan/vulkan.hpp: No such file' };
      const target = argv[argv.indexOf('--target') + 1] ?? 'whisper-cli';
      await touch(join(argv[2], 'bin', target));
    }
    if (argv[0].endsWith('/voxcpm2/venv/bin/hf')) await mkdir(ro.env?.HF_HOME ?? '', { recursive: true });
    else if (argv[0].endsWith('/hf')) await mkdir(join(data, 'expressive', 'hf'), { recursive: true });
    if (argv[1]?.endsWith('speech-worker.py'))
      return { code: 0, out: '{"type": "chunk", "phonemes": [["b", 0, 0.1]]}' };
    if (argv[1]?.endsWith('speech-voxcpm2.py')) return { code: 0, out: '{"type": "chunk", "engine": "expressive"}' };
    return { code: 0, out: '' };
  };
  f.inst = new Installer({
    data,
    cache: join(data, 'cache'),
    root: ROOT,
    run,
    download: (url, file, d) => f.dl(url, file, d ?? {}),
    legacyWhisper: join(data, 'no-legacy'),
    retryMs: 20,
    worker: join(ROOT, 'daemon', 'src', 'speech-worker.py'),
    probe: async () => ({
      found: new Set(f.found),
      manager: f.pc.manager,
      atomic: f.pc.atomic,
      os: 'Fedora Linux 45',
      hw: f.pc.hw,
      power: f.pc.power,
      net: { online: f.pc.online, metered: false },
      freeMB: f.pc.freeMB,
    }),
    power: async () => f.pc.power,
    firstRun: async () => f.firstRuns++,
    engine: {
      installed: () => f.engine.ok,
      install: async (_s, progress) => {
        progress(50, 100);
        f.engine.ok = true;
      },
      remove: async () => {
        f.engine.ok = false;
      },
      removeAll: async () => {
        f.engine.ok = false;
      },
      bytes: async () => ({ engine: 0, models: 0 }),
    },
  });
  f.inst.emit = (ev: ServerEvent) => {
    if (ev.type === 'install') f.states.push(ev.install);
  };
  return f;
}

export const settle = async (f: Fake) => {
  // 10 s at most: a GitHub runner took over one for the voice's many files
  for (let i = 0; i < 2000 && f.inst.awake() && !f.states.at(-1)?.sched.length; i++)
    await new Promise((r) => setTimeout(r, 5));
  return f.inst.state();
};
