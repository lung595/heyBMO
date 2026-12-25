// Quick commands: a plain order ("coupe le bluetooth", "mets le son à 30", "set the volume to 30") is done
// without a model, through the same bmo-pc tools a model would call, so the same gate, cards and categories hold
// (Settings › Approvals). Only fixed phrasings in French or English, with every value read and checked; anything
// else, or a value that cannot be found (no app by that name, two headsets), goes to the model. When something is
// missing (which network, a gateway for a fixed address), BMO asks one short question and the model takes the
// answer. On the brain bench such an order took 2.4 s and ~33k tokens through a model; here ~0.1 s and none.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { exec } from '../../shared/exec.ts';
import { failureOf, type Guides, isTimer, readGuides, type TargetGuide } from '../../shared/guides.ts';
import type { Lang, Move, Widget } from '../../shared/protocol.ts';
import { savePrivate } from '../../shared/trust.ts';
import { DATA_HOME } from './config.ts';
import { ONES, pair, type SpokenMood, TENS, inWords as words } from './say-block.ts';

export type QuickLang = 'fr' | 'en';
// a tool's answer: ok false when it failed or was refused
export type Call = (tool: string, args: Record<string, unknown>) => Promise<{ ok: boolean; text: string }>;
// screen: what the chat shows (the reply language); say, sayFr: his line for the voice, in English and in French
// (Settings › Spoken language); mood: how the expressive voice says it
export type Outcome = { screen: string; say: string; sayFr: string; mood: SpokenMood };
export type Quick = { lang: QuickLang; run: (call: Call) => Promise<Outcome | null> };
// what a matched order does, in the language the reply is written in
type Act = (lang: QuickLang, call: Call) => Promise<Said | null>;

// a line, or a few to pick from at random so the same order does not always get the same words
type Line = string | string[];
// sayFr: only where the French of the screen does not suit the voice (a list, a table, an error)
type Texts = [fr: Line, en: Line, say: Line, sayFr?: Line];
// an outcome before its lines are picked; open: the cached openers that fit it (opened), by default its mood's
type Said = { screen: Line; say: Line; sayFr: Line; mood: SpokenMood; open: string[] };
const pick = (lang: QuickLang, t: Texts, mood: SpokenMood = 'happy', open = OPENERS[mood] ?? []): Said => ({
  screen: lang === 'fr' ? t[0] : t[1],
  say: t[2],
  sayFr: t[3] ?? t[0],
  mood,
  open,
});
// The expressive voice's cached openers (speech-expressive.py's BARE takes, played at once at the head of a line):
// now and then one ahead of a line that went well, as fits its mood
export const OPENERS: Partial<Record<SpokenMood, string[]>> = {
  proud: ['Done!', 'All done!'],
  happy: ['Okay!', 'Yes!', 'Done!'],
  excited: ['Ooh!', 'Beep boop!', 'Yes!'],
  sad: ['Uh-oh!', 'Oops!'],
};
// a line that opens on an interjection keeps its own
const INTERJECTION =
  /^(?:boop|shh|ta-da|hmm|oh no|good news|beep boop|all done|done|okay|yes|ooh|whoa|yay|oops|uh-oh)\b/i;
// r in (0, OPENER): one of them, about 1 line in 3; 0 and 1 (a test's, or BMO_RIZZ=off) never
const OPENER = 1 / 3;
export function opened(say: string, open: string[], r: number): string {
  if (!open.length || !(r > 0 && r < OPENER)) return say;
  // a failure's "Oh no," gives way to the opener ("Uh-oh! BMO could not do it."): one interjection, never two
  const line = say.replace(/^Oh no, (\w)/, (_, c: string) => c.toUpperCase());
  if (INTERJECTION.test(line)) return say;
  return `${open[Math.floor((r / OPENER) * open.length)]} ${line}`;
}
// rand() is in [0, 1]: 1 (a test's, or BMO_RIZZ=off) is the first line
const choose = (l: Line, rand: () => number) =>
  typeof l === 'string' ? l : l[Math.floor(rand() * l.length) % l.length];

// The tool's own answer when it did not do it: refused on the card, the user kept their value, or an error
function failed(lang: QuickLang, text: string): Said {
  if (/^(Denied by the user|Nobody answered the card)/.test(text))
    return pick(
      lang,
      [
        ["D'accord, je n'y touche pas.", 'Pas de souci, je laisse comme ça.'],
        ['Okay, I left it alone.', 'No problem, I left it as it is.'],
        ['Okay, BMO left it alone.', 'No problem, BMO will not touch it.'],
      ],
      'neutral',
    );
  const kept = text.match(/kept it at (\S+?):/);
  if (kept)
    return pick(
      lang,
      [
        `Tu as gardé ta valeur (${kept[1]}), je n'y touche plus.`,
        `You kept your value (${kept[1]}): I will not touch it again.`,
        'You kept your value, so BMO left it.',
        "Tu as gardé ta valeur, alors je n'y touche plus.",
      ],
      'neutral',
    );
  const line = text.split('\n')[0].slice(0, 200);
  return pick(
    lang,
    [
      `Je n'ai pas pu : ${line}`,
      `I could not do it: ${line}`,
      'Oh no, BMO could not do it. It is on my screen.',
      "Oh non, je n'ai pas réussi. C'est écrit sur mon écran.",
    ],
    'sad',
  );
}

// One tool call, and the words for its success
const one =
  (tool: string, args: Record<string, unknown>, ok: Texts, mood: SpokenMood = 'happy'): Act =>
  async (lang, call) => {
    const r = await call(tool, args);
    // the user kept their own value: the tool did nothing, though it did not fail
    return r.ok && !/kept it at \S+?:/.test(r.text) ? pick(lang, ok, mood) : failed(lang, r.text);
  };

// ── What each order does ──

const pct = (s: string) => Math.min(100, Number(s));
const radio = (what: string, on: boolean): Act => {
  const tool = /^bl/i.test(what) ? 'bluetooth' : 'wifi';
  const name = tool === 'bluetooth' ? 'Bluetooth' : 'Wi-Fi';
  return one(
    tool,
    { action: on ? 'on' : 'off' },
    on
      ? [
          [`${name} allumé.`, `${name} allumé, prêt à causer !`, `Et hop, ${name} allumé !`],
          [`${name} on.`, `${name} is on, ready to chat!`, `Boop, ${name} on!`],
          [`${name} is on!`, `BMO woke up the ${name}!`, `Boop! ${name} is on.`],
        ]
      : [
          [`${name} coupé.`, `${name} coupé, il fait dodo.`, `Et hop, plus de ${name} !`],
          [`${name} off.`, `${name} is off, napping now.`, `Boop, no more ${name}!`],
          [`${name} is off!`, `BMO put the ${name} to sleep.`, `Boop! No more ${name}.`],
        ],
    on ? 'happy' : 'neutral',
  );
};
const volume = (v: number): Act =>
  one('volume', { action: 'set', value: v }, [
    [`Son à ${v} %.`, `Volume à ${v} %, pile poil.`, `Hop, le son est à ${v} % !`],
    [`Volume at ${v}%.`, `Volume at ${v}%, just right.`, `There, sound at ${v}%!`],
    [`Volume at ${words(v)} percent!`, `BMO set the sound to ${words(v)} percent.`, `There, ${words(v)} percent!`],
  ]);
const louder = (up: boolean, step?: number): Act =>
  one(
    'volume',
    { action: up ? 'up' : 'down', ...(step ? { value: step } : {}) },
    up
      ? [
          ['Son monté.', 'Un peu plus fort !', 'Et hop, ça monte !'],
          ['Volume up.', 'A bit louder!', 'Turning it up!'],
          ['A bit louder!', 'Louder, louder!', 'BMO turned it up!'],
        ]
      : [
          ['Son baissé.', 'Un peu moins fort.', 'Chut, ça baisse.'],
          ['Volume down.', 'A bit quieter.', 'Shh, turning it down.'],
          ['A bit quieter.', 'Shh, BMO turned it down.', 'Nice and soft now.'],
        ],
    up ? 'excited' : 'neutral',
  );
// Mute is a toggle: the state is read first, so "coupe le son" never turns the sound back on
const mute =
  (want: boolean): Act =>
  async (lang, call) => {
    const r = await call('volume', { action: 'status' });
    const m = r.ok ? r.text.match(/^Output: \d+%( \(muted\))?/m) : null;
    if (!m) return null;
    if (!!m[1] === want)
      return pick(
        lang,
        want
          ? ['Le son est déjà coupé.', 'The sound is already muted.', 'Shh, it is already quiet!']
          : ["Le son n'est pas coupé.", 'The sound is not muted.', 'The sound is already on!'],
        'neutral',
      );
    return one(
      'volume',
      { action: 'mute' },
      want
        ? [
            ['Son coupé.', 'Chut, plus de son.', 'Et hop, silence !'],
            ['Sound muted.', 'Shh, no more sound.', 'Boop, silence!'],
            ['Shh, sound off.', 'BMO muted the sound.', 'Silence!'],
          ]
        : [
            ['Son remis.', 'Le son est de retour !', 'Et hop, le son revient !'],
            ['Sound back on.', 'The sound is back!', 'Boop, sound on!'],
            ['Sound is back!', 'BMO turned the sound back on!', 'Hello again, sound!'],
          ],
      want ? 'neutral' : 'happy',
    )(lang, call);
  };
const pause = (stop: boolean): Act =>
  one(
    'media_control',
    { action: stop ? 'pause' : 'play' },
    stop
      ? [
          ['Pause.', 'Musique en pause.', 'Pause ! BMO attend.'],
          ['Paused.', 'Music paused.', 'Paused! BMO is waiting.'],
          ['Paused!', 'Music on hold!', 'BMO pressed pause.'],
        ]
      : [
          ['Lecture.', 'La musique repart !', 'Et ça repart !'],
          ['Playing.', 'Music back on!', 'And we are back!'],
          ['Music on!', 'Here comes the music!', 'BMO pressed play!'],
        ],
    stop ? 'neutral' : 'happy',
  );
const skip = (next: boolean): Act =>
  one(
    'media_control',
    { action: next ? 'next' : 'previous' },
    next
      ? [
          ['Morceau suivant.', 'Au suivant !', 'Hop, la suivante !'],
          ['Next track.', 'Next one!', 'Skipping ahead!'],
          ['Next song!', 'Next one, please!', 'Skip!'],
        ]
      : [
          ['Morceau précédent.', 'On revient en arrière !', 'Hop, la précédente !'],
          ['Previous track.', 'Going back one!', 'Rewind one song!'],
          ['Back one song!', 'Going back!', 'Rewind!'],
        ],
  );
// An album, a playlist, an artist or a song by name: play_music finds it (its card asks) and names what plays
const WHERE: Record<string, [string, string]> = {
  'the music folder': ['ton dossier Musique', 'your music folder'],
};
// soft: a guess at the artist ("mets du jazz" may be a genre): not found, the model reads the order
const music =
  (kind: string, name: string, artist?: string, soft = false, random = false): Act =>
  async (lang, call) => {
    const r = await call('play_music', {
      ...(random ? { action: 'random' } : {}),
      kind,
      name: name.trim(),
      ...(artist ? { artist: artist.trim() } : {}),
    });
    const m = r.ok ? r.text.match(/^Playing \w+ "(.+?)"(?: by .+?)? on (.+?)(?: \(.*\))?\.$/m) : null;
    if (!m && soft && !r.ok) return null;
    if (!m) return failed(lang, r.text);
    const [fr, en] = WHERE[m[2]] ?? [m[2], m[2]];
    return pick(
      lang,
      [
        [`Je lance « ${m[1]} » (${fr}).`, `C'est parti pour « ${m[1]} » (${fr}) !`],
        [`Playing “${m[1]}” (${en}).`, `Here comes “${m[1]}” (${en})!`],
        [`Here comes ${m[1]}!`, `BMO is playing ${m[1]}!`],
        [`Je lance ${m[1]} !`, `C'est parti pour ${m[1]} !`],
      ],
      'excited',
    );
  };
