// The dependency installer with fakes only (no pkexec, no package installed, nothing big downloaded): the command
// lines per package manager, the detection (managers, atomic systems, battery, network), the plans and their
// thresholds, the steps' commands, and every edge case of the queue: wrong password, no password dialog, package
// not found (and the others installed), package manager busy (tried again by itself), network cut (resumed), bad
// checksum (twice: stop), stop (kept, resumed; the root step cannot be stopped), offline, battery (When I plug in),
// failed build (the processor's), no Vulkan, no NVIDIA, disk full, item dependencies, no automatic updates, removing.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import type { InstallState } from '../../shared/protocol.ts';
import {
  copyLine,
  dependents,
  effective,
  ITEMS,
  installArgv,
  nameFor,
  removeArgv,
  sudoLine,
} from '../src/install/catalog.ts';
import { found, net, osName, power, probe } from '../src/install/detect.ts';
import { type Runner, stepError, sysError } from '../src/install/installer.ts';
import { closure, plan, things, type View, type VoiceChoice, voiceNeeds } from '../src/install/plan.ts';
import { CHATTERBOX_FILES, NANO_FILES, shipTakes } from '../src/install/steps.ts';
import { type Hardware, voiceDevice } from '../src/local/hardware.ts';
import { IMAGE } from '../src/searxng.ts';
import { startDaemon } from './fakes.ts';
import { AMD, BASE, type Fake, fake, GPU, INTEL, NONE, ROOT, settle, tmp } from './install-fake.ts';

// ── Command lines ──

test('one pkexec command per batch, each package once, named for its manager', () => {
  assert.deepEqual(installArgv('dnf', ['cmake', 'git', 'cmake']), ['pkexec', 'dnf', 'install', '-y', 'cmake', 'git']);
  assert.equal(installArgv('pacman', ['a']).join(' '), 'pkexec pacman -S --needed --noconfirm a');
  assert.equal(installArgv('apt-get', ['a']).join(' '), 'pkexec apt-get install -y a');
  assert.equal(installArgv('zypper', ['a']).join(' '), 'pkexec zypper --non-interactive install a');
  assert.equal(removeArgv('dnf', ['playerctl']).join(' '), 'pkexec dnf remove -y playerctl');
  assert.equal(removeArgv('pacman', ['playerctl']).join(' '), 'pkexec pacman -R --noconfirm playerctl');
  assert.equal(nameFor('apt-get', 'gcc-c++'), 'g++');
  assert.equal(nameFor('pacman', 'cups-client'), 'cups');
  assert.equal(nameFor('pacman', 'pipewire-utils'), 'pipewire');
  assert.equal(nameFor('zypper', 'nodejs'), '/usr/bin/node');
  assert.equal(nameFor('rpm-ostree', 'gcc-c++'), 'gcc-c++');
  assert.equal(nameFor('dnf', 'lm_sensors'), 'lm_sensors');
  // an atomic system: the line to copy, never run; no known manager: the names
  assert.equal(copyLine('rpm-ostree', ['cmake', 'git']), 'rpm-ostree install --idempotent cmake git');
  assert.equal(copyLine('', ['cmake']), 'cmake');
  assert.equal(sudoLine(['pkexec', 'dnf', 'install', '-y', 'x']), 'sudo dnf install -y x');
});

test('the items follow the PC: no Vulkan builds for the processor with a smaller model, no NVIDIA no expressive voice', () => {
  const o = { worker: true, whisperBinary: false };
  assert.deepEqual(effective('build', GPU, o).pkgs, [
    'cmake',
    'make',
    'gcc-c++',
    'glslc',
    'vulkan-loader-devel',
    'vulkan-tools',
  ]);
  assert.deepEqual(effective('build', NONE, o).pkgs, ['cmake', 'make', 'gcc-c++']);
  assert.equal(effective('wmodel', NONE, o).mono, 'ggml-small-q5_1');
  assert.match(effective('whisper', NONE, o).use, /about 2 s a sentence/);
  assert.equal(effective('expressive', GPU, o).na, '');
  // the expressive voice wherever PyTorch runs: NVIDIA, Intel, an AMD card; not an AMD APU
  assert.match(effective('expressive', GPU, o).use, /NVIDIA card \(CUDA\)/);
  assert.equal(effective('expressive', INTEL, o).na, '');
  assert.match(effective('expressive', INTEL, o).use, /Intel graphics \(XPU\)/);
  assert.match(effective('expressive', AMD, o).na, /not an AMD integrated GPU/);
  assert.deepEqual(
    [GPU, INTEL, AMD, NONE].map((hw) => voiceDevice(hw)),
    ['cuda', 'xpu', '', ''],
  );
  assert.equal(voiceDevice({ ...AMD, gpus: [{ ...AMD.gpus[0], shared: false }] }), 'rocm');
  assert.match(effective('expressive', GPU, { ...o, worker: false }).na, /update/);
  assert.deepEqual(
    [effective('engine', GPU, o).dl, effective('engine', AMD, o).dl, effective('engine', NONE, o).dl],
    [678, 96, 38],
  );
  // an official whisper.cpp build for this PC: no build tools needed
  assert.deepEqual(effective('whisper', GPU, { ...o, whisperBinary: true }).needs, []);
  assert.deepEqual(effective('whisper', GPU, o).needs, ['build', 'git']);
});

// ── Detection ──

test('the probe finds commands and files, with sbin, and nothing else', async () => {
  const f = await found(['sh', 'surely-not-a-bmo-command', '/etc/hostname', '/surely/not/here']);
  assert.ok(f.has('sh'));
  assert.ok(!f.has('surely-not-a-bmo-command'));
  assert.ok(!f.has('/surely/not/here'));
  // a library kept in another folder by each distribution: there when one of them is
  const lib = await found(['/surely/not/here|/etc/passwd', '/surely/not/here|/nor/here']);
  assert.ok(lib.has('/surely/not/here|/etc/passwd'));
  assert.ok(!lib.has('/surely/not/here|/nor/here'));
  assert.equal(osName('NAME="Fedora Linux"\nVERSION_ID=45\nID=fedora\n'), 'Fedora Linux 45');
  assert.equal(osName(''), 'Linux');
  assert.deepEqual(net('full\n', 'no\nno\n'), { online: true, metered: false });
  assert.deepEqual(net('none\n', ''), { online: false, metered: false });
  assert.deepEqual(net('full', 'yes (guessed)\n'), { online: true, metered: true });
});

