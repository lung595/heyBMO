// The conversation: the timeline, the reply as it streams, and the settings a chat can change (brain, speed,
// reply language, voice). A message goes in, the brain in use answers (another one of the failover chain if it
// fails and the chain is on), the turn's events go out to every chat. Which backend runs is the brains' business
// (providers/): here they all look the same.
// A message within 10 minutes of the last activity resumes the conversation; later, a new one starts (the
// timeline keeps the old exchanges). The rule reads the time saved on disk, so it holds across restarts and
// reboots. The reply's <say> block is taken out of the stream (say-block.ts), whichever brain wrote it: what it
// holds is said aloud when Settings › Voice asks for it, the rest is what the screen and the history get.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { loadBriefs, matchBrief } from '../../shared/briefs.ts';
import { guideText, readGuides } from '../../shared/guides.ts';
import {
  type Cmd,
  EXPRESSIVE_VOICES,
  type ExpressiveVoice,
  type Lang,
  type Message,
  type ModelRef,
  type ProviderId,
  type ServerEvent,
  type Stats,
  type ToolUse,
  VOICE_ENGINES,
  VOICE_MODES,
  type VoiceEngine,
  type VoiceMode,
  type Widget,
} from '../../shared/protocol.ts';
import { loadSkills } from '../../shared/skills.ts';
import { CATEGORY_KEYS, loadTrust, savePrivate } from '../../shared/trust.ts';
import { DidFilter, dropDid, inputOf, resultText, withActions } from './action-log.ts';
import type { Approvals } from './approvals.ts';
import { gather } from './brief.ts';
import { HISTORY_FILE, SESSION_GAP_MS } from './config.ts';
import { eraseCopies, places } from './copies.ts';
import { HEY_NOTE, heyRoll } from './hey.ts';
import { HistoryWriter, lastExchanges, type Saved } from './history.ts';
import { readImages } from './images.ts';
import { inFrench } from './install/plan.ts';
import { readKnowledge } from './knowledge.ts';
import { logged } from './log.ts';
import { isReplyLang, LANG_HINT, nowLine, systemPrompt } from './prompt.ts';
import { CLAUDE_MODELS } from './providers/catalog.ts';
import type { Brains } from './providers/hub.ts';
import { priceOf } from './providers/models-dev.ts';
import { isProvider, label, PROVIDER_DEFS } from './providers/registry.ts';
import { BrainError, type TurnEnd } from './providers/types.ts';
import { type Call, matchQuick, type Outcome, type Quick } from './quick.ts';
import { ownLine, RIZZ_LINES, RizzMark, type RizzRoll, rizzLang, rizzNote, rizzRoll } from './rizz.ts';
import { route } from './router.ts';
import {
  clearLang,
  fallbackLine,
  firstSentence,
  SayFilter,
  Sentences,
  type SpokenLang,
  splitSay,
} from './say-block.ts';
import { loadSong, singEvent, sungShapes } from './sing.ts';
import { type Speaker, voiceReady } from './speech.ts';

// What the conversation needs of the voice (tests give a fake)
export type Voice = Pick<Speaker, 'warm' | 'begin' | 'add' | 'end' | 'line' | 'stop' | 'close' | 'setEngine'> &
  Partial<Pick<Speaker, 'sing' | 'says'>>;

// The message as the brain gets it: the time and the reply's language first (BMO_NOW_LINE=off: the tests that check
// the exact text)
const withNow = (text: string, at: number, lang: Lang) => {
  if (process.env.BMO_NOW_LINE === 'off') return text;
  const head = `${nowLine(new Date(at))} ${LANG_HINT[lang]}`;
  return text ? `${head}\n${text}` : head;
};

// A message written in the `bmo` terminal: its folder is where commands run and relative paths start
const folderNote = (dir: string) =>
  `(Written in a terminal in ${dir}: run commands there (run_shell's cwd) and read relative paths from there.)\n`;

// Tokens guessed from text when a server does not count them: about four characters each
const guessTokens = (chars: number) => Math.ceil(chars / 4);
const sameRef = (a: ModelRef, b: ModelRef) => a.provider === b.provider && a.model === b.model;
// the exchanges whose question keep takes: each question and the replies that follow it
const exchanges = (history: Message[], keep: (question: Message) => boolean): Message[] => {
  let on = false;
  return history.filter((m) => (on = m.role === 'user' ? keep(m) : on));
};
// The errors the settings can fix: a button next to the message opens them
const FIXABLE = ['auth', 'model', 'down'];
// A tool's failure the model can fix (a wrong call, an answer that did nothing); not the user's no or a category off
const fixable = (output: string) =>
  !/Denied by the user|Nobody answered the card|turned [\w ]+ off \(Settings/.test(output);
// What the big model reads when it takes over from the small one, before the user's message
const takeOver = (what: string) =>
  `(The quick model started on this message and a PC call failed: ${what}\nYou take over: do what the user asked, right this time (the guide above gives the right call), check it worked, then answer. Its words are gone from the chat: your reply is the whole answer.)\n`;
// The guide of the DMS target a failed call named (dms_ipc, or dms ipc call in run_shell): what the big model starts
// from, whole (a tool's answer reaches the turn cut short)
const guideOf = (input: string): string => {
  const m = input.match(/"target":"([^"]+)"|dms\s+ipc\s+call\s+([\w-]+)/);
  const g = m ? readGuides()?.targets[m[1] ?? m[2]] : undefined;
  return g ? `\n${guideText(g)}` : '';
};

