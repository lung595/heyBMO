// The composer's slash commands: "/" at the start of the field lists them, filtered by the word typed; a command
// with choices lists them as a second level ("/lang " then "fr"). Tab writes a command or a choice in the field,
// Enter runs it (as in Claude Code). A text that matches no command has no menu and is sent as it is, but a /word
// that no command has (a typo) is not: the menu says so and Enter does nothing. Pure, so node tests it
// (test/qml/slash.test.ts); SlashMenu.qml draws it, Chat.qml runs a pick.

// The commands in the menu's order (the one that erases last)
export const COMMANDS = [
    { name: "new", icon: "add_comment", desc: "Start a new conversation" },
    { name: "model", icon: "neurology", desc: "Pick the model BMO thinks with" },
    { name: "lang", icon: "translate", desc: "Reply and dictation languages" },
    { name: "voice", icon: "record_voice_over", desc: "When BMO speaks aloud" },
    { name: "look", icon: "animation", desc: "Smooth or Spider-Verse" },
    { name: "export", icon: "content_copy", desc: "Copy this chat to the clipboard" },
    { name: "dico", icon: "menu_book", desc: "Open the dictionary" },
    { name: "settings", icon: "settings", desc: "BMO's settings, in the chat's place" },
    { name: "brief", icon: "wb_sunny", desc: "Your brief: weather, agenda, notifications" },
    { name: "clear", icon: "delete_forever", desc: "Erase the whole history, at once" },
];

// A command's choices: the setting a pick writes and its value (Settings' own values); group: a heading; arg: what
// Tab writes after the command when the value alone is not enough ("/lang reply en"), each word one the filter finds
const langs = (setting, group, word, auto) =>
    [
        { value: "fr", label: "Français" },
        { value: "en", label: "English" },
        { value: "auto", label: "Auto", desc: auto },
    ].map((c) => Object.assign({ setting, group }, c, { arg: word + " " + c.value }));
export const CHOICES = {
    // the first row sets both languages at once (bothLangs)
    lang: [
        { setting: "bothLangs", value: "fr", label: "French for both", desc: "replies and dictation", arg: "both fr" },
    ].concat(
        langs("chatLang", "Reply language", "reply", "your language"),
        langs("voiceLang", "Dictation language", "dictation", "whisper guesses"),
    ),
    voice: [
        { setting: "voice", value: "off", label: "Off", desc: "BMO stays quiet" },
        { setting: "voice", value: "dictation", label: "Dictation", desc: "He speaks when you dictate" },
        { setting: "voice", value: "always", label: "Always", desc: "He speaks every reply" },
    ],
    look: [
        { setting: "motion", value: "smooth", label: "Smooth", desc: "60 fps" },
        { setting: "motion", value: "spiderverse", label: "Spider-Verse", desc: "12 drawings a second" },
    ],
};

// The menu for the field's text: null, or { command: "" (the commands) or the one whose choices show, items }, or
// for a /word no command has { command: "", items: [], unknown: "/word" }
export function menuOf(text) {
    const m = /^\/(\w*)(?: (.*))?$/.exec(text);
    if (!m) return null;
    const word = m[1].toLowerCase(),
        arg = m[2];
    const known = COMMANDS.some((c) => c.name === word);
    if (arg !== undefined && known && CHOICES[word]) {
        // every word typed starts a word of the choice ("dict en": Dictation language, English)
        const typed = arg
            .toLowerCase()
            .split(/\s+/)
            .filter((w) => w);
        const items = CHOICES[word].filter((c) => {
            const words = (c.value + " " + c.label + " " + (c.group ?? "")).toLowerCase().split(" ");
            return typed.every((t) => words.some((w) => w.startsWith(t)));
        });
        return items.length ? { command: word, items } : null;
    }
    // "/new " is still /new; "/new idea" is a message
    const items = COMMANDS.filter((c) =>
        arg === undefined ? c.name.startsWith(word) : c.name === word && !arg.trim(),
    );
    if (items.length) return { command: "", items };
    return word && !known ? { command: "", items: [], unknown: "/" + word } : null;
}

// The row the keyboard starts on: the choice in use (current: the settings now, as SlashMenu has them), else the first
export function startOf(menu, current = {}) {
    const i = menu ? menu.items.findIndex((c) => c.setting !== undefined && current[c.setting] === c.value) : -1;
    return Math.max(0, i);
}

// Enter or a click: a command with choices opens them (text: the field's new text), the rest runs
export function pick(menu, item) {
    if (!menu.command && CHOICES[item.name]) return { text: "/" + item.name + " " };
    return { run: menu.command || item.name, setting: item.setting ?? "", value: item.value ?? "" };
}

// Tab: the field's new text, never a run: the command and a space (its choices open), or the choice's text form,
// which lists that choice alone
export function tab(menu, item) {
    return { text: menu.command ? "/" + menu.command + " " + (item.arg ?? item.value) : "/" + item.name + " " };
}
