// The bmo terminal's pure parts: widths and wrapping, the layout at 80, 100 and 120 columns, the octants, the
// keys, the input's editing, the / menu, the picture protocol's answers, the status bar, the cards.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodePng, encodeIndexed, encodePng } from '../../shared/png.ts';
import { FACES } from '../src/term/art.ts';
import { cellsOf, paint } from '../src/term/cells.ts';
import { folderOf, inputLines, type Status, statusLine } from '../src/term/chrome.ts';
import { committedLines } from '../src/term/commit.ts';
import { askLines, diffLines, exchangeLines } from '../src/term/draw.ts';
import { Editor } from '../src/term/editor.ts';
import { cardsOf, fromHistory } from '../src/term/exchange.ts';
import { FACE_PICTURE, facePicture, PICTURED_FACES } from '../src/term/face-picture.ts';
import { DOTS, FPS, IDLE_FPS, PICTURE, SPECS, staleCaches } from '../src/term/frames.ts';
import { addFrame, fitBox, play, probeQuery, readProbe, transmit } from '../src/term/graphics.ts';
import { KeyParser } from '../src/term/keys.ts';
import { heightsOf, innerOf, layoutOf } from '../src/term/layout.ts';
import { matchFiles, slashMenu, slashTab } from '../src/term/menus.ts';
import { OCTANTS, octantCells } from '../src/term/octant.ts';
import { preloadCommand } from '../src/term/preload.ts';
import { quantize } from '../src/term/quantize.ts';
import { cut, plain, seg, textWidth, width, wrapLine, wrapText } from '../src/term/style.ts';

const text = (lines: { t: string }[][]) => lines.map((l) => l.map((s) => s.t).join(''));
const VIEW = { open: {}, all: false, focus: null, autoOpen: false };

test('widths: a CJK character or an emoji takes two cells, a mark none; a cut line ends with …', () => {
  assert.equal(textWidth('abc'), 3);
  assert.equal(textWidth('日本'), 4);
  assert.equal(textWidth('e\u{301}'), 1);
  assert.equal(plain(cut([seg('bonjour le monde')], 8)), 'bonjour…');
  assert.equal(width(cut([seg('日本語のテキスト')], 7)), 7);
});

test('wrapping keeps French typography: no break before ? ! : ; » nor after «', () => {
  const lines = text(wrapLine([seg('Tu veux du café ? Oui « bien sûr » merci')], 16));
  assert.deepEqual(lines, ['Tu veux du', 'café ? Oui', '« bien sûr »', 'merci']);
  // a word longer than the line is cut
  assert.deepEqual(text(wrapText('abcdefghij x', 4)), ['abcd', 'efgh', 'ij x']);
});

test('the layout: BMO large from 120 columns, medium from 100, the small face under that, plain text at last', () => {
  const big = layoutOf(120, 36);
  assert.deepEqual([big.mode, big.size, big.bmoW, big.bmoH, big.panelCol, big.panelW], ['wide', 'L', 28, 20, 31, 89]);
  assert.equal(innerOf(big), 85);
  const mid = layoutOf(100, 30);
  assert.deepEqual([mid.mode, mid.size, mid.bmoW, mid.bmoH, mid.panelCol], ['wide', 'M', 21, 15, 24]);
  // 120 columns but too few rows for L: M
  assert.equal(layoutOf(130, 25).size, 'M');
  const narrow = layoutOf(80, 24);
  assert.deepEqual([narrow.mode, narrow.size, narrow.panelW], ['stacked', 'S', 80]);
  assert.equal(layoutOf(50, 12).mode, 'bare');
  assert.equal(layoutOf(39, 30).mode, 'plain');
  // a wide panel caps its text at 100 columns
  assert.equal(innerOf(layoutOf(200, 40)), 100);
});

test('heights: the panel is BMO high, grows to its content, never shrinks in an exchange, two rows stay in sight', () => {
  const l = layoutOf(120, 36);
  assert.deepEqual(heightsOf(l, 5, 3), { stage: 20, panel: 20 });
  assert.deepEqual(heightsOf(l, 25, 3), { stage: 27, panel: 27 });
  assert.deepEqual(heightsOf(l, 80, 3), { stage: 30, panel: 30 });
  assert.deepEqual(heightsOf(l, 5, 3, 27), { stage: 27, panel: 27 });
  // stacked at 80 x 24: the face strip, the panel takes the rest
  assert.deepEqual(heightsOf(layoutOf(80, 24), 3, 3), { stage: 20, panel: 15 });
});

