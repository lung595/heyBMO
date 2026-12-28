// The engine behind his voice, in-process with fake workers: Settings › Voice engine and the PC pick the light
// (Piper) or the expressive worker, a worker is unloaded after its idle time, a missing or broken expressive voice
// gives the light one silently, the expressive worker's sentences come with their mood and their phonemes, and
// VoxCPM2's come in chunks, with one mouth, and it alone speaks French.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import type { ExpressiveVoice, ServerEvent } from '../../shared/protocol.ts';
import { loadSong } from '../src/sing.ts';
import type { Machine } from '../src/speech.ts';

// a worker: its pid (and the expressive voice it was given) on start, each say it gets (with its mood, and [now] for
// a line that must not wait for the voice to load), one chunk
// per say; a file "crash": the expressive one dies before it is ready; "die": at its first say, after it
const PHONEMES = "[['^', 0, 0.04], ['m', 0.04, 0.06], ['a', 0.1, 0.1], ['.', 0.2, 0.1]]";
const worker = (name: string, sr: number) => `#!/usr/bin/env node
const fs = require('fs'), log = (s) => fs.appendFileSync(process.env.LOG_DIR + '/worker.log', s + '\\n');
log('start ${name} ' + process.pid + ' ' + (process.env.BMO_VOICE_EXPRESSIVE || ''));
if ('${name}' === 'expressive') fs.writeFileSync(process.env.LOG_DIR + '/cuda-cache', process.env.CUDA_CACHE_PATH + ' ' + process.env.CUDA_CACHE_MAXSIZE);
if ('${name}' === 'expressive' && fs.existsSync(process.env.LOG_DIR + '/crash')) process.exit(1);
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
out({ type: 'ready', sr: ${sr} });
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l);
  if (m.type !== 'say') return;
  if ('${name}' === 'expressive' && fs.existsSync(process.env.LOG_DIR + '/die')) process.exit(1);
  log('${name} ' + m.text + (m.mood ? ' [' + m.mood + ']' : '') + (m.now ? ' [now]' : ''));
  out({ type: 'chunk', id: m.id, pcm: Buffer.alloc(${sr} * 2 * 0.2).toString('base64'), phonemes: ${PHONEMES}, mood: m.mood });
  out({ type: 'done', id: m.id });
});
`;
const PWPLAY = `#!/usr/bin/env node
const fs = require('fs'), log = (s) => fs.appendFileSync(process.env.LOG_DIR + '/pw-play.log', s + '\\n');
log('start ' + process.argv.slice(2).join(' '));
process.stdin.on('data', () => {});
process.stdin.on('end', () => setTimeout(() => process.exit(0), 20));
`;

const dir = await mkdtemp(join(tmpdir(), 'bmo-engine-'));
const exp = join(dir, 'expressive');
await mkdir(join(exp, 'venv/bin'), { recursive: true });
await mkdir(join(exp, 'hf'));
await writeFile(join(exp, 'ref.wav'), '');
for (const [file, body] of [
  [join(dir, 'piper'), worker('light', 22050)],
  [join(exp, 'venv/bin/python'), worker('expressive', 24000)],
  [join(dir, 'pw-play'), PWPLAY],
]) {
  await writeFile(file, body);
  await chmod(file, 0o755);
}
process.env.PATH = `${dir}:${process.env.PATH}`;
process.env.LOG_DIR = dir;
process.env.BMO_VOICE_LATENCY_MS = '30'; // not this machine's output, whatever it is
process.env.BMO_PIPER = join(dir, 'piper');
process.env.BMO_EXPRESSIVE = exp;
const {
  AUTO_FREE_MB,
  AUTO_ON,
  Speaker,
  pickEngine,
  onBattery,
  savingPower,
  voiceDeviceNow,
  freeMbOn,
  expressiveEnv,
  machine,
  MODEL_FR,
} = await import('../src/speech.ts');

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const lines = async (f: string) => (await readFile(join(dir, f), 'utf8').catch(() => '')).split('\n').filter((s) => s);
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const until = async (ok: () => Promise<boolean> | boolean, ms = 3000) => {
  const t0 = Date.now();
  while (!(await ok())) {
    if (Date.now() - t0 > ms) throw new Error('timed out');
    await wait(5);
  }
};
const desk = (o: Partial<Machine> = {}): Machine => ({
  installed: true,
  device: 'cuda',
  battery: false,
  saving: false,
  freeMb: () => 12000,
  ...o,
});
const lastStart = async (name: string) =>
  (await lines('worker.log')).findLast((l) => l.startsWith(`start ${name}`))?.split(' ') ?? [];
