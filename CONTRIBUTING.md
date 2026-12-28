# Contributing

Read [ARCHITECTURE.md](ARCHITECTURE.md) first: it says what lives where and how the parts talk.

## Install

You need DMS 2.1 or later on niri, Node 22.18 or later (it runs the TypeScript directly), a brain (the
`claude` CLI signed in, an API key with `secret-tool`, or a local model server), for dictation whisper.cpp (`scripts/install-whisper.sh`), and for BMO's voice Piper (`scripts/install-voice.sh`; `BMO_PIPER` points to another venv's python). The expressive voice (optional, a CUDA GPU) reads `~/.local/share/heybmo/expressive` (`BMO_EXPRESSIVE`): `venv/` (Chatterbox, transformers, librosa, parselmouth), `hf/` (`HF_HOME` with Chatterbox's multilingual weights and wav2vec2-base-960h), `ref.wav` (bmo.onnx's voice), `fish/` (`venv/` with fish-speech 1.5, `checkpoint/` with its CC-BY-NC-SA-4.0 weights, `fish.wav` + `fish.txt`: the Fish Audio BMO voice's sample and its transcript) and `rvc/` (`venv/`, `applio/`, `bmo.pth`, `bmo.index`); there is no installer yet, symlinks into the voice lab do. The kept interjection takes go to `cache/<voice>/` there: `BMO_VOICE_EXPRESSIVE=<voice> <venv>/bin/python daemon/src/speech-expressive.py --takes` makes them (delete the folder to make them again; a `<word>_none` file means no take was good, `done` that all are made), then their mouth marks (`<take>.json`: the take's phonemes timed on its sound by `daemon/src/speech_align.py`, which the voice also runs in the background for takes that have none; its model is fetched once and kept in `aligner/`, 603 MB; delete a `.json` to make it again). The lines and takes heyBMO ships have theirs beside them (`assets/voice/**/*.json`): after changing one, or adding a recorded line to `CLIPS` in `speech.ts`, run `<venv>/bin/python scripts/mouth-marks.py`. VoxCPM2, a voice cloned from your own clips, has its folder in there too ([Make a VoxCPM2 voice](#make-a-voxcpm2-voice)). For the checks, Qt 6's `qmllint` and
`qmlformat` (on Fedora: `qt6-qtdeclarative-devel`; set `QMLLINT`, `QMLFORMAT` or `QT_ROOT_DIR` if they are
elsewhere).

```sh
git clone https://github.com/lung595/heyBMO ~/.config/dms/plugins/heyBMO
cd ~/.config/dms/plugins/heyBMO
npm install                                  # the MCP server's dependencies and the dev tools
ln -s "$PWD/scripts/heybmo" ~/.local/bin/heybmo
```

Enable heyBMO in DMS's plugin settings, then bind `dms ipc call heybmo toggle` to a key.

## Run

- `dms ipc call heybmo toggle` opens BMO in the Island; `window`, `show`, `hide` too (`hide` closes it).
- `dms ipc call heybmo swap | fart | hey | rizz | fall <kind>` plays a scene or a gag; `move frontflip:5` a named move
  (times in a row, at most 5); `skate kickflip|random|combo|bail`
  (or a list, `kickflip,manual:bail`) rides the skateboard; `sing jingle-bells|we-wish-you|random` sings a song
  (aloud unless Voice is Off: test it with the volume at 0); `snap /path.png` saves the open sheet as an image.
- `dms ipc call heybmo timeline` prints the open chat's timeline as JSON; `select <i>` shows exchange i,
  `stepmenu <i>` opens its step's menu (Delete exchange); `island` brings the window back to the Island.
- `dms ipc call heybmo dico` opens the voice dictionary's panel over the open chat (the mic menu's last row does too).
- `dms ipc call heybmo openSettings voice` opens the settings at a section in the open chat's place; `getSettings`
  prints what BMO may change (JSON), `setSetting <key> <value>` changes one as his `bmo_settings` does after its card; `setModel <provider> <model>`
  sets the brain's model in DMS's store (his tool then tells the daemon).
- `dms ipc call heybmo setup [step]` shows BMO's first run over the open chat at a step (`hello`, `voice`, `dictation`,
  `brain`, `local`, `list`, `done`) without sending anything: a dry run. Installing itself is tested on fakes
  (`daemon/test/install-fake.ts`): never let a test run pkexec or a package manager.
