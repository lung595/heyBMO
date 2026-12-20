// Self-check of Bmo's ears: level, warnings, WAV header, and the listen round trip through the
// daemon with a fake pw-record (a loud tone) and a fake whisper on PATH.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmod, mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { Judge, level, madeUp, wav } from '../src/voice.ts';

const tone = (amp: number, n = 640) => {
  const b = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(amp * 32767 * Math.sin(i / 3)), i * 2);
  return b;
};

test('level, warnings, wav', () => {
  const l = level(tone(0.5));
  assert.ok(l.rms > 0.33 && l.rms < 0.37, String(l.rms));
  assert.ok(l.peak > 0.49 && l.peak <= 0.5);
  assert.deepEqual(level(Buffer.alloc(0)), { rms: 0, peak: 0 });

  const quiet = new Judge();
  let w = null;
  for (let i = 0; i < 25; i++) w = quiet.add(level(tone(0.005)));
  assert.equal(w, null, 'not while recording');
  assert.equal(quiet.end(), 'low');
  const ok = new Judge();
  for (let i = 0; i < 25; i++) w = ok.add(level(tone(0.3)));
  assert.equal(w, null);
  assert.equal(ok.end(), null);
  const loud = new Judge();
  for (let i = 0; i < 3; i++) w = loud.add(level(tone(1)));
  assert.equal(w, 'clip');

  const f = wav(Buffer.alloc(100));
  assert.equal(f.length, 144);
  assert.equal(f.toString('ascii', 0, 4), 'RIFF');
  assert.equal(f.readUInt32LE(24), 16000);
  assert.equal(f.readUInt32LE(40), 100);
});

const PWREC = `#!/usr/bin/env node
// a loud tone in 40 ms chunks until SIGINT
const b = Buffer.alloc(1280); for (let i = 0; i < 640; i++) b.writeInt16LE(Math.round(20000 * Math.sin(i / 3)), i * 2);
const t = setInterval(() => process.stdout.write(b), 40);
process.on('SIGINT', () => { clearInterval(t); process.exit(0); });
`;
const WHISPER = `#!/usr/bin/env node
const a = process.argv; console.log('  bonjour  Bmo (' + a[a.indexOf('-l') + 1] + ', ' + require('fs').statSync(a[a.indexOf('-f') + 1]).size + ' o)');
`;
const TRANSCRIBE = `#!/usr/bin/env node
const fs = require('fs');
const a = process.argv;
const wav = a.find(x => x.endsWith('.wav'));
const lang = a.includes('-l') ? a[a.indexOf('-l') + 1] : 'auto';
const out = a[a.indexOf('-o') + 1];
const assert = (ok, msg) => { if (!ok) { console.error(msg); process.exit(2); } };
assert(a.includes('--style') && a[a.indexOf('--style') + 1] === 'clean', 'no clean style');
assert(a.includes('--timestamps') && a[a.indexOf('--timestamps') + 1] === 'none', 'no timestamps none');
fs.writeFileSync(out, '  bonjour  Cohere (' + lang + ', ' + fs.statSync(wav).size + ' o)  ');
`;