const lastPid = async (name: string) => Number((await lastStart(name))[2]);

test('the engine: light when asked, when files or a GPU are missing, or saving power; Auto wants free VRAM', () => {
  let asked = 0;
  const vram = (mb: number) => () => {
    asked++;
    return mb;
  };
  assert.equal(pickEngine('light', desk()), 'light');
  assert.equal(pickEngine('expressive', desk({ freeMb: vram(100) })), 'expressive', 'asked for: VRAM is not checked');
  assert.equal(asked, 0);
  for (const o of [{ installed: false }, { device: '' as const }, { saving: true }]) {
    assert.equal(pickEngine('expressive', desk(o)), 'light', JSON.stringify(o));
    assert.equal(pickEngine('auto', desk({ ...o, freeMb: vram(99999) })), 'light', JSON.stringify(o));
  }
  assert.equal(asked, 0, 'the GPU is not asked when the answer is light anyway');
  const need = AUTO_FREE_MB['hybrid-fish'];
  assert.equal(pickEngine('auto', desk({ freeMb: vram(need) })), 'expressive');
  assert.equal(pickEngine('auto', desk({ freeMb: vram(need - 1) })), 'light', 'a game holds the GPU');
  // the threshold follows the voice: fish-speech alone holds less than M3
  assert.ok(AUTO_FREE_MB.fish < AUTO_FREE_MB.m3);
  assert.equal(pickEngine('auto', desk({ freeMb: vram(AUTO_FREE_MB.fish) }), 'fish'), 'expressive');
  assert.equal(pickEngine('auto', desk({ freeMb: vram(AUTO_FREE_MB.fish) }), 'm3'), 'light');
  assert.ok(AUTO_FREE_MB.fast < AUTO_FREE_MB['hybrid-fish']);
  // VoxCPM2 holds about 6 GB: its free memory counts when it is asked for too
  for (const setting of ['auto', 'expressive'] as const) {
    assert.equal(pickEngine(setting, desk({ freeMb: vram(AUTO_FREE_MB.voxcpm2) }), 'voxcpm2'), 'expressive', setting);
    assert.equal(pickEngine(setting, desk({ freeMb: vram(AUTO_FREE_MB.voxcpm2 - 1) }), 'voxcpm2'), 'light', setting);
  }
});

test('on an Intel or AMD GPU: Expressive runs there, Auto only where AUTO_ON says it is quick enough', () => {
  for (const device of ['xpu', 'rocm'] as const) {
    assert.equal(pickEngine('expressive', desk({ device })), 'expressive', device);
    assert.equal(pickEngine('auto', desk({ device, freeMb: () => 99999 })), AUTO_ON[device] ? 'expressive' : 'light');
  }
});

test('the GPU the voice was installed for, when it is here, and the memory it may take there', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bmo-gpu-'));
  const home = join(root, 'voice');
  const put = async (f: string, s = '') => {
    await mkdir(join(root, f, '..'), { recursive: true });
    await writeFile(join(root, f), s);
  };
  await mkdir(home);
  // a voice installed before the device file: CUDA's, here only with NVIDIA's driver
  assert.equal(voiceDeviceNow(home, root), '');
  await put('proc/driver/nvidia/gpus/0000:01:00.0/information');
  assert.equal(voiceDeviceNow(home, root), 'cuda');
  // XPU needs an Intel card, ROCm an AMD card and /dev/kfd
  await writeFile(join(home, 'device'), 'xpu\n');
  assert.equal(voiceDeviceNow(home, root), '');
  await put('sys/class/drm/card1/device/vendor', '0x8086\n');
  assert.equal(voiceDeviceNow(home, root), 'xpu');
  await writeFile(join(home, 'device'), 'rocm');
  await put('sys/class/drm/card0/device/vendor', '0x1002');
  assert.equal(voiceDeviceNow(home, root), '');
  await put('dev/kfd');
  assert.equal(voiceDeviceNow(home, root), 'rocm');
  // Intel's iGPU uses the RAM: half of what is free; an AMD card: its free VRAM, the biggest card's
  await put('proc/meminfo', 'MemTotal:       65000000 kB\nMemAvailable:   20480000 kB\n');
  assert.equal(freeMbOn('xpu', root), 10000);
  await put('sys/class/drm/card0/device/mem_info_vram_total', String(16 * 2 ** 30));
  await put('sys/class/drm/card0/device/mem_info_vram_used', String(10 * 2 ** 30));
  assert.equal(freeMbOn('rocm', root), 6144);
  assert.equal(freeMbOn('', root), 0);
  await rm(root, { recursive: true });
});

