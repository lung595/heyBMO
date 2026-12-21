// Self-check: starts the server over stdio and over HTTP and calls its tools.

import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const here = import.meta.dirname;
const textOf = (r: any) => r.content.map((c: any) => c.text).join('');

// a fake desktop: niri, dms, the clipboard and notify-send log what they are asked (bin/log) and answer the same
// with or without a compositor; nothing touches the user's windows, clipboard or notifications
const execFileP = promisify(execFile);

const FAKES: Record<string, string> = {
  niri: `case "$*" in
  "msg --json windows") echo '[{"id":1,"app_id":"a","title":"t","workspace_id":1,"is_focused":true}]' ;;
  "msg --json workspaces") echo '[{"id":1,"idx":1,"name":null,"output":"DP-2","is_active":true,"is_focused":true}]' ;;
  *screenshot-window*) prev=; for a; do [ "$prev" = --path ] && printf PNGDATA > "$a"; prev=$a; done ;;
esac`,
  dms: `case "$*" in
  "plugins update --all --check") printf 'Update available for plugin: Clean One (ID: clean)\\nUpdate available for plugin: Dirty One (ID: dirty)\\nUpdate available for plugin: ahead\\nUpdate available for plugin: local\\n\\nFound 4 plugin(s) with available updates.\\n' ;;
  "plugins update clean") sed -i 's/"1.0"/"1.1"/' "$XDG_CONFIG_HOME/dms/plugins/clean/plugin.json"; echo 'Plugin updated successfully: Clean One' ;;
  *getDoNotDisturb*) echo true ;;
  *getSettings*) echo '[{"key":"voice","label":"Speak replies","section":"Voice","value":"dictation","choices":{"off":"Off","dictation":"When I dictate","always":"Always"}},{"key":"miniKinds","label":"Notifications","section":"Bar & Island","value":"messages,email","choices":{"messages":"Messages","email":"E-mails","screenshots":"Screenshots"},"many":true}]' ;;
  *setSetting*) echo ok ;;
  *setModel*) echo ok ;;
  *screenshot*--json*) echo '{"mode":"full","path":"/home/u/Images/Screenshots/shot.png","width":1920}' ;;
  screenshot*) printf JPEGDATA ;;
esac`,
  'wl-paste': `case "$*" in
  --list-types) echo text/plain ;;
  *) printf 'token = ghp_abcdefghijklmnopqrstuvwxyz0123456789' ;;
esac`,
  'wl-copy': 'cat > "$(dirname "$0")/copied"',
  'notify-send': ':',
  // an app keeps gtk-launch's output open while it runs
  'gtk-launch': 'sleep 30 &',
  nmcli: `case "$*" in
  *' device') echo 'wlan0:wifi:connected' ;;
esac`,
  'xdg-open': ':',
  // the password dialog: BMO_PKEXEC_CLOSED closes it, else the fake runs the fake dnf
  pkexec: '[ -n "$BMO_PKEXEC_CLOSED" ] && exit 126; exec "$@"',
  dnf: `case "$*" in
  upgrade*) echo 'Complete!' ;;
  needs-restarting*) echo 'Reboot is required to fully utilize these updates.'; exit 1 ;;
esac`,
  // before the upgrade (no "dnf upgrade" in the log yet) and after it
  rpm: `if grep -q '^dnf upgrade' "$(dirname "$0")/log"; then printf 'kernel\\t6.2-1\\nbash\\t5.3-1\\n'; else printf 'kernel\\t6.1-1\\nbash\\t5.3-1\\n'; fi`,
  flatpak: `case "$*" in
  list*) printf 'org.mozilla.firefox\\tstable\\t146.0\\tabc1234def\\n' ;;
  *) echo 'Nothing to do.' ;;
esac`,
  // logs only: the PC never sleeps, restarts or shuts down in a test
  systemctl: ':',
};
async function fakeBin() {
  const dir = await mkdtemp(join(tmpdir(), 'bmo-bin-'));
  for (const [name, body] of Object.entries(FAKES)) {
    await writeFile(join(dir, name), `#!/bin/sh\necho "${name} $*" >> "$(dirname "$0")/log"\n${body}\n`);
    await chmod(join(dir, name), 0o755);
  }
  return dir;
}
const logOf = async (bin: string) => (await readFile(join(bin, 'log'), 'utf8').catch(() => '')).trim().split('\n');

// its own config (Settings › Approvals), cache and socket folder: a command that runs without a card never reaches
// the user's daemon, and the user's approvals never change a test
async function stdioDesk(confirm: string, config?: object, extra: Record<string, string> = {}) {
  const c = new Client({ name: 'test', version: '0' });
  const dir = await mkdtemp(join(tmpdir(), 'bmo-cfg-'));
  // Obsidian's vault list, empty: the user's vault never reaches a test
  await mkdir(join(dir, 'obsidian'), { recursive: true });
  await writeFile(join(dir, 'obsidian', 'obsidian.json'), '{"vaults":{}}');
  if (config) {
    await mkdir(join(dir, 'heybmo'), { recursive: true });
    await writeFile(join(dir, 'heybmo', 'approvals.json'), JSON.stringify(config));
  }
  const bin = await fakeBin();
  const env = {
    ...process.env,
    BMO_CONFIRM: confirm,
    XDG_CONFIG_HOME: dir,
    XDG_RUNTIME_DIR: dir,
    XDG_CACHE_HOME: dir,
    // his knowledge (memories) and skills folders: the user's never reach a test
    XDG_DATA_HOME: dir,
    // Claude Code's folder, where BMO borrows two skills: the user's never reaches a test
    CLAUDE_CONFIG_DIR: dir,
    PATH: bin + ':' + process.env.PATH,
    // niri's config is the one under XDG_CONFIG_HOME, never the user's
    NIRI_CONFIG: '',
    ...extra,
  };
  await c.connect(
    new StdioClientTransport({ command: process.execPath, args: [join(here, '../src/main.ts')], env: env as any }),
  );
  return { c, dir, bin };
}
const stdioClient = async (confirm: string, config?: object) => (await stdioDesk(confirm, config)).c;