test('octants: every pattern of 2 x 4 dots has its glyph, the ones Unicode had before included', () => {
  assert.equal(new Set(OCTANTS).size, 256);
  assert.equal(OCTANTS[0], ' ');
  assert.equal(OCTANTS[255], '█');
  assert.equal(OCTANTS[0b1111], '▀');
  assert.equal(OCTANTS[0b01010101], '▌');
  assert.equal(OCTANTS[4].codePointAt(0), 0x1cd00);
  assert.equal(OCTANTS[254].codePointAt(0), 0x1cde5);
  const R = [255, 0, 0, 255];
  const B = [0, 0, 255, 255];
  const N = [0, 0, 0, 0];
  // a red top half over blue: the upper half block, red on blue
  const px = Uint8Array.from([R, R, R, R, B, B, B, B].flat());
  assert.deepEqual(octantCells(px, 2, 4, 'truecolor'), ['\x1b[38;2;255;0;0;48;2;0;0;255m▀']);
  // transparent dots are the terminal's background: one colour, the mask of the opaque ones
  const half = Uint8Array.from([R, N, R, N, R, N, R, N].flat());
  assert.deepEqual(octantCells(half, 2, 4, 'truecolor'), ['\x1b[0;38;2;255;0;0m▌']);
  assert.deepEqual(octantCells(Uint8Array.from([N, N, N, N, N, N, N, N].flat()), 2, 4, 'truecolor'), ['\x1b[0m ']);
  // one dot alone
  const dot = Uint8Array.from([N, N, N, N, N, N, N, R].flat());
  assert.equal(octantCells(dot, 2, 4, '256')[0], '\x1b[0;38;5;196m\u{1cea0}');
  // a redraw handles glyphs of two code units
  const cells = octantCells(dot, 2, 4, 'truecolor');
  assert.equal(paint(null, cells, 1), '\x1b[1G\x1b[0;38;2;255;0;0m\u{1cea0}\x1b[0m\r');
  assert.equal(cellsOf(Uint8Array.from([R, B].flat()), 1, 2, '256')[0], '\x1b[38;5;196;48;5;21m▀');
});

test("keys: arrows with modifiers, CSI u (Shift+Enter), Alt, a bracketed paste across chunks, the terminal's answers", () => {
  const p = new KeyParser();
  const combos = (s: string) => p.push(s).map((k) => (k.text !== undefined ? `${k.combo}:${k.text}` : k.combo));
  assert.deepEqual(combos('ab\r'), ['char:ab', 'enter']);
  assert.deepEqual(combos('\x1b[A\x1b[1;5D\x1b[Z\x1b[3~\x1b[5~'), ['up', 'ctrl+left', 'shift+tab', 'delete', 'pageup']);
  assert.deepEqual(combos('\x1b[13;2u\x1b[27u\x1b[114;5u\x1b[27;2;13~'), [
    'shift+enter',
    'escape',
    'ctrl+r',
    'shift+enter',
  ]);
  assert.deepEqual(combos('\x1b\r\x1bp\x1b\x7f'), ['alt+enter', 'alt+p', 'alt+backspace']);
  assert.deepEqual(combos('\x12\x04\x00\n\x7f\t'), ['ctrl+r', 'ctrl+d', 'ctrl+space', 'ctrl+j', 'backspace', 'tab']);
  assert.deepEqual(combos('\x1b'), ['escape']);
  assert.deepEqual(combos('\x1b[200~line 1\r\nli'), []);
  assert.deepEqual(combos('ne 2\x1b[201~x'), ['paste:line 1\nline 2', 'char:x']);
  assert.deepEqual(combos('\x1b[12;1R\x1b[?62;22c\x1b_Gi=31;OK\x1b\\'), [
    'reply:\x1b[12;1R',
    'reply:\x1b[?62;22c',
    'reply:\x1b_Gi=31;OK\x1b\\',
  ]);
});

