// The plugin's settings and their defaults, one place for the settings page (Settings.qml) and the plugin
// (Store.qml).
import { DEFAULT_KINDS } from "../mini/mini.mjs";

export const PLUGIN_ID = "heybmo";

export const DEFAULTS = {
    // "smooth" (60 fps) or "spiderverse" (12 drawings a second)
    motion: "smooth",
    // "last" brings back the window while it is open, "island" always opens the Island
    shortcut: "last",
    // his window floats over the others; off, niri tiles it in the layout like any app's
    windowFloat: true,
    // he dances to the music that plays (MPRIS), and watches a video on his screen
    danceMusic: true,
    // he acts the weather out when he reads it (face/weather.mjs)
    weatherScenes: true,
    // he wears his winter sweater from December to February (face/sweater.mjs)
    winterOutfit: true,
    // while he works on a reply: "off", "busy" (the dance on the spot) or "new" (the music's dance, fixed tempo)
    thinkDance: "busy",
    // "off", "dictation" (says the reply to a dictated message) or "always"; gags and falls speak unless off
    voice: "dictation",
    // what the chat's speaker button turns back on after switching the voice off
    voiceBack: "dictation",
    // "light" (Piper), "expressive" (Chatterbox or VoxCPM2, when the PC can run it) or "auto" (expressive with free
    // VRAM)
    voiceEngine: "auto",
    // the expressive voice: "hybrid-bmo" (M3's sentences, fish-speech's interjections, bmo.onnx's timbre),
    // "hybrid-fish" (the same in the Fish Audio BMO voice's timbre), "m3" (Chatterbox v3), "fish" (fish-speech),
    // "fast" (Chatterbox Nano with the Fish hybrid's interjections) or "voxcpm2" (VoxCPM2, from the user's own clips)
    expressiveVoice: "hybrid-fish",
    // what he speaks aloud: "en", "fr" (VoxCPM2 alone speaks it) or "auto" (the reply's, English when it is neither)
    speakLang: "en",
    // with no chat open and nothing to do, the daemon quits and his voice leaves the memory after this long (minutes;
    // 0: never)
    sleepAfter: 5,
    // "fr", "en" or "auto"
    voiceLang: "fr",
    // what turns speech into text: "whisper" (whisper.cpp) or "cohere" (Cohere Transcribe 2.0 Nano)
    dictationEngine: "whisper",
    chatLang: "fr",
    // the brain: a provider (claude: the subscription's CLI) and one of its models
    provider: "claude",
    // Sonnet; plain requests go to Haiku when Automatic model is on (Settings › Brain › Speed)
    model: "claude-sonnet-5-5",
    // BMO in the bar and the closed Island (Settings › Bar & Island): his face "smooth" (follows motion) or "pixel"
    miniStyle: "smooth",
    // in the closed Island too, "left" or "right" of its clock, on "all" screens or the "active" one
    miniIsland: false,
    miniSide: "left",
    miniScreens: "all",
    // lit this long after the last event, then his backlight fades off (standby, ms)
    miniStandby: 10000,
    // in standby, the pointer resting this long on him wakes him (ms); -1: only a click
    miniWakeDelay: 600,
    // asleep: "night" (DMS's night light hours), "fixed" (22:00 to 7:00) or "dnd" (DMS's do not disturb)
    miniSleep: "night",
    // the notification kinds he reacts to (mini.mjs KINDS)
    miniKinds: DEFAULT_KINDS,
    // a new song: he nods its "start" (5 s), the whole "track", or "never" notices music
    miniMusic: "start",
    // a reply ready shows its bubble until "click"ed or for "30s"
    miniReply: "click",
};
