// The voice keys through the daemon (daemon/src/dictation.ts, clipboard.ts): a recording for the cursor is copied
// and pasted by DMS into the focused window (Ctrl+Shift+V in a terminal), one for BMO becomes his dictated message;
// both say what was heard with their target, the chat's field never gets it, and a client leaving does not stop
// them. Fakes on PATH: pw-record, whisper, wl-copy, niri and dms.
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { isTerminal } from '../src/clipboard.ts';
import { startDaemon } from './fakes.ts';

const PWREC = `#!/usr/bin/env node
const b = Buffer.alloc(1280); for (let i = 0; i < 640; i++) b.writeInt16LE(Math.round(20000 * Math.sin(i / 3)), i * 2);
const t = setInterval(() => process.stdout.write(b), 40);
process.on('SIGINT', () => { clearInterval(t); process.exit(0); });
`;
const WHISPER = "#!/bin/sh\necho 'salut bimo'\n";
const WLCOPY = '#!/bin/sh\ncat > "$(dirname "$0")/copied"\n';
const NIRI = `#!/bin/sh\necho '{"app_id":"kitty"}'\n`;

test('terminals paste with Ctrl+Shift+V, other apps with Ctrl+V', () => {
  for (const id of ['kitty', 'foot', 'Alacritty', 'com.mitchellh.ghostty', 'org.gnome.Ptyxis', 'org.kde.konsole'])
    assert.ok(isTerminal(id), id);
  for (const id of ['firefox', 'code', 'org.gnome.TextEditor', '']) assert.ok(!isTerminal(id), id);
});

test('the voice keys: pasted where the cursor is, or said to BMO; never in the chat field', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bmo-vk-'));
  const bin = join(dir, 'bin');
  await mkdir(bin, { recursive: true });
  for (const [name, src] of [
    ['pw-record', PWREC],
    ['whisper', WHISPER],
    ['wl-copy', WLCOPY],
    ['niri', NIRI],
  ]) {
    await writeFile(join(bin, name), src);
    await chmod(join(bin, name), 0o755);
  }
  const d = await startDaemon({ dir, extra: { BMO_WHISPER: join(bin, 'whisper') } });
  try {
    const key = await d.client();
    const chat = await d.client();
    key.send({ type: 'listen', on: true, to: 'cursor', lang: 'fr' });
    assert.deepEqual(await key.next('listen'), { type: 'listen', on: true, to: 'cursor' });
    // a client that comes and goes (the heybmo CLI) does not end the key's recording
    const passing = await d.client();
    passing.end();
    for (let i = 0; i < 10; i++) await key.next('level');
    key.send({ type: 'listen', on: false });
    assert.deepEqual(await key.next('listen'), { type: 'listen', on: false, to: 'cursor' });
    assert.deepEqual(await key.next('heard'), { type: 'heard', text: 'salut BMO', to: 'cursor' });
    assert.equal(await readFile(join(bin, 'copied'), 'utf8'), 'salut BMO');
    assert.match(await readFile(join(bin, 'dms.log'), 'utf8'), /^clipboard send-paste --shift$/m);

    key.send({ type: 'listen', on: true, to: 'bmo', lang: 'fr' });
    assert.deepEqual(await key.next('listen'), { type: 'listen', on: true, to: 'bmo' });
    for (let i = 0; i < 10; i++) await key.next('level');
    key.send({ type: 'listen', on: false });
    assert.deepEqual(await key.next('listen'), { type: 'listen', on: false, to: 'bmo' });
    assert.deepEqual(await key.next('heard'), { type: 'heard', text: 'salut BMO', to: 'bmo' });
    assert.equal((await chat.next('user')).text, 'salut BMO', 'BMO got it as a message');
    // the chat saw both recordings with their target: nothing for its field
    assert.ok(
      chat.evs.filter((e) => e.type === 'heard').every((e) => e.to),
      'no heard for the field',
    );
    key.end();
    chat.end();
  } finally {
    await d.stop();
  }
});
