// What the settings page holds, one place for the page, the DMS page and the search (search.mjs): the eight
// sections in the rail's order, and one entry per row with the words a user may type for it that its label does not
// say. The rows show their label and help from here (SettingRow.qml), so a search never finds a line the page does
// not show. Pattern of Shelf's settings/SettingsIndex.js (same author). Tested by test/qml/settings-search.test.ts.

import { KIND_NAMES } from "../mini/mini.mjs";

// id, the rail's name and icon, the header's M3E shape (DMS's MaterialShapes names) and its one-line help
export const SECTIONS = [
    { id: "general", name: "General", icon: "tune", shape: "cookie4", help: "Language, shortcuts, history" },
    {
        id: "appearance",
        name: "Appearance",
        icon: "palette",
        shape: "flower",
        help: "His look, his dances, his outfit",
    },
    { id: "bar", name: "Bar & Island", icon: "toolbar", shape: "pill", help: "BMO in a bar and the closed Island" },
    {
        id: "voice",
        name: "Voice",
        icon: "record_voice_over",
        shape: "softBurst",
        help: "His voice, your dictation, the dictionary",
    },
    { id: "brain", name: "Brain", icon: "psychology", shape: "cookie7", help: "Provider, models, failover, speed" },
    {
        id: "local",
        name: "Local AI",
        icon: "memory",
        shape: "pixelCircle",
        help: "Models that run on this PC, with llama.cpp",
    },
    { id: "briefs", name: "Briefs", icon: "wb_sunny", shape: "sunny", help: "Weather, agenda, notifications at once" },
    { id: "permissions", name: "Permissions", icon: "shield", shape: "gem", help: "What BMO may do without asking" },
    { id: "system", name: "System", icon: "build", shape: "cookie6", help: "Dependencies, logs, about" },
];

// The heading while the search's results show, in a section's place
export const SEARCHING = {
    id: "",
    name: "Search",
    icon: "search",
    shape: "sunny",
    help: "By meaning, in French or English",
};

// The source code, at the foot of every settings page
export const REPO = "https://github.com/lung595/heyBMO";

function entry(id, section, group, icon, label, help, keywords, soon) {
    return { id, section, group, icon, label, help, keywords: keywords.split(" "), soon: !!soon };
}

