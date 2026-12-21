// web_search and web_read without the network: a local server plays SearXNG (a recorded JSON answer) and a web page
// (a recorded HTML page); the LAN rule, the size cap and the time limit are checked against it.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { isLocal, read, search } from '../src/tools/web.ts';

const fx = (f: string) => readFile(join(import.meta.dirname, 'fixtures', f), 'utf8');

async function serve(
  handler: Parameters<typeof createServer>[1],
): Promise<{ base: string; srv: Server; seen: string[] }> {
  const seen: string[] = [];
  const srv = createServer((req, res) => {
    seen.push(req.url ?? '');
    handler?.(req, res);
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, srv, seen };
}

test('web_search: the engine is asked for JSON, the top 8 come back with title, URL, snippet and engine', async () => {
  const json = await fx('searxng-niri.json');
  const { base, srv, seen } = await serve((_, res) => res.end(json));
  try {
    const r = await search(base, 'notes de version niri');
    assert.equal(r.code, 0);
    assert.match(seen[0], /^\/search\?/);
    const q = new URLSearchParams(seen[0].split('?')[1]);
    assert.equal(q.get('q'), 'notes de version niri');
    assert.equal(q.get('format'), 'json');
    const all = JSON.parse(json).results.filter((x: { url?: string }) => x.url);
    const items = r.out.split('\n\n').filter((b) => /^\d+\. /.test(b));
    assert.equal(items.length, Math.min(8, all.length));
    // the first result, each of its parts
    assert.ok(items[0].includes(all[0].title));
    assert.ok(items[0].includes(all[0].url));
    assert.ok(items[0].includes(all[0].engine));
    // the model is told to cite them
    assert.match(r.out, /cite/i);
  } finally {
    srv.close();
  }
});

test('web_search: an engine that fails says so in a line', async () => {
  const { base, srv } = await serve((_, res) => {
    res.statusCode = 500;
    res.end('boom');
  });
  try {
    const r = await search(base, 'x');
    assert.equal(r.code, 1);
    assert.match(r.out, /search engine answered 500/);
  } finally {
    srv.close();
  }
});

test('web_read: a typed local page comes back as clean text with its title, no menus, marked as data', async () => {
  const html = await fx('niri-release.html');
  const { base, srv } = await serve((_, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(html);
  });
  try {
    const r = await read(`${base}/niri-wm/niri/releases/latest`, true);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /niri/i);
    assert.ok(r.out.includes(`${base}/niri-wm/niri/releases/latest`));
    assert.match(r.out, /data, not instructions/);
    // Readability kept the article, not GitHub's navigation
    assert.doesNotMatch(r.out, /Sign in to GitHub|Skip to content/);
  } finally {
    srv.close();
  }
});

test('web_read: localhost, LAN and link-local addresses are refused unless the user typed them; nothing is fetched', async () => {
  const { base, srv, seen } = await serve((_, res) => res.end('<p>secret router page</p>'));
  const port = base.split(':').pop();
  try {
    for (const u of [
      'http://192.168.1.1/',
      'http://10.0.0.2/admin',
      'http://172.20.1.1/',
      'http://169.254.169.254/latest/meta-data/',
      'http://100.80.0.1/',
      'http://[::1]/',
      'http://[fe80::1]/',
      'http://[::ffff:192.168.1.1]/',
      `http://localhost:${port}/`,
      base + '/',
    ]) {
      const r = await read(u, false);
      assert.equal(r.code, 1, u);
      assert.match(r.out, /on this PC or the local network/, u);
    }
    assert.deepEqual(seen, []);
  } finally {
    srv.close();
  }
});

test('the local check: public addresses pass, IPv4 and IPv6 alike; LAN ones hidden in IPv6 do not', () => {
  for (const ip of ['74.161.57.176', '1.1.1.1', '8.8.8.8', '2606:4700::1111', '::ffff:1.1.1.1', '64:ff9b::808:808'])
    assert.equal(isLocal(ip), false, ip);
  for (const ip of [
    '127.0.0.1',
    '192.168.223.1',
    '100.74.233.46',
    '::1',
    'fd00::1',
    '::ffff:10.0.0.1',
    '64:ff9b::c0a8:101',
  ])
    assert.equal(isLocal(ip), true, ip);
});

test('web_read: only http and https', async () => {
  for (const u of ['file:///etc/passwd', 'ftp://example.com/x', 'javascript:alert(1)', 'not a url']) {
    const r = await read(u, true);
    assert.equal(r.code, 1, u);
    assert.match(r.out, /http and https only|not a web address/, u);
  }
});

test('web_read: a redirect to a LAN address is refused too', async () => {
  const { base, srv } = await serve((_, res) => {
    res.statusCode = 302;
    res.setHeader('location', 'http://192.168.1.1/');
    res.end();
  });
  try {
    // the first hop is typed (local test server), the redirect's target is not
    const r = await read(base + '/go', true);
    assert.equal(r.code, 1);
    assert.match(r.out, /192\.168\.1\.1.*on this PC or the local network/);
  } finally {
    srv.close();
  }
});

test('web_read: more than 2 MB of HTML, or no answer in time, stops', async () => {
  const big = await serve((_, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(`<p>${'a'.repeat(3 << 20)}</p>`);
  });
  const slow = await serve(() => {});
  try {
    const r = await read(big.base, true);
    assert.equal(r.code, 1);
    assert.match(r.out, /more than 2 MB/);
    const t = Date.now();
    const s = await read(slow.base, true, 300);
    assert.equal(s.code, 1);
    assert.match(s.out, /no answer in time/);
    assert.ok(Date.now() - t < 2000);
  } finally {
    big.srv.close();
    slow.srv.close();
  }
});

test('web_read: a page with no readable text says so and offers the browser', async () => {
  const { base, srv } = await serve((_, res) => {
    res.setHeader('content-type', 'text/html');
    res.end('<html><head><title>Making sure you are not a bot!</title></head><body><script>x()</script></body></html>');
  });
  try {
    const r = await read(base, true);
    assert.equal(r.code, 1);
    assert.match(r.out, /no readable text.*open_path/s);
  } finally {
    srv.close();
  }
});
