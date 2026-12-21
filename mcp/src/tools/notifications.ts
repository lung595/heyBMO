// The desktop's notifications, through DMS: read the latest ones (from the history DMS keeps) and whether
// do-not-disturb is on, send the user one, turn do-not-disturb on or off. All of it belongs to the Notifications
// access category of Settings › Approvals (off, ask by default, allowed).
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { withAccess } from '../island.ts';
import { type Run, run, text } from '../run.ts';

// Where DMS keeps the notifications it showed, newest first ({notifications: [{appName, summary, body, timestamp}]})
export const historyFile = () =>
  join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'dms/notification_history.json');

type Note = { appName?: string; summary?: string; body?: string; timestamp?: number };

// do-not-disturb, then one line per notification: local time, app, title — text
// hours: only those of the last hours (what came while the user was away)
export async function recent(n: number, hours?: number): Promise<Run> {
  const dnd = await run('dms', ['ipc', 'call', 'notifications', 'getDoNotDisturb']);
  let list: Note[];
  try {
    list = JSON.parse(await readFile(historyFile(), 'utf8')).notifications;
    if (!Array.isArray(list)) throw new Error();
  } catch {
    return { code: 1, out: 'DMS has no notification history to read' };
  }
  const lines = list
    .filter((x) => x && typeof x === 'object')
    .filter((x) => !hours || (Number(x.timestamp) || 0) >= Date.now() - hours * 3600_000)
    .sort((a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0))
    .slice(0, n)
    .map((x) => {
      const at = x.timestamp ? new Date(Number(x.timestamp)).toLocaleString('sv-SE').slice(0, 16) : '?';
      const line = `${at} ${x.appName || '?'}: ${x.summary ?? ''}${x.body ? ` — ${x.body}` : ''}`;
      return line.replace(/\s+/g, ' ').slice(0, 300);
    });
  return {
    code: 0,
    out: [
      `do not disturb: ${dnd.out.trim() === 'true' ? 'on' : 'off'}`,
      ...(lines.length ? lines : [hours ? `no notification in the last ${hours} h` : 'no notification']),
    ].join('\n'),
  };
}

export function registerNotifications(s: McpServer): void {
  s.registerTool(
    'notifications',
    {
      description:
        "The desktop's notifications: read the latest ones and whether do-not-disturb is on (secrets come back masked); send the user a notification; turn do-not-disturb on (for some minutes, or until turned off) or off. " +
        'The user may have turned this off, or asked for a card each time (Settings › Permissions).',
      inputSchema: {
        action: z.enum(['read', 'send', 'dnd']),
        count: z.number().int().min(1).max(50).optional().describe('read: how many, newest first (10 by default)'),
        hours: z
          .number()
          .min(1)
          .max(168)
          .optional()
          .describe('read: only those of the last hours, for "what came while I was away" (with count 50)'),
        title: z.string().optional().describe('send: the title'),
        body: z.string().optional().describe('send: the text under it'),
        on: z.boolean().optional().describe('dnd: true turns do-not-disturb on, false off'),
        minutes: z
          .number()
          .int()
          .min(1)
          .max(1440)
          .optional()
          .describe('dnd on: for how long; omit for until turned off'),
      },
    },
    async ({ action, count, hours, title, body, on, minutes }) => {
      if (action === 'read') {
        const n = count ?? 10;
        return withAccess(
          'notifications',
          {
            ask: 'Bmo wants to read your notifications',
            ran: 'Bmo read your notifications',
            detail: `read the last ${n} notifications${hours ? ` of the last ${hours} h` : ''}`,
          },
          () => recent(n, hours),
        );
      }
      if (action === 'send') {
        if (!title) return text('send needs a title', true);
        return withAccess(
          'notifications',
          {
            ask: 'Bmo wants to send you a notification',
            ran: 'Bmo sent you a notification',
            detail: `send: ${title}${body ? ` — ${body}` : ''}`,
          },
          () => run('notify-send', ['-a', 'BMO', title, body ?? '']),
        );
      }
      if (on === undefined) return text('dnd needs on: true or false', true);
      const args = !on
        ? ['disableDoNotDisturb']
        : minutes
          ? ['enableDoNotDisturbFor', String(minutes)]
          : ['enableDoNotDisturbIndefinitely'];
      const what = on ? `on${minutes ? ` for ${minutes} min` : ''}` : 'off';
      return withAccess(
        'notifications',
        {
          ask: 'Bmo wants to change do-not-disturb',
          ran: 'Bmo changed do-not-disturb',
          detail: `do not disturb ${what}`,
        },
        () => run('dms', ['ipc', 'call', 'notifications', ...args]),
      );
    },
  );
}