test('the battery: its level, on battery when it discharges, none on a desktop', async () => {
  const sys = await tmp();
  const put = async (d: string, kv: Record<string, string>) => {
    await mkdir(join(sys, d), { recursive: true });
    for (const [k, v] of Object.entries(kv)) await writeFile(join(sys, d, k), `${v}\n`);
  };
  assert.deepEqual(await power(sys), { battery: null, onBattery: false });
  await put('AC', { type: 'Mains', online: '0' });
  await put('BAT1', { type: 'Battery', capacity: '17', status: 'Discharging' });
  // a mouse's battery does not count
  await put('hidpp_battery_0', { type: 'Battery', capacity: '90', scope: 'Device', status: 'Discharging' });
  assert.deepEqual(await power(sys), { battery: 17, onBattery: true });
  await put('AC', { type: 'Mains', online: '1' });
  await put('BAT1', { type: 'Battery', capacity: '17', status: 'Charging' });
  assert.deepEqual(await power(sys), { battery: 17, onBattery: false });
});

test('the package manager is the first found; an atomic system runs none', async () => {
  const etc = await tmp();
  await writeFile(join(etc, 'os-release'), 'NAME="Bazzite"\nVERSION_ID=43\n');
  const run = (have: string[]) => async (cmd: string, args: string[]) =>
    cmd === 'sh'
      ? args
          .slice(3)
          .filter((a) => have.includes(a))
          .join('\n')
      : cmd === 'nmcli'
        ? args.includes('general')
          ? 'full'
          : 'no'
        : '';
  const base = {
    names: ['git'],
    dataDir: etc,
    hardware: async () => GPU,
    sys: join(etc, 'none'),
    osRelease: join(etc, 'os-release'),
  };
  const a = await probe({ ...base, run: run(['apt-get', 'zypper', 'git', 'nmcli']), ostree: join(etc, 'no') });
  assert.equal(a.manager, 'zypper');
  assert.equal(a.atomic, false);
  assert.equal(a.os, 'Bazzite 43');
  assert.ok(a.found.has('git'));
  assert.ok(a.freeMB > 0);
  await writeFile(join(etc, 'ostree-booted'), '');
  const b = await probe({ ...base, run: run(['dnf', 'rpm-ostree', 'nmcli']), ostree: join(etc, 'ostree-booted') });
  assert.equal(b.manager, '');
  assert.equal(b.atomic, true);
  const c = await probe({ ...base, run: run([]), ostree: join(etc, 'no') });
  assert.equal(c.manager, '');
  // no NetworkManager: taken as online
  assert.equal(c.net.online, true);
});

// ── Plans ──

const view = (o: Partial<View> & { ok?: string[]; hw?: Hardware } = {}): View => ({
  item: (id) => effective(id, o.hw ?? GPU, { worker: true, whisperBinary: false }),
  status: (id) => ((o.ok ?? ['git', 'node', 'pw', 'secret', 'uv', 'claude']).includes(id) ? 'ok' : 'missing'),
  manager: 'dnf',
  atomic: false,
  power: { battery: null, onBattery: false },
  online: true,
  metered: false,
  freeMB: 500000,
  ...o,
});

test('a plan: what each item needs first, the system packages in one command, the totals', () => {
  const v = view();
  assert.deepEqual(closure(['whisper'], v), ['build', 'whisper']);
  const p = plan(['whisper', 'wmodel', 'playerctl'], v);
  assert.deepEqual(p.sys, ['build', 'playerctl']);
  assert.deepEqual(p.user, ['whisper', 'wmodel']);
  assert.equal(p.cmd, 'pkexec dnf install -y cmake make gcc-c++ glslc vulkan-loader-devel vulkan-tools playerctl');
  assert.equal(p.dl, 96 + 12 + 549 + 2);
  assert.equal(p.ask, true);
  // no root, small: it starts at once
  const q = plan(['piper'], v);
  assert.deepEqual([q.ids, q.cmd, q.ask], [['piper'], '', false]);
  // what is there is not asked for again; git missing comes with the build
  assert.deepEqual(closure(['whisper'], view({ ok: ['uv'] })), ['build', 'git', 'whisper']);
});

test('thresholds: above 2 GB a plan, on battery a warning from 500 MB or a build, nothing under 20 %', () => {
  assert.equal(plan(['expressive'], view()).ask, true);
  assert.equal(plan(['wmodel'], view()).ask, false);
  const bat = (battery: number) => view({ power: { battery, onBattery: true } });
  assert.equal(plan(['wmodel'], bat(60)).battery, 'warn');
  assert.equal(plan(['wmodel'], bat(60)).ask, true);
  assert.equal(plan(['piper'], bat(60)).battery, 'ok');
  assert.equal(
    plan(['whisper'], view({ ok: ['git', 'build'], power: { battery: 60, onBattery: true } })).battery,
    'warn',
  );
  assert.equal(plan(['piper'], bat(19)).battery, 'low');
  assert.equal(plan(['piper'], view({ power: { battery: 19, onBattery: false } })).battery, 'ok');
  assert.equal(plan(['wmodel'], view({ metered: true })).battery, 'warn');
  // the room: what it takes on the disk and 2 GB to spare
  assert.equal(plan(['wmodel'], view({ freeMB: 2500 })).tight, true);
  assert.equal(plan(['wmodel'], view({ freeMB: 3000 })).tight, false);
});

test('an atomic system or an unknown manager: the line to copy, nothing run as root', () => {
  const a = plan(['playerctl', 'piper'], view({ manager: '', atomic: true }));
  assert.deepEqual(a.argv, []);
  assert.equal(a.copy, 'rpm-ostree install --idempotent playerctl');
  assert.deepEqual(a.user, ['piper']);
  assert.equal(plan(['playerctl'], view({ manager: '' })).copy, 'playerctl');
  // pacman's names in its command
  assert.match(plan(['cups'], view({ manager: 'pacman' })).cmd, /pacman -S --needed --noconfirm cups$/);
});

