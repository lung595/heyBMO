// Loaded before every daemon test (package.json): the home, runtime, config, cache, data and Claude Code folders
// point to a fresh temp folder (removed at the end, test/tmp.ts), so a test that forgets to set them never reads the
// user's providers, keys or failover chain, never reaches the running daemon's socket and never erases the user's
// files (/clear), and a daemon it starts can never call a real API with the user's key. The message's time line is
// off but where tested.
import '../../test/tmp.ts';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = mkdtempSync(join(tmpdir(), 'bmo-test-'));
process.env.HOME = join(root, 'home');
process.env.XDG_RUNTIME_DIR = join(root, 'run');
mkdirSync(process.env.HOME);
mkdirSync(process.env.XDG_RUNTIME_DIR);
process.env.XDG_CONFIG_HOME = join(root, 'config');
process.env.XDG_CACHE_HOME = join(root, 'cache');
process.env.XDG_DATA_HOME = join(root, 'data');
// no Claude Code plugin of the user's (BMO borrows two skills from there)
process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
process.env.BMO_HISTORY ??= join(root, 'history.json');
// nor the real podman (a daemon asks it for the search engine's image as it starts): the store it would make in the
// temp data folder cannot be removed everywhere (GitHub's runners)
mkdirSync(join(root, 'bin'));
writeFileSync(join(root, 'bin/podman'), '#!/bin/sh\nexit 127\n', { mode: 0o755 });
process.env.PATH = `${join(root, 'bin')}:${process.env.PATH}`;
// never the real expressive voice (it would load on the GPU): its tests point it at a fake
process.env.BMO_EXPRESSIVE ??= join(root, 'expressive');
// the brains get the exact text (conversation.test.ts checks the time line on its own)
process.env.BMO_NOW_LINE ??= 'off';
// the replies stay exactly the model's: the rizz gag's dice never roll (rizz.test.ts gives its own)
process.env.BMO_RIZZ ??= 'off';
// a daemon a test starts never reads the real PC for its profile (bluetoothctl, nmcli, dms…)
process.env.BMO_PROFILE ??= 'off';
// nor models.dev on the network: a daemon a test starts finds no prices unless the test serves them
process.env.BMO_MODELS_DEV_URL ??= 'http://127.0.0.1:9/none';
// nor GitHub for the local models' catalogue: the copy heyBMO ships (picks.test.ts serves its own)
process.env.BMO_CATALOGUE_URL ??= 'http://127.0.0.1:9/none';
// nor the real DMS, its plugins or its source for the PC guides (guides.test.ts and the end-to-end test give theirs)
process.env.BMO_GUIDES ??= 'off';
process.env.DMS_SHELL_DIR ??= join(root, 'no-dms');
// nor npm (deps.test.ts gives its own)
process.env.BMO_DEPS ??= 'off';
// nor his terminal frames drawn ahead by a daemon a test starts (term/preload.ts)
process.env.BMO_FRAMES ??= 'off';
// nor the user's media lowered while a test's BMO speaks (duck.ts)
process.env.BMO_DUCK ??= 'off';
// nor the user's niri: its config (the shortcut's file) is the temp config folder's, and no niri msg reaches it
delete process.env.NIRI_CONFIG;
delete process.env.NIRI_SOCKET;