// soon: not built yet, shown greyed with its Soon badge. The rows of Brain, Local AI, Permissions and System name a
// block of their section (the settings there are still the older components).
// biome-ignore format: one row per line reads best
export const ENTRIES = [
    // General
    entry("chatLang", "general", "Language", "translate", "Reply language", "The language BMO answers in. If you clearly write in another one, he follows. Auto: always yours.", "language lang answer reply french english auto chat text screen langue réponse"),
    entry("shortcutKeys", "general", "Shortcuts", "keyboard_command_key", "Shortcut", "Opens and closes BMO from anywhere, a niri shortcut. Change it by pressing the new keys.", "shortcut keys combo keybind hotkey bind rebind change niri ctrl shift super toggle open close raccourci touches clavier changer combinaison"),
    entry("shortcut", "general", "Shortcuts", "keyboard", "The shortcut opens", "What the shortcut brings back once BMO has his own window.", "shortcut key keybind hotkey niri toggle open window island detach raccourci touche ouvrir fenêtre"),
    entry("windowFloat", "general", "Window", "picture_in_picture", "Floating window", "His window floats over the others. Off, niri tiles it in your layout like any app's window.", "window float floating tile tiled tiling layout column niri detach own fenêtre flottante flotter mosaïque tuile colonne détacher"),
    entry("listenKeys", "general", "Shortcuts", "smart_toy", "Talk to BMO", "From anywhere: press it and speak, press it again to send it to BMO. The Island shows him listening, then his answer.", "shortcut talk speak voice dictation key push bmo message island raccourci parler dictée vocal"),
    entry("dictateKeys", "general", "Shortcuts", "keyboard_voice", "Dictate anywhere", "Press it and speak, press it again: your words are pasted where the cursor is, in any app, and BMO stays out of it. Your words stay in the clipboard too.", "shortcut dictation dictate type cursor anywhere app paste whisper voice key raccourci dictée taper écrire curseur partout"),
    entry("history", "general", "History and memory", "history", "History", "BMO keeps your last 200 exchanges on this PC, readable only by you. A message after 10 minutes of quiet starts a new conversation. Right-click a step of the timeline to delete one exchange.", "history conversations exchanges erase clear delete forget privacy timeline historique effacer supprimer"),
    entry("memory", "general", "History and memory", "neurology", "Memory", "What BMO remembers about you between conversations, in local files you can read and erase.", "memory remember facts forget files privacy mémoire souvenir", true),
    entry("sleepAfter", "general", "Rest", "bedtime", "Sleep after", "With the chat closed and nothing to do, BMO stops after this long: his brain and his voice leave the memory and nothing runs. The chat or a reminder wakes him; his first words then take a few seconds more.", "sleep idle rest quit stop battery power memory gpu vram unload timeout minutes never inactif repos arrêter batterie mémoire décharger jamais"),
    entry("sync", "general", "", "sync", "One set of settings", "This page, DMS › Plugins › heyBMO and the chat (the model menu, /lang, /voice, /look) write the same settings. Change one and the others follow at once.", "sync dms plugin settings page same synchronise synchronisé"),
    // Appearance
    entry("motion", "appearance", "Look", "animation", "Look", "Smooth moves BMO at the screen's rate. Spider-Verse holds each drawing for 1/12 s, like the film.", "motion look style smooth spider-verse spiderverse 60 fps 12 drawings comic halftone animation frame rate apparence"),
    entry("weatherScenes", "appearance", "Weather", "partly_cloudy_day", "Weather scenes", "When BMO reads the weather, for a question or a brief, he acts it out for about 4 s: rain and his umbrella, sun, snow, wind, storm, fog. Not in Do Not Disturb.", "weather scenes météo scène pluie parapluie soleil neige vent orage brouillard animation act"),
    entry("danceMusic", "appearance", "Dance", "music_note", "Dance to music", "While BMO shows, he dances on the beat of the song your player plays, and sits to watch a video. To learn a new song's tempo he listens once, about 6 s, only on AC: the sound is never saved or sent.", "dance music mpris player song beat tempo video tv cover danse musique"),
    entry("thinkDance", "appearance", "Dance", "hourglass_top", "Dance while thinking", "What BMO does while he works on a reply.", "dance thinking busy waiting reply loading danse réfléchir"),
    entry("winterOutfit", "appearance", "Outfit", "ac_unit", "Winter outfit", "From December to February BMO wears his winter sweater, in the Island, in his window and when you pick him up. He puts it on the first time he shows each winter, and takes it off in March.", "outfit winter clothes sweater jumper season christmas costume skin tenue hiver pull tricot noël habit"),
    entry("swapClosed", "appearance", "Battery swap", "battery_charging_full", "Keep the Island closed for the scene", "When you plug the charger in low, a short head-only version plays instead of opening the Island.", "battery swap charger scene plug closed batterie chargeur scène", true),
    entry("swapEvery", "appearance", "Battery swap", "replay", "Replay at every plug-in", "Once per discharge by default. Skipped in fullscreen and in Do Not Disturb.", "battery swap charger replay every time batterie rejouer", true),
    // Bar & Island
    entry("miniWidget", "bar", "Where he shows", "widgets", "In a bar", "Add him with DMS's Settings › Widgets › Add widget › heyBMO, on the left or the right: his screen fills the pill. Click him for the chat; hold him and drag, and his window opens where you drop him.", "bar widget dankbar add pill panel taskbar top click drag drop window barre ajouter glisser déposer"),
    entry("miniIsland", "bar", "Where he shows", "smart_toy", "In the closed Island too", "His face in the closed Island as well, by its clock. Off, he is never in it.", "island closed notch compact clock face show hide île fermée horloge visage afficher"),
    entry("miniSide", "bar", "Where he shows", "swap_horiz", "Place in the Island", "Left or right of the Island's clock.", "left right side clock place position island gauche droite côté horloge"),
    entry("miniScreens", "bar", "Where he shows", "monitor", "Screens", "With several screens: BMO on each screen's bar and Island, or only on the screen you work on.", "screens monitors displays multi several active focused every all écrans moniteurs plusieurs actif tous"),
    entry("miniStyle", "bar", "Look", "face", "Style", "Smooth draws his face as in the chat and follows Look (Smooth or Spider-Verse). Pixel LCD: the same face on a 24 × 20 grid.", "style look smooth pixel lcd grid retro face drawn apparence rétro grille"),
    entry("miniStandby", "bar", "Standby and sleep", "backlight_low", "Standby after", "How long he stays lit after the last event. Then his backlight fades off, his eyes closed; a click, the next event or your pointer resting on him lights it again.", "standby dim dims backlight screen fade off timeout seconds lit awake veille éteindre rétroéclairage écran allumé"),
    entry("miniWakeDelay", "bar", "Standby and sleep", "mouse", "Wake on hover", "Rest the pointer on him to wake him: his backlight starts to glow, and he wakes after this long. A pointer passing over him, or arriving from another screen, does not; a click always does at once.", "hover pointer mouse rest wake delay cursor click survol souris pointeur réveiller réveil délai clic"),
    entry("miniSleep", "bar", "Standby and sleep", "bedtime", "Sleep", "Asleep, his screen stays dark with Zz; only reminders and urgent notifications wake him. Night light hours follows DMS's night light schedule (Settings › Display) as it changes; without one, 22:00 to 7:00.", "sleep night light mode hours dnd do not disturb schedule asleep sommeil dormir nuit ne pas déranger horaires"),
    entry("miniKinds", "bar", "Reactions", "notifications_active", "Notifications", "The notifications he reacts to, with a surprised hop. DMS's Do not disturb keeps him still; reminders and urgent ones always count.", "notifications messages email mail calendar system downloads screenshots music react reaction kinds alerts réagir réactions courriels agenda téléchargements"),
    entry("miniMusic", "bar", "Reactions", "music_note", "A new song", "A new song wakes him, happy: he nods to it for its first 5 s, the whole song, or never notices music. Its note stays in his corner while it plays.", "music song track player nod note mpris musique chanson morceau"),
    entry("miniReply", "bar", "Reactions", "chat_bubble", "Reply ready", "A reply that ends while the chat is closed: a bubble in his corner, until you click him or for 30 s.", "reply answer ready bubble done chat closed réponse prête bulle"),
    // Voice
    entry("voice", "voice", "BMO speaks", "record_voice_over", "Speak replies", "A short spoken version of his reply, in his own voice. When I dictate: only when you dictated the message. His gags and falls speak unless Off. Typing, talking or sending silences him.", "voice speak spoken tts aloud sound audio mute silence talk piper voix parler son muet"),
    entry("speakLang", "voice", "BMO speaks", "language", "Spoken language", "The language BMO speaks aloud. Auto: his reply's, or English when it is neither French nor English. Français, or Auto with replies in French, brings his French voices by itself: VoxCPM2 on an NVIDIA or Intel graphics card (about 8.5 GB to download), and a light one for when it cannot speak (7.5 GB of graphics memory not free, power saver). His gags are always in English.", "spoken language lang speak aloud voice french english auto voxcpm2 langue parlée voix français anglais"),
    entry("voiceEngine", "voice", "BMO speaks", "graphic_eq", "Voice engine", "Light: Piper, quick everywhere, on the processor. Expressive: a livelier voice that needs a graphics card PyTorch runs on (NVIDIA, Intel, an AMD card) and 3 to 4.3 GB of its memory (VoxCPM2: 6 GB, on NVIDIA only), not under 20 % of battery nor in the power saver profile, let go once he sleeps (General › Sleep after). Auto: Expressive on an NVIDIA card with room (Fast when it has room only for that), else Light.", "voice engine light expressive auto piper chatterbox gpu cuda xpu rocm intel amd vram quality moteur voix légère"),
    entry("expressiveVoice", "voice", "BMO speaks", "theater_comedy", "Expressive voice", "What the expressive engine speaks with. Hybrids: M3 says the sentences and fish-speech's takes the interjections (Ta-da!, Whoa!), in bmo.onnx's timbre or the Fish voice's. M3 alone makes its own takes; Fish alone is best at interjections. Fast: Chatterbox Nano with the Fish voice's takes, the quickest and lightest (3 GB), with a few more wrong words and without moods. VoxCPM2: his French voice, or one cloned from your own clips, one per mood, in its folder (see CONTRIBUTING). The only one that speaks French.", "expressive voice hybrid fish speech m3 chatterbox nano fast quick voxcpm voxcpm2 clone cloned own timbre interjection voix expressive rapide clonée"),
    entry("voiceLang", "voice", "You speak", "hearing", "Dictation language", "The language BMO hears when you hold Space. Auto guesses it, but short words can come out in the wrong language.", "language lang dictation whisper cohere speech hear french english auto microphone langue dictée"),
    entry("dictationEngine", "voice", "You speak", "auto_awesome", "Hearing engine", "What turns your voice into text when you hold Space. Whisper: whisper.cpp on your graphics card, the default. Cohere Nano: smaller and more accurate in French, on the processor. Nothing leaves the PC.", "engine model hearing dictation whisper whisper.cpp cohere coehere nano transcribe speech recognition local moteur modèle dictée reconnaissance"),
    entry("holdSpace", "voice", "You speak", "space_bar", "In the open Island", "Hold Space or click the mic. Your hearing engine writes it in the field, on this PC. Nothing leaves the PC.", "space hold mic microphone whisper cohere dictation local espace micro"),
    entry("conversation", "voice", "Conversation mode", "forum", "Conversation mode", "After BMO answers aloud he listens again, without a key: talk back and forth, hands free. Say “thanks BMO” or wait to end it.", "conversation mode hands free listen again back forth continuous dialogue mains libres écoute continue", true),
    entry("listenTime", "voice", "Conversation mode", "timer", "Listening time", "How long he waits for you after his reply before the mic closes.", "listening time duration seconds timeout wait mic close temps écoute durée secondes", true),
    entry("listenSign", "voice", "Conversation mode", "sensors", "Listening sign", "How you see that the mic is open.", "listening sign visual indicator glow pill ring mic open signe visuel indicateur", true),
    entry("dictWords", "voice", "Dictionary", "spellcheck", "Words", "Names and words given to Whisper as a hint before each dictation. Cohere Nano uses the replacements below instead.", "dictionary words names whisper prompt vocabulary spelling hint dictionnaire mots noms vocabulaire"),
    entry("dictRules", "voice", "Dictionary", "swap_horiz", "Replacements", "What BMO heard becomes what you write: whole words or short phrases, in any case. Accents count, so “pet” never touches “pète”.", "dictionary replacements heard written fix correct replace autocorrect dictionnaire remplacements entendu écrit corriger"),
    entry("dictLearned", "voice", "Dictionary", "auto_fix_high", "Learned", "Fixes BMO learned when you corrected the same words the same way twice in a dictated message. Remove one and it stops. Passwords, keys and long rewrites are never learned.", "dictionary learned learning corrections automatic dictionnaire appris apprentissage"),
    // Brain (the older components for now)
    entry("provider", "brain", "Brain", "psychology", "Provider", "What BMO thinks with: your Claude subscription, an API key, the local AI or a model server on this PC.", "provider brain claude anthropic openai openrouter ollama lm studio subscription api cerveau fournisseur abonnement"),
    entry("key", "brain", "Brain", "key", "API key", "Typed once and kept in the system keyring; only its mask shows.", "key api token secret keyring paste clé jeton"),
    entry("url", "brain", "Brain", "link", "Server URL", "The address of a model server on this PC: Ollama, LM Studio, llama-server, vLLM.", "url server address localhost port ollama lm studio vllm serveur adresse"),
    entry("model", "brain", "Brain", "view_list", "Models", "Pick the model he uses, pin the ones the chat's menu shows, force the PC tools on or off.", "model models pin pinned tools menu list sonnet haiku opus modèle épingler outils"),
    entry("failover", "brain", "Failover", "alt_route", "Failover", "When the brain in use fails (no network, a refused key, a server down), the next one answers instead.", "failover fallback backup chain fails network secours bascule repli panne"),
    entry("speed", "brain", "Speed", "bolt", "Speed", "Quick commands, a profile of this PC, the automatic model and a brain ready when the chat opens.", "speed quick commands profile pc automatic model routing small haiku warm ready fast vitesse rapide"),
    // Local AI
    entry("localModels", "local", "Local AI", "memory", "Local AI", "llama.cpp, run by BMO on this PC: free, private, and it works offline.", "local ai llama llama.cpp offline gguf gemma qwen free private ia locale hors ligne gratuit"),
    entry("localEngine", "local", "Local AI", "deployed_code", "Engine", "llama.cpp, installed for your graphics card (CUDA, Vulkan or the processor), updated only when you ask.", "engine install llama.cpp cuda vulkan gpu update uninstall driver moteur installer pilote"),
    entry("localCatalogue", "local", "Local AI", "travel_explore", "Catalogue", "The model recommended for this PC, every model BMO was measured with, and any other by name from Hugging Face.", "catalogue download hugging face search model gguf recommended best speed fast bench télécharger recommandé vitesse"),
    entry("localDisk", "local", "Local AI", "hard_drive", "On disk", "What the engine and each model take, and the space left. Delete a model, or measure its speed on this PC.", "disk space delete remove size models storage free disque espace supprimer taille"),
    entry("localMemory", "local", "Local AI", "memory_alt", "Memory", "How long a model stays loaded in the video memory or the RAM.", "memory vram ram video unload context keep loaded mémoire vidéo décharger contexte"),
    // Permissions (the older component for now)
    entry("trust", "permissions", "Approvals", "shield", "Trust level", "Always ask, read-only automatic, or everything except admin.", "trust level ask readonly read-only all admin permission card approval confiance niveau autoriser"),
    entry("systemRead", "permissions", "Approvals", "monitor_heart", "System info", "Temperatures, memory, disks, battery, load, heaviest apps, Fedora version, pending updates, read without a command.", "system info temperature memory disk battery load updates access système"),
    entry("clipboard", "permissions", "Approvals", "content_paste", "Clipboard", "Read the text you copied (secrets masked before BMO sees it) and copy text for you.", "clipboard copy paste copied access presse-papiers copier coller"),
    entry("notifications", "permissions", "Approvals", "notifications", "Notifications", "Read your latest notifications, send you one, turn do-not-disturb on or off.", "notifications notify disturb dnd access déranger"),
    entry("windows", "permissions", "Approvals", "select_window", "Windows and screenshots", "List, focus and move your windows; take a screenshot of a screen or a window.", "windows window screenshot screen capture focus move access fenêtres capture écran"),
    entry("notes", "permissions", "Approvals", "sticky_note_2", "Obsidian notes", "Search and read the notes of your Obsidian vault. Creating, adding to, sorting or merging notes always shows a card first, and can be undone.", "notes obsidian vault markdown note sort tags links merge duplicates summary access coffre trier fusionner doublons résumé"),
    entry("music", "permissions", "Approvals", "library_music", "Music", "Play an album, a playlist, an artist or a song you ask for, in your default player (Dux Music…), Feishin, your music folder, YouTube Music or Spotify.", "music play album playlist artist song player mpris dux dmusic feishin jellyfin navidrome spotify youtube mpv musique jouer chanson lecteur"),
    entry("web", "permissions", "Approvals", "travel_explore", "Web", "Search the web with BMO's own search engine on this PC and read pages, with no cookies. Off by default.", "web internet search searxng page read browse sources google duckduckgo recherche chercher lire page sources"),
    // Briefs
    entry("briefPreset", "briefs", "Briefs", "wb_sunny", "Brief", "What it gathers, in this order, and what starts it. BMO tells it in a few lines.", "brief briefs morning summary preset weather agenda notifications résumé matin briefing quoi de neuf"),
    entry("briefSources", "briefs", "Briefs", "checklist", "Sources", "Each source on or off; the arrows set the order BMO tells them in. A source whose category is off in Permissions is left out.", "brief sources order weather agenda tasks notifications météo agenda tâches ordre"),
    entry("briefPhrases", "briefs", "Briefs", "record_voice_over", "Phrases", "Said or typed whole (\"quoi de neuf\"), they start this brief. /brief starts the first one, /brief <name> any.", "brief phrase trigger words say type command slash phrase déclencheur dire taper"),
    entry("briefCommand", "briefs", "Briefs", "bolt", "Short command", "A few characters typed whole, like !b. Empty: none.", "brief command short shortcut bang !b commande courte"),
    entry("briefUnlock", "briefs", "Briefs", "lock_open", "First unlock of the day", "This brief when you unlock the PC the first time after this hour. Not in Do Not Disturb, nor over a fullscreen window.", "brief unlock login morning first automatic déverrouillage matin automatique"),
    entry("briefAt", "briefs", "Briefs", "schedule", "At a time", "This brief at a time on the days you pick, up to 10 minutes late if the PC slept. Not in Do Not Disturb, nor over a fullscreen window.", "brief time schedule clock days heure horaire jours automatique"),
    entry("agenda", "permissions", "Approvals", "event", "Agenda", "Read the events and tasks of DMS's calendar (khal or DankCalendar), today and the next days. Read only.", "agenda calendar events tasks todo khal dankcalendar dcal meeting rendez-vous calendrier événements tâches"),
    entry("allowed", "permissions", "Approvals", "done_all", "Always allowed", "The kinds of commands you allowed for good from a card; remove one and he asks again.", "always allowed commands kinds remember card toujours autorisé commandes"),
    // System
    entry("dependencies", "system", "Dependencies", "inventory_2", "Dependencies", "What BMO needs on this PC (his voice, dictation, the local AI, the PC tools), installed one by one or all at once.", "dependencies install packages piper whisper llama dnf missing installer dépendances paquets"),
    // the installer's cards (qml/install, Dependencies.qml): each lights when the search brings you to it
    entry("depVoice", "system", "Dependencies", "record_voice_over", "Install his voice", "The light voice (Piper, any PC, no password) or the expressive one (an NVIDIA, Intel or AMD graphics card), into BMO's own folder.", "install voice piper tts expressive chatterbox fish xpu rocm download setup installer voix télécharger"),
    entry("depDictation", "system", "Dependencies", "mic", "Install dictation", "whisper.cpp built for your graphics card and its hearing model, plus Cohere Nano on its own row. The build tools ask your password once.", "install dictation whisper whisper.cpp cohere cohere nano transcribe model hearing build vulkan microphone speech installer dictée modèle compiler"),
    entry("depTools", "system", "Dependencies", "build", "Install the PC tools", "playerctl, ffmpeg, the printer tools and the rest BMO uses on this PC, through your package manager.", "install tools packages playerctl ffmpeg cups printer dnf pacman apt zypper pkexec password outils paquets imprimante"),
    entry("depMusic", "system", "Dependencies", "library_music", "Music players", "mpv and yt-dlp, optional: they play your music folder and YouTube Music. Your player, Feishin and Spotify need nothing.", "install music mpv yt-dlp youtube player musique lecteur"),
    entry("depLocal", "system", "Dependencies", "memory", "Install the local AI's engine", "llama.cpp, the official build for your graphics card, with no password.", "install llama llama.cpp engine local ai cuda vulkan gpu moteur ia locale"),
    entry("depCore", "system", "Dependencies", "deployed_code", "Basics", "What BMO runs on: Node, git, PipeWire's tools, the keyring.", "basics node git pipewire keyring secret-tool requirements base prérequis trousseau"),
    entry("depRemove", "system", "Dependencies", "delete", "Remove what BMO downloaded", "One item, or everything at once; your conversations, settings and keys stay.", "remove uninstall delete clean disk space free everything downloads désinstaller supprimer nettoyer espace disque"),
    entry("logs", "system", "Logs", "receipt_long", "Logs", "What the daemon, the PC tools and his voice wrote: by source, problems only, to copy.", "logs log journal errors debug daemon journaux erreurs", true),
    entry("about", "system", "About", "info", "About", "heyBMO's version, where BMO keeps things, the DMS page and the source code.", "about version folders files github source code update dms page à propos dossiers"),
];

