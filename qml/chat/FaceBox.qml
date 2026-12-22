import QtQuick
import "../face"

// Bmo's own box, on the left of the chat: he dances while he works, talks while the reply comes, leans in to
// listen, and says a line in a bubble (in English, like his voice) once he is up after a fall or after a gag.
Item {
    id: box

    property alias face: face
    // Settings › Motion, and what the chat is doing
    property alias poseRate: face.poseRate
    property alias comic: face.comic
    property alias dancing: face.dancing
    property alias talking: face.talking
    property alias seen: face.seen
    // the music: Dance while thinking, a video on (he sits and watches), its picture, playing or paused, and
    // how often to paint while he dances
    property alias thinkDance: face.thinkDance
    property alias tv: face.tv
    property alias art: face.art
    property alias artPlaying: face.artPlaying
    property alias danceFps: face.danceFps
    // his winter sweater, worn
    property alias sweater: face.sweater
    // a click on his screen while he watches: prev, toggle or next
    signal screenClicked(string what)
    property bool listening: false
    // a line shows in the bubble: the chat has him say it aloud
    signal said(string text)

    // knocked over: how he takes it (off his skateboard: skateLines)
    readonly property var skateLines: ({
            "vexed": ["The board cheated!", "It moved by itself, BMO swears."],
            "dazed": ["Ooh... is the board still spinning?", "BMO saw his whole life go by."],
            "laugh": ["Hehe! A pro fall!", "That was a new trick. Really."]
        })
    readonly property var fallLines: ({
            "vexed": ["Hey! BMO was dancing!", "Not nice! BMO was busy.", "Hey! No pushing BMO!"],
            "dazed": ["Ooh... BMO sees stars.", "Where am I? Oh, home."],
            "laugh": ["Hehe! Again!", "BMO did that on purpose. Really."]
        })
    // after the fart's sound
    readonly property var fartLines: ["Excuse BMO!", "Oops. Pardon me!", "Hehe. That was not BMO."]
    // said as he hits the ground, never the same twice in a row (the expressive voice replays kept takes of them)
    readonly property var ouchLines: ["Ouch!", "Ow!", "Oof!", "Owie!"]
    property string lastOuch: ""

    // a line in the bubble after delay ms; bubble false only says it (the hey face shows its own word); spoken:
    // what he says aloud when it is not the line itself (the rizz line is written in the reply's language), ""
    // nothing
    function sayLater(text, delay, bubble, spoken) {
        fallLine.text = text;
        fallSay.bubble = bubble !== false && text !== "";
        fallSay.spoken = spoken ?? text;
        fallSay.interval = Math.max(1, delay);
        fallSay.restart();
    }
    function pick(list) {
        return list[Math.floor(Math.random() * list.length)];
    }

    Face {
        id: face
        // his drawing sits high in its frame (room for the swap's jump): lowered to the box's middle
        anchors.fill: parent
        anchors.topMargin: 44
        weatherAbove: anchors.topMargin
        // once he is up, a line in a bubble over him
        onScreenClicked: what => box.screenClicked(what)
        onFell: (reaction, upAt, what, hitAt) => {
            box.sayLater(box.pick((what === "skate" ? box.skateLines : box.fallLines)[reaction]), upAt * 1000);
            // a beat early: his voice takes about that long to start
            ouchSay.interval = Math.max(1, hitAt * 1000 - 100);
            ouchSay.restart();
        }
        Timer {
            id: ouchSay
            onTriggered: {
                box.lastOuch = box.pick(box.ouchLines.filter(l => l !== box.lastOuch));
                box.said(box.lastOuch);
            }
        }
        Timer {
            id: fallSay
            property bool bubble: true
            property string spoken: ""
            onTriggered: {
                if (spoken)
                    box.said(spoken);
                if (!bubble)
                    return;
                fallBubble.opacity = 1;
                fallHide.restart();
            }
        }
        Timer {
            id: fallHide
            interval: 2600
            onTriggered: fallBubble.opacity = 0
        }
        Rectangle {
            id: fallBubble
            anchors.horizontalCenter: parent.horizontalCenter
            // a long line wraps, the bubble growing up
            y: -34 - (fallLine.lineCount - 1) * 15
            width: fallLine.width + 20
            height: fallLine.implicitHeight + 10
            radius: 10
            color: "#fffbe6"
            border.color: "#1c1c1c"
            border.width: 2
            opacity: 0
            visible: opacity > 0
            Behavior on opacity {
                NumberAnimation {
                    duration: 160
                }
            }
            Text {
                id: fallLine
                anchors.centerIn: parent
                width: Math.min(implicitWidth, box.width - 40)
                wrapMode: Text.Wrap
                horizontalAlignment: Text.AlignHCenter
                color: "#1c1c1c"
                font.pixelSize: 12
                font.weight: Font.Bold
            }
        }
        // he leans in on his own feet (realism.mjs)
        listening: box.listening
    }
}
