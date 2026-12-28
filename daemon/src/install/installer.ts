// Settings › System › Dependencies in the daemon: what is on this PC (detect.ts, read on demand), the plans
// (plan.ts), and the queue that installs, one job at a time: the system packages first, in one pkexec command per
// batch (the exact command shown before), then BMO's own items into his folder (steps.ts; the local AI's engine
// through LocalAI). A job can be stopped and resumed (its download is kept), except the root step. Each failure has
// its kind (auth, lock, pkg, net, sum, build, disk…) for the words and the way out the page shows. BMO updates
// nothing by himself but the voice chosen in Settings › Voice, which he also brings by himself (auto). Also the first run's answers, "When I plug in", and the chat's offers (once per feature, never
// after "Do not ask again"). What lasts goes to install.json in his folder.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { lstat, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type {
  InstallError,
  InstallErrorKind,
  InstallPlan,
  InstallRow,
  InstallSetup,
  InstallState,
  InstallStatus,
  ServerEvent,
} from '../../../shared/protocol.ts';
import { download as fetchFile } from '../local/download.ts';
import { voiceDevice } from '../local/hardware.ts';
import { IMAGE } from '../searxng.ts';
import {
  CLAUDE_SETUP,
  dependents,
  type Effective,
  effective,
  FILES,
  ITEM,
  ITEMS,
  type Manager,
  nameFor,
  removeArgv,
  removeCheckArgv,
  sudoLine,
} from './catalog.ts';
import type { Power, Probe } from './detect.ts';
import { BATTERY_MB, packagesOf, plan, things, type View, type VoiceChoice, voiceNeeds, wants } from './plan.ts';
import { du } from './prefill.ts';
import { bmoLink, type Ctx, paths, STEPS, StepError } from './steps.ts';

// Runs a command, its stdout and stderr together, line by line; code 127: not found
export type Runner = (
  argv: string[],
  o: { env?: Record<string, string>; cwd?: string; input?: string; signal?: AbortSignal; line?: (l: string) => void },
) => Promise<{ code: number; out: string }>;

export const spawnRunner: Runner = (argv, o) =>
  new Promise((done) => {
    // shortcut: a stop kills the command itself, not its children (cmake's compilers end with their current file)
    const p = spawn(argv[0], argv.slice(1), {
      cwd: o.cwd,
      env: { ...process.env, ...o.env },
      signal: o.signal,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '';
    let rest = '';
    const take = (b: Buffer) => {
      const lines = (rest + b.toString()).split(/\r?\n|\r/);
      rest = lines.pop() ?? '';
      for (const l of lines) {
        o.line?.(l);
        out = `${out}${l}\n`.slice(-20000);
      }
    };
    p.stdout.on('data', take);
    p.stderr.on('data', take);
    p.on('error', (e: NodeJS.ErrnoException) =>
      done({ code: e.code === 'ENOENT' ? 127 : -1, out: `${out}${e.message}` }),
    );
    p.on('close', (code) => done({ code: code ?? -1, out: out + rest }));
    p.stdin.on('error', () => {});
    p.stdin.end(o.input ?? '');
  });

// What the package manager said when it failed, as a kind the page has words for
const LOCK =
  /Waiting for process with pid|Failed to obtain the transaction lock|Could not get lock|unable to lock database|System management is locked|another instance of zypper|is locked by another process/i;
const PKG = [
  /No match for argument:\s*(\S+)/,
  /Unable to locate package\s+(\S+)/,
  /target not found:\s*(\S+)/,
  /No provider of '([^']+)' found/,
  /Package '([^']+)' not found/,
];
const NET =
  /fetch failed|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNREFUSED|socket hang up|terminated|Could not resolve|Temporary failure resolving|Failed to download|Cannot download|Curl error|failed retrieving file|error sending request|Failed to fetch|the server answered 5\d\d/i;
const DISK = /ENOSPC|No space left|not enough free space|Disk Requirements|Insufficient space/i;

// the end of a failure's output: as much as the page shows
const last12 = (s: string) => s.trim().split('\n').slice(-12).join('\n');

export function sysError(code: number, out: string, mgr: string): InstallError {
  const tail = last12(out);
  if (/No authentication agent|spawn pkexec ENOENT/i.test(out)) return { kind: 'noagent', detail: tail };
  if (code === 126 || (code === 127 && /Not authorized|dismissed|Error executing command as another user/i.test(out)))
    return { kind: 'auth' };
  if (LOCK.test(out)) return { kind: 'lock', bin: mgr };
  for (const re of PKG) {
    const m = re.exec(out);
    if (m) return { kind: 'pkg', pkg: m[1].replace(/[.,;:]+$/, ''), bin: mgr };
  }
  if (DISK.test(out)) return { kind: 'disk', detail: tail };
  if (NET.test(out)) return { kind: 'net', detail: tail };
  return { kind: 'other', detail: tail || `${mgr} stopped (${code})` };
}

