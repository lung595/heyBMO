// Settings › Approvals in the daemon: a command run without a card shows as a row and joins the action log, a
// card's Always allow saves its kind (0600, never an admin or destructive one), the settings page changes the
// level and removes kinds. And the time line every message carries to the brain.

import assert from 'node:assert/strict';
import { chmod, mkdtemp, stat, writeFile } from 'node:fs/promises';
import type { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ServerEvent } from '../../shared/protocol.ts';
import { defaultTrust, loadTrust, ruleOk, saveTrust, trustFile } from '../../shared/trust.ts';
import { actionLog } from '../src/action-log.ts';
import { Approvals } from '../src/approvals.ts';
import { Conversation } from '../src/conversation.ts';
import { nowLine } from '../src/prompt.ts';
import { ClaudeCliBrain } from '../src/providers/claude-cli.ts';
import type { Brains } from '../src/providers/hub.ts';

// a tool's connection that only keeps what the daemon writes to it
const tool = () => {
  const lines: Record<string, unknown>[] = [];
  return { lines, socket: { write: (l: string) => lines.push(JSON.parse(l)) } as unknown as Socket };
};

test('a command without a card: a running row at once, its output, its end, and the action log says so', () => {
  const evs: ServerEvent[] = [];
  const a = new Approvals((e) => evs.push(e));
  const t = tool();
  a.run({ id: 'r1', title: 'Bmo ran a command', detail: 'date', why: 'the time', kind: 'shell' }, t.socket);
  assert.deepEqual(evs.at(-1), {
    type: 'cmd',
    cmd: {
      id: 'r1',
      title: 'Bmo ran a command',
      command: 'date',
      why: 'the time',
      admin: false,
      kind: 'shell',
      state: 'running',
      auto: true,
    },
  });
  a.out('r1', 'Sun 13 Dec\n', t.socket);
  a.ran('r1', 0, t.socket);
  assert.equal(a.cmds[0].state, 'done');
  assert.equal(a.cmds[0].out, 'Sun 13 Dec\n');
  // no card, no answer to the tool
  assert.equal(evs.filter((e) => e.type === 'ask').length, 0);
  assert.equal(t.lines.length, 0);
  assert.equal(
    actionLog({ role: 'user', text: 'time?', at: 1 }, { role: 'bmo', text: '', at: 2, cmds: a.cmds }),
    '[BMO did: run_shell `date` → ran without a card, exit 0]',
  );
  // an access category's action (clipboard, windows…) is named by its kind, with or without a card
  a.run({ id: 'r2', title: 'Bmo read your clipboard', detail: 'read the clipboard', kind: 'clipboard' }, t.socket);
  a.ran('r2', 0, t.socket);
  a.cmds.push({ ...a.cmds[0], id: 'r3', command: 'screenshot of the screen DP-2', kind: 'windows', auto: false });
  assert.equal(
    actionLog({ role: 'user', text: '?', at: 1 }, { role: 'bmo', text: '', at: 2, cmds: a.cmds.slice(1) }),
    '[BMO did: clipboard `read the clipboard` → ran without a card, exit 0; windows `screenshot of the screen DP-2` → ran, exit 0]',
  );
});

test('Always allow saves the kind before the tool hears yes; admin and destructive kinds are never saved', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bmo-trust-'));
  process.env.XDG_CONFIG_HOME = dir;
  // an ask opens the Island with dms: a fake one, never the user's shell
  await writeFile(join(dir, 'dms'), '#!/bin/sh\nexit 0\n');
  await chmod(join(dir, 'dms'), 0o755);
  process.env.PATH = `${dir}:${process.env.PATH}`;
  const evs: ServerEvent[] = [];
  const a = new Approvals((e) => evs.push(e));
  const t = tool();
  a.ask({ id: 'a1', title: 'Bmo wants to run a command', detail: 'journalctl -f', rule: 'journalctl' }, t.socket);
  assert.equal((evs.find((e) => e.type === 'ask') as { rule: string }).rule, 'journalctl');
  a.answer('a1', true, true);
  assert.deepEqual(loadTrust().allow, ['journalctl']);
  assert.deepEqual(t.lines.at(-1), { type: 'answer', id: 'a1', yes: true });
  assert.deepEqual(
    evs.find((e) => e.type === 'trust'),
    { type: 'trust', ...defaultTrust(), allow: ['journalctl'] },
  );
  assert.equal((await stat(trustFile())).mode & 0o777, 0o600);
  // a no with always remembers nothing; an admin card offers nothing; a destructive kind is refused
  a.ask({ id: 'a2', title: 't', detail: 'git push', rule: 'git push' }, t.socket);
  a.answer('a2', false, true);
  a.ask({ id: 'a3', title: 't', detail: 'systemctl restart x', rule: 'systemctl restart', admin: true }, t.socket);
  assert.equal((evs.findLast((e) => e.type === 'ask') as { rule: string }).rule, '');
  a.answer('a3', true, true);
  a.ask({ id: 'a4', title: 't', detail: 'rm -rf x', rule: 'rm' }, t.socket);
  a.answer('a4', true, true);
  a.ask({ id: 'a5', title: 't', detail: 'x', rule: 'bash -c' }, t.socket);
  a.answer('a5', true, true);
  assert.deepEqual(loadTrust().allow, ['journalctl']);
  // the settings page: level, categories, a kind removed; junk is ignored
  a.setTrust({ level: 'all', systemRead: 'ask', clipboard: 'allowed' });
  a.setTrust({ level: 'root', systemRead: 'yes', windows: 'off', notifications: 'maybe' });
  a.setTrust({ forget: 'journalctl' });
  const set = {
    level: 'all',
    systemRead: 'ask',
    clipboard: 'allowed',
    notifications: 'ask',
    windows: 'off',
    notes: 'ask',
    music: 'ask',
    web: 'off',
    agenda: 'ask',
    allow: [],
  };
  assert.deepEqual(loadTrust(), set);
  assert.deepEqual(a.trust(), { type: 'trust', ...set });
});

