// The settings page's search (qml/settings/search.mjs, taken from Shelf's SettingsSearch.js), the page's entries
// (entries.mjs) and what BMO plays when a setting changes (reactions.mjs).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULTS } from '../../qml/settings/defaults.mjs';
import { BY_ID, CHOICES, choicesOf, choiceValue, ENTRIES, LISTS, SECTIONS } from '../../qml/settings/entries.mjs';
import { farCorner, reaction } from '../../qml/settings/reactions.mjs';
import { GLOSSARY, group, marked, prepare, search, words } from '../../qml/settings/search.mjs';

const index = prepare(ENTRIES);
const ids = (q: string) => search(index, q).map((r: any) => r.id);
const first = (q: string) => search(index, q)[0];

test('accents and case are folded, and each letter keeps its place for the highlight', () => {
  assert.deepEqual(
    words('Dictée ÉCRITE').map((w: any) => w.t),
    ['dictee', 'ecrite'],
  );
  assert.deepEqual(
    words('é-a').map((w: any) => w.at),
    [[0], [2]],
  );
  // a decomposed accent (e + combining acute) is one letter
  assert.deepEqual(
    words('de\u{301}j').map((w: any) => w.t),
    ['dej'],
  );
  assert.deepEqual(ids('MÉMOIRE VIDÉO'), ids('memoire video'));
  assert.equal(first('mémoire vidéo').id, 'localMemory');
});

test('French words find the English settings through the glossary, and say how', () => {
  for (const [q, id, how] of [
    ['voix', 'voice', 'voix → speak'],
    ['presse-papiers', 'clipboard', 'presse papiers → clipboard'],
    ['clé api', 'key', 'clé → key'],
    ['hiver', 'winterOutfit', 'hiver → winter'],
    ['raccourci', 'shortcutKeys', 'raccourci → shortcut'],
    ['journal erreurs', 'logs', 'journal erreurs → logs'],
    ['effacer historique', 'history', 'historique → history'],
  ]) {
    const r = first(q);
    assert.equal(r.id, id, q);
    assert.ok(r.how.includes(how), q + ': ' + r.how);
  }
  // every glossary key is folded already, so a typed accent reaches it
  for (const k of Object.keys(GLOSSARY)) assert.equal(words(k)[0].t, k, k);
});

test('Bar & Island: its own section after Appearance, found in French and English', () => {
  assert.equal(SECTIONS[2].id, 'bar');
  for (const [q, id] of [
    ['veille', 'miniStandby'],
    ['standby', 'miniStandby'],
    ['survol', 'miniWakeDelay'],
    ['hover', 'miniWakeDelay'],
    ['pixel', 'miniStyle'],
    ['barre', 'miniWidget'],
    ['widget', 'miniWidget'],
    ['écrans', 'miniScreens'],
    ['mode nuit', 'miniSleep'],
    ['dormir', 'miniSleep'],
    ['notifications', 'miniKinds'],
    // BMO himself resting is General's, not his face's standby
    ['sleep after', 'sleepAfter'],
    ['inactif', 'sleepAfter'],
  ])
    assert.equal(first(q).id, id, q);
  // every one of BMO in the bar's settings is a row of it
  for (const key of Object.keys(DEFAULTS).filter((k) => k.startsWith('mini')))
    assert.equal(BY_ID[key].section, 'bar', key);
});

test('the small words carry nothing: a sentence finds what its meaningful words find', () => {
  assert.deepEqual(ids('comment changer la langue'), ids('langue'));
  assert.deepEqual(ids('langue'), ['chatLang', 'speakLang', 'voiceLang']);
  assert.deepEqual(search(index, 'le la de'), []);
});

test('a typo is forgiven from 4 letters, two from 8, a glossary typo from 6', () => {
  assert.equal(first('clipbord').id, 'clipboard');
  assert.deepEqual(first('clipbord').how, ['clipbord → clipboard']);
  assert.equal(first('dictionnary').id, 'dictWords');
  assert.equal(first('dicsionnaire').id, 'dictWords');
  assert.deepEqual(first('dicsionnaire').how, ['dicsionnaire → dictionary']);
  assert.ok(ids('lnaguage').includes('chatLang'), 'two letters swapped');
  // 3 letters: no typo, only a start
  assert.deepEqual(ids('dnc'), []);
  // "video" is one letter from the glossary's "vider" (erase): not read as it
  assert.ok(!ids('vidéo').includes('history'));
});

