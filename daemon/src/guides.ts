// The PC guides (shared/guides.ts says what they are), made here from what is on disk: at the daemon's start and when
// a plugin is installed, updated or removed (the plugins folder and each plugin's folder are watched). Each source has a
// fingerprint (a plugin: its plugin.json version, its READMEs and docs, its IPC sources; DMS: its IPC sources; a
// command: its --help): an unchanged one is not read again. Per plugin, the README's or the docs' IPC lines (examples
// with their # comment) come first, the comments above each function of its IpcHandler fill what they leave out. A
// plugin with targets but no IPC section and no comments, whose doc says more, gets a model's summary of its doc: at
// most one model call per refresh, every such plugin in it. Never a secret (masked), never a path of the user's beyond ~.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { type FSWatcher, readFileSync, watch } from 'node:fs';
import { mkdir, readdir, readFile, realpath, rename, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { maskSecrets } from '../../mcp/src/safety/mask.ts';
import { exec } from '../../shared/exec.ts';
import {
  argsOf,
  bareGuide,
  type CommandGuide,
  type Guides,
  guidesFile,
  type IpcFn,
  isRead,
  isTimer,
  parseIpcShow,
  readGuides,
  type TargetGuide,
  TIMER_FALLBACK,
} from '../../shared/guides.ts';
import { claudeEnv } from './session.ts';

// A model that summarises a doc (one call); null when none could
export type Summarise = (prompt: string) => Promise<string | null>;

// A command's output, '' when it fails or is missing (tests give a fake)
export type Run = (cmd: string, args: string[]) => Promise<string>;
export const run: Run = async (cmd, args) => {
  const r = await exec(cmd, args, { timeout: 5000, maxBuffer: 4 << 20 });
  return r.error ? '' : r.out;
};

export const pluginsDir = (): string => join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'dms/plugins');
// DMS's plugin settings: each plugin's enabled flag, as Settings › Plugins and `plugins enable` write it
export const pluginSettingsFile = (): string =>
  join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'dms/plugin_settings.json');

// DMS's own QML: DMS_SHELL_DIR (dms's own override; set, it is the only place), the user's copy, the package's
export async function shellDir(): Promise<string | null> {
  const env = process.env.DMS_SHELL_DIR;
  const places =
    env !== undefined
      ? [env]
      : [
          join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'quickshell/dms'),
          '/usr/share/quickshell/dms',
          '/usr/local/share/quickshell/dms',
          '/etc/xdg/quickshell/dms',
        ];
  for (const d of places) if (d && (await stat(join(d, 'shell.qml')).catch(() => null))) return d;
  return null;
}

// How much is read and kept: a doc file, the doc a model summarises, the commands' help
const DOC_MAX = 256 << 10;
const SUMMARY_IN = 6000;
const HELP_MAX = 2500;
const ABOUT_MAX = 90;
// BMO's own target: he has his own tools for his body and his window
const SKIP_TARGETS = ['heybmo'];
const SKIP_DIRS = /^(\.|node_modules$|tests?$|out$|dist$|build$|PLUGINS$)/;

const sha = (parts: string[]) => {
  const h = createHash('sha1');
  for (const p of parts) h.update(p).update('\0');
  return h.digest('hex').slice(0, 16);
};
// a path or text as it may be kept: secrets masked, home as ~
export const clean = (s: string, home = homedir()): string =>
  maskSecrets(s)
    .split(home)
    .join('~')
    .replace(/\/home\/[^/\s]+/g, '~');
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
export const read = (p: string): Promise<string> => readFile(p, 'utf8').catch(() => '');

// ── The QML sources ──

// The index of the brace closing the one at open, past strings and comments
function closing(src: string, open: number): number {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') i = src.indexOf('\n', i) < 0 ? src.length : src.indexOf('\n', i);
    else if (c === '/' && src[i + 1] === '*')
      i = src.indexOf('*/', i + 2) < 0 ? src.length : src.indexOf('*/', i + 2) + 1;
    else if (c === '"' || c === "'" || c === '`') {
      for (i++; i < src.length && src[i] !== c; i++) if (src[i] === '\\') i++;
    } else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i;
  }
  return src.length;
}