test("the plan's lines are what the user knows: Light voice, Dictation, PC tools; the expressive voice its own", () => {
  const v = view();
  const t = things(['piper', 'whisper', 'wmodel', 'playerctl', 'cups', 'expressive'], v);
  assert.deepEqual(
    t.map((x) => x.id),
    ['piper', 'dictation', 'tools', 'expressive'],
  );
  assert.equal(t[1].parts, 'Build tools + whisper.cpp + Hearing model');
  assert.equal(t[2].parts, 'playerctl, cups-client');
  assert.equal(t[3].big, true);
});

const row = (s: InstallState, id: string) => s.rows.find((r) => r.id === id) ?? assert.fail(id);
const roots = (f: Fake) => f.ran.filter((a) => a[0] === 'pkexec').map((a) => a.join(' '));

test('web search: podman from the package manager, then the SearXNG image pulled by its digest; removed with podman rmi', async () => {
  const f = await fake();
  const s0 = await f.inst.state();
  assert.equal(row(s0, 'searxng').status, 'missing');
  assert.equal(row(s0, 'searxng').cap, 'web');
  await f.inst.start(['searxng']);
  const s = await settle(f);
  // podman first, as root through the package manager, then the image as the user
  assert.deepEqual(roots(f), ['pkexec dnf install -y podman']);
  assert.deepEqual(f.ran.at(-1), ['podman', 'pull', IMAGE]);
  assert.match(IMAGE, /@sha256:[0-9a-f]{64}$/);
  assert.equal(row(s, 'podman').status, 'ok');
  assert.equal(row(s, 'searxng').status, 'ok');
  assert.equal(row(s, 'searxng').err, null);
  await f.inst.remove(['searxng']);
  assert.deepEqual(f.ran.at(-1), ['podman', 'rmi', '--force', IMAGE]);
  assert.equal(row(await settle(f), 'searxng').status, 'missing');
});

test('dictation: the build tools as root first, then whisper.cpp built for the GPU, then its model', async () => {
  const f = await fake();
  await f.inst.start(['whisper', 'wmodel']);
  const s = await settle(f);
  assert.deepEqual(roots(f), ['pkexec dnf install -y cmake make gcc-c++ glslc vulkan-loader-devel vulkan-tools']);
  assert.equal(row(s, 'build').status, 'ok');
  assert.equal(row(s, 'whisper').status, 'ok');
  assert.equal(row(s, 'wmodel').status, 'ok');
  const cmake = f.ran.find((a) => a[0] === 'cmake' && a[1] === '-S');
  assert.ok(cmake?.includes('-DGGML_VULKAN=ON'));
  assert.ok(
    f.ran.some((a) =>
      a.join(' ').startsWith('git clone --depth 1 --branch v1.8.3 https://github.com/ggml-org/whisper.cpp'),
    ),
  );
  // the system packages BMO installed are his to remove, with the exact command
  assert.equal(row(s, 'build').remove, 'sys');
  assert.equal(
    row(s, 'build').removeCmd,
    'pkexec dnf remove -y cmake make gcc-c++ glslc vulkan-loader-devel vulkan-tools',
  );
  assert.equal(row(s, 'git').remove, 'no');
  assert.ok(existsSync(join(f.data, 'models', 'ggml-large-v3-turbo-q5_0.bin')));
  assert.ok(existsSync(join(f.data, 'models', 'ggml-silero-v5.1.2.bin')));
});

test('no Vulkan: the build is for the processor, the model the small one', async () => {
  const f = await fake({ hw: NONE });
  await f.inst.start(['whisper', 'wmodel']);
  await settle(f);
  assert.deepEqual(roots(f), ['pkexec dnf install -y cmake make gcc-c++']);
  assert.ok(f.ran.find((a) => a[1] === '-S')?.includes('-DGGML_VULKAN=OFF'));
  assert.ok(existsSync(join(f.data, 'models', 'ggml-small-q5_1.bin')));
});

test('Cohere Nano: transcribe.cpp built for the processor, then its GGUF model', async () => {
  const f = await fake();
  await f.inst.start(['transcribe', 'cmodel']);
  const s = await settle(f);
  assert.equal(row(s, 'build').status, 'ok');
  assert.ok(f.ran.some((a) => a[0] === 'git' && a.includes('v0.6.0') && a.some((x) => x.includes('transcribe.cpp'))));
  const cmake = f.ran.find((a) => a[0] === 'cmake' && a[1] === '-S');
  assert.ok(cmake?.includes('-DTRANSCRIBE_VULKAN=OFF'));
  assert.ok(f.ran.some((a) => a[0] === 'cmake' && a[1] === '--build' && a.includes('transcribe-cli')));
  assert.equal(row(s, 'transcribe').status, 'ok');
  assert.equal(row(s, 'cmodel').status, 'ok');
  assert.equal(row(s, 'transcribe').cap, 'dictation');
  assert.equal(row(s, 'transcribe').big, true);
  assert.ok(existsSync(join(f.data, 'transcribe', 'build', 'bin', 'transcribe-cli')));
  assert.ok(existsSync(join(f.data, 'models', 'cohere-transcribe-2.0-nano-Q8_0.gguf')));

  // choosing Cohere without its files offers what it needs; the two items leave the default Install all
  const g = await fake();
  const offer = await g.inst.offer('cohere');
  assert.equal(offer?.type, 'offer');
  assert.deepEqual(offer?.plan.ids, ['build', 'transcribe', 'cmodel']);
  const h = await fake({
    found: ['git', 'node', 'pw-play', 'pw-record', 'secret-tool', 'claude', 'pkexec', 'nmcli', 'uv'],
  });
  // Whisper installed: Cohere stays optional in the Dependencies rows
  await h.inst.start(['whisper', 'wmodel']);
  await settle(h);
  const st = await h.inst.state();
  assert.equal(row(st, 'transcribe').status, 'missing');
  assert.equal(row(st, 'cmodel').status, 'missing');
});

