// heyBMO's shortcut in niri (shared/shortcut.ts) on a fake niri config: the binds of the config and its includes
// (comments, slashdash, nested includes), the clash that names niri's other action, the apps' note, the combos
// refused, the atomic write read back, niri validate's refusal put back as it was (a file that was there and one that
// was not), a config already broken left alone, the include line added, a symlinked file, the first run's default;
// and the same with the real niri validate when niri is installed (its reload never asked).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  addInclude,
  binds,
  check,
  dropTalk,
  INCLUDE_LINE,
  type Niri,
  parseKdl,
  type Run,
  setCombo,
  setDefault,
  state,
} from '../../shared/shortcut.ts';
import { startDaemon } from './fakes.ts';

const CONFIG = `// the user's niri config
input {
    keyboard {
        xkb {
            layout "fr"
        }
    }
}
include "parts/binds.kdl"
/- include "parts/never.kdl"
/* a block /* nested */ comment
binds { Mod+Z { quit; } }
*/
include optional=true "heybmo.kdl"
`;
const PARTS = `binds {
    Mod+A hotkey-overlay-title="Control Center" { spawn "dms" "ipc" "call" "control-center" "toggle"; }
    Ctrl+Alt+Delete { spawn "sh" "-c" r#"dms ipc call "processlist" toggle"#; }
    /-Mod+Q { close-window; }
    Mod+Shift+E { quit skip-confirmation=true; }
}
`;

// a fake niri: validate refuses a file that binds an unknown key (Bogus), like niri does; every call is kept
function fakeNiri(dir: string): Niri & { calls: string[][] } {
  const calls: string[][] = [];
  const run: Run = async (args) => {
    calls.push(args);
    if (args[0] !== 'validate') return { code: 0, out: '' };
    const files = [args[2], ...(await binds({ config: args[2], run })).includes];
    for (const f of files) {
      const src = await readFile(f, 'utf8').catch(() => '');
      if (/Bogus/.test(src))
        return {
          code: 1,
          out: `Error:   × error loading config\n  ├─▶ invalid keybind\n  ╰─▶ invalid key: Bogus\n   ╭─[${f.slice(dir.length + 1)}:2:5]\n`,
        };
    }
    return { code: 0, out: 'config is valid' };
  };
  return { config: join(dir, 'config.kdl'), run, calls };
}
async function desk(config = CONFIG, mine?: string) {
  const dir = await mkdtemp(join(tmpdir(), 'bmo-niri-'));
  await mkdir(join(dir, 'parts'));
  await writeFile(join(dir, 'config.kdl'), config);
  await writeFile(join(dir, 'parts', 'binds.kdl'), PARTS);
  await writeFile(join(dir, 'parts', 'never.kdl'), 'binds { Mod+N { quit; } }\n');
  if (mine !== undefined) await writeFile(join(dir, 'heybmo.kdl'), mine);
  return { dir, n: fakeNiri(dir) };
}
const MINE =
  'binds {\n    Mod+Shift+B hotkey-overlay-title="heyBMO: Toggle" { spawn "dms" "ipc" "call" "heybmo" "toggle"; }\n}\n';

test('the binds of the config and its includes, comments and slashdash skipped', async () => {
  const { dir, n } = await desk(CONFIG, MINE);
  const b = await binds(n);
  assert.deepEqual(
    b.binds.map((x) => x.combo),
    ['Mod+A', 'Ctrl+Alt+Delete', 'Mod+Shift+E', 'Mod+Shift+B'],
  );
  assert.equal(b.binds[0].action, 'Control Center');
  assert.equal(b.binds[1].action, 'spawn sh -c dms ipc call "processlist" toggle');
  assert.deepEqual(b.includes, [join(dir, 'parts', 'binds.kdl'), join(dir, 'heybmo.kdl')]);
  assert.deepEqual(await state(n), {
    combo: 'Mod+Shift+B',
    listen: null,
    dictate: null,
    included: true,
    def: 'Super+Shift+B',
    file: join(dir, 'heybmo.kdl'),
  });
  // KDL 2's raw strings and a node over two lines
  assert.deepEqual(parseKdl('a #"x"y"# \\\n  b=1 { c; }')[0], {
    name: 'a',
    args: ['x"y'],
    props: { b: '1' },
    children: [{ name: 'c', args: [], props: {}, children: [] }],
  });
});