// A step's failure; null: it was stopped
export function stepError(e: unknown, signal: AbortSignal): InstallError | null {
  if (signal.aborted) return null;
  const message = (e as Error)?.message ?? String(e);
  const detail = last12(message);
  if (e instanceof StepError) return { kind: e.kind, detail };
  if (/does not match its published checksum/.test(message)) return { kind: 'sum', detail };
  if (DISK.test(message) || (e as NodeJS.ErrnoException)?.code === 'ENOSPC') return { kind: 'disk', detail };
  if (NET.test(message)) return { kind: 'net', detail };
  return { kind: 'other', detail };
}

export type EngineHooks = {
  installed: () => boolean;
  install: (signal: AbortSignal, progress: (done: number, total: number) => void) => Promise<void>;
  remove: () => Promise<void>;
  // the engine, its models and its downloads
  removeAll: () => Promise<void>;
  bytes: () => Promise<{ engine: number; models: number }>;
};

type Saved = {
  mine: string[];
  sched: string[];
  never: string[];
  cpu: boolean;
  setup: InstallSetup;
  // the voices the user removed: never brought back by themselves
  removed: string[];
  // each voice's version as installed: an update of heyBMO that wants another one brings it
  versions: Record<string, string>;
};
const VOICES = ['piper', 'piperfr', 'expressive', 'voxcpm2'];
const SETUP: InstallSetup = {
  state: 'new',
  step: 'hello',
  voice: '',
  dictation: '',
  brain: '',
  local: '',
  tools: true,
  hidden: false,
};
type Job = { id: string; ids: string[]; argv?: string[] };
// What a feature the chat asks for needs, and its name in the offer
const FEATURES: Record<string, { name: string; ids: string[] }> = {
  dictation: { name: 'Dictation', ids: ['whisper', 'wmodel'] },
  cohere: { name: 'Cohere Nano', ids: ['transcribe', 'cmodel'] },
  voice: { name: 'His voice', ids: ['piper'] },
  web: { name: 'Web search', ids: ['podman', 'searxng'] },
};
const LOCK_RETRY_MS = 30000;
const POWER_POLL_MS = 30000;

export class Installer {
  emit: (ev: ServerEvent) => void = () => {};
  private readonly data: string;
  private readonly cache: string;
  private readonly root: string;
  private readonly legacyWhisper: string;
  private readonly run: Runner;
  private readonly download: typeof fetchFile;
  private readonly probePc: () => Promise<Probe>;
  private readonly readPower: () => Promise<Power>;
  private readonly engine: EngineHooks;
  private readonly retryMs: number;
  private readonly worker: string;
  private readonly firstRun: () => Promise<unknown>;
  private pc: Probe | null = null;
  private probing: Promise<Probe> | null = null;
  private saved: Saved;
  private loaded: Promise<void>;
  private queue: Job[] = [];
  private job: (Job & { title: string; phase: string; pct: number; ctl: AbortController }) | null = null;
  private batch = 0;
  private finished = 0;
  private errs = new Map<string, InstallError>();
  private pcts = new Map<string, number>();
  private sums = new Map<string, number>();
  private sysErr: InstallState['sysErr'] = null;
  private lines: string[] = [];
  private offered = new Set<string>();
  private choice = '';
  private lockRetried = false;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private powerTimer: ReturnType<typeof setInterval> | undefined;
  private lastEmit = 0;

  constructor(o: {
    data: string;
    cache: string;
    root: string;
    probe: () => Promise<Probe>;
    power: () => Promise<Power>;
    engine: EngineHooks;
    run?: Runner;
    download?: typeof fetchFile;
    legacyWhisper?: string;
    retryMs?: number;
    // the expressive voice's worker (it comes with the expressive voice's update of heyBMO)
    worker?: string;
    // once, when the first run starts or is not needed (BMO's default shortcut, server.ts)
    firstRun?: () => Promise<unknown>;
  }) {
    this.firstRun = o.firstRun ?? (async () => {});
    this.worker = o.worker ?? join(o.root, 'daemon', 'src', 'speech-expressive.py');
    this.retryMs = o.retryMs ?? LOCK_RETRY_MS;
    this.data = o.data;
    this.cache = o.cache;
    this.root = o.root;
    this.probePc = o.probe;
    this.readPower = o.power;
    this.engine = o.engine;
    this.run = o.run ?? spawnRunner;
    this.download = o.download ?? fetchFile;
    this.legacyWhisper = o.legacyWhisper ?? join(homedir(), '.local/src/whisper.cpp/build/bin/whisper-cli');
    this.saved = { mine: [], sched: [], never: [], cpu: false, setup: { ...SETUP }, removed: [], versions: {} };
    this.loaded = readFile(this.file, 'utf8').then(
      (s) => {
        const j = JSON.parse(s) as Partial<Saved>;
        this.saved = { ...this.saved, ...j, setup: { ...SETUP, ...j.setup } };
        if (this.saved.sched.length) this.watchPower();
      },
      () => {},
    );
  }

