// The daemon's socket protocol: JSON lines over $XDG_RUNTIME_DIR/heybmo.sock, one object per line.
// The single source of truth for what the daemon (daemon/src), its clients (the chat in qml/chat, the
// `heybmo` command) and the MCP server's tools (mcp/src) say to each other. QML cannot import this file:
// qml/chat/Client.qml follows it by hand, so a change here goes there too.

import type { Brief, Refused } from './briefs.ts';
import type { Check, Fn, ShortcutState } from './shortcut.ts';
import type { Access, Category, Trust, TrustLevel } from './trust.ts';

// ── Vocabulary ──

// Settings › Motion, as the chat and bmo_act name it
export const LOOKS = ['smooth', 'spiderverse'] as const;
export type Look = (typeof LOOKS)[number];
// Settings › Reply language, Dictation language and Spoken language (auto there: the reply's, when it is French or
// English, else English)
export const LANGS = ['fr', 'en', 'auto'] as const;
export type Lang = (typeof LANGS)[number];
// Settings › Voice › Dictation engine: whisper.cpp (default) or Cohere Transcribe 2.0 Nano
export const DICTATION_ENGINES = ['whisper', 'cohere'] as const;
// the voice keys: talk to BMO, or dictate where the cursor is
export const VOICE_TOS = ['bmo', 'cursor'] as const;
export type VoiceTo = (typeof VOICE_TOS)[number];
export type DictationEngine = (typeof DICTATION_ENGINES)[number];
// The named moves bmo_act can ask for
export const MOVES = [
  'spin',
  'jump',
  'dance',
  'wave',
  'nod',
  'shake',
  'backflip',
  'frontflip',
  'cartwheel',
  'bow',
  'shrug',
  'sleep',
  'look_around',
  'celebrate',
  'recharge',
  'fart',
  'rizz',
  'skate',
] as const;
export type Move = (typeof MOVES)[number];
// His skateboard tricks (move skate); a combo is up to MAX_TRICKS of them in a row
export const TRICKS = [
  'ollie',
  'kickflip',
  'heelflip',
  'shove_it',
  'tre_flip',
  'frontside_180',
  'backside_180',
  'manual',
  'pivot',
] as const;
export type Trick = (typeof TRICKS)[number];
export const MAX_TRICKS = 5;
// A named move done again and again (bmo_act's times), at most MAX_TIMES; from 3 he ends dizzy
export const MAX_TIMES = 5;
// His faces
export const MOODS = ['happy', 'surprised', 'tired', 'content', 'wink'] as const;
export type Mood = (typeof MOODS)[number];
// Settings › Voice: never, only to answer a dictated message, or always (gags and falls speak unless off)
export const VOICE_MODES = ['off', 'dictation', 'always'] as const;
export type VoiceMode = (typeof VOICE_MODES)[number];
// Settings › Voice engine: Piper always (light), the expressive voice (Chatterbox) whenever the PC can run it (its
// files, a GPU it runs on, on AC power), or auto (the same, and only with enough free memory on that GPU). Light when
// it cannot.
export const VOICE_ENGINES = ['light', 'expressive', 'auto'] as const;
export type VoiceEngine = (typeof VOICE_ENGINES)[number];
// The GPUs the expressive voice runs on, each through its own PyTorch build: NVIDIA (CUDA), Intel Arc and Intel's
// integrated GPUs (XPU), an AMD card (ROCm)
export const VOICE_DEVICES = ['cuda', 'xpu', 'rocm'] as const;
export type VoiceDevice = (typeof VOICE_DEVICES)[number];
// Settings › Expressive voice: Chatterbox multilingual v3 (M3) says the sentences and fish-speech 1.5 made the
// interjection takes once, in bmo.onnx's timbre (hybrid-bmo, M3 cloning bmo.onnx, the takes through RVC) or in the
// Fish Audio BMO voice's (hybrid-fish, M3 cloning its sample); or M3 alone (m3), or fish-speech alone (fish); or
// Chatterbox Nano with hybrid-fish's takes (fast: the quickest and lightest, Auto's pick when M3 has no room); or
// VoxCPM2 going on from clips of the user's own (voxcpm2: only where its folder is, CUDA alone)
export const EXPRESSIVE_VOICES = ['hybrid-bmo', 'hybrid-fish', 'm3', 'fish', 'fast', 'voxcpm2'] as const;
export type ExpressiveVoice = (typeof EXPRESSIVE_VOICES)[number];
// His mouth shapes while he speaks: at rest between phrases, lips shut (m, b, p), upper teeth on the lip (f, v),
// open (a), half open (e, uh), wide with the teeth together (i and the quick consonants), round (o), puckered
// (u, w, r, sh), the tongue up behind the teeth (l, n) and between them (th)
export const VISEMES = ['rest', 'closed', 'fv', 'open', 'mid', 'wide', 'round', 'pucker', 'tongue', 'th'] as const;
export type Viseme = (typeof VISEMES)[number];
// The live cards under his screen
export const WIDGETS = ['network', 'audio', 'screen', 'power'] as const;
export type Widget = (typeof WIDGETS)[number];