test('list_apps: a desktop file the user hid hides the system copy of the same name', async () => {
  const home = await mkdtemp(join(tmpdir(), 'bmo-apps-'));
  const user = join(home, '.local/share/applications');
  const sys = join(home, 'sys/applications');
  await mkdir(user, { recursive: true });
  await mkdir(sys, { recursive: true });
  const entry = (name: string, more = '') => `[Desktop Entry]\nType=Application\nName=${name}\n${more}`;
  await writeFile(join(user, 'bmo-test-hidden.desktop'), entry('Hidden one', 'Hidden=true\n'));
  await writeFile(join(sys, 'bmo-test-hidden.desktop'), entry('Hidden one'));
  await writeFile(join(sys, 'bmo-test-shown.desktop'), entry('Shown one'));
  const { c, bin } = await stdioDesk('no', undefined, { HOME: home, XDG_DATA_DIRS: join(home, 'sys') });
  try {
    const listed = textOf(await c.callTool({ name: 'list_apps', arguments: { query: 'bmo-test' } }));
    assert.equal(listed, 'bmo-test-shown\tShown one');
    // open_app answers once the app is launched, not when it ends
    const t0 = Date.now();
    assert.equal(textOf(await c.callTool({ name: 'open_app', arguments: { id: 'bmo-test-shown' } })), 'ok');
    assert.ok(Date.now() - t0 < 5000, `took ${Date.now() - t0} ms`);
    assert.ok((await logOf(bin)).includes('gtk-launch bmo-test-shown'));
  } finally {
    await c.close();
  }
});

test('open_path: a folder by its name in either language, a file; a program asks first', async () => {
  const home = await mkdtemp(join(tmpdir(), 'bmo-home-'));
  const { c, dir, bin } = await stdioDesk('no', undefined, { HOME: home });
  try {
    const dl = join(home, 'Téléchargements');
    await mkdir(dl);
    await writeFile(join(dir, 'user-dirs.dirs'), 'XDG_DOWNLOAD_DIR="$HOME/Téléchargements"\n');
    for (const path of ['Téléchargements', 'telechargements', 'downloads', '~/Téléchargements/'])
      assert.equal(textOf(await c.callTool({ name: 'open_path', arguments: { path } })), 'ok');
    await writeFile(join(dl, 'facture.pdf'), '');
    assert.equal(textOf(await c.callTool({ name: 'open_path', arguments: { path: join(dl, 'facture.pdf') } })), 'ok');
    // a program or a launcher could run: the card says no here
    await writeFile(join(dl, 'run.sh'), 'echo hi');
    await chmod(join(dl, 'run.sh'), 0o755);
    await writeFile(join(dl, 'x.desktop'), '[Desktop Entry]');
    for (const f of ['run.sh', 'x.desktop'])
      assert.match(textOf(await c.callTool({ name: 'open_path', arguments: { path: join(dl, f) } })), /Denied/);
    const missing = await c.callTool({ name: 'open_path', arguments: { path: 'Nowhere' } });
    assert.equal(missing.isError, true);
    assert.match(textOf(missing), /no such file or folder/);
    assert.deepEqual(await logOf(bin), [...Array(4).fill('xdg-open ' + dl), 'xdg-open ' + join(dl, 'facture.pdf')]);
  } finally {
    await c.close();
  }
});

test('stdio: tools, safe calls, confirmation gate', async () => {
  const c = await stdioClient('no');
  try {
    const names = (await c.listTools()).tools.map((t) => t.name).sort();
    assert.deepEqual(names, [
      'agenda',
      'audio_output',
      'bluetooth',
      'bmo_act',
      'bmo_settings',
      'bmo_sing',
      'clipboard',
      'close_window',
      'dms_ipc',
      'focus_window',
      'install_updates',
      'list_apps',
      'list_windows',
      'load_skill',
      'media_control',
      'memory',
      'move_window',
      'notes',
      'notifications',
      'open_app',
      'open_path',
      'pc_power',
      'play_music',
      'power_profile',
      'read_file',
      'run_shell',
      'screen',
      'screenshot',
      'show_widget',
      'system_info',
      'volume',
      'weather',
      'web_read',
      'web_search',
      'wifi',
      'write_file',
    ]);
    // windows asks by default: the card says no here
    assert.match(textOf(await c.callTool({ name: 'list_windows', arguments: {} })), /Denied/);
    const shell = await c.callTool({ name: 'run_shell', arguments: { command: 'touch nothing', why: 'test' } });
    assert.equal(shell.isError, true);
    assert.match(textOf(shell), /Denied/);
    // read-only: no card, and what comes back is masked
    const read = await c.callTool({
      name: 'run_shell',
      arguments: { command: "echo 'token = ghp_abcdefghijklmnopqrstuvwxyz0123456789'", why: 'test' },
    });
    assert.equal(textOf(read), 'token = [masked: GitHub token]');
    const f = join(await mkdtemp(join(tmpdir(), 'bmo-')), 'notes.txt');
    await writeFile(f, 'salut');
    assert.equal(textOf(await c.callTool({ name: 'read_file', arguments: { path: f } })), 'salut');
    // a file that never ends is read only as far as the model gets
    assert.match(textOf(await c.callTool({ name: 'read_file', arguments: { path: '/dev/zero' } })), /\[… cut\]$/);
    await writeFile(join(f, '..', '.env'), 'A=1');
    assert.match(textOf(await c.callTool({ name: 'read_file', arguments: { path: join(f, '..', '.env') } })), /Denied/);
    assert.match(
      textOf(await c.callTool({ name: 'system_info', arguments: { parts: ['os', 'memory'] } })),
      /^os: .*\nmemory: RAM/,
    );
    assert.match(
      textOf(await c.callTool({ name: 'open_app', arguments: { id: 'nope-not-an-app' } })),
      /unknown app id/,
    );
  } finally {
    await c.close();
  }
});

