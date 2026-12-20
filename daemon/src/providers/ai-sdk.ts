// A brain on the Vercel AI SDK: Anthropic, OpenAI, OpenRouter and the OpenAI-compatible servers on the PC. The
// daemon keeps the conversation's messages itself (tool calls included), by exchange so a deleted one can go,
// and saves them, pictures left out, so a restart goes on like the CLI's --resume. The tools are bmo-pc's,
// through the MCP client (pc-tools.ts).
import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { isStepCount, type LanguageModel, type ModelMessage, streamText, type ToolSet } from 'ai';
import type { Message, ProviderId, ToolUse } from '../../../shared/protocol.ts';
import { actionLog, inputOf, isErrorResult, resultText } from '../action-log.ts';
import { CONTEXT } from '../local/runner.ts';
import { explain } from './errors.ts';
import type { ProviderDef } from './registry.ts';
import { type Brain, BrainError, type Turn, type TurnEnd, type TurnEvents } from './types.ts';

// The chat-completions endpoint for OpenAI too: every GPT chat model has it, and it is the format every
// local server speaks
export function languageModel(p: ProviderId, model: string, key: string, url: string): LanguageModel {
  const baseURL = url.replace(/\/+$/, '');
  if (p === 'anthropic') return createAnthropic({ apiKey: key, baseURL })(model);
  if (p === 'openai') return createOpenAI({ apiKey: key, baseURL }).chat(model);
  return createOpenAICompatible({
    name: p,
    baseURL,
    includeUsage: true,
    ...(key ? { apiKey: key } : {}),
    ...(p === 'openrouter'
      ? { headers: { 'HTTP-Referer': 'https://github.com/lung595/heyBMO', 'X-Title': 'heyBMO' } }
      : {}),
  })(model);
}

// One exchange: its question's at (0 for messages of an older file) and its messages, tool calls included
export type Exchange = { at: number; messages: ModelMessage[] };
export type AiSaved = { exchanges: Exchange[] };
export type Endpoint = { key: string; url: string };

// Steps of one turn (a step: the model speaks or calls tools); enough for a few rounds of tools
const MAX_STEPS = 25;
// Messages kept: older ones go, cut where a user message starts so no tool result loses its call
const KEEP = 120;
// What a saved tool result keeps
const SAVED_OUT = 4000;

// The earlier conversation as plain text messages, for a brain that did not see it (the replies carry their
// action log in their text: tool calls of another backend cannot be replayed as calls)
export function plainMessages(carry: Message[]): ModelMessage[] {
  return carry
    .filter((m) => m.text.trim())
    .map((m) => (m.role === 'user' ? { role: 'user', content: m.text } : { role: 'assistant', content: m.text }));
}

// The earlier conversation by exchange: each question with the replies after it
function plainExchanges(carry: Message[]): Exchange[] {
  const out: Exchange[] = [];
  for (const m of carry) {
    if (m.role === 'user' || !out.length) out.push({ at: m.role === 'user' ? m.at : 0, messages: [] });
    out[out.length - 1].messages.push(...plainMessages([m]));
  }
  return out.filter((x) => x.messages.length);
}

// What the local AI's history may take, in characters: its context less the prompt and tools (about 9k tokens) and
// room for the turn and its tool results (8k: a result keeps up to 20,000 characters), at 2.5 characters a token
// (French, tool JSON, paths and numbers)
const LOCAL_CHARS = Math.round((CONTEXT - 17408) * 2.5);
const sizeOf = (x: Exchange) => JSON.stringify(x.messages).length;

// The oldest exchanges go first, whole, so no tool result loses its call: past KEEP messages, or past chars
export function trim(exchanges: Exchange[], chars = Number.POSITIVE_INFINITY): Exchange[] {
  let n = exchanges.reduce((k, x) => k + x.messages.length, 0);
  let size = Number.isFinite(chars) ? exchanges.reduce((k, x) => k + sizeOf(x), 0) : 0;
  let i = 0;
  while ((n > KEEP || size > chars) && i < exchanges.length - 1) {
    n -= exchanges[i].messages.length;
    if (Number.isFinite(chars)) size -= sizeOf(exchanges[i]);
    i++;
  }
  return exchanges.slice(i);
}