export class Conversation {
  private history: Message[];
  // the conversation in progress: its id (on each of its questions), its replies so far, its cost
  private session: string;
  private turns: number;
  private conv: number;
  // the last message or reply, and the next message starts a new conversation (an exchange of this one was
  // deleted that its brain cannot forget, or the chat asked for a new one)
  private active: number;
  private forget: boolean;
  private fast = false;
  private chatLang: Lang = 'fr';
  private voice: VoiceMode = 'dictation';
  private voiceEngine: VoiceEngine = 'auto';
  private expressiveVoice: ExpressiveVoice = 'hybrid-fish';
  private speakLang: Lang = 'en';
  busy = false;
  private reply = '';
  // the question being answered (its at), and the provider answering it
  private asked = 0;
  private answering: string | null = null;
  // a `set` that came during the reply, applied at its end
  private deferred: Record<string, unknown> | null = null;
  // the Island closed during the turn: its brains stop once it is over
  private coolAfter = false;
  // this turn's reply is said aloud; its <say> block as it streams, cut into sentences (the first from 4 words, so
  // the voice starts sooner); the utterance saying it
  private speakTurn = false;
  // a song asked for during a turn said aloud starts at the turn's end: the model may call bmo_sing before its <say>
  // block, whose first words would cut the song 0.5 s in (the speaker holds it until the reply is said)
  private song: (() => void) | null = null;
  private block = new SayFilter();
  // the [BMO did: …] lines a brain writes itself (action-log.ts): never shown nor kept
  private did = new DidFilter();
  // the folder of the terminal this turn's message came from ('' for the Island)
  private folder = '';
  private sentences = new Sentences(8, 4);
  private utterance = '';
  // the language of a spoken sentence that does not tell it ("Okay!"): the user's; quickLang: a quick command's line,
  // whose language is known
  private userLang: SpokenLang = 'en';
  private quickLang: SpokenLang | null = null;
  // the tools used this turn: a turn that acted is not given to another brain
  private acted = false;
  // this turn's tool calls by their id, to note their outcome
  private calls = new Map<string, ToolUse>();
  // a turn acted then failed: no brain's memory holds that exchange, so the next one starts from the text
  private behind = false;
  // the automatic model: whether the small one answered the turn before (null: not routed yet in this conversation)
  private lastSmall: boolean | null = null;
  // the quick commands of this conversation no brain has seen yet (their questions' at): the next brain's message
  // carries them. shortcut: kept in memory only, a daemon restart within the 10 minutes loses the note.
  private unseen: number[] = [];
  private firstDelta = 0;
  private sentAt = 0;
  // the previous message got the hey face; this one's won roll, until the model's <hey/> plays it (hey.ts)
  private heyed = false;
  private heyAsk = false;
  // the hey gag's dice (tests give their own; BMO_RIZZ=off leaves them alone)
  private readonly heyRand: () => number;
  // this turn's rizz gag (rizz.ts): its line, already at the start of the reply, or the model's own awaited
  private lead = '';
  private ownRizz = false;
  // the roll, until the gag comes on; its line's language; the stream without the model's <rizz/>
  private rizz: RizzRoll = null;
  private rizzLang: 'fr' | 'en' = 'fr';
  private mark = new RizzMark();
  // the rizz gag's dice (tests give their own; BMO_RIZZ=off: never)
  private readonly rand: () => number;
  // the provider that answered last in this conversation: another one starts from the conversation's text
  private lastBrain: string | null;
  private stopper: AbortController | null = null;
  // messages wait their turn: one reply at a time
  private queue: Promise<void> = Promise.resolve();
  private readonly brains: Brains;
  private readonly now: () => number;
  private readonly writer: HistoryWriter;
  private readonly broadcast: (ev: ServerEvent) => void;
  private readonly approvals: Approvals;
  private readonly speaker: Voice;
  // called at the end of each turn: the idle clock starts again
  private readonly touched: () => void;
  // every copy of the conversations outside the timeline goes (copies.ts; tests give a fake)
  private readonly erase: () => Promise<void>;
  // each brief's last time, beside the history (the notifications since it)
  private readonly briefsLastFile: string;

  constructor(
    saved: Saved | null,
    deps: {
      broadcast: (ev: ServerEvent) => void;
      approvals: Approvals;
      speaker: Voice;
      touch: () => void;
      brains: Brains;
      historyFile?: string;
      now?: () => number;
      rand?: () => number;
      erase?: () => Promise<void>;
    },
  ) {
    this.history = saved?.history ?? [];
    this.session = saved?.session || randomUUID();
    this.turns = saved?.turns ?? 0;
    this.conv = saved?.conv ?? 0;
    this.active = saved?.active ?? 0;
    this.forget = saved?.forget ?? false;
    this.lastBrain = saved?.brain ?? (saved?.turns ? 'claude' : null);
    this.brains = deps.brains;
    this.broadcast = deps.broadcast;
    this.approvals = deps.approvals;
    this.speaker = deps.speaker;
    this.touched = deps.touch;
    this.erase = deps.erase ?? (() => eraseCopies(places(deps.historyFile)));
    this.briefsLastFile = join(dirname(deps.historyFile ?? HISTORY_FILE), 'briefs-last.json');
    this.now = deps.now ?? Date.now;
    this.rand = deps.rand ?? (process.env.BMO_RIZZ === 'off' ? () => 1 : Math.random);
    this.heyRand = deps.rand ?? Math.random;
    this.writer = new HistoryWriter(
      () => ({
        session: this.session,
        turns: this.turns,
        conv: this.conv,
        active: this.active,
        forget: this.forget,
        reply: this.busy
          ? {
              text: this.reply,
              at: this.now(),
              cmds: this.approvals.cmds,
              ...(this.answering ? { brain: this.answering } : {}),
            }
          : null,
        history: this.history,
        ...(this.lastBrain ? { brain: this.lastBrain } : {}),
        brains: this.brains.snapshot(),
      }),
      deps.historyFile,
      () => {
        const q = this.history.findLast((m) => m.role === 'user');
        return this.busy && q
          ? {
              q: q.at,
              reply: {
                text: this.reply,
                at: this.now(),
                cmds: this.approvals.cmds,
                ...(this.answering ? { brain: this.answering } : {}),
              },
            }
          : null;
      },
    );
  }

  // the brains' saved state from a history file
  static savedBrains(saved: Saved | null): Record<string, unknown> {
    return saved?.brains ?? {};
  }

  // what a chat that (re)connects gets: everything, a reply still streaming included
  // history: how much a client asked for in its hello (a client may ask for only the last exchange)
  welcome(history: 'all' | 'last' | 'none' = 'all'): ServerEvent[] {
    return [
      {
        type: 'history',
        messages: history === 'all' ? this.history : history === 'last' ? lastExchanges(this.history, 1) : [],
        busy: this.busy,
        reply: this.reply,
        cmds: this.busy ? this.approvals.cmds : [],
      },
      this.config(),
    ];
  }

