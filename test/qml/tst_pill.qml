import QtQuick
import QtTest
import "../../qml/common"
import "../../qml/pill"

// His pill (qml/pill/VoicePill.qml) in the closed Island: its length told to the Island, his lips and wave on his
// voice, Stop, a click on him opens the chat. Run by qmltestrunner (pill.test.ts); the picture lands in
// test/qml/out/pill.png.
Item {
    id: root

    width: 720
    height: 300

    // DMS's fonts when they are installed: its type and the icons' font
    FontLoader {
        source: "file:///usr/share/quickshell/dms/DCommon/assets/fonts/google-sans-flex/GoogleSansFlex.ttf"
    }
    FontLoader {
        source: "file:///usr/share/quickshell/dms/DCommon/assets/fonts/material-design-icons/variablefont/MaterialSymbolsRounded[FILL,GRAD,opsz,wght].ttf"
    }

    // his pill's stand-ins: Presence (his voice) and the closed Island's controller, which keeps the length it is told
    QtObject {
        id: fakePresence
        property var settings: null
        property var mouths: [
            {
                "at": Date.now(),
                "shapes": [[0, "open", 1], [400, "mid", 0.6], [800, "open", 1], [1200, "wide", 0.8]],
                "len": 20000,
                "mood": "happy"
            }
        ]
        signal spoke(real at, var shapes, real len, string mood)
        signal hushed
    }
    QtObject {
        id: fakeController
        property bool isVertical: false
        property real told: 0
        function setDestinationContentLength(activity, length) {
            if (activity === "powermenu")
                told = length;
        }
    }
    // the closed Island: a compact face 32 high, as long as the pill says
    Rectangle {
        id: closed
        x: Math.round((root.width - width) / 2)
        y: root.height - height - 8
        width: fakeController.told + 2 * 24
        height: 32
        radius: height / 2
        color: M3E.color.surfaceContainer
        VoicePill {
            id: pill
            anchors.fill: parent
            presence: fakePresence
            controller: fakeController
        }
    }
    SignalSpy {
        id: stops
        target: pill
        signalName: "stopAsked"
    }
    SignalSpy {
        id: opens
        target: pill
        signalName: "chatAsked"
    }

    TestCase {
        name: "Pill"
        when: windowShown

        function test_his_pill_speaks_stops_and_opens_the_chat() {
            // the Island is told its length; his face fits in it
            verify(fakeController.told > 60, fakeController.told);
            const face = findChild(pill, "face");
            compare(face.height, 28);
            // the sentence that came before the pill: his lips move, and the wave follows them
            tryVerify(() => face.lips !== null, 1000);
            tryVerify(() => pill.wave.some(v => v > 0.2), 2000);
            let saved = false;
            closed.grabToImage(r => {
                r.saveToFile(Qt.resolvedUrl("out/pill.png").toString().replace("file://", ""));
                saved = true;
            });
            tryVerify(() => saved, 3000);
            // Stop on the right, the chat on him
            mouseClick(closed, closed.width - 24 - 16, closed.height / 2);
            compare(stops.count, 1);
            compare(opens.count, 0);
            mouseClick(face);
            compare(opens.count, 1);
            fakePresence.hushed();
            compare(face.lips, null);
        }

        function test_the_weather_shows_its_sign_and_line_beside_his_face() {
            pill.weather = {
                "scene": "rain",
                "line": "Il pleut, 12°",
                "mood": "content"
            };
            const sign = findChild(pill, "weatherSign"), line = findChild(pill, "weatherLine"), face = findChild(pill, "face");
            verify(sign.visible && line.visible);
            compare(line.text, "Il pleut, 12°");
            compare(face.face, "content");
            compare(sign.height, face.height);
            // the Island is told the longer pill: his line fits
            tryVerify(() => fakeController.told >= face.width + sign.width + line.contentWidth + 16, 1000, String(fakeController.told));
            let saved = false;
            closed.grabToImage(r => {
                r.saveToFile(Qt.resolvedUrl("out/pill-weather.png").toString().replace("file://", ""));
                saved = true;
            });
            tryVerify(() => saved, 3000);
            pill.weather = null;
            verify(!sign.visible && !line.visible);
            compare(face.face, "idle");
        }
    }
}