test('power_profile status: the battery as system_info reads it, then the profile', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bmo-sys-'));
  const { c } = await stdioDesk('no', undefined, { BMO_SYS_ROOT: root });
  try {
    const r = textOf(await c.callTool({ name: 'power_profile', arguments: { action: 'status' } }));
    assert.match(r, /^battery: no PC battery\nprofile: /);
  } finally {
    await c.close();
  }
});

test('screenshot save: kept for the user as a file, not handed to the model', async () => {
  const { c, bin } = await stdioDesk('no', { level: 'readonly', windows: 'allowed', allow: [] });
  try {
    const r: any = await c.callTool({ name: 'screenshot', arguments: { target: 'screen', save: true } });
    assert.equal(r.content.length, 1);
    assert.equal(textOf(r), 'Saved: /home/u/Images/Screenshots/shot.png (and copied to the clipboard)');
    const w: any = await c.callTool({ name: 'screenshot', arguments: { target: 'window', save: true } });
    assert.match(textOf(w), /^Saved: /);
    assert.deepEqual(await logOf(bin), ['dms screenshot full --json', 'dms screenshot window --json']);
  } finally {
    await c.close();
  }
});

test('pc_power: lock at once; sleep, restart and shut down ask first', async () => {
  const no = await stdioDesk('no');
  try {
    assert.equal(textOf(await no.c.callTool({ name: 'pc_power', arguments: { action: 'lock' } })), 'ok');
    for (const action of ['suspend', 'reboot', 'shutdown'])
      assert.match(textOf(await no.c.callTool({ name: 'pc_power', arguments: { action } })), /Denied/);
    const log = (await logOf(no.bin)).join('\n');
    assert.match(log, /^dms ipc call lock lock$/m);
    assert.doesNotMatch(log, /systemctl/);
  } finally {
    await no.c.close();
  }
  const yes = await stdioDesk('yes');
  try {
    for (const action of ['suspend', 'reboot', 'shutdown'])
      assert.equal(textOf(await yes.c.callTool({ name: 'pc_power', arguments: { action } })), 'ok');
    assert.deepEqual(await logOf(yes.bin), ['systemctl suspend', 'systemctl reboot', 'systemctl poweroff']);
  } finally {
    await yes.c.close();
  }
});

