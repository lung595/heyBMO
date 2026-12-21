import QtQuick
import "weather.mjs" as W

// Mockup harness (not plugin code): the closed Island while BMO speaks a weather reply: his small face (the real
// MiniFace.qml, talking), the weather's small animation beside it, his line. Drawn at its real size (top) and 4x.
// Arguments, after `--`: MiniFace.qml's URL and a JSON spec { out, scene, comic }. A 2 s loop: 30 frames a
// second (Smooth) or 12 (Spider-Verse).
Window {
    id: win

    readonly property var args: Qt.application.arguments
    readonly property var spec: JSON.parse(args[args.length - 1])
    readonly property bool comic: !!spec.comic
    readonly property var line: W.MINI[spec.scene]
    readonly property int fps: comic ? 12 : 30
    property int index: 0
    property real u: 0
    property var faces: []

    width: 236 * 4 + 32
    // 16 around both pills, 12 between them: 16 + 36 + 12 + 144 + 16
    height: 16 + 36 + 12 + 36 * 4 + 16
    visible: true
    color: "#2b2f36"

    // his voice: a mouth shape every 0.12 s, the same each run
    readonly property var talk: {
        const shapes = [], names = ["open", "mid", "round", "closed", "wide", "open", "closed", "mid"];
        for (let i = 0; i < 17; i++)
            shapes.push([i * 120, names[i % names.length], i % 4 === 3 ? 0.6 : 1]);
        return [{ "from": 0, "len": 2.1, "shapes": shapes, "mood": "happy" }];
    }

    component Pill: Rectangle {
        id: pill
        property real k: 1
        // the pill hugs his line: the same padding (13 to the ink) at both ends, 8 between face, icon and line
        width: (72 + 12) * k + label.contentWidth
        height: 36 * k
        radius: height / 2
        color: "black"
        Item {
            id: faceSlot
            x: 12 * k
            y: 7 * k
            width: 27 * k
            height: 22 * k
            Component.onCompleted: {
                const c = Qt.createComponent(win.args[win.args.length - 2]);
                if (c.status !== Component.Ready)
                    console.error(c.errorString());
                const f = c.createObject(faceSlot, { "width": width, "height": height, "running": false, "enabled": false, "style": "smooth", "comic": win.comic, "face": win.line[1], "mouthTracks": win.talk, "talkAt": 0 });
                // not running (its clocks would set talkAt to the real time and drop our sentence), and not "ready",
                // so each change of the mouth is painted at once instead of kept for later
                f.ready = false;
                win.faces = win.faces.concat([f]);
            }
        }
        Canvas {
            id: sign
            x: 44 * k
            y: 7 * k
            width: 22 * k
            height: 22 * k
            onPaint: {
                const ctx = getContext("2d");
                ctx.reset();
                W.drawMini(ctx, win.spec.scene, win.u, pill.k, win.comic);
            }
            Connections {
                target: win
                function onUChanged() { sign.requestPaint(); }
            }
        }
        FontMetrics {
            id: fm
            font: label.font
        }
        Text {
            id: label
            // its ink, not its box, starts at 72.5: the first letter's bearing differs per line
            x: 72.5 * k - fm.tightBoundingRect(text[0]).x
            // optical centre: the middle of the capitals on the pill's middle, not the middle of the line box
            y: pill.height / 2 + fm.tightBoundingRect("H").height / 2 - baselineOffset
            text: win.line[0]
            color: "#ececec"
            font.pixelSize: 12 * k
            font.weight: Font.Medium
        }
    }

    Rectangle {
        id: stage
        anchors.fill: parent
        color: "#2b2f36"
        Pill {
            x: 16
            y: 16
            k: 1
        }
        Pill {
            x: 16
            y: 64
            k: 4
        }
    }
    function frame() {
        win.u = index / fps;
        for (const f of faces)
            f.talkAt = win.u;
        settle.restart();
    }
    Timer {
        id: settle
        interval: 220
        onTriggered: stage.grabToImage(r => {
            r.saveToFile(win.spec.out + "/f-" + String(win.index).padStart(3, "0") + ".png");
            win.index++;
            if (win.index >= 2 * win.fps)
                Qt.quit();
            else
                win.frame();
        })
    }
    Timer {
        // the faces are made by the pills; start once both are there
        interval: 300
        running: true
        onTriggered: win.frame()
    }
}