// A move of his own: t in seconds, then any of the numbers (radians, or body heights for lift) and a mood
export type Key = {
  t: number;
  turn?: number;
  flip?: number;
  roll?: number;
  lift?: number;
  lean?: number;
  armL?: number;
  armR?: number;
  mood?: Mood;
};

// A reply's numbers: tokens in and out, this reply's and the conversation's cost in $, tokens a second,
// context used of the model's window (0: unknown). unpriced: the model's price is unknown, the cost is not shown;
// estimated: the server gave no token counts, these are guessed from the text
export type Stats = {
  in: number;
  out: number;
  cost: number;
  conv: number;
  tps: number;
  ctx: number;
  window: number;
  unpriced?: boolean;
  estimated?: boolean;
};

// ── Brains ──

// The backends BMO can think with: the `claude` CLI on the user's subscription, three APIs with a key, the built-in
// local AI (llama, llama.cpp run by the daemon) and OpenAI-compatible servers on the PC (Ollama, LM Studio, any other
// URL: llama.cpp, vLLM...)
export const PROVIDERS = [
  'claude',
  'anthropic',
  'openai',
  'openrouter',
  'llama',
  'ollama',
  'lmstudio',
  'custom',
] as const;
export type ProviderId = (typeof PROVIDERS)[number];
// A provider as the settings show it. key: the mask of its saved key ("•••• 1a2b"), '' without one;
// url: its base URL (the local ones); ready: it has what it needs to answer (a key, a URL); managed: the daemon runs
// its server itself (the built-in local AI: no key, no URL, set up in Settings › Local AI)
export type ProviderInfo = {
  id: ProviderId;
  name: string;
  kind: 'cli' | 'api' | 'local';
  needsKey: boolean;
  key: string;
  url: string;
  defaultUrl: string;
  ready: boolean;
  managed: boolean;
};
// A model of a provider. tools and vision: true, false, or null while unknown; window: its context in tokens
// (0: unknown); price: $ per million tokens in and out, null when unknown (0 for local models)
export type ModelInfo = {
  provider: ProviderId;
  id: string;
  name: string;
  about: string;
  tools: boolean | null;
  vision: boolean | null;
  window: number;
  price: { in: number; out: number } | null;
};
// Settings › Model › tools for one model: what was found, or forced on or off
export type ToolsOverride = 'auto' | 'on' | 'off';
export type ModelRef = { provider: ProviderId; model: string };
// Off by default: when on, a request that fails goes to the next brain of the chain
export type Failover = { on: boolean; chain: ModelRef[] };
// Settings › Brain › Speed: quick (a plain command like "coupe le bluetooth" is done without a model), profile (what
// BMO knows of this PC goes into his prompt), routing (a simple message goes to the small model, the rest to the
// chosen one; with a local brain, Local AI, Ollama or LM Studio, its own small one, local: none by default, so the
// brain answers everything and nothing leaves the PC), warm (the open chat starts bmo-pc and the claude process before
// the first message)
export type Speed = {
  quick: boolean;
  profile: boolean;
  warm: boolean;
  routing: { on: boolean; small: ModelRef; local: ModelRef | null };
};