  // text and the pictures' absolute paths; look is the chat's Motion (the hey gag needs Spider-Verse); dictated:
  // the message came from the mic
  // big: the model the user picked answers, whatever the speed settings (the reply's "ask the big model")
  // cwd: the folder of the `bmo` terminal it was written in
  // seen: a chat that shows BMO sent it (the open Island, his window, the `bmo` terminal): only then may the rizz
  // gag play; a voice key, `heybmo "…"` or a test leave it out
  say(
    text: string,
    images: unknown = [],
    look?: unknown,
    dictated = false,
    big = false,
    cwd = '',
    seen = false,
  ): Promise<void> {
    // a new message: he stops talking at once
    this.hush();
    this.queue = this.queue
      .then(() => this.turn(text, images, look, dictated, big, cwd, seen))
      .catch((e) => {
        this.busy = false;
        console.error(`bmo: turn failed: ${logged(e)}`);
        this.broadcast({ type: 'error', message: 'Something went wrong in BMO.' });
      });
    return this.queue;
  }

  // the chat's Stop on the reply: what came so far stays, and he stops talking
  abort(): void {
    this.hush();
    this.stopper?.abort();
  }

  // no turn running any more: what a turn holds is let go
  private idle(): void {
    this.stopper = null;
    this.answering = null;
    this.busy = false;
    this.reply = '';
    this.approvals.cmds = [];
  }

  // The timeline, for /export
  // web_read: the user wrote this address's host in their last message, so a local one may be read
  typed(url: string): boolean {
    let host = '';
    try {
      host = new URL(url).hostname.replace(/^\[|\]$/g, '').toLowerCase();
    } catch {
      return false;
    }
    const last = this.history.findLast((m) => m.role === 'user');
    return !!host && !!last && last.text.toLowerCase().includes(host);
  }

  // Settings › Approvals as the brain last saw them: a category changed since is said with the next message, so a
  // refusal earlier in the conversation ("the web is off") is not taken as still true.
  // shortcut: forgotten when the daemon restarts (no note for the first message after), fine for a live change
  private seenTrust: Record<string, string> | null = null;
  private trustNote(): string {
    const t = loadTrust();
    const now: Record<string, string> = Object.fromEntries(CATEGORY_KEYS.map((c) => [c, t[c]]));
    const was = this.seenTrust;
    this.seenTrust = now;
    const changed = was ? CATEGORY_KEYS.filter((c) => was[c] !== now[c]) : [];
    if (!changed.length) return '';
    return `(Settings › Approvals changed since the last message: ${changed.map((c) => `${c} is now ${now[c]}`).join(', ')}. What was said about them before no longer holds: call those tools again.)\n`;
  }

  messages(): Message[] {
    return this.history;
  }

  // The whole timeline goes, and the conversation with it, written at once; then every other copy of them
  // (copies.ts: claude's transcripts, the pictures pasted, the old history files...), once the brains have stopped
  // writing them. A message sent meanwhile waits for it. What BMO knows of the user stays.
  clear(): Promise<void> {
    this.hush();
    this.stopper?.abort();
    this.idle();
    this.history = [];
    const reset = this.fresh();
    this.broadcast({ type: 'history', messages: [] });
    this.settle();
    const saved = this.persist(true);
    this.queue = this.queue
      .then(() => reset)
      .then(() => this.erase())
      .catch((e) => console.error(`bmo: copies not erased: ${e?.message}`));
    return Promise.all([saved, this.queue]).then(() => {});
  }

  // One exchange goes (the question asked at `at` and its reply), from the file at once; a reply still running
  // for it stops. The brain holding the conversation forgets it too when it can (the AI SDK brains drop it from
  // their messages); the claude CLI keeps its own copy of the session and cannot, so when the deleted one is in
  // the conversation BMO resumes, the next message starts a new one and the model does not remember it.
  delete(at: number): Promise<void> {
    const i = this.history.findIndex((m) => m.role === 'user' && m.at === at);
    if (i < 0) return Promise.resolve();
    let end = i + 1;
    while (end < this.history.length && this.history[end].role !== 'user') end++;
    const running = this.busy && at === this.asked;
    const current = this.history[i].session === this.session;
    this.history.splice(i, end - i);
    if (running) {
      // the brain forgets it once its turn has ended (turn())
      this.hush();
      this.stopper?.abort();
      this.idle();
    } else if (current && !this.unseen.includes(at)) this.forgetExchange(at);
    this.broadcast({ type: 'deleted', at, busy: this.busy });
    if (running) this.settle();
    return this.persist(true);
  }

  // the chat's /new: the timeline stays and the next message starts a new conversation, as after a deletion the
  // brain cannot forget (a reply still running ends in the conversation it began in)
  startNew(): Promise<void> {
    this.forget = true;
    return this.persist(true);
  }

  // another brain, speed or reply language: the next message goes on with it. During a reply (the model menu, or
  // a chat that connects and says its settings) it waits for the reply's end; what changes nothing is ignored.
  // The voice changes at once, even during a reply, and the conversation goes on as it was.
  // Settings › Voice would say this turn's reply aloud (a dictated one, or always)
  wouldSpeak(dictated: boolean): boolean {
    return this.voice === 'always' || (this.voice === 'dictation' && dictated);
  }

