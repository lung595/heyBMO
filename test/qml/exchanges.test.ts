// The chat's timeline as data (qml/chat/exchanges.mjs): what the daemon's events make of the exchanges.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  asked,
  blocks,
  changesOf,
  fromHistory,
  richText,
  startsConversation,
  statSegments,
  topicOf,
  withCmd,
  withOutput,
  withoutExchange,
  withWidget,
} from '../../qml/chat/exchanges.mjs';

test('history: one exchange per question, a reply still streaming on the last', () => {
  const messages = [
    { role: 'bmo', text: 'orphan', at: 0 },
    { role: 'user', text: 'a', at: 1, tools: ['volume'] },
    { role: 'bmo', text: 'ra', at: 2, stats: { tps: 1 } },
    { role: 'user', text: 'b', at: 3 },
  ];
  const list: any[] = fromHistory({ messages, busy: true, reply: 'so far', cmds: [{ id: 'x' }] });
  assert.deepEqual(
    list.map((e: { ask: string; reply: string }) => [e.ask, e.reply]),
    [
      ['a', 'ra'],
      ['b', 'so far'],
    ],
  );
  assert.deepEqual(list[0].tools, ['volume']);
  assert.deepEqual(list[1].cmds, [{ id: 'x' }]);
});

test('history: a reply cut short says so; each exchange keeps its session', () => {
  const list: any[] = fromHistory({
    messages: [
      { role: 'user', text: 'a', at: 1, session: 's1' },
      { role: 'bmo', text: 'il était', at: 2, interrupted: true },
      { role: 'user', text: 'b', at: 3, session: 's1' },
      { role: 'bmo', text: '', at: 4, interrupted: true },
      { role: 'user', text: 'c', at: 5, session: 's2' },
    ],
  });
  assert.deepEqual(
    list.map((e) => e.reply),
    ['il était\n⚠ Interrupted', '⚠ Interrupted', ''],
  );
  assert.deepEqual(
    list.map((_, i) => startsConversation(list, i)),
    [false, false, true],
  );
  // an exchange from before the sessions were kept starts nothing
  assert.equal(startsConversation([{ session: '' }, { session: 's' }], 1), false);
});

test('delete: the exchange on screen stays; deleted, the nearest one comes', () => {
  const ex = [{ at: 1 }, { at: 2 }, { at: 3 }, { at: 4 }];
  const ats = (r: { exchanges: { at: number }[]; selected: number }) => [r.exchanges.map((e) => e.at), r.selected];
  // another one goes: the same exchange stays on screen
  assert.deepEqual(ats(withoutExchange(ex, 2, 1)), [[2, 3, 4], 1]);
  assert.deepEqual(ats(withoutExchange(ex, 1, 4)), [[1, 2, 3], 1]);
  // the one on screen goes: the next one, or the one before at the end
  assert.deepEqual(ats(withoutExchange(ex, 1, 2)), [[1, 3, 4], 1]);
  assert.deepEqual(ats(withoutExchange(ex, 3, 4)), [[1, 2, 3], 2]);
  assert.deepEqual(ats(withoutExchange([{ at: 1 }], 0, 1)), [[], -1]);
  // not there: nothing changes
  assert.deepEqual(ats(withoutExchange(ex, 2, 9)), [[1, 2, 3, 4], 2]);
});

test('topic: the first tool, else the first three words', () => {
  assert.deepEqual(topicOf({ tools: ['wifi', 'volume'] }), { icon: 'wifi', label: 'wi-fi' });
  assert.deepEqual(topicOf({ tools: [], ask: 'mets de la musique' }), { icon: 'chat_bubble', label: 'mets de la' });
  assert.deepEqual(topicOf(null), { icon: 'chat_bubble', label: '' });
});

test('commands: added, updated with their output kept, output appended', () => {
  let e = withCmd({ ask: 'x' }, { id: 'c', state: 'ask' });
  e = withOutput(e, 'c', 'hi ');
  e = withCmd(e, { id: 'c', state: 'running' });
  e = withOutput(e, 'c', 'there');
  assert.deepEqual(e.cmds, [{ id: 'c', state: 'running', out: 'hi there' }]);
});

test('cards: each once; what changed since before', () => {
  const e = withWidget(withWidget({ widgets: [] }, 'audio'), 'audio');
  assert.deepEqual(e.widgets, ['audio']);
  e.before = { audio: { Volume: '47%', Output: 'A' } };
  assert.deepEqual(changesOf(e, { audio: { Volume: '30%', Output: 'A' } }), ['Volume 47% → 30%']);
});