// Settings › Local AI (llama.cpp run by the daemon). keep: the model is loaded while the chat shows (the Island or
// the window) and released when it closes (island, the default); or it leaves the memory idleMin minutes after its
// last use (onUse); or it stays loaded, and the daemon with it (always)
export type LocalKeep = 'island' | 'onUse' | 'always';
// a model on disk (bytes: its folder); speed: measured on this PC (daemon/src/local/bench.ts), null before
export type LocalModel = {
  id: string;
  repo: string;
  bytes: number;
  vision: boolean;
  complete: boolean;
  speed?: { tps: number; coldMs: number } | null;
};
// a suggested model from the catalogue (data/local-models.json), its quality measured with BMO's prompt and tools
// (tools: right out of 16; french: 1 to 5); on this PC: needMiB, what it takes in (V)RAM; coldMs, the first word with
// nothing cached; tps, words a second (measured: this PC's own check, else estimated from the memory bandwidth);
// router: suggested as the automatic model's small one with a local brain; fits: this PC holds it fast enough, else why
// ('memory' or 'slow'); best: the one to take
export type LocalPick = {
  id: string;
  ref: string;
  name: string;
  about: string;
  bytes: number;
  needMiB: number;
  vision: boolean;
  tools: number;
  french: number;
  coldMs: number;
  tps: number;
  license: string;
  router?: boolean;
  measured: boolean;
  fits: boolean;
  why: '' | 'memory' | 'slow';
  best: boolean;
};
export type LocalState = {
  // llama.cpp as installed: its build, its version, the backend (cuda-13, cuda-12, vulkan, cpu), the devices it sees;
  // notice: why an NVIDIA card runs without CUDA and what to do ('' when none); latest: the newest build once asked
  engine: {
    build: string;
    version: string;
    backend: string;
    devices: string[];
    notice: string;
    latest?: string;
  } | null;
  // device: what runs the models (a card on CUDA or Vulkan, a shared GPU, the processor), gbs its memory bandwidth,
  // budgetMiB the memory a model may take there
  hardware: {
    gpu: string;
    vramMiB: number;
    shared: boolean;
    ramMiB: number;
    cores: number;
    backends: string[];
    device?: 'cuda' | 'gpu' | 'shared' | 'cpu';
    gbs?: number;
    budgetMiB?: number;
  };
  models: LocalModel[];
  picks: LocalPick[];
  // the catalogue's date, and whether it came from GitHub (online, kept a day) or with the plugin (bundled)
  catalogue?: { date: string; source: 'online' | 'bundled' };
  // bytes on disk: the engine, the models (downloads included), free where they go
  disk: { engine: number; models: number; free?: number };
  memory: { keep: LocalKeep; idleMin: number };
  // the install or the download going on (one at a time); total 0 while unknown
  // check: this PC's speed for a model (ref: its id)
  job: { kind: 'install' | 'pull' | 'check'; ref: string; done: number; total: number } | null;
  // the server runs (a model may be loaded or asleep)
  running: boolean;
  // the last failure, in words ('' when none)
  error: string;
};

// ── The installer (daemon/src/install/) ──

export type InstallCap = 'voice' | 'dictation' | 'tools' | 'music' | 'web' | 'local' | 'core';
// an item as it is: there, missing, waiting in the queue (wait: for what it needs), running, stopped with its
// download kept (paused), failed, waiting for the charger (sched), or not for this PC (na, with why)
export type InstallStatus = 'ok' | 'missing' | 'queued' | 'wait' | 'running' | 'paused' | 'failed' | 'sched' | 'na';
// why a step failed: the password dialog closed (auth), no password dialog can show (noagent), the package manager
// busy (lock), a package it does not know (pkg), the connection (net), a file not as published (sum; twice: sum2), the
// build (build), the disk (disk), offline, the battery under 20 % (battery), what it needs did not come (needs), else other
export type InstallErrorKind =
  | 'auth'
  | 'noagent'
  | 'lock'
  | 'pkg'
  | 'net'
  | 'sum'
  | 'sum2'
  | 'build'
  | 'disk'
  | 'offline'
  | 'battery'
  | 'needs'
  | 'other';
