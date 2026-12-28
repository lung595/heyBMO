// BMO's voice: a speech worker turns each sentence into sound and mouth timings, pw-play plays an utterance's
// sentences one after the other at the system's volume, and each sentence's mouth shapes go out to the face, timed
// to when its sound starts. stop() silences him at once: the player is killed, the worker drops what waits, the
// face goes back to rest. The workers speak the same protocol: Piper (speech-worker.py, light) and the expressive
// voice (speech-expressive.py, Chatterbox; speech-voxcpm2.py, VoxCPM2), picked by Settings › Voice engine and the PC
// each time one starts. A worker loads on use and is unloaded after 10 minutes without a word, which frees the
// expressive one's VRAM. Each sentence carries its language: French is VoxCPM2's, else the light voice's French model's;
// with neither, a French one stays unsaid (its text is on the screen).
import { type ChildProcessByStdio, spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import type { ExpressiveVoice, ServerEvent, VoiceDevice, VoiceEngine } from '../../shared/protocol.ts';
import { DATA_DIR, sleepMs } from './config.ts';
import { duck } from './duck.ts';
import { LOW_BATTERY } from './install/plan.ts';
import { cudaEnv, gpuNow, neoEnv, sysEnv } from './install/prefill.ts';
import { measure } from './latency.ts';
import { clearLang, Sentences, type SpokenLang, type SpokenMood, speakable } from './say-block.ts';
import { type Song, singEvent, sungShapes } from './sing.ts';
import { envelope, type Phoneme, visemes } from './visemes.ts';

// The venv's python (scripts/install-voice.sh), the worker it runs and the voice it loads
export const PIPER = process.env.BMO_PIPER || join(DATA_DIR, 'piper/bin/python');
const WORKER = join(import.meta.dirname, 'speech-worker.py');
const MODEL = process.env.BMO_VOICE_MODEL || join(import.meta.dirname, '../../assets/voice/bmo.onnx');
// The light voice's French, its own model (install/steps.ts, piperfr)
export const MODEL_FR = process.env.BMO_VOICE_MODEL_FR || join(DATA_DIR, 'models/fr_FR-siwis-medium.onnx');
// VoxCPM2's voice when the user has none of his own in voxcpm2/voice
const SHIPPED = join(import.meta.dirname, '../../assets/voice/french/voice.json');
// The expressive voice's venv, weights and voice prompt (venv/, hf/, ref.wav, rvc/), big: symlinks into the voice
// lab for now, an installer later
export const EXPRESSIVE = process.env.BMO_EXPRESSIVE || join(DATA_DIR, 'expressive');
export const EXPRESSIVE_WORKER = join(import.meta.dirname, 'speech-expressive.py');
// VoxCPM2 has a folder of its own in there (its venv, its weights, the user's clips) and its own worker
const homeOf = (voice: ExpressiveVoice) => (voice === 'voxcpm2' ? join(EXPRESSIVE, 'voxcpm2') : EXPRESSIVE);
export const expressiveCommand = (voice: ExpressiveVoice): [python: string, worker: string] => [
  join(homeOf(voice), 'venv/bin/python'),
  voice === 'voxcpm2' ? join(import.meta.dirname, 'speech-voxcpm2.py') : EXPRESSIVE_WORKER,
];
// A voice not used this long is unloaded (the expressive one holds 3 to 4.3 GB of VRAM, VoxCPM2 6): Settings › General › Sleep
// after (setIdle), 5 minutes until a chat says it; BMO_VOICE_IDLE_MS wins
const IDLE_MS = Number(process.env.BMO_VOICE_IDLE_MS) || 5 * 60_000;
// VoxCPM2 could not load (a wrong voice.json, memory taken meanwhile): tried again after this long, not at each use, as
// a reply waits for a load
const RETRY_MS = 5 * 60_000;
// Auto leaves the GPU alone below this much free VRAM (what the voice holds, and a margin): a game or a model
// already uses it. A hybrid holds M3 alone: fish-speech only made its takes, once. Short of it for its voice, Auto
// takes the fast one (Chatterbox Nano) when that fits
export const AUTO_FREE_MB: Record<ExpressiveVoice, number> = {
  'hybrid-bmo': 4500,
  'hybrid-fish': 4500,
  m3: 4500,
  fish: 3000,
  fast: 3500,
  voxcpm2: 7500,
};
// Auto takes the expressive voice on these GPUs only: quick enough that his first words come in time (RTX 5080: a
// sentence's first sound in ~0.7 s). Elsewhere Expressive still turns it on. An Arc B390 (XPU, 2026-12-14) takes ~5 s
// a sentence (1.1 to 1.3x real time): too slow for Auto. ROCm is not measured yet
export const AUTO_ON: Record<VoiceDevice, boolean> = { cuda: true, xpu: false, rocm: false };
// From a write to pw-play to the sound being heard: pw-play's own part (its 20 ms buffer; started on a recorded line,
// it takes as long to play its first sound), then what the output holds, asked of PipeWire (latency.ts): 10 ms on
// a wired output, which makes the 30 ms measured there (a second of silence written is played within 10 ms of a
// second; a 630 ms clip in 650 ms), and the default until PipeWire answers. BMO_VOICE_LATENCY_MS: the whole, fixed
const PLAYER_MS = 20;
const LATENCY_MS = 30;
const FIXED_MS = Number(process.env.BMO_VOICE_LATENCY_MS);
// His mouth is ahead of his voice (lipsync.mjs): when nothing plays, a sentence's sound waits this long, behind
// silence, so its first shapes reach the face in time
const HEAD_MS = 50;
// Tests and silent checks: a stream volume (0 is silent) and a target node (a null sink)
const VOLUME = process.env.BMO_VOICE_VOLUME;
const TARGET = process.env.BMO_VOICE_TARGET;
// Lines BMO says from a recording instead of Piper, so they keep an intonation of their own (assets/voice)
const CLIPS_DIR = process.env.BMO_VOICE_CLIPS || join(import.meta.dirname, '../../assets/voice');
export const CLIPS: Record<string, string> = {
  'Hey!': 'hey.wav',
  'Feeling needy, huh?': 'rizz.wav',
  'BMO is so warm!': 'warm.wav',
};
// What Piper is given for a line it says wrong as written, when the line's recording cannot play: run together,
// "needy, huh?" often comes out "needy health?" (whisper heard it in 11 takes of 30; with the pause, in none of 50)
export const PIPER_SAYS: Record<string, string> = { 'Feeling needy, huh?': 'Feeling needy... huh?' };

type Worker = ChildProcessByStdio<Writable, Readable, null>;
type Player = ChildProcessByStdio<Writable, null, null>;
// pw-play as BMO's voice: its options, then the test knobs, then what it plays (a file, or - for raw sound)
const pwPlay = (opts: string[], what: string): Player => {
  const args = [...opts, '--media-role', 'Assistant', '-P', '{ media.name = "BMO speaks" }'];
  if (VOLUME) args.push('--volume', VOLUME);
  if (TARGET) args.push('--target', TARGET);
  const p = spawn('pw-play', [...args, what], { stdio: ['pipe', 'ignore', 'ignore'] });
  p.stdin.on('error', () => {}); // EPIPE after a kill
  p.on('error', (e) => console.error(`bmo voice: pw-play ${e.message}`));
  return p;
};
type Say = { type: 'say'; id: string; text: string; lang: SpokenLang; mood?: SpokenMood; now?: true };
type Utterance = {
  id: string;
  // a reply, or a line of a gag or a fall (which never cuts a reply)
  kind: 'reply' | 'line';
  player: Player | null;
  // texts sent to the worker and not done yet; ended: no more will come
  waiting: number;
  ended: boolean;
  // when the sound written so far ends (ms since the epoch)
  playEnd: number;
  // the sound of the sentence being said, as far as it came (a streamed one comes in chunks)
  sound?: Buffer;
};

export function voiceReady(): boolean {
  return existsSync(PIPER);
}

export type Engine = 'light' | 'expressive';
// What the engine choice knows of the PC; freeMb asks the GPU (slow: only when it matters)
// battery: on battery (the CUDA cache's prefill waits for AC); saving: saving power (the expressive voice makes way)
export type Machine = {
  installed: boolean;
  device: VoiceDevice | '';
  battery: boolean;
  saving: boolean;
  freeMb: () => number;
};

// Settings › Voice engine to the engine a worker starts with: the expressive voice needs its files, the GPU it was
// installed for and no power saving (low battery, the power saver profile), and Auto also a GPU quick enough (AUTO_ON) with enough free memory; anything missing
// gives the light voice, silently. VoxCPM2 wants the free memory when asked for too: it is so big that trying it on a
// full card would take a game's memory for the 20 s it needs to fail
export function pickEngine(setting: VoiceEngine, m: Machine, voice: ExpressiveVoice = 'hybrid-fish'): Engine {
  if (setting === 'light' || !m.installed || !m.device || m.saving) return 'light';
  if (setting === 'expressive' && voice !== 'voxcpm2') return 'expressive';
  return (setting === 'expressive' || AUTO_ON[m.device]) && m.freeMb() >= AUTO_FREE_MB[voice] ? 'expressive' : 'light';
}

// The GPU the voice was installed for (its torch build: the installer's device file; a voice installed before it
// has none, and was CUDA's), '' when that GPU is not here. root: '/', a fake system in the tests
export function voiceDeviceNow(home = EXPRESSIVE, root = '/'): VoiceDevice | '' {
  let device = 'cuda';
  try {
    device = readFileSync(join(home, 'device'), 'utf8').trim();
  } catch {}
  if (device === 'cuda') return existsSync(join(root, 'proc/driver/nvidia/gpus')) ? 'cuda' : '';
  const card = device === 'xpu' ? '0x8086' : '0x1002';
  const drm = join(root, 'sys/class/drm');
  const cards = () => {
    try {
      return readdirSync(drm).filter((c) => /^card\d+$/.test(c));
    } catch {
      return [];
    }
  };
  const here = cards().some((c) => read(join(drm, c, 'device/vendor')) === card);
  if (device === 'xpu') return here ? 'xpu' : '';
  return device === 'rocm' && here && existsSync(join(root, 'dev/kfd')) ? 'rocm' : '';
}

// The memory (MB) the voice may take on its GPU now: NVIDIA's free VRAM (nvidia-smi), an AMD card's (amdgpu's
// sysfs). Intel's driver tells no free VRAM, and its integrated GPU uses the RAM: half of the RAM free now, the rest
// left to the apps. shortcut: an Intel Arc card counts by the RAM too, upgrade if one runs out of VRAM
export function freeMbOn(device: VoiceDevice | '', root = '/'): number {
  if (device === 'cuda') return gpuNow().freeMb;
  if (device === 'xpu') {
    const kb = Number(read(join(root, 'proc/meminfo')).match(/^MemAvailable:\s+(\d+)/m)?.[1]);
    return Math.round((kb || 0) / 1024 / 2);
  }
  if (device !== 'rocm') return 0;
  const drm = join(root, 'sys/class/drm');
  let best = 0;
  try {
    for (const c of readdirSync(drm).filter((c) => /^card\d+$/.test(c))) {
      const d = join(drm, c, 'device');
      const free = Number(read(join(d, 'mem_info_vram_total'))) - Number(read(join(d, 'mem_info_vram_used')));
      if (free > best) best = free;
    }
  } catch {}
  return Math.round(best / 2 ** 20);
}

// a small file's text, trimmed; '' when it cannot be read
function read(f: string): string {
  try {
    return readFileSync(f, 'utf8').trim();
  } catch {
    return '';
  }
}

// The PC's own batteries that are discharging, with their charge in % (a mouse's battery has scope Device; a desktop
// has none)
function discharging(dir: string): number[] {
  const read = (n: string, f: string) => {
    try {
      return readFileSync(join(dir, n, f), 'utf8').trim();
    } catch {
      return '';
    }
  };
  try {
    return readdirSync(dir)
      .filter(
        (n) => read(n, 'type') === 'Battery' && read(n, 'scope') !== 'Device' && read(n, 'status') === 'Discharging',
      )
      .map((n) => Number(read(n, 'capacity') || 100));
  } catch {
    return [];
  }
}
export const onBattery = (dir = '/sys/class/power_supply'): boolean => discharging(dir).length > 0;

// Saving power: the power saver profile (power-profiles-daemon sets the firmware's to low-power, or quiet where it
// has none), or a discharging battery under LOW_BATTERY %. shortcut: a PC without a firmware profile is read on its
// battery alone; ask power-profiles-daemon over D-Bus if one needs it
export function savingPower(dir = '/sys/class/power_supply', profile = '/sys/firmware/acpi/platform_profile'): boolean {
  let p = '';
  try {
    p = readFileSync(profile, 'utf8').trim();
  } catch {}
  return p === 'low-power' || p === 'quiet' || discharging(dir).some((c) => c < LOW_BATTERY);
}

// the files each expressive voice needs (fish-speech runs in a venv of its own, the checks in the main one); a
// hybrid needs fish-speech (and RVC for bmo.onnx's timbre) only until its interjection takes are made
const FISH = ['fish/venv/bin/python', 'fish/checkpoint', 'fish/fish.wav', 'fish/fish.txt'];
const RVC = ['rvc/venv/bin/python', 'rvc/applio', 'rvc/bmo.pth', 'rvc/bmo.index'];
const FILES: Record<ExpressiveVoice, [string[], string[]]> = {
  'hybrid-bmo': [
    ['venv/bin/python', 'hf', 'ref.wav'],
    [...FISH, ...RVC],
  ],
  'hybrid-fish': [['venv/bin/python', 'hf', 'fish/fish.wav'], FISH],
  m3: [['venv/bin/python', 'hf', 'ref.wav'], []],
  fish: [['venv/bin/python', 'hf', ...FISH], []],
  fast: [['venv/bin/python', 'hf/hub/models--ResembleAI--chatterbox-nano', 'fish/fish.wav'], FISH],
  voxcpm2: [['voxcpm2/venv/bin/python', 'voxcpm2/hf'], []],
};
const has = (fs: string[]) => fs.every((f) => existsSync(join(EXPRESSIVE, f)));

export function machine(voice: ExpressiveVoice = 'hybrid-fish'): Machine {
  const [run, make] = FILES[voice];
  const device = voiceDeviceNow(homeOf(voice));
  return {
    // the fast voice replays the Fish hybrid's takes
    installed:
      has(run) &&
      (voice !== 'voxcpm2' || has(['voxcpm2/voice/voice.json']) || existsSync(SHIPPED)) &&
      (has([`cache/${voice === 'fast' ? 'hybrid-fish' : voice}/done`]) || has(make)),
    device,
    battery: onBattery(),
    saving: savingPower(),
    freeMb: () => freeMbOn(device),
  };
}

// The expressive worker's environment (the cache's prefill loads it too, install/prefill.ts). The GPU code CUDA's driver
// prepares for M3 (~0.5 GB, ~15 s of a load) goes to the voice's own cache: in the shared ~/.nv one (1 GiB) every CUDA
// program pushes some of it out. A load writes only a third to half of what it prepares (whatever the size, the lock,
// lazy or eager loading), hence the prefill
export function expressiveEnv(
  voice: ExpressiveVoice,
  device = voiceDeviceNow(homeOf(voice)) || 'cuda',
): NodeJS.ProcessEnv {
  return {
    ...process.env,
    BMO_EXPRESSIVE: EXPRESSIVE,
    BMO_VOICE_EXPRESSIVE: voice,
    BMO_PIPER: PIPER,
    BMO_VOICE_MODEL: MODEL,
    BMO_VOICE_MODEL_FR: MODEL_FR,
    BMO_VOICE_DEVICE: device,
    ...(device === 'cuda' ? cudaEnv() : device === 'xpu' ? { ...neoEnv(), ...sysEnv(homeOf(voice)) } : {}),
  };
}

export class Speaker {
  private worker: Worker | null = null;
  // the engine the worker runs; Settings › Voice engine; the expressive voice died on its own (light until the
  // setting changes); the idle clock
  private engine: Engine = 'light';
  // the worker running speaks French (VoxCPM2)
  private french = false;
  private setting: VoiceEngine = 'auto';
  private voice: ExpressiveVoice = 'hybrid-fish';
  private broken = false;
  // when a VoxCPM2 that could not load, or died, may be tried again (RETRY_MS): no other voice speaks French
  private retryAt = 0;
  // the worker is to be replaced once he is quiet: a setting changed while he spoke, or it failed
  private stale = false;
  private idle: ReturnType<typeof setTimeout> | null = null;
  private readonly machine: (voice: ExpressiveVoice) => Machine;
  // 0: never unloaded
  private idleMs: number;
  private sr = 22050;
  private ready = false;
  // texts written before the worker was ready
  private early: Say[] = [];
  private now: Utterance | null = null;
  private count = 0;
  private failed = false;
  // a song asked for while a reply is said: it starts once the reply ends
  private queued: (() => void) | null = null;
  // from a write to pw-play to the sound being heard, ms
  private latency = FIXED_MS || LATENCY_MS;
  private readonly broadcast: (ev: ServerEvent) => void;

  constructor(
    broadcast: (ev: ServerEvent) => void,
    o: { machine?: (voice: ExpressiveVoice) => Machine; idleMs?: number } = {},
  ) {
    // the media go quieter while he speaks (duck.ts)
    this.broadcast = (ev) => {
      if (ev.type === 'speaking') duck(ev.on);
      broadcast(ev);
    };
    this.machine = o.machine ?? machine;
    this.idleMs = o.idleMs ?? IDLE_MS;
    this.tune();
  }

  // The output's latency, asked again as he starts to speak: the answer comes before his first sound is ready, and
  // serves a recorded line, which starts at once, the next time. shortcut: a Bluetooth output that has not played
  // since it connected may report nothing yet, so the first thing said on it is timed as on a wired one
  private tune(): void {
    if (!FIXED_MS)
      measure(TARGET, (ms) => {
        this.latency = PLAYER_MS + ms;
      });
  }

  // He has said it all. The output still holds the end of the sound (a Bluetooth one, 0.2 s): his mouth goes on
  // until it is heard, unless he speaks again
  private over(): void {
    const held = this.latency - LATENCY_MS;
    if (held < 20) this.broadcast({ type: 'speaking', on: false });
    else
      setTimeout(() => {
        if (!this.now) this.broadcast({ type: 'speaking', on: false });
      }, held);
  }

  // the worker running now: its engine, or null
  get loaded(): Engine | null {
    return this.worker ? this.engine : null;
  }

  // Settings › Voice engine and Expressive voice: a worker that runs is replaced now if he is quiet, else once
  // he is
  setEngine(v: VoiceEngine, voice: ExpressiveVoice = this.voice): void {
    if (v === this.setting && voice === this.voice) return;
    this.setting = v;
    this.voice = voice;
    this.broken = false;
    this.retryAt = 0;
    if (this.worker && !this.now) {
      this.kill();
      this.warm();
    } else if (this.worker) this.stale = true;
  }

  get speakingReply(): boolean {
    return this.now?.kind === 'reply';
  }

  // loads the voice ahead, so the first sentence is not late: a use, which starts the idle clock again. The engine
  // is picked when a worker starts; saving power, the expressive one makes way at once (never mid-sentence).
  // VoxCPM2 that made way (a game took the memory, the power saver) comes back once it can, but not as he is about to
  // speak (speaks): the light voice is ready, and a load is long. It comes back once he has spoken (next)
  warm(speaks = false): void {
    if (!voiceReady()) return;
    if (this.worker && !this.now) {
      const back = !speaks && this.voice === 'voxcpm2' && !this.broken && Date.now() >= this.retryAt;
      const swap =
        this.engine === 'expressive' ? this.machine(this.voice).saving : back && this.pick()[0] === 'expressive';
      if (this.stale || swap) this.kill();
    }
    if (!this.worker) {
      const failed = this.broken || Date.now() < this.retryAt;
      const [engine, voice] = failed ? ['light' as const, this.voice] : this.pick();
      this.start(engine, voice);
    }
    this.touch();
  }

  // the engine and the voice a worker starts with: Auto, short of VRAM only for its voice, takes the fast one if
  // that fits (not for VoxCPM2: whoever cloned a voice does not want another expressive one)
  private pick(): [Engine, ExpressiveVoice] {
    const m = this.machine(this.voice);
    const engine = pickEngine(this.setting, m, this.voice);
    const vram = engine === 'light' && this.setting === 'auto' && m.installed && !!m.device && !m.saving;
    const other = this.voice !== 'fast' && this.voice !== 'voxcpm2';
    if (vram && other && pickEngine('auto', this.machine('fast'), 'fast') === 'expressive')
      return ['expressive', 'fast'];
    return [engine, this.voice];
  }

  // whether the voice speaks this language: French needs VoxCPM2, or the light voice's French model
  says(lang: SpokenLang): boolean {
    if (!this.worker) this.warm();
    return lang === 'en' || this.french || (this.engine === 'light' && existsSync(MODEL_FR));
  }

  // a new utterance, after the one speaking is stopped; its id for add() and end()
  begin(kind: 'reply' | 'line'): string {
    this.stop();
    this.warm(true);
    const id = `u${++this.count}`;
    this.now = { id, kind, player: this.play(), waiting: 0, ended: false, playEnd: 0 };
    return id;
  }

  // mood: the block's (the expressive voice follows it, Piper does not)
  add(id: string, sentence: string, mood?: SpokenMood, lang: SpokenLang = 'en'): void {
    const u = this.now;
    const text = speakable(sentence, lang);
    if (!u || u.id !== id || !text || !this.worker || !this.says(lang)) return;
    u.waiting++;
    // a reply waits for the expressive voice still loading; a line (a fall, a gag) goes at once
    const say: Say = {
      type: 'say',
      id,
      text,
      lang,
      ...(mood ? { mood } : {}),
      ...(u.kind === 'line' ? { now: true } : {}),
    };
    if (this.ready) this.send(say);
    else this.early.push(say);
  }

  // no more sentences: the player ends once it played what it has
  end(id: string): void {
    const u = this.now;
    if (!u || u.id !== id) return;
    u.ended = true;
    this.finishIfDone(u);
  }

  // a line of a gag or a fall, or a text read aloud (in sentences of 8 words or more, so a long one starts at once),
  // unless a reply is being said
  line(text: string): void {
    if (this.speakingReply || !voiceReady()) return;
    const clip = CLIPS[text] && join(CLIPS_DIR, CLIPS[text]);
    if (clip && existsSync(clip)) {
      this.clip(clip);
      return;
    }
    // a text with no telling word takes the whole text's language, or its punctuation's ("Pause !")
    const lang = clearLang(text) ?? (/\s[!?»]/.test(text) ? 'fr' : 'en');
    const id = this.begin('line');
    const sentences = new Sentences(8);
    for (const s of [...sentences.push((this.engine === 'light' && PIPER_SAYS[text]) || text), ...sentences.flush()])
      this.add(id, s, undefined, clearLang(s) ?? lang);
    this.end(id);
  }

  // a song (sing.ts): its take played as a recorded line is (stop() cuts it), its mouth and the face's act sent as it
  // starts. It comes at the turn's end (conversation.ts), whenever the model called bmo_sing: a reply being said ends first
  sing(file: string, song: Song): void {
    if (this.speakingReply) {
      this.queued = () => this.sing(file, song);
      return;
    }
    const at = Date.now() + this.latency;
    this.clip(file);
    this.broadcast(singEvent(song, at));
    this.broadcast({ type: 'mouth', at, shapes: sungShapes(song), len: song.len });
  }

  // the reply ended: a worker to replace is (the next one loads meanwhile), and the song that waited starts
  private next(): void {
    this.warm();
    const q = this.queued;
    this.queued = null;
    q?.();
  }

  stop(): void {
    const u = this.now;
    this.now = null;
    this.early = [];
    this.queued = null;
    if (!u) return;
    u.player?.kill('SIGKILL');
    this.send({ type: 'cancel' });
    this.broadcast({ type: 'speaking', on: false });
  }

  close(): void {
    this.stop();
    if (this.idle) clearTimeout(this.idle);
    this.kill();
  }

  private start(engine: Engine, voice = this.voice): void {
    const [python, worker] = expressiveCommand(voice);
    const w =
      engine === 'expressive'
        ? spawn(python, [worker], {
            env: expressiveEnv(voice),
            stdio: ['pipe', 'pipe', 'inherit'],
          })
        : spawn(PIPER, [WORKER], {
            env: { ...process.env, BMO_VOICE_MODEL: MODEL, BMO_VOICE_MODEL_FR: MODEL_FR },
            stdio: ['pipe', 'pipe', 'inherit'],
          });
    this.worker = w;
    this.engine = engine;
    this.french = engine === 'expressive' && voice === 'voxcpm2';
    this.stale = false;
    this.ready = false;
    w.stdin.on('error', () => {});
    const gone = () => {
      if (this.worker !== w) {
        // unloaded on purpose; its VRAM is free only now, which VoxCPM2 may wait for
        if (engine === 'expressive' && this.worker && !this.now) this.warm();
        return;
      }
      this.worker = null;
      if (engine === 'expressive' && !this.ready) {
        // the expressive voice could not start: the light one says what waited, silently
        this.fail();
        this.start('light');
        const u = this.now;
        const waited = this.early.length;
        this.early = this.early.filter((m) => this.says(m.lang));
        if (!u) return;
        u.waiting -= waited - this.early.length;
        this.finishIfDone(u);
        return;
      }
      this.ready = false;
      if (engine === 'expressive') this.fail();
      this.stop();
    };
    w.on('error', (e) => {
      if (!this.failed) console.error(`bmo voice: ${e.message}`);
      this.failed = true;
      gone();
    });
    w.on('exit', gone);
    createInterface({ input: w.stdout }).on('line', (line) => {
      if (this.worker === w) this.read(line);
    });
  }

  // the expressive voice died or could not load
  private fail(): void {
    if (this.voice === 'voxcpm2') this.retryAt = Date.now() + RETRY_MS;
    else this.broken = true;
  }

  private kill(): void {
    const w = this.worker;
    this.worker = null;
    this.ready = false;
    w?.kill();
  }

  // Sleep after, in minutes (0: never): the loaded voice's clock starts again on it
  setIdle(min: unknown): void {
    const v = sleepMs(min, process.env.BMO_VOICE_IDLE_MS);
    if (v === undefined || v === this.idleMs) return;
    this.idleMs = v;
    if (this.worker) this.touch();
  }

  // a voice not used for idleMs is unloaded (not while he speaks); the next use loads it again
  private touch(): void {
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    if (!this.idleMs) return;
    this.idle = setTimeout(() => {
      this.idle = null;
      if (this.now) this.touch();
      else this.kill();
    }, this.idleMs);
    this.idle.unref();
  }

  private send(m: Say | { type: 'cancel' }): void {
    if (this.ready) this.worker?.stdin.write(`${JSON.stringify(m)}\n`);
  }

  // a recorded line, played like a said one: stop() cuts it, a reply cuts it, its end clears speaking
  private clip(file: string): void {
    this.stop();
    const p = pwPlay([], file);
    const u: Utterance = {
      id: `u${++this.count}`,
      kind: 'line',
      player: p,
      waiting: 0,
      ended: true,
      playEnd: 1,
    };
    this.now = u;
    this.tune();
    this.broadcast({ type: 'speaking', on: true });
    // the clip's mouth: its phonemes, timed on the recording itself, shipped beside it (<clip>.json,
    // scripts/mouth-marks.py), and its loudness (s16 mono)
    // a song (.flac) has none: sing() sends its own mouth
    if (file.endsWith('.wav'))
      try {
        const { marks } = JSON.parse(readFileSync(file.replace(/\.wav$/, '.json'), 'utf8'));
        const wav = readFileSync(file);
        const pcm = wav.subarray(wav.indexOf('data') + 8);
        const sr = wav.readUInt32LE(24);
        const len = Math.round((pcm.length / 2 / sr) * 1000);
        this.broadcast({
          type: 'mouth',
          at: Date.now() + this.latency,
          shapes: visemes(marks, envelope(pcm, sr)),
          len,
        });
      } catch {
        // a clip without marks: his mouth stays as it is
      }
    p.on('exit', () => {
      if (this.now !== u) return;
      this.now = null;
      this.over();
    });
  }

  private play(): Player | null {
    if (!voiceReady()) return null;
    this.tune();
    const p = pwPlay(
      ['--raw', '--rate', String(this.sr), '--channels', '1', '--format', 's16', '--latency', '20ms'],
      '-',
    );
    p.on('exit', () => {
      const u = this.now;
      if (u?.player !== p) return;
      this.now = null;
      this.over();
      this.next();
    });
    return p;
  }

  private read(line: string): void {
    // biome-ignore lint/suspicious/noExplicitAny: the worker's JSON lines, read field by field
    let m: any;
    try {
      m = JSON.parse(line);
    } catch {
      return;
    }
    if (m.type === 'ready') {
      this.ready = true;
      if (m.sr !== this.sr && this.now?.player && !this.now.playEnd) {
        // the voice has another rate than guessed: a raw player started at the old one is replaced before it played
        // (a clip, playEnd 1, plays its file at its own rate)
        this.sr = m.sr;
        this.now.player.kill('SIGKILL');
        this.now.player = this.play();
      }
      this.sr = m.sr;
      for (const m of this.early.splice(0)) this.send(m);
      return;
    }
    // VoxCPM2 could not load: its worker is the light voice from now on, until RETRY_MS
    if (m.type === 'failed') {
      this.engine = 'light';
      this.french = false;
      this.fail();
      return;
    }
    // VoxCPM2 could not say a sentence (out of memory, its GPU lost in a suspend): a new worker once he is quiet
    if (m.type === 'done' && m.failed) this.stale = true;
    const u = this.now;
    if (!u || m.id !== u.id) return;
    if (m.type === 'chunk') this.chunk(u, Buffer.from(String(m.pcm), 'base64'), m.phonemes ?? [], m.mood, m.more);
    else if (m.type === 'done') {
      u.waiting--;
      this.finishIfDone(u);
    }
  }

  // more: the sentence of the chunk before goes on. Its phonemes are the whole sentence's, placed better with each
  // chunk, so its mouth goes out again from its first sound: the face plays the last one it got
  private chunk(u: Utterance, pcm: Buffer, phonemes: Phoneme[], mood?: string, more = false): void {
    if (!u.player || !pcm.length) return;
    const first = !u.playEnd;
    // nothing plays (his first words, or the voice was slower than he speaks): the sound waits for the mouth
    const dry = Date.now() + this.latency > u.playEnd;
    if (dry) u.player.stdin.write(Buffer.alloc(Math.round((this.sr * HEAD_MS) / 1000) * 2));
    const at = dry ? Date.now() + this.latency + HEAD_MS : u.playEnd;
    const ms = (sound: Buffer) => (sound.length / 2 / this.sr) * 1000;
    u.player.stdin.write(pcm);
    u.playEnd = at + ms(pcm);
    if (first) this.broadcast({ type: 'speaking', on: true });
    u.sound = more && u.sound ? Buffer.concat([u.sound, pcm]) : pcm;
    const shapes = visemes(phonemes, envelope(u.sound, this.sr));
    const len = Math.round(ms(u.sound));
    this.broadcast({ type: 'mouth', at: Math.round(u.playEnd - ms(u.sound)), shapes, len, ...(mood ? { mood } : {}) });
  }

  private finishIfDone(u: Utterance): void {
    if (!u.ended || u.waiting > 0) return;
    if (u.player && u.playEnd) u.player.stdin.end();
    else {
      // nothing was said (an empty block, or no voice): no player to wait for
      u.player?.kill('SIGKILL');
      if (this.now === u) {
        this.now = null;
        this.broadcast({ type: 'speaking', on: false });
        this.next();
      }
    }
  }
}
