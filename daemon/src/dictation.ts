// Space held in the chat: record, stream the level and the mic warnings, then hand back the text for review, with
// the voice dictionary's words given to whisper and its replacements applied.
import type { Socket } from 'node:net';
import type { DictationEngine, ServerEvent } from '../../shared/protocol.ts';
import type { Dictionary } from './dictionary.ts';
import { dictationEngine, Mic, transcribe, type Warn } from './voice.ts';

export class Dictation {
  private readonly mic = new Mic();
  private lang = 'fr';
  private engine: DictationEngine = 'whisper';
  private warned: Warn = null;
  // the chat that started the recording
  private owner: Socket | null = null;
  private readonly broadcast: (ev: ServerEvent) => void;
  private readonly dictionary: Dictionary;

  constructor(broadcast: (ev: ServerEvent) => void, dictionary: Dictionary) {
    this.broadcast = broadcast;
    this.dictionary = dictionary;
  }

  handle(m: Record<string, unknown>, from: Socket): void {
    if (m.cancel) {
      this.mic.cancel();
      this.broadcast({ type: 'listen', on: false });
    } else if (m.on) this.start(m.lang, m.engine, from);
    else this.finish();
  }

  cancel(): void {
    this.mic.cancel();
  }

  // the chat that started the recording closed or went away: nothing will end it, the mic stops
  drop(from: Socket): void {
    if (!this.mic.on || from !== this.owner) return;
    this.mic.cancel();
    this.broadcast({ type: 'listen', on: false });
  }

  // a second start while recording (the chat lost track of the first one): the recording starts over
  private start(lang: unknown, engine: unknown, from: Socket): void {
    this.mic.cancel();
    this.owner = from;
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
        this.broadcast({ type: 'listen', on: false });
        this.broadcast({ type: 'error', message });
      },
    );
    this.broadcast({ type: 'listen', on: true });
  }

  private finish(): void {
    if (!this.mic.on) return;
    // read now: a new recording started before this one's end brings its own judge
    const judge = this.mic.judge;
    this.mic
      .stop()
      .then((pcm) => {
        this.broadcast({ type: 'listen', on: false });
        this.warn(judge.end());
        return transcribe(pcm, this.lang, this.dictionary.prompt(), this.engine);
      })
      .then(
        (text) => this.broadcast({ type: 'heard', text: text && this.dictionary.heard(text) }),
        (e) => this.broadcast({ type: 'error', message: e.message }),
      );
  }

  private warn(w: Warn): void {
    if (w === this.warned) return;
    this.warned = w;
    this.broadcast({ type: 'warn', warn: w });
  }
}
