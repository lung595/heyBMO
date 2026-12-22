// DMS's weather, agenda and notifications as BMO reads them, without DMS: a fake IPC plays heyBMO's handler
// (qml/Plugin.qml weather and agenda), loading first then ready, or off, or gone.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { agendaText, askDms, type Ipc, weatherAct, weatherText } from '../src/tools/dms-data.ts';
import { recent } from '../src/tools/notifications.ts';

// answers each call in turn, the last one again once the list is used up
const fakeIpc = (answers: string[]) => {
  const calls: string[][] = [];
  const ipc: Ipc = async (fn, args) => {
    calls.push([fn, ...args]);
    const out = answers[Math.min(calls.length - 1, answers.length - 1)];
    return { code: 0, out };
  };
  return { ipc, calls };
};

const WEATHER = {
  state: 'ok',
  fahrenheit: false,
  w: {
    city: 'Lyon',
    country: 'France',
    temp: 4,
    tempF: 39,
    feelsLike: 1,
    feelsLikeF: 34,
    wCode: 61,
    condition: 'Light Rain',
    humidity: 90,
    wind: 12,
    precipitationProbability: 80,
    isDay: true,
    sunrise: '08:20',
    sunset: '17:00',
    forecast: [
      {
        rawDate: '2026-12-21',
        wCode: 61,
        condition: 'Light Rain',
        tempMin: 2,
        tempMax: 6,
        tempMinF: 36,
        tempMaxF: 43,
        precipitationProbability: 80,
      },
      {
        rawDate: '2026-12-22',
        wCode: 3,
        condition: 'Overcast',
        tempMin: 0,
        tempMax: 5,
        tempMinF: 32,
        tempMaxF: 41,
        precipitationProbability: 10,
      },
    ],
  },
};

test('weather: DMS fetching first, then its own numbers; nothing invented', async () => {
  const { ipc, calls } = fakeIpc([JSON.stringify({ state: 'loading' }), JSON.stringify(WEATHER)]);
  const j = await askDms(ipc, 'weather', [], 2000, 1);
  assert.equal(calls.length, 2);
  const t = weatherText(j);
  assert.match(t, /^Lyon, France: 4 °C \(feels like 1 °C\), Light Rain/);
  assert.match(t, /rain 80 %/);
  assert.match(t, /wind 12 km\/h/);
  assert.match(t, /2026-12-22: 0 to 5 °C, Overcast, rain 10 %/);
  assert.match(t, /WMO code 61/);
  assert.match(t, /from DMS/);
});

test('weather: in Fahrenheit when the user set DMS so', () => {
  const t = weatherText({ ...WEATHER, fahrenheit: true });
  assert.match(t, /39 °F \(feels like 34 °F\)/);
  assert.match(t, /2026-12-22: 32 to 41 °F/);
});

test("weather: DMS's weather off, never ready, DMS gone: one line each", async () => {
  assert.match(
    weatherText(await askDms(fakeIpc(['{"state":"off"}']).ipc, 'weather', [], 50, 1)),
    /turned the weather off in DMS/,
  );
  const slow = await askDms(fakeIpc(['{"state":"loading"}']).ipc, 'weather', [], 30, 1);
  assert.match(weatherText(slow), /DMS is still fetching/);
  const gone: Ipc = async () => ({ code: 1, out: 'No IPC handler for target heybmo' });
  assert.match(weatherText(await askDms(gone, 'weather', [], 30, 1)), /DMS did not answer/);
});

test('agenda: the days asked, events by time, all-day ones and tasks said so', async () => {
  const agenda = {
    state: 'ok',
    backend: 'dankcal',
    days: [
      {
        date: '2026-12-21',
        events: [
          { title: 'Cours de maths', allDay: false, start: '08:15', end: '09:45', location: 'B12', calendar: 'CPNV' },
          { title: 'Noël au chalet', allDay: true, start: '', end: '', location: '', calendar: 'Perso' },
          {
            title: 'Rendre le TP',
            allDay: true,
            start: '',
            end: '',
            location: '',
            calendar: 'Tasks',
            task: true,
            done: false,
          },
        ],
      },
      { date: '2026-12-22', events: [] },
    ],
  };
  const { ipc, calls } = fakeIpc([
    JSON.stringify({ state: 'loading', why: 'starting DankCalendar' }),
    JSON.stringify(agenda),
  ]);
  const t = agendaText(await askDms(ipc, 'agenda', ['2'], 2000, 1));
  assert.deepEqual(calls[0], ['agenda', '2']);
  assert.match(t, /2026-12-21\n- 08:15–09:45 Cours de maths \(B12, CPNV\)/);
  assert.match(t, /- all day: Noël au chalet \(Perso\)/);
  assert.match(t, /- task, to do: Rendre le TP/);
  assert.match(t, /2026-12-22\n- nothing/);
});

test('agenda: no calendar in DMS, or the calendar slow to start', async () => {
  assert.match(agendaText(await askDms(fakeIpc(['{"state":"none"}']).ipc, 'agenda', ['1'], 30, 1)), /no calendar/i);
  const slow = await askDms(fakeIpc(['{"state":"loading","why":"starting DankCalendar"}']).ipc, 'agenda', ['1'], 30, 1);
  assert.match(agendaText(slow), /starting DankCalendar/);
});

test('notifications: only those of the last hours, when asked', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bmo-notes-'));
  await mkdir(join(dir, 'dms'), { recursive: true });
  const now = Date.now();
  await writeFile(
    join(dir, 'dms', 'notification_history.json'),
    JSON.stringify({
      notifications: [
        { appName: 'Mail', summary: 'Old one', timestamp: now - 30 * 3600_000 },
        { appName: 'Chat', summary: 'New one', timestamp: now - 2 * 3600_000 },
      ],
    }),
  );
  const was = process.env.XDG_CACHE_HOME;
  process.env.XDG_CACHE_HOME = dir;
  try {
    const all = await recent(10);
    assert.match(all.out, /Old one/);
    const since = await recent(10, 12);
    assert.match(since.out, /New one/);
    assert.doesNotMatch(since.out, /Old one/);
    assert.match((await recent(10, 1)).out, /no notification in the last 1 h/);
  } finally {
    if (was === undefined) delete process.env.XDG_CACHE_HOME;
    else process.env.XDG_CACHE_HOME = was;
  }
});

test("weather: what the Island acts out comes from DMS's own numbers, and only from a weather that is there", () => {
  assert.deepEqual(weatherAct(WEATHER), { type: 'weather', code: 61, wind: 12, day: true, temp: 4 });
  // the temperature in the user's unit, as the reply gives it
  assert.equal((weatherAct({ ...WEATHER, fahrenheit: true }) as { temp: number }).temp, 39);
  assert.deepEqual(weatherAct({ ...WEATHER, w: { ...WEATHER.w, wCode: 0, wind: 52, isDay: false } }), {
    type: 'weather',
    code: 0,
    wind: 52,
    day: false,
    temp: 4,
  });
  assert.equal(weatherAct({ state: 'loading' }), null);
  assert.equal(weatherAct({ state: 'off' }), null);
  assert.equal(weatherAct({ state: 'ok', w: { ...WEATHER.w, wCode: undefined } }), null);
});
