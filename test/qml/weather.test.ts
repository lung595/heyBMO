// The weather act's scene, checked without drawing it: DMS's WMO code, its wind and day or night pick the scene
// (docs/design/web-tools.md, Weather scenes on BMO).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as Body from '../../qml/face/body.mjs';
import { idleAt } from '../../qml/face/poses.mjs';
import { frame } from '../../qml/face/projection.mjs';
import { keyPose, tracksOf } from '../../qml/face/realism.mjs';
import { bodyBox, ORDER, SCENES as SCENE_TABLE, sceneFor, umbrellaAt } from '../../qml/face/weather.mjs';

const SCENES: Record<string, any> = SCENE_TABLE;

// a 2D context that draws nothing: Body.draw only has to fill in his touch areas
const noop = () => {};
const ctx = new Proxy({} as any, {
  get: (o, k: string) =>
    k in o
      ? o[k]
      : k.startsWith('create')
        ? () => ({ addColorStop: noop })
        : k === 'measureText'
          ? () => ({ width: 10 })
          : noop,
  set: (o, k, v) => {
    o[k] = v;
    return true;
  },
});

// his pose x s into a scene, at rest turned 0.9 like the face, and where the drawing puts him in the scene's frame
// (his 320 x 360 sheet at 40, 80)
function at(name: string, x: number) {
  const o: any = idleAt(7);
  keyPose(o, tracksOf(SCENES[name].keys), x, 0.9, 7);
  o.turn += 0.9;
  frame(o, 320, 360, 320, 360);
  const touch: any = { body: [], buttons: [] };
  Body.setTouch(touch);
  Body.draw(ctx, o);
  const m = (p: number[]) => [p[0] + 40, p[1] + 80];
  return { o, T: { body: touch.body.map(m), screenQuad: touch.screenQuad?.map(m) ?? null } };
}

test('weather: each WMO code picks its scene, by day and calm', () => {
  const want: Record<string, number[]> = {
    sun: [0, 1],
    clouds: [2, 3],
    fog: [45, 48],
    rain: [51, 53, 55, 61, 63, 80, 81],
    heavy: [65, 82],
    freezing: [56, 57, 66, 67],
    snow: [71, 73, 75, 77, 85, 86],
    storm: [95],
    hail: [96, 99],
  };
  for (const [scene, codes] of Object.entries(want))
    for (const code of codes) assert.equal(sceneFor(code, 10, true), scene, `code ${code}`);
});

test('weather: a clear night is the night scene; other codes keep theirs at night', () => {
  assert.equal(sceneFor(0, 5, false), 'night');
  assert.equal(sceneFor(1, 5, false), 'night');
  assert.equal(sceneFor(61, 5, false), 'rain');
  assert.equal(sceneFor(3, 5, false), 'clouds');
});

test('weather: wind from 40 km/h wins over sun and clouds, and flips the umbrella in rain', () => {
  for (const code of [0, 1, 2, 3]) assert.equal(sceneFor(code, 40, true), 'wind', `code ${code}`);
  assert.equal(sceneFor(0, 55, false), 'wind');
  for (const code of [51, 61, 65, 67, 80, 82]) assert.equal(sceneFor(code, 45, true), 'windrain', `code ${code}`);
  assert.equal(sceneFor(2, 39, true), 'clouds');
  // the rest keeps its own scene in the wind
  assert.equal(sceneFor(45, 60, true), 'fog');
  assert.equal(sceneFor(73, 60, true), 'snow');
  assert.equal(sceneFor(95, 60, true), 'storm');
});

test('weather: every scene ends on the pose it starts with, so the idle takes over without a jump', () => {
  for (const name of ORDER) {
    const a = at(name, 0).o,
      b = at(name, SCENES[name].len - 1e-6).o;
    // every number of his body (his face's mood aside: the idle's comes back on its own; his ground shadow fades in
    // and out with any act). 0.03: an arm brought down at 3.8 s is still settling by a degree, which the face's
    // carry blends away
    const walk = (p: any, q: any, path: string) => {
      if (typeof p === 'number')
        assert.ok(Math.abs(p - q) < 0.03, `${name}: ${path} ${p} at the start, ${q} at the end`);
      else if (p && typeof p === 'object')
        for (const k in p) if (k !== 'screen' && k !== 'shadow') walk(p[k], q?.[k], path + '.' + k);
    };
    walk(a, b, 'pose');
  }
});

test('weather: the umbrella stays over him and inside his sheet, from opening to closing', () => {
  for (const name of ORDER.filter((n) => SCENES[n].umbrella))
    for (let x = 0; x < SCENES[name].len; x += 1 / 30) {
      const { T } = at(name, x),
        U = umbrellaAt(SCENES[name], x, bodyBox(T), T);
      if (!U) continue;
      const where = `${name} at ${x.toFixed(2)} s`;
      // the sheet's width (the chat's face shows that much of the frame), and under the frame's top
      assert.ok(
        U.c[0] - U.R >= 40 && U.c[0] + U.R <= 360,
        `${where}: the canopy out of his sheet (${U.c[0]} ± ${U.R})`,
      );
      // (blown inside out, the dome hangs under its rim)
      assert.ok(U.c[1] - Math.max(0, U.dome) >= 0, `${where}: the canopy above the frame`);
      // it opens over his head, its rim higher than his box's top
      if (U.open > 0.9 && U.flip < 0.5) assert.ok(U.c[1] < bodyBox(T).y0, `${where}: the canopy not over his head`);
    }
});

test('weather: no scene for a code DMS does not know, or no code', () => {
  assert.equal(sceneFor(4, 0, true), null);
  assert.equal(sceneFor(undefined, 0, true), null);
  assert.equal(sceneFor(Number.NaN, 0, true), null);
});
