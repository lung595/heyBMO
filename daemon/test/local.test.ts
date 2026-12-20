// The built-in local AI with no network: the hardware read and the builds it picks, a download resumed and checked,
// llama.cpp installed from a fake GitHub (a build that sees no GPU, a bad checksum and an unsafe archive refused),
// models fetched from a fake Hugging Face (quant, projector, shards), llama-server run and stopped, and the `llama`
// brain answering through a fake llama-server in a sandboxed daemon. The picks and the catalogue: picks.test.ts.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, copyFile, mkdir, mkdtemp, readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { arch, tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { download } from '../src/local/download.ts';
import { cudaNotice, install, installed, listDevices, unpack } from '../src/local/engine.ts';
import { detect, type Hardware, parseNvidia, pickBackends } from '../src/local/hardware.ts';
import { LocalAI } from '../src/local/local.ts';
import { choose, type HfFile, list, parseRef, pull, remove } from '../src/local/models.ts';
import { Runner, reap, serverArgs } from '../src/local/runner.ts';
import { startDaemon } from './fakes.ts';

const ROUTER = 'Qwen3.5-4B-Q4_K_M';
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const tmp = () => mkdtemp(join(tmpdir(), 'bmo-llama-'));
const cpu = arch() === 'arm64' ? 'arm64' : 'x64';

// ── A web server for files (Range, 416) and JSON, counting what it was asked ──

type Route = Buffer | object | ((url: string) => Buffer | object | undefined);
const web: { server: Server; url: string; routes: Map<string, Route>; asked: string[]; noRange: boolean } = {
  server: createServer(),
  url: '',
  routes: new Map(),
  asked: [],
  noRange: false,
};
before(async () => {
  web.server.on('request', (req, res) => {
    const path = (req.url ?? '').split('?')[0];
    web.asked.push(`${path} ${req.headers.range ?? ''}`.trim());
    const r = web.routes.get(path);
    const body = typeof r === 'function' ? r(req.url ?? '') : r;
    if (!body) return res.writeHead(404).end();
    if (!Buffer.isBuffer(body))
      return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    const from = Number(/^bytes=(\d+)-$/.exec(req.headers.range ?? '')?.[1] ?? -1);
    if (from < 0 || web.noRange) return res.writeHead(200, { 'content-length': body.length }).end(body);
    if (from >= body.length) return res.writeHead(416).end();
    res.writeHead(206, { 'content-length': body.length - from }).end(body.subarray(from));
  });
  await new Promise<void>((r) => web.server.listen(0, '127.0.0.1', () => r()));
  web.url = `http://127.0.0.1:${(web.server.address() as { port: number }).port}`;
  process.env.BMO_LLAMA_RELEASES = `${web.url}/gh`;
  process.env.BMO_HF_URL = `${web.url}/hf`;
});
after(() => web.server.close());

// ── A tar.gz made by hand, so a test can put any path or link in it ──

