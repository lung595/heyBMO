// The <say> block taken out of a streamed reply, the spoken sentences, and what Piper reads.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clearLang, fallbackLine, looksEnglish, SayFilter, Sentences, speakable, splitSay } from '../src/say-block.ts';

const REPLY = '<say>Hi! BMO is here. The Wi-Fi is on.</say>\n\nSalut ! Le Wi-Fi est activé, `nmcli` le dit.';

// every way to cut the reply in two or three chunks gives the same screen text and spoken text
test('a block cut anywhere, even inside a tag, comes out whole', () => {
  for (let i = 0; i <= REPLY.length; i++)
    for (const j of [i, Math.min(REPLY.length, i + 3), Math.min(REPLY.length, i + 7)]) {
      const f = new SayFilter();
      let shown = '',
        said = '';
      for (const c of [REPLY.slice(0, i), REPLY.slice(i, j), REPLY.slice(j)]) {
        const p = f.push(c);
        shown += p.shown;
        said += p.said;
      }
      const e = f.end();
      shown += e.shown;
      said += e.said;
      assert.equal(shown, 'Salut ! Le Wi-Fi est activé, `nmcli` le dit.', `cut at ${i},${j}`);
      assert.equal(said, 'Hi! BMO is here. The Wi-Fi is on.');
      assert.equal(f.found, true);
    }
});

test('the screen never sees a tag, not even half of one, while it streams', () => {
  const f = new SayFilter();
  const seen = ['<', 's', 'a', 'y', '>', 'Hi', '!', '<', '/', 'SAY', '>', 'Coucou'].map((c) => f.push(c).shown);
  assert.deepEqual(seen.join('|'), '|||||||||||Coucou');
  // a lone "<" in the text is let go once it cannot be a tag
  const g = new SayFilter();
  assert.equal(g.push('a <').shown, 'a ');
  assert.equal(g.push(' b').shown, '< b');
});

test('no block, a block after some text, a block left open', () => {
  assert.deepEqual(splitSay('Just text.'), { shown: 'Just text.', said: '' });
  assert.deepEqual(splitSay('Let me look. <say>Found it!</say> Voilà.'), {
    shown: 'Let me look. Voilà.',
    said: 'Found it!',
  });
  assert.deepEqual(splitSay('<say>Oops, BMO never closed it'), { shown: '', said: 'Oops, BMO never closed it' });
});

test('sentences: whole once their end mark is followed by a space, the rest on flush', () => {
  const s = new Sentences();
  assert.deepEqual(s.push('Hi! BMO is he'), ['Hi!']);
  assert.deepEqual(s.push('re. Wi-Fi is 3.5 GHz'), ['BMO is here.']);
  assert.deepEqual(s.push(' now… Ok'), ['Wi-Fi is 3.5 GHz now…']);
  assert.deepEqual(s.flush(), ['Ok']);
  assert.deepEqual(s.flush(), []);
});

test('the mood on the block: read even when the tag is cut inside it, never shown; unknown moods are dropped', () => {
  const reply = '<say mood="excited">Ta-da! BMO did it.</say>Voilà.';
  for (let i = 0; i <= reply.length; i++) {
    const f = new SayFilter();
    const a = f.push(reply.slice(0, i));
    const b = f.push(reply.slice(i));
    const e = f.end();
    assert.equal(a.shown + b.shown + e.shown, 'Voilà.', `cut at ${i}`);
    assert.equal(a.said + b.said + e.said, 'Ta-da! BMO did it.');
    assert.equal(f.mood, 'excited');
  }
  assert.equal(splitSay("<SAY MOOD='Sad'>Oh no.</SAY>Zut.").said, 'Oh no.');
  const f = new SayFilter();
  f.push('<say mood="angry">Grr.</say>');
  assert.equal(f.mood, undefined);
  // a lone "<" in the screen's text is not held forever
  assert.deepEqual(splitSay('2 < 3 <said> ok'), { shown: '2 < 3 <said> ok', said: '' });
});

test('sentences: one under four words waits to go with the next, and the last one comes on flush', () => {
  const s = new Sentences(4);
  assert.deepEqual(s.push('Ta-da! '), []);
  assert.deepEqual(s.push('BMO fixed your Wi-Fi! Oh. '), ['Ta-da! BMO fixed your Wi-Fi!']);
  assert.deepEqual(s.push('Yes. '), []);
  assert.deepEqual(s.push('All done now, friend. Bye'), ['Oh. Yes. All done now, friend.']);
  assert.deepEqual(s.flush(), ['Bye']);
  assert.deepEqual(new Sentences(4).push('Hi! Hello! '), []);
});

