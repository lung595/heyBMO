// What an update changed, for install_updates' answer: the packages and the Flatpak apps read before and after and
// compared (dnf's own output is long and can be cut before its table), and what failed, read from the error lines.
// Then DMS's plugins, the way DMS updates them.
import { readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { type Run, run } from '../run.ts';

// kept: a plugin with an update that was left alone, its folder holding changes of the user's
export type Result = 'updated' | 'installed' | 'removed' | 'failed' | 'kept';
export type Change = { name: string; from: string; to: string; result: Result };

// name and version, one per line; an app's version, else its commit (runtimes have none)
const RPM = ['-qa', '--qf', '%{NAME}\t%{VERSION}-%{RELEASE}\n'];
const APPS = ['list', '--columns=application,branch,version,active'];

// name -> version; a name installed more than once (the kernels) keeps them all, sorted
export function versions(text: string, flatpak = false): Map<string, string> {
  const all = new Map<string, string[]>();
  for (const line of text.split('\n')) {
    const f = line.trim().split('\t');
    if (f.length < 2 || !f[0]) continue;
    const [name, ver] = flatpak
      ? [f[1] && f[1] !== 'stable' ? `${f[0]} ${f[1]}` : f[0], f[2] || (f[3] ?? '').slice(0, 7)]
      : [f[0], f[1]];
    all.set(name, [...(all.get(name) ?? []), ver]);
  }
  return new Map([...all].map(([n, v]) => [n, v.sort().join(', ')]));
}

export async function snapshot(): Promise<{ rpm: Map<string, string>; apps: Map<string, string> }> {
  const [rpm, apps] = await Promise.all([
    run('rpm', RPM, { timeout: 30000 }),
    run('flatpak', APPS, { timeout: 30000 }),
  ]);
  return { rpm: versions(rpm.code === 0 ? rpm.out : ''), apps: versions(apps.code === 0 ? apps.out : '', true) };
}

export function diff(before: Map<string, string>, after: Map<string, string>): Change[] {
  const out: Change[] = [];
  for (const [name, to] of after) {
    const from = before.get(name);
    if (from === undefined) out.push({ name, from: '', to, result: 'installed' });
    else if (from !== to) out.push({ name, from, to, result: 'updated' });
  }
  for (const [name, from] of before) if (!after.has(name)) out.push({ name, from, to: '', result: 'removed' });
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

// dnf's transaction table ("Upgrading:" then " name arch version repo size"): what a failed transaction did not do
export function dnfPlanned(out: string, installed: Map<string, string>): Change[] {
  const rows: Change[] = [];
  let inside = false;
  for (const line of out.split('\n')) {
    if (
      /^(Upgrading|Installing|Installing dependencies|Installing weak dependencies|Downgrading|Reinstalling):$/.test(
        line,
      )
    )
      inside = true;
    else if (/^\S/.test(line)) inside = false;
    const m = inside ? /^ (\S+)\s+\S+\s+(\S+)\s+\S+/.exec(line) : null;
    if (m) rows.push({ name: m[1], from: installed.get(m[1]) ?? '', to: m[2], result: 'failed' });
  }
  return rows;
}

// flatpak's "Error: Failed to update app/org.foo.Bar/x86_64/stable: why" lines
export function flatpakFailed(out: string, installed: Map<string, string>): Change[] {
  return [...out.matchAll(/(?:Error|Warning): Failed to (?:update|install) (\S+?):? /g)].map((m) => {
    const name = m[1].includes('/') ? m[1].split('/')[1] : m[1];
    return { name, from: installed.get(name) ?? '', to: '', result: 'failed' };
  });
}

// DMS's plugins, updated by DMS itself (`dms plugins update`: its registry, a git pull, and a fresh clone in place of
// the folder when the pull fails), one by one: only those `--check` says have an update, and never one whose folder
// holds changes not committed or commits not pushed, which that clone would lose: those are kept, and listed
export const pluginsDir = () => join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'dms', 'plugins');

// "Update available for plugin: Name (ID: id)", or "…: id" for one out of the registry
export const pendingPlugins = (out: string): { name: string; id: string }[] =>
  [...out.matchAll(/^Update available for plugin: (.+?)(?: \(ID: (\S+)\))?$/gm)].map((m) => ({
    name: m[1],
    id: m[2] ?? m[1],
  }));

// the folder of a plugin: the one whose plugin.json has that id, else the folder of that name
function folderOf(id: string, dir: string): string {
  for (const f of readdirSync(dir, { withFileTypes: true })) {
    if (!f.isDirectory() && !f.isSymbolicLink()) continue;
    try {
      if (JSON.parse(readFileSync(join(dir, f.name, 'plugin.json'), 'utf8')).id === id) return join(dir, f.name);
    } catch {}
  }
  return join(dir, id);
}

// what the folder holds of the user's that an update could lose: '' for nothing. A branch with no upstream or no
// branch at all cannot be pulled either, so DMS would clone over it
async function localWork(folder: string): Promise<string> {
  const r = await run('git', ['-C', folder, 'status', '--porcelain', '--branch', '--untracked-files=all']);
  if (r.code) return 'not a git folder DMS can pull';
  const [branch, ...files] = r.out.split('\n');
  if (files.some(Boolean)) return 'changes not committed';
  if (/\[ahead \d+/.test(branch)) return 'commits not pushed';
  if (!branch.includes('...')) return 'a local branch with no upstream';
  return (await run('git', ['-C', folder, 'stash', 'list'])).out ? 'stashed changes' : '';
}

// the plugin's version from its manifest, else its commit
async function versionOf(folder: string): Promise<string> {
  try {
    const v = JSON.parse(readFileSync(join(folder, 'plugin.json'), 'utf8')).version;
    if (typeof v === 'string' && v) return v;
  } catch {}
  const r = await run('git', ['-C', folder, 'rev-parse', '--short', 'HEAD']);
  return r.code ? '' : r.out;
}

export async function updatePlugins(dir = pluginsDir()): Promise<{ run: Run; changes: Change[] }> {
  const check = await run('dms', ['plugins', 'update', '--all', '--check'], { timeout: 120000 });
  if (check.code) return { run: check, changes: [] };
  const changes: Change[] = [];
  const lines: string[] = [];
  let code = 0;
  for (const p of pendingPlugins(check.out)) {
    const folder = folderOf(p.id, dir);
    const from = await versionOf(folder);
    const why = await localWork(folder);
    if (why) {
      lines.push(`${p.name}: kept, ${why}`);
      changes.push({ name: `${p.name} (plugin)`, from, to: '', result: 'kept' });
      continue;
    }
    const r = await run('dms', ['plugins', 'update', p.id], { timeout: 120000 });
    code ||= r.code;
    lines.push(`${p.name}: ${r.code ? `failed: ${r.out.split('\n').pop()}` : 'updated'}`);
    changes.push({
      name: `${p.name} (plugin)`,
      from,
      to: r.code ? '' : await versionOf(folder),
      result: r.code ? 'failed' : 'updated',
    });
  }
  return { run: { code, out: lines.join('\n') || 'all up to date' }, changes };
}

// The lines install_updates' answer ends with: one per change, tab-separated (quick.ts reads them back)
export const changeLines = (all: Change[]): string =>
  all.length
    ? `changes:\n${all.map((c) => [c.name, c.from, c.to, c.result].map((f) => f.replace(/\s+/g, ' ')).join('\t')).join('\n')}`
    : 'changes: none';
