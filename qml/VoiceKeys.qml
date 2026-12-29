pragma ComponentBehavior: Bound

import QtQuick
import qs.Common
import qs.Services
import qs.Widgets
import qs.DCommon.Widgets as DCommon
import "link"
import "mini"

// The voice keys (Settings › General › Shortcuts): `dms ipc call heybmo listen` talks to BMO, `dms ipc call heybmo
// dictate` pastes your words where the cursor is. niri's binds fire on press only: a press starts, the next one
// sends. The daemon records and delivers (daemon/src/dictation.ts); this shows each in the Island as a live activity
// of its own (DMS 2.2's IslandActivityService): BMO's in the primary container with his face icon, the dictation's in
// the tertiary one with a keyboard mic, so you see at a glance which one listens. Without that service (DMS 2.1) the
// keys still work, unseen. The daemon's line is open only from a press to the end of its round: an open line would
// start the daemon again each time it quits when idle.
Item {
    id: keys

    required property string pluginId
    // the plugin (Plugin.qml): BMO's look for his face in the Island
    property var plugin: null
    // Settings › Dictation language and engine
    property string lang: "fr"
    property string engine: "whisper"
    // the recording's target ("bmo" or "cursor"), "" when the mic is off; then the one being written
    property string recording: ""
    property string writing: ""
    // the press that waits for the line
    property var pending: null
    // the message given to BMO: his reply goes in his activity
    property bool waiting: false
    signal chatAsked

    readonly property bool shown: typeof IslandActivityService !== "undefined"
    readonly property string talkId: "talk"
    readonly property string dictateId: "dictate"

    // a press of a key: starts its recording, or sends it; another key's recording is cancelled first
    function press(to) {
        if (recording === to) {
            send({
                "type": "listen",
                "on": false
            });
            return "sent";
        }
        if (recording)
            cancel();
        const start = {
            "type": "listen",
            "on": true,
            "to": to,
            "lang": lang,
            "engine": engine
        };
        recording = to;
        show(to, to === "bmo" ? "BMO is listening" : "Dictation", "Press again to send", "pulse");
        if (!daemon.active)
            daemon.active = true;
        if (!send(start))
            pending = start;
        return "listening";
    }
    // a brief started by itself (BriefTriggers): "/brief <name>" sent as the chat does, his activity "Brief" until the
    // reply, which opens the chat; false while a round of the keys is on
    function brief(name) {
        if (recording || writing || waiting)
            return false;
        const m = {
            "type": "say",
            "text": "/brief " + name
        };
        waiting = true;
        show("bmo", "Brief", name, "wiggle", {
            "actions": [
                {
                    "id": "open",
                    "label": "Open"
                }
            ]
        });
        if (!daemon.active)
            daemon.active = true;
        if (!send(m))
            pending = m;
        return true;
    }
    function cancel() {
        send({
            "type": "listen",
            "cancel": true
        });
        hide(recording);
        recording = "";
        pending = null;
    }
    function send(m) {
        return (daemon.item as DaemonLink)?.send(m) ?? false;
    }
    function idOf(to) {
        return to === "bmo" ? talkId : dictateId;
    }
    // shown while it waits on you or BMO (a long preview, not a persistent slot: a slot of its own would push the
    // preview aside); announce: every change shows again
    function show(to, title, subtitle, animation, extra) {
        if (!shown)
            return;
        IslandActivityService.publish(keys.pluginId, idOf(to), Object.assign({
            "title": title,
            "subtitle": subtitle,
            "icon": to === "bmo" ? "smart_toy" : "keyboard_voice",
            "iconAnimation": animation,
            "background": to === "bmo" ? "primaryContainer" : "tertiaryContainer",
            "duration": 600000,
            "announce": true,
            "priorityClass": "urgent",
            "preemption": "higher",
            "actions": [
                {
                    "id": "cancel",
                    "label": "Cancel",
                    "role": "destructive"
                }
            ]
        }, extra ?? {}));
    }
    // the round's end: a short preview that goes by itself
    function done(to, title, subtitle, extra) {
        if (!shown)
            return;
        IslandActivityService.publish(keys.pluginId, idOf(to), Object.assign({
            "title": title,
            "subtitle": subtitle,
            "icon": to === "bmo" ? "smart_toy" : "keyboard_voice",
            "background": to === "bmo" ? "primaryContainer" : "tertiaryContainer",
            "duration": 4000,
            "announce": true,
            "priorityClass": "high"
        }, extra ?? {}));
    }
    function hide(to) {
        if (shown && to)
            IslandActivityService.remove(keys.pluginId, idOf(to));
    }
    function heard(ev) {
        const to = ev.to;
        if (recording === to)
            recording = "";
        writing = "";
        if (ev.error)
            done(to, to === "bmo" ? "BMO did not hear you" : "Dictation failed", ev.error, {
                "severity": "error",
                "duration": 6000
            });
        else if (!ev.text)
            done(to, to === "bmo" ? "BMO heard nothing" : "Nothing heard", "Speak after the first press");
        else if (to === "cursor")
            done(to, ev.text, "Pasted where the cursor is");
        else {
            waiting = true;
            show(to, "BMO is thinking", ev.text, "wiggle", {
                "actions": [
                    {
                        "id": "open",
                        "label": "Open"
                    }
                ]
            });
            return;
        }
        roundOver();
    }
    function roundOver() {
        if (!recording && !writing && !waiting)
            closing.restart();
    }

    // the line goes some time after the round, so a quick second round reuses it
    Timer {
        id: closing
        interval: 15000
        onTriggered: if (!keys.recording && !keys.writing && !keys.waiting)
            daemon.active = false
    }

    Loader {
        id: daemon
        active: false
        sourceComponent: DaemonLink {
            history: "none"
            topics: ["listen", "heard", "done", "error"]
            onUp: {
                // a daemon this press started has seen no chat: his voice's settings, before he answers
                const s = keys.plugin?.store;
                if (s)
                    send({
                        "type": "set",
                        "voice": s.voice,
                        "voiceEngine": s.voiceEngine,
                        "expressiveVoice": s.expressiveVoice,
                        "speakLang": s.speakLang ?? "en",
                        "chatLang": s.chatLang ?? "fr"
                    });
                if (keys.pending) {
                    send(keys.pending);
                    keys.pending = null;
                }
            }
            onDown: {
                // the daemon went away mid-round: nothing will come back
                if (keys.recording || keys.writing || keys.waiting)
                    keys.done(keys.recording || keys.writing || "bmo", "BMO went away", "Try again", {
                        "severity": "error"
                    });
                keys.recording = "";
                keys.writing = "";
                keys.waiting = false;
                daemon.active = false;
            }
            onLine: data => {
                const ev = JSON.parse(data);
                if (ev.type === "listen" && ev.to) {
                    // the mic stopped: words on their way
                    if (!ev.on && keys.recording === ev.to) {
                        keys.recording = "";
                        keys.writing = ev.to;
                        keys.show(ev.to, "Writing…", ev.to === "bmo" ? "For BMO" : "Where the cursor is", "", {
                            "actions": []
                        });
                    }
                } else if (ev.type === "heard" && ev.to) {
                    keys.heard(ev);
                } else if (ev.type === "error" && (keys.recording || keys.writing) && !keys.waiting) {
                    // the mic failed
                    keys.done(keys.recording || keys.writing, "Dictation failed", ev.message ?? "", {
                        "severity": "error",
                        "duration": 6000
                    });
                    keys.recording = "";
                    keys.writing = "";
                    keys.roundOver();
                } else if (keys.waiting && (ev.type === "done" || ev.type === "error")) {
                    keys.waiting = false;
                    if (ev.type === "done")
                        keys.done("bmo", ev.text || "BMO answered", "BMO", {
                            "body": ev.text ?? "",
                            "duration": 8000,
                            "clickTarget": "heybmo",
                            "clickMethod": "show",
                            "actions": [
                                {
                                    "id": "open",
                                    "label": "Open"
                                }
                            ]
                        });
                    else
                        keys.done("bmo", "BMO had a problem", ev.message ?? "", {
                            "severity": "error",
                            "duration": 6000
                        });
                    keys.roundOver();
                }
            }
        }
    }

    // The faces DMS draws for this source: a small tonal disc (BMO's primary, the dictation's tertiary) with its
    // icon, a ring breathing out of it while the mic listens, and the title beside it, centred in the Island. The
    // built-in face draws the icon at the bar's full height and cuts short titles. Expanded: DMS's own (actions).
    component Dot: Rectangle {
        id: dot
        required property var act
        property bool motion: false
        readonly property bool bmo: act?.id === keys.talkId
        readonly property string anim: act?.iconAnimation ?? ""
        // BMO himself, his face on the state: all ears, thinking, then happy (alert on a failure)
        implicitWidth: bmo ? 27 : 20
        implicitHeight: bmo ? 22 : 20
        radius: bmo ? 6 : width / 2
        color: bmo ? "transparent" : Theme.tertiaryContainer
        Rectangle {
            id: ring
            anchors.centerIn: parent
            width: parent.width
            height: parent.height
            radius: parent.radius
            color: "transparent"
            border.width: 1.5
            border.color: dot.bmo ? Theme.primary : Theme.tertiary
            opacity: 0
            visible: running.running
            ParallelAnimation {
                id: running
                running: dot.motion && dot.anim === "pulse"
                loops: Animation.Infinite
                NumberAnimation {
                    target: ring
                    property: "scale"
                    from: 1
                    to: 1.45
                    duration: 1200
                    easing.type: Easing.OutCubic
                }
                NumberAnimation {
                    target: ring
                    property: "opacity"
                    from: 0.9
                    to: 0
                    duration: 1200
                    easing.type: Easing.OutCubic
                }
            }
        }
        MiniFace {
            anchors.fill: parent
            visible: dot.bmo
            // his own pointer handling (hover, pick-up) stays off: a click goes to the Island
            enabled: false
            face: dot.act?.severity ? "alert" : dot.anim === "pulse" ? "wow" : dot.anim === "wiggle" || dot.act?.title === "Writing…" ? "think" : "happy"
            style: keys.plugin?.store.miniStyle ?? "smooth"
            comic: keys.plugin?.store.comic ?? false
            running: dot.bmo && dot.motion
        }
        DCommon.DIcon {
            anchors.centerIn: parent
            visible: !dot.bmo
            name: dot.act?.icon ?? "mic"
            size: 13
            filled: true
            color: Theme.onTertiaryContainer
        }
    }
    Component {
        id: compactFace
        Item {
            id: face
            readonly property var context: parent
            implicitWidth: row.implicitWidth + Theme.spacingM * 2
            Row {
                id: row
                anchors.centerIn: parent
                spacing: Theme.spacingS
                Dot {
                    anchors.verticalCenter: parent.verticalCenter
                    act: face.context?.activity
                    motion: face.context?.motionEnabled ?? false
                }
                StyledText {
                    anchors.verticalCenter: parent.verticalCenter
                    width: Math.min(implicitWidth, (face.context?.controller?.mediaCompactMaxLength ?? 360) - 20 - Theme.spacingS - Theme.spacingM * 2)
                    text: face.context?.activity?.title ?? ""
                    textFormat: Text.PlainText
                    color: face.context?.foreground ?? Theme.surfaceText
                    font.pixelSize: Theme.fontSizeSmall
                    font.weight: Theme.fontWeightMedium
                    wrapMode: Text.NoWrap
                    maximumLineCount: 1
                    elide: Text.ElideRight
                }
            }
        }
    }
    Component {
        id: iconFace
        Item {
            id: slot
            readonly property var context: parent
            implicitWidth: 20
            Dot {
                anchors.centerIn: parent
                act: slot.context?.activity
                motion: slot.context?.motionEnabled ?? false
            }
        }
    }
    Component.onCompleted: if (shown)
        IslandActivityService.registerRenderer(pluginId, compactFace, null, iconFace)

    Connections {
        target: keys.shown ? IslandActivityService : null
        function onActionInvoked(source, id, action) {
            if (source !== keys.pluginId)
                return;
            if (action === "cancel" && keys.recording)
                keys.cancel();
            else if (action === "open") {
                keys.hide("bmo");
                keys.chatAsked();
            }
        }
    }
}
