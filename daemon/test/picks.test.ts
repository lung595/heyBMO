// What Settings › Local AI suggests on any PC: the catalogue (the shipped copy, GitHub's fetched once a day and kept,
// read strictly as a trust boundary), the memory each model takes against a card or the shared RAM, the speed estimated
// from the memory bandwidth, the fit and the best pick per PC, and this PC's own check with llama-bench after an install.
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseBench } from '../src/local/bench.ts';
import { BUNDLED, Catalogues, parseCatalogue } from '../src/local/catalogue.ts';
import { type Hardware, ramBandwidth } from '../src/local/hardware.ts';
import { LocalAI } from '../src/local/local.ts';
import { cardGBs, device, type Entry, estimate, needMiB, picks } from '../src/local/picks.ts';
import { CONTEXT } from '../src/local/runner.ts';

const tmp = () => mkdtemp(join(tmpdir(), 'bmo-picks-'));
const shipped = JSON.parse(await readFile(BUNDLED, 'utf8'));
const ENTRIES: Entry[] = parseCatalogue(shipped).entries;
const by = (id: string) => ENTRIES.find((e) => e.id.startsWith(id)) as Entry;

const DESKTOP: Hardware = {
  gpus: [{ vendor: 'nvidia', name: 'NVIDIA GeForce RTX 5080', vramMiB: 16303, shared: false }],
  ramMiB: 31597,
  ramGBs: 96,
  cores: 16,
  glibc: '2.44',
  vulkan: true,
  nvidia: { driver: 620, cap: 12 },
};
// the Framework 13 laptop: Arc B390 (Panther Lake) on 62 GB of LPDDR5X-7467, 128 bits
const LAPTOP: Hardware = {
  gpus: [{ vendor: 'intel', name: 'Intel GPU', vramMiB: 31800, shared: true }],
  ramMiB: 63600,
  ramGBs: 119,
  cores: 16,
  glibc: '2.42',
  vulkan: true,
  nvidia: null,
};
const best = (hw: Hardware, measured = {}) => picks(hw, ENTRIES, measured).find((p) => p.best)?.name;

test('the RAM bandwidth comes from the modules udev lists, a graphics card from its name or its memory', () => {
  const dimm = (n: number, extra = '') =>
    `MEMORY_DEVICE_${n}_DATA_WIDTH=64\nMEMORY_DEVICE_${n}_SPEED_MTS=6400\nMEMORY_DEVICE_${n}_CONFIGURED_SPEED_MTS=6000\n${extra}`;
  // two DDR5-6000 sticks (an empty slot says PRESENT=0 and nothing else)
  assert.equal(ramBandwidth(`MEMORY_DEVICE_0_PRESENT=0\n${dimm(1)}${dimm(3)}`), 96);
  // LPCAMM2 at 7467 MT/s on 128 bits (the laptop)
  assert.equal(
    ramBandwidth(
      'MEMORY_DEVICE_0_DATA_WIDTH=128\nMEMORY_DEVICE_0_SPEED_MTS=8533\nMEMORY_DEVICE_0_CONFIGURED_SPEED_MTS=7467',
    ),
    119,
  );
  assert.equal(ramBandwidth(''), 0);
  assert.equal(cardGBs('NVIDIA GeForce RTX 5080', 16303), 960);
  assert.equal(cardGBs('NVIDIA GeForce RTX 4060 Ti', 8188), 288);
  assert.equal(cardGBs('NVIDIA GeForce RTX 5060 Ti', 16311), 448);
  // a laptop's 4090 is not the desktop's: its memory's size says it
  assert.equal(cardGBs('NVIDIA GeForce RTX 4090 Laptop GPU', 16376), 576);
  assert.equal(cardGBs('AMD GPU', 8176), 287);
});