test('the light voice: BMO fetches his own uv, a venv with Piper, checked by a line never played', async () => {
  const f = await fake({ found: BASE.filter((b) => b !== 'uv') });
  // uv's release as published: a folder holding uv and uvx
  const src = await tmp();
  await mkdir(join(src, 'uv-x86_64-unknown-linux-gnu'));
  for (const b of ['uv', 'uvx']) await writeFile(join(src, 'uv-x86_64-unknown-linux-gnu', b), '#!/bin/sh\n');
  execFileSync('tar', ['-czf', join(src, 'uv.tar.gz'), '-C', src, 'uv-x86_64-unknown-linux-gnu']);
  const urls: string[] = [];
  f.dl = async (url, file) => {
    urls.push(url);
    await mkdir(dirname(file), { recursive: true });
    await copyFile(join(src, 'uv.tar.gz'), file);
  };
  await f.inst.start(['piper']);
  const s = await settle(f);
  assert.deepEqual(roots(f), []);
  assert.match(
    urls[0],
    /astral-sh\/uv\/releases\/download\/0\.13\.15\/uv-(x86_64|aarch64)-unknown-linux-gnu\.tar\.gz$/,
  );
  const uv = join(f.data, 'uv', 'uv');
  assert.ok(existsSync(uv));
  assert.equal(row(s, 'uv').status, 'ok');
  assert.equal(row(s, 'piper').status, 'ok');
  assert.deepEqual(f.ran[0], [uv, 'venv', '--python', '3.12', '--allow-existing', join(f.data, 'piper')]);
  assert.deepEqual(f.ran[1], [
    uv,
    'pip',
    'install',
    '--python',
    join(f.data, 'piper', 'bin', 'python'),
    'piper-tts[alignment]==1.9.1',
  ]);
  assert.ok(f.ran[2][1].endsWith('daemon/src/speech-worker.py'));
  // a voice check that fails is a failure, not a voice
  const g = await fake();
  (g.inst as unknown as { run: Runner }).run = async (argv) => {
    if (argv[1] === 'venv') {
      await mkdir(join(argv[5], 'bin'), { recursive: true });
      await writeFile(join(argv[5], 'bin', 'python'), '');
    }
    return { code: 0, out: '' };
  };
  await g.inst.start(['piper']);
  assert.match(row(await settle(g), 'piper').err?.detail ?? '', /voice check failed/);
});

test('wrong password: nothing changed, the root step can be tried again', async () => {
  const f = await fake();
  f.sys.push({ code: 126, out: 'Error executing command as another user: Request dismissed' });
  await f.inst.start(['playerctl', 'cups']);
  let s = await settle(f);
  assert.equal(s.sysErr?.kind, 'auth');
  assert.equal(row(s, 'playerctl').status, 'failed');
  assert.equal(row(s, 'playerctl').err?.kind, 'auth');
  await f.inst.retry({});
  s = await settle(f);
  assert.equal(s.sysErr, null);
  assert.equal(row(s, 'playerctl').status, 'ok');
  assert.equal(roots(f).length, 2);
});

test('no password dialog: the command to run with sudo', async () => {
  const f = await fake();
  f.sys.push({ code: 127, out: 'Error executing command as another user: No authentication agent found.' });
  await f.inst.start(['playerctl']);
  const s = await settle(f);
  assert.equal(s.sysErr?.kind, 'noagent');
  assert.equal(s.sysErr?.cmd, 'sudo dnf install -y playerctl');
});

test('a package the manager does not know: all or nothing, then the others alone', async () => {
  const f = await fake();
  f.sys.push({ code: 1, out: 'Failed to resolve the transaction:\nNo match for argument: cups-client\n' });
  await f.inst.start(['playerctl', 'cups', 'rsync']);
  let s = await settle(f);
  assert.equal(s.sysErr?.kind, 'pkg');
  assert.equal(s.sysErr?.pkg, 'cups-client');
  assert.deepEqual(s.sysErr?.others, ['playerctl', 'rsync']);
  await f.inst.retry({ others: true });
  s = await settle(f);
  assert.equal(roots(f)[1], 'pkexec dnf install -y playerctl rsync');
  assert.equal(row(s, 'playerctl').status, 'ok');
  assert.equal(row(s, 'cups').status, 'missing');
});

test('the package manager is busy: BMO tries again by himself, once', async () => {
  const f = await fake();
  f.sys.push({ code: 1, out: 'Waiting for process with pid 4242 to finish.\nFailed to obtain the transaction lock' });
  await f.inst.start(['playerctl']);
  let s = await settle(f);
  assert.equal(s.sysErr?.kind, 'lock');
  assert.equal(s.sysErr?.bin, 'dnf');
  await new Promise((r) => setTimeout(r, 60));
  s = await settle(f);
  assert.equal(roots(f).length, 2);
  assert.equal(row(s, 'playerctl').status, 'ok');
});

test('the classifier knows every manager', () => {
  assert.equal(sysError(100, 'E: Unable to locate package lm-sensors', 'apt-get').pkg, 'lm-sensors');
  assert.equal(sysError(1, 'error: target not found: shaderc', 'pacman').pkg, 'shaderc');
  assert.equal(sysError(104, "No provider of 'sensors' found.", 'zypper').pkg, 'sensors');
  assert.equal(sysError(100, 'E: Could not get lock /var/lib/dpkg/lock-frontend', 'apt-get').kind, 'lock');
  assert.equal(sysError(1, 'error: failed to init transaction (unable to lock database)', 'pacman').kind, 'lock');
  assert.equal(
    sysError(7, 'System management is locked by the application with pid 1 (zypper).', 'zypper').kind,
    'lock',
  );
  assert.equal(sysError(1, 'Curl error (6): Could not resolve host', 'dnf').kind, 'net');
  assert.equal(sysError(1, 'Error: No space left on device', 'dnf').kind, 'disk');
  assert.equal(sysError(1, 'something else', 'dnf').kind, 'other');
  const signal = new AbortController().signal;
  assert.equal(stepError(new Error('x.bin does not match its published checksum'), signal)?.kind, 'sum');
  assert.equal(stepError(new TypeError('fetch failed'), signal)?.kind, 'net');
  assert.equal(stepError(Object.assign(new Error('write'), { code: 'ENOSPC' }), signal)?.kind, 'disk');
  const stopped = new AbortController();
  stopped.abort();
  assert.equal(stepError(new Error('anything'), stopped.signal), null);
});

