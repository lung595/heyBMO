// The `bmo` command: BMO in the terminal.
//   bmo "texte"     asks him; he shows in a live block while he answers, then the exchange stays as text
//   bmo             the terminal chat (the Island's conversation)
//   bmo brief [nom] a brief (Settings › Briefs), the first one or the one named
//   bmo --plain …   plain text only, as when piped, with NO_COLOR, TERM=dumb or a locale that is not UTF-8
//   bmo --still …   he stands still (BMO_STILL=1)
//   bmo --frames    draws his frames into the cache (done by itself on the first run)
// BMO_ART=image|octant|half forces how he is drawn (by default a picture where the terminal shows one).
import { spawn } from 'node:child_process';
import { ask, connect } from '../client.ts';
import type { Options } from './app.ts';
import type { ArtKind } from './art.ts';
import { askLive } from './ask.ts';
import { colorsOf } from './cells.ts';
import { chatLive } from './chat.ts';
import { buildClips, canDraw, loadClips } from './frames.ts';
import { plainChat } from './plain.ts';

const { stdin, stdout, env } = process;
let args = process.argv.slice(2);
const flag = (name: string) => {
  const has = args.includes(name);
  args = args.filter((a) => a !== name);
  return has;
};
const plainAsked = flag('--plain');
const still = flag('--still') || env.BMO_STILL === '1';

if (args[0] === '--frames') {
  const ok = await buildClips((name) => stdout.write(`${name} `));
  console.log(ok ? '\nbmo: his frames are ready' : '\nbmo: no Qt 6 qml to draw them, or another bmo draws them');
  process.exit(ok ? 0 : 1);
}

const utf8 = /utf-?8/i.test(env.LC_ALL || env.LC_CTYPE || env.LANG || '');
const big = (stdout.columns || 0) >= 40 && (stdout.rows || 0) >= 10;
const plain = plainAsked || !stdout.isTTY || !stdin.isTTY || 'NO_COLOR' in env || env.TERM === 'dumb' || !utf8 || !big;
let clips = plain ? null : loadClips();
if (!plain && !clips && canDraw()) {
  // the first run draws them in the background (a few minutes): BMO shows once they are there
  spawn(process.execPath, [import.meta.filename, '--frames'], { detached: true, stdio: 'ignore' }).unref();
  clips = null;
}
const forced = ['image', 'octant', 'half'].includes(env.BMO_ART ?? '') ? (env.BMO_ART as ArtKind) : null;
const opts: Options = { colors: colorsOf(env), art: forced, still, cwd: process.cwd() };
const term = { input: stdin, output: stdout };

if (args.length) {
  // "bmo brief soir" is "/brief soir", as the chat's menu sends it
  const text = args[0] === 'brief' ? ['/brief', ...args.slice(1)].join(' ') : args.join(' ');
  if (plain || !text.trim()) await ask(text);
  else process.exit(await askLive(text, await connect(), term, clips, opts));
} else if (plain) process.exit(await plainChat(await connect(), stdin, stdout));
else process.exit(await chatLive(await connect(), term, clips, opts));