  set(m: Record<string, unknown>): void {
    const { voice, voiceEngine, expressiveVoice, speakLang, ...rest } = m;
    if (VOICE_MODES.includes(voice as VoiceMode) && voice !== this.voice) {
      this.voice = voice as VoiceMode;
      if (this.voice === 'off') this.hush();
      this.broadcast(this.config());
    }
    const engine = VOICE_ENGINES.includes(voiceEngine as VoiceEngine) && voiceEngine !== this.voiceEngine;
    const ex =
      EXPRESSIVE_VOICES.includes(expressiveVoice as ExpressiveVoice) && expressiveVoice !== this.expressiveVoice;
    if (engine) this.voiceEngine = voiceEngine as VoiceEngine;
    if (ex) this.expressiveVoice = expressiveVoice as ExpressiveVoice;
    const lang = isReplyLang(speakLang) && speakLang !== this.speakLang;
    if (lang) this.speakLang = speakLang;
    if (engine || ex || lang) {
      this.pickVoice();
      this.broadcast(this.config());
    }
    if (!['provider', 'model', 'fast', 'chatLang'].some((k) => k in rest)) return;
    if (this.busy) {
      this.deferred = { ...this.deferred, ...rest };
      return;
    }
    let changed = false;
    if (typeof rest.model === 'string') {
      const cur = this.brains.current();
      // a chat from before the providers names a model only: the subscription's, else the current provider's
      const p = isProvider(rest.provider)
        ? rest.provider
        : CLAUDE_MODELS.some((x) => x.id === rest.model)
          ? 'claude'
          : cur.provider;
      if ((p !== cur.provider || rest.model !== cur.model) && this.brains.select(p, rest.model)) changed = true;
    }
    if (typeof rest.fast === 'boolean' && rest.fast !== this.fast) {
      this.fast = rest.fast;
      changed = true;
    }
    if (isReplyLang(rest.chatLang) && rest.chatLang !== this.chatLang) {
      this.chatLang = rest.chatLang;
      this.pickVoice();
      changed = true;
    }
    if (changed) this.broadcast(this.config());
  }

  // in French, VoxCPM2 whatever the expressive voice picked (inFrench)
  private pickVoice(): void {
    const { speakLang, chatLang } = this;
    this.speaker.setEngine(this.voiceEngine, inFrench({ speakLang, chatLang }) ? 'voxcpm2' : this.expressiveVoice);
  }

  // he goes quiet at once (the user talks, types, sends or stops the reply), and says nothing more of this reply
  hush(): void {
    this.speakTurn = false;
    this.utterance = '';
    this.song = null;
    this.speaker.stop();
  }

  // the Island shows BMO, or the user holds Space: his voice loads now unless Voice is off
  warmVoice(speaks = false): void {
    if (this.voice !== 'off') this.speaker.warm(speaks && this.usual() === 'en');
  }

  // he sings a song (sing.ts; 'random': one of them), aloud unless Voice is off, then the face's act alone; false when
  // its take is missing
  sing(asked: string): boolean {
    const s = loadSong(asked, this.rand);
    if (!s) return false;
    if (this.voice !== 'off' && !this.inTerminal() && this.speaker.sing) {
      const sing = () => this.speaker.sing?.(s.file, s.song);
      if (this.busy && this.speakTurn) this.song = sing;
      else sing();
    } else {
      const at = Date.now();
      this.broadcast(singEvent(s.song, at));
      this.broadcast({ type: 'mouth', at, shapes: sungShapes(s.song), len: s.song.len });
    }
    return true;
  }

  // a line of a gag or a fall, or a text the chat reads aloud (its menu's Read aloud), said unless Voice is off
  speakLine(text: string): void {
    if (this.voice !== 'off' && !this.inTerminal() && text.trim()) this.speaker.line(text.trim().slice(0, 4000));
  }

  // a reply to a message from the `bmo` terminal is going on: nothing is said aloud
  private inTerminal(): boolean {
    return this.busy && !!this.folder;
  }

  // show_widget: the card is kept on the current exchange (its user message)
  noteWidget(name: Widget): void {
    const u = this.history.findLast((x) => x.role === 'user');
    if (u) {
      u.widgets ??= [];
      if (!u.widgets.includes(name)) u.widgets.push(name);
    }
    this.persist();
  }

  // what changed during the exchange asked at `at`, as short lines
  noteChanges(at: unknown, changes: unknown[]): void {
    const u = this.history.find((x) => x.role === 'user' && x.at === at);
    if (u) u.changes = changes.slice(0, 12).map((x) => String(x).slice(0, 80));
    this.persist();
  }

  // written now rather than in half a second
  flush(): Promise<void> {
    return this.persist(true);
  }

  // the daemon quits: the brains and the voice stop and the history is written at once, a reply still running
  // saved as it was, to come back as interrupted
  close(): Promise<void> {
    const stopper = this.stopper;
    this.stopper = null;
    stopper?.abort();
    this.brains.close();
    this.speaker.close();
    return this.persist(true);
  }

  config(): Extract<ServerEvent, { type: 'config' }> {
    const cur = this.brains.current();
    return {
      type: 'config',
      provider: cur.provider,
      model: cur.model,
      fast: this.fast,
      chatLang: this.chatLang,
      tools: this.brains.info(cur.provider, cur.model).tools !== false,
      models: this.brains.menu(),
      pins: this.brains.settings.pins,
      providers: this.brains.providers(),
      overrides: this.brains.overrides(),
      failover: this.brains.settings.failover,
      speed: this.brains.settings.speed,
      voice: this.voice,
      voiceEngine: this.voiceEngine,
      expressiveVoice: this.expressiveVoice,
      speakLang: this.speakLang,
      voiceReady: voiceReady(),
    };
  }

  private persist(now = false): Promise<void> {
    this.history = lastExchanges(this.history);
    return this.writer.persist(now);
  }

  // the turn is over: a set that waited applies
  private settle(): void {
    const song = this.song;
    this.song = null;
    song?.();
    const d = this.deferred;
    this.deferred = null;
    if (d) this.set(d);
    if (this.coolAfter) {
      this.coolAfter = false;
      this.brains.cool();
    }
  }

  // a new conversation: every brain forgets, the next message starts it; resolves once the old brains wrote their
  // last (the claude process is gone)
  private fresh(): Promise<void> {
    const reset = this.brains.reset();
    this.session = randomUUID();
    this.turns = 0;
    this.conv = 0;
    this.forget = false;
    this.lastBrain = null;
    this.behind = false;
    this.unseen = [];
    this.lastSmall = null;
    return reset;
  }

