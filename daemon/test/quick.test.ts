// Quick commands: which orders are done without a model and with which tool call, what stays for the model, the
// questions BMO asks when something is missing, and the honest words when a tool refuses.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { type Call, clean, matchQuick, OPENERS, opened } from '../src/quick.ts';
import { inWords as words } from '../src/say-block.ts';

// the first of a reply's lines, so the expected words are fixed
const first = () => 0;

const OUT: Record<string, string> = {
  'wifi list':
    'Wi-Fi enabled\nwlp1s0:wifi:connected:Maison\n*:Maison:78:WPA2\n :Livebox-1234:64:WPA2\n:Freebox-ABCD:51:WPA2',
  'bluetooth status':
    'Bluetooth powered: yes\nAA:BB:CC:DD:EE:01\tSony WH-1000XM5\tnot connected\t80%\nAA:BB:CC:DD:EE:02\tLogitech MX Master 3\tconnected\t55%',
  'audio_output list':
    '* alsa_output.pci-0000_0c_00.4.analog-stereo\tSpeakers\n  bluez_output.AA_BB_CC_DD_EE_01.1\tSony WH-1000XM5',
  'list_apps firefox': 'firefox\tFirefox',
  'list_apps studio': 'code\tVisual Studio Code\ncode-insiders\tVisual Studio Code Insiders',
  'volume status': 'Audio Status:\nOutput: 40% (max: 100%)\nInput: 80%',
  'screen status':
    'Available devices:\nintel_backlight (backlight)\n\nDevice: intel_backlight - Brightness: 55%\nNight mode: off',
  'power_profile status': 'battery 80% Discharging\nprofile: balanced',
};
// a fake bmo-pc: every call kept, the reads answered from OUT, the rest ok
function pc(fail?: string, ok = false) {
  const calls: [string, Record<string, unknown>][] = [];
  const call: Call = async (tool, args) => {
    calls.push([tool, args]);
    if (fail) return { ok, text: fail };
    return { ok: true, text: OUT[`${tool} ${args.action ?? args.query ?? ''}`.trim().toLowerCase()] ?? 'ok' };
  };
  return { calls, call };
}
async function run(text: string, fail?: string, ok = false) {
  const qk = matchQuick(text, 'auto', first);
  if (!qk) return null;
  const p = pc(fail, ok);
  const out = await qk.run(p.call);
  return { lang: qk.lang, out, calls: p.calls };
}