test('the network cuts: paused with what arrived, resumed from there', async () => {
  const f = await fake();
  let calls = 0;
  f.dl = async (_url, file, o) => {
    calls++;
    await mkdir(dirname(file), { recursive: true });
    if (calls === 1) {
      o.progress?.(40, 100);
      await writeFile(`${file}.part`, 'half');
      throw new TypeError('fetch failed');
    }
    await writeFile(file, 'x');
  };
  await f.inst.start(['wmodel']);
  let s = await settle(f);
  const r = row(s, 'wmodel');
  assert.equal(r.status, 'paused');
  assert.equal(r.err?.kind, 'net');
  assert.ok(r.pct > 0);
  assert.ok(existsSync(join(f.data, 'models', 'ggml-large-v3-turbo-q5_0.bin.part')));
  assert.ok(s.disk.partial >= 0);
  await f.inst.start(['wmodel']);
  s = await settle(f);
  assert.equal(row(s, 'wmodel').status, 'ok');
});

test('a bad checksum: deleted and offered again; twice: BMO stops', async () => {
  const f = await fake();
  f.dl = async () => {
    throw new Error('ggml-silero-v5.1.2.bin does not match its published checksum');
  };
  await f.inst.start(['wmodel']);
  let s = await settle(f);
  assert.equal(row(s, 'wmodel').err?.kind, 'sum');
  await f.inst.start(['wmodel']);
  s = await settle(f);
  assert.equal(row(s, 'wmodel').err?.kind, 'sum2');
});

test('stop: the download is kept and Resume goes on; the root step cannot be stopped', async () => {
  const f = await fake();
  let release = () => {};
  f.dl = (_url, file, o) =>
    new Promise((ok, fail) => {
      o.progress?.(30, 100);
      o.signal?.addEventListener('abort', () => fail(new Error('This operation was aborted')));
      release = () => writeFile(file, 'x').then(() => ok());
    });
  await f.inst.start(['wmodel', 'engine']);
  await new Promise((r) => setTimeout(r, 20));
  f.inst.cancel(true);
  let s = await settle(f);
  assert.equal(row(s, 'wmodel').status, 'paused');
  assert.equal(row(s, 'wmodel').err, null);
  assert.equal(row(s, 'engine').status, 'missing', 'what waited is dropped');
  f.dl = async (_u, file) => {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, 'x');
  };
  await f.inst.start(['wmodel']);
  s = await settle(f);
  assert.equal(row(s, 'wmodel').status, 'ok');
  release();
  // a root step: cancel leaves it, drops what waits after it
  const g = await fake();
  let done = () => {};
  const slow: Runner = () => new Promise((ok) => (done = () => ok({ code: 0, out: '' })));
  (g.inst as unknown as { run: Runner }).run = slow;
  await g.inst.start(['playerctl', 'piper']);
  await new Promise((r) => setTimeout(r, 10));
  g.inst.cancel(true);
  const mid = await g.inst.state();
  assert.equal(mid.run?.sys, true);
  done();
  await settle(g);
});

test('offline, the battery under 20 % and a full disk: nothing starts, each says why', async () => {
  const f = await fake();
  f.pc.online = false;
  await f.inst.start(['wmodel']);
  let s = await f.inst.state();
  assert.equal(row(s, 'wmodel').err?.kind, 'offline');
  f.pc.online = true;
  f.pc.power = { battery: 12, onBattery: true };
  await f.inst.start(['wmodel']);
  s = await f.inst.state();
  assert.equal(row(s, 'wmodel').err?.kind, 'battery');
  f.pc.power = { battery: 80, onBattery: false };
  f.pc.freeMB = 1000;
  await f.inst.start(['wmodel']);
  s = await f.inst.state();
  assert.equal(row(s, 'wmodel').err?.kind, 'disk');
  assert.equal(f.ran.length, 0);
  // a disk that fills during the download
  f.pc.freeMB = 500000;
  f.dl = async () => {
    throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
  };
  await f.inst.start(['wmodel']);
  s = await settle(f);
  assert.equal(row(s, 'wmodel').err?.kind, 'disk');
});

test('When I plug in: kept for the charger, started when it is in', async () => {
  const f = await fake();
  f.pc.power = { battery: 15, onBattery: true };
  await f.inst.schedule(['wmodel']);
  let s = await f.inst.state();
  assert.deepEqual(s.sched, ['wmodel']);
  assert.equal(row(s, 'wmodel').status, 'sched');
  assert.ok(f.inst.awake());
  await f.inst.plugged();
  assert.deepEqual((await f.inst.state()).sched, ['wmodel']);
  f.pc.power = { battery: 15, onBattery: false };
  await f.inst.plugged();
  s = await settle(f);
  assert.deepEqual(s.sched, []);
  assert.equal(row(s, 'wmodel').status, 'ok');
  // kept across a restart
  const saved = JSON.parse(await readFile(join(f.data, 'install.json'), 'utf8'));
  assert.deepEqual(saved.sched, []);
  f.inst.close();
});

test('a failed GPU build: the processor build is offered, and works', async () => {
  const f = await fake({ found: [...BASE, 'cmake', 'make', 'g++', 'glslc', '/usr/include/vulkan/vulkan.h'] });
  f.build.code = 2;
  await f.inst.start(['whisper']);
  let s = await settle(f);
  assert.equal(row(s, 'whisper').err?.kind, 'build');
  f.build.code = 0;
  await f.inst.retry({ cpu: true });
  s = await settle(f);
  assert.equal(row(s, 'whisper').status, 'ok');
  assert.ok(
    f.ran
      .filter((a) => a[1] === '-S')
      .at(-1)
      ?.includes('-DGGML_VULKAN=OFF'),
  );
});

test('item dependencies: whisper waits for the build tools, and says so when they do not come', async () => {
  const f = await fake();
  let open = () => {};
  const gate = new Promise<void>((r) => (open = r));
  const run = (f.inst as unknown as { run: Runner }).run;
  (f.inst as unknown as { run: Runner }).run = async (argv, o) => {
    if (argv[0] === 'pkexec') await gate;
    return run(argv, o);
  };
  f.sys.push({ code: 126, out: '' });
  await f.inst.start(['whisper']);
  await new Promise((r) => setTimeout(r, 10));
  const mid = await f.inst.state();
  assert.equal(row(mid, 'whisper').status, 'wait');
  open();
  const s = await settle(f);
  assert.equal(row(s, 'whisper').err?.kind, 'needs');
  assert.equal(row(s, 'whisper').err?.need, 'build');
  // trying the root step again takes whisper with it
  await f.inst.retry({});
  const t = await settle(f);
  assert.equal(row(t, 'whisper').status, 'ok');
});

