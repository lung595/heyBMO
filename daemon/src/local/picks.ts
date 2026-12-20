// The models Settings › Local AI suggests (catalogue.ts: data/local-models.json), and for each one what this PC makes
// of it. Quality is ours and the same on every PC: tool calls right out of 16 and French from 1 to 5, measured with
// BMO's own prompt and tools. Memory is computed: the GGUF, its KV cache for the context (runner.ts) and one slot, and
// llama.cpp's buffers, against a card's own memory or, on a shared GPU or the processor, the RAM it may take. Speed is
// estimated from the memory bandwidth (words come at the speed weights are read) scaled from the RTX 5080 the
// catalogue was measured on, and replaced by this PC's own check (bench.ts) once a model is installed.
import type { Hardware } from './hardware.ts';
import { CONTEXT } from './runner.ts';

export type Entry = {
  id: string;
  // what models.ts pulls ("owner/repo" or "owner/repo:QUANT")
  ref: string;
  // the weights file Hugging Face publishes, checked before a download
  sha256: string;
  name: string;
  about: string;
  // the download (weights and vision projector), the KV cache at 16k with one slot (as measured; scaled to CONTEXT),
  // the weights kept in RAM
  bytes: number;
  kvMiB: number;
  cpuMiB: number;
  vision: boolean;
  tools: number;
  french: number;
  // on the RTX 5080: the first word with a cold 6-7k-token prompt, the words a second
  coldMs: number;
  tps: number;
  license: string;
  router?: boolean;
};
// a model's own speed on this PC (bench.ts)
export type Speed = { tps: number; coldMs: number };
// needMiB: what it takes here; tps, coldMs: this PC's, measured (measured) or estimated; why: '' when it fits, else
// 'memory' or 'slow'; best: the one to take
export type Pick = Omit<Entry, 'sha256' | 'kvMiB' | 'cpuMiB'> & {
  needMiB: number;
  measured: boolean;
  fits: boolean;
  why: '' | 'memory' | 'slow';
  best: boolean;
};

const MiB = 2 ** 20;
// llama.cpp's compute buffers and the vision encoder's: 600-1150 MiB measured on the RTX 5080 with the catalogue's six
const BUFFERS = 700;
// the card's memory the desktop and BMO's voice keep
const CARD_KEEP = 2500;
// where the catalogue's speeds were measured
const REF_GBS = 960;
// fast enough: words at least at a reading pace, and the first word of a cold prompt (as the Island opens) soon
export const MIN_TPS = 10;
export const MAX_COLD_MS = 8000;
// a PC's own measure varies by a quarter from run to run on a laptop (busy, warm: Qwen 3.5 4B's first word took 5.1 to
// 8.5 s on the Arc B390): a model measured here keeps that margin, so its fit does not flip on one warm run
const SLACK = 1.25;

// Memory bandwidth in GB/s of desktop graphics cards, matched by name: llmfit's table (github.com/AlexsJones/llmfit,
// MIT, llmfit-core/src/hardware.rs), with Intel's cards from their spec sheets. A laptop's card has a narrower bus
// than its desktop namesake: it is not matched, and goes by its memory's size.
const CARDS: [RegExp, number][] = [
  [/5090/, 1792],
  [/4090/, 1008],
  [/5080/, 960],
  [/7900 XTX/i, 960],
  [/3090/, 936],
  [/5070 Ti/i, 896],
  [/3080/, 760],
  [/4080 Super/i, 736],
  [/4080/, 717],
  [/5070/, 672],
  [/9070|7800 XT/i, 624],
  [/A770/i, 560],
  [/4070/, 504],
  [/B580/i, 456],
  [/5060 Ti|3070|2080/i, 448],
  [/3060/, 360],
  [/7600|4060 Ti/i, 288],
  [/4060/, 272],
  [/8060S|8050S|Ryzen AI Max/i, 256],
];

export function cardGBs(name: string, vramMiB: number): number {
  if (!/laptop|mobile|max-q/i.test(name)) for (const [re, gbs] of CARDS) if (re.test(name)) return gbs;
  return Math.min(1000, Math.max(150, Math.round((vramMiB / 1024) * 36)));
}

