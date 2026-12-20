// What every brain does for the conversation, whichever backend runs it: one turn in, the words and the tools
// as they come, the end with its numbers. The conversation never knows which backend it talks to.
import type { Message } from '../../../shared/protocol.ts';

// A picture of the message, base64
export type Picture = { mediaType: string; data: string };

export type Turn = {
  // the exchange: its question's at, which names it for forget()
  at: number;
  model: string;
  text: string;
  pictures: Picture[];
  // the system prompt, built for this brain (tools or not, skills)
  instructions: string;
  tools: boolean;
  fast: boolean;
  // the conversation went on with another brain: its earlier messages, as plain text with each exchange's action
  // log (action-log.ts), to start from
  carry: Message[] | null;
  signal: AbortSignal;
};

// tool: a call (id: the backend's call id, which its toolEnd names); toolEnd: its outcome, ok false when the tool
// failed or was refused, with the start of what it answered
export type TurnEvents = {
  delta(text: string): void;
  tool(name: string, input?: unknown, id?: string): void;
  toolEnd(id: string, ok: boolean, output: string): void;
};

// tokens: null when the server did not count them; cost: what the backend itself reported, else null (the
// conversation prices it); window: the model's context, 0 if unknown
export type TurnEnd = {
  text: string;
  tokensIn: number | null;
  tokensOut: number | null;
  // of tokensIn: read from or written to the provider's prompt cache (priced apart)
  cacheRead?: number;
  cacheWrite?: number;
  cost: number | null;
  window: number;
  // what the last request put in the context (its prompt and its reply), when tokensIn sums several (one per tool step)
  ctx?: number;
  // a problem the backend reported along with a reply
  warning?: string;
};

export interface Brain {
  run(turn: Turn, events: TurnEvents): Promise<TurnEnd>;
  // a new conversation: forget everything (resolves once nothing more is written to what the old one kept)
  reset(): void | Promise<void>;
  // the exchange asked at `at` was deleted: true once the brain no longer holds it, false if it cannot drop one
  forget(at: number): boolean;
  // what to save so a restart resumes the conversation
  snapshot(): unknown;
  close(): void;
  // the Island opened: start what the next turn needs (the claude process); closed: stop it between turns
  warm?(turn: Pick<Turn, 'model' | 'instructions' | 'fast'>): void;
  cool?(): void;
}

// Why a turn failed, in words for the user. kind: auth (key refused or missing), quota (429), down (nothing
// answers), server (5xx), model (unknown model), input (what was sent was refused), aborted (the user stopped it)
export type FailKind = 'auth' | 'quota' | 'down' | 'server' | 'model' | 'input' | 'aborted';
export class BrainError extends Error {
  readonly kind: FailKind;
  constructor(kind: FailKind, message: string) {
    super(message);
    this.kind = kind;
  }
}