const brightness = (v: number): Act =>
  one('screen', { action: 'brightness', value: v }, [
    [`Luminosité à ${v} %.`, `Écran à ${v} % de lumière.`, `Hop, luminosité à ${v} % !`],
    [`Brightness at ${v}%.`, `Screen light at ${v}%.`, `There, brightness at ${v}%!`],
    [
      `Brightness at ${words(v)} percent!`,
      `BMO set the light to ${words(v)} percent.`,
      `There, ${words(v)} percent bright!`,
    ],
  ]);
// a step of 10 from the brightness DMS reads; never under 5, a black screen
const dim =
  (up: boolean): Act =>
  async (lang, call) => {
    const r = await call('screen', { action: 'status' });
    const now = r.ok ? Number(r.text.match(/Brightness: (\d+)%/)?.[1]) : Number.NaN;
    if (!Number.isFinite(now)) return null;
    return brightness(Math.max(5, Math.min(100, now + (up ? 10 : -10))))(lang, call);
  };
const night = (on: boolean): Act =>
  one(
    'screen',
    { action: on ? 'night_on' : 'night_off' },
    on
      ? [
          ['Mode nuit activé.', 'Mode nuit activé, tout doux pour les yeux.', 'Lumière chaude, mode nuit !'],
          ['Night mode on.', 'Night mode on, easy on the eyes.', 'Warm light, night mode!'],
          ['Night mode on, cozy!', 'Cozy night light!', 'BMO made the screen warm and sleepy.'],
        ]
      : [
          ['Mode nuit désactivé.', 'Mode nuit coupé, retour aux vraies couleurs.', 'Fini le mode nuit !'],
          ['Night mode off.', 'Night mode off, real colours back.', 'No more night mode!'],
          ['Night mode off!', 'Bright colours are back!', 'Good morning, colours!'],
        ],
    on ? 'sleepy' : 'happy',
  );
const POWER: Record<string, Texts> = {
  'power-saver': [
    ["Mode économie d'énergie.", "Économie d'énergie : BMO fait attention !"],
    ['power-saver profile.', 'Power saver: BMO is saving energy!'],
    ['Power saver mode!', 'BMO is saving energy!'],
  ],
  performance: [
    ['Mode performance.', 'Mode performance, à fond !'],
    ['performance profile.', 'Performance mode, full speed!'],
    ['Performance mode!', 'Full speed ahead!'],
  ],
  balanced: [
    ['Mode équilibré.', 'Mode équilibré, ni trop ni trop peu.'],
    ['balanced profile.', 'Balanced mode, not too much, not too little.'],
    ['Balanced mode!', 'Nice and balanced!'],
  ],
};
const power = (p: string): Act =>
  one('power_profile', { action: 'set', profile: p }, POWER[p], p === 'performance' ? 'excited' : 'neutral');
const dnd = (on: boolean): Act =>
  one(
    'notifications',
    { action: 'dnd', on },
    on
      ? [
          ['Ne pas déranger activé.', 'Chut ! Plus de notifications.', 'Ne pas déranger : BMO garde la porte.'],
          ['Do not disturb on.', 'Shh! No more notifications.', 'Do not disturb: BMO guards the door.'],
          ['Shh, do not disturb is on.', 'BMO is guarding the door!', 'Shh! Quiet time.'],
        ]
      : [
          ['Ne pas déranger désactivé.', 'Les notifications reviennent !', 'Ne pas déranger coupé.'],
          ['Do not disturb off.', 'Notifications are back!', 'Do not disturb is off.'],
          ['Do not disturb is off.', 'Notifications are back!', 'The door is open again!'],
        ],
    on ? 'neutral' : 'happy',
  );
const widget = (name: Widget): Act =>
  one('show_widget', { name }, [
    ['Voilà.', 'Tiens, regarde !', 'Et voilà !'],
    ['Here it is.', 'Take a look!', 'There you go!'],
    ['Here you go!', 'Look at this!', 'Ta-da!'],
  ]);
const act = (move: Move, times: number): Act =>
  one(
    'bmo_act',
    times > 1 ? { move, times: Math.min(times, 5) } : { move },
    [
      ['Et voilà !', 'Ta-da !', 'Tu as vu ça ?'],
      ['Ta-da!', 'There you go!', 'Did you see that?'],
      ['Ta-da!', 'Did you see that?', 'BMO is the best!'],
    ],
    'excited',
  );
// A song (sing.ts): no line said, the song is what he says (a line would cut it); no opener either
const SONG_WORDS: [RegExp, string][] = [
  [/^jingle\s*bells?$|^vive\s+le\s+vent$/i, 'jingle-bells'],
  [/^we\s+wish\s+you\s+a\s+merry\s+christmas$/i, 'we-wish-you'],
  [/^(?:une?|a)\s+(?:chanson|chant|song|carol)(?:\s+de\s+no[eë]l)?$|^a\s+christmas\s+(?:song|carol)$/i, 'random'],
];
const TITLE: Record<string, string> = {
  'jingle-bells': 'Jingle Bells',
  'we-wish-you': 'We Wish You a Merry Christmas',
};
const songOf = (what: string): Act | null => {
  const song = SONG_WORDS.find(([re]) => re.test(what.trim()))?.[1];
  if (!song) return null;
  const name = TITLE[song];
  return async (lang, call) => {
    const r = await call('bmo_sing', { song });
    if (!r.ok) return failed(lang, r.text);
    return {
      screen:
        lang === 'fr'
          ? name
            ? [`${name}, c'est parti !`, `Un, deux, trois… ${name} !`]
            : ["C'est parti pour une chanson de Noël !", 'Une chanson de Noël, rien que pour toi !']
          : name
            ? [`${name}, here we go!`, `One, two, three… ${name}!`]
            : ['Here comes a Christmas song!', 'A Christmas song, just for you!'],
      say: '',
      sayFr: '',
      mood: 'excited',
      open: [],
    };
  };
};
// niri's workspaces: a fixed command, the gate decides as for any command; DMS's theme through dms_ipc (its answer
// judged, the same gate)
const workspace = (n: number): Act =>
  one('run_shell', { command: `niri msg action focus-workspace ${n}`, why: `Switch to workspace ${n}.` }, [
    [`Bureau ${n}.`, `Direction bureau ${n} !`, `Hop, bureau ${n} !`],
    [`Workspace ${n}.`, `Off to workspace ${n}!`, `Zoom, workspace ${n}!`],
    [`Workspace ${words(n)}!`, `Zoom! Workspace ${words(n)}.`, `Off to workspace ${words(n)}!`],
  ]);
const theme = (dark: boolean): Act =>
  one(
    'dms_ipc',
    {
      target: 'theme',
      function: dark ? 'dark' : 'light',
      why: `Switch the theme to ${dark ? 'dark' : 'light'}.`,
    },
    dark
      ? [
          ['Thème sombre.', 'Thème sombre, ambiance grotte !', 'Lumières éteintes, thème sombre.'],
          ['Dark theme.', 'Dark theme, cave mode!', 'Lights out, dark theme.'],
          ['Dark theme, spooky!', 'Cave mode on!', 'Lights out!'],
        ]
      : [
          ['Thème clair.', 'Thème clair, tout brille !', 'Bonjour soleil, thème clair.'],
          ['Light theme.', 'Light theme, everything shines!', 'Hello sunshine, light theme.'],
          ['Light theme, bright!', 'Hello sunshine!', 'Everything shines!'],
        ],
  );

// The best lines of a list for what the user named: those with the word, or those whose kind matches (casque: a
// headset...). Empty: none fits.
const KINDS: [RegExp, RegExp][] = [
  [
    /casque|[eé]couteurs?|headphones?|headset|earbuds/i,
    /WH-|WF-|buds|airpods|headphone|headset|casque|bose|jabra|QC\d|bluez/i,
  ],
  [/manette|controller|gamepad/i, /controller|manette|gamepad|xbox|dualsense|dualshock|8bitdo/i],
  [/souris|mouse/i, /mouse|souris|MX (Master|Anywhere)/i],
  [/clavier|keyboard/i, /keyboard|clavier|keys/i],
  [/enceintes?|haut-parleurs?|speakers?/i, /speaker|enceinte|haut-parleur|jbl|sonos|soundlink|analog/i],
  [/hdmi|t[eé]l[eé]|tv|[eé]cran|screen|monitor/i, /hdmi|displayport|monitor/i],
];
export function best<T>(items: T[], name: (x: T) => string, asked: string): T[] {
  const word = asked.replace(/\s+(bluetooth|bt)$/i, '').trim();
  const direct = items.filter((x) => name(x).toLowerCase().includes(word.toLowerCase()));
  if (direct.length) return direct;
  const kind = KINDS.find(([said]) => said.test(word));
  return kind ? items.filter((x) => kind[1].test(name(x))) : [];
}

// bluetooth status lines: "AA:BB:CC:DD:EE:FF<TAB>Name<TAB>connected|not connected<TAB>80%"
const devices = (text: string) =>
  [...text.matchAll(/^((?:[0-9A-F]{2}:){5}[0-9A-F]{2})\t([^\t\n]+)/gim)].map((m) => ({ address: m[1], name: m[2] }));
// audio_output list lines: "* name<TAB>description" (the default one starred)
const sinks = (text: string) =>
  [...text.matchAll(/^[* ] ?(\S+)\t(.+)$/gm)].map((m) => ({ name: m[1], description: m[2].trim() }));
// wifi list lines (nmcli -t IN-USE,SSID,SIGNAL,SECURITY): "*:Maison:78:WPA2", " :Livebox:64:WPA2"
const networks = (text: string) =>
  [...text.matchAll(/^[* ]?:([^:\n]+):(\d+):/gm)]
    .map((m) => ({ ssid: m[1], signal: Number(m[2]) }))
    .sort((a, b) => b.signal - a.signal);
// list_apps lines: "id<TAB>Name"
const apps = (text: string) => [...text.matchAll(/^(\S+)\t(.+)$/gm)].map((m) => ({ id: m[1], name: m[2].trim() }));

// Wi-Fi: a network by name (with its password if given); no name: the networks around and a question; a fixed
// address: the gateway is asked first (the model sets it up with the answer)
const wifi =
  (ssid?: string, password?: string, ip?: string): Act =>
  async (lang, call) => {
    if (ip) {
      const net = ip.replace(/\.\d+$/, '');
      return pick(
        lang,
        [
          `Pour l'IP fixe ${ip}${ssid ? ` sur ${ssid}` : ''}, quelle passerelle (l'adresse de ta box, souvent ${net}.1 ou ${net}.254) ? Je mettrai le masque /24.`,
          `For the fixed IP ${ip}${ssid ? ` on ${ssid}` : ''}, which gateway (your router's address, often ${net}.1 or ${net}.254)? I will use a /24 mask.`,
          'Which gateway should BMO use? It is on my screen.',
          "Quelle passerelle ? Regarde sur mon écran, c'est l'adresse de ta box.",
        ],
        'question',
      );
    }
    if (!ssid) {
      const r = await call('wifi', { action: 'list' });
      const names = [...new Set(networks(r.text).map((n) => n.ssid))].slice(0, 5);
      if (!r.ok || !names.length) return null;
      return pick(
        lang,
        [
          `Quel réseau ? Je vois : ${names.join(', ')}.`,
          `Which network? I see: ${names.join(', ')}.`,
          'Which network? They are on my screen.',
          'Quel réseau ? Ils sont sur mon écran.',
        ],
        'question',
      );
    }
    return one('wifi', { action: 'connect', ssid, ...(password ? { password } : {}) }, [
      [`Connecté à ${ssid}.`, `Et hop, connecté à ${ssid} !`, `${ssid} : c'est bon, on est connectés.`],
      [`Connected to ${ssid}.`, `Boop, connected to ${ssid}!`, `${ssid}: we are online.`],
      ['Connected!', 'We are online!', 'BMO found the internet!'],
      ["C'est connecté !", 'On est en ligne !', 'BMO a trouvé Internet !'],
    ])(lang, call);
  };