test('the orders done without a model, in French and English, and the call each one makes', async () => {
  const cases: [string, string, Record<string, unknown>][] = [
    ['coupe le bluetooth', 'bluetooth', { action: 'off' }],
    ['BMO, active le Bluetooth stp', 'bluetooth', { action: 'on' }],
    ['turn off bluetooth', 'bluetooth', { action: 'off' }],
    ['désactive le wifi', 'wifi', { action: 'off' }],
    ['mets le son à 30', 'volume', { action: 'set', value: 30 }],
    ['volume à 75 %', 'volume', { action: 'set', value: 75 }],
    ['set the volume to 20%', 'volume', { action: 'set', value: 20 }],
    ['monte le son', 'volume', { action: 'up' }],
    ['moins fort', 'volume', { action: 'down' }],
    ['mets la musique en pause', 'media_control', { action: 'pause' }],
    ['chanson suivante', 'media_control', { action: 'next' }],
    ['next track', 'media_control', { action: 'next' }],
    ['baisse la luminosité à 40 %', 'screen', { action: 'brightness', value: 40 }],
    ['active le mode nuit', 'screen', { action: 'night_on' }],
    ["passe en mode économie d'énergie", 'power_profile', { action: 'set', profile: 'power-saver' }],
    ['active le mode ne pas déranger', 'notifications', { action: 'dnd', on: true }],
    ['montre-moi les réglages audio', 'show_widget', { name: 'audio' }],
    ['fais un backflip', 'bmo_act', { move: 'backflip' }],
    ['fais 3 saltos arrière', 'bmo_act', { move: 'backflip', times: 3 }],
    ['fais une roue', 'bmo_act', { move: 'cartwheel' }],
    ['un peu moins fort', 'volume', { action: 'down' }],
    ['stop la musique', 'media_control', { action: 'pause' }],
    ['luminosité à 30%', 'screen', { action: 'brightness', value: 30 }],
    ['coupe les notifications', 'notifications', { action: 'dnd', on: true }],
    [
      'va sur le bureau 2',
      'run_shell',
      { command: 'niri msg action focus-workspace 2', why: 'Switch to workspace 2.' },
    ],
    ['passe le thème en sombre', 'dms_ipc', { target: 'theme', function: 'dark', why: 'Switch the theme to dark.' }],
    // casual: no accents, no article, a word left out
    ['monte le volume a 70', 'volume', { action: 'set', value: 70 }],
    ['monte un peu le son', 'volume', { action: 'up' }],
    ['turn up the volume', 'volume', { action: 'up' }],
    ['mets pause', 'media_control', { action: 'pause' }],
    ['passe a la suivante', 'media_control', { action: 'next' }],
    ['wifi off', 'wifi', { action: 'off' }],
    ['bluetooth on', 'bluetooth', { action: 'on' }],
    ['luminosite 30', 'screen', { action: 'brightness', value: 30 }],
    ['baisse la luminosite', 'screen', { action: 'brightness', value: 45 }],
    ['turn up the brightness', 'screen', { action: 'brightness', value: 65 }],
    ['mode nuit', 'screen', { action: 'night_on' }],
    ['passe en mode sombre', 'dms_ipc', { target: 'theme', function: 'dark', why: 'Switch the theme to dark.' }],
    ['ne pas deranger', 'notifications', { action: 'dnd', on: true }],
    ['remets les notifs', 'notifications', { action: 'dnd', on: false }],
    ['bureau 2', 'run_shell', { command: 'niri msg action focus-workspace 2', why: 'Switch to workspace 2.' }],
    ['coupe le son', 'volume', { action: 'mute' }],
    ['coupe le son steuplait', 'volume', { action: 'mute' }],
    ['met le son a 30', 'volume', { action: 'set', value: 30 }],
    ['le son a 20', 'volume', { action: 'set', value: 20 }],
    ['monte le son a fond', 'volume', { action: 'set', value: 100 }],
    ['met pause svp', 'media_control', { action: 'pause' }],
    ['mets de la musique', 'media_control', { action: 'play' }],
    ["la chanson d'avant", 'media_control', { action: 'previous' }],
    ['eteint le bluetooth', 'bluetooth', { action: 'off' }],
    ['luminosite au max', 'screen', { action: 'brightness', value: 100 }],
    ['active le mode sombre', 'dms_ipc', { target: 'theme', function: 'dark', why: 'Switch the theme to dark.' }],
    ['active les notifs', 'notifications', { action: 'dnd', on: false }],
    ['mode perf', 'power_profile', { action: 'set', profile: 'performance' }],
    ['coupe le blutooth', 'bluetooth', { action: 'off' }],
    ['active la wifi', 'wifi', { action: 'on' }],
    ['allume le wi fi', 'wifi', { action: 'on' }],
    ["mets l'écran à 50", 'screen', { action: 'brightness', value: 50 }],
    ['monte le son de 10', 'volume', { action: 'up', value: 10 }],
    ['coupe la musique', 'media_control', { action: 'pause' }],
    ['go back a song', 'media_control', { action: 'previous' }],
    ['turn the volume up a bit', 'volume', { action: 'up' }],
    ['lower the volume', 'volume', { action: 'down' }],
    ['dim the screen', 'screen', { action: 'brightness', value: 45 }],
    ['night mode off', 'screen', { action: 'night_off' }],
    ['do not disturb', 'notifications', { action: 'dnd', on: true }],
    ['coupe le son bmo', 'volume', { action: 'mute' }],
    ['chanson suivante bmo', 'media_control', { action: 'next' }],
    ['le son plus bas', 'volume', { action: 'down' }],
    ['musique en pause', 'media_control', { action: 'pause' }],
    ['change de musique', 'media_control', { action: 'next' }],
    ['luminosité plus forte', 'screen', { action: 'brightness', value: 65 }],
    ['passe en clair', 'dms_ipc', { target: 'theme', function: 'light', why: 'Switch the theme to light.' }],
    ['active le mode economie', 'power_profile', { action: 'set', profile: 'power-saver' }],
    ['mode economie d energie', 'power_profile', { action: 'set', profile: 'power-saver' }],
    ['bureau numero 3', 'run_shell', { command: 'niri msg action focus-workspace 3', why: 'Switch to workspace 3.' }],
    ['niveau batterie', 'power_profile', { action: 'status' }],
    ['mute', 'volume', { action: 'mute' }],
    [
      'connecte-toi au wifi Livebox-1234 avec le mot de passe soleil42',
      'wifi',
      { action: 'connect', ssid: 'Livebox-1234', password: 'soleil42' },
    ],
  ];
  for (const [text, tool, args] of cases) {
    const r = await run(text);
    assert.ok(r, text);
    assert.deepEqual(r.calls.at(-1), [tool, args], text);
    assert.ok(r.out?.screen && r.out.say, text);
  }
});