export type InstallError = {
  kind: InstallErrorKind;
  // the package the manager did not know, the program that busies it, the % kept, what it waits for, the log's end
  pkg?: string;
  bin?: string;
  pct?: number;
  need?: string;
  detail?: string;
};
export type InstallRow = {
  id: string;
  cap: InstallCap;
  // a system package (root), a download into BMO's folder, or a program BMO only looks for (claude)
  kind: 'sys' | 'user' | 'ext';
  name: string;
  mono: string;
  use: string;
  lost?: string;
  needs: string[];
  status: InstallStatus;
  // 0 to 100 while it runs or once paused, -1 unknown
  pct: number;
  na: string;
  err: InstallError | null;
  dl: number;
  disk: number;
  secs: number;
  big: boolean;
  version: string;
  // its packages, named for this PC's package manager
  pkgs: string[];
  // Remove: BMO's own files (user), packages BMO installed (sys: cmd is the exact command), or not (no)
  remove: 'user' | 'sys' | 'no';
  removeCmd: string;
};
export type InstallSetup = {
  // never seen, going on (step), skipped (the Finish setup chip, unless hidden), or done
  state: 'new' | 'on' | 'skipped' | 'done';
  step: string;
  voice: 'light' | 'expressive' | 'none' | '';
  dictation: 'yes' | 'no' | '';
  brain: 'claude' | 'key' | 'local' | '';
  local: 'yes' | 'no' | '';
  tools: boolean;
  hidden: boolean;
};
export type InstallState = {
  rows: InstallRow[];
  env: {
    os: string;
    // the package manager BMO runs; atomic: rpm-ostree, BMO shows its line; '' and not atomic: none BMO knows
    manager: string;
    atomic: boolean;
    pkexec: boolean;
    gpu: string;
    vulkan: boolean;
    nvidia: boolean;
    // the GPU the expressive voice runs on through PyTorch (VoiceDevice), '' when this PC has none it can use
    voice: VoiceDevice | '';
    battery: number | null;
    onBattery: boolean;
    online: boolean;
    metered: boolean;
    freeMB: number;
  };
  // the job going on (sys: the root step, which cannot be stopped), i of n in this batch, and its log's last lines
  run: { id: string; title: string; i: number; n: number; phase: string; pct: number; sys: boolean } | null;
  log: string[];
  // the system batch that failed: its error, the items in it, its command
  sysErr: (InstallError & { ids: string[]; cmd: string; others: string[] }) | null;
  // the line to copy where BMO runs nothing as root (atomic, unknown manager), for what is missing
  copy: string;
  sched: string[];
  // MB in BMO's folder, by part; partial: unfinished downloads
  disk: { voice: number; dictation: number; engine: number; models: number; other: number; partial: number };
  setup: InstallSetup;
  claudeUrl: string;
  checked: number;
};
// A batch, said before it runs (plan.ts): every item with what it needs, the system ones in one pkexec command (or
// the line to copy), the totals in MB and seconds, the battery (low: under 20 %, warn: heavy on battery or a metered
// network), tight: not enough room, ask: show it first
export type InstallThing = {
  id: string;
  name: string;
  ids: string[];
  big: boolean;
  dl: number;
  disk: number;
  secs: number;
  parts: string;
  tight: boolean;
};
export type InstallPlan = {
  ids: string[];
  sys: string[];
  user: string[];
  names: string[];
  argv: string[];
  cmd: string;
  copy: string;
  dl: number;
  disk: number;
  secs: number;
  battery: 'ok' | 'warn' | 'low';
  tight: boolean;
  ask: boolean;
  offline?: boolean;
  freeMB?: number;
  things?: InstallThing[];
};

// What a tool asked or ran during a turn; out is what it printed (kept in the history, not sent with cmd);
// auto: it ran without a card (read-only, always allowed, or the trust level); failed: why its answer means it did
// nothing though it may have exited 0 (a DMS call answering "No timer"), the row shows it red; fixed: BMO made the
// same call again in the same turn and it worked (Sands off, then on), the row shows it grey
export type CmdState = 'ask' | 'running' | 'done' | 'denied';
export type Cmd = {
  id: string;
  title: string;
  command: string;
  why: string;
  admin: boolean;
  kind: string;
  state: CmdState;
  code?: number;
  out: string;
  auto?: boolean;
  failed?: string;
  fixed?: boolean;
};

// A replacement of the voice dictionary: what whisper heard becomes what is written; learned: from the user's
// corrections (removable like the others)
export type DictRule = { heard: string; written: string; learned?: boolean };

// A tool BMO called during a turn: its name, its input (short JSON), whether it worked (missing: no result came,
// the turn was cut) and the start of what it answered
export type ToolUse = { name: string; input?: string; ok?: boolean; result?: string };