// not a device's name: the network, or two orders
const NOT_DEVICE = /wi-?fi|r[eé]seau|network|\b(?:et|and|puis|then)\b/i;
// A paired Bluetooth device by name or kind (mon casque); two that fit: a question
const device =
  (asked: string, off = false): Act =>
  async (lang, call) => {
    const r = await call('bluetooth', { action: 'status' });
    let fit = best(devices(r.text), (d) => d.name, asked);
    // to disconnect, two that fit but one connected: that one
    const linked = fit.filter((d) => r.text.includes(`${d.address}\t${d.name}\tconnected`));
    if (off && fit.length > 1 && linked.length === 1) fit = linked;
    if (!r.ok || !fit.length) return null;
    if (fit.length > 1)
      return pick(
        lang,
        [
          `Lequel : ${fit.map((d) => d.name).join(' ou ')} ?`,
          `Which one: ${fit.map((d) => d.name).join(' or ')}?`,
          'Which one? They are on my screen.',
          'Lequel ? Ils sont sur mon écran.',
        ],
        'question',
      );
    const name = fit[0].name;
    if (off)
      return one(
        'bluetooth',
        { action: 'disconnect', address: fit[0].address },
        [
          [`${name} déconnecté.`, `${name} déconnecté, à plus !`],
          [`${name} disconnected.`, `${name} disconnected, see you!`],
          ['Disconnected!', 'Bye bye, friend!'],
          ["C'est déconnecté.", 'Déconnecté, à plus !'],
        ],
        'neutral',
      )(lang, call);
    return one('bluetooth', { action: 'connect', address: fit[0].address }, [
      [`${name} connecté.`, `${name} connecté, on est copains !`, `Et hop, ${name} connecté !`],
      [`${name} connected.`, `${name} connected, we are pals now!`, `Boop, ${name} connected!`],
      ['Connected!', 'We are pals now!', 'Connected, friend!'],
      ["C'est connecté !", 'Connecté, on est copains !'],
    ])(lang, call);
  };

// Where the sound goes: the only output that fits
const output =
  (asked: string): Act =>
  async (lang, call) => {
    const r = await call('audio_output', { action: 'list' });
    const fit = best(sinks(r.text), (s) => `${s.name} ${s.description}`, asked);
    if (!r.ok || fit.length !== 1) return null;
    const to = fit[0].description;
    return one('audio_output', { action: 'set', name: fit[0].name }, [
      [`Le son sort sur ${to}.`, `Hop, le son passe sur ${to}.`],
      [`Sound goes to ${to}.`, `Boop, sound now plays on ${to}.`],
      ['Sound switched!', 'The sound moved!'],
      ['Le son a changé de place !', 'Et hop, le son passe ailleurs !'],
    ])(lang, call);
  };

// An app by name: the only one that fits, else the model
const app =
  (name: string): Act =>
  async (lang, call) => {
    const r = await call('list_apps', { query: name });
    const list = apps(r.text);
    const lower = name.toLowerCase();
    const exact = list.filter((a) => a.name.toLowerCase() === lower || a.id.toLowerCase() === lower);
    const found = exact.length === 1 ? exact[0] : list.length === 1 ? list[0] : null;
    if (!r.ok || !found) return null;
    const n = found.name;
    return one('open_app', { id: found.id }, [
      [`J'ouvre ${n}.`, `${n}, ça arrive !`, `Et hop, ${n} !`],
      [`Opening ${n}.`, `${n}, coming right up!`, `Boop, ${n}!`],
      [`Opening ${n}!`, `${n}, coming right up!`, `Here comes ${n}!`],
    ])(lang, call);
  };

// Every pending update (dnf as admin, then Flatpak) on install_updates' card: a table of what changed or failed,
// read from its "changes:" lines, and whether to restart
const RESULT = {
  updated: ['mis à jour', 'updated'],
  installed: ['installé', 'installed'],
  removed: ['retiré', 'removed'],
  failed: ['raté', 'failed'],
  // a DMS plugin left alone: its folder holds the user's changes
  kept: ['gardé (modifs locales)', 'kept (local changes)'],
} as const;
type Change = { name: string; from: string; to: string; result: keyof typeof RESULT };
// shortcut: at most ROWS rows on his small screen, the rest counted; a full list would need a scrolling card
const ROWS = 25;
export function changesOf(text: string): Change[] | null {
  const i = text.indexOf('\nchanges:');
  if (i < 0) return null;
  return text
    .slice(i + 1)
    .split('\n')
    .slice(1)
    .map((l) => l.split('\t'))
    .filter((f) => f.length === 4 && f[3] in RESULT)
    .map(([name, from, to, result]) => ({ name, from, to, result: result as Change['result'] }));
}
function changeTable(all: Change[], fr: boolean): string {
  const k = fr ? 0 : 1;
  // what needs the user first: the failures, then the plugins kept
  const rank = (c: Change) => (c.result === 'failed' ? 2 : c.result === 'kept' ? 1 : 0);
  const sorted = [...all].sort((a, b) => rank(b) - rank(a));
  const rows = sorted
    .slice(0, ROWS)
    .map((c) => `| ${c.name} | ${c.from || '–'} | ${c.to || '–'} | ${RESULT[c.result][k]} |`);
  if (all.length > ROWS) rows.push(`| … | | | +${all.length - ROWS} ${fr ? 'autres' : 'more'} |`);
  const head = fr ? '| Paquet | Avant | Après | État |' : '| Package | Before | After | Result |';
  return [head, '|---|---|---|---|', ...rows].join('\n');
}
const updates: Act = async (lang, call) => {
  const r = await call('install_updates', {});
  const all = changesOf(r.text);
  if (!all) return failed(lang, r.text);
  if (!all.length)
    return r.ok
      ? pick(
          lang,
          [
            'Rien à mettre à jour : le PC était déjà à jour.',
            'Nothing to update: the PC was already up to date.',
            'Nothing to update, everything was already shiny!',
          ],
          'happy',
        )
      : failed(lang, r.text);
  const bad = all.filter((c) => c.result === 'failed').length;
  const kept = all.filter((c) => c.result === 'kept').length;
  const done = all.length - bad - kept;
  const restart = /restart needed: yes/.test(r.text);
  const fr = `${done} mis à jour${bad ? `, ${bad} raté${bad > 1 ? 's' : ''}` : ''}${kept ? `, ${kept} plugin${kept > 1 ? 's' : ''} gardé${kept > 1 ? 's' : ''} (modifs locales)` : ''}.${restart ? ' Il faudra redémarrer le PC.' : ''}`;
  const en = `${done} updated${bad ? `, ${bad} failed` : ''}${kept ? `, ${kept} plugin${kept > 1 ? 's' : ''} kept (local changes)` : ''}.${restart ? ' The PC needs a restart.' : ''}`;
  return pick(
    lang,
    [
      `${fr}\n\n${changeTable(all, true)}`,
      `${en}\n\n${changeTable(all, false)}`,
      bad
        ? `${words(done)} updated, but ${words(bad)} failed. The list is on my screen.`
        : `${words(done)} updated!${restart ? ' BMO thinks the PC needs a little restart.' : ''} The list is on my screen.`,
      `${fr} La liste est sur mon écran.`,
    ],
    bad ? 'sad' : 'proud',
  );
};

// An app's windows closed by its name; no window of that name: the model reads the order
const close =
  (name: string): Act =>
  async (lang, call) => {
    const r = await call('close_window', { app: name });
    if (!r.ok && /^no open window/.test(r.text)) return null;
    return r.ok
      ? pick(
          lang,
          [
            [`${name} fermé.`, `Et hop, ${name} fermé !`],
            [`${name} closed.`, `Boop, ${name} closed!`],
            [`${name} is closed!`, `BMO closed ${name}.`],
          ],
          'neutral',
        )
      : failed(lang, r.text);
  };

// a file, a folder, a page, a thing (une sauvegarde) or a sentence is not an app's name
const appName = (s: string) =>
  /[/\\:]|^(un|une|des|mon|ma|mes)\s|\b(fichier|dossier|page|site|lien|file|folder|link|et|and|puis|then)\b/i.test(s) ||
  s.split(/\s+/).length > 3
    ? null
    : s.trim();

const MOVE_WORDS: [RegExp, Move][] = [
  [/^(backflips?|saltos? arri[eè]re|back ?flips?)$/i, 'backflip'],
  [/^(frontflips?|saltos?(?: avant)?|front ?flips?)$/i, 'frontflip'],
  [/^(roues?|cartwheels?)$/i, 'cartwheel'],
  [/^(sauts?|jumps?)$/i, 'jump'],
  [/^(pirouettes?|toupies?|spins?)$/i, 'spin'],
  [/^(danses?|dances?)$/i, 'dance'],
  [/^(r[eé]v[eé]rences?|bows?)$/i, 'bow'],
];
const moveOf = (what: string, times?: string): Act | null => {
  const move = MOVE_WORDS.find(([re]) => re.test(what.trim()))?.[1];
  return move ? act(move, Number(times ?? 1)) : null;
};
const WIDGET_WORDS: [RegExp, Widget][] = [
  [/audio|son|sound/i, 'audio'],
  [/r[eé]seau|wi-?fi|bluetooth|network/i, 'network'],
  [/[eé]cran|luminosit[eé]|screen|brightness/i, 'screen'],
  [/batterie|[eé]nergie|battery|power/i, 'power'],
];
const widgetOf = (what: string): Act | null => {
  const name = WIDGET_WORDS.find(([re]) => re.test(what))?.[1];
  return name ? widget(name) : null;
};

// ── Timers: the one timer plugin the guides know (Sands' smartTimer), else a reminder from systemd ──

// Numbers said in words, French and English (a timer's minutes and hours)
const NUMBER_WORDS: Record<string, number> = Object.fromEntries([
  ...'zero un deux trois quatre cinq six sept huit neuf dix onze douze treize quatorze quinze seize'
    .split(' ')
    .map((w, i) => [w, i]),
  ...ONES.map((w, i) => [w, i]),
  ['une', 1],
  ['a', 1],
  ['an', 1],
  ['vingt', 20],
  ['trente', 30],
  ['quarante', 40],
  ['cinquante', 50],
  ['soixante', 60],
  ...TENS.slice(2).map((w, i) => [w, 20 + 10 * i]),
]);
const WORDS_RE = Object.keys(NUMBER_WORDS)
  .sort((a, b) => b.length - a.length)
  .join('|');
// a number in digits or in words ("25", "vingt-cinq", "twenty five", "vingt et un")
const NUM = `(?:\\d+(?:[.,]\\d+)?|(?:${WORDS_RE})(?:[- ](?:et[- ])?(?:${WORDS_RE}))?)`;
export function numberOf(s: string): number | null {
  const t = s.trim().toLowerCase().replace(',', '.');
  if (/^\d+(\.\d+)?$/.test(t)) return Number(t);
  // 4 × 20, not a sum
  if (/quatre[- ]vingt/.test(t)) return null;
  let n = 0;
  for (const w of t.split(/[- ]+/).filter((x) => x !== 'et' && x !== 'and')) {
    if (!Object.hasOwn(NUMBER_WORDS, w)) return null;
    n += NUMBER_WORDS[w];
  }
  return n;
}

// A duration said in an order ("30 min", "1h30", "trente minutes", "une demi-heure", "an hour and a half") and the
// words around it (the label); null without one
export function durationOf(text: string): { secs: number; rest: string } | null {
  const t = text.toLowerCase().replace(/’/g, "'");
  const H = '(?:h|heures?|hours?|hrs?)';
  const M = '(?:min(?:ute)?s?|mn|m)';
  const S = '(?:s|sec(?:onde|ond)?s?)';
  const forms: [string, (m: string[]) => number][] = [
    ['(?:une\\s+|1\\s+)?demi[- ]heure|half\\s+an\\s+hour', () => 1800],
    ["(?:un\\s+|1\\s+)?quart\\s+d'\\s*heure|(?:a\\s+)?quarter\\s+of\\s+an\\s+hour", () => 900],
    ['(?:an|one)\\s+hour\\s+and\\s+a\\s+half', () => 5400],
    [`(${NUM})\\s*${H}\\s+(?:et|and)\\s+(?:demie?|a\\s+half)`, (m) => (numberOf(m[1]) ?? 0) * 3600 + 1800],
    [
      `(${NUM})\\s*${H}\\s*(\\d{1,2})?(?:\\s*${M})?(?![\\w'])`,
      (m) => (numberOf(m[1]) ?? 0) * 3600 + Number(m[2] ?? 0) * 60,
    ],
    [
      `(${NUM})\\s*${M}(?:\\s*(?:et\\s+|and\\s+)?(\\d{1,2})\\s*${S})?(?![\\w'])`,
      (m) => (numberOf(m[1]) ?? 0) * 60 + Number(m[2] ?? 0),
    ],
    [`(${NUM})\\s*${S}(?![\\w'])`, (m) => numberOf(m[1]) ?? 0],
  ];
  for (const [re, secs] of forms) {
    const m = t.match(new RegExp(`(?:^|\\s)(?:${re})`));
    if (!m) continue;
    const s = Math.round(secs([...m]));
    if (!(s > 0)) return null;
    const at = m.index ?? 0;
    return { secs: s, rest: `${text.slice(0, at)} ${text.slice(at + m[0].length)}`.replace(/\s+/g, ' ').trim() };
  }
  return null;
}