  private get file() {
    return join(this.data, 'install.json');
  }

  // the daemon stays up while something installs or waits for the charger
  awake(): boolean {
    return !!this.job || this.queue.length > 0 || this.saved.sched.length > 0;
  }

  close(): void {
    clearTimeout(this.retryTimer);
    clearInterval(this.powerTimer);
    this.queue = [];
    this.job?.ctl.abort();
  }

  // ── What is here ──

  private probe(fresh = false): Promise<Probe> {
    if (fresh) this.probing = null;
    this.probing ??= this.probePc().then((p) => {
      this.pc = p;
      return p;
    });
    return this.probing;
  }

  item(id: string, pc: Probe): Effective {
    const vulkan = pc.hw.vulkan && pc.hw.gpus.length > 0;
    return effective(id, pc.hw, {
      worker: existsSync(this.worker),
      whisperBinary: !!FILES.whisper[vulkan && !this.saved.cpu ? 'vulkan' : 'cpu'],
    });
  }

  // a voice installed by an older heyBMO, which wants another version of it now
  private old(id: string): boolean {
    const was = this.saved.versions[id];
    return !!was && was !== ITEM[id].version;
  }

  private present(id: string, pc: Probe): boolean {
    return !this.old(id) && this.here(id, pc);
  }

  private here(id: string, pc: Probe): boolean {
    const p = paths(this.data);
    const i = this.item(id, pc);
    switch (id) {
      case 'uv':
        return existsSync(p.uv) || pc.found.has('uv');
      case 'bmo':
        return existsSync(bmoLink());
      case 'piper':
        return existsSync(p.piper);
      case 'whisper':
        return existsSync(p.whisper) || existsSync(this.legacyWhisper);
      case 'wmodel':
        return (
          [FILES.model.large.name, FILES.model.small.name].some((m) => existsSync(join(p.models, m))) &&
          existsSync(join(p.models, FILES.vad.name))
        );
      case 'transcribe':
        return (
          existsSync(p.transcribe) || existsSync(join(homedir(), '.local/src/transcribe.cpp/build/bin/transcribe-cli'))
        );
      case 'cmodel':
        return existsSync(join(p.models, FILES.cohereModel.name));
      case 'engine':
        return this.engine.installed();
      case 'searxng':
        return pc.found.has(IMAGE);
      case 'piperfr':
        return existsSync(join(p.models, FILES.piperfr[1].name));
      case 'voxcpm2':
        return ['venv/bin/python', 'hf'].every((f) => existsSync(join(p.expressive, 'voxcpm2', f)));
      case 'lzdev':
        // or kept in the voice's own folder, by hand (CONTRIBUTING.md)
        if (existsSync(join(p.expressive, 'voxcpm2/sys/include/level_zero/ze_api.h'))) return pc.found.has('g++');
        break;
      case 'expressive':
        return ['venv/bin/python', 'hf', 'fish/fish.wav', 'cache/hybrid-fish/done'].every((f) =>
          existsSync(join(p.expressive, f)),
        );
    }
    return [...(i.bins ?? []), ...(i.files ?? [])].every((b) => pc.found.has(b));
  }

  private status(id: string, pc: Probe): InstallStatus {
    if (this.item(id, pc).na) return 'na';
    if (this.job?.ids.includes(id)) return 'running';
    const queued = this.queue.find((j) => j.ids.includes(id));
    if (queued) return (this.item(id, pc).needs ?? []).every((n) => this.present(n, pc)) ? 'queued' : 'wait';
    if (this.present(id, pc)) return 'ok';
    const err = this.errs.get(id);
    if (err) return err.kind === 'net' ? 'paused' : 'failed';
    if (this.pcts.has(id)) return 'paused';
    if (this.saved.sched.includes(id)) return 'sched';
    return 'missing';
  }

  private manager(pc: Probe): Manager | '' {
    return pc.atomic ? '' : pc.manager;
  }

  view(pc: Probe): View {
    return {
      item: (id) => this.item(id, pc),
      status: (id) => this.status(id, pc),
      manager: this.manager(pc),
      atomic: pc.atomic,
      power: pc.power,
      online: pc.net.online,
      metered: pc.net.metered,
      freeMB: pc.freeMB,
    };
  }

  private row(id: string, pc: Probe): InstallRow {
    const i = this.item(id, pc);
    const mgr = pc.atomic ? 'rpm-ostree' : pc.manager;
    const mine = i.kind === 'sys' && i.cap !== 'core' && this.saved.mine.includes(id) && !!pc.manager && !pc.atomic;
    const status = this.status(id, pc);
    const job = this.job?.ids.includes(id) ? this.job : null;
    return {
      id,
      cap: i.cap,
      kind: i.kind,
      name: i.name,
      mono: i.mono,
      use: i.use,
      lost: i.lost,
      needs: i.needs ?? [],
      status,
      pct: job ? job.pct : (this.pcts.get(id) ?? -1),
      na: i.na,
      err: this.errs.get(id) ?? null,
      dl: i.dl,
      disk: i.disk,
      secs: i.secs,
      big: !!i.big,
      version: i.version ?? '',
      pkgs: (i.pkgs ?? []).map((p) => nameFor(mgr, p)),
      remove:
        status !== 'ok'
          ? 'no'
          : i.kind === 'user' && this.ownFiles(id)
            ? 'user'
            : mine && mgr !== 'zypper'
              ? 'sys'
              : 'no',
      removeCmd:
        mine && pc.manager ? removeArgv(pc.manager, packagesOf([id], pc.manager, this.view(pc))).join(' ') : '',
    };
  }