test("the memory a model takes is its GGUF, its KV cache and llama.cpp's buffers: as measured on the 5080", () => {
  const d = device(DESKTOP);
  // VRAM taken with 16k and one slot (nvidia-smi, 2026-12-13): within 7 %
  const measured: [string, number][] = [
    ['gemma-4-12b', 8150],
    ['Qwen3.5-9B', 7200],
    ['Ministral', 11400],
    ['Qwen3.5-4B', 4400],
    ['gemma-4-E4B', 4600],
    ['Qwen3.5-2B', 2700],
  ];
  for (const [id, mib] of measured) {
    // measured at 16k: the KV cache counted for the rest of the context (32k) taken back out
    const need = needMiB(by(id), d) - (by(id).kvMiB * (CONTEXT - 16384)) / 16384;
    assert.ok(Math.abs(need - mib) / mib < 0.07, `${id}: ${need} against ${mib}`);
  }
  // a shared GPU holds the weights a card leaves in RAM too
  assert.ok(needMiB(by('gemma-4-E4B'), device(LAPTOP)) > needMiB(by('gemma-4-E4B'), d) + 2000);
});

test('the speed scales with the memory bandwidth from the 5080 it was measured on', () => {
  const g = by('gemma-4-12b');
  assert.deepEqual(estimate(g, device(DESKTOP)), { tps: 90, coldMs: 1290 });
  const laptop = estimate(by('Qwen3.5-4B'), device(LAPTOP));
  // the Arc B390 laptop's Qwen 3.5 4B: 26-28 words a second at 8k of context in llama.cpp's PR #24406
  assert.ok(laptop.tps > 18 && laptop.tps < 32, String(laptop.tps));
  // the processor reads a prompt far slower than a card
  const cpu = device({ ...LAPTOP, gpus: [], vulkan: false });
  assert.equal(cpu.kind, 'cpu');
  assert.ok(estimate(g, cpu).coldMs > 60000);
});

test('the best pick per PC: Gemma 4 12B on 12-16 GB cards, Qwen 3.5 4B on the laptop or 8 GB, 2B on 8 GB of RAM', () => {
  assert.equal(best(DESKTOP), 'Gemma 4 12B');
  const card = (vramMiB: number, name = 'NVIDIA GeForce RTX 4070'): Hardware => ({
    ...DESKTOP,
    gpus: [{ ...DESKTOP.gpus[0], name, vramMiB }],
  });
  assert.equal(best(card(12282)), 'Gemma 4 12B');
  assert.equal(best(card(8188, 'NVIDIA GeForce RTX 4060')), 'Qwen 3.5 4B');
  // the laptop: the 62 GB hold any of them; the bandwidth says which answer fast enough
  const lap = picks(LAPTOP, ENTRIES);
  assert.equal(best(LAPTOP), 'Qwen 3.5 4B');
  assert.ok(lap.every((p) => p.why !== 'memory'));
  assert.equal(lap.find((p) => p.name === 'Gemma 4 12B')?.why, 'slow');
  // the laptop's own check of Qwen 3.5 4B keeps it; a warmer run within a quarter too
  assert.equal(best(LAPTOP, { 'Qwen3.5-4B-Q4_K_M': { tps: 20.2, coldMs: 7503 } }), 'Qwen 3.5 4B');
  assert.equal(best(LAPTOP, { 'Qwen3.5-4B-Q4_K_M': { tps: 18.7, coldMs: 8534 } }), 'Qwen 3.5 4B');
  assert.equal(
    picks(LAPTOP, ENTRIES, { 'gemma-4-12b-it-qat-q4_0': { tps: 8, coldMs: 18100 } }).find((p) =>
      p.id.startsWith('gemma-4-12b'),
    )?.why,
    'slow',
  );
  // its own check moves it: measured fast enough, Gemma 4 12B wins there
  assert.equal(best(LAPTOP, { 'gemma-4-12b-it-qat-q4_0': { tps: 14, coldMs: 6000 } }), 'Gemma 4 12B');
  assert.equal(picks(LAPTOP, ENTRIES, { 'Qwen3.5-4B-Q4_K_M': { tps: 30, coldMs: 3000 } })[3].measured, true);
  // 8 GB of RAM, a small iGPU: only the 2B holds
  const small: Hardware = { ...LAPTOP, ramMiB: 7800, ramGBs: 68 };
  assert.equal(best(small), 'Qwen 3.5 2B');
  // no GPU at all: nothing is fast enough, the quickest that holds is still offered
  const cpu = picks({ ...small, gpus: [], vulkan: false, ramMiB: 15800 }, ENTRIES);
  assert.ok(cpu.every((p) => !p.fits));
  assert.equal(cpu.find((p) => p.best)?.name, 'Qwen 3.5 2B');
  // suggested as the small model with a local brain, never downloaded on its own
  assert.deepEqual(
    picks(DESKTOP, ENTRIES)
      .filter((p) => p.router)
      .map((p) => p.id),
    ['Qwen3.5-4B-Q4_K_M'],
  );
});