test('the input: line keys, lines, the history walked with ↑ ↓ and the draft kept', () => {
  const e = new Editor();
  e.insert('bonjour le monde');
  e.wordLeft();
  e.wordLeft();
  e.killWord();
  assert.equal(e.text, 'le monde');
  e.end();
  e.killStart();
  assert.equal(e.text, '');
  e.insert('un\ndeux');
  assert.equal(e.up(), true);
  assert.equal(e.at, 2);
  assert.equal(e.up(), false);
  e.end();
  e.insert('!');
  assert.equal(e.text, 'un!\ndeux');
  assert.deepEqual(e.view(10), { rows: ['un!', 'deux'], row: 0, col: 3 });
  // a long line wraps, the cursor follows
  const w = new Editor();
  w.insert('abcdefghij');
  assert.deepEqual(w.view(4), { rows: ['abcd', 'efgh', 'ij'], row: 2, col: 2 });
  const h = new Editor();
  h.remember(['premier', 'second', 'second']);
  h.insert('brouillon');
  assert.equal(h.older(), true);
  assert.equal(h.text, 'second');
  h.older();
  assert.equal(h.text, 'premier');
  assert.equal(h.older(), false);
  h.newer();
  h.newer();
  assert.equal(h.text, 'brouillon');
});

test("the / menu filters on each letter, opens a command's choices, and says when no command matches", () => {
  const names = (t: string) => slashMenu(t)?.items.map((c) => ('name' in c ? c.name : ''));
  assert.deepEqual(names('/'), [
    'new',
    'model',
    'lang',
    'voice',
    'act',
    'dance',
    'stop',
    'settings',
    'fast',
    'fall',
    'swap',
    'poke',
    'export',
    'help',
    'exit',
    'clear',
  ]);
  assert.deepEqual(names('/s'), ['stop', 'settings', 'swap']);
  const voice = slashMenu('/voice ');
  assert.ok(voice);
  assert.equal(voice.command, 'voice');
  assert.deepEqual(
    voice.items.map((c) => ('value' in c ? c.value : '')),
    ['off', 'dictation', 'always'],
  );
  assert.equal(slashTab(voice, voice.items[2]), '/voice always');
  assert.ok(slashMenu('/act back')?.items.some((c) => 'value' in c && c.value === 'backflip'));
  assert.deepEqual(slashMenu('/zzz'), { command: '', items: [], unknown: '/zzz' });
  assert.equal(slashMenu('/new idea'), null);
  assert.equal(slashMenu('pas une commande'), null);
});

test('@ files: every part typed starts a part of the path', () => {
  const list = [
    'daemon/',
    'daemon/src/',
    'daemon/src/term/',
    'README.md',
    'daemon/src/term/chat.ts',
    'daemon/src/client.ts',
  ];
  assert.deepEqual(matchFiles(list, 'term/ch'), ['daemon/src/term/chat.ts']);
  assert.deepEqual(matchFiles(list, ''), ['daemon/', 'README.md']);
});