// DMS's plugins folder: four git repos with an update each; one clean, one with a file changed, one with a commit
// not pushed, one on a branch with no upstream
async function pluginRepos(dir: string) {
  const git = (cwd: string, ...a: string[]) =>
    execFileP('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...a], { cwd });
  await mkdir(dir, { recursive: true });
  for (const id of ['clean', 'dirty', 'ahead']) {
    const p = join(dir, id);
    await git(dir, 'init', '-q', '--bare', `../${id}.git`);
    await git(dir, 'clone', '-q', `../${id}.git`, id);
    await writeFile(join(p, 'plugin.json'), JSON.stringify({ id, version: '1.0' }));
    await git(p, 'add', '.');
    await git(p, 'commit', '-qm', 'one');
    await git(p, 'push', '-q', '-u', 'origin', 'HEAD');
    if (id !== 'clean') await writeFile(join(p, 'mine.qml'), 'Item {}');
  }
  await git(join(dir, 'ahead'), 'add', '.');
  await git(join(dir, 'ahead'), 'commit', '-qm', 'mine');
  const local = join(dir, 'local');
  await mkdir(local);
  await git(local, 'init', '-q');
  await writeFile(join(local, 'plugin.json'), JSON.stringify({ id: 'local', version: '1.0' }));
  await git(local, 'add', '.');
  await git(local, 'commit', '-qm', 'mine only');
}

test('install_updates: one card, dnf as admin then Flatpak, and whether to restart', async () => {
  const no = await stdioDesk('no');
  try {
    assert.match(textOf(await no.c.callTool({ name: 'install_updates', arguments: {} })), /Denied/);
    assert.deepEqual(await logOf(no.bin), ['']);
  } finally {
    await no.c.close();
  }
  const yes = await stdioDesk('yes');
  try {
    // what system_info kept is stale once updates are installed
    const kept = join(yes.dir, 'heybmo', 'updates.json');
    await mkdir(join(kept, '..'), { recursive: true });
    await writeFile(kept, JSON.stringify({ at: Date.now(), text: 'dnf 3' }));
    await pluginRepos(join(yes.dir, 'dms', 'plugins'));
    const r: any = await yes.c.callTool({ name: 'install_updates', arguments: {} });
    assert.equal(r.isError, false);
    assert.match(textOf(r), /^system packages: done\n.*Complete!/s);
    assert.match(textOf(r), /Flatpak apps: done\n.*Nothing to do\./s);
    assert.match(textOf(r), /restart needed: yes/);
    // the plugins: the clean one updated by DMS, the two holding the user's work kept and said why
    assert.match(
      textOf(r),
      /DMS plugins: done\nClean One: updated\nDirty One: kept, changes not committed\nahead: kept, commits not pushed\nlocal: kept, a local branch with no upstream/,
    );
    assert.match(
      textOf(r),
      /\nchanges:\nkernel\t6\.1-1\t6\.2-1\tupdated\nClean One \(plugin\)\t1\.0\t1\.1\tupdated\nDirty One \(plugin\)\t1\.0\t\tkept\nahead \(plugin\)\t1\.0\t\tkept\nlocal \(plugin\)\t1\.0\t\tkept$/,
    );
    // rpm and flatpak list: read before and after, at once
    assert.deepEqual(
      (await logOf(yes.bin)).filter((l) => l && !/^(rpm|flatpak list)/.test(l)),
      [
        'pkexec dnf upgrade --refresh -y',
        'dnf upgrade --refresh -y',
        'flatpak update -y --noninteractive',
        'dms plugins update --all --check',
        'dms plugins update clean',
        'dnf needs-restarting -r',
      ],
    );
    await assert.rejects(stat(kept));
  } finally {
    await yes.c.close();
  }
  const closed = await stdioDesk('yes', undefined, { BMO_PKEXEC_CLOSED: '1' });
  try {
    const r: any = await closed.c.callTool({ name: 'install_updates', arguments: {} });
    assert.equal(r.isError, true);
    assert.match(textOf(r), /password dialog was closed: nothing was installed/);
    assert.deepEqual(
      (await logOf(closed.bin)).filter((l) => l && !/^(rpm|flatpak list)/.test(l)),
      ['pkexec dnf upgrade --refresh -y'],
    );
  } finally {
    await closed.c.close();
  }
});

test('Wi-Fi off and disconnect ask first: a no leaves the network alone', async () => {
  const { c, bin } = await stdioDesk('no');
  try {
    for (const action of ['off', 'disconnect'])
      assert.match(textOf(await c.callTool({ name: 'wifi', arguments: { action } })), /Denied/);
    const log = (await logOf(bin)).join('\n');
    assert.doesNotMatch(log, /radio wifi off|device disconnect/);
  } finally {
    await c.close();
  }
});

test('no answer is not a no: a daemon gone mid-card, a notification nobody clicked', async () => {
  // no daemon: notify-send's fake prints neither yes nor no
  const { c, dir } = await stdioDesk('');
  try {
    const r: any = await c.callTool({ name: 'wifi', arguments: { action: 'off' } });
    assert.equal(r.isError, true);
    assert.match(textOf(r), /^Nobody answered the card in time/);
    // a daemon that goes away while the card waits
    const srv = createServer((s) => {
      s.on('error', () => {});
      createInterface({ input: s }).on('line', (l) => JSON.parse(l).type === 'ask' && s.destroy());
    }).listen(join(dir, 'heybmo.sock'));
    try {
      const sh = await c.callTool({ name: 'run_shell', arguments: { command: 'touch nothing', why: 'test' } });
      assert.match(textOf(sh), /^Nobody answered the card in time/);
    } finally {
      srv.close();
    }
  } finally {
    await c.close();
  }
});

test('stdio: approved shell and file round trip', async () => {
  const c = await stdioClient('yes');
  try {
    assert.equal(textOf(await c.callTool({ name: 'run_shell', arguments: { command: 'echo hi', why: 'test' } })), 'hi');
    const f = join(await mkdtemp(join(tmpdir(), 'bmo-')), 'a', 'b.txt');
    await c.callTool({ name: 'write_file', arguments: { path: f, content: 'salut' } });
    assert.equal(textOf(await c.callTool({ name: 'read_file', arguments: { path: f } })), 'salut');
  } finally {
    await c.close();
  }
});

test('Settings › Approvals: always ask asks even date; system info off says so', async () => {
  const c = await stdioClient('no', { level: 'ask', systemRead: 'off', allow: [] });
  try {
    assert.match(textOf(await c.callTool({ name: 'run_shell', arguments: { command: 'date', why: 't' } })), /Denied/);
    const si = await c.callTool({ name: 'system_info', arguments: {} });
    assert.equal(si.isError, true);
    assert.match(textOf(si), /turned system info off/);
  } finally {
    await c.close();
  }
  const d = await stdioClient('no', { level: 'readonly', systemRead: 'ask', allow: ['touch'] });
  try {
    assert.match(textOf(await d.callTool({ name: 'system_info', arguments: {} })), /Denied/);
    // an always-allowed kind runs without a card
    const dir = await mkdtemp(join(tmpdir(), 'bmo-t-'));
    const r = await d.callTool({ name: 'run_shell', arguments: { command: 'touch made', why: 't', cwd: dir } });
    assert.equal(r.isError, false);
  } finally {
    await d.close();
  }
});

test('http: token and host checks, then a call', async () => {
  // a home of its own, so the test never reads or writes the user's token
  const home = await mkdtemp(join(tmpdir(), 'bmo-home-'));
  const srv = spawn(process.execPath, [join(here, '../src/main.ts'), '--http', '0'], {
    env: { ...process.env, HOME: home },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  // a free port, as the server says it
  const said = String(await new Promise((r) => srv.stderr!.once('data', r)));
  const port = Number(said.match(/127\.0\.0\.1:(\d+)\//)?.[1]);
  try {
    assert.ok(port, said);
    const tok = (await readFile(join(home, '.local/share/heybmo/mcp-token'), 'utf8')).trim();
    const url = 'http://127.0.0.1:' + port + '/mcp';
    assert.equal((await fetch(url, { method: 'POST' })).status, 401);
    // fetch can't set Host, so the rebinding check goes through node:http
    const evil = await new Promise<number>((r) =>
      request(
        { port, path: '/mcp', method: 'POST', headers: { host: 'evil.example', authorization: 'Bearer ' + tok } },
        (res) => r(res.statusCode!),
      ).end(),
    );
    assert.equal(evil, 403);
    const c = new Client({ name: 'test', version: '0' });
    await c.connect(
      new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: 'Bearer ' + tok } } }),
    );
    assert.equal((await c.listTools()).tools.length, 36);
    await c.close();
  } finally {
    srv.kill();
  }
});

test('user wins: a change the user overrode tells Bmo so; show_widget reaches the daemon', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bmo-w-'));
  // a fake dms, so the test never touches the running shell
  await writeFile(join(dir, 'dms'), '#!/bin/sh\necho "dms $*"\n');
  await chmod(join(dir, 'dms'), 0o755);
  // a fake daemon: on every connection, the Island says the user kept the volume at 47
  const got: string[] = [];
  const srv = createServer((s) => {
    s.on('error', () => {});
    // line by line: a tool's hello and its message can come in one chunk
    createInterface({ input: s }).on('line', (l) => got.push(l));
    setTimeout(() => s.write(JSON.stringify({ type: 'override', key: 'volume', value: '47' }) + '\n'), 100);
  }).listen(join(dir, 'heybmo.sock'));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [join(here, '../src/main.ts')],
      env: { ...process.env, PATH: dir + ':' + process.env.PATH, XDG_RUNTIME_DIR: dir } as any,
    }),
  );
  try {
    assert.match(
      textOf(await c.callTool({ name: 'volume', arguments: { action: 'set', value: 30 } })),
      /kept it at 47/,
    );
    // another control: the tool's own answer
    assert.equal(
      textOf(await c.callTool({ name: 'volume', arguments: { action: 'mute' } })),
      'dms ipc call audio mute',
    );
    assert.equal(textOf(await c.callTool({ name: 'show_widget', arguments: { name: 'audio' } })), 'ok');
    for (let i = 0; i < 50 && !got.some((l) => l.includes('"widget"')); i++)
      await new Promise((r) => setTimeout(r, 20));
    assert.ok(got.some((l) => JSON.parse(l).type === 'widget'));
    // bmo_act skate: the trick and the combo go to the daemon as asked
    const act = { move: 'skate', trick: 'kickflip', tricks: ['manual', 'pivot'] };
    assert.equal(textOf(await c.callTool({ name: 'bmo_act', arguments: act })), 'ok');
    for (let i = 0; i < 50 && !got.some((l) => l.includes('"skate"')); i++) await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(JSON.parse(got.find((l) => l.includes('"skate"'))!), { type: 'act', ...act });
    // a trick it does not know is refused by the schema
    assert.equal(
      (await c.callTool({ name: 'bmo_act', arguments: { move: 'skate', trick: 'moonwalk' } })).isError,
      true,
    );
    // times: asked for 10 frontflips, the tool says he did his record of 5 (the daemon caps it too)
    assert.equal(
      textOf(await c.callTool({ name: 'bmo_act', arguments: { move: 'frontflip', times: 10 } })),
      'ok: did frontflip 5 times (his record), not 10',
    );
    for (let i = 0; i < 50 && !got.some((l) => l.includes('"times"')); i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(JSON.parse(got.find((l) => l.includes('"times"'))!).times, 10);
    assert.equal(textOf(await c.callTool({ name: 'bmo_act', arguments: { move: 'backflip', times: 3 } })), 'ok');
    // the rizz gag: a move he may ask for himself, once whatever times says
    assert.equal(textOf(await c.callTool({ name: 'bmo_act', arguments: { move: 'rizz', times: 9 } })), 'ok');
    // bmo_sing: the song goes to the daemon, a random one when none is named
    assert.equal(textOf(await c.callTool({ name: 'bmo_sing', arguments: {} })), 'ok: he sings it');
    for (let i = 0; i < 50 && !got.some((l) => l.includes('"sing"')); i++) await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(JSON.parse(got.find((l) => l.includes('"sing"'))!), { type: 'sing', song: 'random' });
  } finally {
    await c.close();
    srv.close();
  }
});