- `dms ipc call heybmo mini state` prints BMO in the bar's state as JSON; `mini react:notify|music|reminder|reply`,
  `think:on`, `sleep:on|off|auto`, `standby`, `seen`, `style:pixel`, `island:on` (in memory only), `snap:<dir>`
  (his faces as PNGs) and `drop:x,y[,screen]` (his window opens there; x,y on that screen, or past its edge onto
  another, as the bar gives them) test him without a notification or a model;
  `openSettings bar` then `snap <path>` shows his settings' section.
- `BMO_VOICE_VOLUME=0` (or `BMO_VOICE_TARGET=<sink>`) in the daemon's environment keeps his voice silent while you test.
  `BMO_VOICE_LATENCY_MS` fixes how long a sound takes to be heard (his mouth is timed on it) instead of asking
  PipeWire for the output's latency (`daemon/src/latency.ts`).
- The expressive voice's knobs: `BMO_VOICE_EXPRESSIVE` (`hybrid-bmo`, `hybrid-fish`, `m3`, `fish`, `fast`, `voxcpm2`; the daemon passes Settings' one), `BMO_VOICE_RVC=1` (RVC on M3's sentences), `BMO_VOICE_RETRIES` (2),
  `BMO_VOICE_BUDGET_S` (3 s per sentence before the light voice says it), `BMO_VOICE_IDLE_MS` (Settings › General › Sleep after, 5 minutes), `TORCHINDUCTOR_CACHE_DIR`
  (`~/.cache/heybmo/inductor`, T3's compiled graphs: delete it after a torch update if the voice stays uncompiled).
  `BMO_VOICE_DEVICE` (`cuda`, `xpu`, `rocm`): the GPU the worker runs on; the daemon gives the one the voice was
  installed for (`device` in its folder). The tests fake each GPU (`voiceDeviceNow` and `freeMbOn` take a root
  folder: `/proc`, `/sys` and `/dev` in a temp folder; `INTEL` and `AMD` in `daemon/test/install-fake.ts`).
  On CUDA the daemon gives the worker `CUDA_CACHE_PATH` (`~/.cache/heybmo/cuda`, up to 4 GiB): the GPU code CUDA's driver
  prepares for M3 (~0.5 GB, ~15 s of a load). A load writes a third to half of it, so it is filled ahead
  (`daemon/src/install/prefill.ts`: `speech-expressive.py --load` until it stops growing, at the voice's install or once
  BMO is idle), and `heybmo-prefilled` in it records the driver's version: delete that file to fill it again.
- `heybmo "texte"` talks to the daemon from a terminal; `heybmo --serve` runs it in the foreground;
  `heybmo --clear` erases the whole history.
- `bmo "texte"` is the same with BMO animated inline; `bmo` alone is the terminal chat; `bmo --plain` prints plain
  text; `bmo --still` keeps him on one frame; `BMO_ART=octant|half` forces his drawing; `bmo --frames` draws his
  frames into `~/.cache/heybmo/term` (a change to `qml/face` draws them again).
- `node daemon/test/term-shot.ts 120 36 kitty <dir> live` runs `bmo` in a pty against a fake daemon (nothing paid)
  and writes the page a terminal would show; `firefox --headless --screenshot` draws it. `wezterm` answers as a
  terminal with pictures but no files nor animations, `none` as Alacritty (octants); `idle` and `dance` print his
  CPU and the bytes he writes a second over 20 s. `BMO_FRAMES=off` stops the daemon drawing his frames ahead.
- The daemon logs to `~/.local/state/heybmo/daemon.log`; the shell's log is under
  `$XDG_RUNTIME_DIR/quickshell/by-pid/<pid>/log.log` (or `qs log`).

Reloading: `qml/chat/Chat.qml` is loaded with a fresh query at each opening, so a change to it shows at the next
`toggle`. Every other QML file and every `.mjs` module is cached by the engine: run `dms restart`. A new file
in a QML folder also needs `dms restart`. The daemon reloads when it restarts (it quits after Sleep after, 5 idle minutes by default, `BMO_IDLE_MS`;
`pkill -x bmo` restarts it at the next message: the daemon's process is called `bmo`, `daemon/src/names.ts`).

## Test and check

```sh
npm test               # node:test: the daemon, the MCP server, the QML side's pure modules
npm run test:render    # draws the face headless and compares with test/render/ref/
npm run test:sweep     # the winter sweater frame by frame (a turn, every move): lists what pops and a sleeve glued on his front or a hand hidden in its cuff (10 min; -- --limbs, -- --box: the limbs' and box's sweeps with it on)
npm run check          # tsc (strict, no emit), Biome, qmllint (no warning) and qmlformat
npm run fmt            # Biome and qmlformat write their fixes
```

The render tests draw the face at fixed clock times (poses, moves, gags, falls, swap frames, Smooth and
Spider-Verse) with Qt's offscreen platform and compare each frame with its reference. When a drawing changes
on purpose, look at `test/render/out/`, then `node test/render/run.ts --update` and commit the new references
with the change. They depend on the machine's fonts, so CI does not run them.

`node test/render/sweep-moves.ts` runs the face through every move, fall, trick, dance, seat and scene and the
ways one follows or cuts another (60 frames a second, both looks, no drawing) and lists the frames where a point
of him jumps on the sheet; `--only <regex>` narrows it, `--render <scenario> --out <dir> --from <s> --to <s>`
draws a stretch to look at. `npm test` runs it (`test/qml/moves-continuity.test.ts`): a new move or scenario must
come out with no jump.

Every test file runs with `test/tmp.ts` loaded: the temp folders it makes go in one folder removed at its end, so a
run leaves nothing in `/tmp`. The daemon's tests also get a home and a runtime folder of their own
(`daemon/test/isolate.ts`): none can reach the running daemon or erase your files.

The MCP tests run a fake `niri`, `dms` and `claude`; nothing touches the running shell or your history. The
daemon's tests run it in a temp folder with fake model servers (`daemon/test/fakes.ts`), a fake `claude`, a fake
Piper, a fake expressive worker and `pw-play` that only log (never the real expressive voice: `isolate.ts` points
`BMO_EXPRESSIVE` at a temp folder, and turns the PC guides off, `BMO_GUIDES=off`, unless a test wants them; so run
one file with `node --import ./test/isolate.ts --test test/<file>` from `daemon/`, never without the import: it would
use your home and can start the real voice). The
guides' tests build them from a fake DMS and plugins folder (`daemon/test/guides-desk.ts`) with a fake `run` and a
fake summary; `lasagnes.test.ts` runs the whole timer request against a fake `dms` that answers as Sands does; `test/qml/facebox.test.ts` loads the chat's FaceBox headless with Qt's `qml`
and is skipped without it. `test/qml/blocks.test.ts` draws replies with tables, bar charts and gauges the same way
(`BlocksProbe.qml`); `BMO_BLOCKS_OUT=<dir>` keeps their PNGs to look at. A chat view that imports DMS or Quickshell
is tested in a `test/qml/tst_*.qml` run by Qt's `qmltestrunner` (`-import test/qml/stubs`: a few stand-ins for
DMS's Theme, icons and services and for Quickshell, whose sockets keep what the chat writes): keys, clicks and
pictures, saved in `test/qml/out/` to look at (`slash.test.ts` runs `tst_slash.qml`). A probe of a file that imports `qs.Common`
runs with `-I test/qml/fake`, a stand-in Theme (`m3e.test.ts`).

## Conventions

- **Layout**: by layer (see ARCHITECTURE.md). One responsibility per module; an entry point only wires.
- **Names**: QML components in PascalCase, without a `Bmo` prefix inside BMO's own folders
  (`qml/face/Face.qml`); TypeScript and JavaScript modules in kebab-case.
- **TypeScript**: strict, only erasable syntax (Node strips the types: no enums, no namespaces, no parameter
  properties), imports with their `.ts` extension. The socket's messages are typed in `shared/protocol.ts`.
- **QML**: qmlformat's style (`.qmlformat.ini`), `pragma ComponentBehavior: Bound` where delegates are used,
  required properties in delegates, ids for every outer access. State goes in non-visual objects (`Client`,
  `Store`); views read it and call it. Pure logic goes in `.mjs` modules, so node can test it.
- **The chat, cards and settings' look**: Material 3 Expressive, the spec over DMS's widgets where they
  differ. Take colours, corners, type, motion, state layers and sizes from `qml/common/M3E.qml` (BMO's screen
  from `M3E.bmo`), and build on its parts (`M3Text`, `M3Button`, `M3Tooltip`; `MenuSurface` and `MenuItem`
  for a menu) rather than raw numbers, alpha tints or Text with no font.
- **The face's drawing code** keeps its ES5 style (function-scoped `var`, function expressions, exact
  constants): Biome's rules against it are off for `qml/face`, and the render tests guard its pixels.
- **Comments**: a short header per file on its role; short English sentences that say why, not what.
- **Commits**: [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `refactor:`,
  `test:`, `docs:`, `style:`, `build:`, `ci:`, `chore:`), small and green: `npm test` and `npm run check` pass
  at every commit. A bug fix is its own `fix:` commit with a test when it can have one. Formatting goes in its
  own commit, apart from moves and logic. Note user-visible changes in CHANGELOG.md.

## How to…

### Add a move or an act

- A **keyframed move**: add its keys to `KEY_MOVES` in `qml/face/moves.mjs` (t, then turn, flip, roll, lift,
  lean, legs, armL, armR, sq, mood); in Spider-Verse, give it a freeze frame in `ACT_MOMENTS` (`inTime` holds it on
  the move's own clock, so the move takes no longer than in the smooth look).
- A **move drawn by a formula**: add a branch to `formulaMove()` in `qml/face/acts.mjs` and its length to
  `ACT_LENGTHS`.
- A **gag** with its own picture: draw it in `gag()` (`acts.mjs`), with an effect in `effects.mjs` if needed.
- A named move of keys can be done several times in a row (`times`, `repeatKeys()` in `moves.mjs`): end it at a
  whole turn so the next one goes on from there.
- To let the model ask for it by name, add it to `MOVES` in `shared/protocol.ts` (the daemon and the
  `bmo_act` tool both read it), and say when to use it in the tool's description (`mcp/src/tools/bmo.ts`).
- Add a render case to `test/render/Harness.qml`, run `npm run test:render`, check the new frame, `--update`.
- A move may start from any pose and be cut at any time: `Face.qml` carries him from the pose he was in
  (`carry()`, `qml/face/blend.mjs`), so its keys start at rest and need no way in. Whatever else changes what he
  does at once must call `carry()` with the pose from just before. Add the move to the sweep's scenarios
  (`test/render/sweep-moves.ts`) when it is not a named one.

### Add a widget

1. A card in `qml/widgets/` built on `WidgetCard` (its line and its rows), with a `Hold` per control so the
   user wins, and a `kept(key, value)` signal.
2. Its name in `WIDGETS` (`shared/protocol.ts`) and in `WidgetStrip.qml` (`names`, `compFor`, a `Component`).
3. The tools that should show it in `WIDGET_FOR` (`qml/chat/exchanges.mjs`), and what it reads in words in
   `Readings.qml`, so an exchange remembers what changed.
4. The `show_widget` tool takes its name from `WIDGETS`; mention the card in its description.

### Add an MCP tool

Register it in the right group under `mcp/src/tools/` (or a new group, registered in `mcp/src/server.ts`), with
a zod schema and a description written for the model. Anything risky asks first: `confirm()` or `openIsland()`
from `island.ts`. A change to something a card shows goes through `change(key, …)`. Give it an icon and a word
for the timeline in `TOPICS` (`qml/chat/exchanges.mjs`), and extend `mcp/test/server.test.ts`.

A tool that reads or touches something personal (the clipboard, the notifications, the windows) belongs to an
access category: wrap it in `withAccess(category, {ask, ran, detail}, act)` (`island.ts`), which refuses when it is
off, shows the card on ask and the row on allowed, and masks its output; pass `change` (its last argument) for an
action that changes something, which shows the card even when the category is allowed. A new category needs its default in
`CATEGORIES` (`shared/trust.ts`), its words in `NAMES` (`island.ts`), its row in Settings › Approvals
(`categories`, `qml/settings/ApprovalSettings.qml`) and its default in `BrainLink.qml`. Close the ways around it:
the shell commands and files that read the same thing ask (`programs.ts`, `sensitive.ts`).

### Add a quick command

A phrasing in `RULES` (`daemon/src/quick.ts`), French and English, matched whole: its words for the screen in both
languages and an English `<say>` line, a French one too where the screen's French does not suit the voice (a list, an
error), and the tool call it makes (`one(tool, args, texts)`). Read what you need
first (the apps, the devices) and hand over (`null`) when nothing or several things fit; ask one question when a
value is missing. Never a phrasing that could mean something else (a bare "stop"). Add the order and a near miss
that must go to the model in `daemon/test/quick.test.ts`. An order to a DMS plugin calls `dms_ipc` and finds its
target in the guides (`timerTarget`), never by a fixed name; its words come from what the call answered and read
back (`daemon/test/quick-timer.test.ts`).

### Help BMO use a DMS plugin

BMO learns a plugin from its own files (`daemon/src/guides.ts`); nothing in heyBMO names it. What reads best, in the
plugin's README or `docs/*.md`: one line per function, `dms ipc call <target> <function> <args>   # what it does`,
in a code block (a table row with the call in backticks and its meaning in the next cell works too). Else a
comment right above each function of its `IpcHandler`. A function that answers in words when it did nothing
(`return "No timer"`) teaches the failure; a read function named `status`, `list` or `get…` is what BMO reads after
an action to check it. After a change, the guide is made again within seconds (the plugins folder is watched); see
it with `dms_ipc` and the target alone, or in `~/.local/share/heybmo/knowledge/guides.json`.

### Add a skill

A folder under `skills/` with a `SKILL.md` (front matter `name` and `description`, then the instructions). The
daemon copies it once into `~/.local/share/heybmo/skills` (a user who deleted it does not get it back), and
every brain lists it in the prompt and loads it with `load_skill`. Skills of the user's Claude Code other than
caveman and ponytail (`BORROWED`, `shared/skills.ts`) never reach BMO.

### Make a VoxCPM2 voice

Settings › Expressive voice › VoxCPM2 speaks English and French (Settings › Spoken language) with a voice cloned from
clips you give it, on an NVIDIA card with 7.5 GB of memory free, or an Intel GPU (below). **A voice cloned from a real person needs that person's consent**, and its
clips, their texts and an adapter trained on them stay on your PC: never in this repo, an issue or a pull request (the
French voice heyBMO ships, `assets/voice/french`, is there with its actor's agreement).
BMO installs VoxCPM2 when French is chosen; a `voice/voice.json` of your own there wins over the shipped voice. By hand (about 15 GB): torch is pinned: VoxCPM 2.0.3 does not load with 2.16.

```sh
mkdir -p ~/.local/share/heybmo/expressive/voxcpm2/voice && cd ~/.local/share/heybmo/expressive/voxcpm2
uv venv --python 3.12 venv
uv pip install --python venv/bin/python --torch-backend cu128 voxcpm==2.0.3 torch==2.11.0 torchaudio==2.11.0
HF_HOME="$PWD/hf" venv/bin/hf download openbmb/VoxCPM2
```

On an Intel GPU (an Arc B390 makes a sentence about 1.1x slower than it is said, so its start waits half a second or so),
torch comes from the XPU index, and `device` says which GPU the folder is for:

```sh
uv pip install --python venv/bin/python --index https://download.pytorch.org/whl/xpu --index-strategy unsafe-best-match \
  voxcpm==2.0.3 torch==2.11.0+xpu torchaudio==2.11.0+xpu
echo xpu > device
```

It needs g++ and Level Zero's headers (Fedora: `oneapi-level-zero-devel`), or the voice is 1.4x too slow. Without root,
`sys/include` (the headers) and `sys/lib64/libze_loader.so` (a link to the system's `libze_loader.so.1`) do as well.

Then put in `voice/` one clip of the voice for its timbre and one per mood (WAV, 3 to 10 s, one person, no music nor
noise), each mood's acted the way BMO should sound in it, and `voice.json`:

```json
{
  "reference": "timbre.wav",
  "moods": {
    "neutral": { "clip": "calm.wav", "text": "The exact words of the clip, as they are said." },
    "excited": { "clip": "loud.wav", "text": "Its exact words too!" }
  },
  "slow": 0.67,
  "cfg": 1.6,
  "steps": 10,
  "adapter": "adapter",
  "strength": 1,
  "exclaim": "keep",
  "en": { "clips": true }
}
```

- `moods`: `neutral` at least, which also speaks for the moods with no clip (excited, happy, sad, question, proud,
  sleepy).
- `slow`: the speed the clips are cloned at, 1 as they are. Under 1 a high voice comes out more alive.
- `cfg` (how closely it follows the clip and the text) and `steps` (more is slower).
- `adapter`, `strength`: optional, a folder in `voice/` with a LoRA adapter trained with VoxCPM's own scripts on clips
  at that same speed (`lora_config.json`, `lora_weights.safetensors`).
- `exclaim`: optional, how "!" is written for the model: `"keep"`, or what to put instead, such as `"."` when the voice
  goes up at the end of an exclamation.
- `en`: optional, what English does otherwise: its own `cfg` and `strength`; `"clips": false` to clone the timbre
  alone, for clips in another language whose accent comes through, with `styles` (`{"sad": "a sad, slow voice"}`) to
  say each mood.

The worker reads it at each start (after Sleep after, or when the setting changes). The very first one takes over a
minute, while torch compiles the model, and the light voice speaks English meanwhile; the next ones about 20 s (11 on an Arc B390). If it is wrong,
the light voice speaks English, French stays unsaid, and `~/.local/state/heybmo/daemon.log` says what to correct. `node scripts/perf/voice.ts try voxcpm2` times it
on 20 sentences and keeps their sound.

### Add a setting

1. Its default in `qml/settings/defaults.mjs`.
2. Its row in `qml/settings/entries.mjs` (its section and group, icon, label, help and the words a search may use;
   `soon` while it does nothing), then its control in the section's file (`qml/settings/<Section>Section.qml`, a
   `SettingRow` with `settingKey` and a `Choice`, `M3Switch` or `Card`). DMS's page loads the same file.
3. A property in `qml/settings/Store.qml` (read with `load("<key>")`; a setter if the chat changes it). What BMO
   plays when it changes goes in `reactions.mjs` and `Stage.qml`; if BMO may change it himself (`bmo_settings`),
   its values in `CHOICES` (`entries.mjs`). Never a permission.
4. Bind it where it is used, in `connectChat()` (`qml/Plugin.qml`); if the daemon needs it, add it to the `set`
   message in `shared/protocol.ts` and handle it in `Conversation.set()` and `Client.qml`.

### Let a read-only program run without a card

Add it to `READERS` in `mcp/src/safety/programs.ts` when no option of it writes or runs anything, else a check in
`CHECKS` that returns `strict` for its writing options (so Always allow never covers them) and `ask` for the
rest that may change things; a tool with subcommands also goes in `MULTI` and `SUBS`. Add its lines, the
allowed ones and the tricky refused ones, to the tables of `mcp/test/safety.test.ts`. A private place goes in
`mcp/src/safety/sensitive.ts`. When in doubt, leave it out: an unknown program shows the card.

### Add a provider

1. Its id in `PROVIDERS` (`shared/protocol.ts`), its name, kind, key and default URL in `PROVIDER_DEFS`, and its
   AI SDK model in `languageModel()` (`daemon/src/providers/registry.ts`).
2. How to list its models in `fetchModels()` (`catalog.ts`), and its models.dev name in `SOURCE`
   (`models-dev.ts`) for prices and abilities.
3. A fake of its API in `daemon/test/fakes.ts` if it speaks neither OpenAI's nor Anthropic's, and a case in
   `daemon/test/brains.test.ts`. The tests never call a paid API and never use a real key.

The settings page and the chat's menu read the providers from the daemon's `config`: nothing to add in QML.
A provider whose server the daemon runs itself (`managed`, like `llama`) has no key or URL: the hub asks its
own code (`local/local.ts`) whether it is ready, for its URL and for its models.
A backend of a new kind implements `Brain` (`providers/types.ts`): `run` a turn, `reset`, `forget` one exchange
(or say it cannot, and the conversation starts anew), `snapshot` and `close`. The `<say>` block, the history and
the 10-minute rule are the conversation's business: every word goes through the turn's `delta`.
