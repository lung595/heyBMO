# Hold to talk on a voice key

The voice keys (`VoiceKeys.qml`) work by press, then press again: niri's binds fire on press only (niri 26.04; a bind
takes `repeat`, `cooldown-ms`, `allow-when-locked` and `allow-inhibiting`, nothing on release). Ways to hold instead:

| Option | Where | For | Against |
|---|---|---|---|
| Stop on silence: the daemon ends the recording after ~1.2 s without speech (Silero VAD is already there for whisper) | plugin | One press, no release needed, both keys, nothing to install | Not a real hold; a long pause in a sentence sends it |
| Focus trick: on press, a small Island surface takes the keyboard and its `Keys.onReleased` ends the recording (heyBMO 0.5–0.6's talk mode did this) | plugin | A real hold, no permissions | Takes the focus: dictate anywhere must give it back (`niri msg action focus-window --id`) before pasting; a hold shorter than the surface's opening is lost |
| evdev reader: the daemon reads `/dev/input` for the key's release | plugin | A real hold for any combo, any app | Needs the `input` group, so it can read every key typed: a keylogger's permission |
| Release binds in niri (`on-release` or a hold action), then a hold bind in `dms keybinds` | upstream: niri first, then DMS | The clean fix for every app | Not ours to merge; niri has no such bind today |

Recommendation: stop on silence first (small, plugin only), then the focus trick for Talk to BMO if a real hold is
still wanted. An upstream issue to niri only if both fall short.