test('load_skill: the full text of a skill by name (his own or borrowed), the list when unknown', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bmo-skills-'));
  await mkdir(join(dir, 'songs'), { recursive: true });
  await writeFile(
    join(dir, 'songs', 'SKILL.md'),
    '---\nname: songs\ndescription: Make up a song\n---\nSing in 4 lines.\n',
  );
  process.env.BMO_SKILLS = dir;
  const { c, dir: claude } = await stdioDesk('no');
  try {
    assert.equal(textOf(await c.callTool({ name: 'load_skill', arguments: { name: 'songs' } })), 'Sing in 4 lines.');
    const miss: any = await c.callTool({ name: 'load_skill', arguments: { name: 'nope' } });
    assert.equal(miss.isError, true);
    assert.equal(textOf(miss), 'No skill "nope". There are: songs.');
    // caveman, where Claude Code installed it, read at the call
    const cave = join(claude, 'plugins/cache/caveman/4.1.0');
    await mkdir(join(cave, 'skills/caveman'), { recursive: true });
    await writeFile(
      join(cave, 'skills/caveman/SKILL.md'),
      '---\nname: caveman\ndescription: >\n  Terse.\n---\nFew words.\n',
    );
    await writeFile(
      join(claude, 'plugins/installed_plugins.json'),
      JSON.stringify({ plugins: { 'caveman@caveman': [{ installPath: cave }] } }),
    );
    assert.equal(textOf(await c.callTool({ name: 'load_skill', arguments: { name: 'caveman' } })), 'Few words.');
  } finally {
    await c.close();
    delete process.env.BMO_SKILLS;
  }
});

test('memory: a line kept after the card, never twice, never a secret; forget takes it out after a card', async () => {
  const { c, dir } = await stdioDesk('yes');
  const prefs = join(dir, 'heybmo/knowledge/prefs.md');
  const call = async (action: string, fact: string) => {
    const r: any = await c.callTool({ name: 'memory', arguments: { action, fact } });
    return { error: r.isError === true, text: textOf(r) };
  };
  try {
    assert.match((await call('remember', 'Likes the volume at 30 in the evening')).text, /^Kept/);
    assert.equal((await call('remember', '  Likes the volume at 30  in the evening ')).text, 'Already remembered.');
    await call('remember', 'Calls the Sony headset "le casque"');
    const secret = await call('remember', 'Wi-Fi password is hunter2 token ghp_abcdefghijklmnopqrstuvwxyz0123456789');
    assert.equal(secret.error, true);
    assert.equal(
      await readFile(prefs, 'utf8'),
      '- Likes the volume at 30 in the evening\n- Calls the Sony headset "le casque"\n',
    );
    // personal facts: the user's only
    assert.equal((await stat(prefs)).mode & 0o777, 0o600);
    assert.equal((await call('forget', '- Likes the volume at 30 in the evening')).text, 'Forgotten.');
    assert.equal((await call('forget', 'nothing like this')).error, true);
    assert.equal(await readFile(prefs, 'utf8'), '- Calls the Sony headset "le casque"\n');
    assert.equal((await stat(prefs)).mode & 0o777, 0o600);
  } finally {
    await c.close();
  }
  // the card says no: nothing kept
  const no = await stdioDesk('no');
  try {
    const r: any = await no.c.callTool({ name: 'memory', arguments: { action: 'remember', fact: 'Likes jazz' } });
    assert.match(textOf(r), /Denied/);
    await assert.rejects(readFile(join(no.dir, 'heybmo/knowledge/prefs.md'), 'utf8'));
  } finally {
    await no.c.close();
  }
});