// What is left of "pour les lasagnes de" once the little words around it go
const label = (s: string) =>
  s
    .replace(/^(?:(?:pour|for|de|du|des|les|la|le|the|my|mes|mon|ma|of|on|sur|à|au)\s+|(?:d'|l')\s*)+/i, '')
    .replace(/\s+(?:de|d'|pour|for|of)$/i, '')
    .replace(/["«»]/g, '')
    .trim();

// "30 min", "1 h 30", "45 s"; in words for his voice
const clock = (secs: number) => {
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h) return `${h} h${m ? ` ${String(m).padStart(2, '0')}` : ''}`;
  if (m) return `${m} min${s ? ` ${s} s` : ''}`;
  return `${s} s`;
};
const said = (secs: number) => {
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const unit = (n: number, w: string) => `${words(Math.min(n, 99))} ${w}${n === 1 ? '' : 's'}`;
  return [h ? unit(h, 'hour') : '', m ? unit(m, 'minute') : '', !h && !m ? unit(secs, 'second') : '']
    .filter(Boolean)
    .join(' and ');
};
// what Sands' start reads, as its launcher does
const startText = (secs: number) => {
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h) return `${h}h${m ? String(m).padStart(2, '0') : ''}${s ? ` ${s} s` : ''}`;
  return m ? `${m} min${s ? ` ${s} s` : ''}` : `${s} s`;
};
// m:ss (or h:mm:ss) of a remaining time
const left = (secs: number) => {
  const h = Math.floor(secs / 3600);
  const mm = String(Math.floor((secs % 3600) / 60)).padStart(h ? 2 : 1, '0');
  return `${h ? `${h}:` : ''}${mm}:${String(secs % 60).padStart(2, '0')}`;
};

// the guides the timers read (tests give theirs)
let guidesNow: () => Guides | null = () => readGuides();
export const setGuides = (f: () => Guides | null): void => {
  guidesNow = f;
};
// The one timer target of the guides (a running one first); null: none, a reminder instead; undefined: several (the
// model asks which), or no guides yet (the daemon's first ones are being made: the model reads DMS itself)
function timerTarget(): TargetGuide | null | undefined {
  const g = guidesNow();
  if (!g) return undefined;
  const all = Object.values(g.targets).filter(isTimer);
  const on = all.filter((t) => t.live !== false);
  const list = on.length ? on : all;
  return list.length === 1 ? list[0] : list.length ? undefined : null;
}
type Timer = { label: string; phase: string; remaining: number; total: number };
// the timers a status answer shows (dms_ipc adds "Read back with status: {json}" after an action)
const timersIn = (text: string): Timer[] | null => {
  const j = text.match(/\{[\s\S]*\}/)?.[0];
  try {
    const t = j ? JSON.parse(j).timers : null;
    return Array.isArray(t) ? t : null;
  } catch {
    return null;
  }
};

// One call of the timer plugin; no r: no plugin (t null), several (t undefined), or it has no such function
async function timerCall(
  call: Call,
  fn: string,
  args: unknown[] = [],
  why = '',
): Promise<{ t: TargetGuide | null | undefined; r?: { ok: boolean; text: string } }> {
  const t = timerTarget();
  if (!t?.fns.some((f) => f.name === fn)) return { t };
  return { t, r: await call('dms_ipc', { target: t.target, function: fn, args, why }) };
}
const plugOff = (text: string) => /is off or was removed|Target not found/i.test(text);
const dmsDown = (text: string) => /DMS is not running/i.test(text);
// the plugin's own answer, without the tool's FAILED and its guide
const answer = (text: string) => text.replace(/^FAILED: /, '').split('\n')[0];

// Sands on its card, after the reminder: installed from DMS's registry when no timer plugin is here, turned back on
// when it is off. true once it is here; else what the reply adds, in French and in English ('' when the user said no)
async function sands(call: Call, why: 'none' | 'off', plugin: string): Promise<true | [string, string]> {
  const r = await call(
    'dms_ipc',
    why === 'none'
      ? {
          target: 'plugins',
          function: 'install',
          args: ['smartTimer'],
          why: "Sands, from DMS's plugin registry: timers you can see in the bar, to pause, lengthen or snooze.",
        }
      : {
          target: 'plugins',
          function: 'enable',
          args: [plugin],
          why: 'Turn Sands back on: timers you can see in the bar.',
        },
  );
  if (/^(Denied by the user|Nobody answered the card)/.test(r.text)) return ['', ''];
  if (r.ok) return true;
  // its first sentence, without what the tool tells the model
  const said = r.text.replace(/^FAILED: /, '').split(/\.\s|\n/)[0];
  return why === 'none'
    ? [` Sands ne s'est pas installé : ${said}.`, ` Sands did not install: ${said}.`]
    : [` Sands ne s'est pas rallumé : ${said}.`, ` Sands did not turn on: ${said}.`];
}

const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
// a label's letters: Sands capitalises it and drops an emoji or a small word at its ends
const letters = (s: string) =>
  s
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
type Moved = { moved: true; left: number } | { moved: false; end: [string, string] };
// Sands just came (installed, or turned back on): the reminder moves into it. Its time left with the same label, read
// back by status; only then the systemd timer stops. Anything wrong: the reminder stays, and the reply says why
async function moveIn(call: Call, target: string, unit: string, ends: number, name: string): Promise<Moved> {
  const kept = (fr: string, en: string): Moved => ({
    moved: false,
    end: [` Sands est là, mais ${fr} : le rappel reste.`, ` Sands is here, but ${en}: the reminder stays.`],
  });
  let left = 0;
  let r = { ok: false, text: '' };
  // a plugin just turned on takes a moment to answer
  for (let i = 0; i < 12; i++) {
    left = Math.floor((ends - Date.now()) / 1000);
    // it rings in a moment anyway
    if (left < 15)
      return {
        moved: false,
        end: [
          ' Sands est là ; ton rappel sonne dans un instant, je le laisse.',
          ' Sands is here; your reminder rings in a moment, so it stays.',
        ],
      };
    r = await call('dms_ipc', {
      target,
      function: 'start',
      args: [`${startText(left)}${name ? ` ${name}` : ''}`],
      why: `Move the reminder into Sands: ${clock(left)} left${name ? ` for ${name}` : ''}.`,
    });
    if (r.ok || !/No DMS target|Target not found|not running now|is off or was removed/i.test(r.text)) break;
    await wait(500);
  }
  if (!r.ok) {
    const why = answer(r.text).split(/\.\s/)[0];
    return kept(`le minuteur n'a pas pu y passer (${why})`, `the timer could not move into it (${why})`);
  }
  // the state dms_ipc read back after the start, else read now
  const timers =
    timersIn(r.text) ??
    timersIn((await call('dms_ipc', { target, function: 'status', args: [], why: 'Read the timers back.' })).text);
  const mine = timers?.some(
    (x) =>
      x.phase === 'running' && Math.abs(x.total - left) <= 2 && (!name || letters(name).includes(letters(x.label))),
  );
  if (!mine) return kept('il ne montre pas le minuteur', 'it does not show the timer');
  const s = await call('run_shell', {
    command: `systemctl --user stop ${unit}.timer`,
    why: 'The timer now runs in Sands: the backup reminder stops.',
  });
  if (!s.ok)
    return {
      moved: false,
      end: [
        ` Sands est là et ton minuteur y tourne, mais le rappel de secours ne s'est pas arrêté : tu auras les deux.`,
        ' Sands is here and your timer runs in it, but the backup reminder did not stop: you get both.',
      ],
    };
  return { moved: true, left };
}

// BMO's reminders that wait for a timer plugin (none, Sands off, DMS down, or its card said no), kept in a file so a
// daemon started again still knows them. Only the quick command's: the model's own systemd-run reminders stay as
// they are
type Pending = { unit: string; name: string; ends: number };
const pendingFile = () => join(DATA_HOME, 'heybmo', 'reminders.json');
export function pendingNow(): Pending[] {
  try {
    const j = JSON.parse(readFileSync(pendingFile(), 'utf8'));
    return Array.isArray(j)
      ? j.filter(
          (p) => /^bmo-timer-[a-z0-9]+$/.test(p?.unit) && typeof p.name === 'string' && typeof p.ends === 'number',
        )
      : [];
  } catch {
    return [];
  }
}
// the user's timer labels: 0600, as the other files that hold their words
const setPending = (list: Pending[]): void =>
  savePrivate(
    pendingFile(),
    list.filter((p) => p.ends > Date.now()),
  );

// Sands came by itself (installed from DMS's settings, the guides made again): the reminders that wait move into it
// with the same checks as after its card (moveIn), one try each and no chat message, only the log. Once at a time
let moving: Promise<void> = Promise.resolve();
export function movePending(call: Call, log: (line: string) => void = console.error): Promise<void> {
  moving = moving
    .then(async () => {
      const list = pendingNow();
      const t = timerTarget();
      if (!list.length || !t || t.live === false) return;
      setPending([]);
      for (const p of list) {
        // the unit only: the label is the user's words, and the log keeps no conversation (log.ts)
        const what = `bmo: reminder ${p.unit}`;
        // stopped by the user meanwhile, or rung
        if (!(await call('run_shell', { command: `systemctl --user is-active ${p.unit}.timer` })).ok) {
          log(`${what}: gone, nothing to move`);
          continue;
        }
        const m = await moveIn(call, t.target, p.unit, p.ends, p.name);
        log(`${what}: ${m.moved ? `moved into ${t.target}, ${m.left} s left` : 'kept'}`);
      }
    })
    .catch((e) => log(`bmo: reminders not moved: ${e?.message}`));
  return moving;
}
// A move's calls with no chat (movePending): dms and systemctl run as they are, a DMS answer judged as dms_ipc does
export const direct: Call = async (tool, a) => {
  const argv =
    tool === 'dms_ipc'
      ? ['dms', 'ipc', 'call', String(a.target), String(a.function), ...((a.args as unknown[]) ?? []).map(String)]
      : String(a.command).split(' ');
  if (tool === 'run_shell' && argv[0] !== 'systemctl') return { ok: false, text: 'Not run: only systemctl here.' };
  const r = await exec(argv[0], argv.slice(1), { timeout: 15000 });
  const out = `${r.out}${r.err}`.trim();
  if (tool === 'run_shell') return { ok: r.code === 0, text: out };
  const failed = failureOf(guidesNow()?.targets[String(a.target)] ?? null, String(a.function), out, r.code);
  return failed ? { ok: false, text: `FAILED: ${failed}` } : { ok: true, text: out };
};

// No timer plugin (or it is off, or DMS is down): a systemd timer of the user's sends a notification at the end.
// run_shell shows the card (systemd-run is not a known safe command): the user sees what will run. Then Sands, on its
// own card (DMS down: neither can work).
export const SANDS = 'smartTimer';
const reminder =
  (secs: number, name: string, shown: string, why: 'none' | 'off' | 'down', t: TargetGuide | null = null): Act =>
  async (lang, call) => {
    const title = name || (lang === 'fr' ? 'Minuteur' : 'Timer');
    const body = lang === 'fr' ? `${clock(secs)} écoulées` : `${clock(secs)} are up`;
    const q = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;
    const unit = `bmo-timer-${Date.now().toString(36)}`;
    const r = await call('run_shell', {
      command: `systemd-run --user --unit=${unit} --on-active=${secs}s --timer-property=AccuracySec=1s notify-send -u critical -a BMO ${q(title)} ${q(body)}`,
      why: `A reminder in ${clock(secs)}: no timer plugin runs.`,
    });
    if (!r.ok) return failed(lang, r.text);
    // it counts from now, once its card was answered
    const ends = Date.now() + secs * 1000;
    const fr = shown ? ` pour ${shown}` : '';
    const en = shown ? ` for ${shown}` : '';
    const head = {
      none: ['Pas de plugin minuteur', 'No timer plugin'],
      off: ['Sands est éteint', 'Sands is off'],
      down: ['DMS ne tourne pas', 'DMS is not running'],
    }[why];
    let end: [string, string] = [" Elle s'affichera si DMS est revenu d'ici là.", ' It shows if DMS is back by then.'];
    const s = why === 'down' ? end : await sands(call, why, t?.plugin ?? t?.target ?? SANDS);
    // no Sands yet: the reminder waits for it (movePending), unless it rings first
    if (s !== true) {
      end = s;
      setPending([...pendingNow(), { unit, name, ends }]);
    } else {
      const m = await moveIn(call, t?.target ?? SANDS, unit, ends, name);
      if (m.moved) {
        // to the minute, as one says it (the bar shows the seconds)
        const left = m.left >= 120 ? Math.round(m.left / 60) * 60 : m.left;
        const came =
          why === 'none' ? ['Sands est installé', 'Sands is installed'] : ['Sands est rallumé', 'Sands is back on'];
        return pick(
          lang,
          [
            `${came[0]} et ton minuteur y est passé : il reste ${clock(left)}${fr}. Le rappel de secours est annulé.`,
            `${came[1]} and your timer moved into it: ${clock(left)} left${en}. The backup reminder is off.`,
            `Sands is here! ${said(left)} left in the hourglass.`,
            `Sands est là ! Il reste ${clock(left)} au sablier.`,
          ],
          'proud',
          ['Good news!'],
        );
      }
      end = m.end;
    }
    return pick(
      lang,
      [
        `${head[0]} : je t'envoie une notification dans ${clock(secs)}${fr}.${end[0]}`,
        `${head[1]}: I will send you a notification in ${clock(secs)}${en}.${end[1]}`,
        `No hourglass here, so BMO will ping you in ${said(secs)}.`,
        `Pas de sablier ici, alors BMO te prévient dans ${clock(secs)}.`,
      ],
      'neutral',
    );
  };

// ordered: a verb said to start one ("mets un minuteur"); without one nor a duration it is not an order
const timerStart = (what: string, ordered: boolean): Act | null => {
  // a time of day ("à 18h", "at 6"), more numbers ("2 fois 10 min"): the model reads it
  if (/(?:^|\s)(?:à|a|at|vers|until|jusqu'à|jusqu'a)\s+\d{1,2}\s*(?:h|:|pm|am|heures?)/i.test(what)) return null;
  const d = durationOf(what);
  if (!d && !ordered) return null;
  const name = d ? label(d.rest) : '';
  if (d && (/\d/.test(name) || d.secs > 100 * 3600)) return null;
  // the rest of a duration in two parts ("et quart", "and a quarter"), or one no form reads ("trois quarts d'heure")
  if (d && /^(?:et|and)\b|\b(?:quarts?|quarters?|demie?|half)\b/i.test(name)) return null;
  if (!d && /\b(?:heures?|minutes?|secondes?|hours?|mins?|secs?|seconds?)\b/i.test(what)) return null;
  return async (lang, call) => {
    if (!d)
      return pick(
        lang,
        ['Un minuteur de combien de temps ?', 'A timer for how long?', 'For how long? Tell BMO!'],
        'question',
      );
    // the user's words around the name ("les lasagnes", "the pasta")
    const shown = name
      ? d.rest
          .replace(/^(?:pour|for)\s+/i, '')
          .replace(/["«»]/g, '')
          .trim()
      : '';
    const why = `Start a ${clock(d.secs)} timer${name ? ` for ${name}` : ''}.`;
    const { t, r } = await timerCall(call, 'start', [`${startText(d.secs)}${name ? ` ${name}` : ''}`], why);
    if (t === undefined) return null;
    if (!r) return reminder(d.secs, name, shown, 'none')(lang, call);
    if (!r.ok && dmsDown(r.text)) return reminder(d.secs, name, shown, 'down')(lang, call);
    if (!r.ok && plugOff(r.text)) return reminder(d.secs, name, shown, 'off', t)(lang, call);
    if (!r.ok) return failed(lang, answer(r.text));
    // started, and the state read back shows it running (Sands capitalises the label)
    const timers = timersIn(r.text);
    const mine = (x: Timer) =>
      x.phase === 'running' && (x.label.toLowerCase() === name.toLowerCase() || Math.abs(x.total - d.secs) <= 1);
    if (timers && !timers.some(mine))
      return pick(
        lang,
        [
          `Sands dit qu'il a démarré, mais je ne le vois pas dans ses minuteurs : ${answer(r.text)}`,
          `Sands says it started, but I do not see it in its timers: ${answer(r.text)}`,
          'Hmm, BMO cannot see the timer. It is on my screen.',
          "Hmm, je ne vois pas le minuteur. C'est écrit sur mon écran.",
        ],
        'sad',
      );
    const fr = shown ? ` pour ${shown}` : '';
    const en = shown ? ` for ${shown}` : '';
    return pick(
      lang,
      [
        [
          `C'est parti : ${clock(d.secs)}${fr}.`,
          `Minuteur lancé : ${clock(d.secs)}${fr}.`,
          `Et hop, ${clock(d.secs)} au sablier${fr} !`,
        ],
        [
          `Timer set: ${clock(d.secs)}${en}.`,
          `Started: ${clock(d.secs)}${en}.`,
          `The sand is falling: ${clock(d.secs)}${en}!`,
        ],
        [
          `Timer set! ${said(d.secs)}.`,
          `The sand is falling, ${said(d.secs)}!`,
          `BMO is watching the hourglass, ${said(d.secs)}.`,
        ],
      ],
      'proud',
    );
  };
};

// no timer running, or no timer plugin (several: the model asks which)
const noTimer = (lang: QuickLang, t: TargetGuide | null | undefined): Said | null =>
  t === undefined
    ? null
    : t
      ? pick(lang, ['Aucun minuteur en cours.', 'No timer running.', 'There is no timer running.'], 'neutral')
      : pick(lang, ['Pas de plugin minuteur ici.', 'No timer plugin here.', 'BMO has no hourglass here.'], 'neutral');

const timerAdd = (amount: string, unit: string, minus: boolean): Act | null => {
  const n0 = numberOf(amount);
  if (n0 === null || !(n0 > 0)) return null;
  const n = Math.round(n0 * (/^h/i.test(unit) ? 60 : 1)) * (minus ? -1 : 1);
  return async (lang, call) => {
    const { t, r } = await timerCall(
      call,
      'add',
      [n],
      `${n > 0 ? 'Add' : 'Take off'} ${Math.abs(n)} min on the timer.`,
    );
    if (!r) return noTimer(lang, t);
    if (!r.ok && /^FAILED: (No timer|Aucun minuteur)/.test(r.text))
      return pick(
        lang,
        [
          `Aucun minuteur en cours, rien à ${minus ? 'raccourcir' : 'rallonger'}. Dis « minuteur ${Math.abs(n)} min » pour en lancer un.`,
          `No timer running, nothing to change. Say "timer ${Math.abs(n)} min" to start one.`,
          'There is no timer running.',
          'Aucun minuteur en cours.',
        ],
        'neutral',
      );
    if (!r.ok && /Not changed|Pas changé/i.test(r.text))
      return pick(
        lang,
        [
          'Pas changé : un minuteur ne descend pas sous 0:10 et dure au plus 100 h.',
          'Not changed: a timer never goes under 0:10 nor over 100 hours.',
          'BMO cannot stretch the sand that far.',
          'BMO ne peut pas étirer le sable jusque-là.',
        ],
        'sad',
      );
    if (!r.ok) return failed(lang, answer(r.text));
    const now = timersIn(r.text)?.[0];
    const sign = n > 0 ? '+' : '−';
    return pick(lang, [
      `${sign}${Math.abs(n)} min${now ? ` : il reste ${left(now.remaining)}` : ''}.`,
      `${sign}${Math.abs(n)} min${now ? `: ${left(now.remaining)} left` : ''}.`,
      `${words(Math.min(Math.abs(n), 99))} ${n > 0 ? 'more' : 'fewer'} minute${Math.abs(n) === 1 ? '' : 's'}!`,
      `${Math.abs(n)} min de ${n > 0 ? 'plus' : 'moins'} !`,
    ]);
  };
};

// Stop: what rings first, else the next timer (Sands' own order); "stop the alarm" when nothing rings stops nothing
const timerStop =
  (alarm: boolean): Act =>
  async (lang, call) => {
    if (alarm) {
      const s = await timerCall(call, 'status');
      if (!s.r) return noTimer(lang, s.t);
      if (s.r.ok && /"ringing":\s*false/.test(s.r.text))
        return pick(lang, ['Rien ne sonne.', 'Nothing is ringing.', 'Nothing is ringing, all quiet.'], 'neutral');
    }
    const { t, r } = await timerCall(call, 'stop', [], alarm ? 'Stop the alarm.' : 'Cancel the next timer.');
    if (!r) return noTimer(lang, t);
    if (!r.ok && /No timer|Aucun minuteur/.test(r.text)) return noTimer(lang, t);
    if (!r.ok) return failed(lang, answer(r.text));
    if (/^Alarm stopped/i.test(r.text))
      return pick(
        lang,
        ['Alarme arrêtée.', 'Alarm stopped.', ['Shh, the alarm is off.', 'Quiet now, alarm off.']],
        'neutral',
      );
    return pick(
      lang,
      [
        'Minuteur annulé. Dis « remets le minuteur » dans les 5 s pour le récupérer.',
        'Timer cancelled. Say "undo the timer" within 5 s to bring it back.',
        'Timer cancelled.',
        'Minuteur annulé.',
      ],
      'neutral',
    );
  };

// a call whose good answer needs no reading: these words; nothing: the words for "No timer" or "Nothing to undo"
const timerPlain =
  (fn: string, why: string, ok: Texts, mood: SpokenMood, nothing?: Texts): Act =>
  async (lang, call) => {
    const { t, r } = await timerCall(call, fn, [], why);
    if (!r) return noTimer(lang, t);
    if (!r.ok && /^FAILED: (No timer|Aucun minuteur|Nothing to undo|Rien à annuler)/.test(r.text))
      return nothing ? pick(lang, nothing, 'sad') : noTimer(lang, t);
    return r.ok ? pick(lang, ok, mood) : failed(lang, answer(r.text));
  };
const CLEARED: Texts = [
  'Tous les minuteurs sont annulés.',
  'Every timer is cancelled.',
  'All the hourglasses are empty now.',
];
const PAUSED: Texts = ['Minuteur en pause.', 'Timer paused.', 'The sand stopped falling.'];
const RESUMED: Texts = ['Le minuteur repart.', 'Timer running again.', 'The sand falls again.'];
const UNDONE: Texts = ['Minuteur rétabli.', 'Timer restored.', 'The timer is back!'];
const TOO_LATE: Texts = [
  'Trop tard : un minuteur arrêté ne revient que dans les 5 s.',
  'Too late: a stopped timer comes back only within 5 s.',
  'Too late, the sand is gone.',
];

const timerSnooze = (amount?: string): Act | null => {
  const n = amount ? numberOf(amount) : 0;
  if (n === null) return null;
  return async (lang, call) => {
    const { t, r } = await timerCall(call, 'snooze', [n], 'Snooze the ringing timer.');
    if (!r) return noTimer(lang, t);
    if (!r.ok && /nothing is ringing/i.test(r.text))
      return pick(lang, ['Rien ne sonne.', 'Nothing is ringing.', 'Nothing is ringing.'], 'neutral');
    if (!r.ok) return failed(lang, answer(r.text));
    const m = Number(r.text.match(/"minutes":\s*(\d+)/)?.[1] ?? n) || 5;
    return pick(
      lang,
      [`Alarme repoussée de ${m} min.`, `Snoozed for ${m} min.`, `Snoozed! ${said(m * 60)} more.`],
      'sleepy',
    );
  };
};

// What is left: named, the order said "timer"; about, what it asked about ("pour les lasagnes"). Without either, or
// about something no timer is named after, the model answers (a download, the battery)
const timerStatus =
  (named: boolean, about = ''): Act =>
  async (lang, call) => {
    const { t, r } = await timerCall(call, 'status', [], 'How long the timers have left.');
    if (!r) return named ? noTimer(lang, t) : null;
    if (!r.ok) return failed(lang, answer(r.text));
    const all = timersIn(r.text);
    if (!all) return null;
    const asked = label(about).toLowerCase();
    const list = asked ? all.filter((x) => x.label.toLowerCase().includes(asked)) : all;
    if (!list.length) return named && !asked ? noTimer(lang, t) : null;
    const one = (x: Timer, fr: boolean) =>
      x.phase === 'ringing'
        ? `${x.label} ${fr ? 'sonne !' : 'is ringing!'}`
        : `${fr ? 'il reste ' : ''}${left(x.remaining)}${fr ? ' pour' : ' left for'} ${x.label}${x.phase === 'paused' ? (fr ? ' (en pause)' : ' (paused)') : ''}`;
    const up = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1)}${/[!?.]$/.test(s) ? '' : '.'}`;
    const next = list.find((x) => x.phase !== 'ringing') ?? list[0];
    const minutes = Math.max(60, Math.round(next.remaining / 60) * 60);
    return pick(
      lang,
      [
        up(list.map((x) => one(x, true)).join(' ; ')),
        up(list.map((x) => one(x, false)).join('; ')),
        next.phase === 'ringing' ? 'The timer is ringing!' : `${said(minutes)} left on the timer.`,
        next.phase === 'ringing' ? 'Le minuteur sonne !' : `Il reste ${clock(minutes)} au minuteur.`,
      ],
      next.phase === 'ringing' ? 'excited' : 'neutral',
    );
  };

const TIMER = '(?:minuteur|minuterie|timer|chrono|compte\\s+[aà]\\s+rebours)';

// The time, from the clock (no tool)
const timeNow: Act = async (lang) => {
  const d = new Date();
  const h = d.getHours();
  const m = d.getMinutes();
  const mm = String(m).padStart(2, '0');
  const h12 = h % 12 || 12;
  const spoken = `${words(h12)} ${m ? pair(m) : "o'clock"}`;
  return pick(
    lang,
    [
      `Il est ${h} h ${mm}.`,
      `It is ${h12}:${mm} ${h < 12 ? 'am' : 'pm'}.`,
      [`It is ${spoken}!`, `BMO's clock says ${spoken}.`],
    ],
    'happy',
    ['Beep boop!'],
  );
};

