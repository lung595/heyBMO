// What a batch will do, said before anything runs: the items asked for and what they need first (needs before them),
// the system packages in one pkexec command (or the line to copy on an atomic or unknown system), the totals, and
// whether BMO asks first (root, more than 2 GB, a heavy batch on battery or a metered network, or asked for) or must
// not start (under 20 % of battery). Pure: install.test.ts checks every rule.
import type { InstallPlan, InstallStatus, InstallThing, ServerEvent, VoiceDevice } from '../../../shared/protocol.ts';
import { copyLine, type Effective, ITEMS, installArgv, type Manager, nameFor } from './catalog.ts';

// Above this, a batch always shows its plan first
export const PLAN_MB = 2000;
// On battery (or a metered network), from this much download or with a build: a warning and "When I plug in"
export const BATTERY_MB = 500;
// Under this battery level nothing starts
export const LOW_BATTERY = 20;
// Room BMO keeps free on the disk after a download
export const SPARE_MB = 2048;

export type View = {
  item: (id: string) => Effective;
  status: (id: string) => InstallStatus;
  // the manager BMO runs ('' for none), and the one whose line he shows instead (rpm-ostree)
  manager: Manager | '';
  atomic: boolean;
  power: { battery: number | null; onBattery: boolean };
  online: boolean;
  metered: boolean;
  freeMB: number;
};

export type VoiceChoice = Pick<
  Extract<ServerEvent, { type: 'config' }>,
  'voice' | 'voiceEngine' | 'expressiveVoice' | 'speakLang' | 'chatLang'
>;

const WANTS: InstallStatus[] = ['missing', 'failed', 'paused', 'sched'];
export const wants = (s: InstallStatus) => WANTS.includes(s);

// The ids and what they need that is not there yet, needs first; nothing BMO only looks for, nothing not for this PC
export function closure(ids: string[], v: View): string[] {
  const out: string[] = [];
  const add = (id: string, seen: string[]) => {
    if (out.includes(id) || seen.includes(id)) return;
    for (const n of v.item(id).needs ?? []) if (wants(v.status(n))) add(n, [...seen, id]);
    out.push(id);
  };
  for (const id of ids) add(id, []);
  return out.filter((id) => v.item(id).kind !== 'ext' && !v.item(id).na && wants(v.status(id)));
}

export const packagesOf = (ids: string[], mgr: Manager | 'rpm-ostree' | '', v: View) => {
  const out: string[] = [];
  for (const id of ids)
    for (const p of v.item(id).pkgs ?? []) if (!out.includes(nameFor(mgr, p))) out.push(nameFor(mgr, p));
  return out;
};

// BMO speaks French: chosen, or Auto with his replies in French. VoxCPM2 is his expressive voice then, whatever the one
// picked: no other one speaks French
export const inFrench = (c: Pick<VoiceChoice, 'speakLang' | 'chatLang'>): boolean =>
  c.speakLang === 'fr' || (c.speakLang === 'auto' && c.chatLang === 'fr');

// What the voice chosen in Settings › Voice needs, installed without asking (installer.ts, auto): French, or an
// expressive voice asked for. The default English light voice stays the first run's question
export function voiceNeeds(c: VoiceChoice, device: VoiceDevice | ''): string[] {
  const french = inFrench(c);
  const expressive = c.voiceEngine === 'expressive';
  if (c.voice === 'off' || !(french || expressive)) return [];
  // the engine's Auto takes the expressive voice on NVIDIA only (speech.ts, AUTO_ON)
  const voxcpm2 = french
    ? expressive || (c.voiceEngine === 'auto' && device === 'cuda')
    : expressive && c.expressiveVoice === 'voxcpm2';
  return ['piper', ...(french ? ['piperfr'] : []), ...(voxcpm2 ? ['voxcpm2'] : expressive ? ['expressive'] : [])];
}