// A file of before the exchanges: its messages, cut where each question starts
function fromSaved(saved: Partial<AiSaved & { messages: ModelMessage[] }> | null | undefined): Exchange[] {
  if (Array.isArray(saved?.exchanges))
    return saved.exchanges
      .filter((x) => x && Array.isArray(x.messages))
      .map((x) => ({ at: Number(x.at) || 0, messages: x.messages }));
  if (!Array.isArray(saved?.messages)) return [];
  const out: Exchange[] = [];
  for (const m of saved.messages) {
    if (m.role === 'user' || !out.length) out.push({ at: 0, messages: [] });
    out[out.length - 1].messages.push(m);
  }
  return out;
}

// For the file: pictures (sent, or a tool's screenshot) become a word, long tool results their end
function forDisk(m: ModelMessage): ModelMessage {
  if (m.role === 'user' && Array.isArray(m.content))
    return {
      ...m,
      content: m.content.map((p) => (p.type === 'text' ? p : { type: 'text' as const, text: '[picture]' })),
    };
  if (m.role === 'tool')
    return {
      ...m,
      content: m.content.map((p) => {
        if (p.type !== 'tool-result') return p;
        let o = p.output;
        if (o.type === 'content')
          o = {
            ...o,
            value: o.value.map((v) => (v.type === 'text' ? v : { type: 'text' as const, text: '[picture]' })),
          };
        if ((o.type === 'text' || o.type === 'error-text') && o.value.length > SAVED_OUT)
          return { ...p, output: { ...o, value: o.value.slice(-SAVED_OUT) } };
        if (o.type === 'content' || o.type === 'json' || o.type === 'error-json') {
          const s = JSON.stringify(o.value);
          if (s.length > SAVED_OUT) return { ...p, output: { type: 'text' as const, value: s.slice(-SAVED_OUT) } };
        }
        return { ...p, output: o };
      }),
    };
  return m;
}

export class AiSdkBrain implements Brain {
  private exchanges: Exchange[];
  private readonly def: ProviderDef;
  private readonly endpoint: () => Promise<Endpoint>;
  private readonly tools: () => Promise<ToolSet>;

  constructor(
    def: ProviderDef,
    deps: { endpoint: () => Promise<Endpoint>; tools: () => Promise<ToolSet> },
    saved?: Partial<AiSaved & { messages: ModelMessage[] }> | null,
  ) {
    this.def = def;
    this.endpoint = deps.endpoint;
    this.tools = deps.tools;
    this.exchanges = trim(fromSaved(saved), this.chars());
  }

  // The Island opened (Hub.warm): the built-in local AI reads the prompt, the tools and the conversation so far into
  // its server's cache now, so the first message waits only for its own words (one word asked, dropped, no tool run)
  warm(turn: Pick<Turn, 'model' | 'instructions' | 'fast'>): void {
    if (!this.def.managed) return;
    (async () => {
      const { key, url } = await this.endpoint();
      const tools = await this.tools().catch(() => undefined);
      const r = streamText({
        model: languageModel(this.def.id, turn.model, key, url),
        instructions: turn.instructions,
        messages: [...this.exchanges.flatMap((x) => x.messages), { role: 'user', content: '.' }],
        ...(tools
          ? { tools: Object.fromEntries(Object.entries(tools).map(([k, t]) => [k, { ...t, execute: undefined }])) }
          : {}),
        maxOutputTokens: 1,
        maxRetries: 0,
        onError: () => {},
      });
      for await (const _ of r.stream);
    })().catch(() => {});
  }

