// VoxCPM2's worker (speech-voxcpm2.py), the real one, on the PC's python with a fake model, a fake Piper and stand-ins
// for the libraries its venv brings: what the model is asked, the chunks and their phonemes, a cancel mid-sentence, a slow
// load, and when a sentence fails or voice.json is wrong, the light voice for English and silence for French. It needs numpy: skipped without.
import assert from 'node:assert/strict';
import { type ChildProcessByStdio, execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { test } from 'node:test';

const SRC = join(import.meta.dirname, '../src');
const skip = spawnSync('python3', ['-c', 'import numpy']).status === 0 ? false : 'no numpy here';
const dir = await mkdtemp(join(tmpdir(), 'bmo-voxcpm2-'));
const put = async (f: string, s: string) => {
  await mkdir(dirname(join(dir, f)), { recursive: true });
  await writeFile(join(dir, f), s);
};

// the libraries: one second of sound takes 1/slow to say, as with the real ones
await put('py/scipy/signal.py', 'def resample_poly(y, up, down):\n    return y[: len(y) * up // down]\n');
// torch.compile: which parts it was given
await put(
  'py/torch.py',
  `import contextlib, json, os
class cuda:
    empty_cache = staticmethod(lambda: None)
xpu = cuda
class Tensor: uniform_ = normal_ = None
bfloat16, kind = "bfloat16", ["float32"]
get_default_dtype = lambda: kind[0]
def set_default_dtype(k): kind[0] = k
no_grad = contextlib.nullcontext
def compile(f, **k):
    with open(os.environ["MODEL_LOG"] + ".xpu", "a") as o: o.write(json.dumps({"compiled": f.__name__}) + "\\n")
    return f
`,
);
await put(
  'py/soundfile.py',
  'import numpy as np\nread = lambda f, **k: (np.zeros((4800, 1), "f"), 48000)\nwrite = lambda f, *a, **k: open(f, "w").close()\ninfo = open\n',
);
await put(
  'py/soxr.py',
  `import numpy as np
resample = lambda y, a, b, **k: y
class ResampleStream:
    def __init__(self, a, b, *_, **k): self.by = b / a
    def resample_chunk(self, y, last=False): return np.full(round(len(y) * self.by), y[0], "f")
`,
);
await put('py/voxcpm/modules/minicpm4/cache.py', 'class StaticKVCache:\n    def __init__(self, max_length): pass\n');
await put('py/voxcpm/model/__init__.py', '');
await put('py/voxcpm/model/voxcpm2.py', 'LoRAConfig = dict\nresolve_runtime_device = None\n');
// the model: 20 pieces of 0.16 s, 30 ms each (STEP_S); "memory" in the text: it runs out of it at the third; "endless": it goes
// on in silence after them
await put(
  'py/voxcpm/__init__.py',
  `import json, os, time
import numpy as np
def log(**o):
    with open(os.environ["MODEL_LOG"], "a") as f: f.write(json.dumps(o) + "\\n")
class Sound:
    def __init__(self, y): self.y = y
    squeeze = float = cpu = lambda self: self
    numpy = lambda self: self.y
class Matrix(np.ndarray):
    float = lambda self: self
    to = lambda self, dtype: self
    add_ = lambda self, o: self.__iadd__(o)
class Layer:
    r, _base_scaling = 1, 0.5
    weight, lora_A, lora_B = (np.full((1, 1), x, "f").view(Matrix) for x in (1, 2, 3))
class Block:
    def forward_step(self): pass
class Part:
    layers = [Block(), Block()]
    def estimator(self): pass
class Model:
    sample_rate = 48000
    base_lm = residual_lm = feat_decoder = Part()
    layer = Layer()
    def feat_encoder(self): pass
    def _iter_lora_modules(self): return [self.layer]
    def build_prompt_cache(self, prompt_text=None, **k): return {"prompt": prompt_text}
    def _generate_with_prompt_cache(self, target_text, prompt_cache, inference_timesteps, cfg_value, **k):
        log(text=target_text, prompt=prompt_cache["prompt"], steps=inference_timesteps, cfg=cfg_value)
        try:
            for i in range(200 if "endless" in target_text else 20):
                time.sleep(float(os.environ.get("STEP_S", "0.03")))
                if i == 2 and "memory" in target_text: raise RuntimeError("CUDA out of memory")
                log(step=i)
                yield Sound(np.full(7680, 0.1 if i < 20 else 0, "f")), None, None
        finally:
            log(closed=True)
class VoxCPM:
    tts_model = Model()
    @classmethod
    def from_pretrained(cls, name, **k):
        assert os.environ["HF_HOME"].endswith("voxcpm2/hf")
        time.sleep(float(os.environ.get("LOAD_S", "0")))
        if k["device"] == "xpu":
            from voxcpm.model.voxcpm2 import resolve_runtime_device
            assert resolve_runtime_device("xpu") == "xpu" and k["optimize"] is False
            import torch
            assert torch.kind == ["bfloat16"] and torch.Tensor.uniform_("as it is", 0, 1) == "as it is"
        return cls()
`,
);
// Piper: its phonemes are the text's letters, its sound 0.1 s
await put(
  'piper',
  `#!/usr/bin/env node
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
out({ type: 'ready', sr: 24000 });
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l);
  if (m.type === 'phonemes') return out({ type: 'phonemes', id: m.id, phonemes: m.lang === 'fr' ? 'ʁ' : m.text });
  out({ type: 'chunk', id: m.id, pcm: Buffer.alloc(4800).toString('base64'), phonemes: [['l', 0, 0.1]] });
  out({ type: 'done', id: m.id });
});
`,
);
await chmod(join(dir, 'piper'), 0o755);

const VOICE = {
  reference: 'ref.wav',
  moods: { neutral: { clip: 'calm.wav', text: 'Calm words.' }, excited: { clip: 'loud.wav', text: 'Loud words!' } },
  slow: 0.5,
  cfg: 2,
  steps: 9,
  exclaim: '.',
  en: { cfg: 1.5 },
};
type Chunk = {
  type: string;
  id: string;
  pcm: string;
  phonemes: [string, number, number][];
  more?: boolean;
  mood?: string;
  engine: string;
  failed?: boolean;
};

// a worker in a folder of its own with this voice.json
let count = 0;
async function start(voice: unknown, env: Record<string, string> = {}) {
  const home = `home${++count}`;
  await put(`${home}/voxcpm2/voice/voice.json`, typeof voice === 'string' ? voice : JSON.stringify(voice));
  for (const f of ['ref', 'calm', 'loud']) await put(`${home}/voxcpm2/voice/${f}.wav`, '');
  const model = join(dir, home, 'model.log');
  await writeFile(model, '');
  const p: ChildProcessByStdio<Writable, Readable, Readable> = spawn('python3', [join(SRC, 'speech-voxcpm2.py')], {
    env: {
      ...process.env,
      HF_HOME: '/elsewhere',
      PYTHONPATH: join(dir, 'py'),
      PYTHONDONTWRITEBYTECODE: '1',
      BMO_EXPRESSIVE: join(dir, home),
      BMO_PIPER: join(dir, 'piper'),
      MODEL_LOG: model,
      ...env,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const got: Chunk[] = [];
  let [rest, err] = ['', ''];
  p.stderr.on('data', (d) => {
    err += d;
  });
  p.stdout.on('data', (d) => {
    const all = (rest + d).split('\n');
    rest = all.pop() ?? '';
    got.push(...all.map((l) => JSON.parse(l)));
  });
  const until = async (ok: () => boolean) => {
    const t0 = Date.now();
    while (!ok()) {
      if (Date.now() - t0 > 10_000) throw new Error(`timed out: ${err}`);
      await new Promise((r) => setTimeout(r, 3));
    }
  };
  await until(() => got.length > 0);
  assert.deepEqual(got[0], { type: 'ready', sr: 48000 });
  return {
    got,
    until,
    err: () => err,
    of: (id: string) => got.filter((m) => m.id === id && m.type === 'chunk'),
    end: (id: string) => got.find((m) => m.id === id && m.type === 'done'),
    done: (id: string) => until(() => got.some((m) => m.id === id && m.type === 'done')),
    send: (m: object) => p.stdin.write(`${JSON.stringify(m)}\n`),
    // what the model was asked and did, after its warm-up
    model: async () => {
      const all = (await readFile(model, 'utf8')).split('\n').filter(Boolean);
      return all.map((l) => JSON.parse(l)).slice(22);
    },
    asked: async () =>
      (await readFile(model, 'utf8'))
        .split('\n')
        .filter((l) => l.includes('"text"'))
        .slice(1)
        .map((l) => JSON.parse(l)),
    kill: () => p.kill(),
  };
}

test('a sentence comes in chunks, its phonemes from its start, and voice.json says how it is asked', {
  skip,
}, async () => {
  const w = await start(VOICE);
  try {
    w.send({ type: 'say', id: 'u1', text: 'Hey Beemo ! Ready to go on an adventure ?', mood: 'excited' });
    w.send({ type: 'say', id: 'u2', text: 'Salut Bimo ! On y va ?', mood: 'dreamy', lang: 'fr' });
    await w.done('u2');
    const chunks = w.of('u1');
    assert.equal(chunks.length, 21, 'one per piece of the model, and the end of the resampler');
    assert.deepEqual(
      chunks.map((c) => c.more),
      chunks.map((_, i) => i > 0),
    );
    // cloned at half speed, played twice as fast
    const seconds = chunks.reduce((n, c) => n + Buffer.from(c.pcm, 'base64').length / 2 / 48000, 0);
    assert.ok(Math.abs(seconds - 1.6) < 0.02, String(seconds));
    for (const c of chunks) assert.deepEqual([c.mood, c.engine, c.phonemes[0][1]], ['excited', 'expressive', 0]);
    assert.ok(chunks[0].phonemes.length < chunks[20].phonemes.length);
    const [, at, len] = chunks[20].phonemes.at(-1) ?? ['', 0, 0];
    assert.ok(Math.abs(at + len - 1.6) < 0.02, 'the last phonemes end with the sound');
    assert.ok(
      w
        .of('u2')
        .at(-1)
        ?.phonemes.every(([c]) => c === 'ʁ'),
      'a French mouth for a French sentence',
    );
    assert.deepEqual(await w.asked(), [
      { text: 'Hey Beemo. Ready to go on an adventure?', prompt: 'Loud words! ', steps: 9, cfg: 1.5 },
      { text: 'Salut Bimo. On y va?', prompt: 'Calm words. ', steps: 9, cfg: 2 },
    ]);
  } finally {
    w.kill();
  }
});

test('a sentence longer than the model says at once is cut between words, and all of it is said', {
  skip,
}, async () => {
  const w = await start(VOICE);
  try {
    const text = `${'du pain, du beurre, des œufs, '.repeat(30)}et du lait.`;
    w.send({ type: 'say', id: 'u1', text, lang: 'fr' });
    await w.done('u1');
    const asked = (await w.asked()).map((a) => a.text);
    assert.equal(asked.length, 2);
    assert.equal(asked.join(' '), text);
  } finally {
    w.kill();
  }
});

test('the model goes on in silence after the words: the sentence ends there', { skip }, async () => {
  const w = await start(VOICE);
  try {
    w.send({ type: 'say', id: 'u1', text: 'This one is endless.' });
    w.send({ type: 'say', id: 'u2', text: 'And then this one.' });
    await w.done('u2');
    // 1.5 s of silence, in pieces of 0.08 s once played faster
    assert.ok(w.of('u1').length > 20 && w.of('u1').length <= 41, String(w.of('u1').length));
    assert.equal(w.end('u1')?.failed, undefined);
    assert.equal(w.of('u2').length, 21);
  } finally {
    w.kill();
  }
});

test('a cancel mid-sentence: at most one more chunk, the model stops, and the next words come', { skip }, async () => {
  const w = await start(VOICE);
  try {
    w.send({ type: 'say', id: 'u1', text: 'A long sentence that somebody cuts.' });
    w.send({ type: 'say', id: 'u2', text: 'This one waits, and is never said.' });
    await w.until(() => w.of('u1').length >= 3);
    const before = w.of('u1').length;
    w.send({ type: 'cancel' });
    w.send({ type: 'say', id: 'u3', text: 'What comes after it.' });
    await w.done('u3');
    assert.ok(w.of('u1').length <= before + 1, `${before} then ${w.of('u1').length}`);
    assert.equal(w.of('u2').length, 0);
    assert.equal(w.of('u3').length, 21);
    const steps = await w.model();
    const closed = steps.findIndex((l) => l.closed);
    assert.ok(closed > 0 && steps[closed - 1].step <= before + 1, 'the model did not finish the sentence');
  } finally {
    w.kill();
  }
});

test('out of memory in a sentence: the light voice says that one, the worker goes on', { skip }, async () => {
  const w = await start(VOICE);
  try {
    w.send({ type: 'say', id: 'u1', text: 'This one runs out of memory right in the middle.', mood: 'excited' });
    w.send({ type: 'say', id: 'u2', text: 'And this one is fine again.' });
    await w.done('u2');
    assert.equal(w.of('u1').at(-1)?.engine, 'light');
    assert.equal(w.of('u1').filter((c) => c.engine === 'light').length, 1);
    assert.ok(!w.of('u1').at(-1)?.more, 'a sentence of its own for the mouth');
    assert.ok(w.of('u2').every((c) => c.engine === 'expressive'));
    assert.match(w.err(), /CUDA out of memory/);
  } finally {
    w.kill();
  }
});

test('out of memory in a French sentence: he stops there, no other voice takes it, and the speaker is told', {
  skip,
}, async () => {
  const w = await start(VOICE);
  try {
    w.send({ type: 'say', id: 'u1', text: 'Il manque de la memory au milieu de cette phrase.', lang: 'fr' });
    w.send({ type: 'say', id: 'u2', text: 'Et celle-ci va très bien de nouveau.', lang: 'fr' });
    w.send({ type: 'say', id: 'u3', text: 'Another one out of memory, in English this time.', lang: 'en' });
    await w.done('u3');
    assert.ok(w.of('u1').length > 0 && w.of('u1').every((c) => c.engine === 'expressive'));
    assert.deepEqual([w.end('u1')?.failed, w.end('u2')?.failed, w.end('u3')?.failed], [true, undefined, true]);
    assert.equal(w.of('u2').length, 21);
    assert.equal(w.of('u3').at(-1)?.engine, 'light');
  } finally {
    w.kill();
  }
});

test('a cancel mid-sentence in French: nothing more of it, and it has not failed', { skip }, async () => {
  const w = await start(VOICE);
  try {
    w.send({ type: 'say', id: 'u1', text: "Une longue phrase que quelqu'un coupe.", lang: 'fr' });
    await w.until(() => w.of('u1').length >= 3);
    const before = w.of('u1').length;
    w.send({ type: 'cancel' });
    w.send({ type: 'say', id: 'u2', text: 'Oui !', lang: 'fr' });
    await w.done('u2');
    assert.ok(w.of('u1').length <= before + 1);
    assert.equal(w.end('u1')?.failed, undefined);
    assert.equal(w.of('u2').length, 21, 'one word is a sentence too');
  } finally {
    w.kill();
  }
});

test("on Intel's GPU: the adapter merged, the parts compiled, a sentence's start held while the GPU is behind", {
  skip,
}, async () => {
  const home = `home${count + 1}`;
  await put(`${home}/voxcpm2/sys/include/level_zero/ze_api.h`, '');
  for (const f of ['lora_config.json', 'lora_weights.safetensors'])
    await put(`${home}/voxcpm2/voice/adapter/${f}`, '{"lora_config": {}}');
  const voice = { ...VOICE, adapter: 'adapter', strength: 2 };
  const w = await start(voice, { BMO_VOICE_DEVICE: 'xpu' });
  // pieces of 0.08 s once played faster, made in 0.11 s
  const late = await start({ ...VOICE }, { BMO_VOICE_DEVICE: 'xpu', STEP_S: '0.11' });
  try {
    const text = 'Une phrase assez longue pour que son début attende un peu.';
    w.send({ type: 'say', id: 'u1', text, lang: 'fr' });
    await w.done('u1');
    const seconds = (c: Chunk) => Buffer.from(c.pcm, 'base64').length / 2 / 48000;
    const [first] = w.of('u1');
    assert.ok(seconds(first) < 0.4, `quick enough, it starts at once: ${seconds(first)}`);
    late.send({ type: 'say', id: 'u1', text, lang: 'fr' });
    await late.done('u1');
    assert.ok(seconds(late.of('u1')[0]) > 0.8, `behind, it starts later: ${seconds(late.of('u1')[0])}`);
    assert.deepEqual([first.more, w.of('u1')[1].more], [false, true]);
    const all = w.of('u1').reduce((n, c) => n + seconds(c), 0);
    assert.ok(Math.abs(all - 1.6) < 0.02, 'no sound lost');
    const compiled = (await readFile(join(dir, home, 'model.log.xpu'), 'utf8')).trim().split('\n');
    assert.deepEqual(
      compiled.map((l) => JSON.parse(l).compiled),
      ['forward_step', 'forward_step', 'forward_step', 'forward_step', 'feat_encoder', 'estimator'],
    );
    assert.doesNotMatch(w.err(), /failed/);
  } finally {
    w.kill();
    late.kill();
  }
});

// the very first load compiles for over a minute, longer than a reply waits (LOAD_WAIT_S)
test('a load longer than a reply waits: English in the light voice, French unsaid, and the load goes on', {
  skip,
}, async () => {
  const w = await start(VOICE, { LOAD_S: '1.5', BMO_VOICE_LOAD_WAIT_S: '0.4' });
  try {
    const t0 = Date.now();
    w.send({ type: 'say', id: 'u1', text: 'Personne ne peut encore dire ceci.', lang: 'fr' });
    w.send({ type: 'say', id: 'u1', text: 'Ni cela, dans la même réponse.', lang: 'fr' });
    w.send({ type: 'say', id: 'u2', text: 'The light voice says this one.', lang: 'en' });
    await w.done('u2');
    assert.ok(Date.now() - t0 < 1100, 'the sentences of a reply wait together');
    assert.equal(w.of('u1').length, 0);
    assert.equal(w.end('u1')?.failed, undefined, 'a voice still loading is not replaced');
    assert.deepEqual(
      w.of('u2').map((c) => c.engine),
      ['light'],
    );
    await w.until(() => /expressive voice ready/.test(w.err()));
    w.send({ type: 'say', id: 'u3', text: 'Maintenant, il parle.', lang: 'fr' });
    await w.done('u3');
    assert.equal(w.of('u3').length, 21);
  } finally {
    w.kill();
  }
});

test("a French reply during a load, with the light voice's French: said by it within a second or so, to its end", {
  skip,
}, async () => {
  const model = join(dir, 'fr.onnx');
  await writeFile(model, '');
  const w = await start(VOICE, { LOAD_S: '1.5', BMO_VOICE_MODEL_FR: model });
  try {
    const t0 = Date.now();
    w.send({ type: 'say', id: 'u1', text: 'Il arrive bientôt.', lang: 'fr' });
    await w.done('u1');
    assert.ok(Date.now() - t0 < 1400, String(Date.now() - t0));
    await w.until(() => /expressive voice ready/.test(w.err()));
    w.send({ type: 'say', id: 'u1', text: 'La même réponse, la même voix.', lang: 'fr' });
    w.send({ type: 'say', id: 'u2', text: 'La réponse suivante.', lang: 'fr' });
    await w.until(() => w.got.filter((m) => m.type === 'done').length === 3);
    assert.ok(w.of('u1').every((c) => c.engine === 'light'));
    assert.ok(w.of('u2').every((c) => c.engine === 'expressive'));
  } finally {
    w.kill();
  }
});

test('a French text read aloud waits for the load, as no other voice can say it', { skip }, async () => {
  const w = await start(VOICE, { LOAD_S: '0.5' });
  try {
    w.send({ type: 'say', id: 'u1', text: 'Lis-moi ceci, BMO.', lang: 'fr', now: true });
    await w.done('u1');
    assert.equal(w.of('u1').length, 21);
  } finally {
    w.kill();
  }
});

test('a wrong voice.json: the log says what is wrong, the light voice speaks', { skip }, async () => {
  const { neutral } = VOICE.moods;
  for (const [voice, says] of [
    ['{ "slow": 1, }', /failed to load \(voice\.json: .*line 1/],
    [{ ...VOICE, reference: 'gone.wav' }, /reference: 'gone\.wav' is not in the voice folder/],
    [{ ...VOICE, moods: {} }, /moods needs neutral/],
    [{ ...VOICE, moods: { neutral: { ...neutral, text: '' } } }, /moods\.neutral\.text/],
    [{ ...VOICE, slow: 1.5 }, /slow: /],
    [{ ...VOICE, cgf: 3 }, /unknown fields: cgf/],
    [{ ...VOICE, adapter: 'adapter' }, /adapter: 'adapter' is not in the voice folder/],
  ] as const) {
    const w = await start(voice);
    try {
      w.send({ type: 'say', id: 'u1', text: 'Somebody must say this.' });
      w.send({ type: 'say', id: 'u2', text: 'Personne ne dit ceci.', lang: 'fr' });
      await w.done('u2');
      assert.equal(w.of('u2').length, 0);
      assert.equal(w.end('u2')?.failed, undefined, 'the same load would fail again: not replaced for it');
      assert.match(w.err(), says);
      assert.equal(w.got.filter((m) => m.type === 'failed').length, 1, 'the speaker is told once');
      assert.deepEqual(
        w.of('u1').map((c) => c.engine),
        ['light'],
      );
    } finally {
      w.kill();
    }
  }
});

test("a streamed sentence's phonemes: speech_marks.py's self-check", () => {
  assert.equal(execFileSync('python3', ['-B', join(SRC, 'speech_marks.py')], { encoding: 'utf8' }), 'ok\n');
});