  // the item is in BMO's folder (dictation built by scripts/install-whisper.sh in ~/.local/src is not)
  private ownFiles(id: string): boolean {
    const p = paths(this.data);
    if (id === 'whisper') return existsSync(p.whisper);
    if (id === 'transcribe') return existsSync(p.transcribe);
    if (id === 'uv') return existsSync(p.uv);
    return true;
  }

  async state(): Promise<InstallState> {
    await this.loaded;
    const pc = this.pc ?? (await this.probe());
    const v = this.view(pc);
    // the first run is for a PC that misses his voice or his ears: one that has both never sees it
    if (this.saved.setup.state === 'new' && ['piper', 'whisper', 'wmodel'].every((id) => this.present(id, pc)))
      await this.setup({ state: 'done' });
    const missing = ITEMS.filter((i) => i.kind === 'sys' && wants(v.status(i.id))).map((i) => i.id);
    const card = [...pc.hw.gpus].sort((a, b) => Number(a.shared) - Number(b.shared) || b.vramMiB - a.vramMiB)[0];
    return {
      rows: ITEMS.filter((i) => !(i.hidden && this.item(i.id, pc).na)).map((i) => this.row(i.id, pc)),
      env: {
        os: pc.os,
        manager: pc.atomic ? 'rpm-ostree' : pc.manager,
        atomic: pc.atomic,
        pkexec: pc.found.has('pkexec'),
        gpu: card?.name ?? '',
        vulkan: pc.hw.vulkan && pc.hw.gpus.length > 0,
        nvidia: !!pc.hw.nvidia,
        voice: voiceDevice(pc.hw),
        battery: pc.power.battery,
        onBattery: pc.power.onBattery,
        online: pc.net.online,
        metered: pc.net.metered,
        freeMB: pc.freeMB,
      },
      run: this.job
        ? {
            id: this.job.id,
            title: this.job.title,
            i: Math.min(this.finished + 1, this.batch),
            n: this.batch,
            phase: this.job.phase,
            pct: this.job.pct,
            sys: this.job.id === '_sys',
          }
        : null,
      log: this.lines.slice(-60),
      sysErr: this.sysErr,
      copy: v.manager ? '' : plan(missing, v).copy,
      sched: this.saved.sched,
      disk: await this.disk(),
      setup: this.saved.setup,
      claudeUrl: CLAUDE_SETUP,
      checked: Date.now(),
    };
  }

  // A batch's plan, with its lines as the user knows them (Light voice, Dictation…)
  async plan(ids: string[], force = false): Promise<InstallPlan> {
    const pc = await this.probe(true);
    const v = this.view(pc);
    const p = plan(ids, v, force);
    return {
      ...p,
      things: things(ids, v),
    };
  }

  // ── The queue ──

  async start(ids: string[]): Promise<void> {
    await this.loaded;
    const pc = await this.probe(true);
    const v = this.view(pc);
    const p = plan(ids, v);
    const refuse = (kind: InstallErrorKind) => {
      for (const id of p.ids) this.errs.set(id, { kind });
    };
    if (!p.ids.length) return;
    if (!pc.net.online) return refuse('offline');
    if (p.battery === 'low') return refuse('battery');
    if (p.tight) return refuse('disk');
    for (const id of p.ids) this.errs.delete(id);
    this.saved.removed = this.saved.removed.filter((id) => !p.ids.includes(id));
    if (p.sys.some((id) => this.sysErr?.ids.includes(id))) this.sysErr = null;
    this.saved.sched = this.saved.sched.filter((id) => !p.ids.includes(id));
    const busy = (id: string) => this.job?.ids.includes(id) || this.queue.some((j) => j.ids.includes(id));
    // the root step goes first (what is queued may wait for it), the rest in the plan's order
    if (p.argv.length && !p.sys.some(busy)) this.queue.unshift({ id: '_sys', ids: p.sys, argv: p.argv });
    for (const id of p.user) if (!busy(id)) this.queue.push({ id, ids: [id] });
    if (!this.job) {
      this.batch = this.queue.length;
      this.finished = 0;
    } else this.batch = this.finished + 1 + this.queue.length;
    await this.save({});
    this.pump();
  }