  async run(turn: Turn, events: TurnEvents): Promise<TurnEnd> {
    const { key, url } = await this.endpoint();
    const name = this.def.name;
    if (this.def.needsKey && !key) throw new BrainError('auth', `No ${name} key yet. Add it in Settings › Provider.`);
    if (!url) throw new BrainError('down', `Set the ${name} server URL in Settings › Provider.`);
    if (turn.carry) this.exchanges = trim(plainExchanges(turn.carry), this.chars());
    const user: ModelMessage = turn.pictures.length
      ? {
          role: 'user',
          content: [
            ...turn.pictures.map((p) => ({ type: 'file' as const, mediaType: p.mediaType, data: p.data })),
            { type: 'text' as const, text: turn.text || 'Look.' },
          ],
        }
      : { role: 'user', content: turn.text };
    let tools: ToolSet | undefined;
    if (turn.tools)
      try {
        tools = await this.tools();
      } catch {
        // no hands this time; the reply still comes
      }
    let text = '';
    // this turn's calls, for an aborted turn whose messages the SDK does not give
    const did = new Map<string, ToolUse>();
    let aborted = false;
    let failed: unknown = null;
    let usage: { in?: number; out?: number; cacheRead?: number; cacheWrite?: number } = {};
    // the last step's prompt and reply: what the context holds (usage sums every step's)
    let ctx = 0;
    const result = streamText({
      model: languageModel(this.def.id, turn.model, key, url),
      instructions: turn.instructions,
      messages: [...this.exchanges.flatMap((x) => x.messages), user],
      ...(tools ? { tools, stopWhen: isStepCount(MAX_STEPS) } : {}),
      abortSignal: turn.signal,
      maxRetries: 1,
      // read from the stream below; the SDK's own logging would put the request (the chat) in the daemon's log
      onError: () => {},
      ...(turn.fast && this.def.kind === 'api' ? { reasoning: 'low' as const } : {}),
      // Anthropic's automatic cache: the tools, the prompt and the conversation so far are read back from the
      // cache at the next turn (a tenth of the price, a quicker first word); the time is in the message, not
      // the prompt, so the prefix stays the same
      ...(this.def.id === 'anthropic'
        ? { providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } } }
        : {}),
    });
    try {
      for await (const part of result.stream) {
        if (part.type === 'text-delta') {
          text += part.text;
          events.delta(part.text);
        } else if (part.type === 'tool-call') {
          did.set(part.toolCallId, { name: part.toolName, input: inputOf(part.input) });
          events.tool(part.toolName, part.input, part.toolCallId);
        } else if (part.type === 'tool-result') {
          if (part.preliminary) continue;
          const ok = !isErrorResult(part.output);
          Object.assign(did.get(part.toolCallId) ?? {}, { ok, result: resultText(part.output) });
          events.toolEnd(part.toolCallId, ok, resultText(part.output));
        } else if (part.type === 'tool-error') {
          Object.assign(did.get(part.toolCallId) ?? {}, { ok: false, result: resultText(String(part.error)) });
          events.toolEnd(part.toolCallId, false, resultText(String(part.error)));
        } else if (part.type === 'error') {
          failed = part.error;
          break;
        } else if (part.type === 'abort') aborted = true;
        else if (part.type === 'finish-step') ctx = (part.usage.inputTokens ?? 0) + (part.usage.outputTokens ?? 0);
        else if (part.type === 'finish') {
          const u = part.totalUsage;
          usage = {
            in: u.inputTokens,
            out: u.outputTokens,
            cacheRead: u.inputTokenDetails?.cacheReadTokens,
            cacheWrite: u.inputTokenDetails?.cacheWriteTokens,
          };
        }
      }
    } catch (e) {
      failed = e;
    }
    if (turn.signal.aborted) aborted = true;
    if (failed && !aborted) throw explain(failed, this.def, { url, model: turn.model, key });
    // the words with what was done, when the SDK cannot give the turn's messages (tool calls included)
    const said = [text, actionLog({ role: 'user', text: '', at: 0, did: [...did.values()] })]
      .filter(Boolean)
      .join('\n');
    const plain: ModelMessage[] = said ? [{ role: 'assistant', content: said }] : [];
    if (aborted) {
      this.keep(turn.at, [user, ...plain]);
      return { text, tokensIn: null, tokensOut: null, cost: null, window: 0 };
    }
    // every step's messages, tool calls and results included (result.response holds the last step's only)
    const messages = await Promise.resolve(result.responseMessages).catch(() => null);
    this.keep(turn.at, [user, ...(messages?.length ? messages : plain)]);
    return {
      text,
      tokensIn: usage.in ?? null,
      tokensOut: usage.out ?? null,
      cacheRead: usage.cacheRead,
      cacheWrite: usage.cacheWrite,
      cost: null,
      window: 0,
      ...(ctx ? { ctx } : {}),
    };
  }

  reset(): void {
    this.exchanges = [];
  }

  forget(at: number): boolean {
    this.exchanges = this.exchanges.filter((x) => x.at !== at);
    return true;
  }

  snapshot(): AiSaved {
    return { exchanges: this.exchanges.map((x) => ({ at: x.at, messages: x.messages.map(forDisk) })) };
  }

  private keep(at: number, messages: ModelMessage[]): void {
    this.exchanges = trim([...this.exchanges, { at, messages }], this.chars());
  }

  // the built-in local AI's small context bounds its history; a provider's own is large enough for KEEP messages
  private chars(): number {
    return this.def.managed ? LOCAL_CHARS : Number.POSITIVE_INFINITY;
  }

  close(): void {}
}
