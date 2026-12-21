// How much BMO may do without a card (Settings › Approvals), in ~/.config/heybmo/approvals.json (0600). The
// daemon writes it (the settings page, a card's Always allow); the MCP server's tools read it at every call, so a
// change holds at once, whichever AI calls them.
//   level: ask (every command and file read asks), readonly (read-only commands and files run at once, the
//          default), all (everything but admin and private files runs at once)
//   the access categories, each off, ask (a card) or allowed (no card; the chat still shows its row):
//     systemRead: system_info (allowed by default); clipboard (read and write it); notifications (read, send,
//     do-not-disturb); windows (list, focus and move windows, screenshots); notes (the Obsidian vault: reads; its
//     changes show a card whatever it says); music (play an album, a playlist, an artist or a song: play_music);
//     these five ask by default; web (web_search and web_read: the query and the pages leave the PC), off by
//     default; agenda (DMS's calendar: events and tasks, read-only), asks by default
//   allow: the commands the user always allows ("journalctl", "git status"), whatever the level but ask
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const TRUST_LEVELS = ['ask', 'readonly', 'all'] as const;
export type TrustLevel = (typeof TRUST_LEVELS)[number];
export const ACCESS = ['off', 'ask', 'allowed'] as const;
export type Access = (typeof ACCESS)[number];
export const CATEGORIES = {
  systemRead: 'allowed',
  clipboard: 'ask',
  notifications: 'ask',
  windows: 'ask',
  notes: 'ask',
  music: 'ask',
  web: 'off',
  agenda: 'ask',
} as const;
export type Category = keyof typeof CATEGORIES;
export const CATEGORY_KEYS = Object.keys(CATEGORIES) as Category[];
export type Trust = { level: TrustLevel; allow: string[] } & Record<Category, Access>;

export const defaultTrust = (): Trust => ({ level: 'readonly', ...CATEGORIES, allow: [] });

export const trustFile = (): string =>
  join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'heybmo', 'approvals.json');

// Programs a card never offers to always allow: admin, shells and interpreters (they run anything), wrappers that
// run another command, and the ones that destroy data
const NEVER_ALWAYS = new Set([
  'sudo',
  'su',
  'doas',
  'pkexec',
  'run0',
  'sh',
  'bash',
  'zsh',
  'fish',
  'dash',
  'ksh',
  'csh',
  'tcsh',
  'python',
  'python2',
  'python3',
  'perl',
  'ruby',
  'node',
  'nodejs',
  'deno',
  'bun',
  'lua',
  'php',
  'awk',
  'gawk',
  'sed',
  'eval',
  'exec',
  'source',
  '.',
  'env',
  'xargs',
  'nohup',
  'setsid',
  'timeout',
  'nice',
  'ionice',
  'chroot',
  'unshare',
  'nsenter',
  'script',
  'expect',
  'watch',
  'systemd-run',
  'flatpak-spawn',
  'distrobox-enter',
  'toolbox',
  'busybox',
  'rm',
  'rmdir',
  'shred',
  'dd',
  'mkfs',
  'wipefs',
  'fdisk',
  'sfdisk',
  'cfdisk',
  'gdisk',
  'sgdisk',
  'parted',
  'mkswap',
  'truncate',
  'crontab',
  'at',
  'tee',
  'secret-tool',
  'luajit',
  'stdbuf',
  'taskset',
  'chrt',
  'setpriv',
  'capsh',
  'flock',
  'bwrap',
  'firejail',
  'sg',
  'newgrp',
  'runuser',
  'screen',
  'tmux',
  'npx',
  'uvx',
  'gdbus',
  'dbus-send',
  // they run a command they are given: tracers and debuggers, remote shells, sockets, make, editors, archivers
  'strace',
  'ltrace',
  'gdb',
  'valgrind',
  'perf',
  'ssh',
  'sshpass',
  'socat',
  'nc',
  'ncat',
  'netcat',
  'make',
  'vi',
  'vim',
  'nvim',
  'emacs',
  'tar',
  'rsync',
  'zip',
  'parallel',
  'rlwrap',
  'pipx',
]);
// subcommands that run anything
const NEVER_ALWAYS_RULES = new Set([
  'flatpak run',
  'busctl call',
  'uv run',
  'docker run',
  'docker exec',
  'podman run',
  'podman exec',
]);

// in the set, a versioned interpreter (python3.15, perl5.44.0) counted as its interpreter, or a mkfs
export const neverAlways = (prog: string): boolean =>
  NEVER_ALWAYS.has(prog.replace(/^(python|perl|ruby|lua|php|node)[\d.]+$/, '$1')) || /^mkfs/.test(prog);

// A rule is a program, or a program and its subcommand: lowercase words of safe characters
export function ruleOk(rule: unknown): rule is string {
  if (typeof rule !== 'string' || !/^[a-z0-9][a-z0-9._+-]{0,40}( [a-z0-9][a-z0-9._-]{0,40})?$/.test(rule)) return false;
  return !neverAlways(rule.split(' ')[0]) && !NEVER_ALWAYS_RULES.has(rule);
}

// What the file holds, each field checked; a missing or broken file gives the defaults
export function loadTrust(file = trustFile()): Trust {
  const d = defaultTrust();
  let j: Record<string, unknown>;
  try {
    j = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return d;
  }
  const t: Trust = {
    ...d,
    level: TRUST_LEVELS.includes(j.level as TrustLevel) ? (j.level as TrustLevel) : d.level,
    allow: Array.isArray(j.allow) ? [...new Set(j.allow.filter(ruleOk))].slice(0, 200) : [],
  };
  for (const c of CATEGORY_KEYS) if (ACCESS.includes(j[c] as Access)) t[c] = j[c] as Access;
  return t;
}

// Written whole as JSON (a temp file renamed), readable only by the user
export function savePrivate(file: string, data: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
}

export const saveTrust = (t: Trust, file = trustFile()): void => savePrivate(file, t);