test("a combo niri has is a clash that names its action; the apps' shortcuts are a note; the others are refused", async () => {
  const { n } = await desk(CONFIG, MINE);
  // Mod is Super, the case and the order of the modifiers do not count
  assert.deepEqual(await check('Super+a', n), {
    combo: 'Super+a',
    clash: { action: 'Control Center', file: 'parts/binds.kdl' },
    apps: [],
  });
  assert.equal((await check('Alt+Ctrl+Delete', n)).clash?.action, 'spawn sh -c dms ipc call "processlist" toggle');
  // BMO's own bind is not a clash; a slashdashed one is not a bind
  assert.deepEqual(await check('Mod+Shift+B', n), { combo: 'Mod+Shift+B', apps: [] });
  assert.equal((await check('Mod+Q', n)).clash, undefined);
  assert.deepEqual((await check('Ctrl+Shift+B', n)).apps, [
    "Firefox and LibreWolf's bookmarks toolbar",
    "Chrome's bookmarks bar",
    "VS Code's build task",
  ]);
  assert.match((await check('Ctrl+J', n)).apps.join(), /most apps/);
  assert.match((await check('B', n)).error ?? '', /Ctrl, Alt or Super/);
  assert.match((await check('Shift+B', n)).error ?? '', /Ctrl, Alt or Super/);
  assert.equal((await check('F9', n)).error, undefined);
  for (const bad of ['Ctrl+Shift+B"; spawn "rm"', 'Hyper+B', 'Ctrl+', ''])
    assert.match((await check(bad, n)).error ?? '', /not a shortcut/, bad);
});

test('a new combo: written atomically, checked, niri asked to reload, read back', async () => {
  const { dir, n } = await desk(CONFIG, MINE);
  assert.equal(await setCombo('Ctrl+Shift+B', n), null);
  const text = await readFile(join(dir, 'heybmo.kdl'), 'utf8');
  assert.match(
    text,
    /^\s+Ctrl\+Shift\+B hotkey-overlay-title="heyBMO: Toggle" \{ spawn "dms" "ipc" "call" "heybmo" "toggle"; \}$/m,
  );
  assert.equal((await state(n)).combo, 'Ctrl+Shift+B');
  assert.deepEqual(
    n.calls.map((c) => c.join(' ')),
    [
      `validate -c ${n.config}`,
      `validate -c ${n.config}`,
      `validate -c ${join(dir, 'heybmo.kdl')}`,
      'msg action load-config-file',
    ],
  );
  assert.deepEqual((await readdir(dir)).sort(), ['config.kdl', 'heybmo.kdl', 'parts']);
  // a clash is refused before anything is written
  assert.match((await setCombo('Mod+A', n)) ?? '', /niri already has Mod\+A: Control Center \(parts\/binds\.kdl\)/);
  assert.equal(await readFile(join(dir, 'heybmo.kdl'), 'utf8'), text);
});

test("niri validate's refusal puts the file back as it was, or takes away the one that was not there", async () => {
  const { dir, n } = await desk(CONFIG, MINE);
  assert.equal(
    await setCombo('Ctrl+Shift+Bogus', n),
    'niri refused it, put back as it was: invalid key: Bogus (heybmo.kdl)',
  );
  assert.equal(await readFile(join(dir, 'heybmo.kdl'), 'utf8'), MINE);
  assert.ok(!n.calls.some((c) => c[0] === 'msg'), 'no reload after a refusal');
  assert.deepEqual((await readdir(dir)).sort(), ['config.kdl', 'heybmo.kdl', 'parts']);
  const none = await desk();
  assert.match((await setCombo('Ctrl+Shift+Bogus', none.n)) ?? '', /put back as it was/);
  assert.deepEqual((await readdir(none.dir)).sort(), ['config.kdl', 'parts']);
});

test('a config already broken is left alone', async () => {
  const { dir, n } = await desk(`${CONFIG}binds { Ctrl+Bogus { quit; } }\n`, MINE);
  assert.match(
    (await setCombo('Ctrl+Shift+B', n)) ?? '',
    /^niri's config has an error already, BMO left it alone: invalid key: Bogus/,
  );
  assert.equal(await readFile(join(dir, 'heybmo.kdl'), 'utf8'), MINE);
});

test('the include line: missing, then added at the end of config.kdl (once), checked like the rest', async () => {
  const bare = 'input { }\n// include optional=true "heybmo.kdl"\n';
  const { dir, n } = await desk(bare, MINE);
  assert.equal((await state(n)).included, false);
  assert.equal(await addInclude(n), null);
  assert.equal(await readFile(join(dir, 'config.kdl'), 'utf8'), `${bare}${INCLUDE_LINE}\n`);
  assert.equal((await state(n)).included, true);
  assert.equal(await addInclude(n), null);
  assert.equal(await readFile(join(dir, 'config.kdl'), 'utf8'), `${bare}${INCLUDE_LINE}\n`);
  // a heybmo.kdl niri refuses: config.kdl put back as it was
  const bad = await desk('input { }', 'binds { Ctrl+Bogus { quit; } }\n');
  assert.match((await addInclude(bad.n)) ?? '', /put back as it was: invalid key: Bogus/);
  assert.equal(await readFile(join(bad.dir, 'config.kdl'), 'utf8'), 'input { }');
});

