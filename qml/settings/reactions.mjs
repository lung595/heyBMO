// What BMO plays in the settings page when a setting changes (Stage.qml), and where his card pops out in the
// Island. Pure: test/qml/settings-search.test.ts reads it.
//
// A reaction is { title, sub } for his caption and what he does for SHOW_MS: act (a named move, Face.doAct) with
// mood, dance (his dance while he works, with think: Dance while thinking's value), talk (his mouth moves), listen
// (he leans in, with sign: the mic pill, the glow on his screen or both), mute (the speaker struck out) and bubble
// (a line over him, never said aloud).

export const SHOW_MS = 4000;
export const IDLE = { title: "BMO is awake", sub: "He shows what you change" };

const LANG = { fr: "French", en: "English", auto: "your language" };
const HELLO = { fr: "Salut !", en: "Hi!", auto: "Salut ! Hi!" };
const ENGINE = { light: "Light voice", expressive: "Expressive voice", auto: "Voice: Auto" };
const HEARING = { whisper: "Whisper", cohere: "Cohere Nano" };
const EXPRESSIVE = {
    "hybrid-bmo": "Hybrid, bmo.onnx",
    "hybrid-fish": "Hybrid, Fish voice",
    m3: "M3 voice",
    fish: "Fish voice",
    fast: "Fast voice",
    voxcpm2: "VoxCPM2 voice",
};
const SIGN_TEXT = { pill: "A mic pill under him", glow: "A glow on his screen", both: "A mic pill and a glow" };
const TRUST = {
    ask: { act: "nod", mood: "content", title: "Always asks", sub: "A card for every command" },
    readonly: { act: "nod", mood: "happy", title: "Read-only automatic", sub: "He reads, he asks to change" },
    all: { act: "shake", mood: "surprised", title: "Everything but admin", sub: "Careful: no card but admin" },
};

// key: the setting (a Store key, or trust, brain, local for the daemon's); value: its new value; ctx: what else it
// needs (listenSign, the model's and provider's names). null: nothing to play.
export function reaction(key, value, ctx) {
    const c = ctx ?? {};
    switch (key) {
        case "motion":
            return value === "spiderverse"
                ? { dance: true, title: "Spider-Verse", sub: "12 drawings a second" }
                : { dance: true, title: "Smooth", sub: "60 fps, the screen's rate" };
        case "danceMusic":
            return value
                ? { dance: true, title: "Dances to music", sub: "On the beat of your player" }
                : { act: "shrug", title: "Stands still", sub: "No dance to music" };
        case "winterOutfit":
            // in winter he puts it on or takes it off; out of it, he only nods
            if (!c.winter)
                return value
                    ? { act: "nod", mood: "content", title: "Winter sweater", sub: "From December to February" }
                    : { act: "nod", title: "No winter sweater", sub: "Not even in December" };
            return value
                ? { act: "sweater", title: "Winter sweater", sub: "BMO is so warm!" }
                : { act: "sweaterOff", title: "No winter sweater", sub: "Put away till you want it" };
        case "thinkDance":
            return {
                dance: true,
                think: value,
                title: value === "off" ? "Thinks, no dance" : "Thinks and dances",
                sub:
                    value === "off"
                        ? "Only his thinking"
                        : value === "new"
                          ? "A new dance each time"
                          : "The dance on the spot",
            };
        case "voice":
            return value === "off"
                ? { mute: true, act: "shake", title: "Silent", sub: "Text only" }
                : {
                      talk: true,
                      title: value === "always" ? "Always speaks" : "Speaks when you dictate",
                      sub: "A short spoken reply",
                  };
        case "chatLang":
            return {
                talk: true,
                bubble: HELLO[value] ?? "Hi!",
                title: "Replies in " + (LANG[value] ?? value),
                sub: "On his screen",
            };
        case "speakLang":
            return {
                talk: true,
                title: "Speaks " + (LANG[value] ?? value),
                sub: value === "en" ? "Aloud, with every voice" : "French with the VoxCPM2 voice",
            };
        case "voiceLang":
            return {
                listen: true,
                sign: c.listenSign || "both",
                title: "Hears " + (LANG[value] ?? value),
                sub: "on this PC",
            };
        case "dictationEngine":
            return {
                listen: true,
                sign: c.listenSign || "both",
                title: HEARING[value] ?? value,
                sub: value === "cohere" ? "Hears on the processor" : "Hears on your graphics card",
            };
        case "voiceEngine":
            return {
                talk: true,
                title: ENGINE[value] ?? value,
                sub: value === "light" ? "Piper, on the processor" : "When the GPU has room",
            };
        case "expressiveVoice":
            return { talk: true, act: "wave", title: EXPRESSIVE[value] ?? value, sub: "His expressive voice" };
        case "listenSign":
            return { listen: true, sign: value, title: "Listening sign", sub: SIGN_TEXT[value] ?? "" };
        case "shortcut":
            return {
                act: "wave",
                title: value === "island" ? "Opens in the Island" : "Opens where you left him",
                sub: "The shortcut",
            };
        case "history":
            return { act: "bow", mood: "content", title: "History cleared", sub: "A fresh start" };
        case "trust":
            return TRUST[value] ? Object.assign({}, TRUST[value]) : null;
        case "brain":
            return { act: "spin", mood: "happy", title: c.model || value, sub: "Thinks with " + (c.provider || value) };
        case "local":
            return {
                act: "nod",
                mood: "content",
                title: "Local AI",
                sub: c.model ? c.model + ", on this PC" : "On this PC, offline",
            };
        default:
            return null;
    }
}

// Where his card goes in the Island: the corner farthest from the pointer, so he never covers what you touch.
// pointer: {x, y} in the sheet or null; sheet: {w, h}; rail: the rail's width; card: {w, h}.
export function farCorner(pointer, sheet, rail, card) {
    const left = !!pointer && pointer.x > rail + (sheet.w - rail) / 2;
    const top = !!pointer && pointer.y > sheet.h / 2;
    return { x: left ? rail + 12 : sheet.w - card.w - 28, y: top ? 76 : sheet.h - card.h - 20 };
}
