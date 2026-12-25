pragma ComponentBehavior: Bound

import QtQuick
import QtQuick.Shapes
import qs.DCommon.Widgets
import "../common"
import "../face"
import "reactions.mjs" as Reactions
import "../face/sweater.mjs" as Sweater

// BMO in the settings page, his real face (qml/face), playing the setting you just changed for 4 s (reactions.mjs),
// then back to his idle; his look (Smooth or Spider-Verse) stays on him. In the window he stands in a scene at the
// foot of the rail (`docked`); in the Island he sits in the header in the section shape's place (`seat`) and pops
// out as a card in the corner farthest from the pointer, then comes back. A click on him pops him out or back.
// He watches the store (any change: this page, the DMS page, the chat) and the daemon's line (trust, brain).
Item {
    id: stage

    required property var store
    required property var link
    // the window's scene at the rail's foot, else the Island's seat and card
    property bool docked: true
    // where he sits: the rail's foot in the window, the header's seat in the Island; the card's corner (farCorner)
    property point seat: Qt.point(0, 0)
    property point corner: Qt.point(0, 0)
    // out of his seat, as a card
    property bool popped: false
    // what he plays now (a reaction), null at rest
    property var now: null
    readonly property var caption: now ?? Reactions.IDLE
    readonly property bool comic: store.motion === "spiderverse"
    // his winter sweater: worn in winter with the setting on; the plugin's Wardrobe (in the chat) is told when he
    // plays its scenes here
    readonly property bool winter: Sweater.winterSeason(new Date())
    property var wardrobe: null
    // the card's size in the Island
    readonly property size card: Qt.size(200, 160)
    // asked where the card goes, just before it pops out
    signal placing

    function play(key, value, ctx) {
        const r = Reactions.reaction(key, value, ctx);
        if (!r)
            return;
        now = r;
        if (r.act)
            face.doAct(r.act, r.mood ?? "");
        if (r.act === "sweater" || r.act === "sweaterOff")
            wardrobe?.played();
        if (!docked) {
            placing();
            popped = true;
        }
        rest.restart();
    }
    function toggle() {
        if (docked)
            return;
        if (popped) {
            popped = false;
            now = null;
            rest.stop();
        } else {
            placing();
            popped = true;
            rest.restart();
        }
    }

    // the scene's size: fixed docked, the seat or the card in the Island
    readonly property bool full: docked || popped
    x: popped ? corner.x : seat.x
    y: popped ? corner.y : seat.y
    width: docked ? 192 : popped ? card.width : 44
    height: docked ? 150 : popped ? card.height : 44
    z: 6
    Behavior on x {
        enabled: !stage.docked
        NumberAnimation {
            duration: M3E.motion.defaultSpatial.duration
            easing.type: Easing.BezierSpline
            easing.bezierCurve: M3E.motion.defaultSpatial.curve
        }
    }
    Behavior on y {
        enabled: !stage.docked
        NumberAnimation {
            duration: M3E.motion.defaultSpatial.duration
            easing.type: Easing.BezierSpline
            easing.bezierCurve: M3E.motion.defaultSpatial.curve
        }
    }
    Behavior on width {
        enabled: !stage.docked
        NumberAnimation {
            duration: M3E.motion.defaultSpatial.duration
            easing.type: Easing.BezierSpline
            easing.bezierCurve: M3E.motion.defaultSpatial.curve
        }
    }
    Behavior on height {
        enabled: !stage.docked
        NumberAnimation {
            duration: M3E.motion.defaultSpatial.duration
            easing.type: Easing.BezierSpline
            easing.bezierCurve: M3E.motion.defaultSpatial.curve
        }
    }
    Accessible.role: Accessible.Animation
    Accessible.name: "BMO shows what you change: " + caption.title

    Timer {
        id: rest
        interval: Reactions.SHOW_MS
        onTriggered: {
            stage.now = null;
            stage.popped = false;
        }
    }

    // the card (docked: the scene's frame), elevated when it pops out
    Rectangle {
        id: frame
        anchors.fill: parent
        radius: stage.full ? (stage.docked ? 18 : 22) : 14
        color: stage.full ? M3E.color.surfaceContainer : M3E.color.surfaceContainerHighest
        border.width: stage.popped ? 1 : 0
        border.color: M3E.color.outlineVariant
        Behavior on radius {
            NumberAnimation {
                duration: M3E.motion.fastSpatial.duration
            }
        }
    }
    Rectangle {
        id: backdrop
        x: stage.full ? 6 : 0
        y: stage.full ? 6 : 0
        width: parent.width - 2 * x
        height: stage.full ? (stage.docked ? 96 : 100) : parent.height
        radius: stage.full ? 12 : 14
        clip: true
        gradient: Gradient {
            GradientStop {
                position: 0
                color: "#34463d"
            }
            GradientStop {
                position: 1
                color: "#22302a"
            }
        }

        // a soft light behind his screen while he listens (the listening sign's glow), fading out from its middle
        Shape {
            id: glow
            readonly property bool on: !!stage.now?.listen && stage.now.sign !== "pill" && stage.full
            anchors.horizontalCenter: face.horizontalCenter
            y: face.y + face.height * 0.08
            width: face.width * 0.95
            height: width
            visible: on
            opacity: 0.5
            ShapePath {
                strokeColor: "transparent"
                fillGradient: RadialGradient {
                    centerX: glow.width / 2
                    centerY: glow.height / 2
                    centerRadius: glow.width / 2
                    focalX: centerX
                    focalY: centerY
                    GradientStop {
                        position: 0
                        color: Qt.rgba(0.49, 1, 0.6, 0.7)
                    }
                    GradientStop {
                        position: 1
                        color: Qt.rgba(0.49, 1, 0.6, 0)
                    }
                }
                PathRectangle {
                    width: glow.width
                    height: glow.height
                }
            }
            SequentialAnimation on opacity {
                running: glow.on
                loops: Animation.Infinite
                NumberAnimation {
                    to: 0.9
                    duration: 900
                    easing.type: Easing.InOutSine
                }
                NumberAnimation {
                    to: 0.35
                    duration: 900
                    easing.type: Easing.InOutSine
                }
            }
        }
        Face {
            id: face
            // his drawing sits high in its frame: lowered so he stands in the scene, smaller with the mic pill
            readonly property real k: stage.now?.listen && stage.now.sign !== "glow" && stage.full ? 0.86 : 1
            height: backdrop.height * (stage.full ? 1.22 : 1.08) * k
            width: height * sheetWidth / sheetHeight
            x: (backdrop.width - width) / 2 + (stage.now?.bubble || stage.now?.mute || stage.now?.think ? -backdrop.width * 0.12 : 0)
            y: stage.full ? -backdrop.height * 0.02 - (k < 1 ? 6 : 0) : 1
            comic: stage.comic
            poseRate: stage.comic ? 12 : 0
            dancing: !!stage.now?.dance
            thinkDance: stage.now?.think ?? stage.store.thinkDance
            talking: !!stage.now?.talk
            sweater: stage.store.winterOutfit && stage.winter
            // the Island's seat is small: he idles slower there
            maxFps: stage.full ? 30 : 12
            rotation: stage.now?.listen ? 7 : 0
            transformOrigin: Item.Bottom
            Behavior on rotation {
                SpringAnimation {
                    spring: 3
                    damping: 0.3
                }
            }
            Behavior on x {
                NumberAnimation {
                    duration: M3E.motion.defaultSpatial.duration
                    easing.type: Easing.BezierSpline
                    easing.bezierCurve: M3E.motion.defaultSpatial.curve
                }
            }
        }
        // a line over him (the reply language's hello), never said aloud
        Rectangle {
            visible: !!stage.now?.bubble && stage.full
            anchors.right: parent.right
            anchors.rightMargin: 10
            y: 12
            width: bubbleText.implicitWidth + 18
            height: 22
            topLeftRadius: 11
            topRightRadius: 11
            bottomRightRadius: 11
            bottomLeftRadius: 3
            color: "#f4e9da"
            M3Text {
                id: bubbleText
                anchors.centerIn: parent
                text: stage.now?.bubble ?? ""
                role: M3E.type.labelMedium
                emphasized: true
                color: "#2a1c0c"
            }
        }
        // silent: his speaker struck out
        Rectangle {
            visible: !!stage.now?.mute && stage.full
            anchors.right: parent.right
            anchors.rightMargin: 24
            anchors.verticalCenter: parent.verticalCenter
            width: 30
            height: 30
            radius: 15
            color: Qt.rgba(0, 0, 0, 0.45)
            DIcon {
                anchors.centerIn: parent
                name: "volume_off"
                size: 18
                color: "#ffd9d4"
            }
        }
        // thinking: three dots that hop
        Row {
            visible: !!stage.now?.think && stage.full
            anchors.right: parent.right
            anchors.rightMargin: 22
            y: 16
            spacing: 4
            Repeater {
                model: 3
                Rectangle {
                    id: dot
                    required property int index
                    width: 6
                    height: 6
                    radius: 3
                    color: "#f4e9da"
                    SequentialAnimation on y {
                        running: true
                        loops: Animation.Infinite
                        PauseAnimation {
                            duration: dot.index * 150
                        }
                        NumberAnimation {
                            from: 0
                            to: -5
                            duration: 270
                            easing.type: Easing.OutQuad
                        }
                        NumberAnimation {
                            to: 0
                            duration: 270
                            easing.type: Easing.InQuad
                        }
                        PauseAnimation {
                            duration: 360 - dot.index * 150
                        }
                    }
                }
            }
        }
        // listening: the mic pill under him, its bar running down
        Rectangle {
            visible: !!stage.now?.listen && stage.now.sign !== "glow" && stage.full
            anchors.horizontalCenter: parent.horizontalCenter
            anchors.bottom: parent.bottom
            anchors.bottomMargin: 5
            width: 58
            height: 18
            radius: 9
            color: M3E.color.primary
            DIcon {
                x: 4
                anchors.verticalCenter: parent.verticalCenter
                name: "mic"
                filled: true
                size: 14
                color: M3E.color.onPrimary
            }
            Rectangle {
                x: 22
                anchors.verticalCenter: parent.verticalCenter
                width: 30
                height: 3
                radius: 2
                color: Qt.alpha(M3E.color.onPrimary, 0.3)
                Rectangle {
                    height: parent.height
                    radius: 2
                    color: M3E.color.onPrimary
                    NumberAnimation on width {
                        running: true
                        loops: Animation.Infinite
                        from: 30
                        to: 0
                        duration: 2000
                    }
                }
            }
        }
    }
    Column {
        visible: stage.full
        x: 8
        y: backdrop.y + backdrop.height + 7
        width: parent.width - 16
        M3Text {
            width: parent.width
            text: stage.caption.title
            role: M3E.type.labelLarge
            emphasized: true
            elide: Text.ElideRight
        }
        M3Text {
            width: parent.width
            text: stage.caption.sub
            role: M3E.type.bodySmall
            color: M3E.color.onSurfaceVariant
            elide: Text.ElideRight
        }
    }
    MouseArea {
        anchors.fill: parent
        enabled: !stage.docked
        cursorShape: Qt.PointingHandCursor
        onClicked: stage.toggle()
    }

    // what changes: the store's settings, then the daemon's (trust, the brain) once the line has settled, so the
    // values it sends when the page opens are not taken for changes
    Connections {
        target: stage.store
        function onMotionChanged() {
            stage.play("motion", stage.store.motion);
        }
        function onDanceMusicChanged() {
            stage.play("danceMusic", stage.store.danceMusic);
        }
        function onThinkDanceChanged() {
            stage.play("thinkDance", stage.store.thinkDance);
        }
        function onVoiceChanged() {
            stage.play("voice", stage.store.voice);
        }
        function onChatLangChanged() {
            stage.play("chatLang", stage.store.chatLang);
        }
        function onVoiceEngineChanged() {
            stage.play("voiceEngine", stage.store.voiceEngine);
        }
        function onExpressiveVoiceChanged() {
            stage.play("expressiveVoice", stage.store.expressiveVoice);
        }
        function onSpeakLangChanged() {
            stage.play("speakLang", stage.store.speakLang);
        }
        function onVoiceLangChanged() {
            stage.play("voiceLang", stage.store.voiceLang);
        }
        function onDictationEngineChanged() {
            stage.play("dictationEngine", stage.store.dictationEngine);
        }
        function onShortcutChanged() {
            stage.play("shortcut", stage.store.shortcut);
        }
        function onWinterOutfitChanged() {
            stage.play("winterOutfit", stage.store.winterOutfit, {
                "winter": stage.winter
            });
        }
        function onModelChanged() {
            const s = stage.store, l = stage.link;
            const name = l.models.find(m => m.provider === s.provider && m.id === s.model)?.name ?? s.model;
            const local = ["llama", "ollama", "lmstudio"].includes(s.provider);
            stage.play(s.provider === "llama" ? "local" : "brain", s.provider, {
                "model": name,
                "provider": (l.providers.find(p => p.id === s.provider)?.name ?? s.provider) + (local ? ", on this PC" : "")
            });
        }
    }
    property bool linkSettled: false
    Timer {
        running: stage.link.connected
        interval: 1500
        onTriggered: stage.linkSettled = true
    }
    Connections {
        target: stage.link
        function onTrustLevelChanged() {
            if (stage.linkSettled)
                stage.play("trust", stage.link.trustLevel);
        }
    }
}