// One message of the timeline, as saved and as sent in `history`. at: ms since the epoch; a user message's at
// names its exchange (the question and BMO's reply)
export type Message = {
  role: 'user' | 'bmo';
  text: string;
  at: number;
  stats?: Stats;
  cmds?: Cmd[];
  // on a user message: the cards shown, what changed during the exchange, the tools used, the pictures by path,
  // the claude session it was asked in (a new one: a new conversation in the timeline); did: each tool call with
  // its outcome, what another brain is told BMO did
  widgets?: string[];
  changes?: string[];
  tools?: string[];
  did?: ToolUse[];
  images?: string[];
  session?: string;
  // on a bmo message: the reply was cut short (the daemon or the brain died mid-reply); text is what came
  interrupted?: boolean;
  // on a bmo message: the brain that answered ("OpenAI · gpt-5"), when failover had to pick another one
  by?: string;
};

// ── Client → daemon ──

export type ClientMessage =
  // a client's first line: the events it reads (none named: all of them) and how much history it wants (default all)
  | { type: 'hello'; topics?: ServerEvent['type'][]; history?: 'all' | 'last' | 'none' }
  // the chat or `heybmo "…"`: a message; images are absolute paths; look is the chat's Motion; dictated: it came
  // from the mic (Voice › Dictation speaks the reply); heard: what the mic put in the field, which the dictionary
  // compares with the text to learn the user's corrections; big: the model the user picked answers, no quick
  // command, no automatic model (the reply's "ask the big model")
  | {
      type: 'say';
      text: string;
      images?: string[];
      look?: Look;
      dictated?: boolean;
      heard?: string;
      big?: boolean;
      // the folder the `bmo` terminal runs in: the brain runs commands and reads relative paths from there
      cwd?: string;
    }
  // erase the whole timeline (reset: the same, its old name), or one exchange by its question's at
  | { type: 'clear' }
  | { type: 'reset' }
  | { type: 'delete'; at: number }
  // the chat's /new: the next message starts a new conversation; the timeline stays
  | { type: 'new' }
  // web_search: the URL of BMO's own SearXNG, started if it is not running (the daemon answers `searxng`)
  | { type: 'searxng'; id: string }
  // web_read: did the user type this address in their last message (a local one is read only then; `typed`)
  | { type: 'typed'; id: string; url: string }
  // copy the timeline to the clipboard as text (/export); the daemon answers this client with `exported`
  | { type: 'export' }
  // another brain, speed or reply language: the next message resumes the conversation with it (during a reply,
  // at its end). voice, voiceEngine, expressiveVoice and speakLang apply at once, even during a reply
  | {
      type: 'set';
      provider?: ProviderId;
      model?: string;
      fast?: boolean;
      chatLang?: Lang;
      voice?: VoiceMode;
      voiceEngine?: VoiceEngine;
      expressiveVoice?: ExpressiveVoice;
      speakLang?: Lang;
      // Settings › General › Sleep after, in minutes (5, 15, 30; 0: never)
      sleepMin?: number;
    }
  // stop the reply that streams (and his voice): what came so far stays
  | { type: 'abort' }
  // BMO says a line of a gag or a fall aloud (English), unless Voice is off; hush: he goes quiet at once
  | { type: 'speak'; text: string }
  | { type: 'hush' }
  // the chat is open (the Island or the window): the daemon starts bmo-pc and the claude process, and loads the local
  // model (Settings › Local AI › Memory); closed: stops them;
  // open also loads his voice if it is on, so his first words are not late
  // with the chat's voice settings, applied before anything loads
  | {
      type: 'warm';
      on: boolean;
      chatLang?: Lang;
      voice?: VoiceMode;
      voiceEngine?: VoiceEngine;
      expressiveVoice?: ExpressiveVoice;
      speakLang?: Lang;
      sleepMin?: number;
    }
  // Settings › Provider: a key goes to the keyring (never back out), a local server's URL, a check of both
  | { type: 'setKey'; provider: ProviderId; key: string }
  | { type: 'clearKey'; provider: ProviderId }
  | { type: 'setUrl'; provider: ProviderId; url: string }
  | { type: 'testProvider'; provider: ProviderId }
  // Settings › Model: every model of a provider (refresh: ask it again), pin one to the chat's menu, force its tools
  | { type: 'models'; provider: ProviderId; refresh?: boolean }
  | { type: 'pin'; provider: ProviderId; model: string; on: boolean }
  | { type: 'toolsOverride'; provider: ProviderId; model: string; value: ToolsOverride }
  | { type: 'failover'; on?: boolean; chain?: ModelRef[] }
  | {
      type: 'speed';
      quick?: boolean;
      profile?: boolean;
      routing?: { on?: boolean; small?: ModelRef; local?: ModelRef | null };
    }
  // Settings › Local AI: its state (answered with `local`, which also comes to every chat after each change), install or
  // update llama.cpp (only from its Install button, never on its own), remove it, fetch a model by repo or URL (ref),
  // delete one, stop the job, the memory setting, measure a model's speed here (check), ask for the newest build (latest)
  | {
      type: 'local';
      action: 'status' | 'install' | 'remove' | 'pull' | 'delete' | 'cancel' | 'memory' | 'check' | 'latest';
      ref?: string;
      model?: string;
      keep?: LocalKeep;
      idleMin?: number;
    }
  // Settings › System › Dependencies, BMO's first run and the chat's offers (install.ts): the state (answered with
  // `install`, which every client also gets after each change), a batch's plan (answered with `installPlan`), start
  // it (now, or once the charger is in: schedule), stop the job going on (cancel; its download is kept, resume
  // goes on from it) or everything waiting (cancelAll), try a failed step again (retry; others: without the package
  // the package manager did not know; cpu: build dictation for the processor), remove items (BMO's own files, or
  // system packages BMO installed, with the exact command first), remove everything BMO downloaded, clear the
  // unfinished downloads, the first run's answers (setup), and an offer's answer (Do not ask again: never)
  | {
      type: 'install';
      action:
        | 'status'
        | 'check'
        | 'plan'
        | 'start'
        | 'schedule'
        | 'unschedule'
        | 'cancel'
        | 'cancelAll'
        | 'retry'
        | 'remove'
        | 'removeAll'
        | 'clearPartial'
        | 'setup'
        | 'offer';
      ids?: string[];
      force?: boolean;
      others?: boolean;
      cpu?: boolean;
      setup?: Partial<InstallSetup>;
      feature?: string;
      answer?: 'later' | 'never';
    }
  // bmo-pc: a command a tool needed is not on this PC (the chat may offer its package)
  | { type: 'missing'; program: string }
  // Space held in the chat: start (lang: the Dictation language, engine: the Dictation engine), stop and transcribe, or cancel.
  // to: a voice key's (Settings › General › Shortcuts): the words go to BMO as a message, or are pasted where the cursor is
  | { type: 'listen'; on: true; lang?: Lang; engine?: DictationEngine; to?: VoiceTo }
  | { type: 'listen'; on: false }
  | { type: 'listen'; cancel: true }
  // Settings › Dictionary and the chat's panel: a word whisper should know, a replacement (a new one for the same
  // heard words takes its place), or one of them removed (a replacement by its heard words)
  | {
      type: 'dictionary';
      addWord?: string;
      removeWord?: string;
      addRule?: { heard: string; written: string };
      removeRule?: string;
    }
  // bmo_sing, a quick command or the chat (the IPC): he sings a song ('random' or none: one of them)
  | { type: 'sing'; song?: string }
  // the weather tool read DMS's weather: its WMO code, wind (km/h) and day or night, for the Island's scene
  | { type: 'weather'; code?: unknown; wind?: unknown; day?: unknown; temp?: unknown }
  // bmo_act: relayed to every client, checked
  | {
      type: 'act';
      move?: string;
      mood?: string;
      keys?: unknown;
      look?: string;
      trick?: string;
      tricks?: unknown;
      times?: number;
    }
  // a tool asks the human (the card in the chat; rule: the kind Always allow would remember, '' for none), or says
  // it runs without a card (run); then it streams what its command prints
  | {
      type: 'ask';
      id: string;
      title: string;
      detail: string;
      why?: string;
      admin?: boolean;
      kind?: string;
      rule?: string;
    }
  | { type: 'run'; id: string; title: string; detail: string; why?: string; kind?: string }
  | { type: 'out'; id: string; text: string }
  | { type: 'ran'; id: string; code: number; failed?: string }
  // the chat answers an ask (always: yes, and remember its rule), or stops a running command
  | { type: 'answer'; id: string; yes: boolean; always?: boolean }
  | { type: 'stop'; id: string }
  // Settings › Approvals: the trust level, an access category (systemRead, clipboard…), an always-allowed kind removed
  | ({ type: 'trust'; level?: TrustLevel; forget?: string } & Partial<Record<Category, Access>>)
  // Settings › Briefs: the whole list of presets, as the page has it (the daemon checks each value)
  | { type: 'briefs'; briefs: unknown[] }
  // show_widget; the user kept their value against a change (from a card); what changed in the exchange at `at`
  | { type: 'widget'; name: Widget }
  | { type: 'override'; key: string; value: string | number | boolean }
  | { type: 'changes'; at: number; changes: string[] }
  // music (the chat knows what plays, from MPRIS, and whether BMO shows): the tempo of a track, by its key.
  // The cached one comes back at once; unknown, and listen (BMO shows, on AC), the daemon hears ~6 s of the
  // default sink once, in memory only; pos: the track's position in seconds at the time at (ms since the epoch),
  // rate its speed, so the beat comes back in track time. abort: the track was paused or moved, drop the listening
  | { type: 'tempo'; key: string; pos?: number; at?: number; rate?: number; listen?: boolean; abort?: boolean }
  // Settings › General › Shortcuts (shared/shortcut.ts): what niri has for BMO, a combo to check or to set, the
  // include line to add to niri's config.kdl (after the user's yes on the page's card)
  | { type: 'shortcut'; action: 'get' | 'include' }
  | { type: 'shortcut'; action: 'check' | 'set'; combo: string; fn?: Fn };