test("the worker is told its GPU; CUDA's cache only on CUDA", () => {
  assert.equal(expressiveEnv('hybrid-fish', 'xpu').BMO_VOICE_DEVICE, 'xpu');
  assert.equal(expressiveEnv('hybrid-fish', 'xpu').CUDA_CACHE_PATH, process.env.CUDA_CACHE_PATH);
  const neo = expressiveEnv('hybrid-fish', 'xpu').NEO_CACHE_DIR ?? '';
  assert.match(neo, /heybmo\/neo$/);
  assert.ok(existsSync(neo), 'the Intel driver caches nothing in a missing folder');
  assert.equal(expressiveEnv('hybrid-fish', 'rocm').NEO_CACHE_DIR, process.env.NEO_CACHE_DIR);
  assert.match(expressiveEnv('hybrid-fish', 'cuda').CUDA_CACHE_PATH ?? '', /heybmo\/cuda$/);
});

test('on battery: only a discharging battery of the PC itself, not a mouse, and a desktop has none', async () => {
  const sys = async (name: string, files: Record<string, string>) => {
    await mkdir(join(dir, 'ps', name), { recursive: true });
    for (const [f, v] of Object.entries(files)) await writeFile(join(dir, 'ps', name, f), `${v}\n`);
  };
  await sys('hidpp_battery_0', { type: 'Battery', scope: 'Device', status: 'Discharging' });
  await sys('ACAD', { type: 'Mains', online: '0' });
  assert.equal(onBattery(join(dir, 'ps')), false, 'a mouse on battery is not the PC');
  await sys('BAT1', { type: 'Battery', status: 'Charging' });
  assert.equal(onBattery(join(dir, 'ps')), false);
  await sys('BAT1', { type: 'Battery', status: 'Discharging' });
  assert.equal(onBattery(join(dir, 'ps')), true);
  assert.equal(onBattery(join(dir, 'nowhere')), false);
  // on battery is not saving power: under 20 % or the power saver profile is
  const profile = join(dir, 'platform_profile');
  await writeFile(profile, 'balanced\n');
  await sys('BAT1', { type: 'Battery', status: 'Discharging', capacity: '87' });
  assert.equal(
    pickEngine('expressive', desk({ battery: true, saving: savingPower(join(dir, 'ps'), profile) })),
    'expressive',
  );
  await sys('BAT1', { type: 'Battery', status: 'Discharging', capacity: '19' });
  assert.equal(savingPower(join(dir, 'ps'), profile), true, 'low battery');
  await sys('BAT1', { type: 'Battery', status: 'Charging', capacity: '19' });
  assert.equal(savingPower(join(dir, 'ps'), profile), false, 'charging');
  await writeFile(profile, 'low-power\n');
  assert.equal(savingPower(join(dir, 'ps'), profile), true, 'the power saver profile, even plugged in');
  assert.equal(savingPower(join(dir, 'nowhere'), join(dir, 'none')), false);
});

test('the expressive worker: its sentences with their mood, the mouth plays it, unloaded when idle', async () => {
  const evs: ServerEvent[] = [];
  const s = new Speaker((e) => evs.push(e), { machine: () => desk(), idleMs: 400 });
  try {
    const id = s.begin('reply');
    assert.equal(s.loaded, 'expressive');
    s.add(id, 'Ta-da! BMO fixed it.', 'proud');
    s.add(id, 'Now we play.');
    s.end(id);
    await until(() => evs.some((e) => e.type === 'speaking' && !e.on));
    const said = (await lines('worker.log')).filter((l) => !l.startsWith('start'));
    assert.deepEqual(said, ['expressive Ta-da! Beemo fixed it. [proud]', 'expressive Now we play.']);
    const mouths = evs.filter((e): e is Extract<ServerEvent, { type: 'mouth' }> => e.type === 'mouth');
    assert.equal(mouths.length, 2);
    assert.deepEqual(mouths[0].shapes, [
      [0, 'rest', 1],
      [34, 'closed', 1],
      [100, 'open', 1],
      [200, 'rest', 1],
    ]);
    assert.deepEqual([mouths[0].mood, mouths[1].mood], ['proud', undefined]);
    // the player was started again at the worker's own rate before it played
    assert.match((await lines('pw-play.log')).at(-1) ?? '', /--rate 24000/);
    // CUDA keeps the GPU code it prepares for M3 in the voice's own cache, 4 GiB at most
    assert.equal(
      await readFile(join(dir, 'cuda-cache'), 'utf8'),
      `${join(process.env.XDG_CACHE_HOME ?? '', 'heybmo', 'cuda')} 4294967296`,
    );

    // nothing more for the idle time: the worker is gone (its VRAM with it), and the next words load it again
    const pid = await lastPid('expressive');
    await until(() => !alive(pid), 2000);
    assert.equal(s.loaded, null);
    s.line('Again!');
    assert.equal(s.loaded, 'expressive');
    await until(async () => (await lines('worker.log')).includes('expressive Again! [now]'));
    assert.notEqual(await lastPid('expressive'), pid);
  } finally {
    s.close();
  }
});