test('a catalogue from the network is read strictly: one thing out of place drops it all', () => {
  assert.equal(parseCatalogue(shipped).entries.length, 6);
  const bad = (change: (m: Record<string, unknown>) => void, why: RegExp) => {
    const c = structuredClone(shipped);
    change(c.models[1]);
    assert.throws(() => parseCatalogue(c), why);
  };
  bad((m) => (m.ref = 'https://evil.example/x.gguf'), /GGUF ref/);
  bad((m) => (m.ref = 'someone/not-a-quantized-repo'), /GGUF ref/);
  bad((m) => (m.ref = 'a/b-GGUF:Q4:x'), /GGUF ref/);
  bad((m) => (m.sha256 = 'abc'), /sha256/);
  bad((m) => (m.name = '<img src=x>'), /plain text/);
  bad((m) => (m.about = 'x'.repeat(161)), /plain text/);
  bad((m) => (m.bytes = 1e12), /size/);
  bad((m) => (m.tools = 17), /tools/);
  bad((m) => (m.french = 2.5), /French/);
  bad((m) => (m.id = '..'), /id/);
  bad((m) => (m.id = shipped.models[0].id), /repeated/);
  bad((m) => (m.run = 'rm -rf ~'), /unknown field/);
  assert.throws(() => parseCatalogue({ ...shipped, version: 2 }), /version 1/);
  assert.throws(() => parseCatalogue({ ...shipped, models: [] }), /1 to 40/);
  assert.throws(() => parseCatalogue(null), /version 1/);
});