test("the picture protocol is detected from the terminal's answers, never its name", () => {
  const q = probeQuery('/tmp/p.png');
  assert.ok(q.includes('a=q') && q.endsWith('\x1b[>0q\x1b[c'));
  assert.ok(q.includes(`i=32,a=q,t=f,f=100;${Buffer.from('/tmp/p.png').toString('base64')}`));
  assert.ok(!probeQuery().includes('t=f'));
  const kitty = readProbe(
    '\x1b_Gi=31;OK\x1b\\\x1b_Gi=32;OK\x1b\\\x1b[6;21;10t\x1b]11;rgb:1010/1313/1414\x1b\\\x1b[14;1R\x1bP>|kitty(0.39.1)\x1b\\\x1b[?62;22c',
  );
  assert.deepEqual(kitty, {
    kitty: true,
    files: true,
    version: 'kitty(0.39.1)',
    animate: true,
    cell: { w: 10, h: 21 },
    row: 14,
    light: false,
    done: true,
  });
  // only kitty plays animations: Ghostty and herdr (which answers with Ghostty's version) keep the first frame;
  // WezTerm shows pictures, refuses the file and is not asked to animate
  assert.equal(readProbe('\x1b_Gi=31;OK\x1b\\\x1bP>|kitty(0.42.1)\x1b\\\x1b[?62c').animate, true);
  assert.equal(readProbe('\x1b_Gi=31;OK\x1b\\\x1bP>|ghostty 1.3.2-dev\x1b\\\x1b[?62c').animate, false);
  const wez = readProbe(
    '\x1b_Gi=31;OK\x1b\\\x1b_Gi=32;ENOENT:no such file\x1b\\\x1bP>|WezTerm 20240203\x1b\\\x1b[?65c',
  );
  assert.deepEqual([wez.kitty, wez.files, wez.animate], [true, false, false]);
  // a name without the picture answer is nothing: no animation where there are no pictures
  assert.equal(readProbe('\x1bP>|kitty(0.39.1)\x1b\\\x1b[?62c').animate, false);
  // Alacritty: no picture, only the attributes
  const noPicture = readProbe('\x1b[3;1R\x1b[?6c');
  assert.deepEqual([noPicture.kitty, noPicture.files, noPicture.row, noPicture.done], [false, false, 3, true]);
  assert.equal(readProbe('\x1b]11;rgb:ffff/ffff/ffff\x07').light, true);
  // the device attributes not come yet
  assert.equal(readProbe('\x1b_Gi=31;OK\x1b\\').done, false);
  // his proportions kept in his box, bottom-aligned and centred
  assert.deepEqual(fitBox(504, 720, 28, 20, { w: 10, h: 20 }), { cols: 28, rows: 20, dx: 0, dy: 0 });
  assert.deepEqual(fitBox(504, 720, 28, 20, { w: 10, h: 25 }), { cols: 28, rows: 16, dx: 0, dy: 4 });
  assert.deepEqual(fitBox(504, 720, 28, 20, { w: 12, h: 20 }), { cols: 23, rows: 20, dx: 2, dy: 0 });
  // a picture is sent in pieces of 4096 base64 characters, or as its path
  const sent = transmit(7, Buffer.alloc(4000));
  assert.match(sent, /^\x1b_Ga=t,f=100,i=7,q=2,m=1;/);
  assert.match(sent, /\x1b_Gm=0;[A-Za-z0-9+/=]+\x1b\\$/);
  assert.equal(
    transmit(7, '/c/f.png'),
    `\x1b_Ga=t,f=100,i=7,q=2,t=f;${Buffer.from('/c/f.png').toString('base64')}\x1b\\`,
  );
  // an animation: a frame added with its gap, played from its first frame
  assert.equal(
    addFrame(7, '/c/g.png', 83),
    `\x1b_Ga=f,f=100,i=7,z=83,q=2,t=f;${Buffer.from('/c/g.png').toString('base64')}\x1b\\`,
  );
  assert.equal(play(7, 125, 1), '\x1b_Ga=a,i=7,r=1,z=125,q=2\x1b\\\x1b_Ga=a,i=7,c=1,s=3,v=1,q=2\x1b\\');
});

const status: Status = {
  state: 'idle',
  tps: 78,
  tokens: { in: 29300, out: 224 },
  cost: 0.001,
  ctx: 0.03,
  folder: '~/…/plugins/heyBMO',
  mode: 'reads auto',
  modeWarn: false,
  voice: 'voice off',
  voiceWarn: false,
  lang: 'FR',
};

test('the status bar: every segment at 120 columns, the spec order of what goes when short', () => {
  const at = (cols: number) => plain(statusLine(status, cols)).replace(/ +/g, ' ').trim();
  assert.equal(
    at(120),
    '● 78 tok/s · 29.3k / 224 tokens · $0.001 · ━━━━━ 3% context ~/…/plugins/heyBMO · reads auto · voice off · FR',
  );
  assert.equal(width(statusLine(status, 120)), 120);
  assert.equal(at(80), '● 78 tok/s · 29.3k / 224 tokens · $0.001 · ━━━━━ 3% context reads auto · FR');
  assert.equal(at(70), '● 78 tok/s · 29.3k / 224 · $0.001 · ━━━━━ 3% ctx reads auto · FR');
  assert.equal(at(50), '● 78 tok/s · ━━━━━ 3% ctx reads auto · FR');
  assert.equal(folderOf('/home/me/.config/dms/plugins/heyBMO', '/home/me'), '~/…/plugins/heyBMO');
  assert.equal(folderOf('/home/me/x', '/home/me'), '~/x');
});

test('the input bar: the placeholder, the cursor in the field, the hints in its bottom edge', () => {
  const v = inputLines({
    w: 40,
    rows: [''],
    row: 0,
    col: 0,
    placeholder: 'Write to BMO…',
    prefix: '› ',
    chips: [],
    left: [seg('/ cmds')],
    right: [seg('Enter send')],
    focused: true,
  });
  assert.deepEqual(text(v.lines), [
    `╭${'─'.repeat(38)}╮`,
    `│ › Write to BMO…${' '.repeat(21)} │`,
    `╰─ / cmds ${'─'.repeat(16)} Enter send ─╯`,
  ]);
  assert.deepEqual([v.row, v.col], [1, 4]);
});