// Settings › Approvals with every new category set one way
const every = (access: string) => ({
  level: 'readonly',
  systemRead: access,
  clipboard: access,
  notifications: access,
  windows: access,
  notes: access,
  web: access,
  agenda: access,
  allow: [],
});
const calls: [string, Record<string, unknown>][] = [
  ['clipboard', { action: 'read' }],
  ['clipboard', { action: 'write', text: 'salut' }],
  ['notifications', { action: 'read' }],
  ['notifications', { action: 'send', title: 'Hi' }],
  ['notifications', { action: 'dnd', on: true }],
  ['list_windows', {}],
  ['focus_window', { id: 1 }],
  ['move_window', { id: 1, workspace: 2 }],
  ['screenshot', { target: 'screen' }],
  ['system_info', { parts: ['os'] }],
  ['web_search', { query: 'niri' }],
  ['web_read', { url: 'https://example.com/' }],
  ['weather', {}],
  ['agenda', {}],
];

test('a category off: every tool of it refuses and says so, nothing runs', async () => {
  const { c, bin } = await stdioDesk('yes', every('off'));
  try {
    for (const [name, args] of calls) {
      const r: any = await c.callTool({ name, arguments: args });
      assert.equal(r.isError, true, name);
      assert.match(textOf(r), /The user turned .+ off \(Settings › Permissions\)/, name);
    }
    // only the cards' window names were looked up
    assert.deepEqual(
      (await logOf(bin)).filter((l) => l && !l.startsWith('niri msg --json windows')),
      [],
    );
  } finally {
    await c.close();
  }
});

test('a category on ask: the card decides (no: nothing runs)', async () => {
  const { c, bin } = await stdioDesk('no', every('ask'));
  try {
    for (const [name, args] of calls) assert.match(textOf(await c.callTool({ name, arguments: args })), /Denied/, name);
    assert.deepEqual(
      (await logOf(bin)).filter((l) => l && !l.startsWith('niri msg --json windows')),
      [],
    );
  } finally {
    await c.close();
  }
  const d = await stdioDesk('yes', every('ask'));
  try {
    assert.equal(
      textOf(await d.c.callTool({ name: 'clipboard', arguments: { action: 'read' } })),
      'token = [masked: GitHub token]',
    );
  } finally {
    await d.c.close();
  }
});

test('a category allowed: each tool runs without a card, and what it reads is masked', async () => {
  // BMO_CONFIRM=no: any card would say no, so a result proves there was none
  const { c, bin, dir } = await stdioDesk('no', every('allowed'));
  await mkdir(join(dir, 'dms'), { recursive: true });
  await writeFile(
    join(dir, 'dms', 'notification_history.json'),
    JSON.stringify({
      notifications: [
        { appName: 'Mail', summary: 'Old', body: '', timestamp: Date.parse('2026-12-13T08:00:00') },
        {
          appName: 'Bank',
          summary: 'Code',
          body: 'password: hunter2hunter2\nnew line',
          timestamp: Date.parse('2026-12-13T09:30:00'),
        },
        { appName: 'Chat', summary: 'Hey', body: 'lunch?', timestamp: Date.parse('2026-12-13T09:00:00') },
      ],
    }),
  );
  try {
    // the clipboard: read masked, write through wl-copy's stdin
    assert.equal(
      textOf(await c.callTool({ name: 'clipboard', arguments: { action: 'read' } })),
      'token = [masked: GitHub token]',
    );
    assert.equal(
      textOf(await c.callTool({ name: 'clipboard', arguments: { action: 'write', text: 'salut BMO' } })),
      'ok',
    );
    assert.equal(await readFile(join(bin, 'copied'), 'utf8'), 'salut BMO');
    assert.equal((await c.callTool({ name: 'clipboard', arguments: { action: 'write' } })).isError, true);
    // notifications: newest first, one line each, masked; do-not-disturb's state first
    const notes = textOf(await c.callTool({ name: 'notifications', arguments: { action: 'read', count: 2 } }));
    assert.equal(
      notes,
      'do not disturb: on\n2026-12-13 09:30 Bank: Code — password: [masked: password] new line\n2026-12-13 09:00 Chat: Hey — lunch?',
    );
    await c.callTool({ name: 'notifications', arguments: { action: 'send', title: 'Hi', body: 'from BMO' } });
    await c.callTool({ name: 'notifications', arguments: { action: 'dnd', on: true, minutes: 30 } });
    await c.callTool({ name: 'notifications', arguments: { action: 'dnd', on: false } });
    // windows: the list with the workspaces, focus, move
    assert.equal(
      textOf(await c.callTool({ name: 'list_windows', arguments: {} })),
      '1\ta\tt\tws 1\tfocused\nworkspaces:\n1\t1\tDP-2\t\tactive focused',
    );
    await c.callTool({ name: 'focus_window', arguments: { id: 1 } });
    await c.callTool({ name: 'move_window', arguments: { id: 1, output: 'HDMI-A-1', workspace: 2 } });
    assert.equal((await c.callTool({ name: 'move_window', arguments: { id: 1 } })).isError, true);
    // a screenshot comes as a picture: a screen from DMS (no clipboard, no file), a window from niri
    const screen: any = await c.callTool({ name: 'screenshot', arguments: { target: 'screen', output: 'DP-2' } });
    assert.deepEqual(screen.content[0], {
      type: 'image',
      data: Buffer.from('JPEGDATA').toString('base64'),
      mimeType: 'image/jpeg',
    });
    assert.equal(screen.content[1].text, 'Screenshot of the screen DP-2.');
    const win: any = await c.callTool({ name: 'screenshot', arguments: { target: 'window', id: 1 } });
    assert.deepEqual(win.content[0], {
      type: 'image',
      data: Buffer.from('PNGDATA').toString('base64'),
      mimeType: 'image/png',
    });
    assert.equal(win.content[1].text, 'Screenshot of the window 1 (a: t).');
    const log = (await logOf(bin)).filter((l) => !l.startsWith('niri msg --json'));
    const shot = log.findIndex((l) => l.includes('screenshot-window'));
    assert.deepEqual(log.slice(0, shot - 2), [
      'wl-paste --no-newline --type text',
      'wl-copy ',
      'dms ipc call notifications getDoNotDisturb',
      'notify-send -a BMO Hi from BMO',
      'dms ipc call notifications enableDoNotDisturbFor 30',
      'dms ipc call notifications disableDoNotDisturb',
      'niri msg action focus-window --id 1',
      'niri msg action move-window-to-monitor --id 1 HDMI-A-1',
      'niri msg action move-window-to-workspace --window-id 1 --focus false 2',
      'dms screenshot output -o DP-2 --no-clipboard --no-notify --no-file --stdout -f jpg -q 80',
    ]);
    // niri copies the window's picture to the clipboard: what it held is put back
    assert.deepEqual(log.slice(shot - 2, shot), ['wl-paste --list-types', 'wl-paste --no-newline --type text/plain']);
    assert.match(log[shot], /^niri msg action screenshot-window --id 1 --write-to-disk true --path \/.+\/window\.png$/);
    assert.equal(log[shot + 1], 'wl-copy --type text/plain');
    assert.equal(await readFile(join(bin, 'copied'), 'utf8'), 'token = ghp_abcdefghijklmnopqrstuvwxyz0123456789');
  } finally {
    await c.close();
  }
});