test('a symlinked heybmo.kdl is written where it points; the first run writes the default only when there is none', async () => {
  const { dir, n } = await desk(CONFIG);
  await mkdir(join(dir, 'dots'));
  await writeFile(join(dir, 'dots', 'heybmo.kdl'), MINE);
  await symlink(join(dir, 'dots', 'heybmo.kdl'), join(dir, 'heybmo.kdl'));
  assert.equal(await setCombo('Ctrl+Alt+B', n), null);
  assert.ok((await lstat(join(dir, 'heybmo.kdl'))).isSymbolicLink());
  assert.match(await readFile(join(dir, 'dots', 'heybmo.kdl'), 'utf8'), /Ctrl\+Alt\+B/);
  assert.equal(await setDefault(n), null);
  assert.equal((await state(n)).combo, 'Ctrl+Alt+B');
  const fresh = await desk();
  assert.equal(await setDefault(fresh.n), null);
  assert.equal((await state(fresh.n)).combo, 'Super+Shift+B');
});

// heyBMO 0.5 and 0.6 wrote a Super+Space bind next to the toggle: dropped at DMS's start, the toggle and its combo kept
test('the old Super+Space bind is dropped from heybmo.kdl once, the toggle kept, config.kdl left alone', async () => {
  const OLD = `// heyBMO\nbinds {\n    Mod+Shift+B { spawn "dms" "ipc" "call" "heybmo" "toggle"; }\n    Mod+Space repeat=false { spawn "dms" "ipc" "call" "heybmo" "talk"; }\n}\n`;
  const config = `include optional=true "dms/binds.kdl"\n${INCLUDE_LINE}\n`;
  const { dir, n } = await desk(config, OLD);
  assert.equal(await dropTalk(n), null);
  const text = await readFile(join(dir, 'heybmo.kdl'), 'utf8');
  assert.match(text, /^\s+Mod\+Shift\+B hotkey-overlay-title="heyBMO: Toggle"/m);
  assert.doesNotMatch(text, /Space|talk/);
  assert.equal(await readFile(join(dir, 'config.kdl'), 'utf8'), config);
  assert.equal((await state(n)).combo, 'Mod+Shift+B');
  // nothing left to drop: nothing written, niri not asked
  const calls = n.calls.length;
  assert.equal(await dropTalk(n), null);
  assert.equal(n.calls.length, calls);
  assert.equal(await readFile(join(dir, 'heybmo.kdl'), 'utf8'), text);
});

test('the voice keys: each its own bind, never one of BMO\'s others, taken away with "", kept when the old bind goes', async () => {
  const { dir, n } = await desk(CONFIG, MINE);
  assert.equal(await setCombo('Ctrl+Alt+B', n, 'listen'), null);
  assert.equal(await setCombo('Ctrl+Alt+D', n, 'dictate'), null);
  const text = await readFile(join(dir, 'heybmo.kdl'), 'utf8');
  assert.match(
    text,
    /^\s+Ctrl\+Alt\+B hotkey-overlay-title="heyBMO: Talk to BMO" \{ spawn "dms" "ipc" "call" "heybmo" "listen"; \}$/m,
  );
  assert.match(
    text,
    /^\s+Ctrl\+Alt\+D hotkey-overlay-title="heyBMO: Dictate anywhere" \{ spawn "dms" "ipc" "call" "heybmo" "dictate"; \}$/m,
  );
  assert.deepEqual(
    { ...(await state(n)), file: '' },
    {
      combo: 'Mod+Shift+B',
      listen: 'Ctrl+Alt+B',
      dictate: 'Ctrl+Alt+D',
      included: true,
      def: 'Super+Shift+B',
      file: '',
    },
  );
  // one of his other binds, in any spelling: refused, nothing written
  assert.equal(await setCombo('Alt+Ctrl+b', n, 'dictate'), 'BMO already has Alt+Ctrl+b: Talk to BMO.');
  assert.equal(await setCombo('Super+Shift+B', n, 'listen'), 'BMO already has Super+Shift+B: Toggle.');
  assert.equal(await readFile(join(dir, 'heybmo.kdl'), 'utf8'), text);
  // the same key again for itself is no clash
  assert.equal(await setCombo('Ctrl+Alt+B', n, 'listen'), null);
  // "" takes a voice key away; the toggle never goes
  assert.equal(await setCombo('', n, 'listen'), null);
  assert.equal((await state(n)).listen, null);
  assert.match((await setCombo('', n)) ?? '', /not a shortcut/);
  assert.equal((await state(n)).combo, 'Mod+Shift+B');
  // the old Super+Space bind dropped: the voice keys stay
  await writeFile(
    join(dir, 'heybmo.kdl'),
    (await readFile(join(dir, 'heybmo.kdl'), 'utf8')).replace(
      'binds {',
      'binds {\n    Mod+Space { spawn "dms" "ipc" "call" "heybmo" "talk"; }',
    ),
  );
  assert.equal(await dropTalk(n), null);
  assert.equal((await state(n)).dictate, 'Ctrl+Alt+D');
  assert.doesNotMatch(await readFile(join(dir, 'heybmo.kdl'), 'utf8'), /Space/);
});