// What runs the model here: the biggest card of its own, else a shared GPU (an iGPU, with Vulkan), else the processor
export type Device = { kind: 'cuda' | 'gpu' | 'shared' | 'cpu'; name: string; gbs: number; budgetMiB: number };

// How each kind keeps up with the RTX 5080's CUDA for the bandwidth it has: words (tg) and the prompt (pp, which
// needs compute more than bandwidth). shared: the Arc B390 laptop (Vulkan, LPDDR5X-7467, 119 GB/s), measured on 14
// December 2026 with BMO's 6500-token prompt: Qwen 3.5 4B kept up at 0.85-1.1 (words) and 0.6-0.9 (prompt), Gemma 4 12B
// at 0.75-0.9 and 0.6-0.7; llama.cpp's PR #24406 has the B390's Qwen 3.5 4B at 27.8 words a second. gpu: llama.cpp's
// Vulkan boards; cpu: its CPU boards and an 8-core Zen 5.
const KEEP_UP: Record<Device['kind'], { tg: number; pp: number }> = {
  cuda: { tg: 1, pp: 1 },
  gpu: { tg: 0.9, pp: 0.5 },
  shared: { tg: 1, pp: 0.8 },
  cpu: { tg: 0.8, pp: 0.1 },
};

export function device(hw: Hardware): Device {
  const card = [...hw.gpus].filter((g) => !g.shared).sort((a, b) => b.vramMiB - a.vramMiB)[0];
  if (card)
    return {
      kind: card.vendor === 'nvidia' && hw.nvidia ? 'cuda' : 'gpu',
      name: card.name,
      gbs: cardGBs(card.name, card.vramMiB),
      budgetMiB: card.vramMiB - CARD_KEEP,
    };
  // the RAM less what the system, the apps and BMO's voice keep: a third, 4 GiB at least. Mesa gives an Intel iGPU
  // 3/4 of it and the kernel an AMD one half by default (ttm.pages_limit): Vulkan on AMD spills past it, slower.
  const shared = hw.vulkan && hw.gpus.some((g) => g.shared);
  return {
    kind: shared ? 'shared' : 'cpu',
    name: shared ? (hw.gpus.find((g) => g.shared)?.name ?? 'GPU') : 'CPU',
    gbs: hw.ramGBs || 60,
    budgetMiB: Math.round(hw.ramMiB - Math.max(4096, hw.ramMiB * 0.35)),
  };
}

// What a model takes in the device's memory: a card leaves the RAM-kept weights out
export function needMiB(e: Entry, d: Device): number {
  const card = d.kind === 'cuda' || d.kind === 'gpu';
  return Math.round(e.bytes / MiB - (card ? e.cpuMiB : 0) + (e.kvMiB * CONTEXT) / 16384 + BUFFERS);
}

export function estimate(e: Entry, d: Device): Speed {
  const k = KEEP_UP[d.kind];
  const r = d.gbs / REF_GBS;
  return { tps: Math.round(e.tps * r * k.tg * 10) / 10, coldMs: Math.round(e.coldMs / (r * k.pp)) };
}

// Every entry with what it takes here, its speed (this PC's own when measured), whether it fits, and the best one:
// the most tools right, then French, then speed, among those that fit; when none is fast enough (an old processor),
// the quickest one that fits in memory, so the page still has one to offer
export function picks(hw: Hardware, entries: Entry[], measured: Record<string, Speed> = {}): Pick[] {
  const d = device(hw);
  const rows = entries.map((full) => {
    const { sha256, kvMiB, cpuMiB, ...e } = full;
    const need = needMiB(full, d);
    const own = measured[e.id];
    const s = own ?? estimate(full, d);
    const k = own ? SLACK : 1;
    const why: Pick['why'] =
      need > d.budgetMiB ? 'memory' : s.tps * k < MIN_TPS || s.coldMs > MAX_COLD_MS * k ? 'slow' : '';
    return { ...e, tps: s.tps, coldMs: s.coldMs, needMiB: need, measured: !!own, fits: !why, why, best: false };
  });
  const score = (p: Pick) => p.tools * 2 + p.french;
  const best =
    rows.filter((p) => p.fits).sort((a, b) => score(b) - score(a) || b.tps - a.tps)[0] ??
    rows.filter((p) => p.why !== 'memory').sort((a, b) => b.tps - a.tps)[0];
  if (best) best.best = true;
  return rows;
}
