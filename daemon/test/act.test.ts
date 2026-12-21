// bmo_act's message, checked before it reaches the chats.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actEvent, cleanKeys, cleanTimes, cleanTricks, weatherEvent } from '../src/act.ts';

test('act keys: clamped, out-of-order and bad keys dropped, at most 24', () => {
  assert.equal(cleanKeys('nope'), undefined);
  assert.equal(cleanKeys([{ t: 'x' }, null, { t: NaN }]), undefined);
  assert.deepEqual(
    cleanKeys([
      { t: 0.5, flip: 99, lift: -3, armL: 'up', mood: 'angry', evil: 1 },
      { t: 0.4, turn: 1 }, // goes back in time
      { t: 9, roll: 1 }, // past 8 s
      { t: 1, lean: -Infinity, roll: -20, mood: 'wink' },
    ]),
    [
      { t: 0.5, flip: 12.6, lift: 0 },
      { t: 1, roll: -12.6, mood: 'wink' },
    ],
  );
  assert.equal(cleanKeys(Array.from({ length: 40 }, (_, i) => ({ t: i / 10 })))!.length, 24);
});

test('act: unknown moves, moods and looks are dropped', () => {
  assert.deepEqual(actEvent({ move: 'moonwalk', mood: 'angry', look: 'noir' }), {
    type: 'act',
    move: '',
    mood: '',
    keys: undefined,
    look: undefined,
  });
  assert.deepEqual(actEvent({ move: 'backflip', mood: 'wink', look: 'spiderverse', keys: [{ t: 1, turn: 1 }] }), {
    type: 'act',
    move: 'backflip',
    mood: 'wink',
    keys: [{ t: 1, turn: 1 }],
    look: 'spiderverse',
  });
});

test('act skate: trick then the combo, unknown ones dropped, at most 5, only with move skate', () => {
  assert.equal(cleanTricks(undefined, undefined), undefined);
  assert.equal(cleanTricks('moonwalk', 'kickflip'), undefined);
  assert.deepEqual(cleanTricks('ollie', ['kickflip', 'nope', 'pivot']), ['ollie', 'kickflip', 'pivot']);
  assert.equal(cleanTricks(undefined, Array(9).fill('manual'))!.length, 5);
  assert.deepEqual(actEvent({ move: 'skate', trick: 'tre_flip' }), {
    type: 'act',
    move: 'skate',
    mood: '',
    keys: undefined,
    look: undefined,
    tricks: ['tre_flip'],
  });
  // none named: he picks one himself
  assert.equal(actEvent({ move: 'skate' }).type === 'act' && 'tricks' in actEvent({ move: 'skate' }), false);
  assert.equal('tricks' in actEvent({ move: 'spin', trick: 'kickflip' }), false);
});

test('act times: a named move up to 5 times in a row, once for a scene, a gag, a ride or keys', () => {
  // the rizz gag is a move bmo_act may ask for
  const rizz = actEvent({ move: 'rizz', times: 3 });
  assert.ok(rizz.type === 'act' && rizz.move === 'rizz');
  const times = (m: object) => {
    const ev = actEvent(m);
    return ev.type === 'act' ? ev.times : null;
  };
  assert.equal(times({ move: 'frontflip', times: 3 }), 3);
  // asked for 10: 5, his record
  assert.equal(times({ move: 'frontflip', times: 10 }), 5);
  assert.equal(times({ move: 'spin', times: 2.7 }), 2);
  for (const t of [1, 0, -4, '5', Number.NaN, null]) assert.equal(times({ move: 'backflip', times: t }), undefined);
  for (const move of ['recharge', 'fart', 'rizz', 'skate', '']) assert.equal(times({ move, times: 4 }), undefined);
  assert.equal(times({ move: 'frontflip', times: 4, keys: [{ t: 1, flip: 6 }] }), undefined);
  assert.equal(cleanTimes('cartwheel', 99), 5);
});

test("weather: the weather tool's numbers for the Island's scene, checked; anything else dropped", () => {
  assert.deepEqual(weatherEvent({ type: 'weather', code: 61, wind: 12.5, day: true, temp: -3.6, evil: 1 }), {
    type: 'weather',
    code: 61,
    wind: 12.5,
    day: true,
    temp: -4,
  });
  // no temperature (an older tool): the scene still plays, the Island says no degrees
  assert.deepEqual(weatherEvent({ code: 3, wind: 3, day: true }), { type: 'weather', code: 3, wind: 3, day: true });
  assert.deepEqual(weatherEvent({ code: 3, wind: 3, day: true, temp: 'hot' }), {
    type: 'weather',
    code: 3,
    wind: 3,
    day: true,
  });
  assert.equal(weatherEvent({ code: 'rain', wind: 3, day: true }), null);
  assert.equal(weatherEvent({ code: 1.5, wind: 3, day: true }), null);
  assert.equal(weatherEvent({ code: 300, wind: 3, day: true }), null);
  assert.equal(weatherEvent({ code: 3, wind: Number.NaN, day: true }), null);
  assert.equal(weatherEvent({ code: 3, wind: -1, day: true }), null);
  assert.equal(weatherEvent({ code: 3, wind: 3, day: 'yes' }), null);
});