const realNiri = (() => {
  try {
    execFileSync('niri', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();
test("niri's own validate: a key it does not know is put back, Ctrl+Shift+B passes", { skip: !realNiri }, async () => {
  const { dir } = await desk(CONFIG, MINE);
  const run: Run = (args) =>
    args[0] === 'msg'
      ? Promise.resolve({ code: 0, out: '' })
      : new Promise((done) => {
          try {
            done({ code: 0, out: execFileSync('niri', args, { encoding: 'utf8', stdio: 'pipe' }) });
          } catch (e) {
            const x = e as { status: number; stdout: string; stderr: string };
            done({ code: x.status ?? 1, out: `${x.stdout}${x.stderr}` });
          }
        });
  const n = { config: join(dir, 'config.kdl'), run };
  assert.match((await setCombo('Ctrl+Shift+Bogus', n)) ?? '', /put back as it was: .*Bogus/);
  assert.equal(await readFile(join(dir, 'heybmo.kdl'), 'utf8'), MINE);
  assert.equal(await setCombo('Ctrl+Shift+B', n), null);
  assert.equal((await state(n)).combo, 'Ctrl+Shift+B');
});

test('in the daemon: what niri has and a check go to the page that asked, a change to every page', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bmo-p-'));
  const niriDir = join(dir, 'config', 'niri');
  await mkdir(join(niriDir, 'parts'), { recursive: true });
  await writeFile(join(niriDir, 'config.kdl'), CONFIG);
  await writeFile(join(niriDir, 'parts', 'binds.kdl'), PARTS);
  await writeFile(join(niriDir, 'heybmo.kdl'), MINE);
  await mkdir(join(dir, 'bin'));
  await writeFile(join(dir, 'bin', 'niri'), '#!/bin/sh\necho "$@" >> "$(dirname "$0")/niri.log"\n');
  await chmod(join(dir, 'bin', 'niri'), 0o755);
  const d = await startDaemon({ dir });
  try {
    const a = await d.client();
    const b = await d.client();
    a.send({ type: 'shortcut', action: 'get' });
    assert.deepEqual(await a.next('shortcut'), {
      type: 'shortcut',
      combo: 'Mod+Shift+B',
      listen: null,
      dictate: null,
      included: true,
      def: 'Super+Shift+B',
      file: join(niriDir, 'heybmo.kdl'),
    });
    a.send({ type: 'shortcut', action: 'check', combo: 'Mod+A' });
    assert.deepEqual((await a.next('shortcut')).check.clash, { action: 'Control Center', file: 'parts/binds.kdl' });
    a.send({ type: 'shortcut', action: 'set', combo: 'Mod+A' });
    assert.match((await a.next('shortcut')).error, /niri already has Mod\+A/);
    a.send({ type: 'shortcut', action: 'set', combo: 'Ctrl+Shift+B' });
    assert.equal((await a.next('shortcut')).combo, 'Ctrl+Shift+B');
    const seen = await b.next('shortcut');
    assert.equal(seen.combo, 'Ctrl+Shift+B');
    assert.equal(seen.error, undefined);
    assert.equal(b.evs.filter((e) => e.type === 'shortcut').length, 1, 'the other page sees the change only');
    // a voice key by its fn: the toggle stays
    a.send({ type: 'shortcut', action: 'set', combo: 'Ctrl+Alt+D', fn: 'dictate' });
    const voiced = await a.next('shortcut');
    assert.deepEqual([voiced.combo, voiced.dictate], ['Ctrl+Shift+B', 'Ctrl+Alt+D']);
    assert.match(await readFile(join(niriDir, 'heybmo.kdl'), 'utf8'), /Ctrl\+Shift\+B hotkey-overlay-title/);
    assert.match(await readFile(join(dir, 'bin', 'niri.log'), 'utf8'), /^msg action load-config-file$/m);
    a.end();
    b.end();
  } finally {
    await d.stop();
  }
});