  // an exchange of this conversation went: the brain holding it drops it, or the next message starts anew
  private forgetExchange(at: number, provider = this.lastBrain): void {
    if (!provider || !isProvider(provider) || !this.brains.brain(provider).forget(at)) this.forget = true;
  }

  private async turn(
    raw: string,
    images: unknown,
    look: unknown,
    dictated: boolean,
    big: boolean,
    cwd: string,
    seen: boolean,
  ): Promise<void> {
    const text = raw.trim();
    const read = await readImages(images);
    for (const p of read.skipped) this.broadcast({ type: 'error', message: `Picture skipped: ${p}` });
    if (!text && !read.pictures.length) return;
    const first = this.brains.current();
    let pictures = read.pictures;
    // a model that reads text only gets the text, and the user knows why
    if (pictures.length && this.brains.vision(first.provider, first.model) === false) {
      this.broadcast({
        type: 'error',
        message: `${first.model} cannot see pictures: ${text ? 'only the text went' : 'nothing was sent'}. Pick a model that sees them in the menu.`,
      });
      pictures = [];
      if (!text) return;
    }
    const at = this.now();
    if (this.forget || (this.turns > 0 && at - this.active >= SESSION_GAP_MS)) void this.fresh();
    this.active = at;
    const n = pictures.length;
    const shown = text + (n ? `${text ? ' ' : ''}[${n} image${n > 1 ? 's' : ''}]` : '');
    // the pictures by path, never inlined in the history file
    const paths = n ? (images as unknown[]).filter((p): p is string => typeof p === 'string') : [];
    const session = this.session;
    // what another brain starts from: this conversation's exchanges so far
    const context = exchanges(this.history, (u) => u.session === session);
    this.history.push({ role: 'user', text: shown, at, tools: [], session, ...(n ? { images: paths } : {}) });
    this.broadcast({ type: 'user', text: shown, at, session });
    const hey = heyRoll(text, look, this.heyed, this.heyRand);
    this.heyed = hey === 'bare';
    this.heyAsk = hey === 'ask';
    if (hey === 'bare') this.broadcast({ type: 'hey' });
    // nothing but a greeting: BMO's hey is the whole answer, the model is not asked
    if (hey === 'bare' && !n) {
      this.history.push({ role: 'bmo', text: 'hey', at: this.now() });
      this.persist();
      this.broadcast({ type: 'done', text: 'hey', cmds: [] });
      this.touched();
      return;
    }
    this.busy = true;
    this.asked = at;
    this.folder = cwd;
    this.reply = '';
    this.acted = false;
    this.calls = new Map();
    this.approvals.cmds = [];
    // the `bmo` terminal is silent: he never speaks a reply written there
    this.speakTurn = !cwd && this.wouldSpeak(dictated);
    this.userLang = clearLang(text) ?? (this.chatLang === 'fr' ? 'fr' : 'en');
    // in French, a voice that made way may as well come back now: no other one can say the reply
    if (this.speakTurn) this.speaker.warm(this.usual() === 'en');
    this.block = new SayFilter();
    this.did = new DidFilter();
    this.sentences = new Sentences(8, 4);
    this.utterance = '';
    this.quickLang = null;
    this.sentAt = Date.now();
    this.firstDelta = 0;
    // the rizz gag's roll (rizz.ts): won, the model says whether the message is one for it, or an update runs. Only
    // with BMO in view: a voice key's message has no chat to play it in, and its answer would start with the line
    this.rizz = hey === 'bare' || !seen ? null : rizzRoll(this.rand);
    this.rizzLang = rizzLang(text, this.chatLang);
    this.mark = new RizzMark();
    this.lead = '';
    this.ownRizz = false;
    const stopper = new AbortController();
    this.stopper = stopper;
    // at once: killed before the first word, the question still comes back, marked interrupted
    this.persist(true);
    this.touched();
    // a brief's phrase, command or /brief (Settings › Briefs): its sources gathered here, the brain writes it
    const brief = n ? null : matchBrief(text, loadBriefs());
    let ask = text;
    if (brief) {
      ask = await gather(brief, this.pcCall(), { asked: text, since: this.briefLast(brief.id), now: at });
      this.briefLast(brief.id, at);
      if (this.stopper !== stopper) return;
    }
    // a plain order: done without a model when it can be (quick.ts); else the model takes the message as it was
    const quick =
      this.brains.settings.speed.quick && !n && !big && !brief ? matchQuick(text, this.chatLang, this.rand) : null;
    if (quick && (await this.quickTurn(quick, stopper))) return;
    // a quick command that handed over only read: the PC is untouched, another brain may still take the turn
    this.acted = false;
    // automatic model: the small one leads for a plain request (router.ts), the one picked behind it if it fails
    const smallRef = this.small(first);
    const routed =
      smallRef && !big && !sameRef(smallRef, first) && this.brains.ready(smallRef.provider)
        ? route(text, n, this.lastSmall).small
        : null;
    const f = this.brains.settings.failover;
    const chain: ModelRef[] = routed && smallRef ? [smallRef, first] : [first];
    if (f.on) for (const r of f.chain) if (!chain.some((c) => sameRef(c, r))) chain.push(r);
    const failed: string[] = [];
    let last: BrainError | null = null;
    // the small model's PC call that failed: the turn goes on with the big one, which reads what happened
    let tookOver = '';
    for (const ref of chain) {
      let failedCall = '';
      const { provider: p, model } = ref;
      if (!this.brains.ready(p)) {
        const d = PROVIDER_DEFS[p];
        last = new BrainError(
          'auth',
          d.managed
            ? 'Set up the local AI in Settings › Local AI first.'
            : d.needsKey
              ? `No ${d.name} key yet. Add it in Settings › Provider.`
              : `Set the ${d.name} URL in Settings › Provider.`,
        );
        failed.push(chain.length > 1 ? `${label(p, model)}: ${last.message}` : last.message);
        continue;
      }
      try {
        const shownTools = this.brains.info(p, model).tools;
        const tools = await this.brains.tools(p, model);
        // a local model just asked whether it takes tools: the menu's badge follows
        if (shownTools === null && ref === first) this.broadcast(this.config());
        const sees = this.brains.vision(p, model) !== false;
        const carry = this.behind || (this.lastBrain && this.lastBrain !== p) ? withActions(context) : null;
        this.answering = p;
        // this brain's own stop: the turn's, or a failed PC call of the small model (decision: the turn moves on)
        const mine = new AbortController();
        const stop = () => mine.abort();
        stopper.signal.addEventListener('abort', stop, { once: true });
        const small = ref === smallRef && routed === true;
        const end = await this.brains.brain(p).run(
          {
            at,
            model,
            // the time rides with the message, not in the prompt, which stays the same and cached; then the quick
            // commands it did not see (a brain that starts from the text sees them there)
            text: withNow(
              (tookOver ? takeOver(tookOver) : '') +
                (carry ? '' : this.quickNote(context)) +
                this.trustNote() +
                (this.folder ? folderNote(this.folder) : '') +
                ask +
                (this.heyAsk ? `\n\n${HEY_NOTE}` : '') +
                (this.rizz ? `\n\n${rizzNote(this.rizz === 'own', this.speakLang)}` : ''),
              at,
              this.chatLang,
            ),
            pictures: sees ? pictures : [],
            instructions: await this.instructions(tools, p),
            tools,
            fast: this.fast,
            carry,
            signal: mine.signal,
          },
          {
            delta: (t) => {
              if (this.stopper === stopper) this.onDelta(t);
            },
            tool: (name, input, id) => {
              if (this.stopper === stopper) this.onTool(name, input, id);
            },
            toolEnd: (id, ok, output) => {
              const call = this.stopper === stopper ? this.calls.get(id) : undefined;
              if (!call) return;
              call.ok = ok;
              if (output) call.result = output;
              this.broadcast({ type: 'toolDone', id, ok });
              this.persist();
              if (small && !ok && !failedCall && fixable(output)) {
                // the tool's own words (its FAILED and the guide to retry with), cut to a guide's size
                const said = output.replace(/^FAILED:?\s*/, '').slice(0, 3500);
                failedCall = `${call.name.replace(/^mcp__.+?__/, '')}${call.input ? ` ${call.input}` : ''} → FAILED${said ? `: ${said}` : ''}${guideOf(call.input ?? '')}`;
                mine.abort();
              }
            },
          },
        );
        stopper.signal.removeEventListener('abort', stop);
        if (failedCall && !stopper.signal.aborted && this.stopper === stopper) {
          tookOver = failedCall;
          this.handOver(model);
          continue;
        }
        if (routed !== null) this.lastSmall = ref === smallRef && !tookOver;
        const auto = ref === smallRef && routed;
        this.finish(
          stopper,
          end,
          ref,
          tookOver
            ? `${model} · after ${smallRef?.model} failed`
            : failed.length
              ? label(p, model)
              : auto
                ? `${model} · auto`
                : undefined,
          carry ?? context,
        );
        return;
      } catch (e) {
        // a brain that throws when its failed call stopped it: the big one goes on all the same
        if (failedCall && !stopper.signal.aborted && this.stopper === stopper) {
          tookOver = failedCall;
          this.handOver(model);
          continue;
        }
        last = e instanceof BrainError ? e : new BrainError('server', String((e as Error)?.message ?? e));
        if (stopper.signal.aborted) {
          this.finish(
            stopper,
            { text: '', tokensIn: null, tokensOut: null, cost: null, window: 0 },
            ref,
            undefined,
            [],
          );
          return;
        }
        failed.push(chain.length > 1 ? `${label(p, model)}: ${last.message}` : last.message);
        // words already shown or said, or the PC already touched: it is not asked again elsewhere
        if (this.reply !== this.lead || this.block.said || this.acted) break;
      }
    }
    if (this.stopper !== stopper) return;
    if (this.acted) this.behind = true;
    // what came before the brain failed is kept, marked interrupted
    if (this.reply.trim() || this.approvals.cmds.length)
      this.history.push({
        role: 'bmo',
        text: this.reply.trim(),
        at: this.now(),
        cmds: this.approvals.cmds,
        interrupted: true,
      });
    // what he was saying ends with the sentences already sent
    if (this.utterance) this.speaker.end(this.utterance);
    this.utterance = '';
    this.idle();
    this.persist();
    this.broadcast({
      type: 'error',
      message: failed.join(' · ') || 'No brain answered.',
      ...(last && FIXABLE.includes(last.kind) ? { fix: 'settings' as const } : {}),
    });
    this.settle();
    this.touched();
  }

