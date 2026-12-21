import QtQuick
import "../link"

// The settings page's own line to the daemon (shared/protocol.ts): the brains' settings and the approvals as
// the daemon has them, and what the page changes there. A key typed here goes straight to the daemon, which keeps it in the keyring;
// it never comes back, only its mask. Starts the daemon when nothing answers, like the chat.
Item {
    id: link

    readonly property bool connected: socket.connected
    // from the daemon's config: the brain in use, every provider, the menu's and the pinned models, the tools
    // forced on or off, the failover chain
    property string provider: ""
    property string model: ""
    property var providers: []
    property var models: []
    property var pins: []
    property var overrides: ({})
    property var failover: ({
            "on": false,
            "chain": []
        })
    // each provider's full list ({models, error}) and the result of its last test ({ok, message}), by id
    property var lists: ({})
    property var tests: ({})
    // what is being fetched or tested now, by id
    property var waiting: ({})
    // Settings › Approvals (shared/trust.ts): the trust level, each access category (off, ask or allowed), the
    // always-allowed kinds
    property string trustLevel: "readonly"
    property var access: ({
            "systemRead": "allowed",
            "clipboard": "ask",
            "notifications": "ask",
            "windows": "ask",
            "notes": "ask",
            "music": "ask",
            "web": "off",
            "agenda": "ask"
        })
    property var allowed: []
    // the values above are placeholders until the daemon's first trust event
    property bool trustKnown: false
    // Settings › Dictionary (daemon/src/dictionary.ts): the words given to whisper, the replacements ({heard, written,
    // learned})
    property var dictionary: ({
            "words": [],
            "rules": []
        })
    // Settings › Brain › Speed (shared/protocol.ts Speed): quick commands, the PC profile in his prompt, the
    // automatic model and its small model
    property var speed: ({
            "quick": true,
            "profile": true,
            "warm": true,
            "routing": {
                "on": true,
                "small": {
                    "provider": "claude",
                    "model": "claude-haiku-5-5"
                },
                "local": null
            }
        })

    // Settings › General › Shortcuts (shared/shortcut.ts): BMO's combo in niri ("": none), whether niri's config includes his file, the default; the last combo checked ({combo, error, clash: {action, file}, apps}); why the
    // last change failed; a change on its way
    property var shortcut: ({
            "combo": "",
            "listen": "",
            "dictate": "",
            "included": true,
            "def": "Super+Shift+B",
            "known": false
        })
    property var shortcutCheck: null
    // Settings › Briefs (shared/briefs.ts), as the daemon saved them; known once it said so
    property var briefs: []
    property bool briefsKnown: false
    // the phrases the daemon took out of the last change, each a quick command ({ brief, phrase, clash })
    property var briefsRefused: []
    // Settings › Local AI (shared/protocol.ts LocalState): llama.cpp, the models, the picks for this PC; null until the
    // daemon answers a status
    property var local: null
    property string shortcutError: ""
    property bool shortcutBusy: false

    function send(message) {
        return socket.send(message);
    }
    function mark(id, on) {
        const w = Object.assign({}, waiting);
        w[id] = on;
        waiting = w;
    }
    // false with the link down: nothing sent, the key stays in its field
    function setKey(provider, key) {
        if (!send({
            "type": "setKey",
            "provider": provider,
            "key": key
        }))
            return false;
        mark(provider, true);
        return true;
    }
    function clearKey(provider) {
        send({
            "type": "clearKey",
            "provider": provider
        });
    }
    function setUrl(provider, url) {
        send({
            "type": "setUrl",
            "provider": provider,
            "url": url
        });
    }
    function test(provider) {
        if (send({
            "type": "testProvider",
            "provider": provider
        }))
            mark(provider, true);
    }
    function fetch(provider, refresh) {
        if (send({
            "type": "models",
            "provider": provider,
            "refresh": !!refresh
        }))
            mark("models:" + provider, true);
    }
    function pin(provider, model, on) {
        send({
            "type": "pin",
            "provider": provider,
            "model": model,
            "on": on
        });
    }
    function setTools(provider, model, value) {
        send({
            "type": "toolsOverride",
            "provider": provider,
            "model": model,
            "value": value
        });
    }
    function setFailover(o) {
        send(Object.assign({
            "type": "failover"
        }, o));
    }
    function select(provider, model) {
        send({
            "type": "set",
            "provider": provider,
            "model": model
        });
    }
    function setSpeed(o) {
        send(Object.assign({
            "type": "speed"
        }, o));
    }
    // Settings › Briefs: the whole list as the page has it; the daemon checks it and sends it back
    function setBriefs(list) {
        briefs = list;
        send({
            "type": "briefs",
            "briefs": list
        });
    }
    // a brief now, as its phrase would ("/brief <name>"), in the chat
    function runBrief(name) {
        send({
            "type": "say",
            "text": "/brief " + name
        });
    }
    function setTrust(o) {
        send(Object.assign({
            "type": "trust"
        }, o));
    }
    // {addWord}, {removeWord}, {addRule: {heard, written}} or {removeRule}
    function editDictionary(change) {
        send(Object.assign({
            "type": "dictionary"
        }, change));
    }
    // {action: "get"}, {action: "check", combo}, {action: "set", combo, fn}, {action: "include"}
    function shortcutDo(o) {
        if (o.action === "check")
            shortcutCheck = null;
        if (o.action === "set" || o.action === "include") {
            shortcutError = "";
            shortcutBusy = true;
        }
        if (!send(Object.assign({
            "type": "shortcut"
        }, o)))
            shortcutBusy = false;
    }
    // {action: "status" | "install" | "remove" | "pull" | "delete" | "cancel" | "memory" | "check" | "latest", …}
    function localDo(action, o) {
        send(Object.assign({
            "type": "local",
            "action": action
        }, o ?? {}));
    }
    function toolsOf(provider, model) {
        return overrides[provider + "/" + model] ?? "auto";
    }

    function handle(line) {
        let ev;
        try {
            ev = JSON.parse(line);
        } catch (e) {
            return;
        }
        if (ev.type === "config") {
            provider = ev.provider ?? "claude";
            model = ev.model;
            providers = ev.providers ?? [];
            models = ev.models ?? [];
            pins = ev.pins ?? [];
            overrides = ev.overrides ?? {};
            failover = ev.failover ?? {
                "on": false,
                "chain": []
            };
            if (ev.speed)
                speed = ev.speed;
            const w = Object.assign({}, waiting);
            for (const p of providers)
                if (w[p.id] && p.key)
                    w[p.id] = false;
            waiting = w;
        } else if (ev.type === "models") {
            const l = Object.assign({}, lists);
            l[ev.provider] = {
                "models": ev.models ?? [],
                "error": ev.error ?? ""
            };
            lists = l;
            mark("models:" + ev.provider, false);
        } else if (ev.type === "briefs") {
            briefs = ev.briefs ?? [];
            briefsKnown = true;
            if (ev.refused !== undefined)
                briefsRefused = ev.refused;
        } else if (ev.type === "trust") {
            trustLevel = ev.level ?? "readonly";
            const a = Object.assign({}, access);
            for (const k of Object.keys(a))
                if (ev[k])
                    a[k] = ev[k];
            access = a;
            allowed = ev.allow ?? [];
            trustKnown = true;
        } else if (ev.type === "dictionary") {
            dictionary = {
                "words": ev.words ?? [],
                "rules": ev.rules ?? []
            };
        } else if (ev.type === "shortcut") {
            shortcut = {
                "combo": ev.combo ?? "",
                "listen": ev.listen ?? "",
                "dictate": ev.dictate ?? "",
                "included": ev.included !== false,
                "def": ev.def ?? "Super+Shift+B",
                "known": true
            };
            if (ev.check)
                shortcutCheck = ev.check;
            shortcutError = ev.error ?? "";
            shortcutBusy = false;
        } else if (ev.type === "local") {
            local = ev.local;
        } else if (ev.type === "tested") {
            const t = Object.assign({}, tests);
            t[ev.provider] = {
                "ok": ev.ok,
                "message": ev.message
            };
            tests = t;
            mark(ev.provider, false);
        }
    }

    // a socket already up when the page is made (the tests' stub) says nothing of it
    Component.onCompleted: {
        if (socket.connected)
            shortcutDo({
                "action": "get"
            });
    }

    DaemonLink {
        id: socket
        topics: ["briefs", "config", "dictionary", "local", "models", "shortcut", "tested", "trust"]
        history: "none"
        onLine: data => link.handle(data)
        // what niri has for BMO is read when a page connects, not sent to every chat
        onUp: link.shortcutDo({
            "action": "get"
        })
        // no answer comes on a dropped link: nothing waits for one
        onDown: link.waiting = ({})
    }
}