// (QML's engine has no Object.fromEntries)
/** @type {Record<string, ReturnType<typeof entry>>} */
export const BY_ID = {};
for (const e of ENTRIES) BY_ID[e.id] = e;

export function section(id) {
    return SECTIONS.find((s) => s.id === id) ?? null;
}

// The settings BMO may change himself (bmo_settings, through the plugin's IPC), each with its values as the page
// labels them; a card asks before each change. The model is his too, from the daemon's list (not here); never the
// keys, the permissions or the history.
export const CHOICES = {
    chatLang: { fr: "Français", en: "English", auto: "Auto" },
    shortcut: { last: "Where I left him", island: "Always the Island" },
    motion: { smooth: "Smooth", spiderverse: "Spider-Verse" },
    danceMusic: { true: "On", false: "Off" },
    weatherScenes: { true: "On", false: "Off" },
    winterOutfit: { true: "On", false: "Off" },
    thinkDance: { off: "Off", busy: "Current dance", new: "New dance" },
    voice: { off: "Off", dictation: "When I dictate", always: "Always" },
    speakLang: { auto: "Auto", fr: "Français", en: "English" },
    voiceEngine: { light: "Light", expressive: "Expressive", auto: "Auto" },
    sleepAfter: { 5: "5 min", 15: "15 min", 30: "30 min", 0: "Never" },
    expressiveVoice: {
        "hybrid-bmo": "Hybrid · bmo.onnx",
        "hybrid-fish": "Hybrid · Fish",
        m3: "M3",
        fish: "Fish",
        fast: "Fast",
        voxcpm2: "VoxCPM2",
    },
    voiceLang: { fr: "Français", en: "English", auto: "Auto" },
    dictationEngine: { whisper: "Whisper", cohere: "Cohere Nano" },
    miniStyle: { smooth: "Smooth", pixel: "Pixel LCD" },
    miniIsland: { true: "On", false: "Off" },
    miniSide: { left: "Left of the clock", right: "Right of the clock" },
    miniScreens: { all: "Every screen", active: "Active screen" },
    miniStandby: { 5000: "5 s", 10000: "10 s", 30000: "30 s", 60000: "1 min" },
    miniWakeDelay: { 300: "0.3 s", 600: "0.6 s", 1000: "1 s", 1500: "1.5 s", "-1": "Click only" },
    miniSleep: { night: "Night light hours", fixed: "22:00 – 7:00", dnd: "Do not disturb" },
    miniKinds: KIND_NAMES,
    miniMusic: { start: "First 5 s", track: "Whole song", never: "Never" },
    miniReply: { click: "Until clicked", "30s": "For 30 s" },
};
// The ones that hold a list (the notifications he reacts to): their values comma-separated, none an empty one
export const LISTS = ["miniKinds"];

// Those settings with their values now (values: the store), for BMO to read
export function choicesOf(values) {
    return Object.keys(CHOICES).map((key) => {
        const s = {
            key,
            label: BY_ID[key].label,
            section: section(BY_ID[key].section).name,
            value: String(values[key]),
            choices: CHOICES[key],
        };
        if (LISTS.includes(key)) s.many = true;
        return s;
    });
}

// A value BMO asked for, as the store keeps it, or undefined when the setting or the value is not one of these
export function choiceValue(key, text) {
    // biome-ignore lint/suspicious/noPrototypeBuiltins: QML's engine has no Object.hasOwn
    const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
    const values = own(CHOICES, key) ? CHOICES[key] : null;
    if (!values) return undefined;
    if (LISTS.includes(key)) {
        const list = text === "" ? [] : text.split(",");
        return list.every((v) => own(values, v)) ? list.filter((v, i) => list.indexOf(v) === i) : undefined;
    }
    if (!own(values, text)) return undefined;
    // the store keeps on and off as booleans, the delays as numbers
    if (own(values, "true")) return text === "true";
    return /^-?\d+$/.test(text) ? Number(text) : text;
}