test('the first sentence goes from four words, and a long one in two at a comma', () => {
  const s = new Sentences(8, 4);
  assert.deepEqual(s.push('Done! BMO put it at thirty. Bye now, friend. '), ['Done! BMO put it at thirty.']);
  assert.deepEqual(s.push('See you. '), [], 'the next ones wait for eight words again');
  assert.deepEqual(s.push('Have fun, pal. '), ['Bye now, friend. See you. Have fun, pal.']);
  const long =
    'BMO upgraded twenty-three system packages and four Flatpak apps this morning, but I could not confirm the last two right now because the network was slow, sorry. ';
  assert.deepEqual(new Sentences(8, 4).push(long), [
    'BMO upgraded twenty-three system packages and four Flatpak apps this morning,',
    'but I could not confirm the last two right now because the network was slow, sorry.',
  ]);
  // no comma with four words on each side, or twenty-four words or fewer: whole
  assert.deepEqual(
    new Sentences(8, 4).push(
      'BMO upgraded twenty-three system packages, but I could not confirm the Flatpak apps right now, sorry. ',
    ),
    ['BMO upgraded twenty-three system packages, but I could not confirm the Flatpak apps right now, sorry.'],
  );
  assert.deepEqual(new Sentences(8, 4).push('Yes, BMO can do that for you right now if you want it. '), [
    'Yes, BMO can do that for you right now if you want it.',
  ]);
  assert.deepEqual(new Sentences().push(long), [long.trim()], 'without a first minimum, never cut');
});

test('what Piper reads: his name, no markdown, no emoji, no links', () => {
  assert.equal(speakable('Hey BMO! **B.M.O** is `here` 🎮 https://x.io/a'), 'Hey Beemo! Beemo is here the link');
  assert.equal(speakable('heyBMO rocks'), 'hey Beemo rocks');
});

test('numbers in words: codes and addresses digit by digit, years and models in pairs', () => {
  for (const [text, said] of [
    ['Connected to Livebox-1234!', 'Connected to Livebox one two three four!'],
    ['Freebox is often 192.168.1.254.', 'Freebox is often one nine two dot one six eight dot one dot two five four.'],
    ['It is 45% full, 4.2GB.', 'It is forty-five percent full, four point two GB.'],
    [
      'At 10:30 or 9:05 on the 21st, 2nd or 12th.',
      'At ten thirty or nine oh five on the twenty-first, second or twelfth.',
    ],
    [
      'In 2026 an RTX 5080, in 2005 a 1900.',
      'In twenty twenty-six an RTX fifty eighty, in two thousand five a nineteen hundred.',
    ],
    [
      'wlan0 and 5G, 12,345 files, 3000 and 100 and 7.',
      'wlan zero and five G, twelve thousand three hundred forty-five files, three thousand and one hundred and seven.',
    ],
    ['See https://192.168.1.1/admin now.', 'See the link now.'],
  ])
    assert.equal(speakable(text), said);
});

test('the fallback: a short first English sentence, else nothing', () => {
  assert.equal(looksEnglish('Your Wi-Fi is on and the screen is bright.'), true);
  assert.equal(looksEnglish('Ton Wi-Fi est activé et la luminosité est à fond.'), false);
  assert.equal(looksEnglish('Salut ! Le son est à 30 %.'), false);
  assert.equal(fallbackLine('Your Wi-Fi is on. Run `nmcli` to see it.'), 'Your Wi-Fi is on.');
  assert.equal(fallbackLine('Le Wi-Fi est activé. Tu veux autre chose ?'), '');
  assert.equal(fallbackLine(`The ${'very '.repeat(40)}long sentence is here.`), '');
  // when he speaks French too: a short first French sentence, and no other language taken for it
  assert.equal(fallbackLine('Le Wi-Fi est activé. Tu veux autre chose ?', true), 'Le Wi-Fi est activé.');
  assert.equal(fallbackLine('Lance `nmcli` pour voir. Voilà.', true), 'Lance ça pour voir.');
  assert.equal(fallbackLine('Your Wi-Fi is on. Run `nmcli` to see it.', true), 'Your Wi-Fi is on.');
  assert.equal(fallbackLine('La música está en pausa. Que descanses.', true), '');
  assert.equal(fallbackLine('Die Musik ist in der Pause.', true), '');
});

test("a sentence's language: its small words tell, a word both share or a name does not", () => {
  for (const s of [
    'BMO a mis la musique en pause !',
    "C'est l'heure de la musique !",
    'C’est prêt.',
    'Connecté !',
    'On a gagné la partie.',
  ])
    assert.equal(clearLang(s), 'fr', s);
  for (const s of ['Done! BMO paused the music.', 'Here is the café you like.', 'It is on my screen.'])
    assert.equal(clearLang(s), 'en', s);
  // a title is not the sentence's language
  assert.equal(clearLang('Je mets The Dark Side of the Moon !'), 'fr');
  assert.equal(clearLang('Here is La Vie en Rose!'), 'en');
  for (const s of [
    'BMO lance The Dark Side of the Moon !',
    'Okay!',
    'Pause.',
    'Playing Minecraft Volume Alpha by C418!',
  ])
    assert.equal(clearLang(s), null, s);
});

test('sentences: French and English never go together, short as they are', () => {
  const s = new Sentences(8, 4);
  assert.deepEqual(s.push("C'est fait. The music is paused. Okay! "), ["C'est fait."]);
  assert.deepEqual(s.push("J'attends. "), ['The music is paused. Okay!']);
  assert.deepEqual(s.flush(), ["J'attends."]);
});
