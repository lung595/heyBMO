// Lints and format-checks the plugin's QML with Qt 6's qmllint and qmlformat.
//   node scripts/qml-check.ts          lint, then check the formatting
//   node scripts/qml-check.ts --fix    format the files in place, then lint
//   --format-only / --lint-only        one of the two
//
// The `qs.*` imports are not modules on disk: Quickshell makes them from the running shell's root. So the
// DMS shell (DMS_SHELL_DIR, else the running one, else the installed one) is mirrored into a scratch tree
// with a qmldir per folder, and qmllint gets that tree. Without DMS or Quickshell (CI), the files that
// import them are skipped and listed; the rest is still linted, but for the types those files give it (they cannot
// be resolved there).
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

const repo = join(import.meta.dirname, '..');
const args = process.argv.slice(2);
const fix = args.includes('--fix');
const lint = !args.includes('--format-only');
const format = !args.includes('--lint-only');

function qtTool(name: string): string {
  const env = process.env[name.toUpperCase()];
  if (env) return env;
  const qtBin = process.env.QT_ROOT_DIR ? [join(process.env.QT_ROOT_DIR, 'bin', name)] : [];
  for (const p of [...qtBin, `/usr/lib64/qt6/bin/${name}`, `/usr/lib/qt6/bin/${name}`]) if (existsSync(p)) return p;
  for (const p of [`${name}6`, `${name}-qt6`, name])
    if (spawnSync('sh', ['-c', `command -v ${p}`]).status === 0) return p;
  throw new Error(`Qt 6 ${name} not found (set ${name.toUpperCase()})`);
}

function dmsRoot(): string | null {
  if (process.env.DMS_SHELL_DIR) return process.env.DMS_SHELL_DIR;
  const runtime = process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid?.()}`;
  for (const d of ['dms-shell', 'danklinux-shell']) {
    const dir = join(runtime, d);
    if (!existsSync(dir)) continue;
    const roots = readdirSync(dir).map((n) => join(dir, n));
    const live = roots.find((r) => existsSync(join(r, 'shell.qml')));
    if (live) return live;
  }
  // the UI dms 2.2 runs from (its embedded one, unpacked), before an older packaged tree
  for (const p of [
    join(process.env.HOME ?? '', '.local/share/dms-trial-ui'),
    '/usr/share/quickshell/dms',
    join(process.env.HOME ?? '', '.config/quickshell/dms'),
  ])
    if (existsSync(join(p, 'shell.qml'))) return p;
  return null;
}

// The shell's root as `qs`, one qmldir per folder of QML files
function mirror(root: string): string {
  const tree = mkdtempSync(join(tmpdir(), 'heybmo-qs-'));
  const walk = (dir: string) => {
    const entries = readdirSync(dir, { withFileTypes: true });
    const qmls = entries.filter((e) => e.isFile() && e.name.endsWith('.qml')).map((e) => e.name);
    if (qmls.length) {
      const dst = join(tree, 'qs', relative(root, dir));
      mkdirSync(dst, { recursive: true });
      const lines = qmls.map((q) => {
        symlinkSync(join(dir, q), join(dst, q));
        const singleton = /^\s*pragma Singleton/m.test(readFileSync(join(dir, q), 'utf8').slice(0, 2000));
        return `${singleton ? 'singleton ' : ''}${q.slice(0, -4)} 1.0 ${q}`;
      });
      writeFileSync(join(dst, 'qmldir'), `${lines.join('\n')}\n`);
    }
    for (const e of entries) if (e.isDirectory()) walk(join(dir, e.name));
  };
  walk(root);
  return tree;
}

const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '*.qml'], {
  cwd: repo,
  encoding: 'utf8',
})
  .split('\n')
  .filter((f) => f && existsSync(join(repo, f)));
let failed = false;

if (fix && format) execFileSync(qtTool('qmlformat'), ['-i', ...files], { cwd: repo, stdio: 'inherit' });

if (lint) {
  const qmllint = qtTool('qmllint');
  const root = dmsRoot();
  const hasQuickshell = ['/usr/lib64/qt6/qml/Quickshell', '/usr/lib/qt6/qml/Quickshell'].some(existsSync);
  const needs = (f: string) => readFileSync(join(repo, f), 'utf8');
  const skipped = files.filter(
    (f) => (!root && /^import qs\./m.test(needs(f))) || (!hasQuickshell && /^import Quickshell/m.test(needs(f))),
  );
  // the QML tests' stand-ins for DMS and Quickshell are not linted against the real ones
  const linted = files.filter((f) => !skipped.includes(f) && !f.startsWith('test/qml/stubs/'));
  const tree = root ? mirror(root) : null;
  try {
    // absolute paths: given a relative one, qmllint misses the singletons its folder's qmldir declares
    const r = spawnSync(
      qmllint,
      [
        ...(tree ? ['-I', tree] : []),
        ...(skipped.length ? ['--import', 'disable', '--unresolved-type', 'disable'] : []),
        ...['--max-warnings', '0'],
        ...linted.map((f) => join(repo, f)),
      ],
      {
        cwd: repo,
        encoding: 'utf8',
      },
    );
    const out = (r.stdout + r.stderr).trim();
    if (out) console.log(out);
    if (r.status !== 0) failed = true;
    console.log(`qmllint: ${linted.length} files${r.status === 0 ? ', no warning' : ', warnings'}`);
    if (skipped.length) console.log(`qmllint: skipped (no DMS or Quickshell here): ${skipped.join(', ')}`);
  } finally {
    if (tree) rmSync(tree, { recursive: true, force: true });
  }
}

if (format && !fix) {
  const qmlformat = qtTool('qmlformat');
  const off = files.filter((f) => {
    const text = readFileSync(join(repo, f), 'utf8');
    return execFileSync(qmlformat, [f], { cwd: repo, encoding: 'utf8', maxBuffer: 64 << 20 }) !== text;
  });
  if (off.length) {
    console.log(`qmlformat: not formatted (npm run fmt): ${off.join(', ')}`);
    failed = true;
  } else console.log(`qmlformat: ${files.length} files formatted`);
}

if (failed) process.exit(1);
