// BMO's own search engine for web_search: SearXNG in a podman container, started on the first search and stopped
// when the daemon sleeps or quits, so it takes no memory at rest. It listens on 127.0.0.1 only, answers JSON
// (search.formats), has no rate limiter (BMO is its only client) and gets a new secret at each start. Podman and
// the image come from Settings › System › Dependencies (install/catalog.ts, the Web search card): never pulled
// here, so a chat never starts a 290 MB download; without them web_search gets one line saying what to install.

import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';

// pinned like every download of the installer: the tag for the reader, the digest for the bytes (2026-12-20)
export const IMAGE =
  'docker.io/searxng/searxng:2026.12.20-7338ddb46@sha256:2b47da01dfc34514f5ccd2f1e20e0577393ab357647e1aeeef3154b8b34275e7';
export const NAME = 'heybmo-searxng';

export type Exec = (argv: string[]) => Promise<{ code: number; out: string }>;
// a missing podman is code 127, as in a shell
const execPodman: Exec = (argv) =>
  new Promise((done) =>
    execFile(argv[0], argv.slice(1), { timeout: 60000 }, (err, stdout, stderr) =>
      done({
        code: !err
          ? 0
          : (err as NodeJS.ErrnoException).code === 'ENOENT'
            ? 127
            : typeof err.code === 'number'
              ? err.code
              : 1,
        out: stdout + stderr,
      }),
    ),
  );

export const MISSING_PODMAN =
  'Web search needs podman, which is not on this PC: install it in Settings › System › Dependencies › Web search.';
export const MISSING_IMAGE =
  'Web search needs its search engine (SearXNG, about 290 MB), not downloaded yet: get it in Settings › System › Dependencies › Web search.';

// the image is on this PC (the installer's row)
export const imageHere = async (exec: Exec = execPodman): Promise<boolean> =>
  (await exec(['podman', 'image', 'exists', IMAGE]).catch(() => ({ code: 1, out: '' }))).code === 0;

// SearXNG's defaults, with what BMO needs on top
const settings = (secret: string) => `use_default_settings: true
server:
  secret_key: "${secret}"
  limiter: false
  image_proxy: false
search:
  formats:
    - html
    - json
`;

// a free port on 127.0.0.1, given back at once for podman to take
const freePort = (): Promise<number> =>
  new Promise((done, fail) => {
    const s = createServer();
    s.once('error', fail);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => done(port));
    });
  });

const answers = async (url: string): Promise<boolean> => {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1000) })).ok;
  } catch {
    return false;
  }
};

export class Searxng {
  private readonly exec: Exec;
  private readonly dir: string;
  private readonly port: () => Promise<number>;
  private readonly healthy: (url: string) => Promise<boolean>;
  private readonly stepMs: number;
  private readonly waitMs: number;
  private starting: Promise<{ url: string } | { error: string }> | null = null;
  private up = false;
  // the start of the last one, for the log
  startMs = 0;

  constructor(o: {
    dir: string;
    exec?: Exec;
    port?: () => Promise<number>;
    healthy?: (url: string) => Promise<boolean>;
    stepMs?: number;
    waitMs?: number;
  }) {
    this.dir = join(o.dir, 'searxng');
    this.exec = o.exec ?? execPodman;
    this.port = o.port ?? freePort;
    this.healthy = o.healthy ?? answers;
    this.stepMs = o.stepMs ?? 150;
    this.waitMs = o.waitMs ?? 30000;
  }

  // the engine's URL, started if it is not running; or the line to say
  url(): Promise<{ url: string } | { error: string }> {
    this.starting ??= this.start().then((r) => {
      if ('error' in r) this.starting = null;
      return r;
    });
    return this.starting;
  }

  private async start(): Promise<{ url: string } | { error: string }> {
    const t = Date.now();
    const v = await this.exec(['podman', '--version']).catch(() => ({ code: 127, out: '' }));
    if (v.code !== 0) return { error: MISSING_PODMAN };
    if (!(await imageHere(this.exec))) return { error: MISSING_IMAGE };
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    const file = join(this.dir, 'settings.yml');
    await writeFile(file, settings(randomBytes(32).toString('hex')), { mode: 0o600 });
    // one left by a daemon that crashed
    await this.exec(['podman', 'rm', '--force', '--ignore', NAME]);
    const port = await this.port();
    const r = await this.exec([
      'podman',
      'run',
      '--detach',
      '--rm',
      '--name',
      NAME,
      '-p',
      `127.0.0.1:${port}:8080`,
      '-v',
      `${file}:/etc/searxng/settings.yml:ro,Z`,
      IMAGE,
    ]);
    if (r.code !== 0) return { error: `Web search's engine did not start: ${r.out.trim().split('\n').pop()}` };
    this.up = true;
    const url = `http://127.0.0.1:${port}`;
    for (let waited = 0; waited < this.waitMs; waited += this.stepMs) {
      if (await this.healthy(`${url}/healthz`)) {
        this.startMs = Date.now() - t;
        console.error(`bmo: web search engine ready in ${this.startMs} ms`);
        return { url };
      }
      await new Promise((w) => setTimeout(w, this.stepMs));
    }
    await this.stop();
    return { error: `Web search's engine did not start within ${Math.round(this.waitMs / 1000)} s.` };
  }

  // the daemon sleeps or quits: the container goes (--rm removes it)
  async stop(): Promise<void> {
    this.starting = null;
    if (!this.up) return;
    this.up = false;
    await this.exec(['podman', 'stop', '--time', '2', NAME]).catch(() => {});
    // its secret goes with it
    await rm(this.dir, { recursive: true, force: true });
  }
}