export function plan(ids: string[], v: View, force = false): InstallPlan {
  const all = closure(ids, v);
  const sys = all.filter((id) => v.item(id).kind === 'sys');
  const user = all.filter((id) => v.item(id).kind === 'user');
  const names = packagesOf(sys, v.atomic ? 'rpm-ostree' : v.manager, v);
  const argv = sys.length && v.manager ? installArgv(v.manager, packagesOf(sys, v.manager, v)) : [];
  const sum = (k: 'dl' | 'disk' | 'secs') => all.reduce((n, id) => n + v.item(id)[k], 0);
  const dl = sum('dl');
  const build = ['whisper', 'transcribe'].some((id) => all.includes(id) && (v.item(id).needs ?? []).includes('build'));
  const low = v.power.onBattery && v.power.battery !== null && v.power.battery < LOW_BATTERY;
  const heavy = (v.power.onBattery || v.metered) && (dl > BATTERY_MB || build);
  return {
    ids: all,
    sys,
    user,
    names,
    argv,
    cmd: argv.join(' '),
    copy: sys.length && !argv.length ? copyLine(v.atomic ? 'rpm-ostree' : '', names) : '',
    dl,
    disk: sum('disk'),
    secs: sum('secs') + (argv.length ? 20 : 0),
    battery: low ? 'low' : heavy ? 'warn' : 'ok',
    tight: sum('disk') + SPARE_MB > v.freeMB,
    ask: force || argv.length > 0 || heavy || dl > PLAN_MB,
    offline: !v.online,
    freeMB: v.freeMB,
  };
}

// The plan's lines, by what the user knows: the light voice, dictation, the PC tools, music, the local AI's engine, the
// basics, the expressive voice; anything asked for alone that none of them covers (the build tools, uv) on its own line
const THINGS: { id: string; name: string; ids?: string[]; cap?: string; big?: boolean }[] = [
  { id: 'piper', name: 'Light voice', ids: ['piper'] },
  { id: 'dictation', name: 'Dictation', ids: ['whisper', 'wmodel'] },
  { id: 'cohere', name: 'Cohere Nano', ids: ['transcribe', 'cmodel'], big: true },
  { id: 'tools', name: 'PC tools', cap: 'tools' },
  { id: 'music', name: 'Music', cap: 'music' },
  { id: 'web', name: 'Web search', cap: 'web' },
  { id: 'engine', name: 'Local AI engine', ids: ['engine'] },
  { id: 'core', name: 'Basics', cap: 'core' },
  { id: 'expressive', name: 'Expressive voice', ids: ['expressive'], big: true },
  { id: 'piperfr', name: 'French light voice', ids: ['piperfr'], big: true },
  { id: 'voxcpm2', name: 'French expressive voice', ids: ['voxcpm2'], big: true },
];
export function things(ids: string[], v: View): InstallThing[] {
  const asked = closure(ids, v);
  const out: InstallThing[] = [];
  const covered = new Set<string>();
  for (const t of THINGS) {
    const mine = (t.ids ?? ITEMS.map((i) => i.id).filter((id) => v.item(id).cap === t.cap && id !== 'uv')).filter(
      (id) => asked.includes(id),
    );
    if (!mine.length) continue;
    for (const id of closure(mine, v)) covered.add(id);
    out.push(thing(t.id, t.name, mine, !!t.big, v));
  }
  for (const id of asked) if (!covered.has(id)) out.push(thing(id, v.item(id).name, [id], false, v));
  return out;
}
function thing(id: string, name: string, ids: string[], big: boolean, v: View): InstallThing {
  const p = plan(ids, v);
  const cap = v.item(ids[0]).kind === 'sys';
  return {
    id,
    name,
    ids,
    big,
    dl: p.dl,
    disk: p.disk,
    secs: p.secs,
    parts: cap
      ? packagesOf(p.sys, v.atomic ? 'rpm-ostree' : v.manager, v).join(', ')
      : p.ids.map((i) => v.item(i).name).join(' + '),
    tight: p.tight,
  };
}
