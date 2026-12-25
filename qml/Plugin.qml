pragma ComponentBehavior: Bound

import QtQuick
import Quickshell
import Quickshell.Io
import qs.Common
import qs.Services
import qs.Widgets
import "common/recharge.mjs" as Recharge
import "mini"
import "mini/mini.mjs" as Mini
import "settings"
import "settings/entries.mjs" as Entries
import "install"
import "pill"
import "face/weather.mjs" as Weather

// heyBMO, the DMS daemon plugin, instantiated once. `dms ipc call heybmo toggle` (niri: Mod+Shift+B) shows
// Bmo and his chat in the Island of the focused screen (IslandSlot), or brings back his own window. It also
// plays the battery swap when the charger comes in on a low battery, and now and then a gag, only with the chat on
// screen.
Item {
    id: root

    property string pluginId: "heybmo"
    property var pluginService: null

    // The chat, read again at each opening (the query skips QML's component cache), so a change to Chat.qml
    // shows without restarting DMS; the files it uses need `dms restart`
    property url chatUrl: ""
    // The chat once loaded (in the Island or the window), and a scene waiting for it
    property var chat: null
    property string pendingScene: ""
    // words from DMS's settings page for BMO, waiting for the chat to open
    property string pendingAsk: ""
    // Settings › Motion in Spider-Verse holds each drawing for 1/12 s
    readonly property real poseRate: settings.motion === "spiderverse" ? 12 : 0
    // Bmo in his own window (never at the same time as the Island)
    property bool windowOpen: false
    // the exchange on screen (its time, 0: the last one), carried from the Island to the window and back, and kept
    // in the plugin's state so a DMS restart or a reboot opens on it too; the daemon keeps the rest
    property real selectedAt: 0
    onPluginServiceChanged: if (pluginService)
        selectedAt = Number(pluginService.loadPluginState(pluginId, "selectedAt", 0)) || 0
    onSelectedAtChanged: pluginService?.savePluginState(pluginId, "selectedAt", selectedAt)
    readonly property bool showing: island.showing
    // the chat itself on screen (the Island's or the window): the only time BMO plays a scene of his own
    readonly property bool chatOnScreen: windowOpen || showing
    // for BMO in the bar and the Island (qml/mini): the settings and the state his faces show
    readonly property var store: settings
    readonly property var presence: miniPresence

    Store {
        id: settings
        pluginService: root.pluginService
    }

    // deleting heyBMO's folder removes what the installer downloaded (qml/install/UninstallSweep.qml)
    UninstallSweep {}
    Presence {
        id: miniPresence
        settings: settings
        chatShown: root.showing || root.windowOpen
        // his pill shows him speaking with the chat closed, and the weather he reads; Voice Off and no weather
        // scenes say nothing
        voiceWatched: settings.voice !== "off" || settings.weatherScenes !== false
        // the chat came on screen: its big face has the weather now, the Island's sign goes
        onChatShownChanged: if (chatShown)
            root.weatherSign = null
    }
    // The weather he just read, in the closed Island (Weather.miniSign: scene, line, mood) for about 4 s, longer
    // while he speaks; none with the chat on screen (his big face acts it), in Do Not Disturb or with Weather
    // scenes off
    property var weatherSign: null
    function showWeather(ev) {
        if (settings.weatherScenes === false || SessionData.doNotDisturb || miniPresence.chatShown)
            return;
        const lang = settings.chatLang === "fr" || settings.chatLang === "en" ? settings.chatLang : Qt.locale().name.slice(0, 2);
        weatherSign = Weather.miniSign(ev, lang);
        if (weatherSign)
            weatherGone.restart();
    }
    Connections {
        target: miniPresence
        // a running shell keeps the Presence type it loaded first: one from before this signal has none
        ignoreUnknownSignals: true
        function onWeatherRead(ev) {
            root.showWeather(ev);
        }
    }
    Timer {
        id: weatherGone
        interval: 4000
        onTriggered: if (voice.voiced)
            restart()
        else
            root.weatherSign = null
    }
    // BMO in the closed Island, by its clock, when Settings › Bar & Island puts him there (off: nothing loads)
    Loader {
        id: compactSlot
        active: settings.miniIsland
        sourceComponent: CompactSlot {
            plugin: root
            side: settings.miniSide
            screens: settings.miniScreens
        }
    }

    // his winter sweater: worn from December to February with Settings › Appearance › Winter outfit on, its scenes
    // once (Wardrobe.qml)
    Wardrobe {
        id: wardrobe
        setting: settings.winterOutfit
    }

    IslandSlot {
        id: island
        sheet: islandSheet
        // BMO speaking, in the closed Island, unless his window shows the chat (the Island's chat has it open)
        face: voicePill
        folded: (voice.voiced || !!root.weatherSign) && !root.windowOpen
        // after a detach, the chat is already the window's
        onReturned: if (!root.windowOpen)
            root.chat = null
    }

    // The voice keys: talk to BMO, or dictate where the cursor is, each a live activity in the Island
    VoiceKeys {
        id: voiceKeys
        pluginId: root.pluginId
        plugin: root
        lang: settings.voiceLang || "fr"
        engine: settings.dictationEngine || "whisper"
        onChatAsked: root.show()
    }
    // the briefs that start by themselves: the first unlock of the day, a time (Settings › Briefs)
    BriefTriggers {
        id: briefTriggers
        // the brief starts the daemon: his faces and pill listen to it from then on (its weather sign)
        start: name => {
            miniPresence.reach();
            voiceKeys.brief(name);
        }
    }

    // Whether his pill shows in the closed Island: he speaks, or did a moment ago
    Voiced {
        id: voice
        presence: miniPresence
    }
    Component {
        id: voicePill
        VoicePill {
            presence: miniPresence
            controller: island.faceController
            // a running shell keeps the VoicePill type it loaded first: one from before the weather sign has no such property
            Component.onCompleted: if ("weather" in this)
                weather = Qt.binding(() => root.weatherSign)
            onStopAsked: miniPresence.hush()
            onChatAsked: root.show()
        }
    }

    function chatFile() {
        return Qt.resolvedUrl("chat/Chat.qml") + "?v=" + Date.now();
    }
    // What the Island's chat and the window's share: the settings, and the requests that change them
    function connectChat(item) {
        root.chat = item;
        item.showAt(selectedAt);
        item.selectedAtChanged.connect(() => root.selectedAt = item.selectedAt);
        item.store = settings;
        item.wardrobe = wardrobe;
        item.lookRequested.connect(settings.setMotion);
        item.langRequested.connect(settings.setVoiceLang);
        item.chatLangRequested.connect(settings.setChatLang);
        item.voiceRequested.connect(settings.setVoice);
        item.modelRequested.connect(settings.setModel);
        item.voiceToggled.connect(settings.toggleVoice);
        item.poseRate = Qt.binding(() => root.poseRate);
        item.comic = Qt.binding(() => settings.comic);
        item.danceMusic = Qt.binding(() => settings.danceMusic);
        // (an older Settings type kept by a running shell has none: on)
        item.weatherScenes = Qt.binding(() => settings.weatherScenes !== false);
        item.thinkDance = Qt.binding(() => settings.thinkDance);
        item.onAC = Qt.binding(() => !BatteryService.batteryAvailable || BatteryService.isPluggedIn);
        item.voice = Qt.binding(() => settings.voice);
        item.voiceEngine = Qt.binding(() => settings.voiceEngine);
        item.expressiveVoice = Qt.binding(() => settings.expressiveVoice);
        // (an older Settings type kept by a running shell has none: English)
        item.speakLang = Qt.binding(() => settings.speakLang ?? "en");
        item.sleepAfter = Qt.binding(() => settings.sleepAfter);
        item.lang = Qt.binding(() => settings.voiceLang);
        item.dictationEngine = Qt.binding(() => settings.dictationEngine);
        item.chatLang = Qt.binding(() => settings.chatLang);
        item.defaultProvider = Qt.binding(() => settings.provider);
        item.defaultModel = Qt.binding(() => settings.model);
    }

    // The chat in the Island: told the Island's controller, it can move to the window, and plays what waited
    function chatInIsland(item) {
        item.controller = Qt.binding(() => island.controller);
        item.shown = Qt.binding(() => island.showing);
        connectChat(item);
        item.detachRequested.connect(detach);
        if (pendingScene) {
            item.play(pendingScene);
            pendingScene = "";
        }
        if (pendingAsk) {
            item.askAboutSettings(pendingAsk);
            pendingAsk = "";
        }
    }
    // The chat in the window: it can go back to the Island, and takes the keyboard at once
    function chatInWindow(item) {
        item.windowed = true;
        item.shown = true;
        connectChat(item);
        item.attachRequested.connect(attach);
        item.focusFace();
    }
    // Island → window: the Island closes, the window opens with the same conversation (the daemon keeps it)
    function detach() {
        hide();
        windowOpen = true;
        miniPresence.reach();
        // tiled (Settings › General › Window): DMS's own rule opens every shell window floating, so niri moves it
        // into the layout once it lists it
        if (!settings.windowFloat)
            placeLater(false);
        return "window";
    }
    // window → Island
    function attach() {
        windowOpen = false;
        attachLater.restart();
        return "island";
    }
    Timer {
        id: attachLater
        interval: 150
        onTriggered: root.show()
    }
    // the shortcut: the open window comes to the front, else the Island opens or closes
    function toggle() {
        if (windowOpen && settings.shortcut === "last") {
            focusWindow.running = true;
            return "window";
        }
        windowOpen = false;
        return showing ? hide() : show();
    }
    Process {
        id: focusWindow
        command: ["niri", "msg", "-j", "windows"]
        stdout: StdioCollector {
            onStreamFinished: {
                try {
                    const w = JSON.parse(text).find(w => w.title === "heyBMO" && w.pid === Quickshell.processId);
                    if (w)
                        Quickshell.execDetached(["niri", "msg", "action", "focus-window", "--id", String(w.id)]);
                } catch (e) {}
            }
        }
    }

    function show() {
        // never both: with the window open, it is the one that comes forward
        if (windowOpen) {
            focusWindow.running = true;
            return "window";
        }
        if (showing)
            return "shown";
        if (!island.lent)
            chatUrl = chatFile();
        const r = island.open();
        // the chat starts the daemon: BMO in the bar listens to it from then on
        miniPresence.reach();
        return r;
    }
    function hide() {
        island.close();
        return "hidden";
    }
    // Opens the Island if needed and plays a scene there; in the window when it is open
    function play(name) {
        if (windowOpen && chat) {
            chat.play(name);
            return "playing " + name;
        }
        pendingScene = name;
        const r = show();
        // not now, not at some later opening
        if (r !== "shown") {
            pendingScene = "";
            return r;
        }
        if (chat) {
            chat.play(name);
            pendingScene = "";
        }
        return "playing " + name;
    }

    // DMS's settings page found nothing and asks BMO: the words go to him in the chat, the window's when it is open,
    // else the Island's (opened first; a chat not yet linked to the daemon keeps them in its field)
    function askSettings(words) {
        if (windowOpen && chat) {
            chat.askAboutSettings(words);
            focusWindow.running = true;
            return "asked";
        }
        pendingAsk = words;
        const r = show();
        if (r !== "shown") {
            pendingAsk = "";
            return r;
        }
        if (chat) {
            chat.askAboutSettings(words);
            pendingAsk = "";
        }
        return "asked";
    }

    // A click on BMO in the bar or the Island: the chat opens, on his reply when one waits (or closes)
    function openFromMini() {
        const fresh = miniPresence.replyReady;
        miniPresence.seen();
        if (fresh)
            selectedAt = 0;
        return toggle();
    }

    // dms ipc call heybmo mini …, for tests (no notification, no model needed)
    function miniCommand(cmd) {
        const i = cmd.indexOf(":"), what = i < 0 ? cmd : cmd.slice(0, i), arg = i < 0 ? "" : cmd.slice(i + 1), p = miniPresence;
        if (what === "react") {
            if (arg === "reminder")
                p.reminder = true;
            if (arg === "reply")
                p.replyReady = true;
            p.react(arg);
        } else if (what === "think")
            p.thinking = arg === "on";
        else if (what === "sleep")
            p.forceSleep = arg === "on" ? 1 : arg === "off" ? 0 : -1;
        else if (what === "standby")
            p.awake = false;
        else if (what === "hover")
            p.hovers = Math.max(0, p.hovers + (arg === "on" ? 1 : -1));
        else if (what === "seen")
            p.seen();
        else if (what === "weather") {
            // code,wind,day(1/0),temp: the closed Island's weather sign, as the weather tool would send it
            const n = arg.split(",").map(Number);
            showWeather({
                "code": n[0],
                "wind": n[1] || 0,
                "day": n[2] !== 0,
                "temp": n[3]
            });
        } else if (what === "snap")
            return snapMinis(arg);
        else if (what === "style" || what === "island" || what === "side" || what === "screens") {
            // in memory only: the saved settings stay as they are (and come back with the next change)
            settings["mini" + what[0].toUpperCase() + what.slice(1)] = what === "island" ? arg === "on" : arg;
        } else if (what === "pick") {
            const xy = arg.split(",").map(Number);
            picked = arg === "off" ? null : miniPresence.faces[0] ?? null;
            pickAt = Qt.point(xy[0] || 0, xy[1] || 0);
            pickOut = xy[2] === 1;
        } else if (what === "drop") {
            // x,y on a screen (his first face's by default), as the bar gives them while he is held
            const a = arg.split(",");
            pickDrop({
                "screen": {
                    "name": a[2] || (p.faces[0]?.screen?.name ?? "")
                }
            }, Number(a[0]) || 0, Number(a[1]) || 0);
        }
        return JSON.stringify({
            "faces": p.faces.length,
            "lit": p.lit,
            "awake": p.awake,
            "asleep": p.asleep,
            "face": p.shownFace,
            "sign": p.sign,
            "thinking": p.thinking,
            "replyReady": p.replyReady,
            "reminder": p.reminder,
            "music": p.musicOn,
            "island": settings.miniIsland,
            "style": settings.miniStyle,
            "paints": p.faces.reduce((n, f) => n + f.paints, 0),
            "paintsBy": p.faces.map(f => (f.screen?.name ?? "") + ":" + Math.round(f.width) + ":" + f.paints),
            "settles": compactSlot.item?.settles ?? 0,
            // his voice and his pill in the closed Island: the activity of the Island it is lent to
            "speaking": p.speaking,
            "voiced": voice.voiced,
            "pill": island.faceLent ? (island.faceLent.controller.expanded ? "expanded " : "") + island.faceLent.controller.activeActivity : ""
        });
    }
    // each face as an image in dir (face-<i>.png) and what holds it, up to the bar's section or the Island's row
    // (ctx-<i>-<level>.png): their sizes come back, to pick and crop the one that shows him in place
    function snapMinis(dir) {
        const out = [];
        miniPresence.faces.forEach((f, i) => {
            f.grabToImage(r => r.saveToFile(dir + "/face-" + i + ".png"));
            let q = f.parent, level = 0;
            const chain = [];
            while (q && level < 5 && q.width <= 900 && q.height <= 120) {
                const n = level;
                q.grabToImage(r => r.saveToFile(dir + "/ctx-" + i + "-" + n + ".png"));
                const p = f.mapToItem(q, 0, 0);
                chain.push([n, Math.round(q.width), Math.round(q.height), Math.round(p.x), Math.round(p.y)]);
                q = q.parent;
                level++;
            }
            out.push({
                "face": i,
                "w": f.width,
                "h": f.height,
                "screen": f.screen?.name ?? "",
                "chain": chain
            });
        });
        return JSON.stringify(out);
    }
    // The pick-up: BMO held 150 ms and dragged; dropped away from his place, his window opens where he lands
    property var picked: null
    // the screen under the pointer and the pointer on it: he follows it onto another screen
    property var pickScreen: null
    property point pickAt
    property bool pickOut: false
    // the screens in the compositor's space, as mini.mjs takes them
    function screenList() {
        return Quickshell.screens.map(s => ({
                    "name": s.name,
                    "x": s.x,
                    "y": s.y,
                    "width": s.width,
                    "height": s.height
                }));
    }
    function pickUp(face) {
        picked = face;
        pickScreen = face.screen;
        pickOut = false;
    }
    function pickMove(face, x, y) {
        const on = Mini.screenAt(screenList(), face.screen?.name ?? "", x, y);
        pickScreen = Quickshell.screens.find(s => s.name === on?.screen) ?? face.screen;
        pickAt = on ? Qt.point(on.x, on.y) : Qt.point(x, y);
        pickOut = face.out;
    }
    function pickBack() {
        picked = null;
    }
    function pickDrop(face, x, y) {
        picked = null;
        detach();
        // where he was dropped, on his screen (a drop on another one comes outside it): placed once niri lists it
        placeWindow.from = face?.screen?.name ?? "";
        placeWindow.at = Qt.point(x, y);
        placeLater(true);
    }
    // dropped: also to where he was dropped; else only in or out of the layout
    function placeLater(dropped) {
        placeWindow.dropped = dropped;
        placeWindow.tries = 0;
        placeWindow.restart();
    }
    // the setting switched with his window open: it goes in or out of the layout at once
    Connections {
        target: settings
        function onWindowFloatChanged() {
            if (root.windowOpen)
                root.placeLater(false);
        }
    }
    LazyLoader {
        active: !!root.picked
        PickUp {
            screen: root.pickScreen ?? root.picked?.screen ?? null
            at: root.pickAt
            out: root.pickOut
            style: settings.miniStyle
            comic: settings.comic
            poseRate: root.poseRate
            sweater: wardrobe.wear
        }
    }
    // once the window is mapped, niri moves it there
    Timer {
        id: placeWindow
        property string from
        property point at
        property bool dropped
        property int tries: 0
        interval: 150
        onTriggered: findWindow.running = true
    }
    Process {
        id: findWindow
        // the windows, then the workspaces (which screen each is on), one JSON line each
        command: ["sh", "-c", "niri msg -j windows && niri msg -j workspaces"]
        stdout: StdioCollector {
            onStreamFinished: {
                let w = null, output = "";
                try {
                    const [windows, spaces] = text.trim().split("\n").map(l => JSON.parse(l));
                    w = windows.find(w => w.title === "heyBMO" && w.pid === Quickshell.processId);
                    output = spaces.find(s => s.id === w?.workspace_id)?.output ?? "";
                } catch (e) {}
                if (!w) {
                    if (++placeWindow.tries < 12)
                        placeWindow.restart();
                    return;
                }
                if (w.is_floating !== settings.windowFloat)
                    Quickshell.execDetached(["niri", "msg", "action", settings.windowFloat ? "move-window-to-floating" : "move-window-to-tiling", "--id", String(w.id)]);
                if (!placeWindow.dropped)
                    return;
                const size = w.layout?.window_size ?? [960, 640];
                const to = Mini.dropPlace(root.screenList(), placeWindow.from, placeWindow.at.x, placeWindow.at.y, {
                    "width": size[0],
                    "height": size[1]
                });
                if (!to)
                    return;
                // niri opens it on the screen in focus: first to the screen he was dropped on, then in its place there
                if (output && output !== to.screen && ++placeWindow.tries < 12) {
                    Quickshell.execDetached(["niri", "msg", "action", "move-window-to-monitor", "--id", String(w.id), to.screen]);
                    placeWindow.restart();
                    return;
                }
                // tiled: the layout of that screen places it
                if (!settings.windowFloat)
                    return;
                // niri's absolute place counts from the working area (under the bar): move by the difference from
                // where the window is on its screen instead
                const p = w.layout?.tile_pos_in_workspace_view, by = v => (v < 0 ? "" : "+") + v;
                const xy = p ? [by(Math.round(to.x - p[0])), by(Math.round(to.y - p[1]))] : [to.x, to.y];
                Quickshell.execDetached(["niri", "msg", "action", "move-floating-window", "--id", String(w.id), "--x=" + xy[0], "--y=" + xy[1]]);
            }
        }
    }

    // The charger plugged in on a low battery, the chat on screen: Bmo swaps his batteries (the rule is in recharge.mjs)
    property var charge: null
    Component.onCompleted: {
        charge = {
            "armed": true,
            "plugged": BatteryService.isPluggedIn
        };
        // the old Super+Space bind (heyBMO 0.5 and 0.6) taken out of heybmo.kdl, when it is still there
        Quickshell.execDetached(["node", Qt.resolvedUrl("../daemon/src/main.ts").toString().replace(/^file:\/\//, ""), "--shortcut"]);
    }
    function chargerCheck() {
        if (!BatteryService.batteryAvailable || !charge)
            return;
        charge = Recharge.next(charge, {
            "plugged": BatteryService.isPluggedIn,
            "level": BatteryService.batteryLevel,
            "threshold": SettingsData.batteryLowThreshold,
            "dnd": SessionData.doNotDisturb,
            "fullscreen": typeof CompositorService.fullscreenToplevelOnScreen === "function" && CompositorService.fullscreenToplevelOnScreen(island.focusedName()),
            "shown": chatOnScreen
        });
        if (charge.play)
            play("swap");
    }
    Connections {
        target: BatteryService
        function onIsPluggedInChanged() {
            root.chargerCheck();
        }
        function onBatteryLevelChanged() {
            root.chargerCheck();
        }
    }

    // Now and then, while the chat sits idle on screen, BMO lets one go on his own: at most once an hour; never with
    // the chat off screen (still loaded), where nobody would see why he made a sound
    property real lastFart: Date.now()
    Timer {
        interval: 60000
        repeat: true
        running: !!root.chat && root.chatOnScreen
        onTriggered: if (Date.now() - root.lastFart > 3600000 && Math.random() < 0.05 && root.chat?.idle()) {
            root.lastFart = Date.now();
            root.chat.play("fart");
        }
    }

    // The chat in the Island's slot
    Component {
        id: islandSheet
        Loader {
            // the Island calls this once it gave the sheet the keyboard
            function focusFace() {
                item?.focusFace();
            }
            focus: true
            source: root.chatUrl
            onLoaded: root.chatInIsland(item)
        }
    }

    // The window: a regular niri window, resized and moved like any other; closing it ends it
    LazyLoader {
        active: root.windowOpen
        // DMS's own window: your transparency and blur settings apply to it
        DFloatingWindow {
            title: "heyBMO"
            // the settings' wide page needs it; the chat stretches
            implicitWidth: 960
            implicitHeight: 640
            visible: true
            onVisibleChanged: if (!visible)
                root.windowOpen = false
            Loader {
                anchors.fill: parent
                focus: true
                source: root.chatFile()
                onLoaded: root.chatInWindow(item)
            }
        }
    }

    // DMS's weather and calendar for BMO's weather and agenda tools (mcp/src/tools/dms-data.ts). DMS fetches the weather
    // only while someone holds it (WeatherService.addRef): BMO holds it 20 min after a question, then gives it back.
    property bool holdsWeather: false
    Timer {
        id: weatherHold
        interval: 20 * 60000
        onTriggered: {
            if (root.holdsWeather)
                WeatherService.removeRef();
            root.holdsWeather = false;
        }
    }
    function weatherJson() {
        if (!SettingsData.weatherEnabled)
            return JSON.stringify({
                "state": "off"
            });
        if (!holdsWeather) {
            // nobody held it: what DMS has may be old, so it fetches again
            const fresh = WeatherService.refCount > 0 && WeatherService.weather.available;
            holdsWeather = true;
            WeatherService.addRef();
            if (!fresh)
                WeatherService.forceRefresh();
            weatherHold.restart();
            if (!fresh)
                return JSON.stringify({
                    "state": "loading"
                });
        }
        weatherHold.restart();
        const w = WeatherService.weather;
        if (!w.available || w.loading)
            return JSON.stringify({
                "state": "loading",
                "error": WeatherService.lastFetchError
            });
        const days = (w.forecast || []).slice(0, 4).map(d => ({
                    "rawDate": d.rawDate,
                    "wCode": d.wCode,
                    "condition": WeatherService.getWeatherCondition(d.wCode),
                    "tempMin": d.tempMin,
                    "tempMax": d.tempMax,
                    "tempMinF": d.tempMinF,
                    "tempMaxF": d.tempMaxF,
                    "precipitationProbability": d.precipitationProbability
                }));
        return JSON.stringify({
            "state": "ok",
            "fahrenheit": !!SettingsData.useFahrenheit,
            "w": {
                "city": w.city,
                "country": w.country,
                "temp": w.temp,
                "tempF": w.tempF,
                "feelsLike": w.feelsLike,
                "feelsLikeF": w.feelsLikeF,
                "wCode": w.wCode,
                "condition": WeatherService.getWeatherCondition(w.wCode),
                "humidity": w.humidity,
                "wind": w.wind,
                "precipitationProbability": w.precipitationProbability,
                "isDay": w.isDay,
                "sunrise": w.sunrise,
                "sunset": w.sunset,
                "forecast": days
            }
        });
    }
    // the calendar range BMO asked for last, when, and whether DMS's events changed since
    property string agendaRange: ""
    property real agendaAt: 0
    property bool agendaFresh: false
    Connections {
        target: CalendarService
        function onEventsByDateChanged() {
            root.agendaFresh = true;
        }
    }
    function agendaJson(days) {
        const n = Math.max(1, Math.min(14, days > 0 ? days : 2));
        if (CalendarService.dankNeedsLaunch) {
            if (!CalendarService.dankBinaryExists)
                return JSON.stringify({
                    "state": "none"
                });
            // as DMS's calendar card does: DankCalendar in the background, no window
            CalendarService.launchDankCalendar();
            return JSON.stringify({
                "state": "loading",
                "why": "starting DankCalendar"
            });
        }
        if (CalendarService.activeBackend === "none")
            return JSON.stringify({
                "state": "none"
            });
        if (CalendarService.isDankActive && !CalendarService.dankConnected)
            return JSON.stringify({
                "state": "loading",
                "why": "DankCalendar is starting"
            });
        const start = new Date();
        start.setHours(0, 0, 0, 0);
        const range = Qt.formatDate(start, "yyyy-MM-dd") + "+" + n;
        // a new range, or one older than a minute: loaded again; ready once DMS's events change, or after 3 s
        if (range !== agendaRange || Date.now() - agendaAt > 60000) {
            agendaRange = range;
            agendaAt = Date.now();
            agendaFresh = false;
            const end = new Date(start);
            end.setDate(end.getDate() + n);
            CalendarService.loadEvents(start, end);
            return JSON.stringify({
                "state": "loading"
            });
        }
        if ((!agendaFresh && Date.now() - agendaAt < 3000) || CalendarService.isLoading)
            return JSON.stringify({
                "state": "loading"
            });
        const out = [];
        for (let i = 0; i < n; i++) {
            const d = new Date(start);
            d.setDate(d.getDate() + i);
            out.push({
                "date": Qt.formatDate(d, "yyyy-MM-dd"),
                "events": CalendarService.getEventsForDate(d).map(e => ({
                            "title": e.title || "",
                            "allDay": !!e.allDay,
                            "start": e.allDay || !e.start ? "" : Qt.formatTime(e.start, "HH:mm"),
                            "end": e.allDay || !e.end ? "" : Qt.formatTime(e.end, "HH:mm"),
                            "location": e.location || "",
                            "calendar": e.calendar || "",
                            "task": e.completed !== undefined,
                            "done": !!e.completed
                        }))
            });
        }
        return JSON.stringify({
            "state": "ok",
            "backend": CalendarService.activeBackend,
            "days": out
        });
    }

    IpcHandler {
        target: "heybmo"

        // dms ipc call heybmo weather: DMS's weather as JSON for BMO's weather tool ({state: ok|loading|off})
        function weather(): string {
            return root.weatherJson();
        }
        // dms ipc call heybmo agenda <days>: DMS's calendar from today, as JSON for BMO's agenda tool ({state:
        // ok|loading|none}); starts DankCalendar in the background when it is DMS's calendar and not running
        function agenda(days: int): string {
            return root.agendaJson(days);
        }

        // dms ipc call heybmo toggle
        function toggle(): string {
            return root.toggle();
        }
        // dms ipc call heybmo window: Bmo in his own window
        function window(): string {
            return root.detach();
        }
        // dms ipc call heybmo island: from his window back to the Island
        function island(): string {
            return root.attach();
        }
        function show(): string {
            return root.show();
        }
        // dms ipc call heybmo listen: a press starts talking to BMO, the next one sends it (Settings › General ›
        // Shortcuts › Talk to BMO); dictate: the same, pasted where the cursor is (Dictate anywhere)
        function listen(): string {
            return voiceKeys.press("bmo");
        }
        function dictate(): string {
            return voiceKeys.press("cursor");
        }
        function hide(): string {
            return root.hide();
        }
        // dms ipc call heybmo swap: the battery swap scene, to test it on a PC with no battery
        function swap(): string {
            return root.play("swap");
        }
        // dms ipc call heybmo fart
        function fart(): string {
            return root.play("fart");
        }
        // dms ipc call heybmo hey: the hey face (it comes by itself after a greeting, in Spider-Verse)
        function hey(): string {
            return root.play("hey");
        }
        // dms ipc call heybmo rizz: the rizz face and its line (it comes by itself now and then: daemon/src/rizz.ts)
        function rizz(): string {
            return root.play("rizz");
        }
        // dms ipc call heybmo sing jingle-bells|we-wish-you|random: he sings it (the daemon plays its take)
        function sing(song: string): string {
            return root.play("sing:" + song);
        }
        // dms ipc call heybmo sweater / sweaterOff: the winter sweater's scenes, put on and taken off (they come by
        // themselves once a winter: Wardrobe.qml)
        function sweater(): string {
            return root.play("sweater");
        }
        function sweaterOff(): string {
            return root.play("sweaterOff");
        }
        // dms ipc call heybmo fall back|belly|side|roll|head|dizzy|sit: knocks him over, to test the falls
        function fall(kind: string): string {
            return root.play("fall:" + kind);
        }
        // dms ipc call heybmo timeline: the open chat's timeline as JSON (for tests: steps, the one on screen,
        // where to right-click a step and where Delete exchange is once its menu is open)
        function timeline(): string {
            return root.chat ? JSON.stringify(root.chat.timelineState()) : "not open";
        }
        // dms ipc call heybmo select <i>: shows exchange i; stepmenu <i>: opens its step's menu, as a right click
        function select(i: int): string {
            if (!root.chat)
                return "not open";
            root.chat.selectExchange(i);
            return "selected " + i;
        }
        function stepmenu(i: int): string {
            return !root.chat ? "not open" : root.chat.exchangeMenuOf(i) ? "menu " + i : "no step " + i;
        }
        // dms ipc call heybmo skate kickflip|random|combo|bail, or a list (kickflip,manual): his skateboard;
        // ":bail" after a trick makes it fail, ":clean" lands them all (else one in six fails)
        function skate(tricks: string): string {
            return root.play("skate:" + tricks);
        }
        // dms ipc call heybmo move frontflip, or frontflip:5: a named move, done that many times in a row (at most 5)
        function move(spec: string): string {
            return root.play("move:" + spec);
        }
        // dms ipc call heybmo mini state | react:notify|music|reminder|reply | think:on|off | sleep:on|off|auto |
        // standby | hover:on|off | seen | snap:<dir> | style:smooth|pixel | island:on|off | side:left|right |
        // screens:all|active | pick:x,y[,1]|off | drop:x,y[,screen] (his window opens there): BMO in the bar and the
        // dms ipc call heybmo briefs: what the automatic briefs see (for tests), as JSON
        function briefs(): string {
            return JSON.stringify({
                "briefs": briefTriggers.briefs,
                "ran": briefTriggers.ran,
                "quiet": briefTriggers.quiet(),
                "locked": briefTriggers.locked
            });
        }
        // Island, for tests (his state as JSON)
        function mini(cmd: string): string {
            return root.miniCommand(cmd);
        }
        // dms ipc call heybmo dico: the voice dictionary's panel over the open chat
        function dico(): string {
            if (!root.chat)
                return "not open";
            root.chat.openDictionary();
            return "dictionary";
        }
        // dms ipc call heybmo setup [step]: BMO's first run over the open chat as a dry run, nothing sent or installed
        // (hello, voice, dictation, brain, local, list, done)
        function setup(step: string): string {
            if (!root.chat)
                return "not open";
            root.chat.previewSetup(step);
            return "setup " + (step || "hello") + " (dry run)";
        }
        // dms ipc call heybmo music: what plays as BMO sees it (music or video, the tempo, his beat against the
        // player's), as JSON
        function music(): string {
            return root.chat ? JSON.stringify(root.chat.musicState()) : "not open";
        }
        // dms ipc call heybmo openSettings voice: the settings page at a section, in the open chat's place
        function openSettings(section: string): string {
            if (!root.chat)
                return "not open";
            root.chat.openSettings(section);
            return "settings " + root.chat.settingsSection;
        }
        // dms ipc call heybmo getSettings: the settings BMO may change, their values and choices, as JSON (his
        // bmo_settings tool reads it); setSetting <key> <value> changes one (the tool asks the user first)
        function getSettings(): string {
            return JSON.stringify(Entries.choicesOf(settings));
        }
        function setSetting(key: string, value: string): string {
            const v = Entries.choiceValue(key, value);
            if (v === undefined)
                return "refused: " + key + " cannot be " + value;
            settings.save(key, v);
            return "ok";
        }
        // setModel <provider> <model>: the brain's model, in Settings › Brain as the chat's menu sets it (bmo_settings,
        // after its card; the open chat then tells the daemon)
        function setModel(provider: string, model: string): string {
            if (!/^[a-z]{1,30}$/.test(provider) || !/^\S{1,200}$/.test(model))
                return "refused: " + provider + "/" + model;
            settings.setModel(provider, model);
            return "ok";
        }
        // dms ipc call heybmo paintMs: how long the open sheet's BMO took to draw his last frame, in ms (the winter
        // sweater's cost on a machine)
        function paintMs(): string {
            return root.chat ? String(root.chat.paintMs()) : "not open";
        }
        // dms ipc call heybmo snap /path.png: saves the open sheet as an image (a screenshot would
        // put its own notice in the Island and push Bmo out)
        function snap(path: string): string {
            if (!root.chat)
                return "not open";
            root.chat.grabToImage(r => r.saveToFile(path));
            return "saving " + path;
        }
    }
}
