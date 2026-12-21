// BMO's own SearXNG: started with podman on the first search (bound to 127.0.0.1, a fresh secret each start), ready
// once /healthz answers, stopped when the daemon sleeps; a clear line when podman or the image is missing. A fake
// podman records what it is asked: no container runs in a test.
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { IMAGE, NAME, Searxng } from '../src/searxng.ts';

type Call = string[];
function fakePodman(o: { missing?: boolean; noImage?: boolean } = {}) {
  const calls: Call[] = [];
  const exec = async (argv: string[]) => {
    calls.push(argv);
    if (o.missing) return { code: 127, out: 'spawn podman ENOENT' };
    if (argv[1] === 'image' && argv[2] === 'exists') return { code: o.noImage ? 1 : 0, out: '' };
    return { code: 0, out: argv[1] === 'run' ? 'abc123' : '' };
  };
  return { calls, exec };
}
const tmp = () => mkdtemp(join(tmpdir(), 'bmo-searxng-'));

test('no podman: one line that says what to install and where, nothing else runs', async () => {
  const p = fakePodman({ missing: true });
  const s = new Searxng({ exec: p.exec, dir: await tmp(), healthy: async () => true });
  const r = await s.url();
  assert.ok('error' in r);
  assert.equal(r.error.split('\n').length, 1);
  assert.match(r.error, /needs podman.*Settings › System › Dependencies/);
  assert.equal(p.calls.length, 1);
});

test('no image yet: says to get it in Dependencies, never pulls it during a chat', async () => {
  const p = fakePodman({ noImage: true });
  const s = new Searxng({ exec: p.exec, dir: await tmp(), healthy: async () => true });
  const r = await s.url();
  assert.ok('error' in r);
  assert.match(r.error, /SearXNG.*not downloaded yet.*Settings › System › Dependencies/);
  assert.ok(!p.calls.some((c) => c.includes('pull') || c.includes('run')));
});

test('first search: one container on 127.0.0.1 with a fresh secret, ready on /healthz; stop removes it', async () => {
  const p = fakePodman();
  const dir = await tmp();
  const asked: string[] = [];
  let up = 0;
  const s = new Searxng({
    exec: p.exec,
    dir,
    port: async () => 18888,
    healthy: async (u) => {
      asked.push(u);
      return ++up > 2;
    },
    stepMs: 1,
  });
  // two searches at once start one container
  const [a, b] = await Promise.all([s.url(), s.url()]);
  assert.deepEqual(a, { url: 'http://127.0.0.1:18888' });
  assert.deepEqual(b, a);
  assert.equal(asked[0], 'http://127.0.0.1:18888/healthz');
  const run = p.calls.find((c) => c[1] === 'run') as string[];
  assert.ok(run, 'podman run');
  assert.equal(p.calls.filter((c) => c[1] === 'run').length, 1);
  assert.ok(run.includes('--rm'));
  assert.equal(run[run.indexOf('--name') + 1], NAME);
  assert.equal(run[run.indexOf('-p') + 1], '127.0.0.1:18888:8080');
  assert.equal(run.at(-1), IMAGE);
  const settings = await readFile(join(dir, 'searxng', 'settings.yml'), 'utf8');
  assert.match(settings, /formats:\s*\n\s*- html\s*\n\s*- json/);
  assert.match(settings, /limiter: false/);
  const secret = settings.match(/secret_key: "([0-9a-f]+)"/)?.[1];
  assert.equal(secret?.length, 64);
  // a later search reuses it
  assert.deepEqual(await s.url(), a);
  assert.equal(p.calls.filter((c) => c[1] === 'run').length, 1);
  await s.stop();
  assert.deepEqual(p.calls.at(-1)?.slice(1, 3), ['stop', '--time']);
  assert.equal(p.calls.at(-1)?.at(-1), NAME);
  // the next start gets a new secret
  await s.url();
  const again = (await readFile(join(dir, 'searxng', 'settings.yml'), 'utf8')).match(/secret_key: "([0-9a-f]+)"/)?.[1];
  assert.notEqual(again, secret);
  await s.stop();
});

test('stop with nothing started runs nothing; a container that never gets ready is stopped and said', async () => {
  const p = fakePodman();
  const s = new Searxng({
    exec: p.exec,
    dir: await tmp(),
    port: async () => 18889,
    healthy: async () => false,
    stepMs: 1,
    waitMs: 20,
  });
  await s.stop();
  assert.equal(p.calls.length, 0);
  const r = await s.url();
  assert.ok('error' in r);
  assert.match(r.error, /did not start/);
  assert.equal(p.calls.at(-1)?.[1], 'stop');
});
