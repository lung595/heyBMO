// What DMS already knows, read through heyBMO's own IPC handler (qml/Plugin.qml: weather, agenda), so BMO adds no
// service of his own: the weather DMS fetches with its providers and its location, and the agenda and tasks of its
// calendar (khal or DankCalendar). DMS fetches the weather only while someone holds it and loads a calendar range
// on demand: the handler answers {state: "loading"} until it has it, and the tools ask again for a few seconds.
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { ClientMessage } from '../../../shared/protocol.ts';
import { tell, withAccess } from '../island.ts';
import { type Run, run } from '../run.ts';

export type Ipc = (fn: string, args: string[]) => Promise<Run>;
const heybmo: Ipc = (fn, args) => run('dms', ['ipc', 'call', 'heybmo', fn, ...args], { timeout: 5000 });

type Answer = { state: string; why?: string; error?: string; [k: string]: unknown };

// The handler's answer once it is not loading any more, or the last one after ms (gone: DMS did not answer)
export async function askDms(ipc: Ipc, fn: string, args: string[], ms = 8000, step = 400): Promise<Answer> {
  const end = Date.now() + ms;
  for (;;) {
    const r = await ipc(fn, args);
    let j: Answer;
    try {
      j = JSON.parse(r.out);
      if (r.code !== 0 || typeof j?.state !== 'string') throw new Error();
    } catch {
      return { state: 'gone', error: r.out.trim().split('\n').pop() ?? '' };
    }
    if (j.state !== 'loading' || Date.now() >= end) return j;
    await new Promise((w) => setTimeout(w, step));
  }
}

const GONE =
  "DMS did not answer (DMS not running, or heyBMO's plugin from before this version: the user restarts DMS with `dms restart`).";

type Day = {
  rawDate: string;
  condition?: string;
  wCode?: number;
  tempMin: number;
  tempMax: number;
  tempMinF: number;
  tempMaxF: number;
  precipitationProbability: number | null;
};
type Weather = {
  city: string;
  country: string;
  temp: number;
  tempF: number;
  feelsLike: number;
  feelsLikeF: number;
  wCode: number;
  condition: string;
  humidity: number | null;
  wind: number | null;
  precipitationProbability: number | null;
  isDay: boolean;
  sunrise: string;
  sunset: string;
  forecast: Day[];
};

export function weatherText(j: Answer): string {
  if (j.state === 'off')
    return 'The user turned the weather off in DMS (DMS settings › Weather): there is none to read.';
  if (j.state === 'loading') return 'DMS is still fetching the weather; ask again in a moment.';
  if (j.state === 'gone') return GONE;
  if (j.state !== 'ok') return `DMS has no weather: ${j.error || j.state}`;
  const w = j.w as Weather;
  const f = j.fahrenheit === true;
  const u = f ? '°F' : '°C';
  const now = [
    `${[w.city, w.country].filter(Boolean).join(', ') || 'Here'}: ${f ? w.tempF : w.temp} ${u} (feels like ${f ? w.feelsLikeF : w.feelsLike} ${u}), ${w.condition}`,
    w.precipitationProbability != null ? `rain ${w.precipitationProbability} %` : '',
    w.wind != null ? `wind ${w.wind} km/h` : '',
    w.humidity != null ? `humidity ${w.humidity} %` : '',
    `${w.isDay ? 'day' : 'night'}, sunrise ${w.sunrise}, sunset ${w.sunset}`,
    `WMO code ${w.wCode}`,
  ].filter(Boolean);
  const days = (w.forecast ?? []).map(
    (d) =>
      `${d.rawDate}: ${f ? d.tempMinF : d.tempMin} to ${f ? d.tempMaxF : d.tempMax} ${u}${d.condition ? `, ${d.condition}` : ''}${d.precipitationProbability != null ? `, rain ${d.precipitationProbability} %` : ''}`,
  );
  return `${now.join(', ')}.\n${days.join('\n')}\n(from DMS's weather, its own provider and location)`;
}