  // The voice chosen in Settings › Voice, brought without a click, and again when an update wants another version of
  // it: once per choice. It waits for the charger on a low battery, asks on a metered network, and never brings back
  // what the user removed. The system's own password dialog still shows for a system package
  async auto(c: VoiceChoice): Promise<void> {
    const key = [c.voice, c.voiceEngine, c.expressiveVoice, c.speakLang, c.chatLang].join();
    if (key === this.choice) return;
    this.choice = key;
    await this.loaded;
    if (this.saved.setup.state === 'new') {
      this.choice = ''; // the first run asks: after it
      return;
    }
    const pc = await this.probe(true); // the battery and the network as they are now
    // a voice from before versions were kept counts as today's
    const known = VOICES.filter((id) => !this.saved.versions[id] && this.here(id, pc));
    if (known.length)
      await this.save({
        versions: { ...this.saved.versions, ...Object.fromEntries(known.map((id) => [id, ITEM[id].version ?? ''])) },
      });
    const ids = voiceNeeds(c, voiceDevice(pc.hw)).filter((id) => !this.saved.removed.includes(id));
    const p = plan(ids, this.view(pc));
    if (!p.ids.length) return;
    if (p.offline)
      this.choice = ''; // tried again at the next opening
    else if (p.battery === 'low') await this.schedule(ids);
    else if (pc.net.metered && p.dl > BATTERY_MB)
      this.emit({ type: 'offer', feature: 'voice', name: FEATURES.voice.name, plan: await this.plan(ids) });
    else await this.start(ids);
    this.changed(true);
  }

  private async pump(): Promise<void> {
    if (this.job) return;
    while (this.queue.length) {
      const pc = this.pc ?? (await this.probe());
      const j = this.queue.find(
        (x) => x.id === '_sys' || (this.item(x.id, pc).needs ?? []).every((n) => this.present(n, pc)),
      );
      if (!j) {
        // what is left waits for something that will not come (it failed, or it is the user's to install)
        for (const x of this.queue) {
          const need = (this.item(x.id, pc).needs ?? []).find((n) => !this.present(n, pc)) ?? '';
          this.errs.set(x.id, { kind: 'needs', need });
        }
        this.queue = [];
        break;
      }
      this.queue = this.queue.filter((x) => x !== j);
      const title = j.id === '_sys' ? 'System packages' : this.item(j.id, pc).name;
      this.job = {
        ...j,
        title,
        phase: j.id === '_sys' ? 'Waiting for your password' : 'Starting',
        pct: -1,
        ctl: new AbortController(),
      };
      this.lines = [];
      this.changed(true);
      if (j.id === '_sys') await this.runSys(j, pc);
      else await this.runUser(j.id, pc);
      this.job = null;
      this.finished++;
    }
    this.pc = null;
    await this.probe(true);
    this.changed(true);
  }

  private log(l: string): void {
    this.lines.push(l.slice(0, 400));
    if (this.lines.length > 200) this.lines.splice(0, this.lines.length - 200);
  }

  private async runSys(j: Job, before: Probe): Promise<void> {
    const argv = j.argv ?? [];
    const mgr = this.manager(before);
    this.log(`$ ${argv.join(' ')}`);
    // no signal: the root step cannot be stopped once the password is given
    const r = await this.run(argv, {
      line: (l) => {
        this.log(l);
        if (this.job) this.job.phase = `Installing with ${mgr}`;
        this.changed();
      },
    });
    const pc = await this.probe(true);
    if (r.code === 0) {
      this.lockRetried = false;
      this.sysErr = null;
      const here = j.ids.filter((id) => this.present(id, pc));
      await this.save({ mine: [...new Set([...this.saved.mine, ...here])] });
      for (const id of j.ids)
        if (!here.includes(id))
          this.errs.set(id, {
            kind: 'other',
            detail: `${mgr} finished, but BMO still does not find ${this.item(id, pc).mono}.`,
          });
      return;
    }
    const err = sysError(r.code, r.out, mgr);
    const v = this.view(pc);
    const others = err.pkg ? j.ids.filter((id) => !packagesOf([id], mgr, v).includes(err.pkg ?? '')) : [];
    this.sysErr = { ...err, ids: j.ids, cmd: err.kind === 'noagent' ? sudoLine(argv) : argv.join(' '), others };
    for (const id of j.ids) this.errs.set(id, err);
    if (err.kind === 'lock' && !this.lockRetried) {
      // the package manager is busy (updates, most often): once more by himself in 30 s
      this.lockRetried = true;
      clearTimeout(this.retryTimer);
      this.retryTimer = setTimeout(() => this.retry({}), this.retryMs);
      this.retryTimer.unref?.();
    }
  }