// The date, from the clock (no tool); his voice says the day as an ordinal ("the fifteenth")
const NTH: Record<string, string> = {
  one: 'first',
  two: 'second',
  three: 'third',
  five: 'fifth',
  eight: 'eighth',
  nine: 'ninth',
  twelve: 'twelfth',
};
const nth = (n: number) => words(n).replace(/(\w+)$/, (w) => NTH[w] ?? `${w.replace(/y$/, 'ie')}th`);
const dateNow: Act = async (lang) => {
  const d = new Date();
  const fr = d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  const day = d.toLocaleDateString('en-US', { weekday: 'long' });
  const month = d.toLocaleDateString('en-US', { month: 'long' });
  return pick(
    lang,
    [
      `Nous sommes le ${fr}.`,
      `Today is ${day}, ${month} ${d.getDate()}.`,
      [`Today is ${day}, ${month} ${nth(d.getDate())}!`, `BMO's calendar says ${day}, ${month} ${nth(d.getDate())}.`],
    ],
    'happy',
  );
};

// The battery, read from power_profile's status ("battery 80% Discharging"); none, or two: said, or the model
const battery: Act = async (lang, call) => {
  const r = await call('power_profile', { action: 'status' });
  if (r.ok && /^no battery/m.test(r.text))
    return pick(
      lang,
      [
        "Pas de batterie ici : l'ordi est sur secteur.",
        'No battery here: this PC runs on mains power.',
        'BMO sees no battery here!',
      ],
      'neutral',
    );
  const all = r.ok ? [...r.text.matchAll(/^battery (\d+)% (.*)$/gm)] : [];
  if (all.length !== 1) return null;
  const v = Number(all[0][1]);
  const state = all[0][2].trim().toLowerCase();
  const charging = state === 'charging';
  const [fr, en] =
    state === 'full'
      ? [', pleine', ', full']
      : charging
        ? [', en charge', ', charging']
        : state === 'discharging'
          ? ['', '']
          : [` (${state})`, ` (${state})`];
  return pick(
    lang,
    [
      `Batterie à ${v} %${fr}.`,
      `Battery at ${v}%${en}.`,
      charging ? `Battery at ${words(v)} percent, and charging!` : `Battery at ${words(v)} percent!`,
    ],
    charging ? 'happy' : v <= 20 ? 'sad' : 'neutral',
  );
};