test('an atomic system: BMO runs nothing as root and gives the line to copy', async () => {
  const f = await fake();
  f.pc.manager = '';
  f.pc.atomic = true;
  await f.inst.start(['playerctl']);
  const s = await settle(f);
  assert.deepEqual(roots(f), []);
  assert.match(s.copy, /^rpm-ostree install --idempotent .*playerctl/);
  assert.equal(s.env.manager, 'rpm-ostree');
});

test('no automatic updates: reading the state never starts anything', async () => {
  const f = await fake();
  for (let i = 0; i < 3; i++) await f.inst.state();
  await f.inst.handle({ action: 'check' });
  assert.deepEqual(f.ran, []);
  assert.equal(f.inst.awake(), false);
});

test('removing: the light voice takes the expressive one; packages only when BMO installed them; everything', async () => {
  const f = await fake();
  await f.inst.start(['piper', 'playerctl', 'wmodel', 'engine']);
  await settle(f);
  await mkdir(join(f.data, 'expressive', 'venv'), { recursive: true });
  await mkdir(join(f.data, 'cache', 'cuda'), { recursive: true });
  await writeFile(join(f.data, 'history.json'), '[]');
  let s = await f.inst.state();
  assert.equal(row(s, 'piper').remove, 'user');
  assert.equal(row(s, 'playerctl').removeCmd, 'pkexec dnf remove -y playerctl');
  assert.equal(row(s, 'node').remove, 'no', 'the basics are never removed');
  await f.inst.remove(['piper', 'playerctl']);
  s = await f.inst.state();
  assert.equal(row(s, 'piper').status, 'missing');
  assert.ok(!existsSync(join(f.data, 'expressive')));
  assert.ok(!existsSync(join(f.data, 'cache', 'cuda')), "and the GPU code it kept, in BMO's cache");
  assert.equal(roots(f).at(-1), 'pkexec dnf remove -y playerctl');
  assert.equal(row(s, 'playerctl').status, 'missing');
  await f.inst.removeAll();
  s = await f.inst.state();
  assert.equal(row(s, 'wmodel').status, 'missing');
  assert.equal(row(s, 'engine').status, 'missing');
  assert.ok(existsSync(join(f.data, 'history.json')), 'his conversations stay');
  assert.ok(existsSync(join(f.data, 'install.json')), 'and his settings');
});

test("removing the expressive voice keeps VoxCPM2's folder: the user's own clips", async () => {
  const f = await fake();
  const voice = join(f.data, 'expressive', 'voxcpm2', 'voice');
  await mkdir(join(f.data, 'expressive', 'venv'), { recursive: true });
  await mkdir(voice, { recursive: true });
  await writeFile(join(voice, 'voice.json'), '{}');
  await f.inst.removeAll();
  assert.ok(!existsSync(join(f.data, 'expressive', 'venv')));
  assert.ok(existsSync(join(voice, 'voice.json')));
});

test('removing: packages that need the ones BMO installed keep him from removing anything', async () => {
  const f = await fake();
  await f.inst.start(['build']);
  await settle(f);
  f.dry = [
    'Package   Arch   Version   Repository   Size',
    'Removing:',
    ' make     x86_64 1:4.4.1   fedora       1.8 MiB',
    'Removing dependent packages:',
    ' akmod-nvidia x86_64 3:620 <unknown> 100 KiB',
    ' kernel-devel x86_64 0:7.3 updates   250 MiB',
    ' kernel-devel x86_64 0:7.4 updates   250 MiB',
    'Removing unused dependencies:',
    ' akmods   noarch 0:0.6.2   fedora      65 KiB',
    '',
  ].join('\n');
  await f.inst.remove(['build']);
  const s = await f.inst.state();
  assert.ok(
    f.ran.some(
      (a) => a.join(' ') === 'dnf remove --assumeno cmake make gcc-c++ glslc vulkan-loader-devel vulkan-tools',
    ),
  );
  assert.ok(!roots(f).some((l) => l.includes('remove')), 'no removal as root');
  assert.match(s.sysErr?.detail ?? '', /akmod-nvidia, kernel-devel,/);
  assert.doesNotMatch(s.sysErr?.detail ?? '', /akmods/);
  assert.equal(row(s, 'build').status, 'ok');
  // apt-get's simulation: every Remv line that is not a named package
  assert.deepEqual(dependents('apt-get', 'Remv make [4.3]\nRemv dkms [3.0]\nRemv nvidia-dkms:amd64 [5]\n', ['make']), [
    'dkms',
    'nvidia-dkms',
  ]);
  assert.deepEqual(dependents('dnf', 'Removing:\n playerctl x86_64 2.4\n', ['playerctl']), []);
});

test('an install asked for while a removal runs starts when it ends', async () => {
  const f = await fake();
  await f.inst.start(['playerctl']);
  await settle(f);
  f.slow = 200;
  const removing = f.inst.handle({ action: 'remove', ids: ['playerctl'] });
  await new Promise((done) => setTimeout(done, 50));
  await f.inst.handle({ action: 'start', ids: ['bluetoothctl'] });
  await removing;
  await settle(f);
  assert.equal(roots(f).at(-1), 'pkexec dnf install -y bluez');
  assert.equal(f.inst.awake(), false);
});

