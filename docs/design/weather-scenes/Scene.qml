import QtQuick
import "weather.mjs" as W

// Mockup harness (not plugin code): the real Face.qml with a weather scene drawn round him, saved frame by frame.
// Arguments, after `--`: Face.qml's URL and a JSON spec { out, scene (a key of W.SCENES), comic }.
// Smooth: 30 frames a second (the face run at 60 steps a second); Spider-Verse: 12 drawings a second.
Window {
    id: win

    readonly property var args: Qt.application.arguments
    readonly property var spec: JSON.parse(args[args.length - 1])
    // debug: spec.keys stand in for the scene's keys, to try a pose
    readonly property var sc: spec.keys ? Object.assign({}, W.SCENES[spec.scene], { "keys": spec.keys, "hold": null }) : W.SCENES[spec.scene]
    readonly property bool comic: !!spec.comic
    readonly property int ox: 40
    readonly property int oy: 80
    readonly property real idleT: 7
    readonly property real lead: 0.25
    property int index: 0
    // the first paint is thrown away: the face's ground shadow only shows from its second
    property bool warm: false
    property int drawing: 0
    property real x: 0
    property var touch: ({ "body": [], "screenQuad": null })

    width: 400
    height: 460
    visible: true
    color: "black"

    // held: a comic freeze frame is on screen (the panel over the page), so the props keep to the panel
    function shifted(t, held) {
        const m = p => [p[0] + ox, p[1] + oy];
        return { "body": (t.body || []).map(m), "screenQuad": t.screenQuad ? t.screenQuad.map(m) : null, "held": held, "panel": [ox + 8, oy + 8, 304, 344] };
    }
    function start(face) {
        face.playing = false;
        face.comic = comic;
        // the idle's clock pinned where it turns him to the front, with no wave and no blink: every scene starts and
        // ends on the same pose, only the scene's keys move him
        pin(face);
        face.poseRate = comic ? 12 : 0;
        // the act starts LEAD s early and ends LEAD s late (a last key held): his ground shadow fades in and out over
        // an act's first and last 0.25 s, so the saved 4 s keep it whole
        const keys = sc.keys.map(k => Object.assign({}, k, { "t": k.t + lead }));
        keys.push(Object.assign({}, keys[keys.length - 1], { "t": sc.len + 2 * lead }));
        face.doAct("", "", keys);
        face.actHolds = comic && sc.hold ? [Object.assign({}, sc.hold, { "at": sc.hold.at + lead })] : [];
        for (let i = 0; i < lead * 60; i++)
            face.step(1 / 60);
        face.painted.connect(() => {
            win.touch = shifted(face.touch, !!face.holdNow());
            back.requestPaint();
            front.requestPaint();
            settle.restart();
        });
        draw(face);
    }
    // The idle pinned (see start). Spider-Verse keeps a drawing while its idle time stays the same, so there each
    // drawing gets the same idle pose a whole number of idle loops later (22792 s: the turn's 7, the wave's 8, the
    // breath's 1.6, the weight's 11 and the blink's 3.7 all go into it), the freeze frame's own lag kept
    function pin(face) {
        if (!comic) {
            face.t = idleT;
            return;
        }
        const lag = face.t - face.drawTime();
        face.t = idleT + 22792 * drawing + lag;
    }
    function draw(face) {
        const a = Math.max(0, Math.min(face.actX() - lead, sc.len));
        win.x = comic ? Math.floor(a * 12 + 1e-6) / 12 : a;
        face.redraw();
    }
    function save() {
        stage.grabToImage(r => {
            if (!warm) {
                warm = true;
                loader.item.redraw();
                return;
            }
            r.saveToFile(spec.out + "/f-" + String(index).padStart(3, "0") + ".png");
            // debug: his screen's corners and the freeze in a second file's name, to fit the props to his drawing
            if (spec.debug && win.touch.screenQuad)
                r.saveToFile(spec.out + "/q_" + index + "_" + win.touch.screenQuad.map(p => p.map(v => v.toFixed(1)).join("_")).join("_") + "_" + win.touch.held + ".png");
            index++;
            const face = loader.item;
            // a fixed loop: 4 s in both looks (120 frames at 30, 48 drawings at 12), the freeze held on the scene's clock
            if (index >= sc.len * (comic ? 12 : 30)) {
                Qt.quit();
                return;
            }
            for (let i = 0; i < (comic ? 5 : 2); i++)
                face.step(1 / 60);
            if (comic && !face.holdNow())
                win.drawing++;
            pin(face);
            draw(face);
        });
    }

    Item {
        id: stage
        anchors.fill: parent
        Canvas {
            id: back
            anchors.fill: parent
            onPaint: {
                const ctx = getContext("2d");
                ctx.reset();
                W.drawBack(ctx, win.sc, win.x, win.comic, win.touch, width, height);
            }
        }
        Loader {
            id: loader
            x: win.ox
            y: win.oy
            width: 320
            height: 360
            source: win.args[win.args.length - 2]
            onLoaded: win.start(item)
        }
        Canvas {
            id: front
            anchors.fill: parent
            onPaint: {
                const ctx = getContext("2d");
                ctx.reset();
                W.drawFront(ctx, win.sc, win.x, win.comic, win.touch, width, height);
            }
        }
    }
    // the face's threaded canvas hands its picture over a little after it painted
    Timer {
        id: settle
        interval: 140
        onTriggered: win.save()
    }
}