test('a word being typed finds what it starts, ranked by where it was found', () => {
  assert.equal(first('spid').id, 'motion');
  // the label before the help, equal scores in the page's order
  assert.deepEqual(ids('dance').slice(0, 2), ['danceMusic', 'thinkDance']);
});

test('nothing holds every word: the closest settings come, marked partial', () => {
  const r = search(index, 'winter zzzqqq');
  assert.equal(r[0].id, 'winterOutfit');
  assert.equal(r[0].all, false);
  assert.deepEqual(search(index, 'zzzqqq'), []);
  assert.deepEqual(search(index, ''), []);
  assert.deepEqual(search(index, 42 as any), []);
});

test('the results by section: counts for the rail, the best of each, the first for Enter', () => {
  const g: any = group(search(index, 'dictée'), BY_ID);
  // general: the voice keys; system: Dependencies and its dictation card
  assert.deepEqual(g.counts, { general: 2, voice: 4, system: 2 });
  assert.equal(g.firsts.voice, 'voiceLang');
  assert.deepEqual(g.first, { id: 'voiceLang', section: 'voice' });
});

test('install, whisper or voice finds the installer in Settings › System', () => {
  for (const words of ['install', 'whisper', 'voice', 'installer la voix', 'désinstaller']) {
    const g: any = group(search(index, words), BY_ID);
    assert.ok(g.counts.system > 0, words);
  }
  assert.equal((group(search(index, 'install whisper'), BY_ID) as any).firsts.system, 'depDictation');
  assert.equal((group(search(index, 'install voice'), BY_ID) as any).firsts.system, 'depVoice');
});

test('the highlight wraps the ranges and escapes the rest', () => {
  const r = first('voix');
  assert.equal(marked(BY_ID[r.id].label, r.label, '[', ']'), '[Speak] replies');
  assert.equal(marked('a <b> & c', [[2, 5]], '[', ']'), 'a [&lt;b&gt;] &amp; c');
});

test('the entries: one per row, in a section of the rail, every setting of the store placed', () => {
  assert.equal(SECTIONS.length, 9);
  assert.equal(new Set(ENTRIES.map((e: any) => e.id)).size, ENTRIES.length);
  for (const e of ENTRIES) {
    assert.ok(
      SECTIONS.some((s: any) => s.id === e.section),
      e.id,
    );
    assert.ok(e.label && e.help && e.icon && e.keywords.length, e.id);
  }
  for (const s of SECTIONS)
    assert.ok(
      ENTRIES.some((e: any) => e.section === s.id),
      s.id,
    );
  // the store's settings have their row (the provider and model are Brain's; voiceBack is the speaker button's)
  for (const key of Object.keys(DEFAULTS))
    assert.ok(BY_ID[key] || ['provider', 'model', 'voiceBack'].includes(key), key);
});

