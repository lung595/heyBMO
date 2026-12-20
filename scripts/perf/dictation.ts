// Dictation: from the end of speech to the text, on 10 fixed French recordings (Chatterbox in French, made once in
// ~/.cache/heybmo/perf/dictation/), through the daemon's own transcribe() with the user's dictionary prompt; whisper's
// own "load time" from a run of whisper-cli with the same model; the words it got wrong.
// `node scripts/perf/dictation.ts [label] [whisper|cohere]` writes docs/perf/data/dictation-<label>.json.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { loadDict, promptOf } from '../../daemon/src/dictionary.ts';
import { transcribe } from '../../daemon/src/voice.ts';
import type { DictationEngine } from '../../shared/protocol.ts';
import { stats, writeData } from './common.ts';

export const PHRASES = [
  'Ouvre Firefox et va sur la page des actualités.',
  'Mets la musique un peu moins fort, s’il te plaît.',
  'Rappelle-moi dans vingt minutes de sortir les lasagnes du four.',
  'Quel temps fait-il demain matin à Lyon ?',
  'Éteins le Bluetooth et active le mode ne pas déranger.',
  'Écris un message à Julie pour lui dire que je serai en retard.',
  'Combien de place reste-t-il sur mon disque dur ?',
  'Lance la playlist de Noël dans Feishin.',
  'Ferme toutes les fenêtres sauf le terminal.',
  'Explique-moi comment marche la mémoire partagée de la carte graphique.',
];
const DIR = join(homedir(), '.cache/heybmo/perf/dictation');
const PY = join(homedir(), '.local/share/heybmo/expressive/venv/bin/python');
const WHISPER = join(homedir(), '.local/share/heybmo/whisper/build/bin/whisper-cli');
const MODEL = join(homedir(), '.local/share/heybmo/models/ggml-large-v3-turbo-q5_0.bin');

const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[’']/g, ' ')
    .replace(/[^\p{L}\p{N} ]+/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
// word error rate: edit distance over the words, over the text's count
export function wer(text: string, heard: string): number {
  const a = words(text);
  const b = words(heard);
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++)
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length] / a.length;
}

// the fixed recordings: made once by Chatterbox in French (dictation-voices.py), else by espeak-ng
function recording(i: number): Buffer {
  const raw = join(DIR, `${i}.raw`);
  if (!existsSync(raw)) {
    mkdirSync(DIR, { recursive: true });
    const w = join(DIR, `${i}.wav`);
    if (!existsSync(w) && existsSync(PY))
      execFileSync(PY, [join(import.meta.dirname, 'dictation-voices.py'), DIR, ...PHRASES], { stdio: 'ignore' });
    if (!existsSync(w)) execFileSync('espeak-ng', ['-v', 'fr', '-s', '160', '-w', w, PHRASES[i]]);
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', w, '-ar', '16000', '-ac', '1', '-f', 's16le', raw]);
  }
  return readFileSync(raw);
}

if (import.meta.main) {
  const label = process.argv[2] ?? 'now';
  const engine: DictationEngine = process.argv[3] === 'cohere' ? 'cohere' : 'whisper';
  const prompt = promptOf(loadDict().words);
  const rows = [];
  for (let i = 0; i < PHRASES.length; i++) {
    const pcm = recording(i);
    const t0 = performance.now();
    const heard = await transcribe(pcm, 'fr', prompt, engine);
    rows.push({
      text: PHRASES[i],
      heard,
      ms: Math.round(performance.now() - t0),
      wer: Math.round(wer(PHRASES[i], heard) * 1000) / 1000,
    });
  }
  const one =
    engine === 'whisper'
      ? spawnSync(WHISPER, ['-m', MODEL, '-l', 'fr', '-nt', '-f', join(DIR, '0.wav')], { encoding: 'utf8' })
      : null;
  const load = Number(one?.stderr.match(/load time =\s+([\d.]+) ms/)?.[1] ?? 0);
  const out = {
    engine,
    ms: stats(rows.map((r) => r.ms)),
    wer: stats(rows.map((r) => r.wer)),
    whisperLoadMs: load,
    prompt,
    rows,
  };
  console.log(JSON.stringify({ engine, ms: out.ms, wer: out.wer, whisperLoadMs: load }));
  await writeData('dictation-' + label, out);
}
