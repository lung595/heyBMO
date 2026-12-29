// A command's run for a tool: Stop ends a whole pipeline, the Island gets its output in a few masked batches
// with whole characters, and the model gets the newest end of a long output.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Island } from '../src/island.ts';
import { ok, run, stream } from '../src/run.ts';

const fakeIsland = () => {
  const outs: string[] = [];
  let stop = () => {};
  const io: Island = {
    ask: async () => true,
    run: () => {},
    out: (t) => outs.push(t),
    done: () => {},
    onStop: (f) => {
      stop = f;
    },
    close: () => {},
  };
  return { io, outs, stop: () => stop() };
};

test('Stop ends every stage of a pipeline', async () => {
  const f = fakeIsland();
  const t0 = Date.now();
  setTimeout(f.stop, 200);
  await stream('bash', ['-c', 'sleep 5 | cat'], '/', f.io);
  assert.ok(Date.now() - t0 < 2000, `took ${Date.now() - t0} ms`);
});

test('a command that leaves something running in the background answers when bash ends', async () => {
  const t0 = Date.now();
  const r = await stream('bash', ['-c', 'sleep 3 & echo hi'], '/', null);
  assert.ok(Date.now() - t0 < 2000, `took ${Date.now() - t0} ms`);
  assert.deepEqual(r, { code: 0, out: 'hi' });
});

test('the Island gets batched, masked output with whole characters', async () => {
  const f = fakeIsland();
  await stream(
    'bash',
    [
      '-c',
      "head -c 300000 /dev/zero | tr '\\0' x | sed '1s/^/a/;s/x/é/g' | head -c 200001; echo; echo password=hunter2hunter",
    ],
    '/',
    f.io,
  );
  const all = f.outs.join('');
  assert.ok(!all.includes(String.fromCharCode(0xfffd)), 'a character was split');
  assert.match(all, /password=\[masked: password\]/);
});

test('a command that prints often reaches the Island a few times a second', async () => {
  const f = fakeIsland();
  await stream('bash', ['-c', 'for i in $(seq 300); do echo line$i; sleep 0.002; done'], '/', f.io);
  assert.match(f.outs.join(''), /line1\n[\s\S]*line300\n$/);
  assert.ok(f.outs.length < 100, `${f.outs.length} events`);
});

test('a long output keeps its newest end for the model', async () => {
  const r = await stream('bash', ['-c', 'seq 1 20000'], '/', null);
  const t = ok(r).content[0].text;
  assert.match(t, /^\[… cut\]\n/);
  assert.match(t, /\n20000$/);
});

test('a command that ends without reading its input gives its result, and the server goes on', async () => {
  assert.deepEqual(await run('true', [], { input: 'x'.repeat(1 << 20) }), { code: 0, out: '' });
});