// The // lines right above a position (none across a blank line)
function commentAbove(src: string, at: number): string {
  const lines = src.slice(0, at).split('\n');
  lines.pop();
  const out: string[] = [];
  while (lines.length && /^\s*\/\//.test(lines.at(-1) ?? ''))
    out.unshift((lines.pop() ?? '').replace(/^\s*\/\/\s?/, '').trim());
  return out.join(' ').trim();
}

// The text a return gives: its string literals (a template's ${…} and a joined value as …)
function literals(expr: string): string[] {
  return (
    [
      ...expr
        .replace(/(["'])\s*\+\s*[^"'`+;]+?\s*\+\s*\1/g, '…')
        .matchAll(/"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g),
    ]
      .map((m) => (m[1] ?? m[2] ?? m[3] ?? '').replace(/\$\{[^}]*\}/g, '…').trim())
      // a translation key ("ipc.noTimer") is not what the user reads
      .filter((s) => s.length > 1 && !/^\w+(\.\w+)+$/.test(s) && /\p{L}/u.test(s.replace(/\\./g, '')))
  );
}

export type Handler = { target: string; fns: (IpcFn & { comment: string })[] };

// Each IpcHandler of a QML file with a literal target: its functions, the comment above each, what each returns
export function qmlHandlers(src: string): Handler[] {
  const out: Handler[] = [];
  for (const m of src.matchAll(/\bIpcHandler\s*\{/g)) {
    const open = (m.index ?? 0) + m[0].length - 1;
    const end = closing(src, open);
    const body = src.slice(open + 1, end);
    // the handler's own properties and functions, at its first level
    let depth = 0;
    const top: string[] = [];
    let last = 0;
    for (let i = 0; i < body.length; i++) {
      if (body[i] === '{') {
        if (depth === 0) top.push(body.slice(last, i + 1));
        depth++;
      } else if (body[i] === '}') {
        depth--;
        if (depth === 0) last = i;
      }
    }
    top.push(body.slice(last));
    const target = top.join('').match(/^\s*target:\s*"([^"]+)"/m)?.[1];
    if (!target) continue;
    const fns: Handler['fns'] = [];
    for (const f of body.matchAll(/function\s+(\w+)\s*\(([^)]*)\)\s*(?::\s*(\w+))?\s*\{/g)) {
      const at = f.index ?? 0;
      // only the handler's own functions (depth 0 inside it)
      let d = 0;
      for (let i = 0; i < at; i++) d += body[i] === '{' ? 1 : body[i] === '}' ? -1 : 0;
      if (d !== 0) continue;
      const fOpen = at + f[0].length - 1;
      const fBody = body.slice(fOpen, closing(body, fOpen) + 1);
      // a literal inside an object or a list (a JSON answer's keys) is not an answer
      const answers = [...fBody.matchAll(/\breturn\s+([^;\n]+)/g)].flatMap((r) =>
        literals(r[1].replace(/\{[^}]*\}|\[[^\]]*\]/g, '')),
      );
      fns.push({
        name: f[1],
        args: argsOf(f[2]),
        ret: f[3] ?? 'void',
        comment: commentAbove(body, at),
        answers: [...new Set(answers)].slice(0, 4),
      });
    }
    out.push({ target, fns });
  }
  return out;
}

// ── The docs ──

export type DocCall = { target: string; fn: string; example: string; doc: string };

// The `dms ipc call <target> <function> [args]` a doc shows: a code line (its # comment is the doc), a backticked
// one in a sentence or a table row (the next cell is the doc). Scripts (pipes, &&) are not examples.
export function docCalls(md: string): DocCall[] {
  const out: DocCall[] = [];
  const CALL = /dms ipc call\s+([\w.-]+)\s+(\w+)((?:\s+(?:"[^"]*"|'[^']*'|(?!#)[^\s`|;&<>]+))*)/;
  for (const line of md.split('\n')) {
    if (!line.includes('dms ipc call')) continue;
    const code = line.match(new RegExp(`^\\s*(?:\\$\\s*)?${CALL.source}\\s*(?:#\\s*(.*))?$`));
    if (code) {
      out.push({ target: code[1], fn: code[2], example: `${code[2]}${code[3]}`.trim(), doc: (code[4] ?? '').trim() });
      continue;
    }
    for (const b of line.matchAll(/`([^`]*dms ipc call[^`]*)`/g)) {
      const c = b[1].match(new RegExp(`^${CALL.source}\\s*$`));
      if (!c) continue;
      const cells = line.trim().startsWith('|') ? line.split('|').map((x) => x.trim()) : [];
      const i = cells.findIndex((x) => x.includes(b[0]));
      const doc = i >= 0 ? (cells.slice(i + 1).find(Boolean) ?? '') : '';
      out.push({ target: c[1], fn: c[2], example: `${c[2]}${c[3]}`.trim(), doc: doc.replace(/`/g, '') });
    }
  }
  return out;
}

// The files under dir (realpath'd), depth-first, each folder's entries sorted; skip: folders to leave out
async function walk(dir: string, keep: (name: string) => boolean, depth = 6, max = 400): Promise<string[]> {
  const out: string[] = [];
  const go = async (d: string, left: number) => {
    if (out.length >= max) return;
    const items = await readdir(d, { withFileTypes: true }).catch(() => []);
    for (const e of items.sort((a, b) => a.name.localeCompare(b.name))) {
      const p = join(d, e.name);
      if (e.isDirectory() && left > 0 && !SKIP_DIRS.test(e.name)) await go(p, left - 1);
      else if (e.isFile() && keep(e.name) && out.length < max) out.push(p);
    }
  };
  await go(dir, depth);
  return out;
}

// A plugin's or DMS's sources for the guides: its doc files and the QML files holding an IpcHandler
async function sourcesOf(
  dir: string,
  docs: boolean,
  max = 600,
): Promise<{ docs: [string, string][]; qml: [string, string][] }> {
  const docFiles = docs
    ? [
        ...(await walk(dir, (n) => /^readme(\.[\w-]+)?\.md$/i.test(n), 0)),
        ...(await walk(join(dir, 'docs'), (n) => n.endsWith('.md'), 2, 20)),
      ]
    : [];
  const qmlFiles = await walk(dir, (n) => n.endsWith('.qml'), 6, max);
  const docsRead = await Promise.all(
    docFiles.map(async (f) => [f, (await read(f)).slice(0, DOC_MAX)] as [string, string]),
  );
  const qml: [string, string][] = [];
  for (const f of qmlFiles) {
    const t = await read(f);
    if (t.includes('IpcHandler')) qml.push([f, t]);
  }
  return { docs: docsRead, qml };
}

// The guides of one source's handlers, from its doc's calls and its comments
function guidesOf(
  handlers: Handler[],
  calls: DocCall[],
  head: { title: string; about: string; plugin?: string },
  live: Record<string, IpcFn[]> | null,
): TargetGuide[] {
  const out: TargetGuide[] = [];
  for (const h of handlers) {
    if (SKIP_TARGETS.includes(h.target) || out.some((g) => g.target === h.target)) continue;
    const mine = calls.filter((c) => c.target === h.target);
    const shown = live?.[h.target];
    // the source's order (the doc's author's), `dms ipc show`'s signatures when DMS answered
    const order = [
      ...h.fns.map((f) => shown?.find((x) => x.name === f.name) ?? (shown ? null : f)),
      ...(shown ?? []).filter((x) => !h.fns.some((f) => f.name === x.name)),
    ].filter((x): x is IpcFn => !!x);
    const fns: IpcFn[] = order.map((sf) => {
      const src = h.fns.find((x) => x.name === sf.name);
      const said = mine.filter((c) => c.fn === sf.name);
      // a comment that is itself a call line is an example (and its → text a doc)
      const fromComment = src?.comment ? docCalls(src.comment.replace(/\s*(?:→|->)\s*/, ' # '))[0] : undefined;
      const doc = said.find((c) => c.doc)?.doc || (fromComment ? fromComment.doc : src?.comment) || '';
      // a bare name says nothing the signature does not
      const examples = [
        ...new Set([...said.map((c) => c.example), ...(fromComment ? [fromComment.example] : [])]),
      ].filter((e) => e !== sf.name);
      return {
        name: sf.name,
        // `dms ipc show` types every argument; the source when DMS did not answer
        args: sf.args,
        ret: sf.ret,
        ...(doc ? { doc: cut(doc, 200) } : {}),
        ...(examples.length ? { example: examples.slice(0, 2).join(', ') } : {}),
        ...(src?.answers?.length ? { answers: src.answers } : {}),
      };
    });
    const documented = fns.filter((f) => f.doc).length;
    const fails = [
      ...new Set(
        fns
          .filter((f) => !isRead(f.name))
          .flatMap((f) => f.answers ?? [])
          // DMS's own codes say it with underscores (PLUGIN_NOT_FOUND: …)
          .filter((a) =>
            /^(no|not|nothing|none|unable|cannot|can't|failed|error|invalid|unknown)\b|\b(not found|not available|not supported|unavailable|must be|nothing to|failed)\b/i.test(
              a.replace(/_/g, ' '),
            ),
          ),
      ),
    ].slice(0, 8);
    const reads = fns.filter((f) => isRead(f.name) && !f.args.length).map((f) => f.name);
    const verify =
      reads.find((n) => n === 'status') ??
      reads.find((n) => n === 'list') ??
      reads.find((n) => /^get/.test(n)) ??
      reads.find((n) => /Status$/.test(n)) ??
      reads[0];
    out.push({
      target: h.target,
      title: head.title,
      about: cut(clean(head.about), ABOUT_MAX),
      ...(head.plugin ? { plugin: head.plugin } : {}),
      fns: fns.map((f) => ({
        ...f,
        ...(f.doc ? { doc: clean(f.doc) } : {}),
        ...(f.example ? { example: clean(f.example) } : {}),
      })),
      fails,
      ...(verify ? { verify } : {}),
      live: live ? !!shown : null,
      from: documented ? 'doc' : 'none',
    });
  }
  return out;
}

// The first sentence of a plugin's description
const firstSentence = (s: string) => (s.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? s).trim();

// One plugin: its fingerprint and, when it changed, its guides
async function pluginSource(
  dir: string,
  live: Record<string, IpcFn[]> | null,
): Promise<{ id: string; fp: string; targets: () => TargetGuide[]; docText: string } | null> {
  const manifest = await read(join(dir, 'plugin.json'));
  if (!manifest) return null;
  let p: { id?: string; name?: string; version?: string; description?: string };
  try {
    p = JSON.parse(manifest);
  } catch {
    return null;
  }
  const { docs, qml } = await sourcesOf(dir, true);
  if (!qml.length) return null;
  const id = p.id || dir.split('/').pop() || 'plugin';
  const fp = sha([
    p.version ?? '',
    ...docs.flatMap(([f, t]) => [f.slice(dir.length), t]),
    ...qml.flatMap(([f, t]) => [f.slice(dir.length), t]),
  ]);
  const title = `${p.name || id}${p.version ? ` ${p.version}` : ''} (DMS plugin ${id})`;
  const said = firstSentence(p.description ?? '');
  const named = p.name && p.name !== id ? p.name : '';
  const about = named && said ? `${named}: ${said}` : named || said;
  const calls = docs.flatMap(([, t]) => docCalls(t));
  const docText = docs.map(([, t]) => t).join('\n\n');
  return {
    id,
    fp,
    docText,
    targets: () =>
      guidesOf(
        qml.flatMap(([, t]) => qmlHandlers(t)),
        calls,
        { title, about, plugin: id },
        live,
      ),
  };
}

// ── The system commands ──

// The lines of a --help that name commands (indented, a name then two spaces), without options
export function helpCommands(text: string): string {
  return (
    text
      .split('\n')
      .filter(
        (l) => /^\s{1,6}[a-z][\w-]*(\[[^\]]*\])?(\s+[^-\s][^\n]*)?$/.test(l) || /^\S.*:$/.test(l) || /^Usage/i.test(l),
      )
      .map((l) => l.replace(/\s{2,}/g, '  ').trimEnd())
      // a heading with nothing under it goes
      .filter((l, i, all) => !/:$/.test(l) || (all[i + 1] !== undefined && /^\s/.test(all[i + 1])))
      .join('\n')
      .trim()
  );
}

// each with the help lines it is read from (some write their help on stderr); named as they are typed, so none is
// taken for a DMS target (DMS has a niri target)
const COMMANDS: [name: string, helps: string[]][] = [
  ['niri msg', ['niri msg --help', 'niri msg action --help']],
  ['playerctl', ['playerctl --help']],
  ['nmcli', ['nmcli --help']],
  ['wpctl', ['wpctl --help']],
];

// ── Building them ──

export type Built = { guides: Guides; summarised: number };

export async function buildGuides(
  o: {
    run?: Run;
    plugins?: string;
    shell?: string | null;
    summarise?: Summarise | null;
    previous?: Guides | null;
  } = {},
): Promise<Built> {
  const r = o.run ?? run;
  const prev = o.previous === undefined ? readGuides() : o.previous;
  const live0 = parseIpcShow(await r('dms', ['ipc', 'show']));
  const live = Object.keys(live0).length ? live0 : null;
  const sources: Guides['sources'] = {};
  const targets: Record<string, TargetGuide> = {};
  // the plugins whose doc a model will summarise
  const unclear: { key: string; docText: string; guides: TargetGuide[] }[] = [];
  const keep = (key: string, fp: string, make: () => TargetGuide[], docText = '') => {
    const old = prev?.sources[key];
    const list = old?.fp === fp ? old.targets : make();
    // the running state is read now, whatever the cache
    const fresh = list.map((g) => ({ ...g, live: live ? !!live[g.target] : null }));
    sources[key] = { fp, targets: fresh };
    for (const g of fresh) targets[g.target] ??= g;
    if (old?.fp !== fp && docText.trim() && fresh.some((g) => g.from === 'none'))
      unclear.push({ key, docText, guides: fresh });
  };
  // DMS's own targets first: a plugin never takes theirs
  const shell = o.shell === undefined ? await shellDir() : o.shell;
  if (shell) {
    // DMS has some 1700 QML files
    const { qml } = await sourcesOf(shell, false, 4000);
    const version = (await r('dms', ['version'])).match(/\d+\.\d+(\.\d+)?/)?.[0] ?? '';
    const fp = sha([version, ...qml.flatMap(([f, t]) => [f.slice(shell.length), t])]);
    keep('dms', fp, () =>
      guidesOf(
        qml.flatMap(([, t]) => qmlHandlers(t)),
        [],
        { title: `DMS${version ? ` ${version}` : ''}`, about: '' },
        live,
      ),
    );
  }
  const root = o.plugins ?? pluginsDir();
  for (const e of (await readdir(root).catch(() => [] as string[])).sort()) {
    if (e.startsWith('.')) continue;
    const dir = await realpath(join(root, e)).catch(() => '');
    if (!dir || !(await stat(dir).catch(() => null))?.isDirectory()) continue;
    const p = await pluginSource(dir, live);
    if (p) keep(`plugin:${p.id}`, p.fp, p.targets, p.docText);
  }
  // a target DMS shows that no source explained (a plugin elsewhere, DMS's source not found): its functions by name
  for (const [t, fns] of Object.entries(live ?? {}))
    if (!targets[t] && !SKIP_TARGETS.includes(t)) targets[t] = bareGuide(t, fns, 'DMS IPC');
  // one model call for every plugin whose doc has no IPC section
  let summarised = 0;
  if (unclear.length && o.summarise !== null) {
    const said = await (o.summarise ?? claudeSummary)(summaryPrompt(unclear)).catch(() => null);
    if (said) {
      summarised = 1;
      for (const u of unclear) for (const g of u.guides) applySummary(g, said);
    }
    // nothing came: the next refresh tries again
    else for (const u of unclear) sources[u.key].fp = '';
  }
  const commands: Record<string, CommandGuide> = {};
  for (const [name, helps] of COMMANDS) {
    const texts = await Promise.all(helps.map((h) => r('sh', ['-c', `${h} 2>&1`])));
    if (!texts[0].trim() || /command not found|No such file/i.test(texts[0])) continue;
    const fp = sha(texts);
    const old = prev?.sources[`cmd:${name}`];
    const guide =
      old?.fp === fp && old.commands?.[0]
        ? old.commands[0]
        : { name, text: cut(clean(texts.map(helpCommands).join('\n\n')), HELP_MAX) };
    sources[`cmd:${name}`] = { fp, targets: [], commands: [guide] };
    commands[name] = guide;
  }
  return { guides: { v: 1, dms: !!live, targets, commands, sources }, summarised };
}

// The doc a model reads, per target, and the lines it writes back
function summaryPrompt(unclear: { docText: string; guides: TargetGuide[] }[]): string {
  const parts = unclear.map(
    (u) =>
      `## Targets ${u.guides.map((g) => `${g.target} (functions: ${g.fns.map((f) => f.name).join(', ')})`).join('; ')}\n${cut(clean(u.docText), SUMMARY_IN)}`,
  );
  return [
    'Below are the docs of DMS plugins whose IPC functions are not documented one by one.',
    'For each target and function the doc explains, write one line: target.function: what it does and what its arguments mean, in at most 20 words, only from the doc.',
    'Skip a function the doc does not explain. No other text.',
    '',
    ...parts,
  ].join('\n');
}

function applySummary(g: TargetGuide, said: string): void {
  for (const m of said.matchAll(/^\W*([\w.-]+)\.(\w+)\s*:\s*(.+)$/gm)) {
    if (m[1] !== g.target) continue;
    const f = g.fns.find((x) => x.name === m[2]);
    if (f && !f.doc) f.doc = cut(clean(m[3].trim()), 200);
  }
  if (g.fns.some((f) => f.doc)) g.from = 'summary';
}

// The light model of the subscription, once, no tools, no session (claude CLI); null when it is not there or fails.
// shortcut: the claude CLI only, an API-only setup gets no summary (its guides list the functions by name).
const claudeSummary: Summarise = (prompt) =>
  new Promise((done) => {
    const p = execFile(
      'claude',
      [
        '-p',
        '--model',
        'claude-haiku-5-5',
        '--output-format',
        'text',
        '--setting-sources',
        '',
        '--tools',
        '',
        '--no-session-persistence',
        '--strict-mcp-config',
      ],
      { timeout: 120000, maxBuffer: 1 << 20, env: claudeEnv() },
      (e, out) => done(e ? null : out),
    );
    p.stdin?.on('error', () => {}); // EPIPE: it ended without reading the prompt
    p.stdin?.end(prompt);
  });

// Made again and written when something changed; resolves to what was written
export async function refreshGuides(o: Parameters<typeof buildGuides>[0] & { file?: string } = {}): Promise<Built> {
  const file = o.file ?? guidesFile();
  const built = await buildGuides({ ...o, previous: o.previous === undefined ? readGuides(file) : o.previous });
  const text = JSON.stringify(built.guides);
  if ((await read(file)) !== text) {
    await mkdir(join(file, '..'), { recursive: true });
    await writeFile(`${file}.tmp`, text);
    await rename(`${file}.tmp`, file);
  }
  return built;
}

// The plugins folder and each plugin's own folder watched: an install, an update or a removal makes them again once
// things settle. Returns a stop.
export function watchPlugins(again: () => Promise<unknown>, root = pluginsDir(), settle = 3000): () => void {
  let watchers: FSWatcher[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  // the new watchers made before the old ones are closed: a change while the folders are read again is not missed
  const arm = async () => {
    if (stopped) return;
    const dirs = [root];
    for (const e of await readdir(root).catch(() => [] as string[]))
      if (!e.startsWith('.')) dirs.push(await realpath(join(root, e)).catch(() => join(root, e)));
    const made: FSWatcher[] = [];
    for (const d of dirs)
      try {
        const w = watch(d, () => changed());
        w.on('error', () => {});
        w.unref();
        made.push(w);
      } catch {}
    for (const w of stopped ? made : watchers) w.close();
    if (!stopped) watchers = made;
  };
  const changed = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      again()
        .catch((e) => console.error(`bmo: guides not made: ${e?.message}`))
        .finally(() => arm());
    }, settle);
    timer.unref?.();
  };
  void arm();
  return () => {
    stopped = true;
    clearTimeout(timer);
    for (const w of watchers) w.close();
  };
}

// A plugin turned back on in DMS's settings, whose folder does not change: its enabled flag in DMS's plugin settings
// watched, and again() only when it goes from off to on, once the writes settle. Any other change there (another
// plugin, another setting, on to on) does nothing. Returns a stop.
export function watchTurnedOn(
  again: () => Promise<unknown>,
  id: string,
  file = pluginSettingsFile(),
  settle = 3000,
): () => void {
  // null: being written (not JSON yet), read again at the next write; no file: off
  const enabled = (): boolean | null => {
    let text: string;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      return false;
    }
    try {
      return JSON.parse(text)?.[id]?.enabled === true;
    } catch {
      return null;
    }
  };
  let last = enabled();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const changed = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const on = enabled();
      if (on === null) return;
      const flipped = on && last === false;
      last = on;
      if (flipped) again().catch((e) => console.error(`bmo: guides not made: ${e?.message}`));
    }, settle);
    timer.unref?.();
  };
  // its folder: DMS writes the file anew (a rename), which a watch on the file itself would lose
  let w: FSWatcher | undefined;
  try {
    w = watch(dirname(file), (_, name) => {
      if (!name || name === basename(file)) changed();
    });
    w.on('error', () => {});
    w.unref();
  } catch {}
  return () => {
    clearTimeout(timer);
    w?.close();
  };
}

// ── In the prompt ──

const PROMPT_MAX = 3600;
// A target that only opens and closes a panel: one line for all of them
const PANEL = /^(open|close|toggle|show|hide|focus|reveal)\w*$/;
// The targets BMO's own tools cover (volume, media_control, screen, notifications, clipboard, power_profile,
// screenshot, pc_power's lock): named on one line, so he takes his tools first and the access categories hold
const OWN = [
  'audio',
  'mic',
  'mpris',
  'brightness',
  'night',
  'notifications',
  'clipboard',
  'powerprofile',
  'screenshot',
  'lock',
];

// The targets, one line each, for the prompt (cut to PROMPT_MAX); '' with no guides. The plugins first: they are
// what the user added, and what the model knows least.
export function promptLines(g: Guides | null): string {
  if (!g || !Object.keys(g.targets).length) return '';
  const all = Object.values(g.targets).filter((t) => t.live !== false);
  // a plugin none of whose targets runs is off (a plugin's spare target, like a dev one, is just not listed)
  const off = [
    ...new Set(
      Object.values(g.targets)
        .filter((t) => t.plugin && t.live === false)
        .map((t) => t.plugin as string),
    ),
  ].filter((p) => !all.some((t) => t.plugin === p));
  const own = all.filter((t) => !t.plugin && OWN.includes(t.target));
  const panels = all.filter((t) => !own.includes(t) && t.fns.length && t.fns.every((f) => PANEL.test(f.name)));
  const rest = all
    .filter((t) => !own.includes(t) && !panels.includes(t))
    .sort((a, b) => (a.plugin ? 0 : 1) - (b.plugin ? 0 : 1));
  const names = (t: TargetGuide) => {
    const n = t.fns.map((f) => f.name);
    return n.length > 7 ? `${n.slice(0, 7).join(', ')}…` : n.join(', ');
  };
  const lines = [
    ...rest.map((t) => `- ${t.target}${t.plugin && t.about ? ` (${cut(t.about, 60)})` : ''}: ${names(t)}`),
    panels.length ? `- Panels to open, close or toggle: ${panels.map((t) => t.target).join(', ')}` : '',
    own.length ? `- Also there, but your own tools do it better: ${own.map((t) => t.target).join(', ')}` : '',
    off.length ? `- Installed but off: ${off.join(', ')}; dms_ipc plugins enable <id> turns one on (ask first)` : '',
    "- A plugin of DMS's registry that is not here: dms_ipc plugins install <id> (a card asks; dms plugins browse lists them)",
    all.some(isTimer) ? '' : TIMER_FALLBACK,
    Object.keys(g.commands).length
      ? `- Command guides (dms_ipc with the command as target, then run it with run_shell): ${Object.keys(g.commands).join(', ')}`
      : '',
  ].filter(Boolean);
  const head = g.dms ? '' : '(DMS was not running when BMO woke up: these come from its files.)\n';
  return cut(head + lines.join('\n'), PROMPT_MAX);
}
