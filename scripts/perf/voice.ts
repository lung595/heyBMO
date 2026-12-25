// BMO's voices, timed on 20 fixed English sentences: per expressive voice (hybrid-fish, m3, fast, voxcpm2) and Piper,
// the load, the first sound after a sentence is asked, each sentence's time, the real-time factor (time to make it over
// its length), the GPU memory it holds (the DRM fdinfo of the worker and its children: shared memory on an iGPU),
// the sentences the light voice had to say instead, and the words whisper does not hear back.
// `node scripts/perf/voice.ts [label] [voices,...]` writes docs/perf/data/voice-<label>.json and keeps the sound in
// ~/.cache/heybmo/perf/voice-<label>/ (for A/B listening).
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { createInterface } from 'node:readline';
import { expressiveCommand, expressiveEnv, PIPER } from '../../daemon/src/speech.ts';
import { sleep, stats, writeData } from './common.ts';

const ROOT = join(import.meta.dirname, '../..');
export const SENTENCES = [
  'Hello! I am BMO, and I live in your computer now.',
  'The weather today looks sunny, with a little wind in the afternoon.',
  'I turned the music down, so you can hear yourself think.',
  'Your battery is at forty percent, which is enough for two more hours.',
  'Do you want me to open the browser, or should I wait?',
  'There are three new messages, and one of them looks important.',
  'I found the file you asked for, it was hiding in your downloads.',
  'Football is my best friend, and she lives in the mirror.',
  'The update finished without any problems, everything is fresh now.',
  'Let us play a game while the computer is busy!',
  'I set a timer for twenty minutes, then the pasta will be ready.',
  'Sorry, I could not find a printer on this network.',
  'Your next meeting starts at half past three, in the small room.',
  'I closed the windows you were not using anymore.',
  'Who wants to play video games? BMO does!',
  'The screen is a little too bright, so I made it softer.',
  'That song has a very good beat, I cannot stop dancing.',
  'Your disk has plenty of space left, about two hundred gigabytes.',
  'I can read the news to you, or we can just sit here together.',
  'Good night, friend. Sleep well, and dream about adventures.',
];
const WHISPER = join(homedir(), '.local/share/heybmo/whisper/build/bin/whisper-cli');
const WMODEL = join(homedir(), '.local/share/heybmo/models/ggml-large-v3-turbo-q5_0.bin');

// the GPU memory a process tree holds (MiB), from its DRM file descriptors' fdinfo (each buffer counted once per client)
function gpuMb(pid: number): number {
  const tree = [pid];
  for (let i = 0; i < tree.length; i++) {
    try {
      for (const t of readdirSync(`/proc/${tree[i]}/task`)) {
        const kids = readFileSync(`/proc/${tree[i]}/task/${t}/children`, 'utf8').trim();
        if (kids) tree.push(...kids.split(' ').map(Number));
      }
    } catch {}
  }
  let kb = 0;
  for (const p of tree) {
    const seen = new Set<string>();
    let fds: string[] = [];
    try {
      fds = readdirSync(`/proc/${p}/fdinfo`);
    } catch {}
    for (const fd of fds) {
      let s = '';
      try {
        s = readFileSync(`/proc/${p}/fdinfo/${fd}`, 'utf8');
      } catch {}
      const client = s.match(/drm-client-id:\s+(\d+)/)?.[1];
      if (!client || seen.has(client)) continue;
      seen.add(client);
      // memory regions only (not the engines' cycles); a value with no unit is in bytes
      for (const m of s.matchAll(/drm-total-(?!cycles)[\w-]+:\s+(\d+)\s*(KiB|MiB)?/g))
        kb += Number(m[1]) * (m[2] === 'MiB' ? 1024 : m[2] === 'KiB' ? 1 : 1 / 1024);
    }
  }
  return Math.round(kb / 1024);
}

const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9' ]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
// the words of the text whisper did not hear: an edit distance's deletions and substitutions
export function missed(text: string, heard: string): number {
  const a = words(text);
  const b = words(heard);
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  // insertions do not count as missed: walk back and count the rest
  let i = a.length;
  let j = b.length;
  let miss = 0;
  while (i > 0) {
    if (j > 0 && d[i][j] === d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)) {
      if (a[i - 1] !== b[j - 1]) miss++;
      i--;
      j--;
    } else if (j > 0 && d[i][j] === d[i][j - 1] + 1) j--;
    else {
      miss++;
      i--;
    }
  }
  return miss;
}

function wav(path: string, pcm: Buffer, sr: number) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(sr, 24);
  h.writeUInt32LE(sr * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(pcm.length, 40);
  writeFileSync(path, Buffer.concat([h, pcm]));
}