test('Settings › General › Sleep after: minutes as ms, Never keeps the voice loaded, an odd value changes nothing', async () => {
  const { sleepMs } = await import('../src/config.ts');
  assert.equal(sleepMs(5), 300_000);
  assert.equal(sleepMs(30), 1_800_000);
  assert.equal(sleepMs(0), 0);
  assert.equal(sleepMs(7), undefined);
  assert.equal(sleepMs('5'), undefined);
  // the environment's (the tests') wins
  assert.equal(sleepMs(0, '1500'), 1500);
  const s = new Speaker(() => {}, { machine: () => desk(), idleMs: 400 });
  try {
    s.setIdle(0);
    s.setIdle(7);
    s.warm();
    assert.equal(s.loaded, 'expressive');
    await until(async () => (await lines('worker.log')).at(-1)?.startsWith('start expressive') ?? false);
    const pid = await lastPid('expressive');
    await new Promise((r) => setTimeout(r, 800));
    assert.ok(alive(pid), 'Never: still loaded after twice the old idle time');
  } finally {
    s.close();
  }
});

test('Settings › Voice engine and the battery swap the worker while he is quiet', async () => {
  let m = desk();
  const s = new Speaker(() => {}, { machine: () => m });
  try {
    const before = (await lines('worker.log')).filter((l) => l.startsWith('start expressive')).length;
    s.warm();
    assert.equal(s.loaded, 'expressive');
    await until(
      async () => (await lines('worker.log')).filter((l) => l.startsWith('start expressive')).length > before,
    );
    const pid = await lastPid('expressive');
    assert.ok(alive(pid));
    s.setEngine('light');
    assert.equal(s.loaded, 'light');
    await until(() => !alive(pid));
    s.setEngine('auto');
    assert.equal(s.loaded, 'expressive');
    // saving power: the expressive voice makes way at his next words
    m = desk({ battery: true, saving: true });
    const id = s.begin('line');
    assert.equal(s.loaded, 'light');
    s.add(id, 'On battery now.');
    s.end(id);
    await until(async () => (await lines('worker.log')).includes('light On battery now. [now]'));
  } finally {
    s.close();
  }
});

test('Settings › Voice engine changed while he speaks: his next words take it', async () => {
  const s = new Speaker(() => {}, { machine: () => desk() });
  try {
    s.begin('line');
    assert.equal(s.loaded, 'expressive');
    s.setEngine('light');
    assert.equal(s.loaded, 'expressive', 'not mid-sentence');
    s.begin('line');
    assert.equal(s.loaded, 'light');
  } finally {
    s.close();
  }
});

test('Settings › Expressive voice: the worker starts again with it, and one whose files are missing is light', async () => {
  const s = new Speaker(() => {}, { machine: (v: ExpressiveVoice) => desk({ installed: v !== 'hybrid-bmo' }) });
  try {
    const started = (voice: string) => async () => (await lines('worker.log')).filter((l) => l.endsWith(` ${voice}`));
    const before = (await started('hybrid-fish')()).length;
    s.warm();
    await until(async () => (await started('hybrid-fish')()).length > before);
    const pid = await lastPid('expressive');
    s.setEngine('auto', 'fish');
    assert.equal(s.loaded, 'expressive');
    await until(() => !alive(pid));
    await until(async () => (await lastStart('expressive'))[3] === 'fish');
    s.setEngine('auto', 'hybrid-bmo');
    assert.equal(s.loaded, 'light', 'hybrid-bmo is not installed here');
  } finally {
    s.close();
  }
});

test('Auto, short of VRAM for its voice, starts the fast one (Nano) when it fits, else the light one', async () => {
  let free = AUTO_FREE_MB['hybrid-fish'] - 1;
  const s = new Speaker(() => {}, { machine: () => desk({ freeMb: () => free }) });
  try {
    s.warm();
    assert.equal(s.loaded, 'expressive');
    await until(async () => (await lastStart('expressive'))[3] === 'fast');
    free = AUTO_FREE_MB.fast - 1;
    s.setEngine('auto', 'm3');
    assert.equal(s.loaded, 'light');
  } finally {
    s.close();
  }
});

