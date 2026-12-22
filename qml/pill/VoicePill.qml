import QtQuick
import "../common"
import "../chat"
import "../mini"
import "../face/weather.mjs" as Weather

// BMO speaking, as the closed Island shows him (IslandSlot lends it the power menu's compact face; Voiced.qml says
// when): his face with its lips on his voice, the wave from his mouth, Stop. Collapsed, the Island has no layer that
// catches a click elsewhere: your apps keep the pointer while he talks. A click on him or his wave opens the chat on
// his answer; Stop quiets him. On a side bar, his face alone. The Island sizes the pill from
// the length it is told, as DMS's own compact faces tell theirs.
Item {
    id: pill

    // Presence: his voice (speaking, and each sentence's mouth), and the settings his faces follow
    required property var presence
    // that Island's controller; none in a test of the pill alone
    property var controller: null
    readonly property bool vertical: controller?.isVertical === true
    // the Island's thickness: his face fits in it, as by the clock
    readonly property real thick: vertical ? width : height
    // how open his mouth is, newest last
    property var wave: []
    // the weather he just read (Weather.miniSign: scene, line, mood), shown beside his face; null: none
    property var weather: null
    // its icon's clock: a 2 s loop
    property real signAt: 0

    signal stopAsked
    signal chatAsked

    function report() {
        controller?.setDestinationContentLength?.("powermenu", vertical ? face.height : row.implicitWidth);
    }
    onVerticalChanged: report()
    onControllerChanged: report()
    Component.onCompleted: {
        report();
        // the sentences that came before the Island folded to the pill
        for (const m of presence?.mouths ?? [])
            face.speak(m.at, m.shapes, m.len, m.mood);
    }
    Accessible.role: Accessible.Pane
    Accessible.name: "BMO is speaking"

    MouseArea {
        anchors.fill: parent
        cursorShape: Qt.PointingHandCursor
        onClicked: pill.chatAsked()
    }

    Row {
        id: row
        anchors.centerIn: parent
        spacing: 8
        onImplicitWidthChanged: pill.report()

        MiniFace {
            id: face
            objectName: "face"
            anchors.verticalCenter: parent.verticalCenter
            height: Math.max(12, Math.min(28, pill.thick - 4))
            width: Math.round(height * 34 / 28)
            face: pill.weather?.mood ?? "idle"
            style: pill.presence?.settings?.miniStyle ?? "smooth"
            comic: pill.presence?.settings?.comic ?? false
            running: pill.visible
            onClicked: pill.chatAsked()
        }
        Canvas {
            id: sign
            objectName: "weatherSign"
            visible: !!pill.weather && !pill.vertical
            anchors.verticalCenter: parent.verticalCenter
            width: face.height
            height: face.height
            onPaint: {
                const ctx = getContext("2d");
                ctx.reset();
                if (pill.weather)
                    Weather.drawMini(ctx, pill.weather.scene, pill.signAt, width / 22, pill.presence?.settings?.comic ?? false);
            }
        }
        Text {
            objectName: "weatherLine"
            visible: sign.visible
            anchors.verticalCenter: parent.verticalCenter
            text: pill.weather?.line ?? ""
            // the Island's surface follows the theme: its text colour, as DMS's own compact faces
            color: M3E.color.onSurface
            font.pixelSize: Math.round(face.height * 12 / 22)
            font.weight: Font.Medium
        }
        LevelBars {
            visible: !pill.vertical && !pill.weather
            anchors.verticalCenter: parent.verticalCenter
            count: 12
            barWidth: 3
            spacing: 2
            maxHeight: Math.round(face.height * 0.7)
            levels: pill.wave
            color: M3E.bmo.primary
        }
        M3Button {
            // Stop while he speaks; the weather alone has nothing to stop
            visible: !pill.vertical && (!pill.weather || pill.presence?.speaking === true)
            anchors.verticalCenter: parent.verticalCenter
            width: Math.min(M3E.size.buttonXS, pill.thick)
            height: width
            variant: "standard"
            icon: "stop_circle"
            Accessible.name: "Stop talking"
            onClicked: pill.stopAsked()
        }
    }

    // the weather icon's loop: 30 drawings a second (Spider-Verse holds each for 1/12 s itself)
    Timer {
        interval: 33
        repeat: true
        running: sign.visible && pill.visible
        onTriggered: {
            pill.signAt = (pill.signAt + interval / 1000) % 2;
            sign.requestPaint();
        }
    }
    onWeatherChanged: {
        signAt = 0;
        sign.requestPaint();
    }

    // the wave: his mouth's opening every 60 ms
    Timer {
        interval: 60
        repeat: true
        running: pill.visible && !pill.vertical
        onTriggered: {
            const l = face.lips, w = pill.wave.length >= 12 ? pill.wave.slice(1) : pill.wave.slice();
            w.push(l ? Math.min(1, (l.up + l.dn) / 0.066) : 0);
            pill.wave = w;
        }
    }
    Connections {
        target: pill.presence
        ignoreUnknownSignals: true
        function onSpoke(at, shapes, len, mood) {
            face.speak(at, shapes, len, mood);
        }
        function onHushed() {
            face.hush();
        }
    }
}
