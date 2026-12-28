<div align="center">

# heyBMO

**A little robot assistant in the Island of [Dux Modular Shell](https://github.com/duxlabs-dev/dux-shell) (DMS).**

Call it with a key, or from a terminal with `bmo "..."`. It listens, thinks, answers and acts on your PC.
Anything risky waits for your yes.

[Roadmap](ROADMAP.md) · [Changelog](CHANGELOG.md) · [Architecture](ARCHITECTURE.md) · [Contributing](CONTRIBUTING.md) · [License](LICENSE)

</div>

> [!NOTE]
> **Early, but it installs and runs** (see [Install](#install)). `dms ipc call heybmo toggle` (niri: Super+Shift+B) opens BMO in the Island, or detached in a window: a chat with his green screen, a two-part composer, dictation (hold Space) and his own spoken voice, live widgets and command cards. The brain is a local daemon on your Claude subscription (the `claude` CLI), an API key (Anthropic, OpenAI, OpenRouter) or a model on your PC (Ollama, LM Studio, any OpenAI-compatible server), with a local MCP server that acts on the PC. Two looks: Smooth or Spider-Verse (Settings › Motion, or ask him). The [roadmap](ROADMAP.md) says what is done and what comes next.

## What it does

- **Lives in the Island**: an animated 2D BMO next to a chat. He faces you, reacts to clicks, turns when you grab him, and moves when asked (flips, up to five in a row, cartwheels, dances, or moves the model writes as keyframes). Detach him into his own window, or keep him in the bar as a widget.
- **Talks your language**: write, or hold Space and speak (whisper.cpp on the GPU, all local). ↑ brings back what you asked, like a shell.
- **Text you can take**: select any text of the chat with the mouse (his replies, your message, commands, code, tables) and copy it; a right click offers Copy, Select all, Ask BMO (the text quoted in the field) and Read aloud. A long reply follows itself as it comes in, and stays put when you scroll up, with a button to get back down.
- **Speaks back**: BMO answers aloud in his own (fan-made) English voice, a short spoken version of his reply whichever brain wrote it, with his mouth in sync; the screen keeps your language. Piper on the CPU, or a livelier expressive voice on a CUDA GPU (Chatterbox and fish-speech), all local. He speaks French too (Settings › Voice › Spoken language): choose it, and BMO brings his French voice by himself. **Big up to Julie Basecqz**, the French voice of BMO, and to **Niki Yang**, his original voice. Settings › Voice: Off, Dictation (when you dictated) or Always.
- **Acts on your PC**: media (an album, a playlist, an artist or a song by name, in Feishin, your music folder, YouTube Music or Spotify), volume, apps and niri windows, Wi-Fi, Bluetooth, screen, power profiles, files and terminal. Live cards in the chat let you take over; you always win. He says what he really did, and what failed or you refused, even when another brain takes over.
- **Works in your Obsidian vault**: finds and reads notes, writes new ones or adds to them, and tidies up: moves notes into the right folder, adds tags and [[links]], finds duplicates to merge, puts a summary on top of long notes. Every change shows a card first (a sort is one card with the whole plan) and can be undone; he never deletes a note.
- **Asks when it matters**: read-only commands and ordinary files run at once, and you still see every command and its output; anything that can change something, and private files (keys, keyrings, browser profiles, `.env`), wait for _Allow_ on a card that shows the exact command and why, or _Always allow_ for its kind. Settings › Approvals sets how much he may do alone. Admin goes through the system password dialog, never through BMO, and secrets reach the model masked.
- **Any brain**: the `claude` CLI on your subscription, Anthropic, OpenAI or OpenRouter with a key (kept in the system keyring), or a local model (his own built-in llama.cpp, Ollama, LM Studio, vLLM). Pick a model in the composer, browse and pin more in Settings › Brain; speed, tokens and cost (from models.dev) show under it. Optional failover to the next brain when one fails.
- **Dances to your music**: when a player plays music and BMO is on screen, he dances on its beat (heard once per song, locally); a video gets him sitting with its thumbnail on his screen, like a TV.
- **A bit of fun**: the battery swap when you plug the charger in low with his chat open (or ask him), skateboard tricks (and bails), comic freeze frames in Spider-Verse, and a couple of gags.

## Requirements

- [DankMaterialShell](https://github.com/AvengeMedia/DankMaterialShell) 2.1 or later on [niri](https://github.com/YaLTeR/niri), PipeWire.
- Node 22.18 or later (it runs the TypeScript as is) and git.
- A brain: the `claude` CLI signed in to your subscription, an API key (Anthropic, OpenAI, OpenRouter), or a model
  server on your PC (Ollama, LM Studio…). `secret-tool` (libsecret) keeps the keys.
- For dictation (optional): a Vulkan GPU driver and the tools to build whisper.cpp
  (Fedora: `sudo dnf install -y glslc vulkan-tools cmake gcc-c++ git`). BMO installs them himself if you let him.
- For his voice (optional): nothing, BMO fetches his own copy of `uv`. The expressive voice needs a graphics card PyTorch runs on: NVIDIA (CUDA), Intel (XPU: Arc or the processor's own, with Level Zero's loader, which BMO installs) or an AMD card (ROCm).

## Install

```sh
# 1. The plugin, where DMS looks for it
git clone https://github.com/lung595/heyBMO.git ~/.config/dms/plugins/heyBMO
cd ~/.config/dms/plugins/heyBMO
npm install

# 2 and 3, dictation and his voice: BMO's first run offers them when he first opens, and so does
# Settings › System › Dependencies. From a terminal instead:
scripts/install-whisper.sh   # dictation: builds whisper.cpp with Vulkan, fetches its model (about 600 MB)
scripts/install-voice.sh     # his voice: Piper in its own venv (about 210 MB); the voice is in the repo

# 4. The terminal commands (optional; Settings › System › Dependencies › Terminal command does the first one):
# bmo "text" asks BMO, animated in the terminal; bmo alone is a small chat with him
ln -s "$PWD/scripts/bmo" ~/.local/bin/bmo
bmo --frames                 # draws his frames once (about 80 s; the first bmo does it on its own otherwise)
# heybmo "text" asks him in plain text, for scripts
ln -s "$PWD/scripts/heybmo" ~/.local/bin/heybmo
```

5. Restart DMS (`dms restart`), then turn heyBMO on in DMS's settings, under Plugins.
6. Let niri read his shortcut: add this line at the end of niri's config (`~/.config/niri/config.kdl`), or say yes
   when Settings › General › Shortcuts offers it:

   ```kdl
   include optional=true "heybmo.kdl"
   ```

   His first run writes `~/.config/niri/heybmo.kdl` with Super+Shift+B; change it there (Settings › General ›
   Shortcuts › Change) or ask him.

7. Pick his brain in Settings › heyBMO › Brain: nothing to do if `claude` is signed in, else paste an API key or
   choose a local server. Everything he keeps (history, models, tempo of your songs) lives in
   `~/.local/share/heybmo`; his settings for the brains in `~/.config/heybmo`.

To update later: `git pull && npm install` in the plugin's folder, then `dms restart`. To remove heyBMO, delete
its folder: BMO removes what he downloaded, his cache and his processes' names in the process list by himself (Settings › System › Dependencies can also remove it
all first); the conversations stay in `~/.local/share/heybmo` until you delete them. Developers: see
[CONTRIBUTING.md](CONTRIBUTING.md).

## How it is built

The plugin (`qml/`) draws BMO and the chat; a local daemon (`daemon/`) keeps the conversation with the brain in use and talks to the chat over a Unix socket; an MCP server (`mcp/`) gives the model its tools. [ARCHITECTURE.md](ARCHITECTURE.md) explains the layers, the protocol and the life of a reply.

Details, order and open questions: [ROADMAP.md](ROADMAP.md).

## License

[MIT](LICENSE) © lung595, for the code and the docs. The exceptions: his French voice in [`assets/voice/french`](assets/voice/french), see [its license](assets/voice/french/LICENSE); the expressive voice's files in
[`assets/voice/expressive`](assets/voice/expressive) (interjection takes made with fish-speech 1.5, and the voice sample they
clone) are CC-BY-NC-SA-4.0, non-commercial: see [their license](assets/voice/expressive/LICENSE). And [`assets/voice/hey.wav`](assets/voice/hey.wav)
is a licensed recording, not under MIT: see [its credits](assets/voice/README.md).

heyBMO is a fan project. BMO and _Adventure Time_ belong to Cartoon Network. No art from the show is in this repository; each audio file's source and terms are in [its credits](assets/voice/README.md). BMO's voice (`assets/voice/bmo.onnx`) is a fan-made Piper voice by brenpoly, MIT: see [its credits](assets/voice/README.md).