function tarGz(entries: { name: string; data?: string; mode?: number; link?: string }[]): Buffer {
  const blocks: Buffer[] = [];
  for (const e of entries) {
    const data = Buffer.from(e.data ?? '');
    const h = Buffer.alloc(512);
    h.write(e.name, 0);
    h.write(`${(e.mode ?? 0o644).toString(8).padStart(7, '0')}\0`, 100);
    h.write('0000000\0', 108);
    h.write('0000000\0', 116);
    h.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124);
    h.write('00000000000\0', 136);
    h.write('        ', 148);
    h.write(e.link ? '2' : '0', 156);
    if (e.link) h.write(e.link, 157);
    h.write('ustar\0', 257);
    h.write('00', 263);
    h.write(
      `${h
        .reduce((n, b) => n + b, 0)
        .toString(8)
        .padStart(6, '0')}\0 `,
      148,
    );
    blocks.push(h, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}

// A llama-server that lists `devices`, writes its arguments beside itself, and answers /health, /models/load and a
// streamed chat ("Salut !")
const fakeServer = (devices: string) => `#!${process.execPath}
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const a = process.argv.slice(2);
if (a[0] === '--list-devices') { console.log('Available devices:' + ${JSON.stringify(devices)}); process.exit(0); }
fs.writeFileSync(path.join(__dirname, 'argv.json'), JSON.stringify(a));
const arg = (k) => a[a.indexOf(k) + 1];
http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c)).on('end', () => {
    if (req.url === '/health') return res.end('{"status":"ok"}');
    if (req.url === '/models/load') { fs.appendFileSync(path.join(__dirname, 'loads'), body + '\\n'); return res.end('{}'); }
    if (req.url === '/v1/chat/completions') {
      const b = JSON.parse(body);
      fs.appendFileSync(path.join(__dirname, 'chats'), b.model + '\\n');
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const out = (o) => res.write('data: ' + JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: b.model, ...o }) + '\\n\\n');
      out({ choices: [{ index: 0, delta: { role: 'assistant', content: 'Salut !' }, finish_reason: null }] });
      out({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] });
      out({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } });
      return res.end('data: [DONE]\\n\\n');
    }
    res.statusCode = 404;
    res.end();
  });
}).listen(Number(arg('--port')), arg('--host'));
`;

const NVIDIA: Hardware = {
  gpus: [{ vendor: 'nvidia', name: 'RTX 5080', vramMiB: 16303, shared: false }],
  ramMiB: 30000,
  ramGBs: 96,
  cores: 16,
  glibc: '2.44',
  vulkan: true,
  nvidia: { driver: 620, cap: 12 },
};

// ── Hardware ──

// a stopped server is gone (reaped) within 3 s
const stopped = async (pid: number) => {
  const alive = () => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  for (let i = 0; i < 150 && alive(); i++) await new Promise((done) => setTimeout(done, 20));
  assert.ok(!alive(), `llama-server ${pid} still runs`);
};

test('nvidia-smi is read, and the builds to try follow the driver, the GPU and glibc', async () => {
  const nv = parseNvidia('NVIDIA GeForce RTX 5080, 16303, 620.85.02, 12.0\n');
  assert.deepEqual(nv.nvidia, { driver: 620, cap: 12 });
  assert.equal(nv.gpus[0].vramMiB, 16303);
  assert.deepEqual(parseNvidia(''), { gpus: [], nvidia: null });
  assert.deepEqual(pickBackends(NVIDIA), ['cuda-13', 'cuda-12', 'vulkan', 'cpu']);
  // an old driver or a Pascal card: CUDA 12 only; an old glibc: no CUDA build at all
  assert.deepEqual(pickBackends({ ...NVIDIA, nvidia: { driver: 550, cap: 8.6 } }), ['cuda-12', 'vulkan', 'cpu']);
  assert.deepEqual(pickBackends({ ...NVIDIA, nvidia: { driver: 590, cap: 6.1 } }), ['cuda-12', 'vulkan', 'cpu']);
  assert.deepEqual(pickBackends({ ...NVIDIA, glibc: '2.35' }), ['vulkan', 'cpu']);
  // AMD and Intel through Vulkan; no Vulkan loader or no GPU: the CPU
  const amd: Hardware = {
    ...NVIDIA,
    gpus: [{ vendor: 'amd', name: 'AMD GPU', vramMiB: 16368, shared: false }],
    nvidia: null,
  };
  assert.deepEqual(pickBackends(amd), ['vulkan', 'cpu']);
  assert.deepEqual(pickBackends({ ...amd, vulkan: false }), ['cpu']);
  assert.deepEqual(pickBackends({ ...amd, gpus: [] }), ['cpu']);
  // sysfs: an AMD card with its own memory, an Intel iGPU that shares the RAM
  const sys = await tmp();
  for (const [card, vendor, vram] of [
    ['card0', '0x1002', String(8 * 2 ** 30)],
    ['card1', '0x8086', ''],
  ]) {
    await mkdir(join(sys, card, 'device'), { recursive: true });
    await writeFile(join(sys, card, 'device/vendor'), `${vendor}\n`);
    if (vram) await writeFile(join(sys, card, 'device/mem_info_vram_total'), vram);
  }
  await mkdir(join(sys, 'card0-DP-1'));
  const hw = await detect(sys);
  assert.deepEqual(
    hw.gpus.filter((g) => g.vendor !== 'nvidia').map((g) => [g.vendor, g.shared, g.vramMiB]),
    [
      ['amd', false, 8192],
      ['intel', true, Math.round(hw.ramMiB / 2)],
    ],
  );
  assert.match(hw.glibc, /^2\.\d+$/);
});

// ── Downloads ──

test('a download resumes from its .part, starts over when the server ignores the range, and must match its sha256', async () => {
  const dir = await tmp();
  const data = Buffer.from('x'.repeat(5000) + 'y'.repeat(5000));
  web.routes.set('/f/model.gguf', data);
  const file = join(dir, 'model.gguf');
  await writeFile(`${file}.part`, data.subarray(0, 4000));
  web.asked.length = 0;
  const seen: number[] = [];
  await download(`${web.url}/f/model.gguf`, file, { sha256: sha(data), progress: (d) => seen.push(d) });
  assert.deepEqual(web.asked, ['/f/model.gguf bytes=4000-']);
  assert.equal(seen.at(-1), 10000);
  assert.deepEqual(await readFile(file), data);
  // a .part already whole: 416, checked, named
  await writeFile(`${file}.part`, data);
  await download(`${web.url}/f/model.gguf`, file, { sha256: sha(data) });
  assert.deepEqual(await readFile(file), data);
  // a server without ranges sends it all again: the part is rewritten, not appended to
  web.noRange = true;
  await writeFile(`${file}.part`, 'garbage');
  await download(`${web.url}/f/model.gguf`, file, { sha256: sha(data) });
  web.noRange = false;
  assert.deepEqual(await readFile(file), data);
  // a wrong checksum: no file, no part
  await assert.rejects(
    download(`${web.url}/f/model.gguf`, join(dir, 'bad.gguf'), { sha256: sha('other') }),
    /checksum/,
  );
  assert.deepEqual((await readdir(dir)).sort(), ['model.gguf']);
  await assert.rejects(download(`${web.url}/f/none`, join(dir, 'none')), /404/);
});

// ── The engine ──

// A fake release b100 of the given archives (name → [archive, digest override])
function release(archives: Record<string, [Buffer, string?]>) {
  web.routes.set('/gh/latest', {
    tag_name: 'v1.1.1',
    assets: [{ name: 'nightly-tag.txt', browser_download_url: `${web.url}/dl/nightly-tag.txt` }],
  });
  web.routes.set('/dl/nightly-tag.txt', Buffer.from('b100\n'));
  const assets = Object.entries(archives).map(([name, [b, digest]]) => {
    web.routes.set(`/dl/${name}`, b);
    return { name, browser_download_url: `${web.url}/dl/${name}`, digest: digest ?? `sha256:${sha(b)}` };
  });
  web.routes.set('/gh/tags/b100', { tag_name: 'b100', assets });
}
const build = (devices: string) =>
  tarGz([
    { name: 'llama-b100/llama-server', data: fakeServer(devices), mode: 0o755 },
    { name: 'llama-b100/libggml-base.so', data: 'lib' },
  ]);

test('llama.cpp installs from the latest stable release, falling back when a build sees no GPU', async () => {
  const dir = await tmp();
  release({
    // CUDA's build sees nothing here (a driver too old, say): Vulkan's is kept
    [`llama-b100-bin-ubuntu-cuda-13.5-${cpu}.tar.gz`]: [build('')],
    [`cudart-llama-b100-bin-ubuntu-cuda-13.5-${cpu}.tar.gz`]: [tarGz([{ name: 'cudart/libcudart.so.13', data: 'rt' }])],
    [`llama-b100-bin-ubuntu-vulkan-${cpu}.tar.gz`]: [build('\n  Vulkan0: Fake GPU (16000 MiB, 15000 MiB free)')],
    [`llama-b100-bin-ubuntu-${cpu}.tar.gz`]: [build('')],
  });
  const e = await install(dir, NVIDIA);
  assert.equal(e.backend, 'vulkan');
  // the NVIDIA card on Vulkan: why, and the driver to update
  assert.match(
    e.notice,
    /^CUDA did not start \(cuda-13: it sees no CUDA device.*BMO uses Vulkan.*Update the NVIDIA driver/,
  );
  assert.equal(e.build, 'b100');
  assert.equal(e.version, 'v1.1.1');
  assert.deepEqual(e.devices, ['Vulkan0: Fake GPU (16000 MiB, 15000 MiB free)']);
  assert.deepEqual(await installed(dir), e);
  assert.deepEqual(await readdir(join(dir, 'engine')), ['b100-vulkan']);
  assert.ok((await stat(join(e.dir, 'llama-server'))).mode & 0o100);
  // the downloads are gone once unpacked
  assert.deepEqual(await readdir(join(dir, 'downloads', 'engine')), []);
});

test('an archive with no published checksum, a wrong one or an unsafe path is never unpacked', async () => {
  const dir = await tmp();
  release({
    [`llama-b100-bin-ubuntu-vulkan-${cpu}.tar.gz`]: [build('\n  Vulkan0: GPU'), 'sha256:'.padEnd(71, '0')],
    [`llama-b100-bin-ubuntu-${cpu}.tar.gz`]: [build(''), ''],
  });
  await assert.rejects(
    install(dir, { ...NVIDIA, nvidia: null }),
    /vulkan: .*does not match its published checksum; cpu: .*no published checksum/,
  );
  assert.equal(await installed(dir), null);
  for (const bad of [
    [{ name: '../evil', data: 'x' }],
    [{ name: '/etc/evil', data: 'x' }],
    [{ name: 'llama-b100/lib.so', link: '../../../../.bashrc' }],
    [{ name: 'llama-b100/lib.so', link: '/home' }],
  ]) {
    const f = join(dir, 'bad.tar.gz');
    await writeFile(f, tarGz(bad));
    await assert.rejects(unpack(f, join(dir, 'out')), /unsafe path/);
  }
  assert.deepEqual(await readdir(join(dir, 'downloads', 'engine')), []);
});

test('an NVIDIA card without CUDA says why and what to do', () => {
  assert.equal(cudaNotice(NVIDIA, 'cuda-13', []), '');
  assert.equal(
    cudaNotice({ ...NVIDIA, gpus: [{ vendor: 'amd', name: 'AMD GPU', vramMiB: 8000, shared: false }] }, 'vulkan', []),
    '',
  );
  assert.match(cudaNotice({ ...NVIDIA, glibc: '2.35' }, 'vulkan', []), /glibc older than 2\.38/);
  assert.match(cudaNotice({ ...NVIDIA, nvidia: { driver: 470, cap: 8.6 } }, 'vulkan', []), /driver \(580 or newer\)/);
});

test('a llama-server that cannot start says why', async () => {
  const dir = await tmp();
  await writeFile(
    join(dir, 'llama-server'),
    '#!/bin/sh\necho "llama-server: error while loading shared libraries: libssl.so.3: cannot open shared object file" >&2\nexit 127\n',
  );
  await chmod(join(dir, 'llama-server'), 0o755);
  await assert.rejects(listDevices(dir), /openssl3-libs/);
});

// ── Models ──

const f = (path: string, size = 10): HfFile => ({ path, size, sha256: null });

test('a model is named by repo, quant or URL, and the right files are picked', () => {
  assert.deepEqual(parseRef('unsloth/Qwen3.5-9B-GGUF'), { repo: 'unsloth/Qwen3.5-9B-GGUF' });
  assert.deepEqual(parseRef(' unsloth/Qwen3.5-9B-GGUF:Q8_0 '), { repo: 'unsloth/Qwen3.5-9B-GGUF', quant: 'Q8_0' });
  assert.deepEqual(parseRef('https://huggingface.co/a/b-GGUF/blob/main/sub/b-Q4_K_M.gguf?download=true'), {
    repo: 'a/b-GGUF',
    file: 'sub/b-Q4_K_M.gguf',
  });
  for (const bad of [
    '',
    'qwen',
    'a/b/c',
    '../x/y',
    'a/b:Q4:x',
    'https://evil.example/a/b/resolve/main/x.gguf',
    'a b/c',
  ])
    assert.equal(parseRef(bad), null, bad);
  const repo = [
    f('Qwen3.5-9B-Q8_0.gguf'),
    f('Qwen3.5-9B-Q4_K_M.gguf'),
    f('Qwen3.5-9B-UD-Q4_K_XL.gguf'),
    f('mtp-Qwen3.5-9B-Q4_K_M.gguf'),
    f('mmproj-F16.gguf'),
    f('mmproj-BF16.gguf'),
    f('README.md'),
  ];
  // Q4_K_M first, its draft head left out, the F16 projector
  assert.deepEqual(choose(repo, { repo: 'r' }), { model: [repo[1]], mmproj: repo[4] });
  assert.deepEqual(choose(repo, { repo: 'r', quant: 'q8_0' })?.model, [repo[0]]);
  assert.equal(choose(repo, { repo: 'r', quant: 'Q2_K' }), null);
  // Google's names: the projector without "mmproj" first, a QAT q4_0 build
  const google = [f('gemma-4-12b-it-qat-q4_0.gguf', 7000), f('gemma-4-12b-it-mmproj-f16.gguf')];
  assert.deepEqual(choose(google, { repo: 'g' }), { model: [google[0]], mmproj: google[1] });
  // shards come together
  const big = [f('Big-Q4_K_M-00002-of-00002.gguf'), f('Big-Q4_K_M-00001-of-00002.gguf'), f('Big-Q8_0.gguf')];
  assert.deepEqual(
    choose(big, { repo: 'b' })
      ?.model.map((x) => x.path)
      .sort(),
    ['Big-Q4_K_M-00001-of-00002.gguf', 'Big-Q4_K_M-00002-of-00002.gguf'],
  );
});

test('a model downloads checked into its own folder, lists with its disk use and deletes', async () => {
  const dir = await tmp();
  const dirs = { models: join(dir, 'models'), staging: join(dir, 'downloads', 'models') };
  const weights = Buffer.from('GGUF weights');
  const proj = Buffer.from('GGUF projector');
  web.routes.set('/hf/api/models/google/gemma-test-GGUF/tree/main', [
    { type: 'file', path: 'gemma-test-q4_0.gguf', size: weights.length, lfs: { oid: sha(weights) } },
    { type: 'file', path: 'gemma-test-mmproj-f16.gguf', size: proj.length, lfs: { oid: sha(proj) } },
    { type: 'directory', path: 'sub' },
  ]);
  web.routes.set('/hf/google/gemma-test-GGUF/resolve/main/gemma-test-q4_0.gguf', weights);
  web.routes.set('/hf/google/gemma-test-GGUF/resolve/main/gemma-test-mmproj-f16.gguf', proj);
  const id = await pull(dirs, { repo: 'google/gemma-test-GGUF' });
  assert.equal(id, 'gemma-test-q4_0');
  // the projector renamed so llama-server's router finds it
  assert.deepEqual((await readdir(join(dirs.models, id))).sort(), [
    'gemma-test-q4_0.gguf',
    'mmproj-gemma-test-mmproj-f16.gguf',
    'model.json',
  ]);
  const [m] = await list(dirs.models);
  assert.equal(m.id, id);
  assert.equal(m.repo, 'google/gemma-test-GGUF');
  assert.equal(m.vision, true);
  assert.equal(m.complete, true);
  assert.ok(m.bytes >= weights.length + proj.length);
  // a file that does not match: nothing lands among the models
  web.routes.set('/hf/api/models/a/bad-GGUF/tree/main', [
    { type: 'file', path: 'bad-Q4_K_M.gguf', size: 3, lfs: { oid: sha('other') } },
  ]);
  web.routes.set('/hf/a/bad-GGUF/resolve/main/bad-Q4_K_M.gguf', Buffer.from('bad'));
  await assert.rejects(pull(dirs, { repo: 'a/bad-GGUF' }), /checksum/);
  assert.deepEqual(
    (await list(dirs.models)).map((x) => x.id),
    [id],
  );
  // a file named "...gguf" (id "..") or "..gguf" (id "."): refused, the models folder is untouched
  for (const name of ['...gguf', '..gguf']) {
    web.routes.set('/hf/api/models/a/dots-GGUF/tree/main', [
      { type: 'file', path: name, size: 1, lfs: { oid: sha('x') } },
    ]);
    web.routes.set(`/hf/a/dots-GGUF/resolve/main/${name}`, Buffer.from('x'));
    await assert.rejects(pull(dirs, { repo: 'a/dots-GGUF' }), /name BMO cannot use/, name);
    assert.deepEqual(
      (await list(dirs.models)).map((x) => x.id),
      [id],
    );
  }
  // a catalogue's model whose repo changed since it was measured: refused before any download
  const asked = web.asked.length;
  await assert.rejects(
    pull(dirs, { repo: 'google/gemma-test-GGUF' }, { sha256: sha('older weights') }),
    /changed since/,
  );
  assert.ok(!web.asked.slice(asked).some((a) => a.includes('/resolve/')));
  await assert.rejects(pull(dirs, { repo: 'a/missing' }), /no public repo/);
  await assert.rejects(remove(dirs.models, '../models'), /No such model/);
  await remove(dirs.models, id);
  assert.deepEqual(await list(dirs.models), []);
});

// ── The server ──

test('llama-server starts on use with the idle time, serves the models and stops by its PID', async () => {
  const dir = await tmp();
  const engineDir = join(dir, 'engine', 'b100-cpu');
  await mkdir(engineDir, { recursive: true });
  await writeFile(join(engineDir, 'llama-server'), fakeServer(''));
  await chmod(join(engineDir, 'llama-server'), 0o755);
  const engine = {
    build: 'b100',
    version: 'v1',
    backend: 'cpu' as const,
    dir: engineDir,
    devices: [],
    at: 0,
    notice: '',
  };
  const memory = { keep: 'onUse' as const, idleMin: 5 };
  const r = new Runner({
    engine: () => engine,
    models: join(dir, 'models'),
    memory: () => memory,
    log: join(dir, 'llama.log'),
  });
  const [a, b] = await Promise.all([r.url(), r.url()]);
  assert.equal(a, b);
  assert.match(a, /^http:\/\/127\.0\.0\.1:\d+\/v1$/);
  const argv: string[] = JSON.parse(await readFile(join(engineDir, 'argv.json'), 'utf8'));
  assert.equal(argv[argv.indexOf('--sleep-idle-seconds') + 1], '300');
  assert.equal(argv[argv.indexOf('--models-dir') + 1], join(dir, 'models'));
  const pid = Number(await readFile(join(dir, 'server.pid'), 'utf8'));
  r.stop();
  await stopped(pid);
  assert.ok(argv.join(' ').includes('-c 32768 -np 1'));
  // kept loaded (always, or while the chat shows): no idle sleep
  for (const keep of ['always', 'island'] as const)
    assert.ok(serverArgs('m', 1, { keep, idleMin: 5 }).join(' ').includes('--sleep-idle-seconds -1'));
  // no engine: a clear error
  const none = new Runner({ engine: () => null, models: dir, memory: () => memory, log: join(dir, 'l') });
  await assert.rejects(none.url(), /not installed/);
});

test('a llama-server a dead daemon left is stopped at the next start, another program on its PID is not', async () => {
  const dir = await realpath(await tmp());
  const exe = join(dir, 'llama-server');
  await copyFile('/bin/sleep', exe);
  const left = spawn(exe, ['1000']);
  const other = spawn('sleep', ['1000']);
  try {
    const pidFile = join(dir, 'server.pid');
    await writeFile(pidFile, String(other.pid));
    reap(pidFile, exe);
    await writeFile(pidFile, String(left.pid));
    reap(pidFile, exe);
    await stopped(left.pid ?? 0);
    assert.equal(other.exitCode ?? other.signalCode, null);
  } finally {
    left.kill('SIGKILL');
    other.kill('SIGKILL');
  }
});

test('island: the chat closing while a reply runs leaves llama-server up until the reply ends', async () => {
  const dir = await tmp();
  const engineDir = join(dir, 'engine', 'b100-cpu');
  await mkdir(engineDir, { recursive: true });
  await writeFile(join(engineDir, 'llama-server'), fakeServer(''));
  await chmod(join(engineDir, 'llama-server'), 0o755);
  await writeFile(
    join(dir, 'engine.json'),
    JSON.stringify({ build: 'b100', version: 'v1', backend: 'cpu', dir: engineDir, devices: [], at: 0 }),
  );
  await mkdir(join(dir, 'models', 'tiny-q4'), { recursive: true });
  await writeFile(join(dir, 'models', 'tiny-q4', 'tiny-q4.gguf'), 'GGUF');
  await writeFile(join(dir, 'models', 'tiny-q4', 'model.json'), '{"repo":"a/tiny-GGUF"}');
  const l = new LocalAI({
    dir,
    memory: () => ({ keep: 'island', idleMin: 5 }),
    setMemory: () => {},
    inUse: () => [],
  });
  try {
    await l.load();
    let busy = true;
    l.busy = () => busy;
    l.open(true);
    await l.url();
    const pid = Number(await readFile(join(dir, 'server.pid'), 'utf8'));
    l.open(false);
    await new Promise((done) => setTimeout(done, 300));
    process.kill(pid, 0); // throws if it was stopped
    busy = false;
    l.open(false);
    await stopped(pid);
  } finally {
    l.close();
  }
});

// ── The brain, end to end ──

test('the llama brain answers through llama-server, loaded while the chat shows', async () => {
  const llama = await tmp();
  const engineDir = join(llama, 'engine', 'b100-cpu');
  await mkdir(engineDir, { recursive: true });
  await writeFile(join(engineDir, 'llama-server'), fakeServer(''));
  await chmod(join(engineDir, 'llama-server'), 0o755);
  await writeFile(
    join(llama, 'engine.json'),
    JSON.stringify({ build: 'b100', version: 'v1', backend: 'cpu', dir: engineDir, devices: [], at: 0 }),
  );
  for (const m of ['tiny-q4', ROUTER]) {
    await mkdir(join(llama, 'models', m), { recursive: true });
    await writeFile(join(llama, 'models', m, `${m}.gguf`), 'GGUF');
    await writeFile(join(llama, 'models', m, 'model.json'), '{"repo":"a/tiny-GGUF"}');
  }
  // the speed settings as they come: quick commands and the automatic model on
  const d = await startDaemon({ extra: { BMO_LLAMA_DIR: llama }, speed: true });
  const gone = async () => {
    await stopped(Number(await readFile(join(llama, 'server.pid'), 'utf8')));
  };
  const lines = async (f: string, n: number) => {
    for (let i = 0; i < 50; i++) {
      const got = (await readFile(join(engineDir, f), 'utf8').catch(() => '')).split('\n').filter(Boolean);
      if (got.length >= n) return got;
      await new Promise((done) => setTimeout(done, 100));
    }
    assert.fail(`${f}: fewer than ${n} lines`);
  };
  try {
    const c = await d.client();
    const cf = await c.next('config');
    const p = cf.providers.find((x: { id: string }) => x.id === 'llama');
    assert.equal(p.managed, true);
    assert.equal(p.ready, true);
    // no key and no URL for it
    c.send({ type: 'setUrl', provider: 'llama', url: 'http://x' });
    c.send({ type: 'set', provider: 'llama', model: 'tiny-q4' });
    await c.next('config');
    // the chat opens: the model in use loads and reads the prompt, before the first message
    c.send({ type: 'warm', on: true });
    assert.deepEqual(
      (await lines('loads', 1)).map((l) => JSON.parse(l).model),
      ['tiny-q4'],
    );
    assert.deepEqual(await lines('chats', 1), ['tiny-q4']);
    // a plain request: with a local brain, no small model unless one is picked: never the subscription's
    c.send({ type: 'say', text: 'salut' });
    const done = await c.next('done');
    assert.match(JSON.stringify(c.evs.filter((e) => e.type === 'delta')), /Salut !/);
    assert.equal(done.stats.cost, 0);
    assert.equal(done.stats.window, 32768);
    // the routing model picked in Settings › Speed: plain requests to it, a why to the one picked
    c.send({ type: 'speed', routing: { local: { provider: 'llama', model: ROUTER } } });
    await c.next('config');
    c.send({ type: 'say', text: 'salut' });
    await c.next('done');
    c.send({ type: 'say', text: 'pourquoi mon PC est lent ?' });
    await c.next('done');
    assert.deepEqual((await lines('chats', 4)).slice(1), ['tiny-q4', ROUTER, 'tiny-q4']);
    c.send({ type: 'local', action: 'status' });
    const st = (await c.next('local')).local;
    assert.equal(st.engine.build, 'b100');
    assert.equal(st.engine.notice, '');
    assert.deepEqual(st.models.map((m: { id: string }) => m.id).sort(), [ROUTER, 'tiny-q4']);
    assert.equal(st.running, true);
    assert.deepEqual(st.memory, { keep: 'island', idleMin: 5 });
    // the chat closes: the server stops, the memory comes back
    c.send({ type: 'warm', on: false });
    await gone();
    const s = c;
    s.send({ type: 'local', action: 'memory', keep: 'always', idleMin: 999 });
    assert.deepEqual((await s.next('local')).local.memory, { keep: 'always', idleMin: 120 });
    const saved = JSON.parse(await readFile(join(d.dir, 'config/heybmo/providers.json'), 'utf8'));
    assert.deepEqual(saved.local, { keep: 'always', idleMin: 120 });
    assert.equal(saved.urls?.llama, undefined);
    s.send({ type: 'local', action: 'pull', ref: 'not a repo' });
    assert.match((await s.next('local')).local.error, /owner\/name/);
    // always: loaded again (a second load), so the last check sees that server stop, not the one before
    await lines('loads', 2);
  } finally {
    await d.stop();
  }
  // always: loaded as the memory setting changed, stopped with the daemon
  await gone();
});