// VoxCPM2's folder, with a python that streams a sentence in three chunks of 0.1 s; a file "vox-fails": it cannot say a
// French one; "vox-noload": it could not load; "vox-crash": it dies before it is ready, "vox-slow": it is ready 0.3 s after its start
const STREAM = `#!/usr/bin/env node
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
const fs = require('fs'), log = (s) => fs.appendFileSync(process.env.LOG_DIR + '/worker.log', s + '\\n');
const here = (f) => fs.existsSync(process.env.LOG_DIR + '/' + f);
log('start voxcpm2 ' + process.pid + ' ' + process.argv[2]);
if (here('vox-crash')) setTimeout(() => process.exit(1), 100);
else setTimeout(() => out({ type: 'ready', sr: 48000 }), here('vox-slow') ? 300 : 0);
if (here('vox-noload')) setTimeout(() => out({ type: 'failed' }), 20);
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l);
  if (m.type !== 'say') return log('voxcpm2 ' + m.type);
  log('voxcpm2 ' + m.lang + ': ' + m.text);
  if (m.lang === 'fr' && here('vox-fails')) return out({ type: 'done', id: m.id, failed: true });
  const all = [['m', 0, 0.1], ['a', 0.1, 0.1], ['m', 0.2, 0.1]];
  for (let i = 1; i <= 3; i++)
    out({ type: 'chunk', id: m.id, pcm: Buffer.alloc(9600, 40).toString('base64'), more: i > 1, phonemes: all.slice(0, i), mood: m.mood });
  out({ type: 'done', id: m.id });
});
`;
const VOX = join(exp, 'voxcpm2');

test('VoxCPM2: its folder missing, or too little free memory, and the light voice speaks', async () => {
  assert.equal(machine('voxcpm2').installed, false, 'no folder');
  await mkdir(join(VOX, 'venv/bin'), { recursive: true });
  await mkdir(join(VOX, 'hf'));
  await mkdir(join(VOX, 'voice'));
  await writeFile(join(VOX, 'venv/bin/python'), STREAM);
  await chmod(join(VOX, 'venv/bin/python'), 0o755);
  assert.equal(machine('voxcpm2').installed, true, 'no voice of the user: the shipped one');
  let m = desk({ installed: false });
  const evs: ServerEvent[] = [];
  const s = new Speaker((e) => evs.push(e), { machine: () => m });
  try {
    for (const setting of ['expressive', 'auto'] as const) {
      m = desk({ installed: false });
      s.setEngine(setting, 'voxcpm2');
      s.warm();
      assert.equal(s.loaded, 'light', setting);
      // room for the fast voice, not for this one: not the fast one either, it is not the voice the user made
      m = desk({ freeMb: () => AUTO_FREE_MB.voxcpm2 - 1 });
      s.warm();
      assert.equal(s.loaded, 'light', setting);
    }
    const id = s.begin('reply');
    s.add(id, 'The light voice says it.');
    s.end(id);
    await until(() => evs.some((e) => e.type === 'speaking' && !e.on));
    assert.ok((await lines('worker.log')).includes('light The light voice says it.'));
  } finally {
    s.close();
  }
});

test('VoxCPM2 streams: a sentence in chunks plays whole, with one mouth that starts with it and grows', async () => {
  const evs: ServerEvent[] = [];
  const s = new Speaker((e) => evs.push(e), { machine: () => desk() });
  try {
    s.setEngine('expressive', 'voxcpm2');
    const id = s.begin('reply');
    s.add(id, 'One sentence, in three chunks.', 'happy');
    s.add(id, 'And here comes the second one.');
    s.end(id);
    await until(() => evs.some((e) => e.type === 'speaking' && !e.on));
    assert.match((await lastStart('voxcpm2'))[3], /speech-voxcpm2\.py$/);
    const mouths = evs.filter((e): e is Extract<ServerEvent, { type: 'mouth' }> => e.type === 'mouth');
    assert.deepEqual(
      mouths.map((m) => m.len),
      [100, 200, 300, 100, 200, 300],
    );
    const [first, second] = [mouths.slice(0, 3), mouths.slice(3)];
    assert.equal(new Set(first.map((m) => m.at)).size, 1, 'the same start, so the face goes on where it was');
    assert.equal(new Set(second.map((m) => m.at)).size, 1);
    assert.equal(second[0].at, first[0].at + 300, 'the next sentence right after');
    assert.deepEqual(
      first.map((m) => m.shapes.some(([, shape]) => shape === 'open')),
      [false, true, true],
    );
    assert.deepEqual([first[2].mood, second[2].mood], ['happy', undefined]);
  } finally {
    s.close();
  }
});

