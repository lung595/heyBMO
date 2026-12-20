// Settings › Local AI's words and filters (qml/settings/local.mjs) on the state the daemon sends (localStates.mjs).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as Local from '../../qml/settings/local.mjs';
import { DESKTOP, LAPTOP } from './localStates.mjs';

test('sizes, the engine and the PC in words', () => {
  assert.equal(Local.size(7151000000), '7.2 GB');
  assert.equal(Local.size(873000000), '873 MB');
  assert.equal(Local.size(2.8e12), '2.8 TB');
  assert.equal(Local.size(0), '0 MB');
  assert.equal(Local.engineLine(DESKTOP), 'CUDA 13 · RTX 5080 16 GB · 873 MB');
  assert.match(
    Local.pcLine(DESKTOP),
    /^This PC: RTX 5080 16 GB · 31 GB RAM · 16 cores · 960 GB\/s\. Builds tried in this order: CUDA 13, CUDA 12, Vulkan, the processor\./,
  );
  assert.match(Local.engineLine(LAPTOP), /^Vulkan · Intel Arc B390 \(shared memory\)/);
});

test("a model's facts say what is measured here and what is estimated, and why one does not suit", () => {
  const gemma = DESKTOP.picks[0];
  assert.equal(
    Local.facts(gemma, DESKTOP.hardware),
    'Tools 16/16 · French ●●●●● · first word ≈ 1.3 s cold · ≈ 90 /s · 8.7 GB of VRAM · vision',
  );
  const measured = { ...gemma, measured: true, tps: 14.2, coldMs: 12500 };
  assert.equal(Local.tps(measured), '14 /s');
  assert.equal(Local.cold(measured), '13 s');
  assert.equal(Local.memory(gemma, LAPTOP.hardware).endsWith('of shared memory'), true);
  assert.match(
    Local.why({ ...gemma, why: 'memory' }, DESKTOP.hardware),
    /^Too big for this PC: it needs 8\.7 GB of VRAM, 14\.5 GB can go to a model\.$/,
  );
  assert.match(Local.why({ ...gemma, why: 'slow' }, LAPTOP.hardware), /^Slow on this PC: ≈ 90 \/s words a second/);
  assert.equal(Local.why(gemma, DESKTOP.hardware), '');
});

test("the catalogue's filters and sizes", () => {
  const names = (on: string[], bucket = 'all') =>
    Local.filter(LAPTOP.picks, on, bucket).map((p: { name: string }) => p.name);
  assert.equal(names([]).length, 6);
  assert.ok(!names(['fits']).includes('Gemma 4 12B'));
  assert.deepEqual(names(['tools', 'french']), ['Gemma 4 12B', 'Qwen 3.5 9B', 'Ministral 3 14B']);
  assert.deepEqual(names([], 's'), ['Qwen 3.5 2B']);
  assert.deepEqual(names([], 'l'), ['Gemma 4 12B', 'Ministral 3 14B']);
  assert.deepEqual(
    Local.filter(DESKTOP.picks, ['fast'], 'all').map((p: { name: string }) => p.name),
    ['Qwen 3.5 9B', 'Qwen 3.5 4B', 'Gemma 4 E4B', 'Qwen 3.5 2B'],
  );
});

test('the search finds a model by its name, accents and case aside, every word typed', () => {
  const names = (q: string, on: string[] = []) =>
    Local.filter(LAPTOP.picks, on, 'all', q).map((p: { name: string }) => p.name);
  assert.deepEqual(names('QWEN 3.5'), ['Qwen 3.5 9B', 'Qwen 3.5 4B', 'Qwen 3.5 2B']);
  assert.deepEqual(names('gémma e4'), ['Gemma 4 E4B']);
  assert.deepEqual(names('  '), names(''));
  assert.deepEqual(names('llama'), []);
  // the filters still hold: Gemma 4 12B does not fit the laptop
  assert.deepEqual(names('gemma 12', ['fits']), []);
  assert.equal(Local.noMatch('llama', [], 'all'), 'No model matches "llama".');
  assert.equal(Local.noMatch('gemma 12 ', ['fits'], 'all'), 'No model matches "gemma 12" with these filters.');
  assert.equal(Local.noMatch('', ['fits'], 's'), 'No model matches these filters.');
});

test('a model against the disk and the brain, the download line, the memory note', () => {
  const [gemma, qwen] = DESKTOP.picks;
  assert.equal(Local.stateOf(gemma, DESKTOP, gemma.id), 'use');
  assert.equal(Local.stateOf(gemma, DESKTOP, ''), 'have');
  assert.equal(Local.stateOf(qwen, DESKTOP, ''), 'get');
  const job = { kind: 'pull', ref: qwen.ref, done: 3e9, total: 6.6e9 };
  assert.equal(Local.stateOf(qwen, { ...DESKTOP, job }, ''), 'pulling');
  assert.equal(Local.jobLine(job, null, 0), '3.0 of 6.6 GB');
  assert.equal(Local.jobLine(job, { done: 2e9, at: 1000 }, 11000), '3.0 of 6.6 GB · 100 MB/s · 36 s left');
  assert.equal(Local.jobLine({ ...job, total: 0 }, null, 0), 'Starting…');
  assert.match(Local.jobLine({ kind: 'check', ref: 'x', done: 0, total: 0 }, null, 0), /Measuring/);
  assert.match(
    Local.memoryNote('island', 5, 'Gemma 4 12B', '8.7 GB of VRAM'),
    /^Gemma 4 12B loads as the Island opens/,
  );
  assert.match(Local.memoryNote('onUse', 1, '', ''), /^The model leaves the memory 1 minute after/);
  assert.match(Local.memoryNote('always', 5, 'Qwen 3.5 4B', '4.5 GB'), /stays loaded \(4\.5 GB\)/);
  assert.equal(
    Local.catalogueLine({ date: '2026-12-14', source: 'online' }),
    'Catalogue of 2026-12-14, from heyBMO on GitHub.',
  );
});
