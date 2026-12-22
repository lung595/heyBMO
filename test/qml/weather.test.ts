// The weather act's scene, checked without drawing it: DMS's WMO code, its wind and day or night pick the scene
// (docs/design/web-tools.md, Weather scenes on BMO).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as Body from '../../qml/face/body.mjs';
import { idleAt } from '../../qml/face/poses.mjs';
import { frame } from '../../qml/face/projection.mjs';
import { keyPose, tracksOf } from '../../qml/face/realism.mjs';
import {
  bodyBox,
  drawBack,
  drawFront,
  drawMini,
  MINI_MOODS,
  miniLine,
  miniSign,
  ORDER,
  SCENES as SCENE_TABLE,
  sceneFor,
  umbrellaAt,
} from '../../qml/face/weather.mjs';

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

test('weather: at night the moon takes the place of the sun; other codes keep their scene', () => {
  assert.equal(sceneFor(0, 5, false), 'night');
  assert.equal(sceneFor(1, 5, false), 'night');
  assert.equal(sceneFor(61, 5, false), 'rain');
  assert.equal(sceneFor(3, 5, false), 'nightclouds');
  assert.equal(sceneFor(0, 55, false), 'nightwind');
  for (const name of ['nightclouds', 'nightwind']) {
    assert.ok(SCENES[name].moon && !SCENES[name].sun, name);
    assert.deepEqual(SCENES[name].sky, SCENES.night.sky, name);
  }
});

test('weather: wind from 40 km/h wins over sun and clouds, and flips the umbrella in rain', () => {
  for (const code of [0, 1, 2, 3]) assert.equal(sceneFor(code, 40, true), 'wind', `code ${code}`);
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

// the frame's top the chat's face shows (FaceBox.qml: 262 x 278, his face under a 44 px margin, the sky over it):
// Face.qml's weather canvases put the frame's 400 x 460 at the face's scale, his sheet's 200, 260 on its middle
const chatTop = (() => {
  const w = 262,
    h = 278 - 44,
    k = Math.min(w / 320, h / 360);
  return -(h / 2 - 260 * k + 44) / k;
})();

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
      // (blown inside out, the dome hangs under its rim), its ink line too, a few px under the chat's top
      assert.ok(
        U.c[1] - Math.max(0, U.dome) - 1.25 >= chatTop + 4,
        `${where}: the canopy's top ${(U.c[1] - Math.max(0, U.dome)).toFixed(1)} cut by the chat's (${chatTop.toFixed(1)})`,
      );
      // it opens over his head, its rim higher than his box's top
      if (U.open > 0.9 && U.flip < 0.5) assert.ok(U.c[1] < bodyBox(T).y0, `${where}: the canopy not over his head`);
    }
});

test('weather: no scene for a code DMS does not know, or no code', () => {
  assert.equal(sceneFor(4, 0, true), null);
  assert.equal(sceneFor(undefined, 0, true), null);
  assert.equal(sceneFor(Number.NaN, 0, true), null);
});

test('weather: the Island says the weather in a few words, in the reply language, with degrees or the wind', () => {
  assert.equal(miniLine('rain', 12, 10, 'fr'), 'Il pleut, 12°');
  assert.equal(miniLine('rain', 12, 10, 'en'), 'Rain, 12°');
  assert.equal(miniLine('snow', -2, 5, 'fr'), 'Il neige, -2°');
  assert.equal(miniLine('nightclouds', 2, 10, 'fr'), 'Nuageux, 2°');
  // the wind scenes give the wind, not the degrees
  assert.equal(miniLine('wind', 15, 52.4, 'fr'), 'Vent fort, 52 km/h');
  assert.equal(miniLine('windrain', 9, 48, 'en'), 'Wind and rain, 48 km/h');
  // no temperature: the words alone; a language it does not have: English
  assert.equal(miniLine('fog', undefined, 3, 'fr'), 'Brouillard');
  assert.equal(miniLine('sun', 24, 3, 'de'), 'Sunny, 24°');
});

test('weather: every scene has an Island icon that draws, and a face for his line', () => {
  for (const name of ORDER) {
    assert.ok((MINI_MOODS as Record<string, string>)[name], name);
    for (const comic of [false, true]) for (const u of [0, 0.5, 1.3]) drawMini(ctx, name, u, 2, comic);
  }
});

