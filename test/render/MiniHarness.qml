import QtQuick

// Draws BMO's bar face (qml/mini/MiniFace.qml) in each state and saves each frame, for the render tests (run.ts):
// 4 times his real size so the faces can be looked at, and one frame at 1x. Arguments, after `--`: the face's
// URL and the folder the PNGs go to.
Window {
    id: harness

    readonly property var args: Qt.application.arguments
    readonly property string faceUrl: args[args.length - 2]
    readonly property string outDir: args[args.length - 1]
    // each case: the face's properties, and its scale (4 by default)
    // a sentence being said: an open a at 0.5 s, sad
    readonly property var talk: ({
            "talkAt": 0.5,
            "mouthTracks": [
                {
                    "from": 0,
                    "len": 2,
                    "shapes": [[0, "open", 1]],
                    "mood": "sad"
                }
            ]
        })
    readonly property var cases: [
        {
            "name": "mini-smooth-talk",
            "props": Object.assign({
                "style": "smooth"
            }, talk)
        },
        {
            "name": "mini-pixel-talk",
            "props": Object.assign({
                "style": "pixel"
            }, talk)
        },
        {
            "name": "mini-smooth-idle",
            "props": {
                "style": "smooth",
                "face": "idle"
            }
        },
        {
            "name": "mini-smooth-blink",
            "props": {
                "style": "smooth",
                "face": "blink"
            }
        },
        {
            "name": "mini-smooth-content",
            "props": {
                "style": "smooth",
                "face": "content"
            }
        },
        {
            "name": "mini-smooth-sleep",
            "props": {
                "style": "smooth",
                "face": "sleep"
            }
        },
        {
            "name": "mini-smooth-happy",
            "props": {
                "style": "smooth",
                "face": "happy"
            }
        },
        {
            "name": "mini-smooth-joy",
            "props": {
                "style": "smooth",
                "face": "joy"
            }
        },
        {
            "name": "mini-smooth-wow",
            "props": {
                "style": "smooth",
                "face": "wow"
            }
        },
        {
            "name": "mini-smooth-alert",
            "props": {
                "style": "smooth",
                "face": "alert"
            }
        },
        {
            "name": "mini-smooth-think",
            "props": {
                "style": "smooth",
                "face": "think"
            }
        },
        {
            "name": "mini-smooth-look",
            "props": {
                "style": "smooth",
                "face": "idle",
                "lookX": 1,
                "lookY": 0.6
            }
        },
        {
            "name": "mini-smooth-standby",
            "props": {
                "style": "smooth",
                "face": "idle",
                "lit": false,
                "sign": ""
            }
        },
        {
            "name": "mini-smooth-standby-note",
            "props": {
                "style": "smooth",
                "face": "idle",
                "lit": false,
                "sign": "note"
            }
        },
        {
            "name": "mini-smooth-standby-bell",
            "props": {
                "style": "smooth",
                "face": "idle",
                "lit": false,
                "sign": "bell"
            }
        },
        {
            "name": "mini-smooth-standby-dots",
            "props": {
                "style": "smooth",
                "face": "idle",
                "lit": false,
                "sign": "dots"
            }
        },
        {
            "name": "mini-smooth-standby-bubble",
            "props": {
                "style": "smooth",
                "face": "idle",
                "lit": false,
                "sign": "bubble"
            }
        },
        {
            "name": "mini-smooth-asleep",
            "props": {
                "style": "smooth",
                "face": "idle",
                "lit": false,
                "asleep": true,
                "sign": "zz"
            }
        },
        {
            "name": "mini-smooth-lit-note",
            "props": {
                "style": "smooth",
                "face": "happy",
                "sign": "note"
            }
        },
        {
            "name": "mini-pixel-idle",
            "props": {
                "style": "pixel",
                "face": "idle"
            }
        },
        {
            "name": "mini-pixel-blink",
            "props": {
                "style": "pixel",
                "face": "blink"
            }
        },
        {
            "name": "mini-pixel-content",
            "props": {
                "style": "pixel",
                "face": "content"
            }
        },
        {
            "name": "mini-pixel-sleep",
            "props": {
                "style": "pixel",
                "face": "sleep"
            }
        },
        {
            "name": "mini-pixel-happy",
            "props": {
                "style": "pixel",
                "face": "happy"
            }
        },
        {
            "name": "mini-pixel-joy",
            "props": {
                "style": "pixel",
                "face": "joy"
            }
        },
        {
            "name": "mini-pixel-wow",
            "props": {
                "style": "pixel",
                "face": "wow"
            }
        },
        {
            "name": "mini-pixel-alert",
            "props": {
                "style": "pixel",
                "face": "alert"
            }
        },
        {
            "name": "mini-pixel-think",
            "props": {
                "style": "pixel",
                "face": "think"
            }
        },
        {
            "name": "mini-pixel-look",
            "props": {
                "style": "pixel",
                "face": "idle",
                "lookX": 1,
                "lookY": 0.6
            }
        },
        {
            "name": "mini-pixel-standby",
            "props": {
                "style": "pixel",
                "face": "idle",
                "lit": false,
                "sign": ""
            }
        },
        {
            "name": "mini-pixel-standby-note",
            "props": {
                "style": "pixel",
                "face": "idle",
                "lit": false,
                "sign": "note"
            }
        },
        {
            "name": "mini-pixel-standby-bell",
            "props": {
                "style": "pixel",
                "face": "idle",
                "lit": false,
                "sign": "bell"
            }
        },
        {
            "name": "mini-pixel-standby-dots",
            "props": {
                "style": "pixel",
                "face": "idle",
                "lit": false,
                "sign": "dots"
            }
        },
        {
            "name": "mini-pixel-standby-bubble",
            "props": {
                "style": "pixel",
                "face": "idle",
                "lit": false,
                "sign": "bubble"
            }
        },
        {
            "name": "mini-pixel-asleep",
            "props": {
                "style": "pixel",
                "face": "idle",
                "lit": false,
                "asleep": true,
                "sign": "zz"
            }
        },
        {
            "name": "mini-pixel-lit-note",
            "props": {
                "style": "pixel",
                "face": "happy",
                "sign": "note"
            }
        },
        {
            "name": "mini-smooth-weather-rain",
            "props": {
                "style": "smooth",
                "face": "content",
                "weather": {
                    "scene": "rain",
                    "line": "Il pleut, 12°",
                    "mood": "content"
                },
                "weatherAt": 0.5
            }
        },
        {
            "name": "mini-smooth-weather-nightclouds",
            "props": {
                "style": "smooth",
                "face": "content",
                "weather": {
                    "scene": "nightclouds",
                    "line": "Nuageux, 2°",
                    "mood": "content"
                },
                "weatherAt": 0.5
            }
        },
        {
            "name": "mini-comic-weather-rain",
            "props": {
                "style": "smooth",
                "comic": true,
                "face": "content",
                "weather": {
                    "scene": "rain",
                    "line": "Il pleut, 12°",
                    "mood": "content"
                },
                "weatherAt": 0.5
            }
        },
        {
            "name": "mini-pixel-weather-rain",
            "props": {
                "style": "pixel",
                "face": "content",
                "weather": {
                    "scene": "rain",
                    "line": "Il pleut, 12°",
                    "mood": "content"
                },
                "sign": "note"
            }
        },
        {
            "name": "mini-smooth-weather-rain-1x",
            "props": {
                "style": "smooth",
                "face": "content",
                "weather": {
                    "scene": "rain",
                    "line": "Il pleut, 12°",
                    "mood": "content"
                },
                "weatherAt": 0.5
            },
            "scale": 1
        },
        {
            "name": "mini-smooth-weather-nightclouds-1x",
            "props": {
                "style": "smooth",
                "face": "content",
                "weather": {
                    "scene": "nightclouds",
                    "line": "Nuageux, 2°",
                    "mood": "content"
                },
                "weatherAt": 0.5
            },
            "scale": 1
        },
        {
            "name": "mini-smooth-1x",
            "props": {
                "style": "smooth",
                "face": "idle"
            },
            "scale": 1
        },
        {
            "name": "mini-pixel-1x",
            "props": {
                "style": "pixel",
                "face": "idle"
            },
            "scale": 1
        }
    ]
    property int index: -1
    property var face: null
    property var component: null

    width: 160
    height: 130
    visible: true
    color: "#130e08"

    function next() {
        face?.destroy();
        index++;
        if (index >= cases.length) {
            Qt.quit();
            return;
        }
        const c = cases[index], k = c.scale ?? 4;
        face = harness.component.createObject(stage, Object.assign({
            "width": 34 * k,
            "height": 28 * k,
            "running": false
        }, c.props));
        settle.restart();
    }

    Item {
        id: stage
        x: 4
        y: 4
        width: 136
        height: 112
    }
    // the canvases hand their picture to the scene graph a little after they painted
    Timer {
        id: settle
        interval: 200
        onTriggered: harness.face.grabToImage(r => {
            r.saveToFile(harness.outDir + "/" + harness.cases[harness.index].name + ".png");
            harness.next();
        })
    }
    Component.onCompleted: {
        const c = Qt.createComponent(faceUrl);
        if (c.status !== Component.Ready)
            console.error(c.errorString());
        harness.component = c;
        next();
    }
}
