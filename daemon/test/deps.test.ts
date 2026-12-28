// The npm packages put right at the daemon's start: when they are missing or older than the lock file, and only then.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { repairDeps, staleDeps } from '../src/deps.ts';

test('npm ci when the packages are missing or an update changed the lock file; a developer keeps the tools', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bmo-deps-'));
  assert.equal(staleDeps(root), false, 'no lock file: nothing to install');
  const lock = join(root, 'package-lock.json');
  await writeFile(lock, '{}');
  const ran: string[] = [];
  const run = async (argv: string[]) => {
    ran.push(argv.join(' '));
    await mkdir(join(root, 'node_modules/typescript'), { recursive: true });
    await writeFile(join(root, 'node_modules/.package-lock.json'), '{}');
    return { code: 0, out: '' };
  };
  const was = process.env.BMO_DEPS;
  delete process.env.BMO_DEPS;
  try {
    await repairDeps(root, run);
    await repairDeps(root, run);
    assert.deepEqual(ran, ['npm ci --ignore-scripts --no-audit --no-fund --omit=dev']);
    const later = new Date(Date.now() + 5000);
    await utimes(lock, later, later);
    await repairDeps(root, run);
    assert.equal(ran[1], 'npm ci --ignore-scripts --no-audit --no-fund');
  } finally {
    process.env.BMO_DEPS = was;
  }
});
