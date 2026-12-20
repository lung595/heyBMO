// heyBMO's shortcuts in niri (Settings › General › Shortcuts, bmo_settings, the installer's first run): his binds in
// ~/.config/niri/heybmo.kdl, a file BMO owns, which the user's config.kdl includes (include optional=true
// "heybmo.kdl"). Every bind of the config and its includes is read to name what a new combo would take from niri,
// and a short list of the apps' own shortcuts to say what it takes from them. A file is written atomically, checked
// with niri validate and put back as it was when niri refuses it: niri's config is never left broken. config.kdl is
// only ever changed to add the include line, after the user says yes on a card.

import { readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { exec } from './exec.ts';

export const DEFAULT_COMBO = 'Super+Shift+B';
// BMO's binds, each one `dms ipc call heybmo <fn>`, with its title in niri's hotkey overlay: the toggle, and the two
// voice keys (none until the user picks them)
export const FNS = { toggle: 'Toggle', listen: 'Talk to BMO', dictate: 'Dictate anywhere' } as const;
export type Fn = keyof typeof FNS;
export const isFn = (v: unknown): v is Fn => typeof v === 'string' && Object.hasOwn(FNS, v);
type Keys = Record<Fn, string | null>;
export const FILE_NAME = 'heybmo.kdl';
export const INCLUDE_LINE = `include optional=true "${FILE_NAME}"`;

export type Run = (args: string[]) => Promise<{ code: number; out: string }>;
// niri's config (config.kdl) and how niri is run
export type Niri = { config: string; run: Run };
export type Bind = { combo: string; action: string; file: string };
export type Check = { combo: string; error?: string; clash?: { action: string; file: string }; apps: string[] };
// combo: the toggle's; listen and dictate: the voice keys'
export type ShortcutState = {
  combo: string | null;
  listen: string | null;
  dictate: string | null;
  included: boolean;
  def: string;
  file: string;
};

const runNiri: Run = async (args) => {
  const r = await exec('niri', args, { timeout: 10000, env: { ...process.env, NO_COLOR: '1' } });
  return { code: r.code, out: `${r.out}${r.err}` };
};

// niri's own default: -c, else NIRI_CONFIG, else $XDG_CONFIG_HOME/niri/config.kdl
export function niri(): Niri {
  const config =
    process.env.NIRI_CONFIG || join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'niri', 'config.kdl');
  return { config, run: runNiri };
}
export const fileOf = (n: Niri) => join(dirname(n.config), FILE_NAME);

// ── KDL, as much as niri's binds and includes need ──

type Node = { name: string; args: string[]; props: Record<string, string>; children: Node[] };
type Tok = { t: 'v' | '{' | '}' | ';' | 'nl' | '=' | '/-'; v?: string };