test('an exchange: no [BMO did: …] line, the tool as a card, the reply, who answered', () => {
  const [e] = fromHistory([
    {
      role: 'user',
      text: 'fais un salto',
      at: 0,
      did: [{ name: 'mcp__bmo-pc__bmo_act', input: '{"move":"backflip"}', ok: true }],
    },
    {
      role: 'bmo',
      text: '[BMO did: bmo_act {"move":"backflip"} → ok]\n\nEt hop !',
      at: 1,
      by: 'claude-haiku-5-5 · auto',
    },
  ]);
  assert.equal(e.reply, 'Et hop !');
  const lines = text(exchangeLines(e, 60, VIEW, { bigButton: true }));
  assert.equal(lines[0], '> FAIS UN SALTO');
  assert.match(lines[2], /^▸ bmo_act {2}backflip +✓$/);
  assert.ok(lines.includes('Et hop !'));
  assert.match(lines.at(-1) as string, /^↪ answered by claude-haiku-5-5 · auto +Ask the big model $/);
  assert.ok(!lines.join('\n').includes('BMO did'));
  // in the scrollback: the words as written, the card on one row
  const kept = text(committedLines(e, 80));
  assert.match(kept[0], /^ \d\d:\d\d {2}> fais un salto$/);
  assert.equal(kept[1].trim(), 'bmo_act  backflip  ✓');
});

test("a command's card: done with its time; an open one shows its output's ends; a diff", () => {
  const [e] = fromHistory([{ role: 'user', text: 'tests', at: 0 }]);
  const out = Array.from({ length: 30 }, (_, i) => `l${i}`).join('\n');
  e.cmds = [
    { id: 'c1', title: 'Run', command: 'npm test', why: '', admin: false, kind: 'shell', state: 'done', code: 0, out },
  ];
  e.times = { c1: { start: 0, end: 12400 } };
  assert.equal(cardsOf(e)[0].kind, 'cmd');
  const folded = text(exchangeLines(e, 70, VIEW));
  assert.match(folded[2], /^▸ \$ npm test +✓ allowed · exit 0 · 12.4 s$/);
  const open = text(exchangeLines(e, 70, { ...VIEW, open: { c1: true } }));
  assert.match(open[2], /^╭─ ▾ \$ npm test ─+ ✓ allowed · exit 0 · 12.4 s ─╮$/);
  assert.match(open[5], /⋯ 19 lines hidden · Ctrl\+O shows the whole output/);
  assert.match(open[6], /l21/);
  const diff = text(diffLines('@@ -41,3 +41,3 @@\n ## Install\n-old line\n+new line\n tail', 30));
  assert.deepEqual(
    diff.map((l) => l.trimEnd()),
    ['  41   ## Install', '  42 − old line', '  42 + new line', '  43   tail'],
  );
});

test('a permission card: the command whole, the buttons with their keys, Always allow and its sentence', () => {
  const ask = {
    id: 'a',
    title: 'run a command',
    detail: 'npm test',
    why: 'Pour vérifier.',
    admin: false,
    kind: 'shell',
    rule: 'npm test',
  };
  const lines = text(askLines(ask, 70, 'allow', ''));
  assert.match(lines[0], /^╭─ BMO asks · run a command ─+ waiting ─╮$/);
  assert.ok(lines.some((l) => l.includes('$ npm test')));
  assert.ok(lines.some((l) => /Deny Esc +› Allow Enter +Always allow "npm test" a/.test(l)));
  assert.ok(lines.some((l) => l.includes('Always allow runs every “npm test” command without asking.')));
  const admin = text(askLines({ ...ask, detail: 'sudo dnf upgrade', why: '', admin: true, rule: '' }, 70, null, '1/2'));
  assert.ok(admin.some((l) => l.includes(' admin   the system asks your password, never BMO')));
  assert.ok(admin.some((l) => /Allow y/.test(l)) && !admin.some((l) => l.includes('›')));
});

test('his pictures: 336 x 480, a whole number of pixels a dot; a PNG reads back as it was written', () => {
  assert.deepEqual(PICTURE, { w: 336, h: 480 });
  for (const d of Object.values(DOTS))
    assert.ok(Number.isInteger(PICTURE.w / d.w) && Number.isInteger(PICTURE.h / d.h));
  const width = 13;
  const height = 7;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i++) data[i] = (i * 37 + (i >> 5) * 11) & 255;
  assert.deepEqual(decodePng(encodePng({ width, height, data })), { width, height, data });
});