// ── The phrasings ──

const IP = '((?:\\d{1,3}\\.){3}\\d{1,3})';
// Bluetooth (and its typos: blutooth, bluetooh) or Wi-Fi (wifi, wi fi)
const RADIO = 'blue?too?t?h|wi[- ]?fi';
const OFF_FR = /^(coupe|d[eé]sactive|[eé]tein[st]?|arr[eê]te|ferme|enl[eè]ve)/i;
// ask: a question mark does not send it to the model (how long a timer has left)
type Rule = [QuickLang, RegExp, (m: RegExpMatchArray) => Act | null, boolean?];
const R = (lang: QuickLang, re: string, make: Rule[2], ask = false): Rule => [
  lang,
  new RegExp(`^(?:${re})$`, 'iu'),
  make,
  ask,
];
const on = (s?: string) => /^(on|enable)$/i.test(s ?? '');

const RULES: Rule[] = [
  // Timers (the plugin the guides know, else a reminder): first, as their verbs are the apps' and the media's
  R(
    'fr',
    `(r?ajoute|r?ajouter|enl[eè]ve|enlever|retire|retirer)\\s+(?:encore\\s+)?(${NUM})\\s*(minutes?|mins?|mn|heures?|h)(?:\\s+de\\s+plus)?(?:\\s+(?:au|du|sur\\s+le|[aà]\\s+mon|[aà]\\s+la|de\\s+mon)\\s+${TIMER})?`,
    (m) => timerAdd(m[2], m[3], !/ajout/i.test(m[1])),
  ),
  R(
    'en',
    `(add|take\\s+off|remove)\\s+(${NUM})\\s+(?:more\\s+)?(minutes?|mins?|hours?)(?:\\s+(?:to|from|on)\\s+(?:the|my)\\s+timer)?`,
    (m) => timerAdd(m[2], m[3], !/^add/i.test(m[1])),
  ),
  R('en', `(${NUM})\\s+more\\s+(minutes?|mins?|hours?)(?:\\s+on\\s+the\\s+timer)?`, (m) => timerAdd(m[1], m[2], false)),
  R('fr', `(?:annule|arr[eê]te|supprime|efface|stoppe)\\s+tous\\s+les\\s+${TIMER}s`, () =>
    timerPlain('clear', 'Cancel every timer.', CLEARED, 'neutral'),
  ),
  R('en', '(?:cancel|clear|stop)\\s+all\\s+(?:the\\s+|my\\s+)?timers', () =>
    timerPlain('clear', 'Cancel every timer.', CLEARED, 'neutral'),
  ),
  R(
    'fr',
    `(?:arr[eê]te|stoppe|stop|annule|coupe|supprime|enl[eè]ve)\\s+(?:le\\s+|mon\\s+|ce\\s+|l')(${TIMER}|alarme|sonnerie|r[eé]veil)`,
    (m) => timerStop(/alarme|sonnerie|r[eé]veil/i.test(m[1])),
  ),
  R('en', '(?:stop|cancel|kill|turn\\s+off)\\s+(?:the|my|this)\\s+(timer|countdown|alarm)', (m) =>
    timerStop(/alarm/i.test(m[1])),
  ),
  R(
    'fr',
    `(?:mets?\\s+(?:le|mon|les)\\s+${TIMER}s?\\s+en\\s+pause|(?:mets?\\s+en\\s+)?pause\\s+(?:le|mon|les)\\s+${TIMER}s?)`,
    () => timerPlain('pause', 'Pause the timers.', PAUSED, 'neutral'),
  ),
  R('en', '(?:pause|freeze)\\s+(?:the|my)\\s+timers?', () =>
    timerPlain('pause', 'Pause the timers.', PAUSED, 'neutral'),
  ),
  R('fr', `(?:relance|reprends|red[eé]marre)\\s+(?:le|mon|les)\\s+${TIMER}s?`, () =>
    timerPlain('resume', 'Resume the timers.', RESUMED, 'happy'),
  ),
  R('en', '(?:resume|unpause)\\s+(?:the|my)\\s+timers?', () =>
    timerPlain('resume', 'Resume the timers.', RESUMED, 'happy'),
  ),
  R(
    'fr',
    `(?:annule\\s+l'arr[eê]t(?:\\s+du\\s+${TIMER})?|remets?\\s+(?:le|mon)\\s+${TIMER}|ram[eè]ne\\s+(?:le|mon)\\s+${TIMER})`,
    () => timerPlain('undo', 'Bring back the timer just cancelled.', UNDONE, 'proud', TOO_LATE),
  ),
  R('en', '(?:undo\\s+(?:the\\s+)?timer|bring\\s+(?:back\\s+the\\s+timer|the\\s+timer\\s+back))', () =>
    timerPlain('undo', 'Bring back the timer just cancelled.', UNDONE, 'proud', TOO_LATE),
  ),
  R('fr', `(?:repousse|d[eé]cale)\\s+(?:l'alarme|le\\s+r[eé]veil)(?:\\s+(?:de\\s+)?(${NUM})\\s*min(?:utes?)?)?`, (m) =>
    timerSnooze(m[1]),
  ),
  R('en', `snooze(?:\\s+(?:the\\s+alarm|it))?(?:\\s+(?:for\\s+)?(${NUM})\\s*min(?:utes?)?)?`, (m) => timerSnooze(m[1])),
  R(
    'fr',
    `(?:il\\s+reste\\s+combien(?:\\s+de\\s+temps)?|combien\\s+de\\s+temps\\s+(?:il\\s+)?reste(?:-t-il)?|o[uù]\\s+en\\s+est\\s+(?:le|mon)\\s+${TIMER}|(?:le|mon)\\s+${TIMER}\\s+en\\s+est\\s+o[uù])(?:\\s+(?:au|du|sur\\s+le|pour|[aà]\\s+(?:mon|ton))\\s*(.+))?`,
    (m) => timerStatus(new RegExp(TIMER, 'i').test(m[0]), m[1]),
    true,
  ),
  R(
    'en',
    '(?:how\\s+(?:much\\s+time|long)\\s+(?:is\\s+)?left(?:\\s+on\\s+(?:the|my)\\s+(timer))?(?:\\s+for\\s+(.+))?|(timer)\\s+status)',
    (m) => timerStatus(!!(m[1] ?? m[3]), m[2]),
    true,
  ),
  // The time
  R('fr', 'quelle\\s+heure\\s+(?:est[- ]il|il\\s+est)|il\\s+est\\s+quelle\\s+heure', () => timeNow, true),
  R('en', "what\\s+time\\s+is\\s+it|what(?:'s|\\s+is)\\s+the\\s+time", () => timeNow, true),
  // The date, and the battery (read only)
  R(
    'fr',
    "(?:on\\s+est\\s+quel\\s+jour|quel\\s+jour\\s+(?:on\\s+est|sommes-nous|est-on|nous\\s+sommes)|(?:c['’]est\\s+)?quoi\\s+la\\s+date|quelle\\s+(?:est\\s+la\\s+)?date(?:\\s+on\\s+est)?|on\\s+est\\s+le\\s+combien)(?:\\s+aujourd['’]hui)?",
    () => dateNow,
    true,
  ),
  R(
    'en',
    "what(?:['’]s|\\s+is)\\s+(?:the\\s+)?date(?:\\s+today)?|what\\s+day\\s+is\\s+(?:it|today)|what(?:['’]s|\\s+is)\\s+today['’]s\\s+date",
    () => dateNow,
    true,
  ),
  R(
    'fr',
    '(?:(?:quel\\s+est\\s+le\\s+)?niveau\\s+(?:de\\s+)?(?:la\\s+)?batterie|(?:il\\s+(?:me\\s+)?reste\\s+)?combien\\s+de\\s+batterie(?:\\s+il\\s+(?:me\\s+)?reste)?|(?:et\\s+)?(?:la\\s+|ma\\s+)?batterie)',
    () => battery,
    true,
  ),
  R(
    'en',
    "battery(?:\\s+level)?|how\\s+much\\s+battery(?:\\s+(?:is\\s+)?left|\\s+do\\s+i\\s+have(?:\\s+left)?)?|what(?:['’]s|\\s+is)\\s+the\\s+battery(?:\\s+level)?",
    () => battery,
    true,
  ),
  // Bluetooth and Wi-Fi on or off (off for Wi-Fi asks the user in the tool: it can cut BMO off)
  R(
    'fr',
    `(coupe|d[eé]sactive|[eé]tein[st]?|arr[eê]te|ferme|active|allume|r[eé]active|rallume|mets?)\\s+(?:le\\s+|la\\s+)?(${RADIO})`,
    (m) => radio(m[2], !OFF_FR.test(m[1])),
  ),
  R(
    'en',
    `(?:(?:turn|switch)\\s+(on|off)\\s+(?:the\\s+)?(${RADIO})|(?:turn|switch)\\s+(?:the\\s+)?(${RADIO})\\s+(on|off)|(enable|disable)\\s+(?:the\\s+)?(${RADIO}))`,
    (m) => radio(m[2] ?? m[3] ?? m[6], on(m[1] ?? m[4] ?? m[5])),
  ),
  R('en', `(${RADIO})\\s+(on|off)`, (m) => radio(m[1], on(m[2]))),
  // The volume: a value, or a step up or down
  R(
    'fr',
    '(?:(?:(?:re)?mets?|r[eè]gle|passe|monte|augmente|baisse|diminue)\\s+(?:le\\s+)?(?:son|volume)\\s+(?:[aà]|sur)|(?:le\\s+)?(?:son|volume)\\s+(?:[aà]\\s+)?)\\s*(\\d{1,3})\\s*(?:%|pour\\s*cent)?',
    (m) => volume(pct(m[1])),
  ),
  R('fr', '(?:(?:mets?|monte|pousse)\\s+)?(?:le\\s+)?(?:son|volume)\\s+(?:[aà]\\s+fond|au\\s+max(?:imum)?)', () =>
    volume(100),
  ),
  R(
    'fr',
    '(monte|augmente|baisse|diminue)\\s+(?:le\\s+)?(?:son|volume)\\s+de\\s+(\\d{1,2})\\s*(?:%|pour\\s*cent)?',
    (m) => louder(/^(monte|augmente)/i.test(m[1]), Number(m[2])),
  ),
  R('en', '(?:set\\s+)?(?:the\\s+)?volume\\s+(?:to\\s+|at\\s+)?(\\d{1,3})\\s*(?:%|percent)?', (m) => volume(pct(m[1]))),
  R(
    'fr',
    '(monte|augmente|baisse|diminue)(?:\\s+un\\s+peu)?\\s+(?:le\\s+)?(?:son|volume)(?:\\s+un\\s+peu)?|(?:un\\s+peu\\s+)?(plus|moins)\\s+fort|(?:le\\s+)?(?:son|volume)\\s+(plus)\\s+(fort|haut|bas)',
    (m) => louder(m[4] ? !/bas/i.test(m[4]) : /^(monte|augmente|plus)/i.test(m[1] ?? m[2])),
  ),
  R(
    'en',
    '(?:turn\\s+(?:it|(?:the\\s+)?volume|the\\s+sound)\\s+(up|down)(?:\\s+a\\s+(?:bit|little))?|turn\\s+(up|down)\\s+the\\s+(?:volume|sound)|volume\\s+(up|down)|(louder|quieter)|(raise|lower)\\s+the\\s+(?:volume|sound))',
    (m) => louder(/^(up|louder|raise)$/i.test(m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5])),
  ),
  // Mute, read first (a toggle): "coupe le son", "remets? le son"
  R(
    'fr',
    '(?:(coupe)\\s+(?:le\\s+)?(?:son|volume)|(mets?)\\s+(?:le\\s+son\\s+)?en\\s+sourdine|(?:remets?|r[eé]active|rallume)\\s+le\\s+son|(?:enl[eè]ve|retire|coupe)\\s+la\\s+sourdine)',
    (m) => mute(!!(m[1] ?? m[2])),
  ),
  R('en', '(mute|unmute)(?:\\s+(?:the\\s+)?(?:sound|volume|audio))?', (m) => mute(/^mute$/i.test(m[1]))),
  // One album at random from the library, of an artist when named: "lance un album aléatoire (sur Feishin)"
  R(
    'fr',
    "(?:mets?|lance|joue|passe|[eé]coute)(?:-moi)?\\s+(?:un\\s+)?album\\s+(?:au\\s+hasard|al[eé]atoire)(?:\\s+(?:de|d['’])\\s*(.+?))?(?:\\s+(?:sur|dans)\\s+feishin)?",
    (m) => music('album', '', m[1], false, true),
  ),
  R('en', '(?:play|put\\s+on)\\s+(?:a\\s+)?random\\s+album(?:\\s+by\\s+(.+?))?(?:\\s+(?:on|in)\\s+feishin)?', (m) =>
    music('album', '', m[1], false, true),
  ),
  // Music by name: the album (and its artist after "de" or "by"), the playlist, the artist, the song
  R(
    'fr',
    "(?:mets?|lance|joue|passe|[eé]coute)(?:-moi)?\\s+(?:(l['’]album|la\\s+chanson|le\\s+morceau|le\\s+titre)\\s+(.+?)(?:\\s+(?:de|d['’])\\s*(.+))?|(?:la|ma)\\s+playlist\\s+(.+)|l['’]artiste\\s+(.+)|(?:un\\s+album(?:\\s+au\\s+hasard)?\\s+(?:de|d['’])|du|des)\\s*(.+))",
    (m) =>
      m[4]
        ? music('playlist', m[4])
        : m[5] || m[6]
          ? music('artist', m[5] ?? m[6], undefined, !!m[6])
          : music(/album/i.test(m[1]) ? 'album' : 'song', m[2], m[3]),
  ),
  R(
    'en',
    '(?:play|put\\s+on)\\s+(?:(?:the\\s+)?(album|song|track)\\s+(.+?)(?:\\s+by\\s+(.+))?|(?:the\\s+)?playlist\\s+(.+)|my\\s+(.+?)\\s+playlist|(?:the\\s+)?artist\\s+(.+))',
    (m) =>
      m[4] || m[5]
        ? music('playlist', m[4] ?? m[5])
        : m[6]
          ? music('artist', m[6])
          : music(m[1].toLowerCase() === 'album' ? 'album' : 'song', m[2], m[3]),
  ),
  // The music
  R(
    'fr',
    '(?:mets?\\s+(?:la\\s+musique\\s+|le\\s+son\\s+)?en\\s+pause|mets?\\s+pause|(?:la\\s+)?musique\\s+en\\s+pause|pause(?:\\s+la\\s+musique)?|(?:stop(?:pe)?|arr[eê]te|coupe)\\s+(?:la\\s+)?musique)',
    () => pause(true),
  ),
  // bare "reprends" or "stop" may be about him, not the music: the model reads those
  R('fr', '(?:(?:reprends|relance|remets?|mets?|joue|lance)\\s+(?:la\\s+|de\\s+la\\s+)?musique|lecture)', () =>
    pause(false),
  ),
  R(
    'fr',
    "(?:(?:(?:passe|reviens|retourne)\\s+(?:[aà]\\s+)?)?(?:la\\s+|le\\s+)?(?:(?:chanson|musique|piste|morceau|titre)\\s+)?(suivante?|pr[eé]c[eé]dente?|d['’]apr[eè]s|d['’]avant)|(suivante?|pr[eé]c[eé]dente?)|zappe|change\\s+de\\s+(?:musique|chanson|morceau))",
    (m) => skip(!/^(?:pr|d['’]av)/i.test(m[1] ?? m[2] ?? '')),
  ),
  R('en', '(pause|play|resume)(?:\\s+(?:the\\s+)?music)?|(stop)\\s+(?:the\\s+)?music', (m) =>
    pause(/^(pause|stop)$/i.test(m[1] ?? m[2])),
  ),
  R('en', '(next|previous|skip)(?:\\s+(?:this\\s+)?(?:song|track))?|(go\\s+back)\\s+(?:a|one)\\s+(?:song|track)', (m) =>
    skip(!/^(?:previous|go)/i.test(m[1] ?? m[2])),
  ),
  // The screen
  R(
    'fr',
    "(?:(?:mets?|r[eè]gle|passe|baisse|monte)\\s+(?:la\\s+)?)?luminosit[eé](?:\\s+de\\s+l'[eé]cran)?(?:\\s+(?:[aà]|sur))?\\s+(\\d{1,3})\\s*(?:%|pour\\s*cent)?",
    (m) => brightness(pct(m[1])),
  ),
  R('en', '(?:set\\s+)?(?:the\\s+)?brightness\\s+(?:to\\s+|at\\s+)?(\\d{1,3})\\s*(?:%|percent)?', (m) =>
    brightness(pct(m[1])),
  ),
  R('fr', '(?:(?:mets?|monte)\\s+)?(?:la\\s+)?luminosit[eé]\\s+(?:[aà]\\s+fond|au\\s+max(?:imum)?)', () =>
    brightness(100),
  ),
  R(
    'fr',
    "(?:(?:mets?|r[eè]gle|passe|baisse|monte)\\s+)?(?:l['’]\\s*)?[eé]cran\\s+(?:[aà]|sur)\\s+(\\d{1,3})\\s*(?:%|pour\\s*cent)?",
    (m) => brightness(pct(m[1])),
  ),
  // a step up or down from the brightness read
  R('fr', '(?:la\\s+)?luminosit[eé]\\s+plus\\s+(forte|haute|basse|faible)', (m) => dim(/^(forte|haute)$/i.test(m[1]))),
  R(
    'fr',
    "(monte|augmente|baisse|diminue)(?:\\s+un\\s+peu)?\\s+la\\s+luminosit[eé](?:\\s+de\\s+l['’][eé]cran)?(?:\\s+un\\s+peu)?",
    (m) => dim(/^(monte|augmente)/i.test(m[1])),
  ),
  R('en', '(?:turn\\s+(up|down)\\s+the\\s+brightness|brightness\\s+(up|down)|(dim)\\s+the\\s+screen)', (m) =>
    dim(/^up$/i.test(m[1] ?? m[2] ?? m[3])),
  ),
  R(
    'fr',
    '(?:(active|allume|mets?|d[eé]sactive|coupe|[eé]teins|enl[eè]ve)\\s+(?:le\\s+|la\\s+)?)?(?:mode|filtre|lumi[eè]re)\\s+(?:de\\s+)?nuit',
    (m) => night(!OFF_FR.test(m[1] ?? '')),
  ),
  R(
    'en',
    '(?:turn\\s+(on|off)|(enable|disable))\\s+(?:the\\s+)?night\\s+(?:mode|light)|night\\s+(?:mode|light)\\s+(on|off)',
    (m) => night(on(m[1] ?? m[2] ?? m[3])),
  ),
  // The power profile
  R(
    'fr',
    "(?:(?:passe|mets?)(?:\\s+le\\s+pc)?\\s+en\\s+|(?:active|mets?)\\s+le\\s+)?mode\\s+([eé]conomie(?:\\s+d['’ ]\\s*[eé]nergie)?|[eé]co|perf(?:ormances?)?|[eé]quilibr[eé])",
    (m) => power(/^[eé]co/i.test(m[1]) ? 'power-saver' : /^perf/i.test(m[1]) ? 'performance' : 'balanced'),
  ),
  R('en', '(?:switch\\s+to\\s+|set\\s+|use\\s+)?(power[\\s-]?saver|performance|balanced)\\s+(?:mode|profile)', (m) =>
    power(/saver/i.test(m[1]) ? 'power-saver' : m[1].toLowerCase()),
  ),
  // Do not disturb (the notifications category may ask a card)
  R(
    'fr',
    '(?:(active|mets?|allume|d[eé]sactive|coupe|enl[eè]ve|arr[eê]te)\\s+(?:le\\s+)?)?(?:mode\\s+)?ne\\s+pas\\s+d[eé]ranger',
    (m) => dnd(!OFF_FR.test(m[1] ?? '')),
  ),
  // the notifications cut: do not disturb on
  R('fr', '(?:coupe|d[eé]sactive|bloque)\\s+(?:les\\s+)?notifs?(?:ications)?', () => dnd(true)),
  R('fr', '(?:remets?|r[eé]active|rallume|active|allume|d[eé]bloque)\\s+(?:les\\s+)?notifs?(?:ications)?', () =>
    dnd(false),
  ),
  R('en', '(?:turn\\s+(on|off)|(enable|disable))\\s+do\\s+not\\s+disturb|do\\s+not\\s+disturb(?:\\s+(on|off))?', (m) =>
    dnd(on(m[1] ?? m[2] ?? m[3] ?? 'on')),
  ),
  // His cards
  R(
    'fr',
    "(?:montre|affiche|ouvre)(?:-moi)?\\s+(?:les\\s+|la\\s+)?(?:r[eé]glages|param[eè]tres|carte|contr[oô]les)\\s+(?:du\\s+|de\\s+l'|de\\s+la\\s+|des\\s+)?(audio|son|r[eé]seau|wi-?fi|bluetooth|[eé]cran|luminosit[eé]|batterie|[eé]nergie)",
    (m) => widgetOf(m[1]),
  ),
  R(
    'en',
    'show\\s+(?:me\\s+)?(?:the\\s+)?(audio|sound|network|wi-?fi|bluetooth|screen|brightness|battery|power)\\s+(?:card|settings|controls)',
    (m) => widgetOf(m[1]),
  ),
  // Starting one: last of the timers, as "mets? le minuteur en pause" is not a timer named "en pause"
  R(
    'en',
    `(?:(?:set|start|make|put)(?:\\s+me)?\\s+(?:a\\s+|an\\s+|the\\s+)?(?:timer|countdown)\\s+(?:for\\s+|of\\s+|on\\s+)?|(?:a\\s+|an\\s+|the\\s+)?(?:timer|countdown)\\s+(?:for|of)\\s+)(.+)`,
    (m) => timerStart(m[1], true),
  ),
  R('en', `(${NUM}\\s*(?:minutes?|mins?|hours?|seconds?|secs?))\\s+(?:timer|countdown)`, (m) => timerStart(m[1], true)),
  R('en', '(?:set|start|make|put)(?:\\s+me)?\\s+(?:a|an)\\s+(.+?)\\s+(?:timer|countdown)(?:\\s+for\\s+(.+))?', (m) =>
    timerStart(`${m[1]} ${m[2] ?? ''}`, true),
  ),
  R(
    'fr',
    `(?:(mets?|met|mettre|lance|lancer|d[eé]marre|d[eé]marrer|programme|programmer|r[eè]gle|r[eé]gler|cr[eé]e|cr[eé]er|fais|faire|ajoute|ajouter)(?:-moi|\\s+moi)?\\s+)?(?:un|une|le|mon)?\\s*${TIMER}\\s+(?:de\\s+|d'|pour\\s+|sur\\s+)?(.+)`,
    (m) => timerStart(m[2], !!m[1]),
  ),
  // His moves
  R('fr', '(?:fais|fait)(?:-nous)?\\s+(?:une|un|des|(\\d)|)\\s*(.+?)(?:\\s+(\\d)\\s+fois)?', (m) =>
    moveOf(m[2], m[1] ?? m[3]),
  ),
  R('en', 'do\\s+(?:a\\s+|an\\s+|(\\d)\\s+)?(.+?)(?:\\s+(\\d)\\s+times)?', (m) => moveOf(m[2], m[1] ?? m[3])),
  // His songs
  R('fr', '(?:chante|chantes|chanter)(?:-moi|-nous|\\s+moi|\\s+nous)?\\s+(.+)', (m) => songOf(m[1])),
  R('en', 'sing(?:\\s+me|\\s+us)?\\s+(.+)', (m) => songOf(m[1])),
  // niri's workspaces, DMS's theme
  R(
    'fr',
    '(?:va|passe|aller|bascule)\\s+(?:sur|au|[aà])\\s+(?:le\\s+)?(?:bureau|espace(?:\\s+de\\s+travail)?)\\s+(?:n[°o]\\s*|num[eé]ro\\s+)?(\\d{1,2})',
    (m) => workspace(Number(m[1])),
  ),
  R('en', '(?:go|switch)\\s+to\\s+(?:workspace|desktop)\\s+(\\d{1,2})', (m) => workspace(Number(m[1]))),
  R('fr', 'bureau\\s+(?:n[°o]\\s*|num[eé]ro\\s+)?(\\d{1,2})', (m) => workspace(Number(m[1]))),
  R('en', 'workspace\\s+(\\d{1,2})', (m) => workspace(Number(m[1]))),
  R(
    'fr',
    '(?:(?:passe|mets?|active|allume)\\s+(?:le\\s+|en\\s+)?(?:th[eè]me|mode)\\s+(?:en\\s+)?|passe\\s+en\\s+|(?:th[eè]me|mode)\\s+)(sombre|fonc[eé]|clair)',
    (m) => theme(!/^clair$/i.test(m[1])),
  ),
  R('en', '(?:switch\\s+to\\s+|use\\s+)?(dark|light)\\s+(?:mode|theme)', (m) => theme(/^dark$/i.test(m[1]))),
  // Wi-Fi
  R(
    'fr',
    `(?:connecte|branche)(?:-toi|-moi)?\\s+(?:moi\\s+)?(?:au|[aà]\\s+la|sur\\s+le|sur\\s+la)?\\s*(?:wi-?fi|r[eé]seau)(?:\\s+(.+?))?(?:\\s+avec\\s+(?:le\\s+)?(?:mot\\s+de\\s+passe|mdp|code|cl[eé])\\s+(\\S+))?(?:\\s+(?:et\\s+|avec\\s+)?(?:l['’]\\s*)?(?:ip|adresse(?:\\s+ip)?)(?:\\s+fixe)?\\s+${IP})?`,
    (m) => wifi(m[1], m[2], m[3]),
  ),
  R(
    'en',
    `connect\\s+(?:me\\s+)?to\\s+(?:the\\s+)?(?:wi-?fi|network)(?:\\s+(.+?))?(?:\\s+with\\s+(?:the\\s+)?(?:password|key)\\s+(\\S+))?(?:\\s+(?:and\\s+|with\\s+)?(?:the\\s+)?(?:fixed\\s+|static\\s+)?(?:ip|address)\\s+${IP})?`,
    (m) => wifi(m[1], m[2], m[3]),
  ),
  // A paired Bluetooth device
  R(
    'fr',
    '(?:connecte|branche)(?:-moi)?\\s+(?:mon|ma|mes|le|la|les)\\s+(.{2,30}?)(?:\\s+(?:en\\s+)?bluetooth)?',
    (m) => (NOT_DEVICE.test(m[1]) ? null : device(m[1])),
  ),
  R('fr', 'd[eé]connecte\\s+(?:mon|ma|mes|le|la|les)\\s+(.{2,30}?)(?:\\s+(?:en\\s+)?bluetooth)?', (m) =>
    NOT_DEVICE.test(m[1]) ? null : device(m[1], true),
  ),
  R('en', 'disconnect\\s+(?:my|the)\\s+(.{2,30}?)(?:\\s+(?:via\\s+|over\\s+)?bluetooth)?', (m) =>
    NOT_DEVICE.test(m[1]) ? null : device(m[1], true),
  ),
  R('en', 'connect\\s+(?:my|the)\\s+(.{2,30}?)(?:\\s+(?:via\\s+|over\\s+)?bluetooth)?', (m) =>
    NOT_DEVICE.test(m[1]) ? null : device(m[1]),
  ),
  // Every update; "mets à jour Firefox" goes to the model
  R(
    'fr',
    "(?:(?:mets?|mettre|fais|faire|lance|lancer)\\s+(?:[aà]\\s+jour|les\\s+(?:mises?\\s+[aà]\\s+jour|m[aà]js?|updates?))|m[aà]j|update)(?:\\s+(?:(?:le|du|mon|ton|de\\s+mon|de\\s+l'|l')\\s*)?(?:pc|ordi|ordinateur|syst[eè]me))?",
    () => updates,
  ),
  R(
    'en',
    '(?:update|upgrade)\\s+(?:the\\s+|my\\s+|your\\s+)?(?:pc|computer|system)|(?:install|run)\\s+(?:the\\s+|all\\s+(?:the\\s+)?)?updates',
    () => updates,
  ),
  // Where the sound goes
  R(
    'fr',
    "(?:mets?|passe|envoie)\\s+(?:le\\s+)?son\\s+(?:sur|dans|vers)\\s+(?:le\\s+|la\\s+|les\\s+|l'|mon\\s+|mes\\s+)?(.{2,30})",
    (m) => output(m[1]),
  ),
  R(
    'en',
    '(?:play|send|switch)\\s+(?:the\\s+)?(?:sound|audio)\\s+(?:to|on|through)\\s+(?:the\\s+|my\\s+)?(.{2,30})',
    (m) => output(m[1]),
  ),
  // An app closed by name ("ferme la fenêtre" and the like go to the model: no app has that name)
  R('fr', "(?:ferme|quitte)(?:-moi)?\\s+(?:l'appli(?:cation)?\\s+|le\\s+|la\\s+|l')?(.{2,40})", (m) => {
    const name = appName(m[1]);
    return name && !/^(?:fen[eê]tre|onglet|tout)/i.test(name) ? close(name) : null;
  }),
  R('en', '(?:close|quit)\\s+(?:the\\s+)?(?:app\\s+)?(.{2,40})', (m) => {
    const name = appName(m[1]);
    return name && !/^(?:window|tab|all|everything)/i.test(name) ? close(name) : null;
  }),
  // An app by name
  R('fr', "(?:ouvre|lance|d[eé]marre)(?:-moi)?\\s+(?:l'appli(?:cation)?\\s+|le\\s+|la\\s+|l')?(.{2,40})", (m) => {
    const name = appName(m[1]);
    return name ? app(name) : null;
  }),
  R('en', '(?:open|launch|start)\\s+(?:the\\s+)?(?:app\\s+)?(.{2,40})', (m) => {
    const name = appName(m[1]);
    return name ? app(name) : null;
  }),
];

// "stp" and its casual spellings
const POLITE = "s['’]il\\s+(?:te|vous)\\s+pla[iî]t|s['’]?te\\s+pla[iî]t|steuplait|stp|svp|please|pls|plz";
// What the user said, without the polite words around the order
export function clean(text: string): string {
  return text
    .trim()
    .replace(/[.!…\s]+$/u, '')
    .replace(/^(?:(?:hey\s+|h[eé]\s+)?bmo\s*[,:]?\s*)/iu, '')
    .replace(new RegExp(`^(?:${POLITE}|peux-tu|tu\\s+peux|can\\s+you|could\\s+you)\\s*[,:]?\\s*`, 'iu'), '')
    .replace(new RegExp(`(?:\\s*[,:]?\\s*(?:${POLITE}|merci|thanks|bmo))+$`, 'iu'), '')
    .trim();
}

// The quick command a message is, or null for the model. A question ("?") is never one, but how long a timer has
// left and the time. reply: Settings › Reply
// language; auto writes in the language of the order. rand picks among a reply's lines.
export function matchQuick(text: string, reply: Lang = 'auto', rand: () => number = Math.random): Quick | null {
  const t = clean(text);
  if (!t || t.length > 120) return null;
  const question = t.includes('?');
  for (const [said, re, make, ask] of RULES) {
    // a question goes to the model, but for the few orders that are one (how long a timer has left)
    if (question && !ask) continue;
    const m = (ask ? t.replace(/\s*\?+$/, '') : t).match(re);
    const run = m ? make(m) : null;
    if (!run) continue;
    const lang = reply === 'auto' ? said : reply;
    return {
      lang,
      run: async (call) => {
        const said = await run(lang, call);
        if (!said) return null;
        const screen = choose(said.screen, rand);
        const say = opened(choose(said.say, rand), said.open, rand());
        // the words of the screen when it shows French, not another of its lines
        const sayFr = said.sayFr === said.screen ? screen : choose(said.sayFr, rand);
        return { screen, say, sayFr, mood: said.mood };
      },
    };
  }
  return null;
}