// what the workers were given since the mark, without their starts
const since = async (mark: number) => (await lines('worker.log')).slice(mark).filter((l) => !l.startsWith('start'));
const quiet = (evs: ServerEvent[]) => () => evs.some((e) => e.type === 'speaking' && !e.on);
const FR = 'BMO a mis la musique en pause.';

test('French: VoxCPM2 says it, his name as it sounds there, and a text read aloud goes in its own language', async () => {
  const evs: ServerEvent[] = [];
  const s = new Speaker((e) => evs.push(e), { machine: () => desk() });
  try {
    s.setEngine('expressive', 'voxcpm2');
    const mark = (await lines('worker.log')).length;
    const id = s.begin('reply');
    s.add(id, FR, 'proud', 'fr');
    s.add(id, 'BMO paused the music.', 'proud', 'en');
    s.end(id);
    await until(quiet(evs));
    assert.deepEqual(await since(mark), [
      'voxcpm2 fr: Bimo a mis la musique en pause.',
      'voxcpm2 en: Beemo paused the music.',
    ]);
    evs.length = 0;
    s.line('Il est 14 h 05 et tout est calme ici.');
    await until(quiet(evs));
    assert.equal((await since(mark)).at(-1), 'voxcpm2 fr: Il est quatorze heures cinq et tout est calme ici.');
    // its punctuation tells, when no word does
    evs.length = 0;
    s.line('Super idée, petit humain !');
    await until(quiet(evs));
    assert.equal((await since(mark)).at(-1), 'voxcpm2 fr: Super idée, petit humain !');
  } finally {
    s.close();
  }
});

test('French with no VoxCPM2: not a sound nor a mouth, whatever is missing, and English goes on', async () => {
  const cases: [string, Partial<Machine>, 'light' | 'expressive', ExpressiveVoice][] = [
    ['its files', { installed: false }, 'expressive', 'voxcpm2'],
    ['the memory', { freeMb: () => AUTO_FREE_MB.voxcpm2 - 1 }, 'expressive', 'voxcpm2'],
    ['the power saver', { saving: true }, 'expressive', 'voxcpm2'],
    ['the light voice was picked', {}, 'light', 'voxcpm2'],
    ['another expressive voice', {}, 'expressive', 'hybrid-fish'],
  ];
  for (const [what, o, setting, voice] of cases) {
    const evs: ServerEvent[] = [];
    const s = new Speaker((e) => evs.push(e), { machine: () => desk(o) });
    try {
      s.setEngine(setting, voice);
      const mark = (await lines('worker.log')).length;
      const id = s.begin('reply');
      s.add(id, FR, 'happy', 'fr');
      s.end(id);
      assert.ok(!evs.some((e) => e.type === 'mouth' || (e.type === 'speaking' && e.on)), what);
      assert.equal(s.speakingReply, false, 'nothing is waited for');
      s.line(FR);
      evs.length = 0;
      const next = s.begin('reply');
      s.add(next, FR, 'happy', 'fr');
      s.add(next, 'And this in English.', 'happy', 'en');
      s.end(next);
      await until(quiet(evs));
      assert.deepEqual(
        (await since(mark)).map((l) => l.replace(/^\w+ /, '')),
        ['And this in English. [happy]'],
        what,
      );
    } finally {
      s.close();
    }
  }
});

test("French with the light voice's French model: it says it when VoxCPM2 cannot", async () => {
  await mkdir(dirname(MODEL_FR), { recursive: true });
  await writeFile(MODEL_FR, '');
  const evs: ServerEvent[] = [];
  const s = new Speaker((e) => evs.push(e), { machine: () => desk({ saving: true }) });
  try {
    s.setEngine('expressive', 'voxcpm2');
    const mark = (await lines('worker.log')).length;
    const id = s.begin('reply');
    assert.ok(s.says('fr'));
    s.add(id, FR, undefined, 'fr');
    s.end(id);
    await until(quiet(evs));
    assert.equal((await since(mark)).length, 1);
    assert.ok(evs.some((e) => e.type === 'mouth'));
  } finally {
    s.close();
    await rm(MODEL_FR);
  }
});