test('every update on its card, in one call; "mets à jour Firefox" is the model\'s', async () => {
  for (const t of [
    'mets a jour pc',
    'mets à jour le PC',
    'fais les mises à jour',
    'maj du pc',
    'mets à jour',
    'lance les maj',
    'update le pc',
  ])
    assert.deepEqual((await run(t))?.calls, [['install_updates', {}]], t);
  for (const t of ['update my PC', 'install the updates', 'run all updates'])
    assert.deepEqual((await run(t))?.calls, [['install_updates', {}]], t);
  assert.equal(matchQuick('mets à jour firefox'), null);
  assert.equal(matchQuick('il y a des mises à jour ?'), null);
  const done =
    'system packages: done\nFlatpak apps: done\nrestart needed: yes\nchanges:\nkernel\t6.1-1\t6.2-1\tupdated\nfoo\t1-1\t2-1\tfailed';
  const r = await run('mets a jour pc', done, true);
  assert.equal(
    r?.out?.screen,
    '1 mis à jour, 1 raté. Il faudra redémarrer le PC.\n\n| Paquet | Avant | Après | État |\n|---|---|---|---|\n| foo | 1-1 | 2-1 | raté |\n| kernel | 6.1-1 | 6.2-1 | mis à jour |',
  );
  assert.equal(r?.out?.mood, 'sad');
  // a DMS plugin holding the user's changes: kept, counted apart, listed after the failures
  const kept = await run(
    'mets a jour pc',
    'system packages: done\nFlatpak apps: done\nDMS plugins: done\nrestart needed: no\nchanges:\nkernel\t6.1-1\t6.2-1\tupdated\nShelf (plugin)\t1.0\t\tkept',
    true,
  );
  assert.equal(
    kept?.out?.screen,
    '1 mis à jour, 1 plugin gardé (modifs locales).\n\n| Paquet | Avant | Après | État |\n|---|---|---|---|\n| Shelf (plugin) | 1.0 | – | gardé (modifs locales) |\n| kernel | 6.1-1 | 6.2-1 | mis à jour |',
  );
  const none = await run(
    'mets a jour pc',
    'system packages: done\nFlatpak apps: done\nrestart needed: no\nchanges: none',
    true,
  );
  assert.match(none?.out?.screen ?? '', /^Rien à mettre à jour/);
  // a failure with no change read: its words
  const bad = await run('mets a jour pc', 'system packages: failed (exit 1)\nno network\nchanges: none');
  assert.match(bad?.out?.screen ?? '', /^Je n'ai pas pu : system packages: failed/);
  assert.match((await run('mets a jour pc', 'Denied by the user.'))?.out?.screen ?? '', /je n'y touche pas/);
});

test('an app closed by name; no window of it, or "ferme la fenêtre": the model', async () => {
  let r = await run('ferme Firefox');
  assert.deepEqual(r?.calls, [['close_window', { app: 'Firefox' }]]);
  assert.equal(r?.out?.screen, 'Firefox fermé.');
  r = await run('quit feishin');
  assert.deepEqual(r?.calls, [['close_window', { app: 'feishin' }]]);
  r = await run('ferme Gimp', 'no open window of Gimp (list_windows shows them)');
  assert.equal(r?.out, null);
  assert.equal(matchQuick('ferme la fenêtre'), null);
  assert.equal(matchQuick('ferme le wifi')?.lang, 'fr');
});

test('a random album, of an artist when named', async () => {
  assert.deepEqual((await run('lance un album aleatoire sur feishin'))?.calls, [
    ['play_music', { action: 'random', kind: 'album', name: '' }],
  ]);
  assert.deepEqual((await run('joue un album au hasard de C418'))?.calls, [
    ['play_music', { action: 'random', kind: 'album', name: '', artist: 'C418' }],
  ]);
  assert.deepEqual((await run('play a random album'))?.calls, [
    ['play_music', { action: 'random', kind: 'album', name: '' }],
  ]);
});

test('an artist named loosely: "mets du …"; nothing found, the model', async () => {
  assert.deepEqual((await run('mets du Daft Punk'))?.calls, [['play_music', { kind: 'artist', name: 'Daft Punk' }]]);
  assert.equal((await run('mets du jazz', 'Feishin has no album by "jazz".'))?.out, null);
});

test('a value is looked up first: the app, the headset, the output; the reply names it in the user language', async () => {
  let r = await run('ouvre Firefox');
  assert.deepEqual(r?.calls, [
    ['list_apps', { query: 'Firefox' }],
    ['open_app', { id: 'firefox' }],
  ]);
  assert.equal(r?.out?.screen, "J'ouvre Firefox.");
  r = await run('connecte mon casque bluetooth');
  assert.deepEqual(r?.calls.at(-1), ['bluetooth', { action: 'connect', address: 'AA:BB:CC:DD:EE:01' }]);
  assert.equal(r?.out?.screen, 'Sony WH-1000XM5 connecté.');
  r = await run('deconnecte mon casque');
  assert.deepEqual(r?.calls.at(-1), ['bluetooth', { action: 'disconnect', address: 'AA:BB:CC:DD:EE:01' }]);
  assert.equal(r?.out?.screen, 'Sony WH-1000XM5 déconnecté.');
  // two that fit, one connected: that one is cut
  const two: Call = async (_tool, args) => ({
    ok: true,
    text:
      args.action === 'status'
        ? 'AA:BB:CC:DD:EE:01\tSony WH-1000XM5\tnot connected\nAA:BB:CC:DD:EE:02\tSony WF-1000XM4\tconnected'
        : 'ok',
  });
  assert.equal(
    (await matchQuick('disconnect my sony', 'auto', first)?.run(two))?.screen,
    'Sony WF-1000XM4 disconnected.',
  );
  r = await run('mets le son sur le casque');
  assert.deepEqual(r?.calls.at(-1), ['audio_output', { action: 'set', name: 'bluez_output.AA_BB_CC_DD_EE_01.1' }]);
  r = await run('play the sound through the speakers');
  assert.equal(r?.lang, 'en');
  assert.equal(r?.out?.screen, 'Sound goes to Speakers.');
});

test('something missing: one short question, and nothing changed', async () => {
  let r = await run('connecte-toi au wifi');
  assert.deepEqual(r?.calls, [['wifi', { action: 'list' }]]);
  assert.equal(r?.out?.screen, 'Quel réseau ? Je vois : Maison, Livebox-1234, Freebox-ABCD.');
  r = await run("connecte-toi au wifi Freebox-ABCD avec l'IP fixe 192.168.1.50");
  assert.deepEqual(r?.calls, []);
  assert.match(
    r?.out?.screen ?? '',
    /^Pour l'IP fixe 192\.168\.1\.50 sur Freebox-ABCD, quelle passerelle .*192\.168\.1\.1 ou 192\.168\.1\.254/,
  );
});

test('what stays for the model: questions, two orders, unknown words, an app it cannot pick', async () => {
  for (const text of [
    'pourquoi le bluetooth ne marche pas ?',
    'coupe le bluetooth et ouvre firefox',
    'mets à jour firefox',
    'pourquoi ma batterie se vide si vite ?',
    'la batterie de mon casque',
    'coupe le son de spotify',
    'mets en sourdine spotify',
    'mute the mic',
    'coupe le micro',
    'remets le son à 30 dans 5 minutes',
    "baisse la luminosité de l'écran externe",
    'mode nuit à 22h',
    "ne pas déranger jusqu'à 18h",
    'quel jour on est demain ?',
    "c'est quoi la date de sortie de gta 6",
    'what day is christmas',
    'bureau 2 et ouvre firefox',
    'wifi off and bluetooth on',
    'baisse un peu',
    'mets la musique de daft punk',
    'luminosité à fond pendant 5 min',
    'do not disturb me',
    'lower the volume of spotify',
    'dim the screen at 10pm',
    "l'écran est noir",
    'go back a song and pause',
    'night mode on at 8 pm',
    // a bare word may be a question about it
    'musique',
    'relance',
    // "passe la musique" may be "play some music" or "skip it"
    'passe la musique',
    'deconnecte le wifi',
    'deconnecte mon casque et connecte la manette',
    'connecte mon casque et ouvre spotify',
    'ma batterie se vide vite',
    'on est quel jour demain',
    'active le mode avion',
    'fais une sauvegarde de mon dossier Documents',
    'raconte-moi une blague',
    'ouvre le fichier ~/notes.txt',
    'fais un gâteau',
    // an order with more after it is not the plain order
    'monte le son de spotify',
    'coupe le bluetooth dans 10 minutes',
    'ne coupe pas le bluetooth',
    // bare words that may be about BMO himself
    'stop',
    'reprends',
  ])
    assert.equal(matchQuick(text, 'auto', first), null, text);
  assert.equal((await run('ouvre studio'))?.out, null);
  assert.equal((await run('connecte ma manette'))?.out, null);
});

// His songs: the song is what he says, so no line and no opener over it
test('asked to sing: the song named, or one at random; other things to sing stay for the model', async () => {
  const cases: [string, string, string][] = [
    ['chante jingle bells', 'jingle-bells', 'fr'],
    ['BMO, chante-moi Vive le vent', 'jingle-bells', 'fr'],
    ['sing we wish you a merry christmas', 'we-wish-you', 'en'],
    ['sing me Jingle Bells please', 'jingle-bells', 'en'],
    ['chante une chanson de Noël', 'random', 'fr'],
    ['chante une chanson', 'random', 'fr'],
    ['sing a christmas song', 'random', 'en'],
  ];
  for (const [text, song, lang] of cases) {
    const r = await run(text);
    assert.ok(r, text);
    assert.equal(r.lang, lang, text);
    assert.deepEqual(r.calls, [['bmo_sing', { song }]], text);
    // no opener either: nothing said over the song
    assert.equal(r.out?.say, '', text);
    assert.ok(r.out?.screen, text);
  }
  for (const text of [
    'chante la marseillaise',
    'sing happy birthday',
    'tu sais chanter ?',
    'chante jingle bells en rock',
  ])
    assert.equal(matchQuick(text, 'auto', first), null, text);
  assert.match((await run('chante jingle bells', "Bmo's Island is not running.", false))?.out?.screen ?? '', /./);
});

test('a refused or failed tool is said as it is, never as done', async () => {
  assert.equal((await run('coupe le bluetooth', 'Denied by the user.'))?.out?.screen, "D'accord, je n'y touche pas.");
  assert.equal((await run('turn off bluetooth', 'Denied by the user.'))?.out?.screen, 'Okay, I left it alone.');
  // a card nobody answered in time: nothing was done, said the same way, never as done
  assert.equal(
    (await run('turn off bluetooth', 'Nobody answered the card in time: nothing was done.'))?.out?.screen,
    'Okay, I left it alone.',
  );
  assert.equal(
    (await run('mets le son à 80', 'The user was adjusting this control and kept it at 40: they override you.', true))
      ?.out?.screen,
    "Tu as gardé ta valeur (40), je n'y touche plus.",
  );
  assert.equal(
    (await run('coupe le bluetooth', 'No default controller available'))?.out?.screen,
    "Je n'ai pas pu : No default controller available",
  );
});

test('each reply has a mood for the expressive voice: done, a question, a refusal, a failure', async () => {
  const mood = async (text: string, fail?: string) => (await run(text, fail))?.out?.mood;
  for (const [text, m] of [
    ['mets le son à 30', 'happy'],
    ['monte le son', 'excited'],
    ['baisse le son', 'neutral'],
    ['allume le bluetooth', 'happy'],
    ['coupe le bluetooth', 'neutral'],
    ['active le mode nuit', 'sleepy'],
    ['mode performance', 'excited'],
    ['fais un salto', 'excited'],
  ])
    assert.equal(await mood(text), m, text);
  // two headsets: which one?
  const two: Call = async () => ({
    ok: true,
    text: 'AA:BB:CC:DD:EE:01\tSony WH-1000XM5\tnot connected\nAA:BB:CC:DD:EE:02\tSony WF-1000XM4\tnot connected',
  });
  assert.equal((await matchQuick('connecte mon casque', 'fr', first)?.run(two))?.mood, 'question');
  assert.equal(await mood('coupe le bluetooth', 'Denied by the user.'), 'neutral');
  assert.equal(await mood('coupe le bluetooth', 'No default controller available'), 'sad');
});

test('now and then a cached opener ahead of a line that went well, as fits its mood', async () => {
  const at = async (r: number) => (await matchQuick('set the volume to 30', 'en', () => r)?.run(pc().call))?.say;
  assert.equal(await at(0.1), 'Okay! Volume at thirty percent!');
  assert.equal(await at(0.3), 'Done! Volume at thirty percent!');
  assert.equal(await at(0.5), 'BMO set the sound to thirty percent.', 'two times in three, none');
  // a test's 0 or 1 (BMO_RIZZ=off), a mood without openers, a line with its own interjection: none
  assert.equal(opened('Timer set!', ['Done!'], 0), 'Timer set!');
  assert.equal(opened('Timer set!', ['Done!'], 1), 'Timer set!');
  assert.equal(opened('Timer set!', [], 0.1), 'Timer set!');
  assert.equal(opened('Boop! Bluetooth is on.', ['Okay!'], 0.1), 'Boop! Bluetooth is on.');
  assert.equal(opened('Timer set!', ['Done!', 'All done!'], 0.2), 'All done! Timer set!');
  assert.equal((await matchQuick('coupe le bluetooth', 'en', () => 0.1)?.run(pc().call))?.say, 'Bluetooth is off!');
  // a failure (sad): Uh-oh! or Oops!, in place of its own "Oh no,"; a refusal (neutral) none
  const failing = async (r: number) =>
    (await matchQuick('coupe le bluetooth', 'en', () => r)?.run(pc('Nope').call))?.say;
  assert.equal(await failing(0.1), 'Uh-oh! BMO could not do it. It is on my screen.');
  assert.equal(await failing(0.3), 'Oops! BMO could not do it. It is on my screen.');
  assert.equal(await failing(0.5), 'Oh no, BMO could not do it. It is on my screen.');
  assert.equal(await failing(1), 'Oh no, BMO could not do it. It is on my screen.');
  assert.equal(
    (await matchQuick('coupe le bluetooth', 'en', () => 0.1)?.run(pc('Denied by the user.').call))?.say,
    'Okay, BMO left it alone.',
  );
  assert.equal(opened('Hmm, BMO cannot see the timer.', ['Uh-oh!'], 0.1), 'Hmm, BMO cannot see the timer.');
  assert.equal(opened('Too late, the sand is gone.', ['Uh-oh!', 'Oops!'], 0.2), 'Oops! Too late, the sand is gone.');
});

test("the openers are the voice's cached takes, shipped (speech-expressive.py's BARE)", () => {
  const py = readFileSync(join(import.meta.dirname, '../src/speech-expressive.py'), 'utf8');
  const bare = new Map([...py.matchAll(/^\s+"(\w+)": \("([^"]+)", "\w+"/gm)].map((m) => [m[2], m[1]]));
  for (const o of [...Object.values(OPENERS).flat(), 'Good news!']) {
    const tok = bare.get(o);
    assert.ok(tok, o);
    assert.ok(existsSync(join(import.meta.dirname, `../../assets/voice/expressive/hybrid-fish/${tok}_0.wav`)), o);
  }
});

test('the time, from the clock, with no tool', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 13, 14, 5).getTime() });
  const fr = await run('quelle heure est-il ?');
  assert.deepEqual(fr?.calls, []);
  assert.deepEqual(fr?.out, {
    screen: 'Il est 14 h 05.',
    say: 'It is two oh five!',
    sayFr: 'Il est 14 h 05.',
    mood: 'happy',
  });
  assert.equal((await run('What time is it?'))?.out?.screen, 'It is 2:05 pm.');
  assert.equal(
    (await matchQuick('il est quelle heure', 'fr', () => 0.1)?.run(pc().call))?.say,
    'Beep boop! It is two oh five!',
  );
  t.mock.timers.setTime(new Date(2026, 11, 13, 0, 0).getTime());
  assert.deepEqual((await run("what's the time"))?.out, {
    screen: 'It is 12:00 am.',
    say: "It is twelve o'clock!",
    sayFr: 'Il est 0 h 00.',
    mood: 'happy',
  });
});