// What the Island acts out once the weather is read: DMS's WMO code, wind and day or night (null: no weather)
export function weatherAct(j: Answer): ClientMessage | null {
  const w = j.state === 'ok' ? (j.w as Weather | undefined) : undefined;
  if (!w || !Number.isInteger(w.wCode)) return null;
  const temp = Number(j.fahrenheit === true ? w.tempF : w.temp);
  return {
    type: 'weather',
    code: w.wCode,
    wind: Number(w.wind) || 0,
    day: w.isDay !== false,
    ...(Number.isFinite(temp) ? { temp } : {}),
  };
}

type Event = {
  title: string;
  allDay: boolean;
  start: string;
  end: string;
  location?: string;
  calendar?: string;
  task?: boolean;
  done?: boolean;
};

export function agendaText(j: Answer): string {
  if (j.state === 'none')
    return 'DMS has no calendar to read (neither khal nor DankCalendar is set up in DMS). Say so.';
  if (j.state === 'loading')
    return `DMS's calendar did not answer in time${j.why ? ` (${j.why})` : ''}; ask again in a moment.`;
  if (j.state === 'gone') return GONE;
  if (j.state !== 'ok') return `DMS's calendar failed: ${j.error || j.state}`;
  const days = (j.days as { date: string; events: Event[] }[]) ?? [];
  return days
    .map((d) => {
      const lines = d.events.map((e) => {
        const where = [e.location, e.calendar].filter(Boolean).join(', ');
        const what = `${e.title}${where ? ` (${where})` : ''}`;
        if (e.task) return `- task, ${e.done ? 'done' : 'to do'}: ${what}`;
        if (e.allDay) return `- all day: ${what}`;
        return `- ${e.start}${e.end ? `–${e.end}` : ''} ${what}`;
      });
      return `${d.date}\n${lines.length ? lines.join('\n') : '- nothing'}`;
    })
    .join('\n');
}

export function registerDmsData(s: McpServer): void {
  s.registerTool(
    'weather',
    {
      description:
        'The weather where the user is, as DMS already fetches it (its own provider and location): now (temperature, feels like, condition, rain chance, wind, sunrise and sunset, the WMO weather code) and the next days. Never search the web for the local weather: use this.',
      inputSchema: {},
    },
    () =>
      withAccess(
        'systemRead',
        { ask: 'Bmo wants to read the weather', ran: 'Bmo read the weather', detail: 'weather from DMS' },
        async () => {
          const j = await askDms(heybmo, 'weather', []);
          // BMO acts it out on his face (whatever asked: a question, a brief); no Island, no scene
          const act = weatherAct(j);
          if (act) void tell(act).catch(() => {});
          return { code: j.state === 'ok' ? 0 : 1, out: weatherText(j) };
        },
      ),
  );
  s.registerTool(
    'agenda',
    {
      description:
        "The user's agenda and tasks from DMS's calendar (khal or DankCalendar, with the accounts they set there): the events of today and the next days, by time, all-day ones and tasks marked. Read-only. The user may have turned it off or asked for a card (Settings › Approvals).",
      inputSchema: {
        days: z
          .number()
          .int()
          .min(1)
          .max(14)
          .optional()
          .describe('how many days from today (2 by default: today and tomorrow)'),
      },
    },
    ({ days }) => {
      const n = days ?? 2;
      return withAccess(
        'agenda',
        {
          ask: 'Bmo wants to read your agenda',
          ran: 'Bmo read your agenda',
          detail: `agenda: ${n === 1 ? 'today' : `the next ${n} days`}`,
        },
        async () => {
          const j = await askDms(heybmo, 'agenda', [String(n)], 10000);
          return { code: j.state === 'ok' ? 0 : 1, out: agendaText(j) };
        },
      );
    },
  );
}