test('VoxCPM2 dies while it loads: the English that waited is said, the French is not', async () => {
  await writeFile(join(dir, 'vox-crash'), '');
  const evs: ServerEvent[] = [];
  const s = new Speaker((e) => evs.push(e), { machine: () => desk() });
  try {
    s.setEngine('expressive', 'voxcpm2');
    const mark = (await lines('worker.log')).length;
    const id = s.begin('reply');
    s.add(id, FR, undefined, 'fr');
    s.add(id, 'And this in English.');
    s.end(id);
    await until(quiet(evs));
    assert.deepEqual(await since(mark), ['light And this in English.']);
    // French alone: the reply ends, with nothing said
    s.setEngine('auto', 'voxcpm2');
    evs.length = 0;
    const alone = s.begin('reply');
    s.add(alone, FR, undefined, 'fr');
    s.end(alone);
    assert.equal(s.speakingReply, true, 'it waits for the load');
    await until(quiet(evs));
    assert.ok(!evs.some((e) => e.type === 'mouth'));
    assert.equal(s.speakingReply, false);
  } finally {
    s.close();
    await rm(join(dir, 'vox-crash'), { force: true });
  }
});

test('VoxCPM2 fails a French sentence (its GPU lost in a suspend): silence, and a new worker for the next', async () => {
  await writeFile(join(dir, 'vox-fails'), '');
  const evs: ServerEvent[] = [];
  const s = new Speaker((e) => evs.push(e), { machine: () => desk() });
  try {
    s.setEngine('expressive', 'voxcpm2');
    const mark = (await lines('worker.log')).length;
    const id = s.begin('reply');
    s.add(id, FR, undefined, 'fr');
    s.end(id);
    await until(quiet(evs));
    assert.ok(!evs.some((e) => e.type === 'mouth'));
    const pid = await lastPid('voxcpm2');
    await rm(join(dir, 'vox-fails'));
    // it is replaced as soon as he is quiet, before he is asked anything
    await until(() => !alive(pid));
    await until(async () => (await lastPid('voxcpm2')) !== pid);
    evs.length = 0;
    const next = s.begin('reply');
    s.add(next, FR, undefined, 'fr');
    s.end(next);
    await until(quiet(evs));
    assert.equal((await since(mark)).filter((l) => l.startsWith('voxcpm2 fr:')).length, 2);
    assert.ok(evs.some((e) => e.type === 'mouth'));
  } finally {
    s.close();
    await rm(join(dir, 'vox-fails'), { force: true });
  }
});

test('VoxCPM2 could not load: the light voice is the one there, and it is not tried again at each use', async () => {
  await writeFile(join(dir, 'vox-noload'), '');
  const evs: ServerEvent[] = [];
  const s = new Speaker((e) => evs.push(e), { machine: () => desk() });
  const now = Date.now;
  try {
    s.setEngine('expressive', 'voxcpm2');
    s.warm();
    assert.ok(s.says('fr'), 'as far as he knows');
    await until(() => s.loaded === 'light');
    assert.deepEqual([s.says('fr'), s.says('en')], [false, true]);
    const pid = await lastPid('voxcpm2');
    s.warm();
    assert.ok(alive(pid));
    await rm(join(dir, 'vox-noload'));
    Date.now = () => now() + 6 * 60_000;
    s.warm();
    assert.equal(s.loaded, 'expressive');
    await until(() => !alive(pid));
  } finally {
    Date.now = now;
    s.close();
    await rm(join(dir, 'vox-noload'), { force: true });
  }
});

test('VoxCPM2 made way for a game: it comes back once the memory is free, also when it held it itself', async () => {
  let free = AUTO_FREE_MB.voxcpm2 - 1;
  const s = new Speaker(() => {}, { machine: () => desk({ freeMb: () => free }) });
  try {
    s.setEngine('expressive', 'voxcpm2');
    s.warm();
    assert.equal(s.loaded, 'light');
    free = AUTO_FREE_MB.voxcpm2;
    // not as he is about to speak, as a load is long: once he has spoken
    s.warm(true);
    const id = s.begin('reply');
    s.add(id, 'The game is over.');
    assert.equal(s.loaded, 'light');
    s.end(id);
    await until(() => s.loaded === 'expressive');
    await until(async () => (await lines('worker.log')).at(-1)?.startsWith('start voxcpm2') ?? false);
    // another expressive voice, then it again: the one that goes still holds the memory for a moment
    s.setEngine('expressive', 'm3');
    await until(async () => (await lastStart('expressive'))[3] === 'm3');
    const pid = await lastPid('expressive');
    free = 1000;
    s.setEngine('expressive', 'voxcpm2');
    assert.equal(s.loaded, 'light');
    free = 12000;
    await until(() => !alive(pid));
    await until(() => s.loaded === 'expressive');
  } finally {
    s.close();
  }
});