  private async runUser(id: string, pc: Probe): Promise<void> {
    const job = this.job;
    if (!job) return;
    const signal = job.ctl.signal;
    const progress = (pct: number, phase?: string) => {
      job.pct = Math.max(0, Math.min(100, Math.round(pct)));
      if (phase) job.phase = phase;
      this.changed();
    };
    const ctx: Ctx = {
      data: this.data,
      cache: this.cache,
      root: this.root,
      hw: pc.hw,
      cpu: this.saved.cpu,
      signal,
      progress,
      uv: existsSync(paths(this.data).uv) ? paths(this.data).uv : 'uv',
      run: async (argv, o = {}) => {
        this.log(`$ ${argv.join(' ')}`);
        const r = await this.run(argv, {
          ...o,
          signal,
          line: (l) => {
            this.log(l);
            const p = o.pct?.(l);
            if (p != null) progress(p);
            else this.changed();
          },
        });
        if (signal.aborted) throw new Error('stopped');
        if (r.code !== 0) throw new Error(last12(r.out) || `${argv[0]} failed (${r.code})`);
        return r.out;
      },
      download: (f, file, [a, b]) =>
        this.download(f.url, file, {
          sha256: f.sha256,
          signal,
          progress: (done, total) => total && progress(a + ((b - a) * done) / total),
        }),
    };
    try {
      if (id === 'engine') {
        job.phase = 'Downloading llama.cpp';
        await this.engine.install(signal, (done, total) => total && progress((100 * done) / total));
      } else await STEPS[id](ctx);
      if (VOICES.includes(id)) await this.save({ versions: { ...this.saved.versions, [id]: ITEM[id].version ?? '' } });
      this.pcts.delete(id);
      this.errs.delete(id);
      this.sums.delete(id);
      // the Python packages are in the venvs now: uv's cache is not needed any more
      if (id === 'piper' || id === 'expressive' || id === 'voxcpm2')
        await rm(join(this.cache, 'uv'), { recursive: true, force: true });
      // an image is not a file: podman's store is read again
      if (!this.present(id, id === 'searxng' ? await this.probe(true) : pc))
        this.errs.set(id, { kind: 'other', detail: 'It ran, but BMO still does not find it.' });
    } catch (e) {
      const err = stepError(e, signal);
      const pct = Math.max(0, job.pct);
      if (!err) {
        this.pcts.set(id, pct);
        return;
      }
      if (err.kind === 'sum') {
        const n = (this.sums.get(id) ?? 0) + 1;
        this.sums.set(id, n);
        if (n >= 2) err.kind = 'sum2';
      } else this.sums.delete(id);
      if (err.kind === 'net') this.pcts.set(id, pct);
      this.errs.set(id, { ...err, pct });
    }
  }

  // Stop: the job going on (its download stays, Resume goes on from it), and with all, what waits too. The root
  // step cannot be stopped: all drops what waits after it
  cancel(all: boolean): void {
    if (all) this.queue = [];
    if (this.job && this.job.id !== '_sys') this.job.ctl.abort();
    this.changed(true);
  }

  // The failed root step again (others: without the package the manager did not know), or dictation for the processor
  async retry(o: { others?: boolean; cpu?: boolean }): Promise<void> {
    clearTimeout(this.retryTimer);
    if (o.cpu) {
      await this.save({ cpu: true });
      return this.start(['whisper']);
    }
    const e = this.sysErr;
    if (!e) return;
    const ids = o.others ? e.others : e.ids;
    this.sysErr = null;
    for (const id of e.ids) this.errs.delete(id);
    // what waited behind it, too
    const after = ITEMS.filter(
      (i) => (i.needs ?? []).some((n) => e.ids.includes(n)) && this.errs.get(i.id)?.kind === 'needs',
    ).map((i) => i.id);
    for (const id of after) this.errs.delete(id);
    return this.start([...ids, ...after]);
  }

  // ── Removing ──

  private async removeUser(id: string): Promise<void> {
    const p = paths(this.data);
    const gone = (f: string) => rm(f, { recursive: true, force: true });
    switch (id) {
      case 'uv':
        return gone(dirname(p.uv));
      case 'piper':
        // the expressive voice runs only next to the light one
        for (const v of ['expressive', 'piperfr', 'voxcpm2']) await this.removeUser(v);
        return gone(dirname(dirname(p.piper)));
      case 'expressive':
        // with the GPU code its worker keeps (speech.ts)
        await gone(join(this.cache, 'cuda'));
        await gone(join(this.cache, 'neo'));
        // VoxCPM2's folder stays: the user's own clips, which BMO did not install. A folder that is a link only loses
        // the link
        if (!existsSync(join(p.expressive, 'voxcpm2')) || (await lstat(p.expressive)).isSymbolicLink())
          return gone(p.expressive);
        for (const f of await readdir(p.expressive)) if (f !== 'voxcpm2') await gone(join(p.expressive, f));
        return;
      case 'piperfr':
        for (const f of FILES.piperfr) for (const n of [f.name, `${f.name}.part`]) await gone(join(p.models, n));
        return;
      case 'voxcpm2':
        // the user's own voice stays
        for (const f of ['venv', 'hf', 'hf.part', 'device']) await gone(join(p.expressive, 'voxcpm2', f));
        return;
      case 'whisper':
        return gone(join(this.data, 'whisper'));
      case 'wmodel':
        for (const f of [FILES.model.large.name, FILES.model.small.name, FILES.vad.name])
          for (const n of [f, `${f}.part`]) await gone(join(p.models, n));
        return;
      case 'transcribe':
        return gone(join(this.data, 'transcribe'));
      case 'cmodel':
        for (const n of [FILES.cohereModel.name, `${FILES.cohereModel.name}.part`]) await gone(join(p.models, n));
        return;
      case 'engine':
        return this.engine.remove();
      case 'searxng':
        await this.run(['podman', 'rmi', '--force', IMAGE], {});
        return;
      case 'bmo':
        // the link only when it is BMO's (a file of the user's stays), and his frames
        if ((await lstat(bmoLink()).catch(() => null))?.isSymbolicLink()) await gone(bmoLink());
        return gone(join(this.cache, 'term'));
    }
  }

