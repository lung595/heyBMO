# Roadmap

Ideas, not promises, and no dates. The sections come in this order, each one built, tested and reviewed before the next. Bmo uses the network only to reach the brain you picked (none with a local model), the model lists and models.dev's prices, and only when you call it; and, only when you turn Web on, the search engines his own SearXNG asks and the pages a web tool reads, each shown as a source.

## Design

- [x] The states to show: idle, listening, thinking, speaking, waiting for a reply, error.
- [x] Three directions for the Island and the chat: native Island, Console, Companion.
- [x] Pick one direction, then port it to QML: the native Island.
- [x] Rendering: Bmo drawn in 2D like the show, in a QML Canvas: a projected box, flat fills, black ink, rubber-hose limbs. A 3D toon Bmo in Qt Quick 3D was tried first and dropped, then removed from the repo.
- [ ] ~~The 3D model~~: dropped with the 3D look.

## The face in the Island

- [x] A prototype: Bmo in the open Island, toggled with `dms ipc call heybmo toggle` (Super+Shift+B in niri by default, rebound in Settings › General › Shortcuts).
- [x] An animated face in the Island with its states, in the open Island and in the bar.
- [x] BMO in the bar: a DankBar widget (Add widget, left or right) and, if asked, the closed Island by its clock. His real face at 34 x 28, Smooth or Pixel LCD; lit 10 s after an event, then his backlight fades off (standby); asleep in the night light's hours with Zz; a reaction to the notification kinds checked, a new song, a reminder, a reply ready, and a sign in his corner. Click: the chat; hold and drag: his window opens where you drop him.
- [x] The open Island: a chat with the transcript, the reply as it streams, confirmation cards and a text field.
- [x] Replies easy to read at a glance: Markdown drawn, not shown raw (bold, lists, headings, code); links and sources as small chips to click, not long URLs; shorter replies that keep the essentials (the answer first, a few points, details only when asked).
- [x] Two looks for everything: Smooth, or Spider-Verse (12 drawings a second, halftone, smears) where the big moves get a comic freeze frame with English lettering. Switch in Settings › Motion or by asking BMO.
- [x] Gags: a fart (asked, or rarely on his own, with a spoken excuse) and a "hey" face for any greeting in Spider-Verse (1 in 5, the model's call on a winning roll).
  - [x] The "hey" face redrawn from the user's own mockup, with a "HEY!" comic panel in Spider-Verse.
- [x] The Spider-Verse panels printed like a comic: one layout for every panel (BMO whole in the middle, his feet in the panel), a balloon drawn and lettered by hand, the words in the same hand, Ben-Day dots that stay put with a plate out of register, heavier ink at the lower right, a white gutter.
- [x] Knocked over by a hard grab while he moves: seven falls, he gets up by himself with a line he says aloud.
- [x] Skateboarding: the board rolls in, BMO jumps on and does a trick on the spot when asked (ollie, kickflip, heelflip, shove-it, 360 flip, 180, manual, pivot) or a combo, and bails now and then (1 in 6).
- [x] A dance when music plays: MPRIS says what plays (no listening for that), the beat of each song is heard once (about 6 s, on AC only) and kept; nine moves from the show's clip in sets of 8 or 16 beats, mirrored, front or three-quarters, with the song's energy; a video gets him sitting with its thumbnail on his screen, a new song shows its cover. A living GROOVE! panel in Spider-Verse.
- [ ] A frame rate limit for everything of BMO's that moves (his face, the bar, the Island, the chat), so nothing runs at the screen's full rate (120 fps seen while dictating). Start with dictation: find what redraws at 120 fps, cap it, and measure before and after.
- [ ] Breakdance: toprock, footwork, freezes and power moves, once his moves are realistic and nothing morphs any more (the continuity and realism work comes first).
- [x] Weather scenes: asked, or in a brief, BMO acts the weather out (rain and his umbrella, sun, snow, wind, storm, fog), on the big face, with a sign in the bar and the Island; Smooth and Spider-Verse.
  - [x] The big face: 14 scenes of about 4 s from DMS's weather code, wind and day or night, the night ones with the moon (clear, clouds, wind); Settings › Appearance › Weather scenes; skipped in Do Not Disturb.
  - [x] The closed Island: his small face, an animated icon and a short line ("Il pleut, 12°") while the chat is closed; `dms ipc call heybmo mini weather:CODE,WIND,DAY,TEMP` to try it.
  - [x] The sign in the bar: the weather's icon in his corner, on a small dark tile, as long as the Island's pill.
- [ ] Idle life: sleep and reactions to notifications are in the bar; tired when the battery runs low, more so under the critical threshold, is not yet.
- [ ] Battery swap: when you plug in the charger under the DMS low-battery threshold, Bmo changes its batteries. New ones drop from the top, it opens the hatch on its back, throws the old ones away, powers off, reboots and smiles.
  - [x] The scene, version 2, rated 8/10: 10 s at 60 fps on the show's staging, ending with Bmo falling on his back onto the new batteries. Play it with `dms ipc call heybmo swap`.
  - [x] A Spider-Verse version, picked in Settings › Motion: 12 drawings a second, halftone, smears, a glitch at the power cut, and comic-panel freezes with lettering at the catch, the throw, the fall and the leap (16.6 s).
  - [x] The trigger on a real charger plug: under the DMS low threshold, once per discharge, skipped in fullscreen and Do Not Disturb. Not yet tried on the laptop.
  - [x] "Recharge-toi" in the chat plays it, also on a PC with no battery; it plays in BMO's box in the chat.
  - The Island opens for the scene; a setting keeps it closed, and a short head-only version plays instead.
  - Once per discharge by default; a setting replays it at every plug-in.
  - Skipped in fullscreen and in Do Not Disturb. No sound.
  - Poke it during the scene and it reacts. A few surprises hide in it.

## The brain

- [x] A local daemon in TypeScript (Node 22) that drives the `claude` CLI in stream-json mode: the user's Claude subscription by default, or an API key set in the settings. The model is picked in the settings or the chat's menu, and stays (default `claude-opus-5-5`). Dictation and reply languages are settings too (French by default).
- [x] PC control as a separate MCP server in TypeScript that any AI can use: stdio and HTTP on localhost. Cloud AIs come later, behind a tunnel with authentication.
- [x] A new conversation after 10 minutes idle, across restarts too, for every brain; the history erased whole or one exchange at a time.
- [x] A built-in local AI: llama.cpp run by BMO, installed without root, the build for the PC's graphics card.
  - [x] Settings › Local AI: the engine, the catalogue (online, with a shipped copy), what is on disk, the memory setting.
  - [x] A recommendation for any PC: quality measured with BMO's own prompt and tools, memory computed, speed from the memory bandwidth, then measured on the PC once installed.
  - [ ] More measuring points for the speed: an AMD card and an AMD iGPU (Vulkan), a CPU-only PC.
- [x] Faster replies: simple requests go to a smaller model, quick commands (timers…) run without one.
- [ ] Long chats are compacted.
- [ ] Memory in local files, shown and erased from the settings.

## Inputs

- [x] Talk: hold Space in the open Island (or click the mic); whisper.cpp on the GPU writes it in the field.
- [x] A voice dictionary: a word list given to whisper, replacements, and learning from your corrections.
- [x] Voice keys from anywhere (Settings › General › Shortcuts, none by default): Talk to BMO (press, speak, press again: the Island shows him listening, thinking, then the start of his answer) and Dictate anywhere (the words are pasted where the cursor is, Ctrl+Shift+V in a terminal). Each is a live activity of DMS 2.2's Island with its own small face.
- [ ] Hold to talk on a voice key (niri's binds fire on press only): see the options in the voice keys' notes.
- [x] `heybmo "..."` from a terminal.
- [x] `bmo` in a terminal: BMO animated in half blocks while he answers, and a small chat with him.
- [x] `bmo` rebuilt as a terminal UI like Claude Code's: BMO as a real picture (kitty graphics) or in octants, the conversation in a panel, rich input, / menu, tool and permission cards, status bar; finished exchanges stay in the scrollback.
- [x] `bmo` smooth on any PC: kitty's animations where the terminal plays them (kitty, Ghostty, herdr), pictures by path, 8 frames a second at rest, frames drawn ahead by the daemon.
- [ ] `bmo`: mouse as an option, a per-folder conversation, sextants where a font lacks octants.
- [x] Typing in the open Island; ↑ / ↓ walk back through what you asked.

## Tools and permissions

- [x] Media: any MPRIS player and the default one (search by name in Dux Music), Feishin, Jellyfin Desktop, Jellyseerr.
- [x] Apps and niri windows, system settings.
- [x] Terminal and files.
- [x] The clipboard, the notifications and do-not-disturb, the windows and screenshots, each with its own Off / Ask / Allowed in Settings › Approvals.
- [x] Skills: his own (PC care, Fedora updates, niri, DMS), plus caveman and ponytail, for every brain.
- [x] DMS and its plugins through their own docs (the PC guides), and timers: Sands, or a systemd reminder without it. A call that did nothing shows as failed.
- [x] The Obsidian vault: search, read, write and add to notes; sort them by subject (folders, tags, [[links]]) on one card with the plan, merge duplicates into the vault's trash, summaries on long notes; every change on a card, undo for the last one, never a deletion. Its own Off / Ask / Allowed (Obsidian notes).
- [x] Live widgets in the chat: Wi-Fi and Bluetooth, volume and music, screen, battery and power; you always win over Bmo.
- [x] A "/" menu like Claude Code's, with pickers for /model, /wifi and the rest; Tab completes, Enter runs.
- [x] Safe actions run at once. Files and shell ask with a card in the chat that shows the command and why; admin goes through pkexec. A spoken "yes" comes later.

## His assistant work

Chosen by the user. The order: web search, DMS's weather, agenda and notifications, the briefs, the weather scenes, then Proton Mail. Every action that sends or changes something shows a card first.

- [ ] Proton Mail through Proton Mail Bridge: read and summarise mails, draft a reply, send it after a card. After the web tools and the briefs.
- [ ] Discord through its desktop notifications: read the messages, reply after a card.
- [ ] SMS and phone calls through KDE Connect.
- [x] What came while you were away: a summary of the notifications you got, from DMS's notification history.
- [x] The agenda and the tasks DMS already keeps (khal or DankCalendar): read them, in their own Agenda category (ask by default); creating events comes later.
- [x] The weather DMS already fetches (its providers, its location), read through heyBMO's own IPC handler.
- [x] Briefs: the weather, the agenda, the tasks, the notifications (the mails once they exist), built from the tools above, not their own engine (plan: [docs/design/web-tools.md](docs/design/web-tools.md)).
  - [x] A Briefs page in the settings: presets ("Brief" first, more of your own), each source on or off and in your order, its phrases and a short command like `!b`, Try it now.
  - [x] Phrases, the short command and `/brief [name]` start one before the quick commands; `bmo brief [name]` in the terminal.
  - [x] Automatic: the first unlock of the day, a time on some days (the plugin, since the daemon sleeps); an Island activity and the chat's card; a phrase that clashes with a quick command refused on the page.
  - [ ] The mails in the brief, once they exist.
- [ ] Tidying files (Downloads first), each move on a card.
- [x] A check for system updates, with the "T'es en manque hein !" gag (only with BMO in view); updating also updates the DMS plugins, never one with local changes.
- [ ] Explaining a screenshot of a window or of an error.
- [ ] Home Assistant for the smart home, once there is hardware to drive.
- [x] Web search, with its sources (plan and measurements: [docs/design/web-tools.md](docs/design/web-tools.md)).
  - [x] A "web" access category in Settings › Approvals, off by default; every call shows its source.
  - [x] `web_search` through BMO's own SearXNG: a podman container started on the first search and stopped when he sleeps; podman and its image in Dependencies.
  - [x] `web_read`: a page's clean text (Readability), no cookies, no LAN addresses unless you typed them.
- [ ] Mini games in the Island.
- [ ] Translation, spoken and written.

## Voice

- [x] Spoken replies in BMO's own English voice (a fan-made Piper model in `assets/voice`, run locally), whichever brain answers, with lip sync; Settings › Voice: Off, Dictation or Always.
- [x] A mouth in sync with his voice: ten shapes timed on the real sounds (both voices, the recorded lines, the interjection takes), ahead of the sound as in animation, in the sentence's mood, on the big face, the bar's and the Island's, following the output's latency.
- [ ] Lip sync checked by ear on Bluetooth earphones: it follows PipeWire's report, not yet heard on a real pair.
- [x] A voice of your own, cloned from your clips with VoxCPM2 on an NVIDIA GPU, which speaks French as well as English, with a mouth for both; Settings › Voice › Spoken language: Auto, Français or English.
- [x] An expressive voice in French and in English that costs nothing to use: BMO's French voice ships with him, on VoxCPM2, local, on an NVIDIA or Intel GPU, and installs by itself once French is chosen.
- [x] A lighter French voice, for a PC without a big GPU: Piper's `fr_FR-siwis-medium`, on the processor. It does not have BMO's timbre.
- [x] The expressive voice on Intel (XPU) and AMD (ROCm) GPUs too; Auto keeps Piper where it is slow (an Arc B390: ~5 s a sentence).
- [x] A more expressive voice on a CUDA GPU: Chatterbox (M3) for the sentences, fish-speech takes for the interjections, checked by whisper; Piper stays the light voice.
- [ ] A faster expressive voice: its first sound sooner.

## Waiting on Dux Modular Shell

BMO's processes in one row of the process list: [dux-shell#4639](https://github.com/duxlabs-dev/dux-shell/pull/4639) (draft). Until then, each has its own row, with BMO's name and icon.

DMS 2.1 has no plugin interface for the Island, and no plugin group in its home row ("Home compact"): BMO in the closed Island borrows a place by its clock in that row until DMS has one. `IslandActivityService` (on dux-shell `master`, in no release yet) lets plugins publish their own live activities: Bmo uses it as soon as a release has it. Until then, Bmo can borrow an Island sheet the way Sands does, checked before each use and given back after.

## Later

- [x] **Other brains**: Anthropic, OpenAI and OpenRouter with a key, local models (Ollama, LM Studio, any OpenAI-compatible server), on the Vercel AI SDK with the same tools and approvals; keys in the keyring; models browsed and pinned in Settings › Brain; failover.
- [x] **Driving other plugins** through a generic DMS IPC tool.
- [x] **Settings**: BMO's own Material 3 Expressive page, also in DMS's plugin settings with a rail on the left; the installer is its System › Dependencies.
- **Drop BMO on an app** (concept C, Le Miroir): drag him from the bar onto a window and he sits in its corner and answers about it. Waits on niri exposing the positions of tiled windows; for a web page's text, the browserGlass companion.