test('Settings › Reply language wins over the language of the order', async () => {
  const qk = matchQuick('coupe le bluetooth', 'en', first);
  assert.equal(qk?.lang, 'en');
  assert.equal((await qk?.run(pc().call))?.screen, 'Bluetooth off.');
  assert.equal((await matchQuick('set the volume to 30', 'fr', first)?.run(pc().call))?.screen, 'Son à 30 %.');
  assert.equal(matchQuick('set the volume to 30', 'auto')?.lang, 'en');
});

test('the polite words around an order go; numbers are said in words', () => {
  assert.equal(clean('Hey BMO, peux-tu couper le son stp !'), 'couper le son');
  assert.equal(clean("monte le son s'il vous plaît"), 'monte le son');
  assert.equal(clean('svp, pause'), 'pause');
  assert.equal(clean('coupe le son bmo, stp'), 'coupe le son');
  assert.equal(words(30), 'thirty');
  assert.equal(words(45), 'forty-five');
  assert.equal(words(7), 'seven');
  assert.equal(words(100), 'one hundred');
});

test('a reply has a few lines in his voice, picked at random, the order done the same', async () => {
  const seen = new Set<string>();
  const said = new Set<string>();
  for (const r of [0, 0.4, 0.8, 1]) {
    const { call, calls } = pc();
    const out = await matchQuick('coupe le bluetooth', 'fr', () => r)?.run(call);
    assert.deepEqual(calls, [['bluetooth', { action: 'off' }]]);
    assert.ok(out?.screen.includes('Bluetooth'), out?.screen);
    seen.add(out?.screen ?? '');
    said.add(out?.say ?? '');
  }
  assert.equal(seen.size, 3);
  assert.equal(said.size, 3);
  // rand() at 1 (BMO_RIZZ=off in the tests) is the first line, never past the end
  assert.equal((await matchQuick('mets le son à 30', 'fr', () => 1)?.run(pc().call))?.screen, 'Son à 30 %.');
  assert.equal(
    (await matchQuick('set the volume to 30', 'en', () => 0.99)?.run(pc().call))?.say,
    'There, thirty percent!',
  );
});

