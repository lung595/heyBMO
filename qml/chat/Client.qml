import QtQuick
import Quickshell
import "../link"
import "exchanges.mjs" as Exchanges

// The chat's state, with no view: the daemon's socket (JSON lines, see shared/protocol.ts), the exchanges and
// the one on screen, the reply as it streams, the asks, the dictation, the brain and the speed. It starts the
// daemon when nothing answers. The views read its properties and call its functions; what the face must do
// comes out as signals.
Scope {
    id: client

    // Settings › Reply language and Model (a provider and one of its models), passed on to the daemon
    property string chatLang: "fr"
    property string defaultProvider: ""
    property string defaultModel: ""
    // Settings › Dictation language and engine (whisper or cohere), sent with each recording
    property string lang: "fr"
    property string dictationEngine: "whisper"
    // the chat's Motion: Spider-Verse lets a greeting get the hey face
    property bool comic: false
    // Settings › Voice (off, dictation, always), passed on to the daemon; Piper is installed; he speaks now
    property string voice: "dictation"
    // Settings › Voice engine (light, expressive, auto) and Expressive voice (hybrid-bmo, hybrid-fish, m3, fish, fast,
    // voxcpm2)
    property string voiceEngine: "auto"
    property string expressiveVoice: "hybrid-fish"
    // Settings › Spoken language (fr, en, auto: the reply's)
    property string speakLang: "en"
    // Settings › General › Sleep after (minutes, 0: never), passed on to the daemon
    property int sleepAfter: 5
    property bool voiceReady: true
    property bool speaking: false
    // he sings a song (its sound plays): Escape or a click on him stops it
    property bool singing: false

    readonly property bool connected: socket.connected
    // how much history the daemon sends on connecting: "all", or "last" (only the last exchange)
    property string historyWanted: "all"
    // the chat is open (the Island or the window): the daemon starts bmo-pc and the claude process for the first
    // message, and loads his voice if it is on; it stops them once it closes (shared/protocol.ts, type warm)
    property bool chatOpen: false
    onChatOpenChanged: {
        warm();
        // an ask that came while the chat was closed is seen from now
        if (chatOpen)
            askShownAt = Date.now();
        // a click-to-talk left on: the mic would record the room until the next Space
        if (!chatOpen && (listening || listenAsked))
            cancelListen();
    }
    Component.onDestruction: if (listening || listenAsked)
        cancelListen()
    // One exchange per question (exchanges.mjs), and the one on screen
    property var exchanges: []
    property int selected: -1
    // the exchange on screen by its time (0: the last one, following new ones): the plugin keeps it while BMO
    // moves between the Island and the window
    property real selectedAt: 0
    onSelectedChanged: noteSelected()
    function noteSelected() {
        selectedAt = selected < exchanges.length - 1 ? exchanges[selected]?.at ?? 0 : 0;
    }
    readonly property var shown: selected >= 0 && selected < exchanges.length ? exchanges[selected] : null
    // the last exchange is on screen: its cards are live, older ones only show what changed
    readonly property bool liveShown: selected >= 0 && selected === exchanges.length - 1
    readonly property var liveWidgets: liveShown ? shown?.widgets ?? [] : []
    // the newest reply while it streams: a delta changes this string alone, and the exchanges only when the turn ends
    property string liveReply: ""
    readonly property string shownReply: liveShown && busy ? liveReply : shown?.reply ?? ""
    // exchanges from this index on pop into the timeline (older ones came with the history)
    property int popFrom: 0
    property bool busy: false
    // /new was asked: the field says so until the next message
    property bool newAsked: false
    // what a bmo-pc tool asks you (run a command, read or write a file): the first one is on the screen
    property var asks: []
    // when the card on screen came: an Allow too soon after is a key or click meant for something else
    property real askShownAt: 0
    property string askShownId: ""
    onAsksChanged: if ((asks[0]?.id ?? "") !== askShownId) {
        askShownId = asks[0]?.id ?? "";
        askShownAt = Date.now();
    }

    // the voice: recording now, a start sent and not answered yet, the live levels (0..1, newest last), the mic warning
    property bool listening: false
    property bool listenAsked: false
    property var levels: []
    property string warn: ""
    property real listenStart: 0
    // levels kept: enough to fill the widest field (one bar every 6 px)
    readonly property int levelCount: 160

    // the brain and the speed, as the daemon has them: the provider, its model,
    // the menu's models (pinned, grouped by provider) and every provider
    property string provider: ""
    property string model: ""
    property bool fast: false
    property var models: []
    property var providers: []
    readonly property var current: models.find(m => m.provider === provider && m.id === model) ?? null
    // the voice dictionary, as the daemon has it: the words given to whisper, the replacements ({heard, written, learned})
    property var dictionary: ({
            "words": [],
            "rules": []
        })

    // what whisper understood, for the field
    signal heard(string text)
    // the daemon's error, as the chat shows it at the end of the reply (the Island shows it too)
    signal failed(string message)
    signal exported(int count, string error)
    // bmo_act: a move for the face (tricks: skate's, or null; times: a named move in a row); recharge plays the
    // battery swap
    signal acted(string move, string mood, var keys, var tricks, int times)
    // the weather tool read DMS's weather (its WMO code, wind in km/h, day or night): the face acts it out
    signal weatherRead(int code, real wind, bool day)
    signal rechargeRequested
    // a greeting in Spider-Verse, now and then (daemon/src/hey.ts): the hey face
    signal heyRequested
    // now and then after an update request, a compliment, a flirt or "rizz": the rizz face, his line (for his
    // bubble, "" none) and what he says aloud ("" nothing)
    signal rizzRequested(string line, string said)
    // Bmo asked to change his look (bmo_act's look): the plugin writes Settings › Motion
    signal lookRequested(string look)
    // a piece of the reply arrived: the mouth moves
    signal spoke
    // his voice: a sentence's mouth shapes (at: ms since the epoch, shapes: [ms, viseme, how open], len: ms) and mood
    signal mouth(real at, var shapes, real len, string mood)
    // he sings: the song's act for the face (shared/protocol.ts, type sing), its mouth coming as a sentence's
    signal sang(var song)
    // a track's tempo (the music's beat): key, bpm (null: unknown), offset, energy
    signal tempo(var ev)

    onChatLangChanged: setConfig({
        "chatLang": chatLang
    })
    onVoiceChanged: setConfig({
        "voice": voice
    })
    onVoiceEngineChanged: setConfig({
        "voiceEngine": voiceEngine
    })
    onExpressiveVoiceChanged: setConfig({
        "expressiveVoice": expressiveVoice
    })
    onSpeakLangChanged: setConfig({
        "speakLang": speakLang
    })
    onSleepAfterChanged: setConfig({
        "sleepMin": sleepAfter
    })
    onDefaultModelChanged: syncBrain()
    onDefaultProviderChanged: syncBrain()

    // Settings › Model wins over what the daemon had, once the daemon knows that provider (or the two would
    // answer each other forever)
    function syncBrain() {
        if (!defaultModel || !providers.some(p => p.id === (defaultProvider || "claude")))
            return;
        if ((defaultProvider || "claude") !== provider || defaultModel !== model)
            setConfig({
                "provider": defaultProvider || "claude",
                "model": defaultModel
            });
    }

    function warm() {
        write({
            "type": "warm",
            "on": chatOpen,
            "voice": voice,
            "voiceEngine": voiceEngine,
            "expressiveVoice": expressiveVoice,
            "speakLang": speakLang,
            "chatLang": chatLang,
            "sleepMin": sleepAfter
        });
    }
    // false: no daemon to send it to
    function write(message) {
        return socket.send(message);
    }

    // false when there is nothing to send or no daemon to send it to; dictated: the text came from the mic, heard:
    // what the mic put in the field (the dictionary learns from the user's corrections); big: the model picked
    // answers, no quick command, no automatic model (the reply's "ask the big model")
    function send(text, pics, dictated, heard, big) {
        text = text.trim();
        if (!text && !(pics?.length))
            return false;
        return write(Object.assign({
            "type": "say",
            "text": text,
            "images": pics ?? [],
            "look": comic ? "spiderverse" : "smooth",
            "dictated": !!dictated,
            "big": !!big
        }, dictated && heard ? {
            "heard": heard
        } : {}));
    }
    // he goes quiet at once (the user types)
    // the music: a track's tempo, from the daemon's cache or heard once (shared/protocol.ts, type tempo)
    function askTempo(m) {
        return write(Object.assign({
            "type": "tempo"
        }, m));
    }
    function hush() {
        singing = false;
        if (speaking)
            write({
                "type": "hush"
            });
    }
    // a song by its id (daemon/src/sing.ts), or "random": the IPC's, to test it
    function sing(song) {
        write({
            "type": "sing",
            "song": song || "random"
        });
    }
    // a gag's or a fall's line, said aloud unless Voice is off
    function speakLine(text) {
        write({
            "type": "speak",
            "text": text
        });
    }
    function listen(on) {
        write(on ? {
            "type": "listen",
            "on": true,
            "lang": lang,
            "engine": dictationEngine
        } : {
            "type": "listen",
            "on": false
        });
    }
    // the dictionary's panel: {addWord}, {removeWord}, {addRule: {heard, written}} or {removeRule}
    function editDictionary(change) {
        write(Object.assign({
            "type": "dictionary"
        }, change));
    }
    function cancelListen() {
        write({
            "type": "listen",
            "cancel": true
        });
    }
    // always: yes, and the daemon remembers the card's kind (its rule) so it runs without a card next time
    function answer(yes, always) {
        // the Island just took the keyboard, or a double press reached the next card: Allow waits, Deny does not
        if (yes && Date.now() - askShownAt < 600)
            return;
        if (asks.length && write({
            "type": "answer",
            "id": asks[0].id,
            "yes": yes,
            "always": !!always && yes && !!asks[0].rule
        }))
            asks = asks.slice(1);
    }
    // the chat's Stop on the reply that streams
    function abort() {
        write({
            "type": "abort"
        });
    }
    // the chat's Stop on a running command
    function stopCmd(id) {
        write({
            "type": "stop",
            "id": id
        });
    }
    // the user kept their value against a change from elsewhere: the daemon tells the tool
    function overrode(key, value) {
        write({
            "type": "override",
            "key": key,
            "value": String(value)
        });
    }
    function setConfig(o) {
        write(Object.assign({
            "type": "set"
        }, o));
    }
    // erase the whole timeline (Settings › Clear history, /clear): the daemon sends it back empty
    function clear() {
        return write({
            "type": "clear"
        });
    }
    // /export: the daemon copies the timeline as text and answers with exported
    function exportChat() {
        return write({
            "type": "export"
        });
    }
    // /new: the next message starts a new conversation
    function newConversation() {
        if (!write({
            "type": "new"
        }))
            return false;
        newAsked = true;
        return true;
    }
    // erase one exchange, by the time it was asked (the timeline's menu)
    function deleteExchange(at) {
        return write({
            "type": "delete",
            "at": at
        });
    }
    // the exchange asked at `at` on screen (0: the last one), now if the history is here, else once it comes
    function showAt(at) {
        selectedAt = at;
        const i = exchanges.findIndex(e => e.at === at);
        if (i >= 0)
            selected = i;
    }
    function select(i) {
        selected = Math.max(0, Math.min(exchanges.length - 1, i));
    }

    // exchanges is replaced, never changed in place, so the bindings see each change; fn changes the last one
    function updateLast(fn) {
        if (!exchanges.length)
            return;
        const list = exchanges.slice();
        list[list.length - 1] = fn(list[list.length - 1]);
        replace(list);
    }
    function replace(list) {
        const follow = selected === exchanges.length - 1 || selected < 0;
        exchanges = list;
        if (follow)
            selected = list.length - 1;
    }

    function handle(line) {
        let ev;
        try {
            ev = JSON.parse(line);
        } catch (e) {
            return;
        }
        if (ev.type === "history") {
            const list = Exchanges.fromHistory(ev);
            popFrom = list.length;
            // shortcut: the last exchange's values from before it are lost when the sheet reloads; from now on, then
            if (list.length)
                list[list.length - 1].before = readings.snapshot();
            const keep = list.findIndex(e => e.at === selectedAt);
            exchanges = list;
            selected = keep >= 0 ? keep : list.length - 1;
            busy = !!ev.busy;
            liveReply = busy && list.length ? list[list.length - 1].reply : "";
        } else if (ev.type === "user") {
            newAsked = false;
            const list = exchanges.slice();
            // the exchange that ends keeps what changed during it, here and in the daemon's history
            const last = list[list.length - 1], changes = last?.before ? Exchanges.changesOf(last, readings.snapshot()) : [];
            if (changes.length) {
                list[list.length - 1] = Object.assign({}, last, {
                    "changes": changes
                });
                write({
                    "type": "changes",
                    "at": last.at,
                    "changes": changes
                });
            }
            list.push({
                "at": ev.at || Date.now(),
                "ask": ev.text,
                "reply": "",
                "session": ev.session ?? "",
                "tools": [],
                "widgets": [],
                "changes": [],
                "before": readings.snapshot()
            });
            liveReply = "";
            replace(list);
            busy = true;
        } else if (ev.type === "delta") {
            liveReply += ev.text;
            spoke();
        } else if (ev.type === "replace") {
            // the big model took the turn: its reply replaces the small one's words
            liveReply = ev.text;
        } else if (ev.type === "tool") {
            if (Exchanges.WIDGET_FOR[ev.name])
                write({
                    "type": "widget",
                    "name": Exchanges.WIDGET_FOR[ev.name]
                });
            updateLast(e => Object.assign({}, e, {
                    "tools": e.tools.concat([ev.name])
                }));
        } else if (ev.type === "done") {
            updateLast(e => Object.assign({}, e, {
                    "reply": ev.text || liveReply,
                    "stats": ev.stats,
                    "cmds": ev.cmds ?? [],
                    "by": ev.by ?? ""
                }));
            busy = false;
        } else if (ev.type === "exported") {
            exported(ev.count, ev.error ?? "");
        } else if (ev.type === "deleted") {
            const r = Exchanges.withoutExchange(exchanges, selected, ev.at);
            popFrom = Math.min(popFrom, r.exchanges.length);
            exchanges = r.exchanges;
            selected = r.selected;
            noteSelected();
            busy = ev.busy;
        } else if ((ev.type === "listen" || ev.type === "heard") && ev.to) {
            // a voice key's (VoiceKeys.qml): not the field's
        } else if (ev.type === "listen") {
            listening = ev.on;
            listenAsked = false;
            if (ev.on) {
                levels = [];
                listenStart = Date.now();
                selected = exchanges.length - 1;
            }
        } else if (ev.type === "level") {
            // a soft curve, so speech fills the bars and silence stays low
            const l = levels.length >= levelCount ? levels.slice(1) : levels.slice();
            l.push(Math.min(1, Math.sqrt(ev.rms) * 1.6));
            levels = l;
        } else if (ev.type === "warn") {
            warn = ev.warn || "";
        } else if (ev.type === "heard") {
            heard(ev.text);
        } else if (ev.type === "dictionary") {
            dictionary = {
                "words": ev.words ?? [],
                "rules": ev.rules ?? []
            };
        } else if (ev.type === "cmd") {
            // what a tool asked or ran this turn: kept on the last exchange, with what it printed
            updateLast(e => Exchanges.withCmd(e, ev.cmd));
        } else if (ev.type === "out") {
            updateLast(e => Exchanges.withOutput(e, ev.id, ev.text));
        } else if (ev.type === "widget") {
            updateLast(e => Exchanges.withWidget(e, ev.name));
        } else if (ev.type === "act") {
            if (ev.look)
                lookRequested(ev.look);
            if (ev.move === "recharge")
                rechargeRequested();
            else
                acted(ev.move, ev.mood, ev.keys, ev.tricks || null, ev.times || 1);
        } else if (ev.type === "weather") {
            weatherRead(ev.code, ev.wind, ev.day);
        } else if (ev.type === "hey") {
            heyRequested();
        } else if (ev.type === "rizz") {
            rizzRequested(ev.line, ev.said);
        } else if (ev.type === "speaking") {
            speaking = ev.on;
            if (!ev.on)
                singing = false;
        } else if (ev.type === "sing") {
            // till its end (with Voice Off no speaking event ends it)
            singing = true;
            singEnd.interval = Math.max(1, ev.at + ev.len - Date.now());
            singEnd.restart();
            sang(ev);
        } else if (ev.type === "mouth") {
            mouth(ev.at, ev.shapes, ev.len, ev.mood ?? "");
        } else if (ev.type === "tempo") {
            tempo(ev);
        } else if (ev.type === "config") {
            provider = ev.provider ?? "claude";
            model = ev.model;
            fast = ev.fast;
            models = ev.models;
            voiceReady = ev.voiceReady !== false;
            providers = ev.providers ?? [];
            // the settings win over what the daemon had
            for (const k of ["voice", "voiceEngine", "expressiveVoice", "speakLang", "chatLang"])
                if (ev[k] !== client[k])
                    setConfig({
                        [k]: client[k]
                    });
            syncBrain();
        } else if (ev.type === "ask") {
            if (!asks.some(a => a.id === ev.id))
                asks = asks.concat([ev]);
        } else if (ev.type === "answered") {
            asks = asks.filter(a => a.id !== ev.id);
        } else if (ev.type === "error") {
            // fix: the brain's settings would solve it, a button on the screen opens them
            if (!exchanges.length)
                replace([
                    {
                        "at": Date.now(),
                        "ask": "",
                        "reply": "",
                        "tools": [],
                        "widgets": [],
                        "changes": []
                    }
                ]);
            updateLast(e => {
                const said = busy ? liveReply : e.reply;
                return Object.assign({}, e, {
                    "reply": (said ? said + "\n" : "") + "⚠ " + ev.message
                }, ev.fix ? {
                    "fix": ev.fix
                } : {});
            });
            busy = false;
            listening = false;
            failed(ev.message);
        }
    }

    Readings {
        id: readings
    }

    // the daemon's line; history "last" keeps only the last exchange
    DaemonLink {
        id: socket
        history: client.historyWanted
        onLine: data => client.handle(data)
        // the daemon may quit later (idle, restart): then it is started again, and reloads its history
        onUp: {
            if (client.chatOpen)
                client.warm();
        }
        // the next daemon records nothing and sends its live asks again
        onDown: {
            client.speaking = false;
            client.listening = false;
            client.listenAsked = false;
            client.asks = [];
        }
    }
    Timer {
        id: singEnd
        onTriggered: client.singing = false
    }
}
