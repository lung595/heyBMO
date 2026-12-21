pragma ComponentBehavior: Bound

import QtQuick
import "../face/body.mjs" as Body
import "../face/ink.mjs" as Ink
import "../face/lipsync.mjs" as Lipsync
import "../face/weather.mjs" as Weather
import "mini.mjs" as Mini
import "pixel.mjs" as Pixel

// BMO in the bar and the closed Island: his screen, 34 x 28 at 1x (any size, same proportions), with his real face
// (the chat's drawing, features 15 % larger) or the same face on a 24 x 20 LCD. Lit, his screen is mint; in standby
// the backlight fades off: his screen goes dull and his face falls asleep in dark ink, a slow eased fade, back in
// 0.2 s. Asleep, darker still, with Zz. Nothing runs while nothing changes: a face or a sign repaints once, the
// blink runs only while he is lit, a move only while it plays. Hover, click and the press-and-drag are here; what
// they do is the host's.
Item {
    id: mini

    // what his screen shows: a face of Mini.FACES while lit, a sign in its corner (Mini.signOf), the thinking dots
    property string face: "idle"
    property string sign: ""
    property int dots: 3
    // the weather he just read (Weather.miniSign: scene, line, mood): its small icon in his corner instead of the
    // sign, on a dark badge (its colours are made for the Island's dark surface), its 2 s loop at weatherAt;
    // none on the LCD
    property var weather: null
    property real weatherAt: 0
    readonly property bool weatherShown: !!weather && !pixel
    property bool lit: true
    property bool asleep: false
    // "smooth" (the chat's drawing) or "pixel" (the LCD); comic: Spider-Verse, moves held 1/12 s with a flash and
    // the colour plates
    property string style: "smooth"
    property bool comic: false
    // false while nobody can see him (bar hidden, screen locked): no blink, no move
    property bool running: true
    // where he looks, -1 to 1 each way: his eyes and mouth slide 2 px at most
    property real lookX: 0
    property real lookY: 0
    // the pointer: hovered, held (pressed 150 ms), out (pulled away from his place)
    readonly property bool hovered: area.containsMouse
    // the pointer moved on him since it came (one that arrives without moving, from another screen or as the bar
    // appears under it, has not)
    property bool stirred: false
    // the backlight starting to glow, 0 to 1, as a hover is about to wake him (MiniBmo)
    property real hint: 0
    property bool held: false
    property bool out: false

    signal clicked
    // held 150 ms: he is picked up; dragged: where the pointer is, in the window's coordinates; dropped away from
    // his place (out) or brought back
    signal pickedUp
    signal dragged(point at)
    signal dropped(point at)
    signal broughtBack

    readonly property real unit: width / 34
    readonly property bool pixel: style === "pixel"
    readonly property real dpr: Screen.devicePixelRatio > 0 ? Screen.devicePixelRatio : 1
    // an LCD cell: the grid fits inside his screen's border, in whole device pixels when that fits; else a fraction
    // (a fractional scale such as 1.5), the canvas filling whole pixels with no blending between cells
    readonly property real cellFit: 1.24 * unit
    readonly property real cell: {
        const dev = Math.max(1, Math.round(cellFit * dpr));
        return dev / dpr <= cellFit * 1.04 ? dev / dpr : cellFit;
    }
    readonly property bool stepped: comic || pixel
    // the backlight, 0 off to 1 lit: it fades off in 0.9 s, eased, and comes back in 0.2 s (always smooth, even
    // in Spider-Verse or on the LCD); his dark screen is darker asleep
    property real glow: 1
    property color dark: asleep ? screenNight : screenDull
    Behavior on dark {
        enabled: mini.running
        ColorAnimation {
            duration: 900
            easing.type: Easing.InOutSine
        }
    }
    function fade() {
        glowing.stop();
        if (!running) {
            glow = lit ? 1 : 0;
            return;
        }
        glowing.to = lit ? 1 : 0;
        glowing.duration = lit ? 200 : 900;
        glowing.easing.type = lit ? Easing.OutCubic : Easing.InOutSine;
        glowing.start();
    }
    NumberAnimation {
        id: glowing
        target: mini
        property: "glow"
    }
    property bool blinking: false
    // canvases painted, for the live tests (dms ipc call heybmo mini state)
    property int paints: 0
    // the move playing (Mini.MOVES), its clock, and the colour plates while it plays in Spider-Verse
    property string moveName: ""
    property real moveMs: 0
    readonly property bool plates: comic && !pixel && moveName !== ""
    // his voice: the sentences' mouths (lipsync.mjs) and the time they are drawn at, in seconds since the epoch;
    // lips is the mouth to draw, null when he says nothing. Held drawings (Spider-Verse, the LCD) show one shape each
    property var mouthTracks: []
    property real talkAt: 0
    readonly property real talkHold: !stepped ? 0 : pixel ? 0.125 : 1 / 12
    readonly property var lips: mouthTracks.length ? Lipsync.mouthAt(mouthTracks, talkAt, talkHold) : null
    // a new object every frame, the same shape for most of them: painted again only when the shape changes
    readonly property string lipsKey: lips ? JSON.stringify(lips) : ""
    onLipsKeyChanged: paint(litFace)
    // a sentence's mouth, as the daemon sends it: when its sound starts (ms since the epoch), its shapes, its mood
    function speak(at, shapes, len, mood) {
        talkAt = Date.now() / 1000;
        mouthTracks = Lipsync.addTrack(mouthTracks, at / 1000, shapes, len, talkAt, mood);
    }
    function hush() {
        mouthTracks = [];
    }
    function talkStep() {
        talkAt = Date.now() / 1000;
        if (!mouthTracks.some(tr => tr.from + tr.len + 0.2 > talkAt))
            mouthTracks = [];
    }

    readonly property color screenLit: "#d3f6d8"
    readonly property color screenDull: "#4e6155"
    readonly property color screenNight: "#3c483e"
    readonly property color outline: "#1c1c1c"
    readonly property color restInk: "#17201b"

    implicitWidth: 34
    implicitHeight: 28

    // plays a move of Mini.MOVES once; a new one replaces it
    function play(name) {
        if (!running || !Mini.MOVES[name])
            return;
        moveMs = 0;
        moveName = name;
        if (comic && (name === "hop" || name === "wake"))
            flash.restart();
        stepMove(0);
    }
    function stepMove(dt) {
        moveMs += dt;
        const p = Mini.moveAt(moveName, moveMs, pixel, cell / unit);
        if (!p) {
            moveName = "";
            body.pose = [0, 0, 1, 0];
            return;
        }
        body.pose = [p.x, p.y, p.s, p.r];
    }
    onRunningChanged: {
        if (running && stale) {
            stale = false;
            repaint();
        }
        if (running)
            return;
        moveName = "";
        body.pose = [0, 0, 1, 0];
    }

    // The face of name in the canvas: the chat's drawing, mapped on his screen 15 % larger (eyes 40 % of its width
    // apart), or the LCD's cells. mono: one colour for every line and fill (the rest face's dark ink, a plate)
    function paintFace(ctx, name, mono, shadow) {
        const said = name === "sleep" ? null : lips;
        if (pixel) {
            paintCells(ctx, Pixel.talking(Pixel.FACES[name] ?? Pixel.FACES.idle, said?.name), mono, shadow);
            return;
        }
        ctx.save();
        ctx.scale(unit, unit);
        const k = 32 / 0.46 * 1.15;
        const F = pts => pts.map(q => [17 + q[0] * k, 14 - (q[1] - 0.24) * k]);
        Ink.setMono(mono || null);
        try {
            Body.draw(ctx, {
                "s": 74,
                "flat": F,
                "screen": Object.assign({
                    "lips": said
                }, Mini.FACES[name] ?? Mini.FACES.idle)
            });
        } finally {
            Ink.setMono(null);
        }
        ctx.restore();
    }
    // a grid of Pixel's, each cell a square of whole device pixels, centred on his screen
    function paintCells(ctx, rows, mono, shadow) {
        const ink = {
            "k": Ink.C.ink,
            "s": shadow,
            "m": Ink.C.mouth,
            "t": Ink.C.noise,
            "g": "#5fb784"
        };
        const ox = Math.round((width - Pixel.COLS * cell) / 2 * dpr) / dpr, oy = Math.round((height - Pixel.ROWS * cell) / 2 * dpr) / dpr;
        for (let r = 0; r < rows.length; r++)
            for (let c = 0; c < Pixel.COLS; c++) {
                const ch = rows[r][c], col = ch === "." ? "" : ch === "s" ? shadow : mono || ink[ch];
                if (!col)
                    continue;
                ctx.fillStyle = col;
                ctx.fillRect(ox + c * cell, oy + r * cell, cell, cell);
            }
    }
    // the sign in his screen's top right corner, drawn in ink
    function paintSign(ctx) {
        if (weatherShown) {
            ctx.save();
            ctx.scale(unit, unit);
            ctx.translate(19.4, 1.4);
            ctx.fillStyle = outline;
            ctx.beginPath();
            ctx.roundedRect(0, 0, 13.2, 13.2, 3, 3);
            ctx.fill();
            ctx.translate(0.6, 0.6);
            Weather.drawMini(ctx, weather.scene, weatherAt, 12 / 22, comic);
            ctx.restore();
            return;
        }
        if (!sign)
            return;
        if (pixel) {
            const rows = sign === "dots" ? [] : Pixel.SIGNS[sign];
            if (sign === "dots")
                for (let i = 1; i <= Math.min(3, dots); i++)
                    paintCells(ctx, Pixel.SIGNS["dot" + i], "", mini.lit ? "#bcebc5" : "");
            else if (rows)
                paintCells(ctx, rows, "", mini.lit ? "#bcebc5" : "");
            return;
        }
        ctx.save();
        ctx.scale(unit, unit);
        ctx.translate(1, 1);
        ctx.fillStyle = Ink.C.ink;
        ctx.strokeStyle = Ink.C.ink;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        const path = pts => {
            ctx.beginPath();
            ctx.moveTo(pts[0], pts[1]);
            for (let i = 2; i < pts.length; i += 2)
                ctx.lineTo(pts[i], pts[i + 1]);
        };
        const dot = (x, y, r) => {
            ctx.beginPath();
            ctx.ellipse(x - r, y - r, 2 * r, 2 * r);
            ctx.fill();
        };
        if (sign === "note") {
            ctx.beginPath();
            ctx.ellipse(24.55, 5.58, 3.1, 2.44);
            ctx.fill();
            ctx.lineWidth = 1.1;
            path([27.2, 6.6, 27.2, 2.4, 29.7, 3.4]);
            ctx.stroke();
        } else if (sign === "zz") {
            ctx.lineWidth = 1.05;
            path([24.4, 4.1, 27.2, 4.1, 24.4, 7.3, 27.2, 7.3]);
            ctx.stroke();
            ctx.lineWidth = 0.95;
            path([28.4, 1.7, 30.4, 1.7, 28.4, 3.9, 30.4, 3.9]);
            ctx.stroke();
        } else if (sign === "bubble") {
            path([24.2, 1.9, 30.4, 1.9, 31.2, 2.7, 31.2, 5.7, 30.4, 6.5, 27.2, 6.5, 25.4, 8.3, 25.7, 6.5, 24.2, 6.5, 23.4, 5.7, 23.4, 2.7]);
            ctx.closePath();
            ctx.fill();
        } else if (sign === "bell") {
            path([24.2, 6.5, 25, 5.5, 25, 3.9, 25.8, 2.4, 27.3, 1.8, 28.8, 2.4, 29.6, 3.9, 29.6, 5.5, 30.4, 6.5]);
            ctx.closePath();
            ctx.fill();
            dot(27.3, 7.6, 0.85);
        } else if (sign === "dots") {
            for (let i = 0; i < Math.min(3, dots); i++)
                dot(22.4 + 2.9 * i, 5.2, 1.05);
        }
        ctx.restore();
    }

    // He blinks now and then while lit, his eyes a line for 130 ms
    Timer {
        interval: 4000 + Math.floor(Math.random() * 5000)
        repeat: true
        running: mini.running && mini.lit && mini.face === "idle" && !mini.held
        onTriggered: {
            interval = 4000 + Math.floor(Math.random() * 5000);
            mini.blinking = true;
            unblink.restart();
        }
    }
    Timer {
        id: unblink
        interval: 130
        onTriggered: mini.blinking = false
    }

    // his voice's clock, while a sentence plays: every frame in Smooth, every drawing in Spider-Verse and on the LCD
    FrameAnimation {
        running: mini.mouthTracks.length > 0 && mini.running && !mini.stepped
        onTriggered: mini.talkStep()
    }
    Timer {
        running: mini.mouthTracks.length > 0 && mini.running && mini.stepped
        interval: mini.talkHold * 1000
        repeat: true
        onTriggered: mini.talkStep()
    }

    // the weather icon's loop: 30 drawings a second (Spider-Verse holds each for 1/12 s itself)
    Timer {
        interval: 33
        repeat: true
        running: mini.weatherShown && mini.running
        onTriggered: {
            mini.weatherAt = (mini.weatherAt + interval / 1000) % 2;
            mini.paint(signs);
        }
    }

    // the move's clock: every frame in Smooth, every drawing in Spider-Verse (1/12 s) and on the LCD (1/8 s)
    FrameAnimation {
        running: mini.moveName !== "" && !mini.stepped
        onTriggered: mini.stepMove(frameTime * 1000)
    }
    Timer {
        running: mini.moveName !== "" && mini.stepped
        interval: mini.pixel ? 125 : 83
        repeat: true
        onTriggered: mini.stepMove(interval)
    }

    Item {
        id: body

        // x, y (units), scale and turn of the move playing
        property var pose: [0, 0, 1, 0]
        // pressed he sinks a little; picked up he rises
        property real press: mini.held ? 1.1 : area.pressed ? 0.93 : 1

        width: mini.width
        height: mini.height
        x: pose[0] * mini.unit
        y: pose[1] * mini.unit
        scale: pose[2] * press
        rotation: pose[3]
        // pulled away, only his place stays
        opacity: mini.out ? 0.3 : 1
        Behavior on press {
            enabled: !mini.stepped
            NumberAnimation {
                duration: 120
                easing.type: Easing.OutCubic
            }
        }

        // his screen: the backlight fades off in 0.9 s, eased, and comes back in 0.2 s
        Rectangle {
            anchors.fill: parent
            radius: 3.6 * mini.unit
            readonly property real light: Math.max(mini.glow, mini.hint)
            color: Qt.rgba(mini.dark.r + (mini.screenLit.r - mini.dark.r) * light, mini.dark.g + (mini.screenLit.g - mini.dark.g) * light, mini.dark.b + (mini.screenLit.b - mini.dark.b) * light, 1)
            border.width: 1.6 * mini.unit
            border.color: mini.outline
        }

        // the face asleep, in dark ink, under the lit face
        Canvas {
            id: restFace
            // the LCD: whole cells, no blending between them, however the canvas meets the screen's pixels
            antialiasing: !mini.pixel
            smooth: !mini.pixel
            width: parent.width
            height: parent.height
            // waking, it goes in the first half, so his eyes do not show twice
            opacity: mini.lit ? Math.max(0, 1 - 2 * mini.glow) : 1 - mini.glow
            visible: opacity > 0
            onPaint: {
                const ctx = getContext("2d");
                mini.paints++;
                ctx.reset();
                mini.paintFace(ctx, "sleep", mini.restInk, "");
            }
        }

        // the face while lit, where he looks
        Canvas {
            id: litFace
            // the LCD: whole cells, no blending between them, however the canvas meets the screen's pixels
            antialiasing: !mini.pixel
            smooth: !mini.pixel
            width: parent.width
            height: parent.height
            x: mini.pixel ? Math.round(mini.lookX * 1.9 * mini.unit / mini.cell) * mini.cell : mini.lookX * 1.9 * mini.unit
            y: mini.pixel ? Math.round(mini.lookY * 1.25 * mini.unit / mini.cell) * mini.cell : mini.lookY * 1.25 * mini.unit
            opacity: mini.glow
            visible: opacity > 0
            onPaint: {
                const ctx = getContext("2d");
                mini.paints++;
                ctx.reset();
                // dimming, he closes his eyes first: the lit face fades out as the face asleep it becomes
                const name = !mini.lit ? "sleep" : mini.blinking && mini.face === "idle" ? "blink" : mini.face;
                if (mini.plates)
                    [[Ink.CA_C, 1], [Ink.CA_R, -1]].forEach(p => {
                        ctx.save();
                        ctx.translate(p[1] * 0.7 * mini.unit, p[1] * 0.4 * mini.unit);
                        mini.paintFace(ctx, name, p[0], "");
                        ctx.restore();
                    });
                mini.paintFace(ctx, name, "", "#bcebc5");
            }
            Behavior on x {
                enabled: mini.running && !mini.stepped
                NumberAnimation {
                    duration: 180
                    easing.type: Easing.OutCubic
                }
            }
            Behavior on y {
                enabled: mini.running && !mini.stepped
                NumberAnimation {
                    duration: 180
                    easing.type: Easing.OutCubic
                }
            }
        }

        // the sign in the corner, which pops in when it changes
        Canvas {
            id: signs
            // the LCD: whole cells, no blending between them, however the canvas meets the screen's pixels
            antialiasing: !mini.pixel
            smooth: !mini.pixel
            width: parent.width
            height: parent.height
            transformOrigin: Item.TopRight
            onPaint: {
                const ctx = getContext("2d");
                mini.paints++;
                ctx.reset();
                mini.paintSign(ctx);
            }
            NumberAnimation on scale {
                id: pop
                running: false
                from: 0.4
                to: 1
                duration: 360
                easing.type: Easing.OutBack
            }
        }

        // Spider-Verse: one white drawing at the impact
        Rectangle {
            id: flashRect
            anchors.fill: parent
            radius: 3.6 * mini.unit
            color: "white"
            visible: flash.running
            Timer {
                id: flash
                interval: 83
            }
        }
    }

    // a change repaints once; the size and the screen's density too
    function repaint() {
        paint(litFace);
        paint(restFace);
        paint(signs);
    }
    // nobody sees him (a hidden bar, the pill of the other orientation): a change is painted when he shows again
    property bool ready: false
    property bool stale: false
    function paint(canvas) {
        if (running || !ready)
            canvas.requestPaint();
        else
            stale = true;
    }
    onFaceChanged: paint(litFace)
    onBlinkingChanged: paint(litFace)
    onPlatesChanged: paint(litFace)
    onStyleChanged: repaint()
    onCellChanged: repaint()
    onWidthChanged: repaint()
    // as created: no fade (the first values may come one by one)
    Component.onCompleted: {
        glowing.stop();
        glow = lit ? 1 : 0;
        ready = true;
    }
    onLitChanged: {
        fade();
        paint(litFace);
        if (pixel)
            paint(signs);
    }
    onDotsChanged: paint(signs)
    onSignChanged: {
        paint(signs);
        if (sign && running && sign !== "dots")
            pop.restart();
    }
    onWeatherShownChanged: {
        weatherAt = 0;
        paint(signs);
        if (weatherShown && running)
            pop.restart();
    }
    onWeatherChanged: paint(signs)

    // the pointer: hover looks, a click opens, a press held 150 ms picks him up
    MouseArea {
        id: area

        property point down
        property point entry
        property bool cancelled: false

        anchors.fill: parent
        hoverEnabled: true
        preventStealing: true
        cursorShape: mini.held ? Qt.ClosedHandCursor : Qt.PointingHandCursor
        onPositionChanged: mouse => {
            const dx = mouse.x - down.x, dy = mouse.y - down.y, far = Math.hypot(dx, dy);
            if (!mini.stirred && Math.hypot(mouse.x - entry.x, mouse.y - entry.y) >= 2)
                mini.stirred = true;
            if (!pressed) {
                const cx = mouse.x - width / 2, cy = mouse.y - height / 2, d = Math.hypot(cx, cy) || 1, k = Math.min(1, d / 14);
                mini.lookX = cx / d * k;
                mini.lookY = cy / d * k;
                return;
            }
            if (!mini.held) {
                if (far > 5) {
                    hold.stop();
                    cancelled = true;
                }
                return;
            }
            if (!mini.out && far > 26)
                mini.out = true;
            mini.dragged(mapToItem(null, mouse.x, mouse.y));
        }
        onContainsMouseChanged: {
            entry = Qt.point(mouseX, mouseY);
            if (containsMouse)
                return;
            mini.stirred = false;
            if (!pressed) {
                mini.lookX = 0;
                mini.lookY = 0;
            }
        }
        onPressed: mouse => {
            mini.stirred = true;
            down = Qt.point(mouse.x, mouse.y);
            cancelled = false;
            hold.restart();
        }
        onReleased: mouse => {
            hold.stop();
            if (mini.held) {
                const at = mapToItem(null, mouse.x, mouse.y);
                mini.held = false;
                if (mini.out) {
                    mini.out = false;
                    mini.dropped(at);
                } else
                    mini.broughtBack();
            } else if (!cancelled)
                mini.clicked();
        }
        onCanceled: {
            hold.stop();
            // the full-screen pick-up layer goes with it
            if (mini.held)
                mini.broughtBack();
            mini.held = false;
            mini.out = false;
        }
        Timer {
            id: hold
            interval: 150
            onTriggered: {
                mini.held = true;
                mini.pickedUp();
            }
        }
    }
}
