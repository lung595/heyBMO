// system_info: the PC's state without a shell (system/info.ts). It belongs to the "System (read)" access category
// of Settings › Approvals: off, ask (a card) or allowed (the default: no card, it only reads; the chat shows its row).
// install_updates: the whole update in one call, on run_shell's admin card (pkexec, the password in its own dialog),
// then DMS's plugins as the user (system/updates.ts: never one with local changes).
import { homedir } from 'node:os';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { gate, withAccess } from '../island.ts';
import { ok, type Run, refusal, run, stream, text } from '../run.ts';
import { DEFAULT_PARTS, forgetUpdates, PARTS, systemInfo } from '../system/info.ts';
import { changeLines, diff, dnfPlanned, flatpakFailed, snapshot, updatePlugins } from '../system/updates.ts';

const DNF = ['dnf', 'upgrade', '--refresh', '-y'];
const FLATPAK = ['flatpak', 'update', '-y', '--noninteractive'];
const PLUGINS = 'dms plugins update <each plugin with an update; one with local changes is kept>';
// a step's word and its last lines, enough to say what changed or why it failed
const said = (name: string, r: Run) =>
  `${name}: ${r.code === 0 ? 'done' : `failed (exit ${r.code})`}\n${r.out.split('\n').slice(-6).join('\n')}`;

export function registerSystem(s: McpServer): void {
  s.registerTool(
    'system_info',
    {
      description:
        "Read the PC's state, read-only, without a command: os (Fedora version, kernel), load (uptime, load), memory (RAM, swap), temps (CPU, NVMe, GPU…), disks (usage), battery (PC and devices, AC), gpu (use, temperature, VRAM), network (addresses, active connections), processes (heaviest by CPU and RAM), updates (dnf/rpm-ostree and flatpak pending counts; slow the first time, then kept 10 min). " +
        'Always prefer it to run_shell for these. Without parts: everything but updates.',
      inputSchema: {
        parts: z.array(z.enum(PARTS)).optional().describe('What to read; omit for everything but updates.'),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ parts }) => {
      const want = parts?.length ? parts : DEFAULT_PARTS;
      return withAccess(
        'systemRead',
        {
          ask: 'Bmo wants to read the system info',
          ran: 'Bmo read the system info',
          detail: `system info: ${want.join(', ')}`,
        },
        async () => ({ code: 0, out: await systemInfo(want) }),
      );
    },
  );

  s.registerTool(
    'install_updates',
    {
      description:
        'Install all pending updates: system packages (dnf, as admin), Flatpak apps, then the DMS plugins (never one with local changes: it is kept and listed), after the user says yes on a card; says whether a restart is needed and, one per line after "changes:", each package, app or plugin updated, installed, removed, failed or kept (name, before, after, result). To only see what is pending, use system_info with part updates.',
      inputSchema: {},
      annotations: { destructiveHint: true },
    },
    async () => {
      const { yes, io } = await gate(
        {
          title: 'Bmo wants to run a command as admin',
          detail: `${DNF.join(' ')}\n${FLATPAK.join(' ')}\n${PLUGINS}`,
          why: 'Install the pending updates: system packages, Flatpak apps, then the DMS plugins.',
          admin: true,
          kind: 'shell',
        },
        false,
      );
      if (!yes) return refusal(yes);
      // one row for both steps: the first one's end does not close it
      const held = io ? { ...io, done: () => {} } : null;
      const before = await snapshot();
      const dnf = await stream('pkexec', DNF, homedir(), held);
      // pkexec: 126 the dialog was closed, 127 not authorised
      if (dnf.code === 126 || dnf.code === 127) {
        io?.done(dnf.code);
        return text('The password dialog was closed: nothing was installed.', true);
      }
      const flat = await stream(FLATPAK[0], FLATPAK.slice(1), homedir(), held);
      const plugins = await updatePlugins();
      io?.done(dnf.code || flat.code || plugins.run.code);
      await forgetUpdates();
      const after = await snapshot();
      const changes = [
        ...(dnf.code ? dnfPlanned(dnf.out, after.rpm) : []),
        ...flatpakFailed(flat.out, after.apps),
        ...diff(before.rpm, after.rpm),
        ...diff(before.apps, after.apps),
        ...plugins.changes,
      ];
      const boot = (await run('dnf', ['needs-restarting', '-r'])).out;
      const restart = /reboot is required/i.test(boot)
        ? 'yes (ask before restarting)'
        : /should not be necessary/i.test(boot)
          ? 'no'
          : 'unknown';
      return ok({
        code: dnf.code || flat.code || plugins.run.code,
        out: `${said('system packages', dnf)}\n${said('Flatpak apps', flat)}\n${said('DMS plugins', plugins.run)}\nrestart needed: ${restart}\n${changeLines(changes)}`,
      });
    },
  );
}