  // The Island opened or closed (Client.qml). Open: bmo-pc and the claude process of the next turn start before the
  // first message (on the brain bench, its first word ~0.3 s and its end ~0.9 s sooner). Closed: they stop between
  // turns, the session resumed at the next message. The daemon's idle quit still ends everything.
  async warm(on: boolean): Promise<void> {
    if (!on) {
      if (this.busy) this.coolAfter = true;
      else this.brains.cool();
      return;
    }
    this.coolAfter = false;
    if (!this.brains.settings.speed.warm) return;
    // most messages go to the small model when Automatic model is on
    const cur = this.brains.current();
    const small = this.small(cur);
    const ref = small && this.brains.ready(small.provider) ? small : cur;
    // a conversation that went on with another brain starts a new session from its text at the next turn
    if (
      this.busy ||
      !this.brains.ready(ref.provider) ||
      this.behind ||
      (this.lastBrain && this.lastBrain !== ref.provider)
    )
      return;
    const instructions = await this.instructions(await this.brains.tools(ref.provider, ref.model), ref.provider);
    this.brains.warm(ref.provider, { model: ref.model, instructions, fast: this.fast });
    // the built-in local AI keeps a cache per model: the one picked reads the prompt too (a why: 1.6 to 0.4 s)
    if (PROVIDER_DEFS[cur.provider].managed && !sameRef(ref, cur))
      this.brains.warm(cur.provider, { model: cur.model, instructions, fast: this.fast });
  }

