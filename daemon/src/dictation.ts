// Space held in the chat: record, stream the level and the mic warnings, then hand back the text for review, with
// the voice dictionary's words given to whisper and its replacements applied. A voice key's recording (to: bmo or
// cursor) skips the review: its words go to BMO or are pasted where the cursor is (deliver), then said as heard.
import type { Socket } from 'node:net';
import { type DictationEngine, type ServerEvent, VOICE_TOS, type VoiceTo } from '../../shared/protocol.ts';
import type { Dictionary } from './dictionary.ts';
import { dictationEngine, Mic, transcribe, type Warn } from './voice.ts';

export class Dictation {
  private readonly mic = new Mic();
  private lang = 'fr';
  private engine: DictationEngine = 'whisper';
  private warned: Warn = null;
  // the chat that started the recording
  private owner: Socket | null = null;
  // a voice key's, else the chat's field
  private to: VoiceTo | null = null;
  private readonly broadcast: (ev: ServerEvent) => void;
  private readonly dictionary: Dictionary;
  // a voice key's words: to BMO or pasted; resolves '' when done, else why not
  private readonly deliver: (to: VoiceTo, text: string) => Promise<string>;

  constructor(
    broadcast: (ev: ServerEvent) => void,
    dictionary: Dictionary,
    deliver: (to: VoiceTo, text: string) => Promise<string>,
  ) {
    this.broadcast = broadcast;
    this.dictionary = dictionary;
    this.deliver = deliver;
  }

  private listen(on: boolean): void {
    this.broadcast({ type: 'listen', on, ...(this.to && { to: this.to }) });
  }

  handle(m: Record<string, unknown>, from: Socket): void {
    if (m.cancel) {
      this.mic.cancel();
      this.listen(false);
    } else if (m.on) this.start(m.lang, m.engine, m.to, from);
    else this.finish();
  }

  // chat: only the chat's own recording (a voice key's has no chat to end it, its key does)
  cancel(chat = false): void {
    if (!chat || !this.to) this.mic.cancel();
  }

  // the chat that started the recording closed or went away: nothing will end it, the mic stops
  drop(from: Socket): void {
    if (!this.mic.on || from !== this.owner) return;
    this.mic.cancel();
    this.listen(false);
  }

  // a second start while recording (the chat lost track of the first one): the recording starts over
  private start(lang: unknown, engine: unknown, to: unknown, from: Socket): void {
    this.mic.cancel();
    this.owner = from;
    this.to = (VOICE_TOS as readonly unknown[]).includes(to) ? (to as VoiceTo) : null;
    if (typeof lang === 'string') this.lang = lang;
    this.engine = dictationEngine(engine);
    this.warned = null;
    this.broadcast({ type: 'warn', warn: null });
    this.mic.start(
      (l, w) => {
        this.broadcast({ type: 'level', rms: +l.rms.toFixed(4), peak: +l.peak.toFixed(4) });
        this.warn(w);
      },
      (message) => {
        this.listen(false);
        this.broadcast({ type: 'error', message });
      },
    );
    this.listen(true);
  }

  private finish(): void {
    if (!this.mic.on) return;
    // read now: a new recording started before this one's end brings its own judge
    const judge = this.mic.judge;
    const to = this.to;
    this.mic
      .stop()
      .then((pcm) => {
        this.broadcast({ type: 'listen', on: false, ...(to && { to }) });
        this.warn(judge.end());
        return transcribe(pcm, this.lang, this.dictionary.prompt(), this.engine);
      })
      .then(async (heard) => {
        const text = heard && this.dictionary.heard(heard);
        if (!to) return this.broadcast({ type: 'heard', text });
        // silence: nothing to give
        const error = text ? await this.deliver(to, text) : '';
        this.broadcast({ type: 'heard', text, to, ...(error && { error }) });
      })
      .catch((e) =>
        this.broadcast(to ? { type: 'heard', text: '', to, error: e.message } : { type: 'error', message: e.message }),
      );
  }

  private warn(w: Warn): void {
    if (w === this.warned) return;
    this.warned = w;
    this.broadcast({ type: 'warn', warn: w });
  }
}