test('a new message, or the voice changed, while he speaks French: he stops, or ends his sentence', async () => {
  await writeFile(join(dir, 'vox-slow'), '');
  const evs: ServerEvent[] = [];
  const s = new Speaker((e) => evs.push(e), { machine: () => desk() });
  try {
    s.setEngine('expressive', 'voxcpm2');
    const mark = (await lines('worker.log')).length;
    // cut while the voice loads: never said
    s.add(s.begin('reply'), 'Une phrase que personne ne veut plus.', undefined, 'fr');
    s.stop();
    const id = s.begin('reply');
    s.add(id, FR, undefined, 'fr');
    await until(() => evs.some((e) => e.type === 'mouth'));
    // cut mid-sentence: the worker is told, and the old reply's words are dropped
    s.stop();
    s.add(id, 'Et ceci non plus.', undefined, 'fr');
    const next = s.begin('reply');
    s.add(next, 'Je suis encore là.', undefined, 'fr');
    s.setEngine('light', 'voxcpm2');
    assert.equal(s.loaded, 'expressive', 'not mid-sentence');
    s.end(next);
    evs.length = 0;
    await until(quiet(evs));
    assert.deepEqual(await since(mark), [
      'voxcpm2 fr: Bimo a mis la musique en pause.',
      'voxcpm2 cancel',
      'voxcpm2 fr: Je suis encore là.',
    ]);
    assert.equal(s.loaded, 'light', 'the voice changed takes over once he is quiet');
  } finally {
    s.close();
    await rm(join(dir, 'vox-slow'), { force: true });
  }
});

test("a song plays on when the worker's ready brings another rate", async () => {
  const evs: ServerEvent[] = [];
  const s = new Speaker((e) => evs.push(e), { machine: () => desk() });
  try {
    const before = (await lines('worker.log')).length;
    s.warm();
    const { song, file } = loadSong('jingle-bells')!;
    s.sing(file, song);
    // the worker's ready (24000, not the guessed 22050) lands while the song plays
    await until(async () => (await lines('worker.log')).slice(before).some((l) => l.startsWith('start expressive')));
    await wait(300);
    assert.ok(!evs.some((e) => e.type === 'speaking' && !e.on), 'the song was not cut');
    assert.match((await lines('pw-play.log')).at(-1) ?? '', /jingle-bells\.flac/, 'no raw player took its place');
  } finally {
    s.close();
  }
});

test('a song asked for during a spoken reply waits for its end', async () => {
  const evs: ServerEvent[] = [];
  const s = new Speaker((e) => evs.push(e), { machine: () => desk() });
  try {
    const id = s.begin('reply');
    s.add(id, 'One sentence here.');
    const { song, file } = loadSong('we-wish-you')!;
    s.sing(file, song);
    assert.ok(!evs.some((e) => e.type === 'sing'));
    s.end(id);
    await until(() => evs.some((e) => e.type === 'sing'));
  } finally {
    s.close();
  }
});

test('an expressive voice that dies mid-reply: he stops speaking, and his next words take the light one', async () => {
  await writeFile(join(dir, 'die'), '');
  const evs: ServerEvent[] = [];
  const s = new Speaker((e) => evs.push(e), { machine: () => desk() });
  try {
    const id = s.begin('reply');
    s.add(id, 'Hello there, my friend.', 'happy');
    s.end(id);
    await until(() => evs.some((e) => e.type === 'speaking' && !e.on));
    assert.equal(s.loaded, null);
    s.begin('reply');
    assert.equal(s.loaded, 'light');
  } finally {
    s.close();
    await rm(join(dir, 'die'), { force: true });
  }
});

test('an expressive voice that cannot start: the light one says the same words, silently', async () => {
  await writeFile(join(dir, 'crash'), '');
  const evs: ServerEvent[] = [];
  const s = new Speaker((e) => evs.push(e), { machine: () => desk() });
  try {
    const id = s.begin('reply');
    s.add(id, 'Hello there, my friend.', 'happy');
    s.end(id);
    await until(() => evs.some((e) => e.type === 'speaking' && !e.on));
    assert.equal(s.loaded, 'light');
    assert.equal((await lines('worker.log')).at(-1), 'light Hello there, my friend. [happy]');
    assert.equal(evs.filter((e) => e.type === 'mouth').length, 1);
    // and it is not tried again until the setting changes
    s.warm();
    assert.equal(s.loaded, 'light');
  } finally {
    s.close();
    await rm(join(dir, 'crash'), { force: true });
  }
});