test('recall: what was asked, repeats in a row once', () => {
  assert.deepEqual(asked([{ ask: 'a' }, { ask: 'a' }, { ask: '' }, { ask: 'b' }, { ask: 'a' }]), ['a', 'b', 'a']);
});

test('strip: speed and tokens of the reply, cost and context of the conversation', () => {
  const stats = { tps: 42, in: 1500, out: 20, cost: 0.01, conv: 0.25, ctx: 5000, window: 200000 };
  const segs = statSegments({ stats }, [{ stats }]);
  assert.deepEqual(
    segs.map((s: { value: string }) => s.value),
    ['42', '1.5k / 20', '$0.25', '3%'],
  );
  assert.deepEqual(statSegments(null, []), []);
});

test('rich text: code becomes copy links, the rest is escaped', () => {
  const r = richText('run `ls -a` <now>\n```sh\necho hi\n```');
  assert.deepEqual(r.codes, ['ls -a', 'echo hi']);
  assert.match(r.html, /^run <a href="copy:0">ls -a<\/a> &lt;now&gt;<br><a href="copy:1">echo hi<\/a><br>$/);
  // markup inside code stays text too: the reply draws as rich text
  assert.doesNotMatch(richText('`<img src=x>`\n```\n<b>y</b>\n```').html, /<img|<b>/);
  // any language tag stays out of the code: digits, signs, capitals
  assert.deepEqual(richText('```python3\nprint(1)\n```').codes, ['print(1)']);
  assert.deepEqual(richText('```c++\nint x;\n```').codes, ['int x;']);
  assert.deepEqual(richText('```Bash\nls\n```').codes, ['ls']);
});

test('rich text: markdown drawn, not shown (bold, italic, lists, headings), still escaped', () => {
  const h = richText('**Oui**, il *pleut*.\n- un\n* deux\n1. trois\n## Titre <x>').html;
  assert.match(h, /<b>Oui<\/b>, il <i>pleut<\/i>\./);
  assert.match(h, /<br>• un<br>• deux<br>1\. trois<br><b>Titre &lt;x&gt;<\/b>/);
  assert.doesNotMatch(h, /\*\*|^- |## /);
  // a star in a word or a code stays as it is
  assert.match(richText('2 * 3 * 4').html, /2 \* 3 \* 4/);
  assert.deepEqual(richText('`a**b**`').codes, ['a**b**']);
});

test('rich text: web links open, their title shown instead of the long URL; only http and https', () => {
  const h = richText(
    'Voir [les notes](https://github.com/niri-wm/niri/releases?a=1&b=2) ou https://www.example.org/x/y.',
  ).html;
  assert.match(
    h,
    /<a href="https:\/\/github\.com\/niri-wm\/niri\/releases\?a=1&amp;b=2"><span style="[^"]*">les notes<\/span><\/a>/,
  );
  assert.match(h, /<a href="https:\/\/www\.example\.org\/x\/y"><span style="[^"]*">example\.org<\/span><\/a>\./);
  assert.doesNotMatch(richText('[x](javascript:alert(1)) [y](file:///etc/passwd)').html, /href="(javascript|file)/);
  assert.doesNotMatch(richText('[a"b](https://e.com/"onclick=x)').html, /"onclick/);
});

test('blocks: the Sources line becomes chips, one per site, out of the text', () => {
  const reply =
    'niri 26.04 apporte X.\n\n**Sources :** [Release 26.04](https://github.com/niri-wm/niri/releases/tag/v26.04), [Wiki](https://www.yalter.github.io/niri/), [Reddit](https://reddit.com/r/niri/x)';
  const parts = blocks(reply, false);
  assert.deepEqual(parts[0], { kind: 'text', text: 'niri 26.04 apporte X.' });
  assert.deepEqual(parts[1], {
    kind: 'sources',
    items: [
      { title: 'Release 26.04', site: 'github.com', url: 'https://github.com/niri-wm/niri/releases/tag/v26.04' },
      { title: 'Wiki', site: 'yalter.github.io', url: 'https://www.yalter.github.io/niri/' },
      { title: 'Reddit', site: 'reddit.com', url: 'https://reddit.com/r/niri/x' },
    ],
  });
  // as a list under the word, and the same page twice kept once
  const list = blocks('Texte.\nSources:\n- [A](https://a.com/1)\n- [A bis](https://a.com/1)\n- https://b.org/2', false);
  assert.deepEqual(
    (list[1] as { items: { site: string }[] }).items.map((i: { site: string }) => i.site),
    ['a.com', 'b.org'],
  );
  // no Sources line: nothing changes
  assert.equal(blocks('Juste [un lien](https://a.com).', false).length, 1);
});
