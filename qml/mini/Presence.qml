import QtQuick
import Quickshell
import Quickshell.Io
import Quickshell.Services.Mpris
import Quickshell.Services.Notifications
import qs.Common
import qs.Services
import "../music/media.mjs" as Media
import "mini.mjs" as Mini

// BMO in the bar and the closed Island: the one state all his faces show. Awake for a while after an event
// (Settings › Bar & Island › Standby after, 10 s by default), then the backlight goes off (standby); asleep by the
// sleep rule; the face of a reaction for a moment, a move for every face to play, and the sign in the corner (a
// reply ready, a reminder, thinking, music, Zz). It follows DMS's notifications, the player and the daemon's turns
// only while one of his faces is shown somewhere (faces): with none, nothing is listened to and nothing runs, but
// the daemon's line, kept for his voice (voiceWatched).
Item {
    id: presence

    // the plugin's settings (Store) and whether the chat is on screen (the Island or the window): a reply that
    // ends there is seen
    property var settings: null
    property bool chatShown: false
    // his faces shown (MiniBmo: bar widgets, the Island's) and how many the pointer is on
    property var faces: []
    property int hovers: 0
    // his voice heard with no face shown too: his pill shows him speaking in the closed Island (Voice not Off)
    property bool voiceWatched: false
    readonly property bool used: faces.length > 0

    // lit by an event, for the standby's delay (he greets you when he appears)
    property bool awake: true
    // the face of the last reaction while lit (Mini.FACES), then idle
    property string face: "idle"
    property bool thinking: false
    // he speaks aloud now (the daemon's speaking event), and the sentences' mouths not over yet, for a face that
    // shows after they came (his pill)
    property bool speaking: false
    property var mouths: []
    property bool replyReady: false
    property bool reminder: false
    // the thinking dots, 1 to 3
    property int dots: 3
    // tests only (dms ipc call heybmo mini sleep:on|off|auto): -1 follows the rule, 0 awake, 1 asleep
    property int forceSleep: -1
    // the move for every face to play, and a counter so the same move twice plays twice
    property string move: ""
    property int moveSeq: 0

    readonly property bool lit: awake || thinking || hovers > 0
    readonly property string shownFace: thinking && face === "idle" ? "think" : face
    readonly property bool musicOn: music !== "never" && playing && kind === "music"
    readonly property string sign: Mini.signOf({
        "reply": replyReady,
        "reminder": reminder,
        "thinking": thinking,
        "music": musicOn,
        "asleep": asleep && !lit
    })
    readonly property string music: settings?.miniMusic ?? "start"
    readonly property var kinds: settings?.miniKinds ?? Mini.DEFAULT_KINDS

    // The sleep rule, read from DMS (night light schedule, do not disturb) at each change and at each boundary
    property int clockTick: 0
    readonly property string sleepRule: settings?.miniSleep ?? "night"
    readonly property var sleepState: ({
            "dnd": SessionData.doNotDisturb,
            "nightAuto": SessionData.nightModeAutoEnabled,
            "nightMode": SessionData.nightModeAutoMode,
            "start": [SessionData.nightModeStartHour, SessionData.nightModeStartMinute],
            "end": [SessionData.nightModeEndHour, SessionData.nightModeEndMinute],
            "isDay": DisplayService.gammaIsDay
        })
    readonly property bool asleep: forceSleep >= 0 ? forceSleep === 1 : clockTick >= 0 && Mini.asleep(sleepRule, new Date(), sleepState)

    // an event: he lights up and the standby's delay starts again
    function wake() {
        awake = true;
        standby.restart();
    }
    // a reaction of Mini.REACTIONS: his face for a moment and a move
    function react(kind) {
        const r = Mini.REACTIONS[kind];
        if (!r)
            return;
        face = r.face;
        play(r.move);
        revert.interval = r.hold;
        revert.restart();
        wake();
    }
    function play(name) {
        move = name;
        moveSeq++;
    }
    // you looked: the reply and the reminder are seen
    function seen() {
        replyReady = false;
        reminder = false;
        replyGone.stop();
    }
    onChatShownChanged: if (chatShown)
        replyReady = false
    onHoversChanged: if (hovers === 0)
        standby.restart()
    else
        awake = true

    Timer {
        id: standby
        interval: presence.settings?.miniStandby ?? 10000
        running: true
        onTriggered: if (presence.hovers === 0)
            presence.awake = false
    }
    Timer {
        id: revert
        onTriggered: presence.face = "idle"
    }
    // the next boundary of a schedule by the clock (none for do not disturb or the sun's position)
    function schedule() {
        const ms = Mini.nextChange(sleepRule, new Date(), sleepState);
        boundary.stop();
        if (used && ms > 0) {
            boundary.interval = ms;
            boundary.start();
        }
    }
    Timer {
        id: boundary
        onTriggered: {
            presence.clockTick++;
            presence.schedule();
        }
    }
    onSleepRuleChanged: schedule()
    onSleepStateChanged: schedule()
    onAsleepChanged: if (!asleep)
        wake()

    // Notifications: the new ones DMS showed (popups: do not disturb keeps him still too), of the kinds checked
    property real lastNotif: -1
    function newestNotif() {
        let id = 0;
        for (const w of NotificationService.allWrappers)
            id = Math.max(id, w?.notification?.id ?? 0);
        return id;
    }
    function notified(n) {
        if (!Mini.reacts(n, kinds))
            return;
        const isReminder = Mini.kindOf(n) === "reminder";
        if (asleep && !lit && !isReminder && !n.urgent)
            return;
        if (isReminder)
            reminder = true;
        react(isReminder ? "reminder" : "notify");
    }
    onUsedChanged: {
        schedule();
        if (!used)
            return;
        // a boundary may have passed with no face and no timer: read the clock again
        clockTick++;
        lastNotif = newestNotif();
        reach();
        wake();
    }
    Connections {
        target: NotificationService
        enabled: presence.used
        function onAllWrappersChanged() {
            const before = presence.lastNotif;
            for (const w of NotificationService.allWrappers) {
                const id = w?.notification?.id ?? 0;
                if (id <= before)
                    continue;
                presence.lastNotif = Math.max(presence.lastNotif, id);
                const urgent = w.urgency === NotificationUrgency.Critical;
                if (!w.popup && !urgent)
                    continue;
                presence.notified({
                    "app": w.appName,
                    "entry": w.desktopEntry,
                    "category": w.notification?.hints.category ?? "",
                    "summary": w.summary,
                    "urgent": urgent
                });
            }
        }
    }

    // The music: a new song lights him up, happy, nodding for its first 5 s (or the whole song); its note stays
    readonly property MprisPlayer player: used && music !== "never" ? MprisController.activePlayer : null
    readonly property bool playing: !!player && player.isPlaying
    readonly property string kind: player ? Media.mediaKind({
        "identity": player.identity,
        "desktopEntry": player.desktopEntry,
        "dbusName": player.dbusName,
        "url": String(player.metadata["xesam:url"] ?? ""),
        "trackId": String(player.metadata["mpris:trackid"] ?? ""),
        "title": player.trackTitle,
        "artist": player.trackArtist,
        "album": player.trackAlbum,
        "artW": 0,
        "artH": 0
    }).kind : ""
    readonly property string song: musicOn ? player.trackTitle + "\n" + player.trackArtist : ""
    property int nods: 0
    onSongChanged: {
        nod.stop();
        if (!song || (asleep && !lit))
            return;
        react("music");
        nods = 0;
        nod.restart();
    }
    Timer {
        id: nod
        interval: 500
        repeat: true
        running: false
        onTriggered: {
            if (!presence.musicOn || (presence.music === "start" && presence.nods >= 9)) {
                stop();
                return;
            }
            presence.play(presence.nods % 2 ? "nodR" : "nodL");
            presence.nods++;
            presence.wake();
        }
    }
    onMusicOnChanged: if (musicOn && music === "track" && !nod.running && song)
        nod.restart()

    // his voice, for every face: a sentence's mouth (MiniFace.speak), and its end
    signal spoke(real at, var shapes, real len, string mood)
    signal hushed
    // the weather tool just answered (the daemon's weather event: code, wind, day, temp): the Island shows it
    signal weatherRead(var ev)

    // The daemon's turns, on its socket: a turn starts (he thinks, lit), it ends (a reply ready, if the chat is
    // not on screen), and his voice (lit while he talks). Only a few lines are read: the reply's text is never parsed
    function heard(line) {
        const said = Mini.voiced(line);
        if (said === "on") {
            speaking = true;
            return;
        }
        if (said === "hush") {
            speaking = false;
            mouths = [];
            hushed();
            return;
        }
        if (said) {
            wake();
            mouths = mouths.filter(m => m.at + m.len > Date.now()).concat([said]);
            spoke(said.at, said.shapes, said.len, said.mood);
            return;
        }
        if (line.startsWith('{"type":"weather"')) {
            try {
                weatherRead(JSON.parse(line));
            } catch (e) {} // a cut line: no sign
        } else if (line.startsWith('{"type":"history"')) {
            const i = line.lastIndexOf('"busy":');
            thinking = i > 0 && line.startsWith("true", i + 7);
        } else if (line.startsWith('{"type":"user"')) {
            thinking = true;
            wake();
        } else if (line.startsWith('{"type":"done"') || line.startsWith('{"type":"error"')) {
            thinking = false;
            if (chatShown)
                return;
            replyReady = true;
            react("reply");
            if (settings?.miniReply === "30s")
                replyGone.restart();
        }
    }
    onThinkingChanged: {
        dots = 3;
        if (!thinking)
            wake();
    }
    Timer {
        id: replyGone
        interval: 30000
        onTriggered: presence.replyReady = false
    }
    Timer {
        interval: 600
        repeat: true
        running: presence.thinking && presence.used
        onTriggered: presence.dots = presence.dots % 3 + 1
    }
    // he stops talking (his pill): any line of the socket may ask it
    function hush() {
        if (link.connected && speaking) {
            link.write('{"type":"hush"}\n');
            link.flush();
        }
    }
    // Connects when a face shows and when the chat opens (which starts the daemon); never polls: a
    // daemon that quits (idle) is reached again at the next opening
    function reach() {
        if (!(used || voiceWatched) || link.connected)
            return;
        retry.tries = 0;
        retry.restart();
        link.connected = true;
    }
    Socket {
        id: link
        path: (Quickshell.env("XDG_RUNTIME_DIR") || "/tmp") + "/heybmo.sock"
        parser: SplitParser {
            onRead: line => presence.heard(line)
        }
        onConnectedChanged: {
            if (connected) {
                // only the turns and the voice: no history, no config
                write('{"type":"hello","history":"none","topics":["history","user","done","error","speaking","mouth","weather"]}\n');
                flush();
                return retry.stop();
            }
            presence.thinking = false;
            presence.speaking = false;
        }
    }
    Timer {
        id: retry
        property int tries: 0
        interval: 500
        repeat: true
        onTriggered: {
            if (link.connected || ++tries > 20) {
                stop();
                return;
            }
            link.connected = false;
            link.connected = true;
        }
    }
}