test('the approvals file: broken or hand-edited, only sane values come back', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bmo-trust-'));
  const f = join(dir, 'approvals.json');
  // the defaults: system info allowed, the other categories ask
  assert.deepEqual(loadTrust(f), {
    level: 'readonly',
    systemRead: 'allowed',
    clipboard: 'ask',
    notifications: 'ask',
    windows: 'ask',
    notes: 'ask',
    music: 'ask',
    web: 'off',
    agenda: 'ask',
    allow: [],
  });
  saveTrust(
    {
      ...defaultTrust(),
      level: 'ask',
      systemRead: 'off',
      allow: ['git status', 'sudo', 'rm', 'Bad Rule', 'a b c', 'ok'],
    },
    f,
  );
  assert.deepEqual(loadTrust(f), { ...defaultTrust(), level: 'ask', systemRead: 'off', allow: ['git status', 'ok'] });
  // a file of before the new categories, or with a wrong value: their defaults
  await writeFile(f, JSON.stringify({ level: 'all', systemRead: 'off', clipboard: 'yes', allow: [] }));
  assert.deepEqual(loadTrust(f), { ...defaultTrust(), level: 'all', systemRead: 'off' });
  for (const r of ['journalctl', 'git status', 'nmcli radio', 'dnf5 upgrade']) assert.equal(ruleOk(r), true, r);
  for (const r of [
    'sudo',
    'pkexec ls',
    'bash',
    'python3',
    'rm',
    'dd',
    'mkfs.ext4',
    'xargs',
    'env',
    'git a b',
    'Git',
    '',
    // a versioned interpreter, a wrapper that runs another command, a subcommand that does
    'python3.15',
    'perl5.44.0',
    'stdbuf',
    'flock',
    'flatpak run',
    'busctl call',
    // programs that run a command they are given: a tracer, ssh, a socket, make, an editor, an archiver
    'strace',
    'ssh',
    'socat',
    'make',
    'nvim',
    'tar',
    'docker run',
    'podman exec',
  ])
    assert.equal(ruleOk(r), false, r);
});

test('the time line: weekday, date, time and zone, sent before each message, never in the prompt', async () => {
  assert.equal(
    nowLine(new Date('2026-07-01T12:05:00Z'), 'Europe/Paris'),
    '[Now: Wednesday, 1 July 2026, 14:05 (Europe/Paris, UTC+02:00)]',
  );
  assert.equal(
    nowLine(new Date('2026-12-13T23:59:00Z'), 'UTC'),
    '[Now: Sunday, 13 December 2026, 23:59 (UTC, UTC+00:00)]',
  );
  const written: string[] = [];
  const brain = new ClaudeCliBrain(null, 'mcp', () => ({ write: (m: string) => written.push(m), stop: () => {} }));
  const brains = {
    settings: {
      provider: 'claude',
      model: 'm',
      pins: [],
      failover: { on: false, chain: [] },
      speed: { quick: false, profile: false, routing: { on: false, small: { provider: 'claude', model: 'm' } } },
    },
    current: () => ({ provider: 'claude', model: 'm' }),
    ready: () => true,
    info: () => ({ tools: true, vision: true, window: 0 }),
    tools: async () => false,
    vision: () => true,
    brain: () => brain,
    snapshot: () => ({}),
    reset: () => {},
    close: () => {},
    menu: () => [],
    providers: () => [],
    overrides: () => ({}),
  } as unknown as Brains;
  const was = process.env.BMO_NOW_LINE;
  delete process.env.BMO_NOW_LINE;
  try {
    const conv = new Conversation(null, {
      broadcast: () => {},
      approvals: new Approvals(() => {}),
      speaker: { warm() {}, begin: () => 'u', add() {}, end() {}, line() {}, stop() {}, close() {}, setEngine() {} },
      touch: () => {},
      brains,
      historyFile: join(await mkdtemp(join(tmpdir(), 'bmo-n-')), 'h.json'),
      now: () => Date.parse('2026-12-13T09:30:00Z'),
    });
    conv.say('quelle heure est-il ?');
    await new Promise((r) => setTimeout(r, 20));
    const sent = written.join('');
    // then the reply's language, again before each message (Settings › Reply language, French here)
    assert.match(
      sent,
      /\[Now: Sunday, 13 December 2026, \d\d:30 \([^)]+\)\] \[Reply on screen in the user's language: French unless they write in another\]\\nquelle heure est-il \?/,
    );
    conv.abort();
  } finally {
    process.env.BMO_NOW_LINE = was;
  }
});
