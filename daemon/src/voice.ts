// Bmo's ears: records the default microphone with pw-record --raw (16 kHz mono, 16-bit samples; without
// --raw it writes an encoded file to stdout, which reads as full-scale noise), reports the level
// every 40 ms, warns when the mic is too quiet or clips, and turns the recording into text with
// whisper.cpp (default) or Cohere Transcribe 2.0 Nano through transcribe.cpp. Built by the installer,
// Settings › System › Dependencies, or by scripts/install-whisper.sh and scripts/install-cohere.sh.
import { type ChildProcessByStdio, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { DICTATION_ENGINES, type DictationEngine, LANGS } from '../../shared/protocol.ts';
import { DATA_DIR } from './config.ts';
import { named } from './names.ts';

const RATE = 16000;
const FRAME = 640 * 2; // 40 ms of 16-bit samples
// Read at each use, so what the installer just put there is used without a restart: its build, else the one
// scripts/install-whisper.sh made; the large model, else the small one (a PC without Vulkan)
const first = (paths: string[]) => paths.find((p) => existsSync(p)) ?? paths[0];
const whisper = () =>
  process.env.BMO_WHISPER ||
  first([
    join(DATA_DIR, 'whisper/build/bin/whisper-cli'),
    join(homedir(), '.local/src/whisper.cpp/build/bin/whisper-cli'),
  ]);
const model = () =>
  process.env.BMO_WHISPER_MODEL ||
  first([join(DATA_DIR, 'models/ggml-large-v3-turbo-q5_0.bin'), join(DATA_DIR, 'models/ggml-small-q5_1.bin')]);
// Cohere Transcribe 2.0 Nano's GGUF, through transcribe.cpp's CLI
const transcribeCli = () =>
  process.env.BMO_TRANSCRIBE ||
  first([
    join(DATA_DIR, 'transcribe/build/bin/transcribe-cli'),
    join(homedir(), '.local/src/transcribe.cpp/build/bin/transcribe-cli'),
  ]);
const cohereModel = () => process.env.BMO_COHERE_MODEL || join(DATA_DIR, 'models/cohere-transcribe-2.0-nano-Q8_0.gguf');
// Silero voice detection: without it whisper invents a phrase on silence ("Merci d'avoir regardé cette vidéo !")
const VAD = join(DATA_DIR, 'models/ggml-silero-v5.1.2.bin');
export const dictationEngine = (v: unknown): DictationEngine =>
  (DICTATION_ENGINES as readonly string[]).includes(String(v)) ? (v as DictationEngine) : 'whisper';
// the chosen engine and a model are there (else holding Space offers to install what is missing)
// (an engine given by BMO_WHISPER / BMO_TRANSCRIBE is the developer's own, taken as ready)
export const dictationReady = (engine: DictationEngine = 'whisper') =>
  engine === 'cohere'
    ? !!process.env.BMO_TRANSCRIBE || (existsSync(transcribeCli()) && existsSync(cohereModel()))
    : !!process.env.BMO_WHISPER || (existsSync(whisper()) && existsSync(model()));

export type Level = { rms: number; peak: number };
export type Warn = 'low' | 'clip' | null;

// rms and peak of one frame of 16-bit little-endian samples, 0..1
export function level(pcm: Buffer): Level {
  let sum = 0,
    peak = 0;
  const n = pcm.length >> 1;
  for (let i = 0; i < n; i++) {
    const v = Math.abs(pcm.readInt16LE(i * 2)) / 32768;
    sum += v * v;
    if (v > peak) peak = v;
  }
  return { rms: n ? Math.sqrt(sum / n) : 0, peak };
}

// Watches the frames: clipping on a few frames shows at once; too quiet is only said at the end,
// when a whole recording of a second or more never got loud enough to be speech
export class Judge {
  frames = 0;
  loudest = 0;
  clipped = 0;
  add(l: Level): Warn {
    this.frames++;
    this.loudest = Math.max(this.loudest, l.rms);
    if (l.peak >= 0.98) this.clipped++;
    return this.clipped >= 3 ? 'clip' : null;
  }
  end(): Warn {
    if (this.clipped >= 3) return 'clip';
    return this.frames >= 25 && this.loudest < 0.015 ? 'low' : null;
  }
}

// a WAV file around raw 16 kHz mono 16-bit samples
export function wav(pcm: Buffer): Buffer {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(RATE * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

export class Mic {
  private p: ChildProcessByStdio<null, Readable, Readable> | null = null;
  private chunks: Buffer[] = [];
  judge = new Judge();
  get on() {
    return !!this.p;
  }

  start(onLevel: (l: Level, warn: Warn) => void, onFail: (msg: string) => void) {
    if (this.p) return;
    // this recording's own: an old pw-record still ending pushes into its own array, not into the new one
    const chunks: Buffer[] = [];
    this.chunks = chunks;
    const judge = new Judge();
    this.judge = judge;
    let rest = Buffer.alloc(0);
    const p = spawn('pw-record', ['--raw', '--rate', String(RATE), '--channels', '1', '--format', 's16', '-'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.p = p;
    p.stdout.on('data', (d: Buffer) => {
      chunks.push(d);
      rest = Buffer.concat([rest, d]);
      while (rest.length >= FRAME) {
        const l = level(rest.subarray(0, FRAME));
        rest = rest.subarray(FRAME);
        onLevel(l, judge.add(l));
      }
    });
    let err = '';
    p.stderr.on('data', (d) => {
      err = (err + d).slice(-500);
    });
    p.on('error', (e) => {
      if (this.p === p) {
        this.p = null;
        onFail('pw-record : ' + e.message);
      }
    });
    // an exit we did not ask for (device gone, busy) ends the listening too
    p.on('exit', (code) => {
      if (this.p === p) {
        this.p = null;
        onFail('pw-record stopped (' + code + ') ' + err.trim());
      }
    });
  }

  // stops recording and returns what was heard
  stop(): Promise<Buffer> {
    const p = this.p;
    this.p = null;
    if (!p) return Promise.resolve(Buffer.alloc(0));
    const chunks = this.chunks;
    return new Promise((done) => {
      p.once('exit', () => done(Buffer.concat(chunks)));
      p.kill('SIGINT');
    });
  }

  cancel() {
    const p = this.p;
    this.p = null;
    p?.kill();
  }
}

// Lines whisper makes up from silence or noise (it learnt them from subtitled videos): such a transcript is dropped
const MADE_UP = [
  /^sous-titrage st' ?\d+$/,
  /^sous-titres réalisés par/,
  /amara\.org/,
  /^merci d'avoir regardé/,
  /^thanks? (you )?for watching/,
  /^\[(musique|music|silence)\]$/,
];
export function madeUp(t: string): boolean {
  const s = t
    .toLowerCase()
    .replace(/[.!?…\s]+$/, '')
    .replace(/^[-–\s]+/, '')
    .trim();
  return MADE_UP.some((re) => re.test(s));
}
// whisper on silence can say its prompt back: a transcript that is the whole word list (3 words or more) is dropped
const bare = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
export const echoed = (t: string, prompt: string): boolean =>
  prompt.split(', ').length >= 3 && bare(t) === bare(prompt);

let takes = 0;

// prompt: the voice dictionary's words (dictionary.ts), so whisper spells them right. Cohere has no prompt words:
// the dictionary's replacement rules still apply after transcription. The recording is deleted once the engine has
// read it: the user's voice is not kept.
export async function transcribe(
  pcm: Buffer,
  lang: string,
  prompt = '',
  engine: DictationEngine = 'whisper',
): Promise<string> {
  if (pcm.length < RATE * 2 * 0.3) return ''; // under 0.3 s: a slip of the key
  // a file per call: a second dictation can run while the first one's does
  const file = join(process.env.XDG_RUNTIME_DIR || '/tmp', `bmo-voice-${process.pid}-${++takes}.wav`);
  await writeFile(file, wav(pcm));
  const out = `${file}.txt`;
  try {
    return engine === 'cohere' ? await transcribeCohere(file, out, lang) : await transcribeWhisper(file, lang, prompt);
  } finally {
    await rm(file, { force: true });
    if (engine === 'cohere') await rm(out, { force: true });
  }
}

function transcribeWhisper(file: string, lang: string, prompt: string): Promise<string> {
  return new Promise<string>((done, fail) => {
    const args = [
      '-m',
      model(),
      '-f',
      file,
      '-l',
      (LANGS as readonly string[]).includes(lang) ? lang : 'fr',
      '-nt',
      '-np',
      // greedy: as accurate on short dictations as the default beam of 5, and quicker (flash attention is whisper's
      // default already)
      '-bs',
      '1',
    ];
    if (existsSync(VAD)) args.push('--vad', '-vm', VAD);
    if (prompt) args.push('--prompt', prompt);
    const p = spawn(named('bmo-ears', whisper()), args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '',
      err = '';
    p.stdout.on('data', (d) => {
      out += d;
    });
    p.stderr.on('data', (d) => {
      err = (err + d).slice(-500);
    });
    p.on('error', (e) => fail(new Error('whisper : ' + e.message)));
    p.on('exit', (code) =>
      code
        ? fail(new Error('whisper quit (' + code + ') ' + err.trim().split('\n').pop()))
        : done(((t) => (madeUp(t) || echoed(t, prompt) ? '' : t))(out.replace(/\s+/g, ' ').trim())),
    );
  });
}

function transcribeCohere(file: string, out: string, lang: string): Promise<string> {
  return new Promise<string>((done, fail) => {
    const args = ['-m', cohereModel(), '--style', 'clean', '--timestamps', 'none', '-q', '-o', out];
    // auto is no -l flag for Cohere; its auto mode does not report the language, and short clips do better with one
    if (lang !== 'auto') args.push('-l', (LANGS as readonly string[]).includes(lang) ? lang : 'fr');
    args.push(file);
    const p = spawn(named('bmo-ears', transcribeCli()), args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    p.stdout.resume();
    p.stderr.on('data', (d) => {
      err = (err + d).slice(-500);
    });
    p.on('error', (e) => fail(new Error('Cohere : ' + e.message)));
    p.on('exit', (code) => {
      if (code) {
        fail(new Error('Cohere quit (' + code + ') ' + err.trim().split('\n').pop()));
        return;
      }
      readFile(out, 'utf8')
        .then((text) => {
          const t = text.replace(/\s+/g, ' ').trim();
          done(madeUp(t) ? '' : t);
        })
        .catch(fail);
    });
  });
}
