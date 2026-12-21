import QtQuick
import Quickshell
import Quickshell.Io
import qs.Common
import qs.Services
import "common/briefs.mjs" as Briefs

// The briefs that start by themselves (Settings › Briefs): the first unlock of the day after the preset's hour, and a
// time on its days. The daemon sleeps when idle, so the plugin, always running in DMS, watches DMS's lock screen and
// the clock, and asks start(name) to wake the daemon and send "/brief <name>" as the chat does. Skipped in Do Not
// Disturb and while a window is fullscreen. briefs-ran.json in BMO's data remembers the day each one last ran, so a
// restart of DMS does not tell the same brief twice.
Item {
    id: triggers

    // starts the brief named; false when it could not (BMO busy): it is not counted, the next chance has it
    property var start: name => false
    // briefs.json as the daemon saved it; none when it is missing (the shipped preset starts nothing by itself)
    property var briefs: []
    property var ran: ({})
    readonly property bool locked: IdleService.isShellLocked === true

    function quiet() {
        return {
            "dnd": SessionData.doNotDisturb === true,
            "fullscreen": Quickshell.screens.some(s => typeof CompositorService.fullscreenToplevelOnScreen === "function" && !!CompositorService.fullscreenToplevelOnScreen(s))
        };
    }
    // why: "unlock" or "tick"; the brief started, or ""
    function check(why) {
        if (locked)
            return "";
        const now = new Date();
        const hit = Briefs.due(briefs, why, now, ran, quiet());
        if (!hit || !start(hit.brief.name))
            return "";
        ran = Briefs.ranAfter(ran, hit, now);
        ranFile.setText(JSON.stringify(ran) + "\n");
        return hit.brief.name;
    }
    function read() {
        try {
            const j = JSON.parse(briefsFile.text());
            briefs = Array.isArray(j) ? j : [];
        } catch (e) {
            briefs = [];
        }
    }

    visible: false
    onLockedChanged: if (!locked)
        Qt.callLater(check, "unlock")

    FileView {
        id: briefsFile
        path: (Quickshell.env("XDG_CONFIG_HOME") || Quickshell.env("HOME") + "/.config") + "/heybmo/briefs.json"
        blockLoading: true
        printErrors: false
        watchChanges: true
        // reload() reads again in the background: the list is read once it has
        onFileChanged: reload()
        onLoaded: triggers.read()
        onLoadFailed: triggers.briefs = []
    }
    FileView {
        id: ranFile
        path: (Quickshell.env("XDG_DATA_HOME") || Quickshell.env("HOME") + "/.local/share") + "/heybmo/briefs-ran.json"
        blockLoading: true
        printErrors: false
        atomicWrites: true
    }
    Component.onCompleted: {
        read();
        try {
            ran = JSON.parse(ranFile.text()) ?? {};
        } catch (e) {
            ran = {};
        }
    }
    Timer {
        interval: 30000
        running: true
        repeat: true
        onTriggered: triggers.check("tick")
    }
}
