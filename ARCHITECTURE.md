# Architecture

heyBMO has three parts that run as separate processes and talk over one Unix socket:

- **The plugin** (`qml/`): a DMS daemon plugin in QML, run by Quickshell inside the shell. It draws BMO and
  the chat in the Island (or in his own window) and holds no conversation state of its own.
- **The daemon** (`daemon/`): a Node program that keeps the conversation with the brain in use (the
  `claude -p` CLI in stream-json mode, or an API or local model through the Vercel AI SDK), the timeline on
  disk, the microphone, his voice and the approvals. It listens on `$XDG_RUNTIME_DIR/heybmo.sock`, quits
  after Settings › General › Sleep after (5 minutes by default; Never; `sleepMin` in the chats' `warm` and `set`) with no
  chat open and nothing to do, and is started again by the chat (or `heybmo`) when needed.
- **The MCP server** (`mcp/`), _bmo-pc_: the tools that act on the PC. `claude` runs it over stdio (for the
  other brains the daemon runs it, over stdio too); it can
  also serve any other AI over localhost HTTP. Its risky tools reach the daemon's socket to ask the user.

```mermaid
flowchart LR
  subgraph Shell["DMS (Quickshell)"]
    Plugin["qml/Plugin.qml<br/>IslandSlot · Store · charger"]
    Chat["qml/chat<br/>Client + views"]
    Face["qml/face<br/>Face.qml + .mjs drawing"]
    Plugin --> Chat --> Face
  end
  Daemon["daemon/src<br/>server · conversation · providers<br/>approvals · dictation · speech · history"]
  Claude["claude -p<br/>(stream-json)"]
  APIs["Anthropic · OpenAI · OpenRouter<br/>Ollama · LM Studio · any /v1<br/>llama-server (built in)"]
  MCP["mcp/src<br/>bmo-pc tools"]
  PC["niri · DMS IPC · PipeWire<br/>NetworkManager · files · shell"]
  Chat <-- "JSON lines<br/>heybmo.sock" --> Daemon
  Daemon <-- "stdin/stdout" --> Claude
  Claude <-- "MCP stdio" --> MCP
  Daemon <-- "HTTPS / HTTP (AI SDK)" --> APIs
  Daemon <-- "MCP stdio" --> MCP
  MCP -- "asks, output, cards<br/>heybmo.sock" --> Daemon
  MCP --> PC
  CLI["heybmo &quot;…&quot;"] <-- heybmo.sock --> Daemon
```

## The layers

| Folder          | What lives there                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plugin.json`   | The DMS manifest: `qml/Plugin.qml` is the component, `qml/settings/Settings.qml` DMS's settings page (the sections of BMO's own).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `qml/`          | `Plugin.qml` wires the plugin: the Island slot it borrows (`IslandSlot.qml`), the voice keys (`VoiceKeys.qml`: `listen` and `dictate`, each a live activity of DMS 2.2's `IslandActivityService` with its own small face), the window, the settings (`settings/Store.qml`), the charger rule (`common/recharge.mjs`), the winter sweater (`Wardrobe.qml`: worn from December to February with Settings › Appearance › Winter outfit, its scenes once, remembered in `~/.local/share/heybmo/winter.json`), the IPC (`dms ipc call heybmo …`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `qml/chat/`     | `Client.qml` is the chat's state with no view (the socket, the exchanges, the asks, the dictation, the model). The views read it: `Header`/`Timeline`, `ReplyScreen` (`ReplyBody` and its `DataBlock`s, `CommandRow`, `AskCard`; their text is `ChatText`, which the mouse selects, its right click `TextMenu`; `ScrollDown` takes it to its end), `WidgetStrip`, `Composer` (`InfoStrip`), `ModelMenu`/`MicMenu`/`SlashMenu` (the composer's / commands)/`DictionaryMenu` on `MenuSurface` (opaque, elevation 3) with `MenuItem` rows, `FaceBox`. `Chat.qml` wires them; `exchanges.mjs`, `slash.mjs` and `dictionary.mjs` hold the pure parts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `qml/face/`     | `Face.qml` runs the clocks, picks the pose and paints a canvas. The drawing is in ES modules: `body` (BMO himself), `projection`, `dimensions`, `geometry`, `ink` (palette, strokes, halftone), `hey-face`, `effects`, `motion` (keyframe tracks), `poses`, `moves`, `blend` (from the pose he was in to the next one when what he does changes at once), `dance` (the music's dance: moves in beats, sets, the feet in the world), `acts` (gags and falls), `sing` (singing a song: the sway, the notes, its pages), `skate` and `board` (the skateboard and its tricks), `tv` (his screen as a TV), `swap` and `swap-comic` (the battery swap), `sweater` (the winter sweater and the scenes where he puts it on and takes it off), `comic`, `lettering` and `print` (Spider-Verse pages: their layout, their words and balloons, the printed look).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `qml/music/`    | `Music.qml` follows the MPRIS player (only while BMO shows): music he dances to or a video he watches, the beat from the player's position; `media.mjs` holds the pure parts (music or video, the tempo's key, the beat at a position).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `qml/mini/`     | BMO in the bar and the closed Island. `Presence.qml` is the one state all his faces show (lit, standby, asleep, the reaction, the corner's sign), from DMS's notifications, the MPRIS player and the daemon's turns, listened to only while a face shows. `MiniFace.qml` draws his screen at 34 x 28: the chat's face (`body.mjs` with `flat`) or the LCD's grids (`pixel.mjs`). `MiniBmo.qml` binds one to the presence; `Widget.qml` (the bar's pill) and `CompactSlot.qml` (a place borrowed by the Island's clock in HomeCompact's row) hold them; `PickUp.qml` is the layer he is dragged on. `mini.mjs` holds the pure parts (kinds of notification, the sleep rule, the signs, the moves).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `qml/pill/`     | `VoicePill.qml` is his pill in the closed Island (his face with its lips on his voice, a wave, Stop), `Voiced.qml` says when it shows, `pill.mjs` the pure part (how long it lingers after his voice).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `qml/common/`   | What the chat and the settings share: `models.mjs` (the brains as the menu and the settings show them), `recharge.mjs` (the charger rule) and `M3E.qml`, Material 3 Expressive's tokens (colour roles taken from DMS's theme, BMO's screen green as custom roles in `M3E.bmo`; the spec's shape, type, motion, state and size scales), a singleton (`qmldir`), and the Material 3 parts the chat is drawn with: `M3Text` (text in a type role, in the shell's font), `M3Button` (filled, tonal, outlined, text and icon buttons, with their state layers, focus ring and 48 px target), `M3Switch` and `M3Tooltip`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `qml/widgets/`  | The live cards: `WidgetCard` and `Hold` (the user always wins a control), and one card per subject.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `qml/settings/` | The settings. `SettingsPage` is BMO's page, in the chat's place (`Rail`, the header, `SearchBar` and `Results` over `search.mjs`, the sections `*Section.qml` built of `Group`, `SettingRow`, `Choice`, `Card`, `Field`, and `Stage`, BMO playing each change by `reactions.mjs`); `Settings.qml` is DMS's page, laid out as the Shelf's and Sands' are (the search on top, `Rail` on the left, one section at a time), over the same sections and search. `entries.mjs` lists the sections, every row's words and what BMO may change himself (`CHOICES`); `Store.qml` is what the plugin reads, `defaults.mjs` the defaults. Brain, Local AI and Permissions still wrap the older components (`BrainSettings`, `ApprovalSettings`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `qml/install/`  | Settings › System › Dependencies, BMO's first run and the chat's offer, on their own socket (`InstallLink`), so the settings and the chat only place them: `Dependencies` (the page, `SystemSection`'s first group: a `CapCard` per capability with its `ItemRow`s, `PlanCard`, `RunBanner`, `Notice`, `CodeBox`), `Setup` (the first run over BMO's screen), `ChatOffer`, `FinishChip`, `RunMini`. `install.mjs` holds the pure parts (words, sums, the first run's steps); `sweep.mjs` and `UninstallSweep` clean up when heyBMO's folder is deleted.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `daemon/src/`   | `main.ts` wires the roles: `server` (socket, routing), `conversation` (timeline, turns, failover), `session` (the claude process), `history` and `copies` (what clearing it erases), `prompt`, `approvals`, `dictation` (on `voice` and `dictionary`, the voice dictionary), `say-block`, `speech` (on `speech-worker.py` and `visemes`), `act`, `action-log` (what BMO did, for a brain that did not see it), `hey` and `rizz` (gags), `sing` (his songs), `beat` (a song heard once, `tempo` its estimate, `tempo-cache`), `images`, `keys` (the keyring), `client` (connect, the `heybmo` command), `term/` (the `bmo` command: `app` the live block, `screen` its rows, `layout`, `graphics` the start's questions and kitty pictures, `art` and `octant` his drawing, `frames` his frames drawn once and cached, `stage` what he plays, `ask` and `chat` its two uses, `plain` plain text; see BMO in the terminal), `config`, `names` (BMO's processes under his own names in the process list: their links, hidden desktop entries and icons). `providers/`: the brains behind one interface (`types`), `claude-cli` and `ai-sdk` (with `pc-tools`, the MCP client), `registry`, `hub` (brains, settings, models), `catalog` and `models-dev` (lists, prices, tools probe), `settings` (providers.json), `errors`. `local/`: the built-in local AI (`local` the facade, `hardware`, `engine` the llama.cpp installer, `models` from Hugging Face, `download`, `runner` llama-server, `catalogue` the suggested models' list, `picks` what fits this PC, `bench` its own speed check). `install/`: what BMO needs (`catalog` the items and their commands, `detect` this PC, `plan` what a batch does and the thresholds, `steps` his own items, `installer` the queue, the first run's answers and the chat's offers, kept in `install.json`). |
| `mcp/src/`      | `main.ts` (stdio or `--http`), `server.ts` (registers `tools/*`), `island.ts` (the line to the daemon: cards, rows, `withAccess` for the access categories), `run.ts` (commands and answers, masked), `http.ts`, `safety/` (the approvals' gate: parser, programs, private places, masker), `system/` (system_info's readers).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `shared/`       | `protocol.ts`, the socket protocol, `socket.ts`, its path, `skills.ts`, BMO's skills (three sources, the seeding), and `trust.ts`, Settings › Approvals' file.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `test/`         | `qml/` (node tests of the QML side's pure modules, and `tst_*.qml`, chat views driven by Qt's `qmltestrunner` on `stubs/` of DMS and Quickshell, and probes run by Qt's `qml`; `fake/` stands in for DMS's `qs.Common`) and `render/` (screenshots of the face), and `tmp.ts`, loaded before every test file: its temp folders go in one folder removed at its end.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `scripts/`      | `heybmo` (the command), `bmo` (BMO in the terminal), `install-whisper.sh`, `install-voice.sh`, `qml-check.ts` (qmllint and qmlformat).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `skills/`       | BMO's own skills (`<name>/SKILL.md`), copied into `~/.local/share/heybmo/skills` by the daemon (`seedSkills`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `assets/`       | `fonts/` (VT323), `voice/` (bmo.onnx, his Piper voice, and his recorded lines), `icons/` (his processes' icons in the process list, installed by `names`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `docs/`         | Design material (the hey face's mockups).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

## The protocol

Every message between the daemon and its clients is one JSON object per line on the socket. The types are in
[`shared/protocol.ts`](shared/protocol.ts), the single source of truth: `ClientMessage` (what the chat, the
`heybmo` command and the tools send), `ServerEvent` (what the daemon sends to every client) and `ToolEvent`
(what it sends to one tool). QML cannot import TypeScript, so `qml/chat/Client.qml` follows that file by hand:
change both together.

In short: a client that connects gets `history` (with a reply still streaming, if any) and `config`. `say`
starts a turn, which streams `user`, `delta`, `tool`, then `done` (or `error`, with `fix: settings` when the
brain's settings can solve it); `abort` stops it (and his voice). `set` changes the brain (provider and model),
the speed or the reply language (during a reply, at its end). `clear` erases the timeline and every copy of it
(`history` comes back empty; see Clearing the history); `delete` erases one exchange, named by its question's `at` (`deleted`); `new` (the chat's /new) makes the
next message start a new conversation and keeps the timeline. Each question carries its
conversation's `session`: a new one (after 10 minutes of quiet, a deletion in the current one that its brain
cannot forget, or `new`) is a new conversation, which the timeline marks with a gap. The settings page talks to the daemon
too: `setKey`, `clearKey`, `setUrl`, `testProvider` (answered with `tested`), `models` (answered with the
list), `pin`, `toolsOverride` and `failover`; every change comes back as `config`. `listen` drives the dictation
(`listen`, `level`, `warn`, `heard`); a voice key's `listen` carries `to` (`bmo`: said to him as a dictated message;
`cursor`: pasted where the cursor is by `clipboard.ts`, `wl-copy` then `dms clipboard send-paste`), and its `listen` and
`heard` carry it back, so the chat's field ignores them; a dictated `say` carries `heard`, what the mic put in the field, and the voice
dictionary comes as `dictionary` (on connect and at each change), which the settings page and the chat's panel
change with `dictionary`. His voice sends `speaking` and one `mouth` per sentence; `speak` (a gag's
line) and `hush` go the other way. A tool's `ask` is relayed to the chats until one sends `answer`; its
command's output streams as `out` and `cmd`; a tool that runs without a card says `run` instead, and its
command streams the same way. The ask carries `rule`, the kind its Always allow would remember (`answer` with
`always`). `trust` (on connect and at each change) is Settings › Approvals (the level, the categories, the always-allowed
kinds), which the page changes with `trust`.
`tempo` asks a track's beat (cached, or heard once when the chat allows it) and comes back as `tempo`.
`act` (bmo_act; `times`: a named move up to 5 times in a row), `widget` (show_widget), `override` (the user kept a value) and `changes` (what changed during
an exchange) are relayed and kept on the exchange.

## The MCP tools

`media_control` (any MPRIS player over the session bus with busctl, `music/mpris.ts`: the one playing, else the
default player, which it opens when none runs; what plays, the controls the player says it can do, its own volume),
`volume`, `audio_output` (sound); `list_apps`, `open_app` (apps); `open_path` (a folder or file in its default
app through xdg-open, the user's folders by name in English or French from `user-dirs.dirs`; a private place, a
program or a `.desktop` file asks first); `bmo_act`, `show_widget` (BMO
himself, harmless); `run_shell`, `read_file`, `write_file` (the gate decides, below; a card in the Island, else a
desktop notification); `load_skill` (one of BMO's skills, listed in his prompt); `memory` (a lasting line he
offers to remember, or forgets, each after a card: `prefs.md` in his knowledge folder); `wifi`, `bluetooth` (network;
what can cut BMO off is asked); `screen`, `power_profile`; `pc_power` (locks at once through DMS's `lock`
target; sleep, restart and shut down through systemctl after a card). The access categories, each off, ask or allowed in
Settings › Approvals: `system_info` (System info: the PC's state from /proc and /sys, `mcp/src/system/`);
`install_updates` (the whole update on `run_shell`'s admin card: `pkexec dnf upgrade --refresh -y`, then `flatpak update`
on the same row, then DMS's plugins as the user: `dms plugins update --all --check`, then `dms plugins update <id>`
for each, never one whose folder holds changes not committed or commits not pushed (DMS clones a fresh copy in place
of a folder whose pull fails), which is kept and listed; then `dnf needs-restarting -r`; it forgets the updates
`system_info` kept);
`clipboard` (Clipboard: wl-paste and wl-copy); `notifications` (Notifications: DMS's history in
`~/.cache/dms/notification_history.json`, `notify-send`, do-not-disturb through `dms ipc`); `list_windows`,
`focus_window`, `move_window`, `close_window` (by id, or every window of an app), `screenshot` (Windows and screenshots: niri; a screen through `dms screenshot`,
which leaves the clipboard alone, a window through niri, whose copy to the clipboard is undone; the picture goes
to the model as an MCP image; with `save`, DMS keeps it for the user as the Print key does, a file and the clipboard,
and the model gets only its path); `notes` (Obsidian notes: the vault Obsidian's own `obsidian.json` lists as open,
under `~/.config/obsidian` or the Flatpak's, never a fixed path; search, read, list and duplicates follow the
category, while create, append, summarize, sort, merge and undo show their card whatever it says
(`withAccess(…, change)`); a sort is one card with the plan as a table; a merge moves the old note to the vault's
`.trash`; nothing under a dot folder is read or changed; every change is logged, with what each note held before,
in `~/.local/share/heybmo/notes-undo.json` (0600, the last 30) for undo, which refuses a note changed since);
`play_music` (Music: an album, a playlist, an artist or a song by name, `mcp/src/music/`; first the user's default
player (`xdg-mime query default audio/mpeg`) when it has a command that searches its library (`mpris.ts`
`LIBRARIES`: Dux Music's `dmusic ipc`, `browse.search` then `player.play`), a player with none said so plainly; then
Feishin when it is installed (first when it is the default) through its own remote control, a WebSocket that
searches its server and plays, its port and login read from Feishin's localStorage at each call and never copied;
else the music folder, by mpv; YouTube Music through yt-dlp and mpv, or a Spotify link over MPRIS `OpenUri`, when
asked; searching shows no card); `dms_ipc` (DMS and its plugins, below: a target alone gives its guide; a call is
checked against it, runs as `dms ipc call` through the same gate as `run_shell`, and its answer is judged: "No
timer", not found, an error, a non-zero exit or nothing at all is an error for the model and a red failed row in the
chat (`failed` on `ran` and on the `Cmd`), and after an action the target's read function shows its effect on the
same row). A failed row whose same call (the same target and function, else the same command) works later in the
turn is `fixed` (`Approvals.ran`): grey "fixed by BMO", not red (Sands off, then turned on). Once the turn is over,
a card of five rows or more (`rowsOf`, `exchanges.mjs`) shows the reply first and folds the rows that ran on their
own under one line that unfolds them; a card's row and a real failure stay in sight. A timer plugin's calls (`start`, `stop`, `add`, `toggle`, `pause`, `resume`, `undo`, `snooze`,
`status`, `list`, `panel`: `TIMER_FREE`) run without a card unless Settings › Approvals always asks; `clear`, which
empties every timer, keeps its card. `plugins install <id>` installs a plugin of DMS's registry (`dms plugins
install`, on a card with no Always allow), then turns it on once DMS has found it (`plugins enable`); the card of
`plugins enable` says it turns a plugin on. `run_shell` judges a plain `dms ipc call` the same way, a timer's going
without a card as well (`timerFree`); a pipe or anything chained still asks. A change to a control
a card shows listens a moment for the user's `override`, so the model learns the user kept their value.
Everything a tool hands back to the model goes through the secret masker (`safety/mask.ts`, in `run.ts`'s
`text()`).

### Approvals

Settings › Approvals lives in `~/.config/heybmo/approvals.json` (0600, `shared/trust.ts`): the trust level
(`ask`, `readonly` by default, `all`), the access categories (`systemRead`, allowed by default; `clipboard`,
`notifications`, `windows`, `notes`, `music`, ask by default; each `off`, `ask` or `allowed`) and the always-allowed kinds. The daemon writes it (`Approvals.setTrust`, a card's Always allow);
the tools read it at every call, so a change holds at once, for any AI. `mcp/src/safety/`:

- `shell-parse.ts` reads the line like bash (quotes, escapes, `~`, globs expanded against the disk) and fails on
  anything but simple commands in plain pipes, with redirections only to `/dev/null` or between stdout and
  stderr. A failure means the card.
- `programs.ts` says what each command does: `safe` (a read-only program or subcommand), `ask` (it may change
  something; its kind, program plus subcommand, can be always allowed) or `strict` (a card every time: admin,
  shells, interpreters, wrappers, destructive programs, and the write options of reading programs).
- `sensitive.ts` names the private places, checked as written, through symlinks and by name; a recursive reader
  (`rg`, `grep -r`) may not search a folder that holds one.
- `gate.ts` decides: admin and private places always ask; `ask` asks for everything; `readonly` runs what is safe
  or always allowed; `all` runs everything else but a destructive program aimed at home, `/` or a private place.

A command run without a card still goes through the daemon (`run`, then `out` and `ran`): the chat shows its
row (marked auto) and the action log says `ran without a card`. A tool of an access category goes through
`withAccess()` (`island.ts`): off answers so, ask shows the card, allowed says `run`; its row reads as its own words
(`read the clipboard`), its output masked, and the action log names it by its kind (`clipboard \`read the
clipboard\` → ran without a card, exit 0`). What a category covers cannot be read around: `niri msg windows` asks
in a shell, and DMS's clipboard and notification histories are private places.

### Skills

BMO's skills come from three places only (`shared/skills.ts`): his own folder `~/.local/share/heybmo/skills`,
which the daemon seeds at its start from the repo's `skills/` (each skill once, listed in `.seeded`, so the user's
changes and deletions stay), then caveman and ponytail, read where Claude Code installed them
(`~/.claude/plugins/installed_plugins.json`). Every brain sees them the same way: their index in the system prompt
and the `load_skill` tool. The claude CLI is not given Claude Code's own skills: it runs with `--setting-sources ''`,
`--tools ''` and `--strict-mcp-config`, and with `ENABLE_CLAUDEAI_MCP_SERVERS=false` (`claudeEnv`): the CLI fetches the
user's claude.ai connectors even under `--strict-mcp-config`. So no other skill, plugin, hook, MCP server or CLAUDE.md
of the user's reaches it, and the two kinds of brain cannot drift apart. caveman is for his thinking and what he writes to tools (the prompt says
so); his replies and his `<say>` block keep BMO's voice.

### What he knows, and how fast he answers

Settings › Brain › Speed (`speed` in `providers.json`, `BrainSettings`) holds four switches, all on by default. The
model picked by default is Claude Sonnet 5.5, with plain requests going to Haiku 5.5:

- **Knows this PC** (`profile`): `knowledge.ts` writes `~/.local/share/heybmo/knowledge/pc.md` at the daemon's
  start from read-only commands (os-release, lscpu, pactl, bluetoothctl, nmcli, lpstat, xdg-user-dirs, dnf,
  flatpak, `niri msg`): about 1.5k characters, ~400 tokens, no serial, no secret, home as `~`. It goes at the end
  of the system prompt, which stays the same between turns and is cached. `pc-detail.md` holds what is too long for
  it (the screens), read with `read_file` when needed. The DMS targets follow, one line each, from the PC guides
  (below). `prefs.md`
  (the `memory` tool's lines) follows under "What the user asked you to remember". The prompt's "Where to look
  first" line says which tool or command answers what.
- **The PC guides** (`guides.ts`, `shared/guides.ts`): what each DMS IPC target does, so BMO calls it right. For
  each plugin in `~/.config/dms/plugins` with an `IpcHandler`: the `dms ipc call <target> <function> …` lines of
  its README and `docs/` (code lines with a `# comment`, backticked calls, table rows), completed by the comment
  above each QML function, the literal answers its source returns ("No timer" becomes a failure answer) and `dms
  ipc show`'s typed signatures. DMS's own targets come from its QML (`/usr/share/quickshell/dms`, the user's copy,
  or `DMS_SHELL_DIR`); `niri msg`, `nmcli`, `wpctl` and `playerctl` give their `--help`, trimmed to their commands.
  A plugin whose doc has no IPC line and whose functions have no comment gets its doc summarised by the light
  model: one `claude -p` call for all of them, never more per update, retried at the next refresh if it failed.
  Each source has a fingerprint (plugin.json's version, its docs, its QML; DMS's version and QML; the help
  text): an unchanged one is not made again. They are made at the daemon's start and when the plugins folder or a
  plugin's folder changes (an install, an update, a removal: `watchPlugins`, 3 s after things settle), into
  `~/.local/share/heybmo/knowledge/guides.json`: secrets masked, home as `~`, 200 characters a function, 3000 a
  guide. The prompt lists the targets (`promptLines`, 3.6k characters at most: the plugins first, the panels on
  one line, the targets BMO's own tools cover on another, the plugins installed but off, and a systemd reminder
  when no timer plugin is there); `dms_ipc` with a target alone gives the whole guide.
- **Quick commands** (`quick`): `quick.ts` matches a plain order in French or English against fixed phrasings
  (anchored whole: "monte le son de spotify" is not "monte le son"), reads what it needs (`list_apps`, the paired
  devices, the outputs, the networks) and calls the same bmo-pc tools through `Brains.call` (`PcTools.call`), so
  the gate, the cards and the access categories are the same as a model's. Something missing gets one question;
  a question mark, two orders, a name that fits nothing go to the model. The exchange is kept like a reply (`by`
  "quick command", no tokens) and the next model turn reads it before its message (`quickNote`). Each reply
  has two or three lines in his voice, picked with the conversation's `rand` (tests: the first), and a mood for the
  expressive voice (`<say mood>`: a timer set proud, a snooze sleepy, a failure sad...); about one line in three
  that went well opens on one of the voice's cached openers (`OPENERS`, takes of `speech-expressive.py`'s
  `BARE`: "Done!", "Beep boop!"...), and one failure in three on "Uh-oh!" or "Oops!" (in place of its own "Oh no,"),
  never with `BMO_RIZZ=off`. "What time is it?" is read from the clock. Timers read the
  guides: the one timer plugin there is (Sands' `smartTimer`: a target whose `start` takes a text) gets `start "30
  min lasagnes"`, `add`, `stop`, `pause`, `resume`, `undo`, `snooze`, `clear` or `status`, the reply reading the
  state `dms_ipc` read back; "how long is left?" is the one question it answers itself. With no timer plugin, or it
  off, or DMS down, a reminder from a user systemd timer (`systemd-run --user … notify-send`, after its card),
  then Sands on its own card: installed from DMS's registry when no timer plugin is there, turned on when it is off
  (DMS down: neither). Once Sands is there, the reminder moves into it (`moveIn`): `start` for the time left with
  the same label (retried a few times while a plugin just loaded says no target), confirmed by the status read
  back, and only then `systemctl --user stop bmo-timer-….timer`, which runs without a card (BMO's own units, by
  name: `programs.ts`). A refused start, a timer the status does not show, a failed stop or a reminder under 15 s
  from ringing keep the reminder, and the reply says why. A reminder that waits for Sands (none, off, its card said
  no, DMS down) is kept in `~/.local/share/heybmo/reminders.json`; when Sands comes by itself, the guides are made
  again and `movePending` moves it in with the same checks, one try each, no chat (only the log). Installed: its
  folder lands (`watchPlugins`). Turned back on in DMS's settings, its folder unchanged: `watchTurnedOn` watches
  DMS's `plugin_settings.json` and acts only when Sands' `enabled` goes from off to on (the last value read kept,
  3 s for the writes to settle); any other change there makes nothing again. The model's own `systemd-run` reminders are never kept there nor moved;
  several timer plugins, a time of day or more numbers go to the model.
- **Automatic model** (`routing`): `router.ts` sends a plain request to the small model (`routing.small`, Claude
  Haiku 5.5 by default, a local model as well) and the rest (pictures, long or multi-step, why and how, fixing,
  installing, updating, cleaning, backups, writing) to the model picked, which also stands behind the small one if
  it fails. A short follow-up stays with the model of the turn before. The reply says `<model> · auto`, and ASK THE
  BIG MODEL sends the question again with `big` (no quick command, no routing). A PC call of the small model that
  fails (not one the user refused, nor a category off) stops it there: the big model takes the same turn, told what
  failed with the target's guide (`takeOver`), its reply replacing the small model's words (`handOver`: a `replace`
  event clears them in the chat, the history keeps only the big model's, and what his voice was saying of them
  stops); the reply
  says `<model> · after <small> failed`.
- **Ready when open** (`warm`): the chat sends `warm` when it opens (the Island or the window), at the first letter
  typed and when it closes.
  Open, `Conversation.warm` starts the bmo-pc server of the quick commands (`PcTools`) and the claude process the
  next turn will use (`ClaudeCliBrain.warm`: the small model's when Automatic model is on, the same prompt, so the
  turn keeps the process); closed, they stop between turns and the session resumes at the next message. About
  370 MB while open (claude 137 MB, its bmo-pc 110 MB, the daemon's 125 MB).

## The life of one reply

1. You type in the composer (`qml/chat/Composer.qml`) and press Enter: `Client.send()` writes
   `{"type":"say","text":…,"look":…}` on the socket.
2. The daemon's `server.ts` routes it to `Conversation.say()`: the message joins the timeline (saved half a
   second later), every client gets `user`, and the hey gag's dice roll in Spider-Verse (`hey.ts`: one time in five,
   never two messages in a row): a bare greeting gets his hey face and a 'hey' with no model, any other message a
   note asking the model whether it greets, in any language and anywhere in it, and to start with `<hey/>` if so,
   which plays the face (taken out of the stream like the rizz mark). One time in five
   the rizz gag's dice win (`rizz.ts`, rolled before the turn, and only when BMO is in view: the message came from
   the open Island, his window or `bmo`, never from a voice key or `heybmo "…"`): a note after the message asks the model whether it
   is about the system's updates, a compliment, a flirt or "rizz", and to start its reply with `<rizz/>` if so
   (`<rizz own/>` for a flirt with a line of its own, half the time); an update run by a quick command needs no
   model. The mark is taken out of the stream; `rizz` plays his face and his line, put in front of the reply
   ("T'es en manque hein !", a `replace`), or the model's own once its first line is whole. A plain order is done
   there as a quick command; otherwise the router picks the small model or the one in use (above).
3. The brain in use runs the turn (`providers/`): the claude CLI brain starts `claude -p` if it does not run
   (resuming the saved session) and writes the message on its stdin, after a `[Now: …]` line with the local
   time (`nowLine()` in `prompt.ts`: per message, so the system prompt stays cached); an AI SDK brain streams the request
   with the conversation's messages and bmo-pc's tools. Either way the words go out as `delta`, each tool as
   `tool`, all through `Conversation.onDelta`, the one place the reply's text passes: it takes the `<say>`
   block out for his voice and saves the rest as it streams. A brain that fails before any word goes to the
   next one of the failover chain when it is on.
4. A tool runs in the MCP server. A risky one opens the Island with an `ask`; the chat shows `AskCard`, your
   Allow goes back as `answer`, and the command's output streams to the screen as `out`. A read-only one says
   `run` and streams the same way, without a card.
5. The end of the turn: the daemon computes the stats (the CLI's cost, or the tokens priced with models.dev or
   the provider's list), saves the reply with its commands, and
   sends `done`. Meanwhile the chat showed the words as they came, BMO danced (`Client.busy`) and talked
   (`spoke`), and the cards for the tools used appeared under the screen.

## The conversation and the history

`Conversation` keeps one conversation at a time, whichever brain answers: its id is on each of its questions
(`session`), and the timeline draws a gap where a new one starts. A message 10 minutes or more after the last
activity starts a new one (every brain forgets, `Brains.reset()`); the time is saved, so the rule holds across
restarts. Each brain keeps its own memory of the conversation and saves it in the history file: the claude CLI
its session id (it resumes with `--resume`), the AI SDK brains their messages, grouped by exchange. A switch to
another brain mid-conversation starts it from the conversation's text (`carry`), each reply followed by its
exchange's action log (`action-log.ts`): `[BMO did: …]`, the tools with their outcome (kept on the question as
`did`), the commands with their state and exit code, the cards and the changes. So a brain that takes over (the
failover runs the chain again at every turn) never sees "done" without its trace, and the prompt tells every
brain to trust that record and to claim no action it did not do. A turn that acted and then failed is given to
the next brain from the text too.

`delete` asks the brain holding the conversation to forget the exchange (`Brain.forget`): the AI SDK brains
drop it from their messages; the CLI cannot drop one from its session, so the next message starts a new
conversation. `history.json` (format 2, `history.ts`) holds the timeline (200 exchanges), the conversation's
state, each brain's memory and a reply still streaming, which comes back as interrupted after a crash. A file of
format 1 is copied aside (`history.json.v1-…`) and converted at the first load.

### Clearing the history

`/clear`, Settings › Clear history (which asks first) and `heybmo --clear` send `clear`. `Conversation.clear()` stops
the reply in progress and his voice, empties the timeline and writes `history.json` at once with a new conversation
(every brain forgets, so the claude session and the AI SDK brains' messages saved there go too). Then, once the
brains have stopped writing (`Brains.reset()` resolves when the claude process has quit, killed after 3 s),
`copies.ts` erases every other copy; a message sent meanwhile waits in the queue. Erased:

- Beside the history: `history.json.v1-*` (a file of format 1 copied aside) and `history.json.bad-*` (an unreadable
  or newer file set aside).
- The claude CLI's transcripts of BMO's sessions, in `$CLAUDE_CONFIG_DIR` (else `~/.claude`)`/projects/<name>/`, where
  the name is `BRAIN_DIR` with every character but a letter or a digit as `-` (`-home-me--local-share-heybmo-brain`):
  its `*.jsonl` files and its session folders (named by a session id: tool results, subagents). Its `memory/`, its
  other files and every other project are never touched.
- The claude CLI's logs of which tool BMO called when: `~/.cache/claude-cli-nodejs/<name>/mcp-logs-*`.
- In `$XDG_RUNTIME_DIR`: the pictures pasted in the chat (`heybmo-paste-*.png`; the chat's /clear also drops those
  waiting in the composer) and a dictation's recording (`bmo-voice.wav`, which whisper's end already deletes).
  Pictures dropped from the file manager are the user's own files and stay.
- In the temp folder: a window screenshot whose server died before it cleaned up (`bmo-shot-*`).

Kept: the daemon's log (`~/.local/state/heybmo/daemon.log`), which holds no conversation (an error goes there as its
kind and frames, never its message: `log.ts`), what BMO knows of the user (`~/.local/share/heybmo/knowledge/`:
`prefs.md`, the lines the `memory` tool keeps, and the PC profile), his skills, `tempo.json`, `winter.json` (that he put his winter sweater on this winter), the settings
(`~/.config/heybmo/`: providers, keys, approvals, the voice dictionary), DMS's plugin settings, the models and voices,
the model caches. Outside heyBMO and left alone: DMS's clipboard history (a window screenshot passes through the
clipboard), the shell's history of `heybmo "…"`, Quickshell's log, and the files Claude Code keys by BMO's session ids
that hold no message (`~/.claude/file-history/<id>/` lists the tools used, `~/.claude/session-env/<id>/` is empty).

## His voice

BMO speaks English with `assets/voice/bmo.onnx` (Piper), or with the expressive voice, whatever the screen's
language, unless Settings › Voice › Spoken language says otherwise (below). His voice is the only thing heard, with
his recorded lines ("Hey!", the rizz line, "BMO is so warm!"): no sound effects. The model writes a short spoken version first in every reply, in a `<say mood="…">…</say>` block (`prompt.ts`; moods: excited, happy,
sad, question, proud, sleepy, neutral). `say-block.ts` takes it out of the stream as it comes, so the screen, the
history and a chat that reconnects never see it, even when a tag is cut between two chunks, and reads its mood.
Its sentences go to `speech.ts` as each one is whole, before the screen's text arrives; a sentence under eight
words waits to go with the next one (short sentences are where the expressive voice glitches most).

**Spoken language** (`speakLang`: English by default, Français, or Auto, the reply's language, English when that is
neither): the prompt asks for the block in it, and a quick command has a French line beside its English one
(`quick.ts`: the screen's words, or its own where they do not suit the voice). What the model wrote decides in the end:
each sentence goes to the worker with the language its small words show (`clearLang` in `say-block.ts`), a French
and an English one never joined, so a reply may mix both; in English, a French sentence stays unsaid. `speakable`
writes the numbers, times and units out (`french.ts`). VoxCPM2 speaks French, with the user's own voice
(`voxcpm2/voice`) or the shipped one (`assets/voice/french`); in Français, and in Auto with the replies in
French, it is the expressive voice whatever the one picked (`inFrench` in `plan.ts`). When it cannot (its files missing, under 7.5 GB of GPU memory free, saving power, a failed load, an error
mid-sentence), the light worker says it with Piper's `fr_FR-siwis-medium`; without that model the French sentence stays
unsaid and its text is on the screen: no English voice ever reads it. His recorded lines and the gags' stay English.
The voice chosen installs by itself (`voiceNeeds` in `plan.ts`, `auto` in `installer.ts`): on a choice and at the first
chat of a daemon, so an update that wants another version brings it too. The daemon also runs `npm ci` as it starts when
its packages are missing or older than the lock file (`deps.ts`).

`speech.ts` keeps a speech worker running, which returns each sentence's sound and its phonemes with their times.
It writes the sound to one `pw-play` per utterance and sends the face each sentence's mouth: `visemes.ts` turns
the phonemes and the sound's loudness into ten shapes timed as an animator would (lips shut on m, b, p for two
drawings at least, the tongue on l, n, th, a weak consonant taking its vowel's shape, rest in the silences), with
the sentence's mood and the time its sound will be heard: now, plus what `pw-play` and the output hold (`latency.ts`
asks PipeWire for the default sink's latency each time he starts to speak, so Bluetooth earphones are followed).
The face (`lipsync.mjs`, drawn by `mouth.mjs`) plays them 75 ms ahead of the sound, turning from shape to shape;
in Spider-Verse one shape per held drawing, 50 ms ahead. The bar's and the Island's faces get the same events from
the plugin's `Presence`. A recorded line's phonemes are in `<clip>.json` beside it. The workers speak the same JSON-lines protocol (`say` with its text, language and mood, `cancel`; `ready`
with the rate, a `chunk` per sentence, `done`), so another engine is one more worker. A voice that streams sends a
sentence in several chunks, all but the first marked `more`, each with the phonemes of the whole sentence so far:
`speech.ts` sends its mouth again from the sentence's start, a little longer each time, and the face plays the last one.

- **Light**: `speech-worker.py`, Piper in the venv `scripts/install-voice.sh` makes; its chunks carry espeak
  phonemes. It ignores the mood.
- **Expressive**: `speech-expressive.py`, on the GPU, with one of four voices (Settings › Expressive voice). M3 is
  Chatterbox multilingual v3 in English, with its exaggeration and cfg set by the mood; fish-speech 1.5
  (`speech-fish.py`, a child in its own venv, which reads the mood from the words) clones the Fish Audio BMO voice's
  sample. fish-speech is the better at interjections, M3 at sentences (more varied, better pauses), so the two
  hybrids let M3 say the sentences and replay interjection takes fish-speech made once: in the Fish Audio voice's (M3
  cloning its sample; the default) or in bmo.onnx's timbre (M3 cloning bmo.onnx, the takes through RVC). A
  hybrid holds M3 alone while BMO speaks. M3 alone and fish-speech alone stay. The safeguards are the same for all: interjections
  are respelled ("Tah-dah"); each take is checked (a wav2vec2 CTC transcript against the text, and the voice lab's
  acoustic checks: noise bursts, pitch jumps, length, long gaps) and generated again while it fails, within a retry
  count and a time budget (CTC's split "BE MO" counts as his name); a sentence that still fails is said by the
  light voice, never glitched. A bare interjection ("Ta-da!", "Whoa!", "Uh-oh!"…) is said at the head of a carrier
  sentence and cut there, kept when whisper.cpp hears it (`cache/<voice>/`, six takes each, made by the installer
  with `--takes` or at the first load; one added later is made at the next load), then replayed at random, never the
  same take twice in a row, alone or at the head of a sentence (before a comma too). At the head of a sentence the
  sentence is made first: the take is one whose last pitch is within 2 semitones of the nearest to the sentence's
  first, brought to the sentence's loudness (A-weighted active level) with a per-interjection offset (`LOUDER`: Psst
  4 dB and Hmm 2 dB under, Ta-da and Whoa 2 dB over), then about 0.3 s of silence; alone, to a sentence's usual
  level. A take starts at its first sound (a fall's Ouch lands on the hit). The Fish voice hybrid's Ta-da is
  spelled "Ta-daaa!" and made in rounds of 16 (8 at most) until six are near the take the user picked by ear
  (`TADA_REF`, `ta_da_shape`: the "da" starts about 5 semitones over the "ta", goes 2 up at once, comes back down
  and stays level, held 0.57 s: it falls, it never rises at the end), only those kept, fewer if so: about one take
  in a hundred comes out so (2 in 123 on 2026-12-13). RVC (`speech-rvc.py`, the voice lab's bmo-light model) turns the hybrid's
  takes to bmo.onnx's timbre; on M3's sentences it is off (`BMO_VOICE_RVC=1`: it lost interjections and brought the
  timbre no closer). A swapped word ("her phone") passes the CTC check: wav2vec2-base misspells too much to compare
  words one by one. Its
  chunks carry phonemes too: the letter timings of the same CTC pass joined to the light voice's phonemizer
  (`speech_marks.py`), and for a kept take its own marks, timed on the recording by a phoneme aligner
  (`speech_align.py`: shipped beside heyBMO's takes, made in the background for the ones a PC made, its model kept
  in `aligner/`). It is ready at once: until the voice has loaded (10 to 12 s, plus a few minutes the first time if
  the takes are not made yet), a Piper child says everything. Its files live in `~/.local/share/heybmo/expressive`
  (`BMO_EXPRESSIVE`): `venv/`, `hf/` (the weights), `ref.wav` (bmo.onnx's voice, M3's prompt), `fish/` and `rvc/`,
  symlinks into the voice lab for now. fish-speech 1.5's weights are CC-BY-NC-SA-4.0 (non-commercial): the
  installer will download them from Hugging Face and show the license, nothing of them is in the repo.
- **VoxCPM2** (Settings › Expressive voice): `speech-voxcpm2.py`, on CUDA alone, a voice cloned from clips of the
  user's own. For each sentence the model goes on from a real clip of its mood, with a small LoRA adapter if the voice
  has one. The clips are played slower before they are cloned and the result faster by as much, which brings a high
  voice out more alive. It streams: a chunk of about 0.1 s leaves as soon as the model gives it, so the first sound
  comes early. An alignment needs the whole sentence, so the mouth's timings are estimated (`spread` in
  `speech_marks.py`): the light voice's phonemes (espeak's French ones for French) run at a usual rate while there
  is voice, and a pause puts them back on the nearest comma or full stop, better at each chunk. No take is checked nor
  made again; a sentence that fails (out of memory, a CUDA error) is said by the light voice if it is English, and the
  worker goes on until he is quiet, when `speech.ts`, told so (`failed`), starts a new one. After a load that
  failed, or a worker that died, the light voice speaks and VoxCPM2 is tried again 5 minutes later. All it needs is in `voxcpm2/` in the expressive voice's folder, which the installer does not make and never removes: `venv/`, `hf/` and `voice/`, the
  clips and `voice.json`, which holds every setting of the voice (CONTRIBUTING.md, "Make a VoxCPM2 voice"). What both
  workers need (the protocol, the queue and its cancel, the light voice's child) is in `speech_shared.py`.
- **Which one** (Settings › Voice engine): Light; Expressive when its files, a CUDA GPU and AC power are there;
  Auto (the default) the same with enough free VRAM for the voice and a margin (4.5 GB for M3 and the hybrids, 3 GB
  for fish-speech alone). VoxCPM2 takes about 6 GB: it wants 7.5 GB free (its load takes 7 for a moment) with Expressive too, and Auto short of them takes
  the light voice, not the fast one. It is picked when a worker starts; anything
  missing, or an expressive worker that cannot start, gives the light voice silently.
- **Load on use**: a worker starts when BMO shows with his voice on (the chat's `warm`), at the first letter typed (the
  same `warm`: the voice may have stopped since), when Space is held, or at his first words, and stops after Sleep after without a word (the expressive one frees about 4.4 GB of VRAM
  with M3 or a hybrid, 3 GB with fish-speech, 6 GB with VoxCPM2).
  It is swapped while he is quiet when the setting changes or the PC goes on battery; when VoxCPM2 made way (memory,
  power), each use looks whether it can come back, but not right before an English reply: the light voice says that one,
  and it comes back once he has spoken.

- **When he speaks** (Settings › Voice): Off, Dictation (the reply to a dictated message, the default) or
  Always. The lines of gags and falls (in English, in a bubble) speak unless Off; they never cut a reply. As he
  hits the ground in a fall he says a short Ouch ("Ouch!", "Ow!", "Oof!", "Owie!", at random, never the
  same twice running; kept takes in the hybrids), 0.1 s early for the voice to start. The
  rizz line is the exception on screen: written in the reply's language, said in English (the model's own, in the spoken language). Two lines are
  recordings played as they are whatever the engine (`assets/voice`, `CLIPS` in `speech.ts`): the hey gag's
  "Hey!" and the rizz line; without its file the rizz line goes to the engine, respelled for Piper ("Feeling
  needy... huh?": as written, Piper often says "needy health?").
- **He sings** two Christmas songs when asked ("chante Jingle Bells", "sing we wish you a merry christmas",
  "chante une chanson de Noël" for one at random: quick commands; the `bmo_sing` tool for the model; `dms ipc call
  heybmo sing`): `sing.ts` plays a take shipped in `assets/voice/songs` (made once in the voice lab from a public-domain score
  written for it: SoulX-Singer sings it, the `bmo-light` RVC model, trained on Piper's bmo.onnx, gives it his
  timbre on the score's pitch, and a soft chiptune backing plays under it), so it starts at once with
  no GPU. Its mouth comes as a sentence's, from the score's syllables (ARPAbet): each note opens on its consonants
  and holds its vowel; a `sing` event gives the face the notes and the beat (`sing.mjs`: a sway on the beat, the
  eyes shut on long notes, music notes rising, Spider-Verse pages at the big moments). A click on him or Escape
  hushes it; asked during a reply, it waits for the reply's end; with Voice Off the face sings it alone.
- **He goes quiet at once** when you hold Space, type, send a message, press Stop, clear the history, delete
  the exchange he is answering or turn the voice off:
  `pw-play` is killed and the rest of that reply is not said. Closing the Island does not stop him.
- **No block**: if the model forgets it, he says the reply's first sentence when the reply is in a language he speaks aloud
  and that sentence is short, else nothing. A reply that is only a block shows the spoken text on the screen.

## His pill

Whenever he speaks aloud and his window does not show the chat (a reply asked in the Island's chat, closed since), the closed Island shows `VoicePill.qml`: his face with its lips on his voice, a
wave from his mouth, Stop. It is the power menu's compact face, lent by `IslandSlot` (`face`, `folded`) as Shelf
lends the clipboard's for its format pill (`requestActivity("powermenu", false, false)`, its length told with
`setDestinationContentLength`). Collapsed, the Island has no dismiss layer: a click elsewhere goes to your app and the
pill stays. It shows while he speaks, a second after (`QUIET_MS`) and, while his turn runs, 15 s for the next
sentence (`voiceHolds`, `LINGER_MS`, read by `Voiced.qml`); then it folds home and the slot's own face comes back. Whatever else takes
the Island (the launcher, a notification, the chat) has it; the pill comes back once it folds
home. A click on him or his wave opens the chat on his answer; Stop sends `hush`. His
voice comes from `Presence`'s line (`speaking`, `mouths`, kept for a pill that shows after a sentence came), which
never starts the daemon, never sends `warm` and never counts as a chat: it connects when a face shows, the chat
opens, and lets the daemon quit when idle.

## The voice dictionary

`daemon/src/dictionary.ts` keeps `~/.config/heybmo/dictionary.json` (0600), read at each use, so a hand edit holds:

- **Words** go to whisper as its prompt (`--prompt`), within its limit (224 tokens, each word counted
  generously): the most used first (a transcript that holds a word counts as a use), then the most recent; the
  most used go last in the prompt, where whisper keeps them. A transcript that is the whole list said back is dropped.
- **Replacements** "heard → written" run on the transcript before it goes out as `heard`: whole words or short
  phrases, in one pass, the longest first, any case, accents counted (an accented letter is a letter, so "pet"
  never touches "pète"), the written form kept as it is.
- **Learning**: the daemon compares a dictated `say`'s `heard` with its text, word by word. Each swap of up to
  three words a side is counted once per message and becomes a learned replacement the second time. Never
  learned: a rewrite (more than half the words, or a run of more than three), what looks like a secret (the
  masker's patterns, a word mixing letters with digits or signs), a sentence's capital, accents alone, an ending
  or a word under 3 letters (grammar), or other words altogether (a mishearing is spelled close). Undoing a
  learned replacement drops it; one the user removes is blocked (`blocked`, in the same file): the same
  corrections never learn it again.
- Settings › Voice › Dictionary (`DictionaryCards.qml`, through `BrainLink`) and the chat's panel (`DictionaryMenu.qml`,
  opened by `openDictionary()` on `Chat.qml`: the mic menu's last row, `dms ipc call heybmo dico`) add and remove
  words and replacements.

## BMO in the terminal

`bmo` (`daemon/src/term/`) is one more client of the socket, like `heybmo`, laid out as
`docs/design/bmo-terminal/SPEC.md` says. `bmo "…"` sends `say` and follows its own turn; `bmo` alone is the chat on
the Island's conversation (`history`, then every event). Each `say` carries `cwd`, the folder `bmo` was started in:
the daemon tells the brain (a line in the turn, not in the history) to run commands and read relative paths there.

**The live block** (`app.ts` on `screen.ts`): the last rows of the terminal, bottom-anchored, never the alternate
screen. BMO on the left and the exchange in a rounded panel on the right (`layout.ts`: BMO L 28 x 20 cells from 120
columns and 30 rows, M 21 x 15 from 100, else his small face S 16 x 5 over a full-width panel, a bare panel under 60
x 16, plain text under 40 x 10), the input bar full width under it, the status bar last. Rows are rewritten only when
they changed, a frame is one write inside synchronized output (`?2026`), positions are absolute from the cursor's row
at start (a DSR answer). When an exchange ends and the next begins, the finished one is written above the block as
ordinary text (`commit.ts`: the time, your words as typed, one row a card, the reply), into the blank rows under the
prompt first, then the screen scrolls: the terminal's own scrollback, selection and search keep it, and it stays after
exit. A resize erases what the terminal reflowed of the block and draws it again.

**The start's questions** (`graphics.ts`): one write asks for the kitty graphics protocol (`a=q`), whether the
terminal reads a picture from a file (`a=q,t=f` on a tiny real PNG, `~/.cache/heybmo/term-probe.png`), the cell's size
in pixels (`CSI 16 t`), the background colour (OSC 11, for the light palette), the cursor's row (DSR), the terminal's
name and version (XTVERSION, `CSI > 0 q`) and the device attributes (DA1). The answers are read until DA1 comes or
300 ms pass. A terminal that answers the graphics query OK gets pictures, whatever its name; one that also reads the
file gets paths instead of bytes; one that answers both the graphics query and an XTVERSION of kitty
plays the clips itself (Ghostty, and herdr, which answers with Ghostty's version, keep the first frame). `keys.ts` keeps
the answers apart from the keys.

**BMO's frames**: `frames.ts` has Qt draw each clip once, headless (`test/render/Sequence.qml` on
`qml/face/Face.qml`, two processes at a time, about 80 s), at 4/3 of the sheet's size (336 x 480 after the crop): the
idle at 8 frames a second, every move (busy, talk, groove, the acts, the falls, the song, the pokes) at 12. Each
frame is kept three ways in `~/.cache/heybmo/term/<hash>/`: a 256-colour palette PNG (`png/`, one file per
distinct frame, `quantize.ts`: median cut and k-means over the frame's own 2 000 to 3 700 colours, no dithering,
about 17 MB for all; 25 MB with the dots), and dots for octants at L (56 x 80) and M (42 x
60), deflated per clip. The hash covers `qml/face`, the sequence and the clips' list. When the daemon starts and the
frames of the face as it is are missing, it starts `bmo --frames` once at `nice 19` and the idle I/O class
(`term/preload.ts`); a `bmo` that still finds none starts it too and runs without BMO meanwhile. A finished build
keeps the two newest faces (this one and one more, so the main checkout and a worktree keep theirs) and never deletes
a folder being drawn (`.part`); a drawing left for an hour goes. `stage.ts` picks the frame: the clip the daemon's
events ask for (`act`, `hey`, `rizz`, `sing`), queued, over the loop of his state (`talk`, `busy`, `groove`,
`idle`); the clock steps at the rate of the clip on screen, and he rests after 60 s without news.

**Drawing him** (`art.ts`): with kitty graphics, three ways, by what the terminal answered. Where it plays kitty's
animations, each clip goes once as one animation (`a=t` its first frame, `a=f` the others with their gap, `a=a` to
play it: a loop for ever, a move once from its start), placed over his cells; `bmo` writes nothing while it plays and
places another clip's animation when the stage changes clip (four kept, the oldest freed). Elsewhere each frame's
PNG is sent once and placed (`a=p`, `C=1` so the cursor does not move), a new frame placing its picture and removing
the last placement. Where the terminal reads files, a picture goes as its path (`t=f`; the terminal reads it, the
cache keeps it), else as its bytes in base64. Pictures live in the block only: their placements are removed before
any scroll or erase, so none reaches the scrollback, and every picture is freed (`a=d,d=I`) at exit. Without
pictures, octants (`octant.ts`, Unicode 16's 2 x 4 dots a cell, U+1CD00 and the block characters it reuses; two
colours a cell, the farthest pair of its dots), `BMO_ART=half` for half blocks (`cells.ts`). The small face is his
screen (eyes and mouth per state): a picture where pictures are (`face-picture.ts`: drawn with signed distances in
the face's colours, 640 x 400, made once per state), else half blocks. `--still` or `BMO_STILL=1` keeps him on one
frame.

**The rest**: `editor.ts` the multi-line input with its history, `menus.ts` the / menu (the Island's commands and
choices), @ files from the folder, Ctrl+R, the model picker; `exchange.ts` an exchange from the history or the live
events (`tool` with its input, `toolDone`, `cmd`, `out`); `draw.ts` the cards (folded rows, open boxes with the
output's ends, diffs, permission cards with the 400 ms guard and `y` for admin commands); `md.ts` the reply's
markdown; `chrome.ts` the panel, the input bar and the status bar; `style.ts` the palette (dark, light), widths and
the wrapping with French spacing. Piped, not a terminal, `NO_COLOR`, `TERM=dumb`, `--plain`, a locale that is not
UTF-8 or a terminal under 40 x 10: `plain.ts`, plain text with `[y/N]` questions. `test/vt.ts` and
`test/term-shot.ts` replay what `bmo` writes in a pty and draw it, for screenshots.

## What BMO needs

`daemon/src/install/` knows each thing BMO needs and how it gets here: a system package (through the package
manager, in one `pkexec` command per batch, the exact line shown first; on an atomic system or an unknown
manager only a line to copy), an item of his own in `~/.local/share/heybmo` (no root, every download pinned to its
sha256), or a program he only looks for (`claude`). `detect` reads the PC when asked (never in a loop), `plan`
says what a batch will do and whether it asks first (root, over 2 GB, a heavy batch on battery or a metered network)
or must not start (under 20 % of battery), and `installer` runs one job at a time, stoppable and resumable except
the root step, each failure with its kind. Clients send `install` actions (`status`, `plan`, `start`, `cancel`,
`remove`, `setup`, `offer`…) and get `install` (the whole state), `installPlan` (to the asker) and `offer`
(broadcast: the chat offers a missing feature, once per feature, never after Do not ask again).

`qml/install/` shows it in three places, each with its own `InstallLink` (a new one shows the last state any of
them got, `install.mjs`'s `recalled`): Settings › System › Dependencies (`Dependencies`, `SystemSection`'s first
group on both settings pages; its cards answer the search's `dep…` entries in `entries.mjs` and light), the first run (`Setup`, over BMO's screen in `Chat.qml` while the daemon's
`setup.state` is `new` or `on`; `dms ipc call heybmo setup [step]` previews it without sending anything) and the
offer (`ChatOffer`, with `FinishChip` and `RunMini` under BMO). `UninstallSweep` in `Plugin.qml` checks, when DMS
lets the plugin go, whether `plugin.json` is gone; if so a detached `sh` waits a few seconds, stops the daemon and
removes his downloads and `~/.cache/heybmo`, never the history, the skills or the settings.

## How settings flow

BMO's settings page (`qml/settings/SettingsPage.qml`, opened in the chat's place by its settings button, `/settings`
or the model menu's last row) and DMS's page (`Settings.qml`: the same rail, search and section files) write DMS's plugin data through a
`Store`. `Store.qml` reads it, and reads it again on `pluginDataChanged`, so both pages and the chat follow a change at
once; BMO's own `bmo_settings` tool reads and changes the settings `CHOICES` lists (a list setting, `LISTS`, takes
its values comma-separated) through the plugin's IPC
(`getSettings`, `setSetting`, which checks the value), after a card; and the model, one of the menu the daemon
sends a chat that connects (`config`), saved in both stores: DMS's (`setModel`) first, then the daemon's
`providers.json` (`set`). His shortcut is not in either store but in niri's config: `shared/shortcut.ts` reads every
bind of `config.kdl` and its includes, and owns `~/.config/niri/heybmo.kdl` (`toggle`; heyBMO 0.5 and 0.6 also wrote a Super+Space bind there, which `heybmo --shortcut` removes at each DMS start: `dropTalk`), which
`config.kdl` includes (`include optional=true "heybmo.kdl"`). A new combo is refused when niri already binds it
(the answer names that action), noted when an app uses it, then written atomically, checked with `niri validate`
and put back as it was on a refusal; `config.kdl` only ever gets the include line, after a yes on the page's card. The pages reach it through the daemon (`shortcut` messages: `get`, `check`, `set`, `include`), `bmo_settings`
calls it directly after its card, and the installer's first run writes Super+Shift+B when there is no file yet. `Plugin.qml` binds the store's values into the
chat (`connectChat()`): Motion into the face (`poseRate`, `comic`), the dictation language into `Client.lang`, the reply language and the
model into `Client`, which tells the daemon with `set`. When the chat changes one of them (the language
button, the model menu, BMO switching looks with bmo_act), it emits a request; the store saves it, and the
change comes back the same way, so the settings page and the chat never disagree. Defaults live in
`qml/settings/defaults.mjs`. BMO in the bar's settings (`mini*`, their own section Settings › Bar & Island, `BarSection.qml`)
reach his faces the same way, through the store.

The brains' own settings (servers' URLs, pinned models, tools forced on or off, the failover chain) live in
the daemon, in `~/.config/heybmo/providers.json`, and the keys in the system keyring (`secret-tool`,
service=heybmo provider=<id>; `~/.config/heybmo/keys.json`, 0600, only without a secret service). The settings
page's Brain section (`BrainSettings.qml`) has its own socket (`BrainLink.qml`): a key goes from the field to
the daemon and never comes back, only its mask. The provider and model in use are also plugin settings
(`provider`, `model`), so the chat follows them like the rest. Model lists, models.dev's prices and the tools
probes of local models are cached in `~/.cache/heybmo`.

The built-in local AI (the `llama` provider, `daemon/src/local/`) is set up from the settings with the `local`
message and answers with a `local` event (its state: the engine, this PC's hardware, the models and their disk
use, the picks that fit, the memory setting, the download going on). Everything lives in
`~/.local/share/heybmo/llama`: `engine/<build>-<backend>/` (llama.cpp's official release for CUDA 13, CUDA 12,
Vulkan or the CPU, the first that sees its device), `engine.json`, `models/<id>/` (a GGUF, its vision projector
`mmproj-*`, `model.json`), `downloads/` (`.part` files, resumed, renamed once their sha256 matches). The daemon
runs llama-server in router mode on 127.0.0.1 and a free port (32k context, one slot) at the first turn, or as a
chat opens. The chat says when it shows with `warm` (the message that also starts the claude process); the memory
setting (`local` in providers.json) decides the rest: `island` (the default) loads the model in use as a chat opens
and stops the server once the last one closed and no reply runs, `onUse` unloads it after the idle time (`--sleep-idle-seconds`), `always` keeps it and the daemon up.
llama.cpp is installed only by the page's Install button. A local brain (Local AI, Ollama, LM Studio) has its own small model for the automatic model,
`speed.routing.local`, none by default (`Conversation.small`): nothing leaves the PC. Its prompt is `systemPrompt`'s `short`
one, and for Local AI the chat's `warm` has the models in use read it into llama-server's cache (`AiSdkBrain.warm`).
Its prompt and tools take about 9k of the 32k, so its history is cut by size too (`LOCAL_CHARS` in `ai-sdk.ts`), oldest
exchange first; the chat's context ring shows the last request (`TurnEnd.ctx`), not the sum of a turn's tool steps.

The suggested models are `data/local-models.json` (`catalogue.ts`): GitHub's copy on heyBMO's main branch, fetched at
most once a day and kept in `llama/catalogue.json` with when it was checked, else the copy the plugin ships; what comes
from the network is validated field by field (Hugging Face GGUF refs only, each weights file's sha256 pinned and checked
by `pull` before a download) and dropped whole at the first fault. `picks.ts` turns it into what this PC can run:
quality from the catalogue (BMO's tools and French, measured once with his prompt), memory computed (GGUF, KV cache measured at
16k and one slot, doubled for the 32k context, llama.cpp's buffers) against the card or two thirds of the RAM for a shared GPU or the processor, speed
scaled from the RTX 5080 the catalogue was measured on by the memory bandwidth (`hardware.ts` reads the RAM modules
from udev; graphics cards by name, llmfit's table). After a download, `bench.ts` runs llama-bench on BMO's prompt
length once no reply runs, with llama-server stopped, and keeps the result per model and engine build in
`llama/bench.json`; a measured speed replaces the estimate.
