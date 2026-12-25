// The arguments and the environment claude runs with, and the reply language they carry.
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { BRAIN_DIR } from '../src/config.ts';
import { systemPrompt } from '../src/prompt.ts';
import { ClaudeSession, claudeArgs, claudeEnv } from '../src/session.ts';

test('reply language: fr and en tip unclear words, auto and junk keep the plain line', () => {
  const prompt = (lang?: string) => {
    const a = claudeArgs('m', 's', { lang });
    return a[a.indexOf('--system-prompt') + 1];
  };
  assert.match(prompt('fr'), /French unless they clearly use another/);
  assert.match(prompt('en'), /English unless they clearly use another/);
  for (const l of ['auto', undefined, 'xx', 'toString', '__proto__'])
    assert.match(prompt(l), /^- Answer in the language the user writes or speaks to you in\.$/m);
});

test('every reply starts with the spoken English block, and the reply language rules stay', () => {
  const a = claudeArgs('m', 's', { lang: 'fr' });
  const p = a[a.indexOf('--system-prompt') + 1];
  assert.match(p, /always starts with a <say mood="\.\.\.">\.\.\.<\/say> block/);
  assert.match(p, /The block is always in English/);
  assert.match(p, /French unless they clearly use another/);
  assert.match(p, /You are BMO/);
});

test("the spoken block's language follows Settings › Spoken language, English by default", () => {
  const p = (spoken?: 'fr' | 'en' | 'auto') => systemPrompt('fr', { spoken });
  assert.equal(p(), p('en'));
  assert.match(p('en'), /The block is always in English[\s\S]*The block stays English\./);
  assert.match(p('fr'), /The block is always in French[\s\S]*BMO a mis la musique en pause[\s\S]*stays French\./);
  assert.match(p('auto'), /language of the screen's text when that is French or English/);
  for (const l of ['fr', 'auto'] as const) assert.doesNotMatch(p(l), /always in English|stays English/);
  for (const l of ['en', 'fr', 'auto'] as const) assert.doesNotMatch(p(l), /\{\{/);
});

test('a saved session is resumed, a new one gets its id, fast lowers the effort', () => {
  const a = claudeArgs('m', '/srv.ts', { session: 's1', resume: true, fast: true });
  assert.deepEqual(a.slice(a.indexOf('--resume'), a.indexOf('--resume') + 2), ['--resume', 's1']);
  assert.deepEqual(a.slice(a.indexOf('--effort'), a.indexOf('--effort') + 2), ['--effort', 'low']);
  const b = claudeArgs('m', '/srv.ts', { session: 's2' });
  assert.equal(b[b.indexOf('--session-id') + 1], 's2');
  assert.equal(b.includes('--effort'), false);
  assert.ok(claudeArgs('m', '/srv.ts').includes('--no-session-persistence'));
  assert.match(b[b.indexOf('--mcp-config') + 1], /"args":\["\/srv.ts"\]/);
});

test("only bmo-pc: no other MCP server, and none of the user's claude.ai connectors", () => {
  const a = claudeArgs('m', '/srv.ts');
  assert.ok(a.includes('--strict-mcp-config'));
  assert.deepEqual(Object.keys(JSON.parse(a[a.indexOf('--mcp-config') + 1]).mcpServers), ['bmo-pc']);
  const env = claudeEnv({ PATH: '/bin', ENABLE_CLAUDEAI_MCP_SERVERS: 'true' });
  assert.deepEqual(env, { PATH: '/bin', ENABLE_CLAUDEAI_MCP_SERVERS: 'false' });
});

// a claude that answers each line with what it was started with
const CLAUDE = `#!/usr/bin/env node
require('readline').createInterface({ input: process.stdin }).on('line', () => {
  const seen = { connectors: process.env.ENABLE_CLAUDEAI_MCP_SERVERS ?? null, cwd: process.cwd(), args: process.argv.slice(2), as: require('path').basename(process.argv[1]) };
  console.log(JSON.stringify({ type: 'result', result: JSON.stringify(seen) }));
});
`;

test('the claude process starts in the brain folder, as bmo-brain, with the connectors off', async () => {
  const bin = await mkdtemp(join(tmpdir(), 'bmo-cli-'));
  await writeFile(join(bin, 'claude'), CLAUDE);
  await chmod(join(bin, 'claude'), 0o755);
  await mkdir(BRAIN_DIR, { recursive: true });
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  try {
    const seen = await new Promise<string>((done, fail) => {
      const s = new ClaudeSession(() => claudeArgs('m', '/srv.ts'), {
        delta() {},
        tool() {},
        toolEnd() {},
        result: (r) => {
          s.stop();
          done(r.result);
        },
        resumeLost() {},
        exit: (m) => fail(new Error(m)),
      });
      s.write('{}\n');
    });
    const got = JSON.parse(seen);
    assert.equal(got.connectors, 'false');
    assert.equal(got.cwd, BRAIN_DIR);
    // through its link, so the process list tells BMO's claude from the user's
    assert.equal(got.as, 'bmo-brain');
    assert.ok(got.args.includes('--strict-mcp-config'));
  } finally {
    process.env.PATH = path;
  }
});