test("weather: the Island's sign comes from the daemon's event: scene, line and face; nothing for a code with no scene", () => {
  assert.deepEqual(miniSign({ type: 'weather', code: 61, wind: 10, day: true, temp: 12 }, 'fr'), {
    scene: 'rain',
    line: 'Il pleut, 12°',
    mood: 'content',
  });
  assert.deepEqual(miniSign({ type: 'weather', code: 3, wind: 10, day: false, temp: 2 }, 'en'), {
    scene: 'nightclouds',
    line: 'Cloudy, 2°',
    mood: 'content',
  });
  assert.equal(miniSign({ type: 'weather', code: 4, wind: 10, day: true, temp: 2 }, 'fr'), null);
});

test("weather: the Island moon's bite is cut out, not painted black (the Island's surface follows the theme)", () => {
  for (const name of ['night', 'nightclouds']) {
    const fills: string[] = [];
    const ops: string[] = [];
    const rec = new Proxy({} as any, {
      get: (o, k: string) => (k in o ? o[k] : k === 'fill' ? () => fills.push(o.fillStyle) : noop),
      set: (o, k: string, v) => {
        o[k] = v;
        if (k === 'globalCompositeOperation') ops.push(v);
        return true;
      },
    });
    drawMini(rec, name, 0.3, 1, false);
    assert.ok(!fills.includes('#000000'), name);
    assert.ok(ops.includes('destination-out'), name);
  }
});

test('weather: in a tall box, where less of the frame shows on the left, the sun, the moon and the cloud move in with it', () => {
  // the discs a drawing makes, by radius: the sun's is 32, the moon's 30, the cloud's lobes 42 x their size
  const discs = (draw: (c: any) => void) => {
    const arcs: number[][] = [];
    const rec = new Proxy({} as any, {
      get: (o, k: string) =>
        k in o
          ? o[k]
          : k === 'arc'
            ? (x: number, y: number, r: number) => arcs.push([x, y, r])
            : k.startsWith('create')
              ? () => ({ addColorStop: noop })
              : noop,
      set: (o, k, v) => {
        o[k] = v;
        return true;
      },
    });
    draw(rec);
    return arcs;
  };
  const T = (view?: number[]) => ({ ...at('sun', 1).T, held: false, panel: null, view });
  const sunX = (view?: number[]) =>
    discs((c) => drawBack(c, SCENES.sun, 1, false, T(view), 400, 460)).find((a) => a[2] === 32)?.[0];
  const moonX = (view?: number[]) =>
    discs((c) => drawBack(c, SCENES.night, 1, false, T(view), 400, 460)).find((a) => a[2] === 30)?.[0];
  // the chat's box (its left at x 30 of the frame): where the scene was drawn
  assert.equal(sunX([30, 12]), 84);
  assert.equal(sunX(undefined), 84);
  // the chat's window, taller: only x 40 on shows, all three move 10 to the right
  assert.equal(sunX([40, 0]), 94);
  assert.equal(moonX([40, 0]), 100);
  const cloudAt = (view?: number[]) =>
    Math.min(...discs((c) => drawFront(c, SCENES.clouds, 1.5, false, T(view), 400, 460)).map((a) => a[0]));
  assert.equal(cloudAt([40, 0]) - cloudAt([30, 12]), 10);
});

test('weather: no backdrop: no scene paints a fill over the whole frame, BMO stands in the chat itself', () => {
  for (const name of ORDER)
    for (const comic of [false, true])
      for (const x of [0.2, 1.0, 1.6, 2.4, 3.3]) {
        const big: string[] = [];
        const rec = new Proxy({} as any, {
          get: (o, k: string) =>
            k in o
              ? o[k]
              : k === 'fillRect'
                ? (_x: number, _y: number, w: number, h: number) => {
                    if (w >= 300 && h >= 300) big.push(k);
                  }
                : k.startsWith('create')
                  ? () => ({ addColorStop: noop })
                  : noop,
          set: (o, k, v) => {
            o[k] = v;
            return true;
          },
        });
        const T = { ...at(name, x).T, held: false, panel: null };
        drawBack(rec, SCENES[name], x, comic, T, 400, 460);
        drawFront(rec, SCENES[name], x, comic, T, 400, 460);
        assert.equal(big.length, 0, name + (comic ? ' comic ' : ' ') + x);
      }
});