// ── Daemon → clients ──

export type ServerEvent =
  // on connect: the timeline, and a reply still streaming (busy, its text and its commands so far)
  | { type: 'history'; messages: Message[]; busy?: boolean; reply?: string; cmds?: Cmd[] }
  // the brain and its settings; models: the chat's menu (the pinned models and the current one, grouped by
  // provider in PROVIDERS order); pins: the pinned ones; tools: the current model can use the PC tools;
  // voiceReady: Piper is installed (scripts/install-voice.sh); voiceEngine, expressiveVoice: Settings › Voice engine,
  // Expressive voice; speakLang: Spoken language
  | {
      type: 'config';
      provider: ProviderId;
      model: string;
      fast: boolean;
      chatLang: Lang;
      tools: boolean;
      models: ModelInfo[];
      pins: ModelRef[];
      providers: ProviderInfo[];
      overrides: Record<string, ToolsOverride>;
      failover: Failover;
      speed: Speed;
      voice: VoiceMode;
      voiceEngine: VoiceEngine;
      expressiveVoice: ExpressiveVoice;
      speakLang: Lang;
      voiceReady: boolean;
    }
  // to the client that asked: a provider's models (error: why the list could not be fetched, the cache is shown),
  // and the result of a test
  | { type: 'models'; provider: ProviderId; models: ModelInfo[]; error?: string }
  | { type: 'tested'; provider: ProviderId; ok: boolean; message: string }
  | { type: 'local'; local: LocalState }
  // the installer's state (on `status` and after each change), a batch's plan (to the client that asked), and an
  // offer to install what a feature the user just asked for needs (once per feature, never after "Do not ask again")
  | { type: 'install'; install: InstallState }
  | { type: 'installPlan'; plan: InstallPlan }
  | { type: 'offer'; feature: string; name: string; plan: InstallPlan }
  // a turn: the message as shown, the words as they come, each tool used, then the end
  | { type: 'user'; text: string; at: number; session: string }
  | { type: 'delta'; text: string }
  // the reply so far is replaced (the big model took the turn after the small one's PC call failed)
  | { type: 'replace'; text: string }
  | { type: 'tool'; name: string; input?: string; id?: string }
  // a tool's call ended (id: the tool event's): the terminal's card shows its outcome
  | { type: 'toolDone'; id: string; ok: boolean }
  | { type: 'done'; text: string; stats?: Stats; cmds: Cmd[]; by?: string }
  // fix: what would solve it (the brain's settings), for a button next to the message
  | { type: 'error'; message: string; fix?: 'settings' }
  // an exchange was erased (after `clear`, `history` comes with none); busy: a reply still runs
  | { type: 'deleted'; at: number; busy: boolean }
  // the answer to `export`: how many messages were copied, or why not
  | { type: 'exported'; count: number; error?: string }
  // the answers to web_search's and web_read's questions (searxng, typed): the engine's URL or why there is none
  | { type: 'searxng'; id: string; url?: string; error?: string }
  | { type: 'typed'; id: string; yes: boolean }
  // his voice: speaking or not, and each sentence's mouth shapes as it plays. at: when its sound starts (ms since
  // the epoch, the daemon's clock, which is the chat's); shapes: [ms from at, shape, how wide it opens (0 to 1; fully when left out)];
  // len: its length in ms; mood: the sentence's, which his mouth plays while it talks
  | { type: 'speaking'; on: boolean }
  | { type: 'mouth'; at: number; shapes: [number, Viseme, number?][]; len: number; mood?: string }
  // he sings (daemon/src/sing.ts): the face's act, its mouth coming as a 'mouth'. at: when its sound starts (ms since
  // the epoch); len (ms), bpm, lead (s before the first note); notes: [ms from at, ms]; panels: Spider-Verse's pages
  // [ms from at, ms, word, size]
  | {
      type: 'sing';
      id: string;
      title: string;
      at: number;
      len: number;
      bpm: number;
      lead: number;
      notes: [number, number][];
      panels: [number, number, string, number][];
    }
  // a bare greeting in Spider-Verse, now and then: BMO's hey face
  | { type: 'hey' }
  // after an update request, a compliment, a flirt or "rizz", now and then: his rizz face and his line, for his
  // bubble (the reply's language; '' none), with what he says aloud (English; '' when his reply says it)
  | { type: 'rizz'; line: string; said: string }
  // tricks: with move skate only, the ones asked for in order (none: he picks one); times: a named move done
  // that many times in a row (2 to MAX_TIMES; absent: once)
  | { type: 'act'; move: Move | ''; mood: Mood | ''; keys?: Key[]; look?: Look; tricks?: Trick[]; times?: number }
  // the weather the weather tool just read (WMO code, wind in km/h, day or night): the face acts it out
  | { type: 'weather'; code: number; wind: number; day: boolean; temp?: number }
  // the dictation: recording or not, the level every 40 ms, the mic warning, what the hearing engine heard
  | { type: 'listen'; on: boolean; to?: VoiceTo }
  | { type: 'level'; rms: number; peak: number }
  | { type: 'warn'; warn: 'low' | 'clip' | null }
  // to: a voice key's words, already given to BMO or pasted (error: why not); without it, for the chat's field
  | { type: 'heard'; text: string; to?: VoiceTo; error?: string }
  // the voice dictionary (on connect and at each change): the words given to Whisper, newest first, and the
  // replacements applied to what it hears
  | { type: 'dictionary'; words: string[]; rules: DictRule[] }
  // an ask relayed to the chat (and to a chat that connects later) until it is answered
  | { type: 'ask'; id: string; title: string; detail: string; why: string; admin: boolean; kind: string; rule: string }
  | { type: 'answered'; id: string }
  // Settings › Approvals as saved (on connect and at each change): the level, the categories, the always-allowed kinds
  | ({ type: 'trust' } & Trust)
  // Settings › Briefs as saved; after a change, the phrases taken out as quick commands (daemon/src/brief.ts)
  | { type: 'briefs'; briefs: Brief[]; refused?: Refused[] }
  // each change to a command of this turn, and what it prints as it prints
  | { type: 'cmd'; cmd: Omit<Cmd, 'out'> }
  | { type: 'out'; id: string; text: string }
  | { type: 'widget'; name: Widget }
  | { type: 'override'; key: string; value: string }
  // a track's tempo: beat n falls at offset + n * 60 / bpm seconds of the track; energy 0 calm to 1 wild; heard:
  // just measured (else from the cache). bpm null: unknown and not heard (on battery, silence), the chat guesses
  | { type: 'tempo'; key: string; bpm: number | null; offset?: number; energy?: number; heard?: boolean }
  // BMO's shortcut in niri: to the page that asked (with the combo it checked, or why a change failed), to every page
  // after a change
  | ({ type: 'shortcut'; check?: Check; error?: string } & ShortcutState);

// Sent to one client only: the answer to its ask (the tool), or the chat's Stop for its command
export type ToolEvent = { type: 'answer'; id: string; yes: boolean } | { type: 'stop'; id: string };