test("GitHub's catalogue is fetched once a day and kept; offline or wrong, the shipped one answers", async () => {
  const dir = await tmp();
  let body: unknown = { ...shipped, date: '2099-01-01', models: shipped.models.slice(0, 2) };
  let asked = 0;
  const server = createServer((_req, res) => {
    asked++;
    res.writeHead(body ? 200 : 500, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const before = process.env.BMO_CATALOGUE_URL;
  process.env.BMO_CATALOGUE_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}/c.json`;
  try {
    const file = join(dir, 'catalogue.json');
    const a = new Catalogues(file);
    assert.equal((await a.get()).source, 'bundled');
    await a.refresh();
    const got = await a.get();
    assert.equal(got.source, 'online');
    assert.equal(got.entries.length, 2);
    assert.equal(got.date, '2099-01-01');
    // not again the same day
    await a.refresh();
    assert.equal(asked, 1);
    // kept: a daemon that starts offline reads it
    body = null;
    const b = new Catalogues(file);
    assert.equal((await b.get()).entries.length, 2);
    await b.refresh();
    assert.equal(asked, 1);
    // asked again, the server fails: what is kept stays
    await b.refresh(true);
    assert.equal(asked, 2);
    assert.equal((await b.get()).entries.length, 2);
    // a catalogue out of place is never kept nor used
    body = { ...shipped, date: '2099-02-01', models: [{ ...shipped.models[0], ref: 'https://x.y/z.gguf' }] };
    await b.refresh(true);
    assert.equal((await b.get()).date, '2099-01-01');
    assert.equal(JSON.parse(await readFile(file, 'utf8')).body.date, '2099-01-01');
    // a cached list older than the plugin's own gives way to it
    await writeFile(file, JSON.stringify({ checked: Date.now(), body: { ...shipped, date: '2000-01-01' } }));
    const c = await new Catalogues(file).get();
    assert.equal(c.source, 'bundled');
    assert.equal(c.entries.length, 6);
    // nothing at the address: the shipped copy
    process.env.BMO_CATALOGUE_URL = 'http://127.0.0.1:9/none';
    const off = new Catalogues(join(dir, 'other.json'));
    await off.refresh();
    assert.equal((await off.get()).source, 'bundled');
  } finally {
    process.env.BMO_CATALOGUE_URL = before;
    server.close();
  }
});

// the Arc B390 laptop's own check of Qwen 3.5 4B (llama-bench b12977, Vulkan, 2026-12-14), cut to the fields read
test("llama-bench's JSON gives the words a second and the cold prompt's first word", () => {
  const out = `ggml_vulkan: Found 1 Vulkan devices
[
  {"gpu_info": "Intel(R) Arc(tm) B390 (PTL)", "model_type": "qwen35 4B Q4_K - Medium", "n_prompt": 6500, "n_gen": 0, "n_depth": 0, "avg_ts": 866.334097},
  {"gpu_info": "Intel(R) Arc(tm) B390 (PTL)", "model_type": "qwen35 4B Q4_K - Medium", "n_prompt": 0, "n_gen": 32, "n_depth": 0, "avg_ts": 20.170778}
]`;
  assert.deepEqual(parseBench(out), { tps: 20.2, coldMs: 7503 });
  assert.equal(parseBench('error: failed to load model'), null);
  assert.equal(parseBench('[{"n_prompt": 1024, "n_gen": 0, "avg_ts": 0}]'), null);
});

test("an installed model's own check runs llama-bench once no reply runs, and its numbers replace the estimate", async () => {
  const dir = await tmp();
  const engineDir = join(dir, 'engine', 'b100-vulkan');
  await mkdir(engineDir, { recursive: true });
  // a fake llama-bench: it logs its arguments and answers as the real one does
  await writeFile(
    join(engineDir, 'llama-bench'),
    `#!/bin/sh\necho "$@" >> "$(dirname "$0")/bench.log"\necho '[{"n_prompt":6500,"n_gen":0,"avg_ts":1300},{"n_prompt":0,"n_gen":32,"avg_ts":31.2}]'\n`,
  );
  await chmod(join(engineDir, 'llama-bench'), 0o755);
  await writeFile(
    join(dir, 'engine.json'),
    JSON.stringify({ build: 'b100', version: 'v1', backend: 'vulkan', dir: engineDir, devices: [], at: 0 }),
  );
  const id = 'Qwen3.5-4B-Q4_K_M';
  await mkdir(join(dir, 'models', id), { recursive: true });
  await writeFile(join(dir, 'models', id, `${id}.gguf`), 'GGUF');
  await writeFile(join(dir, 'models', id, 'mmproj-Qwen3.5-4B-Q8_0.gguf'), 'GGUF');
  await writeFile(join(dir, 'models', id, 'model.json'), '{"repo":"ggml-org/Qwen3.5-4B-GGUF"}');
  let busy = true;
  const l = new LocalAI({ memory: () => ({ keep: 'onUse', idleMin: 5 }), setMemory: () => {}, inUse: () => [], dir });
  l.busy = () => busy;
  try {
    await l.load(LAPTOP);
    const kinds: string[] = [];
    l.emit = (ev) => {
      if (ev.type === 'local' && ev.local.job) kinds.push(ev.local.job.kind);
    };
    const check = l.handle({ action: 'check', model: id });
    // a reply runs: it waits
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(await readFile(join(engineDir, 'bench.log'), 'utf8').catch(() => ''), '');
    busy = false;
    await check;
    const args = (await readFile(join(engineDir, 'bench.log'), 'utf8')).trim();
    assert.match(args, new RegExp(`-m ${join(dir, 'models', id, id)}\\.gguf -p 6500 -n 32 -r 1`));
    assert.ok(kinds.includes('check'));
    const st = await l.state();
    const pick = st.picks.find((p) => p.id === id);
    assert.equal(pick?.measured, true);
    assert.equal(pick?.tps, 31.2);
    assert.equal(pick?.coldMs, 5000);
    assert.deepEqual(st.models.find((m) => m.id === id)?.speed, { tps: 31.2, coldMs: 5000 });
    assert.equal(st.catalogue?.source, 'bundled');
    assert.ok((st.disk.free ?? 0) > 0);
    // kept for this build only: another engine is measured anew
    const kept = JSON.parse(await readFile(join(dir, 'bench.json'), 'utf8'));
    assert.equal(kept[id].build, 'b100');
  } finally {
    l.close();
  }
});