test('the small face as a picture: his screen per state, sharp, the same states as the half-block face', () => {
  assert.deepEqual(PICTURED_FACES, FACES);
  const at = (face: string, x: number, y: number) => {
    const { width, height, data } = decodePng(facePicture(face));
    assert.deepEqual([width, height], [FACE_PICTURE.w, FACE_PICTURE.h]);
    const i = (Math.round(y * 40) * width + Math.round(x * 40)) * 4;
    return [...data.subarray(i, i + 4)];
  };
  // the screen's colour, an open eye in ink, a closed one is screen, the open mouth's green, the corners transparent
  assert.deepEqual(at('idle', 8, 2), [0xd3, 0xf6, 0xd8, 255]);
  assert.deepEqual(at('idle', 5.4, 3.7), [0x1c, 0x1c, 0x1c, 255]);
  assert.deepEqual(at('blink', 5.4, 3.2), [0xd3, 0xf6, 0xd8, 255]);
  assert.deepEqual(at('talk', 8, 6.2), [0x1f, 0x7a, 0x52, 255]);
  assert.equal(at('idle', 0, 0)[3], 0);
  assert.equal(new Set(PICTURED_FACES.map((f) => facePicture(f).toString('base64'))).size, PICTURED_FACES.length);
  assert.equal(facePicture('idle'), facePicture('idle'));
});

test('standing still is drawn at 8 frames a second, every move at 12', () => {
  assert.equal(SPECS.find((s) => s.name === 'idle')?.fps, IDLE_FPS);
  assert.equal(IDLE_FPS, 8);
  assert.ok(SPECS.filter((s) => s.name !== 'idle').every((s) => (s.fps ?? FPS) === 12));
});

test('the cache keeps the two newest faces drawn and never a drawing under way: two checkouts do not wipe each other', () => {
  const now = 10_000_000;
  const entries = [
    { name: 'aaa', at: now - 50 },
    { name: 'bbb', at: now - 100 },
    { name: 'ccc', at: now - 200 },
    { name: 'ddd', at: now - 300 },
    { name: 'eee.part', at: now - 10 },
    { name: 'fff.part', at: now - 7_200_000 },
  ];
  // this face is ccc: aaa (the newest other) stays, bbb and ddd go, the running drawing stays, the abandoned one goes
  assert.deepEqual(staleCaches(entries, 'ccc', now), ['bbb', 'ddd', 'fff.part']);
  assert.deepEqual(staleCaches([{ name: 'ccc', at: now }], 'ccc', now), []);
});

test('the daemon draws his frames ahead, at the lowest priority, only when they are missing', () => {
  const cmd = preloadCommand(
    {},
    () => false,
    () => true,
  );
  assert.ok(cmd);
  assert.deepEqual(cmd.slice(0, 3), ['nice', '-n', '19']);
  assert.deepEqual(cmd.slice(-1), ['--frames']);
  assert.equal(
    preloadCommand(
      {},
      () => true,
      () => true,
    ),
    null,
  );
  assert.equal(
    preloadCommand(
      {},
      () => false,
      () => false,
    ),
    null,
  );
  assert.equal(
    preloadCommand(
      { BMO_FRAMES: 'off' },
      () => false,
      () => true,
    ),
    null,
  );
});

test('his pictures are kept in 256 colours: exact under 256, close over', () => {
  // a few colours and see-through: kept exactly
  const few = {
    width: 4,
    height: 1,
    data: new Uint8Array([255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 0, 0, 255, 0, 0, 255]),
  };
  const q = quantize(few);
  assert.deepEqual([...decodePng(encodeIndexed(4, 1, q.index, q.palette)).data], [...few.data]);
  // a gradient of 4 096 colours: 256, each pixel near its own
  const w = 64;
  const data = new Uint8Array(w * w * 4);
  for (let i = 0; i < w * w; i++) data.set([(i % w) * 4, Math.floor(i / w) * 4, 128, 255], i * 4);
  const g = quantize({ width: w, height: w, data });
  assert.ok(g.palette.length <= 256 * 4);
  const back = decodePng(encodeIndexed(w, w, g.index, g.palette)).data;
  let worst = 0;
  for (let i = 0; i < data.length; i++) worst = Math.max(worst, Math.abs(back[i] - data[i]));
  assert.ok(worst <= 12, `worst ${worst}`);
});