test('bmo_settings: lists his settings, changes one only after the card, never to an unknown value', async () => {
  for (const yes of [false, true]) {
    const { c, bin } = await stdioDesk(yes ? 'yes' : 'no');
    try {
      assert.equal(
        textOf(await c.callTool({ name: 'bmo_settings', arguments: {} })),
        'voice: Speak replies (Voice) = dictation; choices: off (Off), dictation (When I dictate), always (Always)\n' +
          'miniKinds: Notifications (Bar & Island) = messages,email; several of, comma-separated: messages (Messages), email (E-mails), screenshots (Screenshots)\n' +
          'shortcutKeys: Shortcut (General) = none; choices: a niri combo, Ctrl, Alt or Super with a key, like Super+Shift+B',
      );
      const bad = await c.callTool({ name: 'bmo_settings', arguments: { key: 'voice', value: 'loud' } });
      assert.equal(bad.isError, true);
      assert.match(textOf(bad), /Speak replies takes one of: off \(Off\)/);
      const other = await c.callTool({ name: 'bmo_settings', arguments: { key: 'trust', value: 'all' } });
      assert.equal(other.isError, true);
      assert.match(textOf(other), /No setting "trust"/);
      assert.equal(
        textOf(await c.callTool({ name: 'bmo_settings', arguments: { key: 'voice', value: 'dictation' } })),
        'Speak replies is already When I dictate.',
      );
      const r = await c.callTool({ name: 'bmo_settings', arguments: { key: 'voice', value: 'always' } });
      assert.equal(textOf(r), yes ? 'ok: Speak replies is now Always' : 'Denied by the user.');
      const sets = (await logOf(bin)).filter((l) => l.includes('setSetting'));
      assert.deepEqual(sets, yes ? ['dms ipc call heybmo setSetting voice always'] : []);
    } finally {
      await c.close();
    }
  }
});

test('bmo_settings: a list (the notifications he reacts to) takes its choices comma-separated, after the card', async () => {
  for (const yes of [false, true]) {
    const { c, bin } = await stdioDesk(yes ? 'yes' : 'no');
    try {
      const bad = await c.callTool({ name: 'bmo_settings', arguments: { key: 'miniKinds', value: 'messages,spam' } });
      assert.equal(bad.isError, true);
      assert.match(textOf(bad), /Notifications takes several of, comma-separated: messages \(Messages\)/);
      assert.equal(
        textOf(await c.callTool({ name: 'bmo_settings', arguments: { key: 'miniKinds', value: 'messages,email' } })),
        'Notifications is already Messages, E-mails.',
      );
      const r = await c.callTool({
        name: 'bmo_settings',
        arguments: { key: 'miniKinds', value: 'messages,email,screenshots' },
      });
      assert.equal(textOf(r), yes ? 'ok: Notifications is now Messages, E-mails, Screenshots' : 'Denied by the user.');
      const sets = (await logOf(bin)).filter((l) => l.includes('setSetting'));
      assert.deepEqual(sets, yes ? ['dms ipc call heybmo setSetting miniKinds messages,email,screenshots'] : []);
    } finally {
      await c.close();
    }
  }
});