  // the system prompt a brain gets: tools or not, the skills' index, what he knows of this PC and of the user; a local
  // brain's (Local AI, Ollama, LM Studio) is shorter: it reads it on this PC
  private async instructions(tools: boolean, p: ProviderId): Promise<string> {
    const known = readKnowledge();
    return systemPrompt(this.chatLang, {
      tools,
      skills: tools ? await loadSkills() : [],
      profile: this.brains.settings.speed.profile ? known.profile : '',
      prefs: known.prefs,
      guides: known.guides,
      short: PROVIDER_DEFS[p].kind === 'local',
      voice: this.voice !== 'off',
      spoken: this.speakLang,
    });
  }

  // The automatic model's small one, null when it is off. A local brain (Local AI, Ollama, LM Studio) has its own,
  // none unless the user picks one: it answers everything and nothing leaves the PC
  private small(first: ModelRef): ModelRef | null {
    const routing = this.brains.settings.speed.routing;
    if (!routing.on) return null;
    return PROVIDER_DEFS[first.provider].kind === 'local' ? routing.local : routing.small;
  }

  // The small model's turn stops at its failed PC call and the big one takes the same reply: the big one's words replace
  // the small one's, on the screen, in the history and in his voice
  private handOver(small: string): void {
    this.mark = new RizzMark();
    this.block = new SayFilter();
    this.did = new DidFilter();
    this.sentences = new Sentences(8);
    // what he was saying of the small one's words stops at once; the big one's are said from the start
    if (this.utterance) {
      this.utterance = '';
      this.speaker.stop();
    }
    if (this.reply !== this.lead) {
      this.reply = this.lead;
      this.persist();
      this.broadcast({ type: 'replace', text: this.lead });
    }
    console.error(`bmo: ${small}'s PC call failed, the big model takes the turn`);
  }

  // A quick command's turn: its tools show and are kept as a model's would be, its words pass through onDelta (the
  // <say> block for his voice) and it ends by 'quick command' with no tokens. false: it found nothing it could do
  // (no app by that name...), only read, and the model takes the message.
  private async quickTurn(q: Quick, stopper: AbortController): Promise<boolean> {
    const call = this.pcCall();
    let out: Outcome | null = null;
    try {
      out = await q.run(call);
    } catch (e) {
      console.error(`bmo: quick command failed: ${logged(e)}`);
    }
    if (this.stopper !== stopper) return true;
    if (!out) return false;
    this.quickLang = this.speakLang === 'auto' ? q.lang : this.speakLang;
    const say = this.quickLang === 'fr' ? out.sayFr : out.say;
    this.onDelta(`<say mood="${out.mood}">${say}</say>${out.screen}`);
    this.finish(stopper, { text: '', tokensIn: 0, tokensOut: 0, cost: 0, window: 0 }, null, 'quick command', []);
    return true;
  }

  // A bmo-pc tool the daemon calls itself (a quick command, a brief's sources): its row shows and is kept as a
  // model's call would be
  private pcCall(): Call {
    return async (tool, args) => {
      const id = randomUUID();
      // updating the system is one for the gag, no model needed to say so
      if (tool === 'install_updates') this.rizzHit('line');
      this.onTool(tool, args, id);
      const r = await this.brains.call(tool, args);
      const c = this.calls.get(id);
      if (c) {
        c.ok = r.ok;
        if (r.text) c.result = resultText(r.text);
      }
      this.broadcast({ type: 'toolDone', id, ok: r.ok });
      return r;
    };
  }

  // A brief's last time (briefs-last.json in BMO's data): the notifications since it; at given, it is now
  private briefLast(id: string, at?: number): number | null {
    const f = this.briefsLastFile;
    let all: Record<string, number> = {};
    try {
      all = JSON.parse(readFileSync(f, 'utf8'));
    } catch {}
    if (at === undefined) return typeof all[id] === 'number' ? all[id] : null;
    all[id] = at;
    try {
      savePrivate(f, all);
    } catch (e) {
      console.error(`bmo: brief time not kept: ${logged(e)}`);
    }
    return at;
  }

  // The quick commands this brain did not see, as a short note before the message, with what they did
  private quickNote(context: Message[]): string {
    const asked = new Set(this.unseen);
    const mine = exchanges(context, (u) => asked.has(u.at));
    if (!mine.length) return '';
    const lines = withActions(mine).map((m) => `${m.role === 'user' ? 'User' : 'BMO'}: ${m.text}`);
    return `(Meanwhile BMO did these quick commands himself, without you:\n${lines.join('\n')})\n\n`;
  }

  // Every word of every brain's reply passes here, in order: the <say> block is said, the rest shown and saved
  // as it comes, so a daemon killed mid-reply loses none of it
  private onDelta(text: string): void {
    this.firstDelta ||= Date.now();
    const plain = this.mark.push(text);
    if (this.mark.found) this.rizzHit(this.mark.own && this.rizz === 'own' ? 'own' : 'line');
    // the model says the message greets: the hey face, once
    if (this.mark.hey && this.heyAsk) {
      this.heyAsk = false;
      this.heyed = true;
      this.broadcast({ type: 'hey' });
    }
    const kept = this.did.push(plain);
    if (kept) this.onShown(kept);
  }

  // the rizz gag comes on (a won roll only): his line in front of the reply, or the model's own once it is whole
  private rizzHit(kind: RizzRoll): void {
    if (!this.rizz || !kind) return;
    this.rizz = null;
    if (kind === 'own') {
      this.ownRizz = true;
      return;
    }
    const line = RIZZ_LINES[this.rizzLang];
    this.lead = `${line}\n\n`;
    this.reply = this.lead + this.reply;
    this.broadcast({ type: 'rizz', line, said: RIZZ_LINES.en });
    this.broadcast({ type: 'replace', text: this.reply });
  }

  private onShown(text: string): void {
    const { shown, said } = this.block.push(text);
    this.speak(said, !this.block.inside);
    if (!shown) return;
    this.reply += shown;
    // only the reply's own small file while it streams: the whole history at the turn's end
    this.writer.persistReply();
    this.broadcast({ type: 'delta', text: shown });
    if (this.ownRizz) this.rizzOwn(this.block.shown, this.block.said, false);
  }