test('music by name: the album and its artist, a playlist, an artist, a song; the name of what plays', async () => {
  const cases: [string, Record<string, unknown>][] = [
    ["mets l'album Discovery de Daft Punk", { kind: 'album', name: 'Discovery', artist: 'Daft Punk' }],
    ['lance ma playlist chill', { kind: 'playlist', name: 'chill' }],
    ['BMO, joue la playlist chill de ce soir', { kind: 'playlist', name: 'chill de ce soir' }],
    ["mets l'artiste Air", { kind: 'artist', name: 'Air' }],
    ['mets la chanson One More Time', { kind: 'song', name: 'One More Time' }],
    ['play the album Discovery by Daft Punk', { kind: 'album', name: 'Discovery', artist: 'Daft Punk' }],
    ['play my chill playlist', { kind: 'playlist', name: 'chill' }],
    ['play the artist Air', { kind: 'artist', name: 'Air' }],
  ];
  for (const [text, args] of cases) {
    const r = await run(text, 'Playing album "Discovery" by Daft Punk on Feishin.', true);
    assert.deepEqual(r?.calls, [['play_music', args]], text);
  }
  const fr = await run(
    "mets l'album Discovery de Daft Punk",
    'Playing album "Discovery" by Daft Punk on Feishin.',
    true,
  );
  assert.deepEqual(fr?.out, {
    screen: 'Je lance « Discovery » (Feishin).',
    say: 'Here comes Discovery!',
    sayFr: 'Je lance Discovery !',
    mood: 'excited',
  });
  const local = await run('play my chill playlist', 'Playing playlist "chill" on the music folder.', true);
  assert.equal(local?.out?.screen, 'Playing “chill” (your music folder).');
  const none = await run('lance ma playlist chill', 'Feishin found nothing for "chill".', false);
  assert.equal(none?.out?.mood, 'sad');
  assert.match(none?.out?.screen ?? '', /^Je n'ai pas pu : Feishin found nothing/);
  // a bare "mets X" is not one: the model reads it
  assert.equal(await run('mets Discovery'), null);
});

// Mute is a toggle: the state is read first, and an order already done is said so, never toggled back
test('mute and unmute read the sound first', async () => {
  const muted: Call = async (tool, args) =>
    tool === 'volume' && args.action === 'status'
      ? { ok: true, text: 'Audio Status:\nOutput: 40% (muted) (max: 100%)\nInput: 80%' }
      : { ok: true, text: 'ok' };
  let r = await run('coupe le son');
  assert.deepEqual(r?.calls, [
    ['volume', { action: 'status' }],
    ['volume', { action: 'mute' }],
  ]);
  assert.equal(r?.out?.screen, 'Son coupé.');
  r = await run('remets le son');
  assert.deepEqual(r?.calls, [['volume', { action: 'status' }]]);
  assert.equal(r?.out?.screen, "Le son n'est pas coupé.");
  assert.equal((await matchQuick('unmute', 'auto', first)?.run(muted))?.screen, 'Sound back on.');
  assert.equal((await matchQuick('mets en sourdine', 'auto', first)?.run(muted))?.screen, 'Le son est déjà coupé.');
  // no sink: the model reads it
  assert.equal((await run('mute', 'Output: No sink available', true))?.out, null);
});

test('the brightness a step up or down from what DMS reads, never black', async () => {
  const at =
    (v: number): Call =>
    async (_tool, args) =>
      args.action === 'status' ? { ok: true, text: `Device: x - Brightness: ${v}%` } : { ok: true, text: 'ok' };
  const calls: unknown[] = [];
  const keep =
    (c: Call): Call =>
    async (tool, args) => {
      calls.push([tool, args]);
      return c(tool, args);
    };
  await matchQuick('baisse un peu la luminosité', 'auto', first)?.run(keep(at(8)));
  await matchQuick('augmente la luminosite', 'auto', first)?.run(keep(at(95)));
  assert.deepEqual(
    calls.filter((_, i) => i % 2),
    [
      ['screen', { action: 'brightness', value: 5 }],
      ['screen', { action: 'brightness', value: 100 }],
    ],
  );
  assert.equal((await run('brightness up', 'Brightness control not available', true))?.out, null);
});

test('the battery, read: its level and state; none; two go to the model', async () => {
  assert.deepEqual((await run('batterie'))?.out, {
    screen: 'Batterie à 80 %.',
    say: 'Battery at eighty percent!',
    sayFr: 'Batterie à 80 %.',
    mood: 'neutral',
  });
  assert.equal((await run('il me reste combien de batterie ?'))?.out?.screen, 'Batterie à 80 %.');
  assert.equal((await run('battery level'))?.out?.screen, 'Battery at 80%.');
  assert.equal(
    (await run('niveau de batterie', 'battery 15% Charging\nprofile: balanced', true))?.out?.screen,
    'Batterie à 15 %, en charge.',
  );
  assert.equal((await run('niveau de batterie', 'battery 12% Discharging\nprofile: balanced', true))?.out?.mood, 'sad');
  assert.match((await run('batterie', 'no battery\nprofile: balanced', true))?.out?.screen ?? '', /^Pas de batterie/);
  assert.equal(
    (await run('batterie', 'battery 80% Discharging\nbattery 50% Discharging\nprofile: x', true))?.out,
    null,
  );
});

test('the date, from the clock, with no tool', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 13, 14, 5).getTime() });
  for (const text of ['on est quel jour', 'quel jour on est ?', "c'est quoi la date", 'quelle est la date'])
    assert.deepEqual(
      await run(text).then((r) => [r?.calls, r?.out?.screen]),
      [[], 'Nous sommes le dimanche 13 décembre.'],
      text,
    );
  assert.deepEqual((await run("what's the date"))?.out, {
    screen: 'Today is Sunday, December 13.',
    say: 'Today is Sunday, December thirteenth!',
    sayFr: 'Nous sommes le dimanche 13 décembre.',
    mood: 'happy',
  });
  t.mock.timers.setTime(new Date(2026, 0, 22).getTime());
  assert.equal((await run('what day is it'))?.out?.say, 'Today is Thursday, January twenty-second!');
  assert.equal((await run('quelle heure est il'))?.out?.screen, 'Il est 0 h 00.');
});

test("his French line: the screen's words, or his own where a list or an error does not suit the voice", async () => {
  const fr = async (text: string, fail?: string, ok = false) => (await run(text, fail, ok))?.out?.sayFr;
  assert.equal(await fr('coupe le bluetooth'), 'Bluetooth coupé.');
  // the order in English: his French line all the same, for one who has him always speak French
  assert.equal(await fr('turn off bluetooth'), 'Bluetooth coupé.');
  assert.equal(await fr('connecte-toi au wifi'), 'Quel réseau ? Ils sont sur mon écran.');
  assert.equal(
    await fr('coupe le bluetooth', 'dbus: no such thing'),
    "Oh non, je n'ai pas réussi. C'est écrit sur mon écran.",
  );
  // the words he says are the ones the screen shows
  const same = await matchQuick('coupe le bluetooth', 'fr', () => 0.5)?.run(pc().call);
  assert.equal(same?.sayFr, same?.screen);
  // a song is his line: nothing before it
  assert.equal(await fr('chante jingle bells'), '');
});
