// BMO's own settings (bmo_settings): the ones the settings page's General, Appearance, Bar & Island and Voice show,
// read and changed through the plugin's IPC (getSettings, setSetting), which says what they are and checks every
// value; the model, one of the chat's menu as the daemon lists it, changed in both stores: DMS's plugin settings
// (setModel) and the daemon's providers.json (a set message); and his shortcut's keys in niri (shared/shortcut.ts: a
// combo niri has is refused, the apps' ones are said on the card, niri validate checks the file). A card asks the user
// before each change. The keys, the permissions and the history are not among them.
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { ProviderId, ServerEvent } from '../../../shared/protocol.ts';
import { check, DEFAULT_COMBO, niri, setCombo, state as shortcutState } from '../../../shared/shortcut.ts';
import { dial } from '../daemon.ts';
import { confirm, tell } from '../island.ts';
import { refusal, run, text } from '../run.ts';

// many: a list (the notifications he reacts to), its values comma-separated
type Setting = {
  key: string;
  label: string;
  section: string;
  value: string;
  choices: Record<string, string>;
  many?: boolean;
};

async function read(): Promise<Setting[] | null> {
  const r = await run('dms', ['ipc', 'call', 'heybmo', 'getSettings']);
  try {
    const list = JSON.parse(r.out);
    return Array.isArray(list) ? list : null;
  } catch {
    return null;
  }
}
type Brain = Extract<ServerEvent, { type: 'config' }>;

// The brain in use and the chat's model menu (the pinned models and the one in use), as the daemon tells a chat that
// connects; null: no daemon
async function brain(): Promise<Brain | null> {
  const c = await dial(['config']);
  if (!c) return null;
  return new Promise((res) => {
    const done = (b: Brain | null) => {
      clearTimeout(t);
      c.close();
      res(b);
    };
    const t = setTimeout(() => done(null), 3000);
    c.on((m) => {
      if (m.type === 'config') done(m);
    });
  });
}
// The model as one more setting: provider/model, its choices the menu's
function modelSetting(b: Brain): Setting {
  const choices: Record<string, string> = {};
  for (const m of b.models) choices[`${m.provider}/${m.id}`] = m.name || m.id;
  return { key: 'model', label: 'Model', section: 'Brain', value: `${b.provider}/${b.model}`, choices };
}

// His shortcut's keys as one more setting: any combo niri takes, no list
const KEYS_CHOICES = `a niri combo, Ctrl, Alt or Super with a key, like ${DEFAULT_COMBO}`;
async function keysSetting(): Promise<Setting> {
  const s = await shortcutState(niri());
  return { key: 'shortcutKeys', label: 'Shortcut', section: 'General', value: s.combo ?? 'none', choices: {} };
}
const choicesOf = (s: Setting) =>
  s.key === 'shortcutKeys'
    ? KEYS_CHOICES
    : Object.entries(s.choices)
        .map(([v, label]) => `${v} (${label})`)
        .join(', ');

// A new combo for his shortcut: refused when niri has it, the apps' shortcuts it takes said on the card
async function setKeys(one: Setting, value: string) {
  const n = niri();
  const c = await check(value, n);
  if (c.error) return text(`${c.error} Shortcut takes ${KEYS_CHOICES}.`, true);
  if (c.clash) return text(`niri already uses ${value}: ${c.clash.action} (${c.clash.file}). Choose another.`, true);
  if (one.value === value) return text(`Shortcut is already ${value}.`);
  const also = c.apps.length ? `\n${value} is also ${c.apps.join(', ')}: there, it would open BMO instead.` : '';
  const yes = await confirm('Bmo wants to change a setting', `Shortcut: ${one.value} → ${value}${also}`);
  if (!yes) return refusal(yes);
  const error = await setCombo(value, n);
  if (error) return text(error, true);
  const s = await shortcutState(n);
  return text(
    `ok: the shortcut is now ${value}${s.included ? '' : ". niri's config does not include heybmo.kdl yet: Settings › General › Shortcuts offers the line"}`,
  );
}
const partsOf = (s: Setting, v: string) => (s.many ? (v ? v.split(',') : []) : [v]);
// a value as the page names it
const named = (s: Setting, v: string) =>
  partsOf(s, v)
    .map((p) => s.choices[p] ?? p)
    .join(', ') || 'none';

export function registerSettings(s: McpServer): void {
  s.registerTool(
    'bmo_settings',
    {
      description:
        "Your own settings, as the user's settings page shows them: the reply language, the dictation language, when you speak aloud and in which language (key speakLang), your voice engine and expressive voice, your look, your dances, your winter sweater (key winterOutfit), your shortcut's keys (key shortcutKeys, a niri combo like Super+Shift+B) and what it opens, you in the bar and the closed Island (Bar & Island: your style there, your standby, your sleep, the notifications you react to), and the model you think with (key model, one of the user's pinned models, as provider/model). Without key: lists them with their values and choices. With key and value: changes one, after the user says yes on a card. Use it when the user asks to change one of these (\"switch to Opus\"), or asks where a setting is. Never for the keys, the permissions or the history: point to the settings page for those.",
      inputSchema: {
        key: z.string().optional().describe('The setting, as the list names it (chatLang, voice…)'),
        value: z
          .string()
          .optional()
          .describe(
            'One of its choices, as the list names it; for a list, its choices comma-separated; for shortcutKeys, a combo',
          ),
      },
    },
    async ({ key, value }) => {
      const [list, b, keys] = await Promise.all([read(), brain(), keysSetting()]);
      if (!list) return text("BMO's settings cannot be read (is DMS running with heyBMO?).", true);
      list.push(keys);
      if (b) list.push(modelSetting(b));
      if (!key)
        return text(
          list
            .map(
              (x) =>
                `${x.key}: ${x.label} (${x.section}) = ${x.value}; ${x.many ? 'several of, comma-separated' : 'choices'}: ${choicesOf(x)}`,
            )
            .join('\n'),
        );
      const one = list.find((x) => x.key === key);
      if (!one) return text(`No setting "${key}". These are: ${list.map((x) => x.key).join(', ')}.`, true);
      if (key === 'shortcutKeys') return setKeys(one, value ?? '');
      if (value === undefined || !partsOf(one, value).every((p) => Object.hasOwn(one.choices, p)))
        return text(
          `${one.label} takes ${one.many ? 'several of, comma-separated' : 'one of'}: ${choicesOf(one)}.`,
          true,
        );
      if (one.value === value) return text(`${one.label} is already ${named(one, value)}.`);
      const yes = await confirm(
        'Bmo wants to change a setting',
        `${one.label}: ${named(one, one.value)} → ${named(one, value)}`,
      );
      if (!yes) return refusal(yes);
      if (key === 'model') {
        const i = value.indexOf('/');
        const provider = value.slice(0, i) as ProviderId;
        const model = value.slice(i + 1);
        // DMS's store first: an open chat follows it, and would put an older one back on the daemon
        const m = await run('dms', ['ipc', 'call', 'heybmo', 'setModel', provider, model]);
        if (m.out.trim() !== 'ok') return text(m.out.trim() || 'the model did not change', true);
        // then the daemon's own (providers.json), from the next message; without a daemon the chat tells it later
        await tell({ type: 'set', provider, model });
        return text(`ok: the model is now ${one.choices[value]}, from your next message`);
      }
      const r = await run('dms', ['ipc', 'call', 'heybmo', 'setSetting', key, value]);
      return r.out.trim() === 'ok'
        ? text(`ok: ${one.label} is now ${named(one, value)}`)
        : text(r.out.trim() || 'the setting did not change', true);
    },
  );
}