  // the model's own rizz line, once whole: the face plays it, and says it unless the reply is said aloud (its
  // <say> block starts with the line)
  private rizzOwn(shown: string, said: string, end: boolean): void {
    const line = ownLine(shown, end);
    if (line === null) return;
    this.ownRizz = false;
    this.broadcast({ type: 'rizz', line, said: this.speakTurn ? '' : firstSentence(said) });
  }

  // the block's words, said sentence by sentence as each one is whole; closed: the block ended, so the last
  // sentence is whole too
  private speak(said: string, closed: boolean): void {
    if (!this.speakTurn) return;
    for (const s of [...this.sentences.push(said), ...(closed ? this.sentences.flush() : [])]) {
      const lang = this.langOf(s);
      // a sentence written in French though he speaks English stays silent
      if (lang === 'fr' && this.speakLang === 'en') continue;
      // nor one no voice can say: it takes nothing from a line or a song being said
      if (this.speaker.says?.(lang) === false) continue;
      this.utterance ||= this.speaker.begin('reply');
      this.speaker.add(this.utterance, s, this.block.mood, lang);
    }
  }

  // the language a spoken sentence is in: its own words tell, whatever the setting asked of the model
  private langOf(s: string): SpokenLang {
    return this.quickLang ?? clearLang(s) ?? this.usual();
  }
  // the language he is likely to speak this turn, before a word of it is known
  private usual(): SpokenLang {
    return this.speakLang === 'auto' ? this.userLang : this.speakLang;
  }

  // a tool call: the exchange's topic (after a reload too), and the call kept to note its outcome
  private onTool(name: string, input?: unknown, id?: string): void {
    this.acted = true;
    const u = this.history.findLast((x) => x.role === 'user');
    u?.tools?.push(name);
    const shown = inputOf(input);
    if (u) {
      const call: ToolUse = { name, ...(shown ? { input: shown } : {}) };
      u.did ??= [];
      u.did.push(call);
      if (id) this.calls.set(id, call);
    }
    this.broadcast({ type: 'tool', name, ...(shown ? { input: shown } : {}), ...(id ? { id } : {}) });
  }

  // the turn's end: its numbers, the reply kept with its commands. by: who answered, when failover picked it.
  // A turn whose exchange was deleted meanwhile only makes its brain forget it.
  // ref null: a quick command, which no brain saw, costs nothing and leaves the brains' memory as it was
  private finish(
    stopper: AbortController,
    end: TurnEnd,
    ref: ModelRef | null,
    by: string | undefined,
    context: Message[],
  ) {
    if (this.stopper !== stopper) {
      if (ref && !this.history.some((m) => m.role === 'user' && m.at === this.asked))
        this.forgetExchange(this.asked, ref.provider);
      return;
    }
    if (ref) {
      this.lastBrain = ref.provider;
      this.behind = false;
      this.unseen = [];
    } else this.unseen.push(this.asked);
    if (end.warning) this.broadcast({ type: 'error', message: end.warning });
    const marked = this.mark.end();
    const kept = marked ? this.did.push(marked) : '';
    if (kept) this.onShown(kept);
    const held = this.did.end();
    if (held) this.onShown(held);
    const rest = this.block.end();
    this.speak(rest.said, true);
    this.reply += rest.shown;
    // the model's words only (the rizz gag's line is not theirs), the line put back in front at the end
    let text = this.reply.slice(this.lead.length).trim();
    let said = this.block.said;
    // a reply that came in one piece, not streamed: its block is taken out the same way
    if (!this.block.found && !text && end.text) {
      const whole = splitSay(new RizzMark().push(end.text));
      text = dropDid(whole.shown).trim();
      said = whole.said;
      this.speak(whole.said ? `${whole.said} ` : '', true);
    }
    // only a block (or one never closed): the screen shows what he said rather than nothing
    if (!text && this.block.said.trim()) text = this.block.said.trim();
    // no block at all: a short first sentence is said, else nothing (fallbackLine)
    if (this.speakTurn && !this.utterance && !this.block.found)
      this.speak(fallbackLine(text, this.speakLang !== 'en'), true);
    if (this.ownRizz) this.rizzOwn(text, said, true);
    text = `${this.lead}${text}`.trim();
    if (this.utterance) this.speaker.end(this.utterance);
    this.utterance = '';
    const estimated = end.tokensIn === null || end.tokensOut === null;
    const tokensIn = end.tokensIn ?? guessTokens(context.reduce((n, m) => n + m.text.length, 0) + 2000);
    const tokensOut = end.tokensOut ?? guessTokens(text.length);
    const price = ref ? this.brains.price(ref.provider, ref.model) : null;
    const cost =
      end.cost ??
      (price && !estimated
        ? priceOf(price, { in: tokensIn, out: tokensOut, cacheRead: end.cacheRead, cacheWrite: end.cacheWrite })
        : price && price.in === 0 && price.out === 0
          ? 0
          : null);
    this.conv += cost ?? 0;
    this.turns++;
    // from the first word when the words streamed, else the whole turn (a reply that came in one piece)
    let secs = (Date.now() - (this.firstDelta || this.sentAt)) / 1000;
    if (secs < 0.5) secs = (Date.now() - this.sentAt) / 1000;
    const stats: Stats = {
      in: tokensIn,
      out: tokensOut,
      cost: cost ?? 0,
      conv: this.conv,
      tps: secs > 0.05 ? Math.round(tokensOut / secs) : 0,
      ctx: end.ctx || tokensIn + tokensOut,
      window: end.window || (ref ? this.brains.window(ref.provider, ref.model) : 0),
      ...(cost === null ? { unpriced: true } : {}),
      ...(estimated ? { estimated: true } : {}),
    };
    const cmds: Cmd[] = this.approvals.cmds;
    // a reply of commands and no words is kept too: its rows come back with the history
    if (text || cmds.length)
      this.history.push({ role: 'bmo', text, at: this.now(), stats, cmds, ...(by ? { by } : {}) });
    this.active = this.now();
    this.persist();
    this.idle();
    this.broadcast({ type: 'done', text, stats, cmds, ...(by ? { by } : {}) });
    this.settle();
    this.touched();
  }
}
