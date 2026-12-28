// The npm packages heyBMO runs on, put right by the daemon as it starts: an update of the plugin brings new code but not
// its packages, and without them the AI SDK brains and the PC tools fail. The daemon itself starts without any.
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { type Runner, spawnRunner } from './install/installer.ts';

// npm writes node_modules/.package-lock.json last: missing, or older than the lock file an update changed
export function staleDeps(root: string): boolean {
  try {
    const at = (f: string) => statSync(join(root, f)).mtimeMs;
    return at('package-lock.json') > at('node_modules/.package-lock.json');
  } catch {
    return existsSync(join(root, 'package-lock.json'));
  }
}

export async function repairDeps(root: string, run: Runner = spawnRunner): Promise<void> {
  if (process.env.BMO_DEPS === 'off' || !staleDeps(root)) return;
  // a developer's tools stay
  const dev = existsSync(join(root, 'node_modules/typescript'));
  const argv = ['npm', 'ci', '--ignore-scripts', '--no-audit', '--no-fund', ...(dev ? [] : ['--omit=dev'])];
  console.error(`bmo: installing his packages (${argv.join(' ')})`);
  const r = await run(argv, { cwd: root });
  console.error(r.code ? `bmo: his packages did not install: ${r.out.slice(-600)}` : 'bmo: packages ready');
}