test('BMO plays every setting the page changes, and the brain and trust from the daemon', () => {
  for (const [key, values] of [
    ['motion', ['smooth', 'spiderverse']],
    ['danceMusic', [true, false]],
    ['winterOutfit', [true, false]],
    ['thinkDance', ['off', 'busy', 'new']],
    ['voice', ['off', 'dictation', 'always']],
    ['speakLang', ['auto', 'fr', 'en']],
    ['voiceEngine', ['light', 'expressive', 'auto']],
    ['expressiveVoice', ['hybrid-bmo', 'hybrid-fish', 'm3', 'fish', 'fast', 'voxcpm2']],
    ['chatLang', ['fr', 'en', 'auto']],
    ['voiceLang', ['fr', 'en', 'auto']],
    ['dictationEngine', ['whisper', 'cohere']],
    ['shortcut', ['last', 'island']],
    ['trust', ['ask', 'readonly', 'all']],
  ] as const)
    for (const v of values) {
      const r = reaction(key, v, {});
      assert.ok(r?.title && r.sub, key + '=' + v);
    }
  assert.equal(reaction('chatLang', 'en', {})!.bubble, 'Hi!');
  assert.equal(reaction('voiceLang', 'fr', { listenSign: 'glow' })!.sign, 'glow');
  assert.equal(reaction('dictationEngine', 'cohere', {})!.title, 'Cohere Nano');
  assert.match(reaction('dictationEngine', 'cohere', {})!.sub!, /processor/);
  assert.equal(
    reaction('brain', 'claude', { model: 'Claude Sonnet 5.5', provider: 'Claude' })!.title,
    'Claude Sonnet 5.5',
  );
  // in winter he puts his sweater on or takes it off; out of it, he nods
  assert.equal(reaction('winterOutfit', true, { winter: true })!.act, 'sweater');
  assert.equal(reaction('winterOutfit', false, { winter: true })!.act, 'sweaterOff');
  assert.equal(reaction('winterOutfit', true, {})!.act, 'nod');
  assert.equal(reaction('nothing', 1, {}), null);
});

test('his card goes to the corner farthest from the pointer, never over the rail', () => {
  const sheet = { w: 720, h: 528 };
  const card = { w: 200, h: 160 };
  assert.deepEqual(farCorner({ x: 600, y: 450 }, sheet, 96, card), { x: 108, y: 76 });
  assert.deepEqual(farCorner({ x: 200, y: 100 }, sheet, 96, card), { x: 492, y: 348 });
  assert.deepEqual(farCorner(null, sheet, 96, card), { x: 492, y: 348 });
});

test('what BMO may change himself: real rows with their defaults among the choices, every other value refused', () => {
  for (const [key, values] of Object.entries(CHOICES)) {
    assert.ok(BY_ID[key] && !BY_ID[key].soon, key);
    const d = (DEFAULTS as Record<string, unknown>)[key];
    for (const v of LISTS.includes(key) ? (d as string[]) : [d]) assert.ok(String(v) in values, key);
  }
  // never the brain, the permissions or the history
  for (const key of ['provider', 'model', 'trust', 'clipboard', 'history'])
    assert.equal(choiceValue(key, 'x'), undefined);
  assert.equal(choiceValue('voice', 'always'), 'always');
  assert.equal(choiceValue('voice', 'loud'), undefined);
  assert.equal(choiceValue('voice', 'constructor'), undefined);
  assert.equal(choiceValue('toString', 'x'), undefined);
  assert.equal(choiceValue('danceMusic', 'false'), false);
  assert.equal(choiceValue('danceMusic', 'true'), true);
  // Bar & Island: as the store keeps them, on and off as booleans, the delays as numbers, the kinds as a list
  assert.equal(choiceValue('miniIsland', 'true'), true);
  assert.equal(choiceValue('miniStandby', '30000'), 30000);
  assert.equal(choiceValue('miniWakeDelay', '-1'), -1);
  assert.equal(choiceValue('miniWakeDelay', '700'), undefined);
  assert.equal(choiceValue('miniStyle', 'pixel'), 'pixel');
  assert.deepEqual(choiceValue('miniKinds', 'messages,screenshots,messages'), ['messages', 'screenshots']);
  assert.deepEqual(choiceValue('miniKinds', ''), []);
  assert.equal(choiceValue('miniKinds', 'messages,spam'), undefined);
  const kinds: any = choicesOf(DEFAULTS).find((x: { key: string }) => x.key === 'miniKinds');
  assert.equal(kinds.value, 'messages,email,calendar,system,downloads,other');
  assert.equal(kinds.many, true);
  assert.equal(kinds.section, 'Bar & Island');
  const list = choicesOf({ ...DEFAULTS, danceMusic: false });
  assert.deepEqual(
    list.find((x: { key: string }) => x.key === 'danceMusic'),
    {
      key: 'danceMusic',
      label: 'Dance to music',
      section: 'Appearance',
      value: 'false',
      choices: { true: 'On', false: 'Off' },
    },
  );
});