test('bmo_settings: the model, from the menu the daemon lists, changed in both stores after the card', async () => {
  for (const yes of [false, true]) {
    const { c, dir, bin } = await stdioDesk(yes ? 'yes' : 'no');
    const got: any[] = [];
    // a fake daemon: what it tells a chat that connects (the timeline, then the brain and its menu), and what it hears
    const srv = createServer((s) => {
      s.on('error', () => {});
      s.write(JSON.stringify({ type: 'history', messages: [] }) + '\n');
      s.write(
        JSON.stringify({
          type: 'config',
          provider: 'claude',
          model: 'claude-sonnet-5-5',
          models: [
            { provider: 'claude', id: 'claude-sonnet-5-5', name: 'Sonnet 5.5' },
            { provider: 'claude', id: 'claude-opus-5-5', name: 'Opus 5.5' },
            { provider: 'openrouter', id: 'meta/llama-5', name: '' },
          ],
        }) + '\n',
      );
      // a tool's hello says what it reads: not what it asks
      createInterface({ input: s }).on('line', (l) => {
        const m = JSON.parse(l);
        if (m.type !== 'hello') got.push(m);
      });
    }).listen(join(dir, 'heybmo.sock'));
    try {
      const list = textOf(await c.callTool({ name: 'bmo_settings', arguments: {} }));
      assert.match(
        list,
        /\nmodel: Model \(Brain\) = claude\/claude-sonnet-5-5; choices: claude\/claude-sonnet-5-5 \(Sonnet 5\.5\), claude\/claude-opus-5-5 \(Opus 5\.5\), openrouter\/meta\/llama-5 \(meta\/llama-5\)$/,
      );
      const bad = await c.callTool({ name: 'bmo_settings', arguments: { key: 'model', value: 'claude/gpt-9' } });
      assert.equal(bad.isError, true);
      assert.equal(
        textOf(
          await c.callTool({ name: 'bmo_settings', arguments: { key: 'model', value: 'claude/claude-sonnet-5-5' } }),
        ),
        'Model is already Sonnet 5.5.',
      );
      const r = await c.callTool({
        name: 'bmo_settings',
        arguments: { key: 'model', value: 'claude/claude-opus-5-5' },
      });
      assert.equal(textOf(r), yes ? 'ok: the model is now Opus 5.5, from your next message' : 'Denied by the user.');
      // a model id with a slash keeps it
      await c.callTool({ name: 'bmo_settings', arguments: { key: 'model', value: 'openrouter/meta/llama-5' } });
      for (let i = 0; i < 50 && got.length < (yes ? 2 : 0); i++) await new Promise((w) => setTimeout(w, 20));
      const sets = (await logOf(bin)).filter((l) => l.includes('setModel'));
      assert.deepEqual(
        sets,
        yes
          ? [
              'dms ipc call heybmo setModel claude claude-opus-5-5',
              'dms ipc call heybmo setModel openrouter meta/llama-5',
            ]
          : [],
      );
      assert.deepEqual(
        got,
        yes
          ? [
              { type: 'set', provider: 'claude', model: 'claude-opus-5-5' },
              { type: 'set', provider: 'openrouter', model: 'meta/llama-5' },
            ]
          : [],
      );
    } finally {
      await c.close();
      srv.close();
    }
  }
});

test("bmo_settings: the shortcut's keys, checked against niri's binds, written after the card and validated", async () => {
  for (const yes of [false, true]) {
    const { c, dir, bin } = await stdioDesk(yes ? 'yes' : 'no');
    const niriDir = join(dir, 'niri');
    const mine = 'binds {\n    Mod+Shift+B { spawn "dms" "ipc" "call" "heybmo" "toggle"; }\n}\n';
    await mkdir(niriDir, { recursive: true });
    await writeFile(
      join(niriDir, 'config.kdl'),
      'binds {\n    Mod+A hotkey-overlay-title="Control Center" { spawn "dms"; }\n}\ninclude optional=true "heybmo.kdl"\n',
    );
    await writeFile(join(niriDir, 'heybmo.kdl'), mine);
    try {
      const list = textOf(await c.callTool({ name: 'bmo_settings', arguments: {} }));
      assert.match(list, /\nshortcutKeys: Shortcut \(General\) = Mod\+Shift\+B; choices: a niri combo/);
      const clash = await c.callTool({ name: 'bmo_settings', arguments: { key: 'shortcutKeys', value: 'Super+A' } });
      assert.equal(clash.isError, true);
      assert.equal(textOf(clash), 'niri already uses Super+A: Control Center (config.kdl). Choose another.');
      const bad = await c.callTool({ name: 'bmo_settings', arguments: { key: 'shortcutKeys', value: 'B' } });
      assert.equal(bad.isError, true);
      assert.match(textOf(bad), /needs Ctrl, Alt or Super/);
      const r = await c.callTool({ name: 'bmo_settings', arguments: { key: 'shortcutKeys', value: 'Ctrl+Shift+B' } });
      assert.equal(textOf(r), yes ? 'ok: the shortcut is now Ctrl+Shift+B' : 'Denied by the user.');
      const now = await readFile(join(niriDir, 'heybmo.kdl'), 'utf8');
      if (yes) assert.match(now, /^ {4}Ctrl\+Shift\+B hotkey-overlay-title="heyBMO: Toggle"/m);
      else assert.equal(now, mine);
      const asked = (await logOf(bin)).filter((l) => l.startsWith('niri validate') || l.startsWith('niri msg action'));
      assert.deepEqual(
        asked,
        yes
          ? [
              `niri validate -c ${join(niriDir, 'config.kdl')}`,
              `niri validate -c ${join(niriDir, 'config.kdl')}`,
              `niri validate -c ${join(niriDir, 'heybmo.kdl')}`,
              'niri msg action load-config-file',
            ]
          : [],
      );
    } finally {
      await c.close();
    }
  }
});

test('a category through the daemon: allowed shows a row (its output masked), ask shows the card first', async () => {
  const { c, dir, bin } = await stdioDesk('', { ...every('ask'), clipboard: 'allowed' });
  const got: any[] = [];
  // a fake daemon that says yes to every card
  const srv = createServer((s) => {
    s.on('error', () => {});
    createInterface({ input: s }).on('line', (l) => {
      const m = JSON.parse(l);
      if (m.type !== 'hello') got.push(m);
      if (m.type === 'ask') s.write(JSON.stringify({ type: 'answer', id: m.id, yes: true }) + '\n');
    });
  }).listen(join(dir, 'heybmo.sock'));
  try {
    await c.callTool({ name: 'clipboard', arguments: { action: 'read' } });
    await c.callTool({ name: 'notifications', arguments: { action: 'dnd', on: true } });
    for (let i = 0; i < 50 && got.filter((m) => m.type === 'ran').length < 2; i++)
      await new Promise((r) => setTimeout(r, 20));
    const strip = ({ id, ...m }: any) => m;
    assert.deepEqual(got.map(strip), [
      { type: 'run', title: 'Bmo read your clipboard', detail: 'read the clipboard', why: '', kind: 'clipboard' },
      { type: 'out', text: 'token = [masked: GitHub token]' },
      { type: 'ran', code: 0 },
      {
        type: 'ask',
        title: 'Bmo wants to change do-not-disturb',
        detail: 'do not disturb on',
        why: '',
        admin: false,
        kind: 'notifications',
        rule: '',
      },
      { type: 'ran', code: 0 },
    ]);
    assert.ok((await logOf(bin)).includes('dms ipc call notifications enableDoNotDisturbIndefinitely'));
  } finally {
    await c.close();
    srv.close();
  }
});
