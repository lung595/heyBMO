pragma ComponentBehavior: Bound

import QtQuick
import qs.Common
import qs.Services
import "../face/weather.mjs" as Weather
import "exchanges.mjs" as Exchanges
import "../music"
import "../settings"
import "../install"

// The chat in the open Island (or in BMO's own window): Bmo on the left in a box of his own, on the right the
// timeline of the exchanges, the reply on his green screen and the live cards, and the composer at the foot.
// The state lives in Client (the daemon's socket); the views only read it and call it. This file wires them,
// and is what the plugin loads: its properties and signals are the plugin's settings and requests.
FocusScope {
    id: chat

    focus: true

    // The Island's controller, told the size of the sheet; null in the window
    property var controller: null
    // In its own window (detached) rather than the Island; the buttons ask the plugin to swap
    property bool windowed: false
    signal detachRequested
    signal attachRequested
    // Bmo asked to change his look (bmo_act's look): the plugin writes Settings › Motion
    signal lookRequested(string look)
    // the strip's language button (and /lang): the plugin writes Settings › Dictation language, which comes back
    // in lang; /lang's reply language and /voice write Settings › Reply language and Voice the same way
    signal langRequested(string lang)
    signal chatLangRequested(string lang)
    signal voiceRequested(string voice)
    property alias lang: daemon.lang
    // Settings › Hearing engine, passed on to the daemon
    property alias dictationEngine: daemon.dictationEngine
    // Settings › Reply language, passed on to the daemon
    property alias chatLang: daemon.chatLang
    // Settings › Model: the provider and model a new daemon starts with; picking one in the menu writes it
    signal modelRequested(string provider, string id)
    property alias defaultProvider: daemon.defaultProvider
    property alias defaultModel: daemon.defaultModel
    // Settings › Motion, passed on to the face
    property alias poseRate: box.poseRate
    property alias comic: box.comic
    // Settings › Voice; the strip's speaker asks the plugin to turn it off or back on
    property alias voice: daemon.voice
    property alias voiceEngine: daemon.voiceEngine
    property alias expressiveVoice: daemon.expressiveVoice
    property alias speakLang: daemon.speakLang
    // Settings › General › Sleep after
    property alias sleepAfter: daemon.sleepAfter
    signal voiceToggled
    // the exchange on screen, kept by the plugin while BMO moves between the Island and the window
    property alias selectedAt: daemon.selectedAt
    // BMO shows (the Island open, or his window): the music is looked at only then
    property bool shown: false
    // someone can see him: not with the screen locked or off, nor under a fullscreen app on the Island's screen (the
    // Island is in the top layer, which a fullscreen window covers); his face stops until then
    readonly property bool seen: !SessionService.locked && !IdleService.isShellLocked && !IdleService.monitorsOff && (chat.windowed || !CompositorService.fullscreenToplevelOnScreen(Screen.name))
    // Settings › Dance to music, and Dance while thinking ("off", "busy": the dance on the spot, "new": the
    // music's dance at a fixed tempo)
    property bool danceMusic: true
    // Settings › Appearance › Weather scenes: he acts the weather out when the weather tool reads it
    property bool weatherScenes: true
    property alias thinkDance: box.thinkDance
    // on AC (or no battery): he may listen to a new song to learn its tempo, and dances at the full frame rate
    property bool onAC: true
    // the plugin's settings, for the settings page that opens in the chat's place (⚙, /settings, Open settings)
    property Store store: null
    // his winter sweater (the plugin's Wardrobe): worn or not, and the scene due when he next shows
    property var wardrobe: null
    property bool settingsOpen: false
    property string settingsSection: "general"

    readonly property int sheetWidth: 720
    readonly property int sheetHeight: 528
    implicitWidth: sheetWidth
    implicitHeight: sheetHeight
    // an open card makes the Island taller by what it needs beyond the strip it had, so the reply keeps its height;
    // the Island caps it to the screen (then the strip scrolls). The window keeps its size and scrolls.
    readonly property int islandHeight: {
        if (windowed || !cards.visible || settingsOpen)
            return sheetHeight;
        // the screen's room at the usual height (as in the screen's room, with sheetHeight for height)
        const room = sheetHeight - 52 - composer.height - screen.y - rightColumn.spacing, free = room - Math.min(room - 44, screen.textHeight + 36);
        return sheetHeight + Math.max(0, Math.ceil(cards.need - free));
    }
    onIslandHeightChanged: controller?.setDestinationContentHeight("powermenu", islandHeight)
    readonly property bool muted: AudioService.source?.audio?.muted ?? false

    // a scene, or a gag: fart, hey, rizz, skate:<tricks> (as `dms ipc call heybmo skate` takes them),
    // move:<name>:<times>, sing:<song> (the daemon plays it)
    function play(name) {
        if (name.startsWith("sing"))
            daemon.sing(name.split(":")[1]);
        else if (name === "fart" || name === "hey" || name === "rizz" || name === "sweater" || name === "sweaterOff")
            doAct(name, "");
        else if (name.startsWith("skate"))
            doAct("skate", "", null, {
                "words": name.slice(6)
            });
        else if (name.startsWith("move:"))
            doAct(name.split(":")[1], "", null, null, +name.split(":")[2] || 1);
        else if (name.startsWith("fall"))
            box.face.fall(1, 0, name.split(":")[1]);
        else
            box.face.play(name);
    }
    // The weather tool read DMS's weather: its scene on his face, unless turned off, in Do Not Disturb or where
    // nobody sees him (a fullscreen app over the Island)
    function weatherAct(code, wind, day) {
        const scene = Weather.sceneFor(code, wind, day);
        if (!scene || !weatherScenes || SessionData.doNotDisturb || !seen)
            return;
        box.face.weatherScene = scene;
        doAct("weather", "");
        // the reply's words wait for the scene, 4.2 s at most (guarded: a running shell may keep an older ReplyScreen)
        if (typeof screen.hold === "function")
            screen.hold(Math.min(4200, box.face.realAt(box.face.actLen) * 1000));
    }
    // skate: the tricks asked for; times: a named move in a row (Face.doAct)
    function doAct(move, mood, keys, skate, times) {
        // the rizz gag asked for (bmo_act, the IPC): its line in the reply's language; the daemon's own brings its line
        if (move === "rizz" && !keys) {
            rizz(chatLang === "en" ? "Feeling needy, huh?" : "T'es en manque hein !", "Feeling needy, huh?");
            return;
        }
        box.face.doAct(move, mood, keys, skate, times);
        // the gags speak: hey as the hey face opens its mouth, a word after the fart
        if (box.face.act === "hey")
            box.sayLater("Hey!", 1150, false);
        else if (box.face.act === "fart")
            box.sayLater(box.pick(box.fartLines), 2300);
        else
        // the sweater on, he says it (assets/voice/warm.wav): his bubble in Smooth, the comic's own in Spider-Verse
        if (box.face.act === "sweater")
            box.sayLater("BMO is so warm!", 2000, !box.comic);
    }
    // the sweater's scene due (Wardrobe): played once he shows and is free, a moment after the Island opens
    readonly property string wardrobeDue: shown && !settingsOpen ? (wardrobe?.due ?? "") : ""
    onWardrobeDueChanged: if (wardrobeDue)
        wardrobeWait.restart()
    Timer {
        id: wardrobeWait
        interval: 900
        onTriggered: {
            const due = chat.wardrobeDue, f = box.face;
            if (!due)
                return;
            if (f.scene !== "" || (f.act !== "" && f.actX() < f.actLen)) {
                restart();
                return;
            }
            chat.wardrobe.played();
            chat.doAct(due, "");
        }
    }
    // the rizz gag: his face, his line in his bubble (in Spider-Verse the comic draws its own) and what he says
    function rizz(line, said) {
        box.face.rizzLine = line;
        box.face.doAct("rizz", "");
        box.sayLater(line, 700, !box.comic, said);
    }
    // the timeline for `dms ipc call heybmo timeline`: what it holds, and where to click (global points) on a
    // step or on the menu's Delete exchange
    function timelineState() {
        const pt = p => p ? [Math.round(p.x), Math.round(p.y)] : null;
        return {
            "count": daemon.exchanges.length,
            "selected": daemon.selected,
            "selectedAt": daemon.selectedAt,
            "busy": daemon.busy,
            "asks": daemon.exchanges.map(e => e.ask),
            "starts": daemon.exchanges.map((e, i) => Exchanges.startsConversation(daemon.exchanges, i)),
            "steps": daemon.exchanges.map((e, i) => pt(header.timeline.pointOf(i))),
            "menu": exchangeMenu?.open ?? false,
            "deletePoint": exchangeMenu?.open ? pt(exchangeMenu.deletePoint()) : null
        };
    }
    // a step's menu, under the step (a right click on the timeline)
    function openExchangeMenu(at, anchor) {
        const p = anchor.mapToItem(chat, anchor.width / 2, anchor.height + 6);
        closeMenus();
        const m = openMenu(exchangeMenuL) as ExchangeMenu;
        m.at = at;
        m.x = Math.max(8, Math.min(chat.width - m.width - 8, p.x - m.width / 2));
        m.y = p.y;
    }
    // the voice dictionary's panel, its field ready (the "/dico" command, the mic menu, the IPC's dico)
    function openDictionary() {
        closeMenus();
        (openMenu(dictMenuL) as DictionaryMenu).focusField();
    }
    // the plugin's remembered exchange (after a move between the Island and the window, or a DMS restart)
    function showAt(at) {
        daemon.showAt(at);
    }
    // for the IPC's tests: show exchange i, or open its step's menu as a right click does
    function selectExchange(i) {
        daemon.select(i);
    }
    function exchangeMenuOf(i) {
        const cell = header.timeline.cellOf(i);
        if (cell)
            openExchangeMenu(daemon.exchanges[i].at, cell);
        return !!cell;
    }
    // the music as BMO follows it (the IPC's music)
    // how long his last frame took to draw, in ms (dms ipc call heybmo paintMs)
    function paintMs() {
        return box.face.paintMs;
    }
    function musicState() {
        return music.report();
    }
    // nothing going on: no reply, no scene or move, nobody typing or talking
    function idle() {
        return !daemon.busy && !daemon.listening && !daemon.listenAsked && !composer.text && !box.face.scene && box.face.actX() >= box.face.actLen;
    }
    // a slash command picked in the composer's menu (slash.mjs): the field empties, then it runs
    function runCommand(command, setting, value) {
        composer.setText("");
        if (command === "clear") {
            // the pasted pictures' files go with the history
            composer.images = [];
            daemon.clear();
        } else if (command === "new")
            daemon.newConversation();
        else if (command === "model")
            openMenu(modelMenuL);
        else if (command === "export")
            daemon.exportChat();
        else if (command === "dico")
            openDictionary();
        else if (command === "settings")
            openSettings();
        else if (command === "brief")
            // the daemon knows the presets (Settings › Briefs): "/brief" runs the first
            daemon.send("/brief", [], false, "", false);
        else if (setting === "chatLang")
            chatLangRequested(value);
        else if (setting === "bothLangs") {
            chatLangRequested(value);
            langRequested(value);
        } else if (setting === "voiceLang")
            langRequested(value);
        else if (setting === "voice")
            voiceRequested(value);
        else if (setting === "motion")
            lookRequested(value);
    }
    // the settings in the chat's place, at a section (Brain from the model menu); × or Esc come back
    function openSettings(section) {
        closeMenus();
        settingsSection = section || "general";
        if (settingsOpen)
            (settingsView.item as SettingsPage)?.open(settingsSection);
        settingsOpen = true;
    }
    function closeSettings() {
        settingsOpen = false;
        composer.focusInput();
    }
    // Ask BMO, when the settings' search found nothing: the words go to him, marked as the search's (his prompt)
    function askAboutSettings(words) {
        closeSettings();
        composer.setText("Settings: " + words);
        composer.sendField();
    }
    // The Island calls this (through the plugin's loader) when it gives the sheet the keyboard;
    // the sheet also takes it itself once open, since the Island may focus only its own wrapper
    function focusFace() {
        if (settingsOpen)
            (settingsView.item as SettingsPage)?.forceActiveFocus();
        else
            composer.focusInput();
    }
    // Space is the key to talk, heard by the text field: a click that hands the keyboard to a button, a slider or
    // a card gives it back at once, else Space would press that control (a card opening and closing while held).
    // A real text field keeps it (the Wi-Fi password), and so does an open menu
    // A card clicked last stays Space's tap: a tap opens or closes it, a hold still talks (Composer)
    function keepKeys() {
        const f = chat.Window.activeFocusItem;
        if (!f || "cursorPosition" in f || composer.menuOpen || settingsOpen)
            return;
        let card = null;
        for (let p = f; p; p = p.parent) {
            if (!card && "toggle" in p && "full" in p)
                card = p;
            if (p === chat) {
                composer.spaceTap = card;
                composer.focusInput();
                return;
            }
        }
    }
    Connections {
        target: chat.Window.window
        function onActiveFocusItemChanged() {
            Qt.callLater(chat.keepKeys);
        }
    }

    // The plugin hands the controller over once the chat is loaded, after onCompleted
    onControllerChanged: {
        controller?.setPowerMenuContentWidth(sheetWidth);
        controller?.setDestinationContentHeight("powermenu", islandHeight);
        controller?.markVisualsReady("powermenu");
    }
    Connections {
        target: daemon
        function onExported(count, error) {
            if (error)
                ToastService.showError(error);
            else
                ToastService.showInfo("Copied " + count + " messages");
        }
    }
    // the weather the weather tool read, acted out. Not an onWeatherRead on Client: after a plugin update in a
    // running shell, Qt keeps the old Client type and the chat would not load for a handler it lacks
    Connections {
        target: daemon
        ignoreUnknownSignals: true
        function onWeatherRead(code, wind, day) {
            chat.weatherAct(code, wind, day);
        }
    }
    // a click on him stops what he sings or says (a reply, a text read aloud)
    Connections {
        target: box.face
        function onStopRequested() {
            daemon.hush();
        }
        // another act cut the weather scene: its held words show at once
        function onActChanged() {
            if (box.face.act !== "weather" && typeof screen.hold === "function")
                screen.hold(0);
        }
    }
    Connections {
        target: chat.controller
        function onExpandedChanged() {
            if (chat.controller.expanded)
                Qt.callLater(chat.focusFace);
        }
    }
    Component.onCompleted: Qt.callLater(focusFace)
    Component.onDestruction: controller?.setVisualsReady("powermenu", false)

    Client {
        id: daemon
        comic: chat.comic
        chatOpen: chat.shown
        onHeard: text => composer.addHeard(text)
        onActed: (move, mood, keys, tricks, times) => chat.doAct(move, mood, keys, {
                "tricks": tricks
            }, times)
        onRechargeRequested: chat.play("swap")
        onHeyRequested: chat.doAct("hey", "")
        onRizzRequested: (line, said) => chat.rizz(line, said)
        onLookRequested: look => chat.lookRequested(look)
        onSpoke: talkHold.restart()
        onMouth: (at, shapes, len, mood) => box.face.speak(at, shapes, len, mood)
        onSang: song => box.face.sing(song.at, song)
        // stopped (a click, Escape): the face stops too, with Voice Off as well
        onSingingChanged: {
            if (!singing)
                box.face.hush();
        }
        onSpeakingChanged: if (!speaking)
            box.face.hush()
    }
    // the installer's line: BMO's first run, the offers, what installs (qml/install/)
    InstallLink {
        id: installs
    }
    // the first run: its state, and the dry run's flag (the guide is built only while it shows)
    readonly property string setupState: installs.install?.setup?.state ?? ""
    property bool setupPreview: false
    readonly property Setup setup: guide.item as Setup
    readonly property bool setupShown: setup?.shows ?? false
    // BMO's first run as a dry run over the chat (dms ipc call heybmo setup [step]): nothing is sent or installed
    function previewSetup(step) {
        chat.setupPreview = true;
        chat.setup.preview = true;
        chat.setup.finished = step === "done";
        chat.setup.draft = {
            "state": "on",
            "step": step || "hello"
        };
    }
    // what plays: a song he dances to, a video he watches on his screen
    Music {
        id: music
        active: chat.shown && chat.danceMusic
        mayListen: chat.onAC
        client: daemon
        face: box.face
    }
    // the mouth keeps moving a moment after the last words arrived
    Timer {
        id: talkHold
        interval: 350
    }
    FontLoader {
        id: vt323
        source: "../../assets/fonts/VT323-Regular.ttf"
    }

    // what the menus blur behind them
    Item {
        id: stage
        anchors.fill: parent
        // under the settings nothing is drawn
        visible: !chat.settingsOpen

        FaceBox {
            id: box
            x: 6
            y: 6
            width: 262
            height: composer.y - y - 4
            dancing: daemon.busy || installs.running
            // his voice moves his mouth when he speaks; the words arriving do otherwise
            talking: talkHold.running && !daemon.speaking
            listening: daemon.listening
            seen: chat.seen
            sweater: chat.wardrobe?.wear ?? false
            onSaid: text => daemon.speakLine(text)
            tv: music.watching
            art: music.picture
            artPlaying: music.playing
            danceFps: chat.onAC ? 60 : 30
            onScreenClicked: what => music.control(what)
        }

        Column {
            id: rightColumn
            x: box.x + box.width + 14
            y: 20
            width: parent.width - x - 22
            height: composer.y - y - 18
            // a pending ask takes the screen back from the guide: Enter on the empty field allows it
            visible: !chat.setupShown || daemon.asks.length > 0
            spacing: cards.visible ? 10 : 16

            Header {
                id: header
                width: parent.width
                client: daemon
                windowed: chat.windowed
                onDetachRequested: chat.detachRequested()
                onAttachRequested: chat.attachRequested()
                onSettingsRequested: chat.openSettings()
                onExchangeMenuAsked: (at, anchor) => chat.openExchangeMenu(at, anchor)
            }
            ReplyScreen {
                id: screen
                width: parent.width
                client: daemon
                room: rightColumn.height - y - (cards.visible ? rightColumn.spacing : 0)
                cardsShown: cards.visible
                cardsNeed: cards.need
                recharging: !!box.face.scene
                fontFamily: vt323.name
                // a card asks while the settings show: they close, so it is seen
                onAskShown: {
                    cards.close();
                    if (chat.settingsOpen)
                        chat.closeSettings();
                }
                onSettingsRequested: chat.openSettings()
                onTextMenuAsked: (target, whole, at) => (chat.loadMenu(textMenuL) as TextMenu).openAt(target, whole, screen.mapToItem(chat, at.x, at.y), chat)
            }
            WidgetStrip {
                id: cards
                width: parent.width
                height: rightColumn.height - y
                client: daemon
            }
        }

        // what installs, under BMO
        RunMini {
            x: box.x + 12
            width: box.width - 24
            y: box.y + box.height - height - 8
            link: installs
        }
        // BMO's first run, in place of the screen and the cards (the composer works under it): built only while it
        // shows, as the chat is built again at each opening
        Loader {
            id: guide
            x: rightColumn.x
            y: 14
            width: rightColumn.width
            height: composer.y - y - 12
            active: chat.setupPreview || chat.setupState === "new" || chat.setupState === "on" || chat.setupShown
            sourceComponent: Setup {
                visible: shows && !daemon.asks.length
                link: installs
                onSettingsAsked: chat.openSettings("brain")
                onClosed: {
                    preview = false;
                    chat.setupPreview = false;
                }
            }
        }
        // a feature asked for and missing: its install offered, once
        Loader {
            x: rightColumn.x
            width: rightColumn.width
            y: composer.y - height - 12
            active: !!installs.offer && !chat.setupShown
            sourceComponent: ChatOffer {
                link: installs
                onSettingsAsked: chat.openSettings("system")
            }
        }
        // the first run skipped: Finish setup · n left
        Loader {
            x: rightColumn.x
            y: composer.y - height - 10
            active: chat.setupState === "skipped" && !installs.offer && !chat.setupShown
            sourceComponent: FinishChip {
                visible: wanted
                link: installs
            }
        }

        Composer {
            id: composer
            x: 22
            width: parent.width - 44
            y: parent.height - 14 - height
            client: daemon
            windowed: chat.windowed
            controller: chat.controller
            muted: chat.muted
            menuOpen: chat.menuOpen
            micMenuOpen: chat.micMenu?.open ?? false
            slash: slashMenu
            onModelMenuToggled: chat.toggleMenu(modelMenuL)
            onMicMenuToggled: chat.toggleMenu(micMenuL)
            onCloseMenus: chat.closeMenus()
            onLangRequested: lang => chat.langRequested(lang)
            onVoiceToggled: chat.voiceToggled()
            onSent: screen.toBottom(false)
            onBottomAsked: screen.toBottom(true)
        }
        // down to the end of the screen's text, above the composer, centred on the screen
        ScrollDown {
            replyScreen: screen
            x: rightColumn.x + (rightColumn.width - width) / 2
            y: composer.y - height - 8
        }
    }

    // a click anywhere else closes the menu
    MouseArea {
        anchors.fill: parent
        z: 99
        visible: chat.menuOpen
        acceptedButtons: Qt.LeftButton | Qt.RightButton
        onClicked: {
            chat.closeMenus();
            // the dictionary's field had the keyboard: Space talks again
            composer.focusInput();
        }
    }
    // The menus are built when they open and dropped once closed (the chat is built again at each opening): a
    // Loader each, made live by openMenu, let go when its menu has faded out
    readonly property ExchangeMenu exchangeMenu: exchangeMenuL.item as ExchangeMenu
    readonly property TextMenu textMenu: textMenuL.item as TextMenu
    readonly property ModelMenu modelMenu: modelMenuL.item as ModelMenu
    readonly property MicMenu micMenu: micMenuL.item as MicMenu
    readonly property DictionaryMenu dictMenu: dictMenuL.item as DictionaryMenu
    readonly property bool menuOpen: [exchangeMenu, textMenu, modelMenu, micMenu, dictMenu].some(m => m?.open)
    function loadMenu(loader: Loader): MenuSurface {
        loader.active = true;
        return loader.item as MenuSurface;
    }
    function openMenu(loader: Loader): MenuSurface {
        const m = loadMenu(loader);
        m.open = true;
        return m;
    }
    function toggleMenu(loader: Loader) {
        const m = loader.item as MenuSurface;
        if (m?.open)
            m.open = false;
        else
            openMenu(loader);
    }
    function closeMenus() {
        for (const m of [exchangeMenu, textMenu, modelMenu, micMenu, dictMenu])
            if (m)
                m.open = false;
    }
    component MenuLoader: Loader {
        id: ml
        z: 100
        active: false
        // closed and faded out: dropped
        readonly property MenuSurface menu: item as MenuSurface
        Connections {
            target: ml.menu
            function onVisibleChanged() {
                if (ml.menu && !ml.menu.visible)
                    Qt.callLater(() => ml.active = !!ml.menu?.visible);
            }
        }
    }
    // a step's menu (a right click on the timeline)
    MenuLoader {
        id: exchangeMenuL
        sourceComponent: ExchangeMenu {
            client: daemon
            onDeleted: {
                open = false;
                composer.focusInput();
            }
        }
    }
    // the menu of a text on the screen (a right click): Copy, Select all, Ask BMO, Read aloud
    MenuLoader {
        id: textMenuL
        sourceComponent: TextMenu {
            client: daemon
            field: composer
            replyScreen: screen
        }
    }
    MenuLoader {
        id: modelMenuL
        sourceComponent: ModelMenu {
            client: daemon
            x: composer.x + composer.card.width - 50 - width
            y: composer.y + composer.card.height - 46 - height
            onPicked: (provider, id) => {
                daemon.setConfig({
                    "provider": provider,
                    "model": id
                });
                chat.modelRequested(provider, id);
                open = false;
                composer.focusInput();
            }
            onSettingsRequested: chat.openSettings("brain")
        }
    }
    // the composer's commands, above the field, on its left edge
    SlashMenu {
        id: slashMenu
        text: composer.text
        current: ({
                "chatLang": daemon.chatLang,
                "voiceLang": daemon.lang,
                "bothLangs": daemon.chatLang === daemon.lang ? daemon.lang : "",
                "voice": daemon.voice,
                "motion": chat.comic ? "spiderverse" : "smooth"
            })
        x: composer.x
        y: composer.y - height - 8
        onRan: (command, setting, value) => chat.runCommand(command, setting, value)
        onTextAsked: text => composer.setText(text)
    }
    // above the strip, its right edge on the field's
    MenuLoader {
        id: micMenuL
        sourceComponent: MicMenu {
            muted: chat.muted
            x: composer.x + composer.width - width
            y: composer.y + composer.height - 44 - height
            onPicked: {
                open = false;
                composer.focusInput();
            }
            onDictionaryRequested: chat.openDictionary()
        }
    }
    // the voice dictionary, its left edge on the field's, like the model menu above the composer's tools
    MenuLoader {
        id: dictMenuL
        sourceComponent: DictionaryMenu {
            dictionary: daemon.dictionary
            x: composer.x
            y: composer.y + composer.card.height - 46 - height
            onEdited: change => daemon.editDictionary(change)
            onClosed: {
                open = false;
                composer.focusInput();
            }
        }
    }
    // the settings page in the chat's place: compact in the Island's sheet, wide in the window
    Loader {
        id: settingsView
        active: chat.settingsOpen
        z: 100
        width: parent.width
        height: chat.windowed ? parent.height : chat.sheetHeight
        sourceComponent: SettingsPage {
            store: chat.store
            wardrobe: chat.wardrobe
            compact: !chat.windowed
            section: chat.settingsSection
            onClosed: chat.closeSettings()
            onAskBmo: words => chat.askAboutSettings(words)
        }
        onLoaded: (item as SettingsPage).forceActiveFocus()
    }
}
