// How each of BMO's own items gets into his folder (~/.local/share/heybmo), with no root: uv (his private copy,
// pinned), the light voice (a Python venv with Piper, checked by saying a line never played), whisper.cpp (built
// here, for the GPU with Vulkan or for the processor; or the official build when one exists for this PC), the
// hearing model and the silence detector, transcribe.cpp for Cohere Nano (built for the processor) and its model,
// and the expressive voice (its venv, Chatterbox's weights, the interjection takes heyBMO ships). Every download is
// pinned to its sha256 (catalog.ts). The engine of the local AI is local/engine.ts's (installer.ts calls it). Each
// step runs again from where it stopped: a download resumes its .part, a venv or a clone already there is kept.
import { cp, lstat, mkdir, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { arch, homedir } from 'node:os';
import { join } from 'node:path';
import type { InstallErrorKind, VoiceDevice } from '../../../shared/protocol.ts';
import { unpack } from '../local/engine.ts';
import { type Hardware, voiceDevice } from '../local/hardware.ts';
import { IMAGE } from '../searxng.ts';
import { FILES, type Pinned } from './catalog.ts';
import { cudaEnv, neoEnv, prefill, sysEnv } from './prefill.ts';

export type Ctx = {
  data: string;
  cache: string;
  // heyBMO's folder (speech-worker.py, the shipped takes)
  root: string;
  hw: Hardware;
  // build dictation for the processor, even with Vulkan (after a failed GPU build)
  cpu: boolean;
  signal: AbortSignal;
  progress: (pct: number, phase: string) => void;
  // runs a command (throws with its output's end when it fails); pct reads a line's progress
  run: (
    argv: string[],
    o?: { env?: Record<string, string>; cwd?: string; input?: string; pct?: (line: string) => number | null },
  ) => Promise<string>;
  // a pinned file, resumed and checked; [from, to]: the part of the step's bar it fills
  download: (f: Pinned, file: string, span: [number, number]) => Promise<void>;
  // the uv to run: BMO's own copy, else the system's
  uv: string;
};

// a step's own error, of a kind the page explains (a failed build: dictation offers the processor's build)
export class StepError extends Error {
  readonly kind: InstallErrorKind;
  constructor(kind: InstallErrorKind, message: string) {
    super(message);
    this.kind = kind;
  }
}

export const paths = (data: string) => ({
  uv: join(data, 'uv', 'uv'),
  piper: join(data, 'piper', 'bin', 'python'),
  whisper: join(data, 'whisper', 'build', 'bin', 'whisper-cli'),
  transcribe: join(data, 'transcribe', 'build', 'bin', 'transcribe-cli'),
  models: join(data, 'models'),
  expressive: join(data, 'expressive'),
});

// the Pythons uv fetches and its cache stay in BMO's folders, so Remove everything takes them too
const uvEnv = (c: Ctx) => ({
  UV_PYTHON_INSTALL_DIR: join(c.data, 'python'),
  UV_CACHE_DIR: join(c.cache, 'uv'),
  // Fedora's /etc/uv/uv.toml forbids it: no voice on a PC without the Python asked for
  UV_PYTHON_DOWNLOADS: 'automatic',
});

async function uv(c: Ctx): Promise<void> {
  const f = FILES.uv[arch() === 'arm64' ? 'arm64' : 'x64'];
  const tar = join(c.data, 'downloads', 'uv.tar.gz');
  c.progress(0, 'Downloading uv');
  await c.download(f, tar, [0, 90]);
  await unpack(tar, join(c.data, 'uv'));
  await rm(tar, { force: true });
}

async function piper(c: Ctx): Promise<void> {
  const venv = join(c.data, 'piper');
  const py = join(venv, 'bin', 'python');
  c.progress(5, 'Getting Python 3.12');
  await c.run([c.uv, 'venv', '--python', '3.12', '--allow-existing', venv], { env: uvEnv(c) });
  c.progress(30, 'Installing Piper');
  await c.run([c.uv, 'pip', 'install', '--python', py, 'piper-tts[alignment]==1.9.1'], { env: uvEnv(c) });
  // a short line, synthesized and never played: the venv, the voice and its phoneme timings together
  c.progress(90, 'Checking his voice');
  const out = await c.run([py, join(c.root, 'daemon', 'src', 'speech-worker.py')], {
    input: '{"type":"say","id":"check","text":"Beemo can talk."}\n',
  });
  if (!out.includes('"phonemes": [["')) throw new Error('Piper installed, but the voice check failed');
}

async function piperfr(c: Ctx): Promise<void> {
  const dir = join(c.data, 'models');
  c.progress(0, 'Downloading his French');
  // the model last: it is what says the voice is there
  const [config, model] = FILES.piperfr;
  await c.download(config, join(dir, config.name), [0, 2]);
  await c.download(model, join(dir, model.name), [2, 100]);
}

// VoxCPM2, in a venv of its own; the voice it speaks with is the user's (voxcpm2/voice) or the one heyBMO ships
async function voxcpm2(c: Ctx): Promise<void> {
  const home = join(c.data, 'expressive', 'voxcpm2');
  const py = join(home, 'venv', 'bin', 'python');
  const device = voiceDevice(c.hw) || 'cuda'; // the catalog offers it only with one (Effective.na)
  const torch = TORCH[device];
  // the weights take their name once whole: their folder says the voice is there (speech.ts)
  const [hf, part] = [join(home, 'hf'), join(home, 'hf.part')];
  const env = { ...uvEnv(c), HF_HOME: part };
  await mkdir(home, { recursive: true });
  c.progress(2, 'Getting Python 3.12');
  await c.run([c.uv, 'venv', '--python', '3.12', '--allow-existing', join(home, 'venv')], { env });
  c.progress(4, 'Installing PyTorch and VoxCPM2 (the big part)');
  const pip = [c.uv, 'pip', 'install', '--python', py, '--index-strategy', 'unsafe-best-match'];
  await c.run([...pip, '--extra-index-url', torch.index, 'voxcpm==2.0.3', ...torch.pins], { env });
  await writeFile(join(home, 'device'), device);
  const have = await readdir(hf).then(
    () => true,
    () => false,
  );
  if (!have) {
    c.progress(50, 'Downloading his voice’s weights');
    await c.run([join(home, 'venv', 'bin', 'hf'), 'download', 'openbmb/VoxCPM2'], { env });
    await rename(part, hf);
  }
  // a line made and never played: the voice checked, and the GPU's code compiled now rather than at his first words
  c.progress(85, 'Preparing his voice for your graphics card');
  const gpu = device === 'xpu' ? { ...neoEnv(join(c.cache, 'neo')), ...sysEnv(home) } : cudaEnv(join(c.cache, 'cuda'));
  const out = await c.run([py, join(c.root, 'daemon', 'src', 'speech-voxcpm2.py')], {
    env: {
      ...gpu,
      BMO_EXPRESSIVE: join(c.data, 'expressive'),
      BMO_PIPER: paths(c.data).piper,
      BMO_VOICE_DEVICE: device,
      BMO_VOICE_LOAD_WAIT_S: '1200',
    },
    input: '{"type":"say","id":"check","text":"Bimo parle français.","lang":"fr"}\n',
  });
  if (!out.includes('"engine": "expressive"')) throw new Error('VoxCPM2 installed, but the voice check failed');
}

async function whisper(c: Ctx): Promise<void> {
  const dir = join(c.data, 'whisper');
  const vulkan = c.hw.vulkan && c.hw.gpus.length > 0 && !c.cpu;
  const binary = FILES.whisper[vulkan ? 'vulkan' : 'cpu'];
  if (binary) {
    const tar = join(c.data, 'downloads', 'whisper.tar.gz');
    await c.download(binary, tar, [0, 95]);
    await unpack(tar, join(dir, 'build'));
    await rm(tar, { force: true });
    return;
  }
  const src = join(dir, 'src');
  const build = join(dir, 'build');
  const have = await readdir(join(src, '.git')).then(
    () => true,
    () => false,
  );
  if (!have) {
    c.progress(0, 'Fetching whisper.cpp');
    await rm(src, { recursive: true, force: true });
    await c.run(['git', 'clone', '--depth', '1', '--branch', FILES.whisperGit.tag, FILES.whisperGit.url, src]);
  }
  c.progress(8, vulkan ? 'Preparing the build for your graphics card' : 'Preparing the build for the processor');
  const flags = [`-DGGML_VULKAN=${vulkan ? 'ON' : 'OFF'}`, '-DCMAKE_BUILD_TYPE=Release', '-DWHISPER_BUILD_TESTS=OFF'];
  try {
    await c.run(['cmake', '-S', src, '-B', build, ...flags]);
    c.progress(12, 'Building whisper.cpp');
    await c.run(
      ['cmake', '--build', build, '--config', 'Release', '--target', 'whisper-cli', '-j', String(c.hw.cores)],
      {
        // "[ 42%] Building CXX object …"
        pct: (l) => {
          const m = /^\[\s*(\d+)%\]/.exec(l);
          return m ? 12 + Math.round(Number(m[1]) * 0.88) : null;
        },
      },
    );
  } catch (e) {
    if (c.signal.aborted || !vulkan) throw e;
    throw new StepError('build', (e as Error).message);
  }
}

async function wmodel(c: Ctx): Promise<void> {
  const m = c.hw.vulkan && c.hw.gpus.length > 0 ? FILES.model.large : FILES.model.small;
  const dir = join(c.data, 'models');
  const split = Math.round((100 * m.mb) / (m.mb + FILES.vad.mb));
  c.progress(0, `Downloading ${m.name}`);
  await c.download(m, join(dir, m.name), [0, split]);
  c.progress(split, 'Downloading the silence detector');
  await c.download(FILES.vad, join(dir, FILES.vad.name), [split, 100]);
}

async function transcribe(c: Ctx): Promise<void> {
  const dir = join(c.data, 'transcribe');
  const src = join(dir, 'src');
  const build = join(dir, 'build');
  const have = await readdir(join(src, '.git')).then(
    () => true,
    () => false,
  );
  if (!have) {
    c.progress(0, 'Fetching transcribe.cpp');
    await rm(src, { recursive: true, force: true });
    await c.run(['git', 'clone', '--depth', '1', '--branch', FILES.transcribeGit.tag, FILES.transcribeGit.url, src]);
  }
  c.progress(10, 'Preparing Cohere’s engine for the processor');
  const flags = ['-DTRANSCRIBE_VULKAN=OFF', '-DCMAKE_BUILD_TYPE=Release', '-DTRANSCRIBE_BUILD_TESTS=OFF'];
  await c.run(['cmake', '-S', src, '-B', build, ...flags]);
  c.progress(15, 'Building Cohere’s engine');
  await c.run(
    ['cmake', '--build', build, '--config', 'Release', '--target', 'transcribe-cli', '-j', String(c.hw.cores)],
    {
      // "[ 42%] Building CXX object …"
      pct: (l) => {
        const m = /^\[\s*(\d+)%\]/.exec(l);
        return m ? 15 + Math.round(Number(m[1]) * 0.85) : null;
      },
    },
  );
}

async function cmodel(c: Ctx): Promise<void> {
  const m = FILES.cohereModel;
  c.progress(0, `Downloading ${m.name}`);
  await c.download(m, join(c.data, 'models', m.name), [0, 100]);
}

// The expressive voice: Python 3.11 with torch built for the PC's GPU (voiceDevice: CUDA 12.8, XPU or ROCm 7.1),
// recorded in the voice's folder (device) for the daemon, Chatterbox at the voice lab's commit and what its checks
// use, Chatterbox multilingual v3's weights and wav2vec2 (for the transcript check), then the Fish voice hybrid's
// takes and voice sample, shipped in assets/voice/expressive (CC-BY-NC-SA-4.0), so fish-speech never runs here.
// shortcut: the venv's pins are the voice lab's (2026-12, an RTX 5080); not installed from scratch on a second PC yet.
// one torch version for every GPU: each build's pins and the index that has them
export const TORCH: Record<VoiceDevice, { pins: string[]; index: string }> = {
  cuda: { pins: ['torch==2.11.0+cu128', 'torchaudio==2.11.0+cu128'], index: 'https://download.pytorch.org/whl/cu128' },
  xpu: { pins: ['torch==2.11.0+xpu', 'torchaudio==2.11.0+xpu'], index: 'https://download.pytorch.org/whl/xpu' },
  rocm: {
    pins: ['torch==2.11.0+rocm7.1', 'torchaudio==2.11.0+rocm7.1'],
    index: 'https://download.pytorch.org/whl/rocm7.1',
  },
};
export const CHATTERBOX_FILES = [
  've.pt',
  't3_mtl23ls_v3.safetensors',
  's3gen.pt',
  'grapheme_mtl_merged_expanded_v1.json',
  'conds.pt',
  'Cangjie5_TC.json',
];
// Chatterbox Nano, the fast expressive voice (Settings › Expressive voice › Fast, and Auto's when M3 has no room)
export const NANO_FILES = [
  've.safetensors',
  't3_nano_v1.safetensors',
  's3gen_meanflow.safetensors',
  'conds.pt',
  'added_tokens.json',
  'merges.txt',
  'special_tokens_map.json',
  'tokenizer_config.json',
  'vocab.json',
];
async function expressive(c: Ctx): Promise<void> {
  const home = join(c.data, 'expressive');
  const py = join(home, 'venv', 'bin', 'python');
  const env = { ...uvEnv(c), HF_HOME: join(home, 'hf') };
  const device = voiceDevice(c.hw) || 'cuda'; // the catalog offers the voice only with one (Effective.na)
  const torch = TORCH[device];
  c.progress(2, 'Getting Python 3.11');
  await c.run([c.uv, 'venv', '--python', '3.11', '--allow-existing', join(home, 'venv')], { env });
  // Chatterbox asks for torch 2.6, which does not run on the newest cards: the override keeps 2.11
  const overrides = join(home, 'overrides.txt');
  await mkdir(home, { recursive: true });
  await writeFile(overrides, `${torch.pins.join('\n')}\n`);
  c.progress(5, 'Installing PyTorch and Chatterbox (the big part)');
  await c.run(
    [
      c.uv,
      'pip',
      'install',
      '--python',
      py,
      '--index-strategy',
      'unsafe-best-match',
      '--extra-index-url',
      torch.index,
      '--override',
      overrides,
      ...torch.pins,
      `chatterbox-tts @ ${FILES.chatterbox}`,
      'praat-parselmouth==0.4.7',
      'jiwer==4.0.0',
    ],
    { env },
  );
  await writeFile(join(home, 'device'), device);
  c.progress(60, 'Downloading his voice’s weights');
  const hf = join(home, 'venv', 'bin', 'hf');
  await c.run([hf, 'download', 'ResembleAI/chatterbox', ...CHATTERBOX_FILES], { env });
  await c.run([hf, 'download', 'ResembleAI/chatterbox-nano', ...NANO_FILES], { env });
  c.progress(92, 'Downloading the speech checker');
  await c.run([hf, 'download', 'facebook/wav2vec2-base-960h'], { env });
  c.progress(93, 'Unpacking his interjections');
  await shipTakes(c.root, home);
  const worker = join(c.root, 'daemon', 'src', 'speech-expressive.py');
  // Intel's GPU code for the voice, compiled now by one load (minutes): his first words do not wait for it
  if (device === 'xpu') {
    c.progress(94, 'Preparing his voice for your graphics card');
    const env = { ...neoEnv(join(c.cache, 'neo')), BMO_EXPRESSIVE: home, BMO_VOICE_DEVICE: device };
    await c.run([py, worker, '--load'], { env }).catch((e) => {
      if (c.signal.aborted) throw e; // else the first load compiles it
    });
  }
  // the GPU code CUDA prepares for the voice, made now (~2 min): his first replies do not wait ~25 s for it
  if (device !== 'cuda') return;
  const cuda = join(c.cache, 'cuda');
  await prefill(async (n) => {
    c.progress(93 + n, 'Preparing his voice for your graphics card');
    try {
      await c.run([py, worker, '--load'], { env: { ...cudaEnv(cuda), BMO_EXPRESSIVE: home } });
      return true;
    } catch (e) {
      // not now (the GPU taken, say): the daemon fills it once BMO is idle
      if (c.signal.aborted) throw e;
      return false;
    }
  }, cuda);
}

// heyBMO's own takes (assets/voice/expressive) into the expressive voice's folder: the voice sample M3 clones, and the
// interjections, with "done" so the voice never makes them again
export async function shipTakes(root: string, home: string): Promise<void> {
  const from = join(root, 'assets', 'voice', 'expressive');
  await mkdir(join(home, 'fish'), { recursive: true });
  await cp(join(from, 'fish.wav'), join(home, 'fish', 'fish.wav'));
  await cp(join(from, 'fish.txt'), join(home, 'fish', 'fish.txt'));
  const takes = join(home, 'cache', 'hybrid-fish');
  await mkdir(takes, { recursive: true });
  for (const f of await readdir(join(from, 'hybrid-fish'))) await cp(join(from, 'hybrid-fish', f), join(takes, f));
  await writeFile(join(takes, 'done'), '');
}

// The bmo command: ~/.local/bin/bmo links scripts/bmo, then his frames are drawn into the cache (daemon/src/term)
export const bmoLink = (): string => join(homedir(), '.local', 'bin', 'bmo');
async function bmo(c: Ctx): Promise<void> {
  const link = bmoLink();
  // a bmo of the user's own (a file, not a link) is never replaced
  const was = await lstat(link).catch(() => null);
  if (was && !was.isSymbolicLink()) throw new StepError('other', `${link} is another program: BMO leaves it`);
  c.progress(5, 'Linking ~/.local/bin/bmo');
  await mkdir(join(homedir(), '.local', 'bin'), { recursive: true });
  await rm(link, { force: true });
  await symlink(join(c.root, 'scripts', 'bmo'), link);
  c.progress(10, 'Drawing his frames');
  await c.run([process.execPath, join(c.root, 'daemon', 'src', 'term', 'main.ts'), '--frames']);
}

// BMO's search engine: the pinned image, by its digest (podman checks it)
async function searxng(c: Ctx): Promise<void> {
  c.progress(0, 'Downloading the search engine');
  // podman's lines ("Copying blob 3 of 7"): a rough bar
  let blobs = 0;
  await c.run(['podman', 'pull', IMAGE], { pct: (l) => (/^Copying blob/.test(l) ? Math.min(90, ++blobs * 12) : null) });
}

export const STEPS: Record<string, (c: Ctx) => Promise<void>> = {
  uv,
  piper,
  piperfr,
  voxcpm2,
  whisper,
  wmodel,
  transcribe,
  cmodel,
  expressive,
  bmo,
  searxng,
};