test('listen: level, warn, heard', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bmo-v-'));
  await writeFile(join(dir, 'pw-record'), PWREC);
  await writeFile(join(dir, 'whisper'), WHISPER);
  await writeFile(join(dir, 'transcribe'), TRANSCRIBE);
  await chmod(join(dir, 'pw-record'), 0o755);
  await chmod(join(dir, 'whisper'), 0o755);
  await chmod(join(dir, 'transcribe'), 0o755);
  const env = {
    ...process.env,
    PATH: dir + ':' + process.env.PATH,
    XDG_RUNTIME_DIR: dir,
    // the brains' settings and caches in the test's folder, and no models.dev fetch
    XDG_CONFIG_HOME: dir,
    XDG_CACHE_HOME: dir,
    BMO_MODELS_DEV_URL: 'http://127.0.0.1:9/none',
    BMO_HISTORY: join(dir, 'history.json'),
    BMO_WHISPER: join(dir, 'whisper'),
    BMO_TRANSCRIBE: join(dir, 'transcribe'),
    BMO_COHERE_MODEL: join(dir, 'cohere.gguf'),
  };
  const d = spawn(process.execPath, [join(import.meta.dirname, '../src/main.ts'), '--serve'], {
    env,
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  await new Promise((r) => d.stderr!.once('data', r));
  try {
    const c = createConnection(join(dir, 'heybmo.sock')).on('error', () => {});
    const evs: any[] = [];
    const lines = createInterface({ input: c });
    // every event is kept, also while no next() waits; next(type) takes the first of that type past the last taken
    let seen = 0;
    let wake = () => {};
    lines.on('line', (l) => {
      evs.push(JSON.parse(l));
      wake();
    });
    const next = async (type: string) => {
      for (;;) {
        const i = evs.findIndex((e, j) => j >= seen && e.type === type);
        if (i >= 0) {
          seen = i + 1;
          return evs[i];
        }
        await new Promise<void>((r) => {
          wake = r;
        });
      }
    };
    await next('history');
    c.write(JSON.stringify({ type: 'listen', on: true, lang: 'en' }) + '\n');
    assert.equal((await next('listen')).on, true);
    const lv = await next('level');
    assert.ok(lv.rms > 0.3, JSON.stringify(lv));
    // each level is one 1280-byte frame: counted, not timed, so a busy machine records as much
    for (let i = 0; i < 14; i++) await next('level');
    c.write(JSON.stringify({ type: 'listen', on: false }) + '\n');
    const h = await next('heard');
    assert.match(h.text, /^bonjour Bmo \(en, \d+ o\)$/);
    assert.ok(Number(h.text.match(/(\d+) o/)[1]) > 16000, 'about half a second or more of audio');
    assert.deepEqual(
      (await readdir(dir)).filter((n) => n.startsWith('bmo-voice')),
      [],
      'the recording is not kept',
    );
    assert.ok(evs.some((e) => e.type === 'listen' && e.on === false));
    assert.ok(!evs.some((e) => e.type === 'warn' && e.warn), 'a normal level gives no warning');

    // Cohere Nano: transcribe.cpp's CLI, its output file, and the same cleanup
    c.write(JSON.stringify({ type: 'listen', on: true, lang: 'auto', engine: 'cohere' }) + '\n');
    await next('listen');
    for (let i = 0; i < 14; i++) await next('level');
    c.write(JSON.stringify({ type: 'listen', on: false }) + '\n');
    const hc = await next('heard');
    assert.match(hc.text, /^bonjour Cohere \(auto, \d+ o\)$/);
    assert.ok(Number(hc.text.match(/(\d+) o/)[1]) > 16000, 'about half a second or more of audio');
    assert.deepEqual(
      (await readdir(dir)).filter((n) => n.startsWith('bmo-voice')),
      [],
      'Cohere’s recording and output are not kept',
    );

    // a cancelled recording gives no text
    c.write(JSON.stringify({ type: 'listen', on: true }) + '\n');
    await next('level');
    c.write(JSON.stringify({ type: 'listen', cancel: true }) + '\n');
    assert.equal((await next('listen')).on, false);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(evs.filter((e) => e.type === 'heard').length, 2);

    // a start while recording (the chat lost track of it) starts over: the first part is not transcribed
    c.write(JSON.stringify({ type: 'listen', on: true }) + '\n');
    for (let i = 0; i < 15; i++) await next('level');
    c.write(JSON.stringify({ type: 'listen', on: true }) + '\n');
    // past the 0.3 s a transcription needs (7.5 frames)
    for (let i = 0; i < 9; i++) await next('level');
    c.write(JSON.stringify({ type: 'listen', on: false }) + '\n');
    const again = Number((await next('heard')).text.match(/(\d+) o/)[1]);
    assert.ok(again < 24000, `only the new recording: ${again} o`);

    // the chat that started a recording goes away: the mic stops
    const c2 = createConnection(join(dir, 'heybmo.sock')).on('error', () => {});
    c2.write(JSON.stringify({ type: 'listen', on: true }) + '\n');
    await next('level');
    c2.end();
    assert.equal((await next('listen')).on, false);
    c.end();
  } finally {
    d.kill();
  }
});

test('lines whisper makes up from silence are dropped', () => {
  for (const t of [
    "- Sous-titrage ST' 501",
    "Merci d'avoir regardé cette vidéo !",
    'Thank you for watching.',
    "Sous-titres réalisés par la communauté d'Amara.org",
  ])
    assert.equal(madeUp(t), true, t);
  for (const t of ['Baisse le volume', 'Merci Bmo', 'Regarde cette vidéo']) assert.equal(madeUp(t), false, t);
});