  private async forget(ids: string[]): Promise<void> {
    const gone = VOICES.filter((id) => ids.includes(id) || ids.includes('piper'));
    const versions = Object.fromEntries(Object.entries(this.saved.versions).filter(([id]) => !gone.includes(id)));
    await this.save({ removed: [...new Set([...this.saved.removed, ...gone])], versions });
  }

  async remove(ids: string[]): Promise<void> {
    const pc = await this.probe(true);
    if (this.job || this.queue.length) return;
    const sys: string[] = [];
    for (const id of ids) {
      const r = this.row(id, pc);
      if (r.remove === 'user') {
        await this.removeUser(id);
        await this.forget([id]);
        this.pcts.delete(id);
        this.errs.delete(id);
      }
      if (r.remove === 'sys') sys.push(id);
    }
    const mgr = this.manager(pc);
    if (sys.length && mgr) {
      const names = packagesOf(sys, mgr, this.view(pc));
      const argv = removeArgv(mgr, names);
      this.job = {
        id: '_sys',
        ids: sys,
        argv,
        title: 'Removing system packages',
        phase: 'Waiting for your password',
        pct: -1,
        ctl: new AbortController(),
      };
      this.batch = 1;
      this.finished = 0;
      this.lines = [`$ ${argv.join(' ')}`];
      this.changed(true);
      const check = removeCheckArgv(mgr, names);
      const dry = check ? await this.run(check, { env: { LC_ALL: 'C' } }) : null;
      const extra = dry ? dependents(mgr, dry.out, names) : [];
      const r = extra.length ? null : await this.run(argv, { line: (l) => this.log(l) });
      this.job = null;
      const after = await this.probe(true);
      if (!r)
        this.sysErr = {
          kind: 'other',
          bin: mgr,
          detail: `${mgr} would also remove ${extra.join(', ')}, which need these packages. BMO leaves them all installed.`,
          ids: sys,
          cmd: argv.join(' '),
          others: [],
        };
      else if (r.code === 0)
        await this.save({ mine: this.saved.mine.filter((id) => !sys.includes(id) || this.present(id, after)) });
      else this.sysErr = { ...sysError(r.code, r.out, mgr), ids: sys, cmd: argv.join(' '), others: [] };
    }
    await this.probe(true);
    // an install asked for while the removal ran
    if (this.queue.length) void this.pump();
  }

  // Everything BMO downloaded: voices, dictation, the engine and its models, uv and its Pythons. His conversations,
  // settings and keys stay, and the system packages
  async removeAll(): Promise<void> {
    this.cancel(true);
    await this.forget(VOICES);
    for (const id of ['piper', 'expressive', 'whisper', 'wmodel', 'transcribe', 'cmodel', 'uv'])
      await this.removeUser(id);
    await this.engine.removeAll();
    for (const d of ['python', 'downloads']) await rm(join(this.data, d), { recursive: true, force: true });
    await rm(join(this.cache, 'uv'), { recursive: true, force: true });
    this.pcts.clear();
    this.errs.clear();
    this.sums.clear();
    await this.probe(true);
  }

  // The downloads that stopped half-way (paused or failed), and uv's cache
  async clearPartial(): Promise<void> {
    if (this.job) return;
    for (const f of await partials(this.data)) await rm(f, { force: true });
    await rm(join(this.data, 'downloads'), { recursive: true, force: true });
    await rm(join(this.cache, 'uv'), { recursive: true, force: true });
    this.pcts.clear();
    for (const [id, e] of this.errs) if (e.kind === 'net') this.errs.delete(id);
  }

  private async disk(): Promise<InstallState['disk']> {
    const mb = (b: number) => Math.round(b / 2 ** 20);
    const d = (p: string) => du(join(this.data, p));
    const e = await this.engine.bytes();
    let partial = await du(join(this.cache, 'uv'));
    for (const f of await partials(this.data)) partial += await du(f);
    partial += await du(join(this.data, 'downloads'));
    return {
      voice: mb(
        (await d('piper')) +
          (await d('expressive')) +
          (await d('python')) +
          (await du(join(this.cache, 'cuda'))) +
          (await du(join(this.cache, 'neo'))),
      ),
      dictation: mb((await d('whisper')) + (await d('transcribe')) + (await d('models'))),
      engine: mb(e.engine),
      models: mb(e.models),
      other: mb(await d('uv')),
      partial: mb(partial),
    };
  }

