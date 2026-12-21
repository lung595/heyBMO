// The briefs the plugin starts by itself (qml/common/briefs.mjs, BriefTriggers.qml): the first unlock of the day after
// the preset's hour, a time on its days; once a day each, never in Do Not Disturb or behind a fullscreen window.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { due, ranAfter } from '../../qml/common/briefs.mjs';

const brief = (id: string, o: any = {}) => ({
  id,
  name: id,
  unlock: { on: false, after: '06:00', ...o.unlock },
  at: { on: false, time: '07:30', days: [1, 2, 3, 4, 5], ...o.at },
});
// Monday 21 December 2026 (local time)
const mon = (h: number, m = 0) => new Date(2026, 11, 21, h, m);
const calm = { dnd: false, fullscreen: false };

test('the first unlock of the day after its hour starts the brief, once that day', () => {
  const b = [brief('off'), brief('matin', { unlock: { on: true, after: '06:00' } })];
  assert.equal(due(b, 'unlock', mon(5, 59), {}, calm), null, 'before its hour');
  const hit = due(b, 'unlock', mon(6, 0), {}, calm);
  assert.deepEqual(hit && [hit.brief.id, hit.kind], ['matin', 'unlock']);
  const ran = ranAfter({}, hit, mon(6, 0));
  assert.equal(due(b, 'unlock', mon(9, 0), ran, calm), null, 'the second unlock that day');
  assert.equal(due(b, 'unlock', new Date(2026, 11, 22, 6, 30), ran, calm)?.brief.id, 'matin', 'the next day');
  // a tick of the clock is not an unlock
  assert.equal(due(b, 'tick', mon(6, 0), {}, calm), null);
});

test('a time starts it on its days only, within 10 minutes of it, once that day', () => {
  const b = [brief('cafe', { at: { on: true, time: '07:30', days: [1, 3] } })];
  assert.equal(due(b, 'tick', mon(7, 29), {}, calm), null);
  const hit = due(b, 'tick', mon(7, 30), {}, calm);
  assert.deepEqual(hit && [hit.brief.id, hit.kind], ['cafe', 'at']);
  assert.equal(due(b, 'tick', mon(7, 39), {}, calm)?.brief.id, 'cafe', 'a PC that woke a few minutes late');
  assert.equal(due(b, 'tick', mon(7, 40), {}, calm), null, 'hours late: not a morning brief at noon');
  assert.equal(due(b, 'tick', mon(7, 35), ranAfter({}, hit, mon(7, 30)), calm), null, 'already told');
  // Tuesday is not one of its days; Sunday is 7
  assert.equal(due(b, 'tick', new Date(2026, 11, 22, 7, 30), {}, calm), null);
  const sun = [brief('dim', { at: { on: true, time: '10:00', days: [7] } })];
  assert.equal(due(sun, 'tick', new Date(2026, 11, 27, 10, 0), {}, calm)?.brief.id, 'dim');
  // the unlock does not start a time's brief
  assert.equal(due(b, 'unlock', mon(7, 30), {}, calm), null);
});

test('skipped in Do Not Disturb and behind a fullscreen window, and not counted: the next chance still has it', () => {
  const b = [brief('matin', { unlock: { on: true }, at: { on: true } })];
  assert.equal(due(b, 'unlock', mon(8, 0), {}, { dnd: true, fullscreen: false }), null);
  assert.equal(due(b, 'tick', mon(7, 30), {}, { dnd: false, fullscreen: true }), null);
  assert.equal(due(b, 'unlock', mon(8, 0), {}, calm)?.brief.id, 'matin');
});

test('each trigger counts on its own: the time still comes after the unlock told it', () => {
  const b = [brief('matin', { unlock: { on: true, after: '06:00' }, at: { on: true, time: '07:30' } })];
  const ran = ranAfter({}, due(b, 'unlock', mon(6, 10), {}, calm), mon(6, 10));
  assert.equal(due(b, 'tick', mon(7, 30), ran, calm)?.kind, 'at');
  // a list the file got wrong starts nothing
  assert.equal(due(null as any, 'unlock', mon(8, 0), {}, calm), null);
});