test('the expressive voice: its venv, its weights, and the takes heyBMO ships', async () => {
  const f = await fake();
  await f.inst.start(['expressive']);
  const s = await settle(f);
  assert.equal(row(s, 'expressive').status, 'ok');
  assert.ok(!s.rows.some((r) => r.id === 'levelzero'), "Intel's GPU runtime is not listed on an NVIDIA PC");
  const pip = f.ran.find((a) => a[1] === 'pip' && a.some((x) => x.includes('chatterbox')));
  assert.ok(pip?.includes('torch==2.11.0+cu128'));
  assert.ok(pip?.includes('--override'));
  assert.ok(
    f.ran.some(
      (a) => a[0].endsWith('/hf') && a[2] === 'ResembleAI/chatterbox' && CHATTERBOX_FILES.every((x) => a.includes(x)),
    ),
  );
  assert.ok(f.ran.some((a) => a[2] === 'ResembleAI/chatterbox-nano' && NANO_FILES.every((x) => a.includes(x))));
  const takes = await readdir(join(f.data, 'expressive', 'cache', 'hybrid-fish'));
  assert.equal(takes.filter((t) => t.endsWith('.wav')).length, 82);
  assert.ok(takes.includes('done'));
  assert.ok(existsSync(join(f.data, 'expressive', 'fish', 'fish.wav')));
  // the voice's CUDA cache filled at the end: the worker loads alone (here the cache does not grow: one load)
  assert.ok(f.ran.some((a) => a.at(-2)?.endsWith('speech-expressive.py') && a.at(-1) === '--load'));
  assert.ok(existsSync(join(f.data, 'cache', 'cuda', 'heybmo-prefilled')));
  assert.equal(await readFile(join(f.data, 'expressive', 'device'), 'utf8'), 'cuda');
});

test("the expressive voice on Intel graphics: torch's XPU build, and no CUDA cache to fill", async () => {
  const f = await fake({ hw: INTEL });
  await f.inst.start(['expressive']);
  assert.equal(row(await settle(f), 'expressive').status, 'ok');
  const pip = f.ran.find((a) => a[1] === 'pip' && a.some((x) => x.includes('chatterbox')));
  assert.ok(pip?.includes('torch==2.11.0+xpu'));
  assert.ok(pip?.includes('https://download.pytorch.org/whl/xpu'));
  assert.equal(row(await settle(f), 'levelzero').status, 'ok');
  // Level Zero first, as root: PyTorch's XPU build sees no GPU without it
  assert.ok(roots(f).some((r) => r.includes('oneapi-level-zero intel-level-zero')));
  assert.equal(
    effective('levelzero', GPU, { worker: true, whisperBinary: false }).na,
    'Only for an Intel graphics card.',
  );
  assert.equal(await readFile(join(f.data, 'expressive', 'device'), 'utf8'), 'xpu');
  // one load compiles Intel's GPU code into the voice's own cache
  assert.equal(f.ran.filter((a) => a.at(-1) === '--load').length, 1);
  assert.ok(!existsSync(join(f.data, 'cache', 'cuda')));
});

// ── The voice chosen, brought by itself ──

const FR: VoiceChoice = {
  voice: 'always',
  voiceEngine: 'auto',
  expressiveVoice: 'hybrid-fish',
  speakLang: 'fr',
  chatLang: 'fr',
};

test('what a chosen voice needs: French by the GPU, an expressive one when asked, nothing by default', () => {
  assert.deepEqual(voiceNeeds(FR, 'cuda'), ['piper', 'piperfr', 'voxcpm2']);
  assert.deepEqual(voiceNeeds(FR, 'xpu'), ['piper', 'piperfr'], 'Auto is light there');
  assert.deepEqual(voiceNeeds({ ...FR, voiceEngine: 'expressive' }, 'xpu'), ['piper', 'piperfr', 'voxcpm2']);
  assert.deepEqual(voiceNeeds({ ...FR, voiceEngine: 'light' }, 'cuda'), ['piper', 'piperfr']);
  // Auto: the language of his replies
  assert.deepEqual(voiceNeeds({ ...FR, speakLang: 'auto' }, 'cuda'), ['piper', 'piperfr', 'voxcpm2']);
  assert.deepEqual(voiceNeeds({ ...FR, speakLang: 'auto' }, 'xpu'), ['piper', 'piperfr']);
  assert.deepEqual(voiceNeeds({ ...FR, speakLang: 'auto', chatLang: 'en' }, 'cuda'), []);
  const en: VoiceChoice = { ...FR, speakLang: 'en' };
  assert.deepEqual(voiceNeeds(en, 'cuda'), []);
  assert.deepEqual(voiceNeeds({ ...en, voiceEngine: 'expressive' }, 'cuda'), ['piper', 'expressive']);
  assert.deepEqual(voiceNeeds({ ...FR, voice: 'off' }, 'cuda'), []);
});

const chosen = async (o: Parameters<typeof fake>[0] = {}) => {
  const f = await fake(o);
  await f.inst.handle({ action: 'setup', setup: { state: 'done' } });
  return f;
};

test('French chosen: its voices install without a click, once, and one removed stays out', async () => {
  const f = await fake();
  await f.inst.auto(FR);
  assert.equal(f.ran.length, 0, 'the first run asks first');
  await f.inst.handle({ action: 'setup', setup: { state: 'done' } });
  await f.inst.auto(FR);
  let s = await settle(f);
  for (const id of ['piper', 'piperfr', 'voxcpm2']) assert.equal(row(s, id).status, 'ok', id);
  assert.equal(row(s, 'expressive').status, 'missing');
  const pip = f.ran.find((a) => a.includes('voxcpm==2.0.3'));
  assert.ok(pip?.includes('torch==2.11.0+cu128'));
  assert.ok(existsSync(join(f.data, 'expressive', 'voxcpm2', 'hf')), 'the weights take their name once whole');
  assert.ok(!existsSync(join(f.data, 'expressive', 'voxcpm2', 'hf.part')));
  await f.inst.remove(['voxcpm2']);
  const g = await fake({ data: f.data });
  await g.inst.auto(FR);
  s = await settle(g);
  assert.equal(row(s, 'voxcpm2').status, 'missing');
  assert.equal(g.ran.length, 0);
  // asked for again, it is his again
  await g.inst.start(['voxcpm2']);
  assert.equal(row(await settle(g), 'voxcpm2').status, 'ok');
});

test('on Intel, VoxCPM2 brings the GPU runtime and its headers, in one root command', async () => {
  const f = await chosen({ hw: INTEL });
  await f.inst.auto({ ...FR, voiceEngine: 'expressive' });
  assert.equal(row(await settle(f), 'voxcpm2').status, 'ok');
  assert.deepEqual(roots(f), [
    'pkexec dnf install -y oneapi-level-zero intel-level-zero oneapi-level-zero-devel gcc-c++',
  ]);
  assert.equal(await readFile(join(f.data, 'expressive', 'voxcpm2', 'device'), 'utf8'), 'xpu');
});