function tokens(s: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  const stop = (c: string) => /[\s;{}="()]/.test(c);
  while (i < s.length) {
    const c = s[i];
    if (c === '\n') {
      out.push({ t: 'nl' });
      i++;
    } else if (c === '\\' && /^\\[ \t]*(\/\/[^\n]*)?\r?\n/.test(s.slice(i))) i = s.indexOf('\n', i) + 1;
    else if (/\s/.test(c)) i++;
    else if (s.startsWith('//', i)) i = s.indexOf('\n', i) < 0 ? s.length : s.indexOf('\n', i);
    else if (s.startsWith('/*', i)) {
      let depth = 0;
      do {
        const step = s.startsWith('/*', i) ? 1 : s.startsWith('*/', i) ? -1 : 0;
        depth += step;
        i += step ? 2 : 1;
      } while (depth > 0 && i < s.length);
    } else if (s.startsWith('/-', i)) {
      out.push({ t: '/-' });
      i += 2;
    } else if ('{};='.includes(c)) {
      out.push({ t: c as Tok['t'] });
      i++;
    } else if (c === '(') i = s.indexOf(')', i) + 1 || s.length;
    else if (c === '"' || /^r?#+"/.test(s.slice(i, i + 40))) {
      // "…" with escapes, """…""", or a raw string (r#"…"# in KDL 1, #"…"# in KDL 2)
      const raw = /^r?(#+)"/.exec(s.slice(i, i + 40));
      if (raw) {
        const end = `"${raw[1]}`;
        const from = i + raw[0].length;
        const to = s.indexOf(end, from);
        out.push({ t: 'v', v: s.slice(from, to < 0 ? s.length : to) });
        i = to < 0 ? s.length : to + end.length;
      } else if (s.startsWith('"""', i)) {
        const to = s.indexOf('"""', i + 3);
        out.push({ t: 'v', v: s.slice(i + 3, to < 0 ? s.length : to) });
        i = to < 0 ? s.length : to + 3;
      } else {
        let v = '';
        for (i++; i < s.length && s[i] !== '"'; i++)
          if (s[i] === '\\') v += { n: '\n', t: '\t', r: '\r' }[s[++i]] ?? s[i];
          else v += s[i];
        out.push({ t: 'v', v });
        i++;
      }
    } else {
      const from = i;
      while (i < s.length && !stop(s[i])) i++;
      out.push({ t: 'v', v: s.slice(from, i) });
    }
  }
  return out;
}

export function parseKdl(src: string): Node[] {
  const t = tokens(src);
  let i = 0;
  const nodes = (): Node[] => {
    const list: Node[] = [];
    while (i < t.length && t[i].t !== '}') {
      if (t[i].t === 'nl' || t[i].t === ';') {
        i++;
        continue;
      }
      const dropped = t[i].t === '/-';
      if (dropped) while (t[++i]?.t === 'nl');
      if (t[i]?.t !== 'v') {
        i++;
        continue;
      }
      const node: Node = { name: t[i++].v ?? '', args: [], props: {}, children: [] };
      while (i < t.length && !['nl', ';', '}'].includes(t[i].t)) {
        const skip = t[i].t === '/-';
        if (skip) i++;
        if (t[i]?.t === '{') {
          i++;
          const kids = nodes();
          i++;
          if (!skip) node.children = kids;
        } else if (t[i]?.t === 'v' && t[i + 1]?.t === '=') {
          if (!skip) node.props[t[i].v ?? ''] = t[i + 2]?.v ?? '';
          i += 3;
        } else {
          if (!skip && t[i]?.t === 'v') node.args.push(t[i].v ?? '');
          i++;
        }
      }
      if (!dropped) list.push(node);
    }
    return list;
  };
  const all: Node[] = [];
  // a stray } at the top is skipped, not the end of the file
  while (i < t.length) {
    all.push(...nodes());
    i++;
  }
  return all;
}

// ── Combos ──

const MODS: Record<string, string> = {
  super: 'Super',
  win: 'Super',
  // Mod is Super in a session (Alt only when niri runs in a window)
  mod: 'Super',
  mod4: 'Super',
  ctrl: 'Ctrl',
  control: 'Ctrl',
  alt: 'Alt',
  mod1: 'Alt',
  shift: 'Shift',
  iso_level3_shift: 'AltGr',
  mod5: 'AltGr',
};
const ORDER = ['Super', 'Ctrl', 'Alt', 'AltGr', 'Shift'];

// one spelling per combo, to compare them: the modifiers in one order, the key in lower case; null: not a combo
export function keyOf(combo: string): string | null {
  const parts = combo.split('+');
  const key = parts.pop();
  if (!key) return null;
  const mods = parts.map((p) => MODS[p.toLowerCase()]);
  if (mods.some((m) => !m)) return null;
  return [...ORDER.filter((m) => mods.includes(m)), key.toLowerCase()].join('+');
}

// what niri would do with it: its hotkey overlay title, else its action
function actionOf(n: Node): string {
  const title = n.props['hotkey-overlay-title'];
  if (title && title !== 'null') return title;
  const a = n.children[0];
  return a ? [a.name, ...a.args].join(' ') : 'nothing';
}

// every bind of the config and of what it includes (included files read once), and the files it includes
export async function binds(n: Niri): Promise<{ binds: Bind[]; includes: string[] }> {
  const out: Bind[] = [];
  const includes: string[] = [];
  const seen = new Set<string>();
  const walk = async (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const src = await readFile(file, 'utf8').catch(() => null);
    if (src === null) return;
    for (const node of parseKdl(src)) {
      if (node.name === 'binds') for (const b of node.children) out.push({ combo: b.name, action: actionOf(b), file });
      else if (node.name === 'include' && node.args[0]) {
        const inc = resolve(dirname(file), node.args[0]);
        includes.push(inc);
        await walk(inc);
      }
    }
  };
  await walk(resolve(n.config));
  return { binds: out, includes };
}

// The apps' own shortcuts a niri bind takes from them (niri keeps the keys, the app never sees them)
const APPS: Record<string, string[]> = {
  'Ctrl+Shift+B': ["Firefox and LibreWolf's bookmarks toolbar", "Chrome's bookmarks bar", "VS Code's build task"],
  'Ctrl+Shift+T': ["the browsers' reopen closed tab", "the terminals' new tab"],
  'Ctrl+Shift+N': ["Chrome's incognito window", "VS Code's new window"],
  'Ctrl+Shift+P': ["Firefox's private window", "VS Code's command palette"],
  'Ctrl+Shift+C': ["the terminals' copy", "the browsers' element picker"],
  'Ctrl+Shift+V': ["the terminals' paste", 'paste without formatting'],
  'Ctrl+Shift+I': ["the browsers' developer tools"],
  'Ctrl+Shift+K': ["Firefox's web console", "VS Code's delete line"],
  'Ctrl+Shift+F': ["VS Code's search in files"],
  'Ctrl+Shift+E': ["VS Code's explorer"],
  'Ctrl+Shift+Z': ["the apps' redo"],
  'Ctrl+Shift+W': ["the browsers' close window", "the terminals' close tab"],
  'Ctrl+Shift+R': ["the browsers' reload without the cache"],
  'Ctrl+Shift+O': ["the browsers' bookmarks manager"],
  'Ctrl+Shift+H': ["Firefox's history"],
  'Ctrl+Shift+A': ["Firefox's add-ons"],
  'Ctrl+Shift+Delete': ["the browsers' clear browsing data"],
};
const APP_KEYS: Record<string, string[]> = {};
for (const [k, v] of Object.entries(APPS)) APP_KEYS[keyOf(k) ?? k] = v;

// what a combo would take: niri's own bind (then it is refused), the apps' shortcuts (a note, kept if the user wants)
export async function check(combo: string, n: Niri): Promise<Check> {
  const key = /^([A-Za-z]+\+){0,4}[A-Za-z0-9_]{1,30}$/.test(combo) ? keyOf(combo) : null;
  if (!key) return { combo, error: 'That is not a shortcut niri takes.', apps: [] };
  const mods = key.split('+').slice(0, -1);
  const last = key.split('+').pop() ?? '';
  if (!mods.some((m) => m !== 'Shift') && !/^(f\d+|xf86\w+)$/.test(last))
    return { combo, error: 'It needs Ctrl, Alt or Super: alone, the key would stop typing it.', apps: [] };
  const mine = fileOf(n);
  const other = (await binds(n)).binds.find((b) => b.file !== mine && keyOf(b.combo) === key);
  const apps = [...(APP_KEYS[key] ?? [])];
  if (mods.length === 1 && mods[0] === 'Ctrl' && /^[a-z0-9]$/.test(last))
    apps.push('most apps, with Ctrl and one letter (copy, paste, save…)');
  return {
    combo,
    ...(other && { clash: { action: other.action, file: relative(dirname(n.config), other.file) || other.file } }),
    apps,
  };
}

const textOf = (keys: Keys) =>
  [
    "// heyBMO: BMO's shortcuts. Settings › General › Shortcuts writes this file.",
    'binds {',
    ...(Object.keys(FNS) as Fn[]).flatMap((fn) =>
      keys[fn]
        ? [`    ${keys[fn]} hotkey-overlay-title="heyBMO: ${FNS[fn]}" { spawn "dms" "ipc" "call" "heybmo" "${fn}"; }`]
        : [],
    ),
    '}',
    '',
  ].join('\n');

// what niri's refusal says, in one line: its most precise message (the deepest cause, else the error itself) and
// the file it is in, without the generic lines, the box drawing and the colours
const GENERIC = /^(error loading config|error parsing( KDL)?|failed to parse included config)$/i;
function reason(out: string): string {
  const lines = out
    .replaceAll(String.fromCharCode(27), '')
    .replace(/\[[0-9;]*m/g, '')
    .split('\n');
  const said = (mark: RegExp) => lines.map((l) => mark.exec(l)?.[1]?.trim() ?? '').filter((l) => l && !GENERIC.test(l));
  const why = said(/─▶\s*(.*)$/).at(-1) ?? said(/×\s*(.*)$/).at(-1) ?? 'niri refused it';
  const where = said(/╭─\[([^:\]]+)/).at(-1);
  return where ? `${why} (${where})` : why;
}

async function valid(n: Niri, also?: string): Promise<string | null> {
  for (const file of also ? [n.config, also] : [n.config]) {
    const r = await n.run(['validate', '-c', file]).catch((e) => ({ code: 1, out: String(e?.message) }));
    if (r.code !== 0) return reason(r.out);
  }
  return null;
}

// write, check, and put back what was there on a refusal; null: done, else why not
async function writeChecked(file: string, content: string, n: Niri, alone?: string): Promise<string | null> {
  const before = await valid(n);
  if (before) return `niri's config has an error already, BMO left it alone: ${before}`;
  // a symlinked file (dotfiles) is written where it points
  const target = await realpath(file).catch(() => file);
  const old = await readFile(target, 'utf8').catch(() => null);
  const put = async (text: string) => {
    const tmp = `${target}.heybmo-${process.pid}.tmp`;
    await writeFile(tmp, text);
    await rename(tmp, target);
  };
  await put(content);
  const after = await valid(n, alone);
  if (after) {
    if (old === null) await rm(target, { force: true });
    else await put(old);
    return `niri refused it, put back as it was: ${after}`;
  }
  // niri reloads its config when a file changes; asked too, so the new keys work at once
  await n.run(['msg', 'action', 'load-config-file']).catch(() => {});
  return null;
}

// heybmo.kdl's bind that calls fn (toggle, listen, dictate; talk: the old Super+Space bind)
async function mineOf(n: Niri, fn: string): Promise<Node | undefined> {
  const src = await readFile(fileOf(n), 'utf8').catch(() => '');
  return parseKdl(src)
    .filter((x) => x.name === 'binds')
    .flatMap((x) => x.children)
    .find((b) => b.children.some((a) => a.args.includes('heybmo') && a.args.includes(fn)));
}

async function keysOf(n: Niri): Promise<Keys> {
  const [toggle, listen, dictate] = await Promise.all((Object.keys(FNS) as Fn[]).map((fn) => mineOf(n, fn)));
  return { toggle: toggle?.name ?? null, listen: listen?.name ?? null, dictate: dictate?.name ?? null };
}

export async function state(n: Niri): Promise<ShortcutState> {
  const file = fileOf(n);
  const keys = await keysOf(n);
  const { includes } = await binds(n);
  return {
    combo: keys.toggle,
    listen: keys.listen,
    dictate: keys.dictate,
    included: includes.includes(resolve(file)),
    def: DEFAULT_COMBO,
    file,
  };
}

// a new combo for one of BMO's binds: refused when it is not one, niri already has it, or another of his binds does;
// "" takes a voice key away (the toggle always has one)
export async function setCombo(combo: string, n: Niri, fn: Fn = 'toggle'): Promise<string | null> {
  const keys = await keysOf(n);
  if (combo || fn === 'toggle') {
    const c = await check(combo, n);
    if (c.error) return c.error;
    if (c.clash) return `niri already has ${combo}: ${c.clash.action} (${c.clash.file}).`;
    const twin = (Object.keys(FNS) as Fn[]).find((f) => f !== fn && keys[f] && keyOf(keys[f]) === keyOf(combo));
    if (twin) return `BMO already has ${combo}: ${FNS[twin]}.`;
  }
  return writeChecked(fileOf(n), textOf({ ...keys, [fn]: combo || null }), n, fileOf(n));
}

// heyBMO 0.5 and 0.6 also bound the launcher's key for a push-to-talk, gone since: heybmo.kdl is written again without that bind,
// the toggle kept, at each DMS start (`heybmo --shortcut`). Nothing is written when it is not there. The include line
// in config.kdl stays where it is: it is harmless
export async function dropTalk(n: Niri): Promise<string | null> {
  if (!(await mineOf(n, 'talk'))) return null;
  return writeChecked(fileOf(n), textOf(await keysOf(n)), n, fileOf(n));
}

// the include line at the end of config.kdl, once the user said yes to it
export async function addInclude(n: Niri): Promise<string | null> {
  if ((await state(n)).included) return null;
  const src = await readFile(n.config, 'utf8').catch(() => null);
  if (src === null) return `There is no niri config at ${n.config}.`;
  const end = `${src}${src.endsWith('\n') || !src ? '' : '\n'}${INCLUDE_LINE}\n`;
  // last of all, so after the launcher's bind too
  return writeChecked(n.config, end, n);
}

// the installer's first run: the default, unless the user has a heybmo.kdl already
export async function setDefault(n: Niri): Promise<string | null> {
  const there = await readFile(fileOf(n), 'utf8').then(
    () => true,
    () => false,
  );
  return there ? null : setCombo(DEFAULT_COMBO, n);
}