export async function runVoice(voice: string, outDir: string, extraEnv: Record<string, string> = {}) {
  mkdirSync(outDir, { recursive: true });
  const piper = voice === 'piper';
  const t0 = performance.now();
  const [python, worker] = expressiveCommand(voice as 'm3');
  const p = piper
    ? spawn(PIPER, [join(ROOT, 'daemon/src/speech-worker.py')], {
        env: { ...process.env, BMO_VOICE_MODEL: join(ROOT, 'assets/voice/bmo.onnx'), ...extraEnv },
        stdio: ['pipe', 'pipe', 'pipe'],
      })
    : spawn(python, [worker], {
        env: { ...expressiveEnv(voice as 'm3'), BMO_VOICE_LOAD_WAIT_S: '600', ...extraEnv },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
  let loadMs = 0;
  let log = '';
  const loaded = new Promise<void>((r) => {
    if (piper) return;
    p.stderr.on('data', (c) => {
      log += c;
      if (/expressive voice (ready|failed)/.test(log)) {
        loadMs ||= performance.now() - t0;
        r();
      }
    });
  });
  const lines = createInterface({ input: p.stdout });
  const queue: Record<string, unknown>[] = [];
  let wake: (() => void) | null = null;
  lines.on('line', (l) => {
    queue.push(JSON.parse(l));
    wake?.();
  });
  const next = async () => {
    while (!queue.length) await new Promise<void>((r) => (wake = r));
    return queue.shift() as Record<string, unknown> & { type: string };
  };
  const ready = await next();
  const sr = Number(ready.sr);
  if (piper) loadMs = performance.now() - t0;
  else await loaded;
  if (/failed to load/.test(log)) throw new Error(voice + ': ' + log.slice(-800));
  let gpuPeak = gpuMb(p.pid ?? 0);
  const rows = [];
  for (const [k, text] of SENTENCES.entries()) {
    const s0 = performance.now();
    p.stdin.write(JSON.stringify({ type: 'say', id: 's' + k, text, mood: 'happy' }) + '\n');
    let first = 0;
    const pcm: Buffer[] = [];
    const engines = new Set<string>();
    for (;;) {
      const m = await next();
      if (m.type === 'chunk') {
        first ||= performance.now() - s0;
        pcm.push(Buffer.from(String(m.pcm), 'base64'));
        engines.add(String(m.engine ?? 'light'));
      } else if (m.type === 'done') break;
    }
    const ms = performance.now() - s0;
    gpuPeak = Math.max(gpuPeak, gpuMb(p.pid ?? 0));
    const sound = Buffer.concat(pcm);
    const secs = sound.length / 2 / sr;
    const f = join(outDir, `${String(k).padStart(2, '0')}.wav`);
    wav(f, sound, sr);
    rows.push({
      text,
      firstMs: Math.round(first),
      ms: Math.round(ms),
      secs: Math.round(secs * 100) / 100,
      rtf: Math.round((ms / 1000 / secs) * 100) / 100,
      engines: [...engines],
      file: f,
    });
  }
  p.stdin.end();
  await Promise.race([new Promise((r) => p.on('exit', r)), sleep(10000)]);
  p.kill();
  // whisper hears them back
  const files = rows.map((r) => r.file);
  execFileSync(WHISPER, ['-m', WMODEL, '-l', 'en', '-nt', '-np', '-otxt', ...files.flatMap((f) => ['-f', f])], {
    stdio: 'ignore',
  });
  for (const r of rows) {
    const heard = readFileSync(r.file + '.txt', 'utf8').trim();
    // its name alone: the results are committed, and a path holds the user's name
    Object.assign(r, { heard, missed: missed(r.text, heard), file: basename(r.file) });
  }
  return {
    loadMs: Math.round(loadMs),
    firstMs: stats(rows.map((r) => r.firstMs)),
    ms: stats(rows.map((r) => r.ms)),
    rtf: stats(rows.map((r) => r.rtf)),
    gpuPeakMb: gpuPeak,
    light: rows.filter((r) => r.engines.includes('light')).length,
    missedWords: rows.reduce((a, r) => a + ((r as { missed?: number }).missed ?? 0), 0),
    words: rows.reduce((a, r) => a + words(r.text).length, 0),
    rows,
  };
}

if (import.meta.main) {
  const label = process.argv[2] ?? 'now';
  const voices = (process.argv[3] ?? 'hybrid-fish,m3,fast,piper').split(',');
  const out: Record<string, unknown> = {};
  for (const v of voices) {
    out[v] = await runVoice(v, join(homedir(), '.cache/heybmo/perf', 'voice-' + label, v)).catch((e) => {
      console.error(String(e)); // not in the results: a worker's log names the voice's files
      return { error: 'failed' };
    });
    const { rows: _, ...brief } = out[v] as Record<string, unknown>;
    console.log(v, JSON.stringify(brief));
  }
  await writeData('voice-' + label, out);
}