  // ── "When I plug in" ──

  async schedule(ids: string[]): Promise<void> {
    await this.save({ sched: [...new Set([...this.saved.sched, ...ids])] });
    this.watchPower();
  }

  async unschedule(): Promise<void> {
    await this.save({ sched: [] });
    clearInterval(this.powerTimer);
  }

  private watchPower(): void {
    clearInterval(this.powerTimer);
    this.powerTimer = setInterval(() => this.plugged(), POWER_POLL_MS);
    this.powerTimer.unref?.();
  }

  async plugged(): Promise<void> {
    const pw = await this.readPower();
    if (pw.onBattery || !this.saved.sched.length) return;
    clearInterval(this.powerTimer);
    const ids = this.saved.sched;
    await this.save({ sched: [] });
    await this.start(ids);
    this.changed(true);
  }

  // ── The chat's offers ──

  // feature: dictation, cohere, voice, or tool:<id> (a PC tool bmo-pc missed). null: nothing to offer (it is there, it was
  // offered since the daemon started, or the user said Do not ask again)
  async offer(feature: string): Promise<ServerEvent | null> {
    await this.loaded;
    if (this.saved.never.includes(feature) || this.offered.has(feature)) return null;
    const tool = feature.startsWith('tool:') ? ITEM[feature.slice(5)] : undefined;
    const f = tool ? { name: tool.name, ids: [tool.id] } : FEATURES[feature];
    if (!f) return null;
    const pc = await this.probe();
    if (f.ids.every((id) => ['ok', 'na', 'running', 'queued', 'wait'].includes(this.status(id, pc)))) return null;
    this.offered.add(feature);
    return { type: 'offer', feature, name: f.name, plan: await this.plan(f.ids) };
  }

  // a command bmo-pc did not find: the PC tool it belongs to, if any
  toolFor(program: string): string {
    return (
      ITEMS.find((i) => (i.cap === 'tools' || i.cap === 'music' || i.cap === 'web') && i.bins?.includes(program))?.id ??
      ''
    );
  }

  // ── Messages ──

  async handle(m: Record<string, unknown>): Promise<ServerEvent | null> {
    await this.loaded;
    const ids = Array.isArray(m.ids) ? m.ids.filter((x): x is string => typeof x === 'string' && x in ITEM) : [];
    switch (m.action) {
      case 'check':
        await this.probe(true);
        break;
      case 'plan':
        return { type: 'installPlan', plan: await this.plan(ids, m.force === true) };
      case 'start':
        await this.start(ids);
        break;
      case 'schedule':
        await this.schedule(ids);
        break;
      case 'unschedule':
        await this.unschedule();
        break;
      case 'cancel':
      case 'cancelAll':
        this.cancel(m.action === 'cancelAll');
        break;
      case 'retry':
        await this.retry({ others: m.others === true, cpu: m.cpu === true });
        break;
      case 'remove':
        await this.remove(ids);
        break;
      case 'removeAll':
        await this.removeAll();
        break;
      case 'clearPartial':
        await this.clearPartial();
        break;
      case 'setup':
        if (m.setup && typeof m.setup === 'object') await this.setup(m.setup as Partial<InstallSetup>);
        break;
      case 'offer':
        if (typeof m.feature === 'string') {
          this.offered.add(m.feature);
          if (m.answer === 'never') await this.save({ never: [...new Set([...this.saved.never, m.feature])] });
        }
        break;
    }
    this.changed(true);
    return null;
  }

  // the first run's answers; leaving 'new' is the first run's start (or its end, on a PC that needs nothing)
  private async setup(part: Partial<InstallSetup>): Promise<void> {
    const was = this.saved.setup.state;
    await this.save({ setup: { ...this.saved.setup, ...part } });
    if (was === 'new' && this.saved.setup.state !== 'new')
      await this.firstRun().catch((e) => console.error(`bmo: first run: ${e?.message}`));
  }

  private async save(part: Partial<Saved>): Promise<void> {
    this.saved = { ...this.saved, ...part };
    await mkdir(this.data, { recursive: true });
    await writeFile(this.file, `${JSON.stringify(this.saved, null, 2)}\n`);
  }

  private changed(now = false): void {
    if (!now && Date.now() - this.lastEmit < 250) return;
    this.lastEmit = Date.now();
    this.state().then(
      (install) => this.emit({ type: 'install', install }),
      () => {},
    );
  }
}

async function partials(data: string): Promise<string[]> {
  const out: string[] = [];
  for (const d of ['models', 'downloads']) {
    for (const f of await readdir(join(data, d)).catch(() => [])) if (f.endsWith('.part')) out.push(join(data, d, f));
  }
  return out;
}