test('a chosen voice waits for the charger on a low battery, and for the network', async () => {
  const f = await chosen();
  f.pc.power = { battery: 12, onBattery: true };
  await f.inst.auto(FR);
  assert.deepEqual((await f.inst.state()).sched, ['piper', 'piperfr', 'voxcpm2']);
  assert.equal(f.ran.length, 0);
  f.inst.close();
  const g = await chosen();
  g.pc.online = false;
  await g.inst.auto(FR);
  assert.equal(g.ran.length, 0);
  g.pc.online = true;
  await g.inst.handle({ action: 'check' });
  await g.inst.auto(FR);
  assert.equal(row(await settle(g), 'voxcpm2').status, 'ok');
});

test('an update that wants another version of the voice installs it again', async () => {
  const f = await chosen();
  await f.inst.auto(FR);
  await settle(f);
  const file = join(f.data, 'install.json');
  const saved = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(saved.versions.voxcpm2, '2.0.3');
  await writeFile(file, JSON.stringify({ ...saved, versions: { ...saved.versions, voxcpm2: '1.0' } }));
  const g = await fake({ data: f.data });
  await g.inst.auto(FR);
  assert.equal(row(await settle(g), 'voxcpm2').status, 'ok');
  assert.ok(g.ran.some((a) => a.includes('voxcpm==2.0.3')));
  assert.ok(!g.ran.some((a) => a.some((x) => x.startsWith('piper-tts'))), 'the others are left alone');
});

test('the shipped takes: six of each interjection (the openers four or more), under their own license', async () => {
  const dir = join(ROOT, 'assets', 'voice', 'expressive');
  const takes = (await readdir(join(dir, 'hybrid-fish'))).filter((t) => t.endsWith('.wav'));
  const count = (w: string) => takes.filter((t) => t.startsWith(`${w}_`)).length;
  for (const w of ['boing', 'hmm', 'oops', 'tada', 'uhoh', 'whoa', 'yay']) assert.equal(count(w), 6, w);
  // the openers: the takes whisper heard with a piece of their carrier ("Beep-boop-bent") or as a question are out
  for (const w of ['done', 'alldone', 'beepboop', 'yes', 'okay', 'goodnews', 'ooh']) assert.ok(count(w) >= 4, w);
  const license = await readFile(join(dir, 'LICENSE'), 'utf8');
  assert.match(license, /CC-BY-NC-SA-4\.0/);
  assert.match(license, /fish-speech 1\.5/);
  assert.match(license, /Attribution-NonCommercial-ShareAlike 4\.0 International/);
  const home = await tmp();
  await shipTakes(ROOT, home);
  assert.ok(existsSync(join(home, 'cache', 'hybrid-fish', 'tada_0.wav')));
});

test('offers: once per feature, never after Do not ask again', async () => {
  const f = await fake();
  const a = await f.inst.offer('dictation');
  assert.equal(a?.type, 'offer');
  if (a?.type === 'offer') assert.deepEqual(a.plan.ids, ['build', 'whisper', 'wmodel']);
  assert.equal(await f.inst.offer('dictation'), null);
  const b = await f.inst.offer('voice');
  assert.equal(b?.type, 'offer');
  await f.inst.handle({ action: 'offer', feature: 'tool:playerctl', answer: 'never' });
  assert.equal(await f.inst.offer('tool:playerctl'), null);
  assert.equal(f.inst.toolFor('wl-copy'), 'wlclip');
  assert.equal(f.inst.toolFor('ls'), '');
  // a new daemon: "Not now" is forgotten, "Do not ask again" is not
  const g = await fake({ data: f.data });
  assert.equal((await g.inst.offer('dictation'))?.type, 'offer');
  assert.equal(await g.inst.offer('tool:playerctl'), null);
});

test('the first run: shown to a PC without his voice or ears, done by itself on one that has them; it starts once', async () => {
  const f = await fake();
  let s = await f.inst.state();
  assert.equal(s.setup.state, 'new');
  await f.inst.handle({ action: 'setup', setup: { state: 'on', step: 'voice', voice: 'light' } });
  s = await f.inst.state();
  assert.deepEqual([s.setup.state, s.setup.step, s.setup.voice], ['on', 'voice', 'light']);
  await f.inst.handle({ action: 'setup', setup: { state: 'done' } });
  assert.equal(f.firstRuns, 1);
  const g = await fake();
  await mkdir(join(g.data, 'piper', 'bin'), { recursive: true });
  await writeFile(join(g.data, 'piper', 'bin', 'python'), '');
  await mkdir(join(g.data, 'whisper', 'build', 'bin'), { recursive: true });
  await writeFile(join(g.data, 'whisper', 'build', 'bin', 'whisper-cli'), '');
  await mkdir(join(g.data, 'models'), { recursive: true });
  for (const m of ['ggml-small-q5_1.bin', 'ggml-silero-v5.1.2.bin']) await writeFile(join(g.data, 'models', m), '');
  s = await g.inst.state();
  assert.equal(s.setup.state, 'done');
  await g.inst.state();
  assert.equal(g.firstRuns, 1);
});

test('in the daemon: Space without whisper.cpp offers dictation, once; a plan goes to the asker', async () => {
  const d = await startDaemon({ extra: { BMO_WHISPER: '' } });
  try {
    const c = await d.client();
    await c.next('history');
    c.send({ type: 'listen', on: true });
    const o = await c.next('offer');
    assert.equal(o.feature, 'dictation');
    assert.ok(o.plan.ids.includes('whisper') && o.plan.ids.includes('wmodel'));
    assert.ok(!c.evs.some((e) => e.type === 'listen' && e.on), 'the mic does not start');
    c.send({ type: 'listen', on: false });
    c.send({ type: 'listen', on: true });
    c.send({ type: 'install', action: 'plan', ids: ['wmodel'] });
    const p = await c.next('installPlan');
    assert.deepEqual(p.plan.ids, ['wmodel']);
    assert.equal(p.plan.cmd, '');
    c.send({ type: 'install', action: 'status' });
    const s = await c.next('install');
    // all but Intel's GPU packages, listed only on a PC with an Intel GPU
    assert.ok(s.install.rows.length >= ITEMS.length - 2);
    assert.equal(c.evs.filter((e) => e.type === 'offer').length, 1);
    c.end();
  } finally {
    await d.stop();
  }
});
