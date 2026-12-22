import QtQuick
import "../../qml/face/dance.mjs" as Dance
import "../../qml/face/swap-comic.mjs" as SwapComic

// Draws the face at fixed clock times and saves each frame, for the render tests (run.ts).
// Arguments, after `--`: the face's URL and the folder the PNGs go to. Only the face's public
// API is used (the one the chat uses), so the harness outlives a refactor of its insides.
Window {
    id: harness

    readonly property var args: Qt.application.arguments
    readonly property string faceUrl: args[args.length - 2]
    readonly property string outDir: args[args.length - 1]
    // the mouths of his voice (the protocol's visemes but rest)
    readonly property var visemes: ["closed", "fv", "open", "mid", "wide", "round", "pucker", "tongue", "th"]

    // Each case starts from a fresh face; setup puts it in the state to draw
    readonly property var cases: [
        {
            "name": "idle",
            "setup": f => {
                f.t = 0.5;
            }
        },
        {
            "name": "idle-wave",
            "setup": f => {
                f.t = 11.0;
            }
        },
        {
            "name": "dance-talk",
            "setup": f => {
                f.dancing = true;
                f.busyW = 1;
                f.talking = true;
                f.t = 2.3;
            }
        },
        {
            "name": "backflip",
            "setup": f => {
                f.t = 0.5;
                f.doAct("backflip", "");
                f.clock = 0.75;
            }
        },
        {
            "name": "cartwheel",
            "setup": f => {
                f.t = 0.5;
                f.doAct("cartwheel", "");
                f.clock = 0.8;
            }
        },
        {
            "name": "wave-mood",
            "setup": f => {
                f.t = 0.5;
                f.doAct("wave", "surprised");
                f.clock = 0.6;
            }
        },
        {
            "name": "keys",
            "setup": f => {
                f.t = 0.5;
                f.doAct("", "", [
                    {
                        "t": 0.4,
                        "turn": 1.2,
                        "lean": 0.4,
                        "lift": 0.2,
                        "armL": 2.6,
                        "mood": "wink"
                    }
                ]);
                f.clock = 0.4;
            }
        },
        // the weather act: his umbrella open in the rain, the sun's glasses on him, a Spider-Verse freeze in the snow
        {
            "name": "weather-rain",
            "setup": f => {
                f.t = 0.5;
                f.weatherScene = "rain";
                f.doAct("weather", "");
                f.clock = 2.0;
            }
        },
        {
            "name": "weather-sun",
            "setup": f => {
                f.t = 0.5;
                f.weatherScene = "sun";
                f.doAct("weather", "");
                f.clock = 1.9;
            }
        },
        {
            "name": "sv-weather-storm",
            "setup": f => {
                f.comic = true;
                f.poseRate = 12;
                f.t = 0.5;
                f.weatherScene = "storm";
                f.doAct("weather", "");
                f.clock = 1.0;
            }
        },
        // at night clouds and wind keep the moon and the night sky, never the sun
        {
            "name": "weather-nightclouds",
            "setup": f => {
                f.t = 0.5;
                f.weatherScene = "nightclouds";
                f.doAct("weather", "");
                f.clock = 3.3;
            }
        },
        {
            "name": "sv-weather-nightwind",
            "setup": f => {
                f.comic = true;
                f.poseRate = 12;
                f.t = 0.5;
                f.weatherScene = "nightwind";
                f.doAct("weather", "");
                f.clock = 1.9;
            }
        },
        {
            "name": "frontflip-x5",
            "setup": f => {
                f.t = 0.5;
                f.doAct("frontflip", "", null, null, 5);
                f.clock = 4.0;
            }
        },
        {
            "name": "frontflip-x5-dizzy",
            "setup": f => {
                f.t = 0.5;
                f.doAct("frontflip", "", null, null, 5);
                f.clock = 9.2;
            }
        },
        {
            "name": "hey",
            "setup": f => {
                f.t = 0.5;
                f.doAct("hey", "");
                f.clock = 1.5;
            }
        },
        {
            "name": "rizz-brow",
            "setup": f => {
                f.t = 0.5;
                f.rizzLine = "T'es en manque hein !";
                f.doAct("rizz", "");
                f.clock = 0.4;
            }
        },
        {
            "name": "rizz",
            "setup": f => {
                f.t = 0.5;
                f.rizzLine = "T'es en manque hein !";
                f.doAct("rizz", "");
                f.clock = 1.5;
            }
        },
        // the winter sweater: worn at rest and from the back, stuck on his head, pulled down, the comic freeze frame,
        // in a dance with his arms up, its back lifted off the open hatch in the swap, and taken off, folded in his hands
        {
            "name": "sweater",
            "setup": f => {
                f.sweater = true;
                f.t = 0.5;
            }
        },
        {
            "name": "sweater-back",
            "setup": f => {
                f.sweater = true;
                f.t = 0.5;
                f.yawOff = 2.4;
                // his feet came round with him, as they do under a real drag (realism.mjs)
                f.grabS.fy = [2.4, 2.4];
            }
        },
        {
            "name": "sweater-stuck",
            "setup": f => {
                f.sweater = true;
                f.t = 0.5;
                f.doAct("sweater", "");
                f.clock = 1.0;
            }
        },
        {
            "name": "sweater-pull",
            "setup": f => {
                f.sweater = true;
                f.t = 0.5;
                f.doAct("sweater", "");
                f.clock = 1.7;
            }
        },
        {
            "name": "sv-sweater-held",
            "setup": f => {
                f.comic = true;
                f.poseRate = 12;
                f.sweater = true;
                f.t = 0.5;
                f.doAct("sweater", "");
                f.clock = 2.4;
            }
        },
        {
            "name": "sweater-swap",
            "setup": f => {
                f.sweater = true;
                f.t = 0.5;
                f.play("swap");
                f.sceneT = 5.0;
            }
        },
        {
            "name": "sweater-off",
            "setup": f => {
                f.sweater = true;
                f.t = 0.5;
                f.doAct("sweaterOff", "");
                f.clock = 2.0;
            }
        },
        {
            "name": "sweater-dance",
            "setup": f => {
                f.sweater = true;
                harness.dance(f, 0.5, {
                    "move": {
                        "name": "hands"
                    },
                    "energy": 1
                });
            }
        },
        {
            "name": "fart",
            "setup": f => {
                f.t = 0.5;
                f.doAct("fart", "");
                f.clock = 1.6;
            }
        },
        {
            "name": "fall-dizzy",
            "setup": f => {
                f.t = 0.5;
                f.fall(1, 0, "dizzy");
                f.clock = 1.2;
            }
        },
        {
            "name": "fall-sit",
            "setup": f => {
                f.t = 0.5;
                f.fall(-1, 0, "sit");
                f.clock = 0.5;
            }
        },
        {
            "name": "fall-head",
            "setup": f => {
                f.t = 0.5;
                f.fall(0, 1, "head");
                f.clock = 1.0;
            }
        },
        {
            "name": "swap-walk",
            "setup": f => {
                f.t = 0.5;
                f.play("swap");
                f.sceneT = 2.2;
            }
        },
        {
            "name": "swap-hatch",
            "setup": f => {
                f.t = 0.5;
                f.play("swap");
                f.sceneT = 5.0;
            }
        },
        {
            "name": "swap-lying",
            "setup": f => {
                f.t = 0.5;
                f.play("swap");
                f.sceneT = 7.0;
            }
        },
        {
            "name": "swap-leap",
            "setup": f => {
                f.t = 0.5;
                f.play("swap");
                f.sceneT = 8.9;
            }
        },
        {
            "name": "sv-idle",
            "setup": f => {
                f.comic = true;
                f.poseRate = 12;
                f.t = 1.0;
            }
        },
        {
            "name": "sv-backflip-held",
            "setup": f => {
                f.comic = true;
                f.poseRate = 12;
                f.t = 0.5;
                f.doAct("backflip", "");
                f.clock = 1.2;
            }
        },
        {
            "name": "sv-cartwheel-smear",
            "setup": f => {
                f.comic = true;
                f.poseRate = 12;
                f.t = 0.5;
                f.doAct("cartwheel", "");
                f.clock = 0.55;
            }
        },
        {
            "name": "sv-hey-held",
            "setup": f => {
                f.comic = true;
                f.poseRate = 12;
                f.t = 0.5;
                f.doAct("hey", "");
                f.clock = 1.8;
            }
        },
        {
            "name": "sv-rizz-held",
            "setup": f => {
                f.comic = true;
                f.poseRate = 12;
                f.t = 0.5;
                f.rizzLine = "T'es en manque hein !";
                f.doAct("rizz", "");
                f.clock = 1.4;
                f.t = 1.9;
            }
        },
        // the freeze frame holds 1.1 s longer than the move's clock it takes up: at 3.85 s the gag is over
        {
            "name": "sv-rizz-over",
            "setup": f => {
                f.comic = true;
                f.poseRate = 12;
                f.t = 5;
                f.rizzLine = "T'es en manque hein !";
                f.doAct("rizz", "");
                f.clock = 3.85;
                f.t = 7.75;
            }
        },
        {
            "name": "sv-fall-back",
            "setup": f => {
                f.comic = true;
                f.poseRate = 12;
                f.t = 0.5;
                f.fall(1, -1, "back");
                f.clock = 0.8;
            }
        },
        {
            "name": "sv-swap-catch",
            "setup": f => {
                f.comic = true;
                f.poseRate = 12;
                f.t = 0.5;
                f.play("swap");
                f.sceneT = SwapComic.sceneTime(SwapComic.MOMENTS[0].t, 0.92); // qmllint disable missing-property
            }
        },
        {
            "name": "sv-swap-glitch",
            "setup": f => {
                f.comic = true;
                f.poseRate = 12;
                f.t = 0.5;
                f.play("swap");
                f.sceneT = SwapComic.sceneTime(6.6); // qmllint disable missing-property
            }
        },
        {
            "name": "sv-swap-leap",
            "setup": f => {
                f.comic = true;
                f.poseRate = 12;
                f.t = 0.5;
                f.play("swap");
                f.sceneT = SwapComic.sceneTime(SwapComic.MOMENTS[4].t, 0.01); // qmllint disable missing-property
            }
        },
        {
            "name": "sv-swap-throw-held",
            "setup": f => {
                f.comic = true;
                f.poseRate = 12;
                f.t = 0.5;
                f.play("swap");
                f.sceneT = SwapComic.sceneTime(SwapComic.MOMENTS[1].t, 0.88); // qmllint disable missing-property
            }
        }
    ].concat(harness.visemes.map(v => ({
                "name": "talk-" + v,
                "setup": f => {
                    f.t = 0.5;
                    f.speakAt(-0.5, [[0, v, 1]], 2000, "");
                }
            })), harness.visemes.map(v => ({
                "name": "sv-talk-" + v,
                "setup": f => {
                    f.comic = true;
                    f.poseRate = 12;
                    f.t = 1.0;
                    f.speakAt(-0.5, [[0, v, 1]], 2000, "");
                }
            })), ["happy", "sad"].map(mood => ({
                "name": "talk-" + mood,
                "setup": f => {
                    f.t = 0.5;
                    f.speakAt(-0.5, [[0, "open", 1], [1000, "rest", 1]], 2000, mood);
                }
            })), [["walk", 0.5], ["sway", 0], ["groove", 0.5], ["reach", 0.5], ["shy", 1], ["steps", 0.5], ["robot", 0.5], ["hands", 0.5], ["spin", 1.8]].map(m => ({
                "name": "dance-" + m[0],
                "setup": f => harness.dance(f, m[1], {
                        "move": {
                            "name": m[0]
                        },
                        "energy": m[0] === "hands" ? 1 : 0.5
                    })
            })), [
        {
            "name": "dance-groove-front",
            "setup": f => harness.dance(f, 1.5, {
                    "move": {
                        "name": "groove",
                        "view": -0.45
                    }
                })
        },
        {
            "name": "dance-groove-mirror",
            "setup": f => harness.dance(f, 0.5, {
                    "move": {
                        "name": "groove",
                        "m": -1
                    }
                })
        },
        {
            // seed 1 turns from three-quarters to the front across the set that starts on beat 40
            "name": "dance-set-blend",
            "setup": f => harness.dance(f, 39.6, {})
        },
        {
            "name": "dance-in",
            "setup": f => {
                harness.dance(f, 2.5, {
                    "move": {
                        "name": "groove"
                    }
                });
                f.grooveW = 0.5;
            }
        },
        {
            "name": "dance-calm-voice",
            "setup": f => {
                harness.dance(f, 0.5, {
                    "move": {
                        "name": "groove"
                    }
                });
                f.calmW = 1;
                f.speakAt(f.clock - 0.5, [[0, "open", 1]], 2000, "");
            }
        },
        {
            "name": "sv-dance",
            "setup": f => {
                f.comic = true;
                f.poseRate = 12;
                harness.dance(f, 2.5, {
                    "move": {
                        "name": "steps"
                    }
                });
            }
        },
        {
            "name": "sv-dance-hold",
            "setup": f => {
                f.comic = true;
                f.poseRate = 12;
                harness.dance(f, 42.5, {});
                f.clock = 100.2;
                f.grooveHold = {
                    "from": 100,
                    "t": f.t,
                    "mo": Dance.holdBetween(1, 0.5, 42, 43) // qmllint disable missing-property
                };
            }
        },
        {
            "name": "sv-dance-panel-pop",
            "setup": f => {
                f.comic = true;
                f.poseRate = 12;
                harness.dance(f, 42.5, {});
                f.clock = 100.1;
                f.grooveHold = {
                    "from": 100,
                    "t": f.t,
                    "mo": Dance.holdBetween(1, 0.5, 42, 43, 110 / 60) // qmllint disable missing-property
                };
            }
        },
        {
            "name": "sv-dance-panel-pulse",
            "setup": f => {
                f.comic = true;
                f.poseRate = 12;
                harness.dance(f, 42.5, {});
                f.clock = 100.5;
                f.grooveHold = {
                    "from": 100,
                    "t": f.t,
                    "mo": Dance.holdBetween(1, 0.5, 42, 43, 110 / 60) // qmllint disable missing-property
                };
            }
        },
        {
            "name": "tv-sit",
            "setup": f => {
                f.t = 5;
                f.tv = true;
                f.tvW = 1;
                f.art = {
                    "url": Qt.resolvedUrl("thumb.png"),
                    "w": 320,
                    "h": 180
                };
                f.artK = 1;
                f.artPlaying = true;
                f.screenHover = true;
            }
        },
        {
            "name": "cover-flash",
            "setup": f => {
                harness.dance(f, 1, {
                    "move": {
                        "name": "sway"
                    }
                });
                f.art = {
                    "url": Qt.resolvedUrl("cover.png"),
                    "w": 200,
                    "h": 200
                };
                f.artK = 0.8;
            }
        },
        {
            // the same picture announced at another size (the canvas kept the first load): it is loaded again at
            // its size and shows, with all of him
            "name": "art-resized",
            "setup": f => {
                f.t = 0.5;
                f.art = {
                    "url": Qt.resolvedUrl("cover.png"),
                    "w": 400,
                    "h": 100
                };
                f.art = {
                    "url": Qt.resolvedUrl("cover.png"),
                    "w": 200,
                    "h": 200
                };
                f.artK = 1;
            }
        },
        {
            // a video's wide thumbnail, then a tall poster as a data: URL (Jellyfin's): the poster, cut to his
            // screen, and the rest of him drawn
            "name": "tv-poster-data",
            "setup": f => {
                f.t = 5;
                f.tv = true;
                f.tvW = 1;
                f.art = {
                    "url": Qt.resolvedUrl("thumb.png"),
                    "w": 320,
                    "h": 180
                };
                f.art = {
                    "url": harness.poster,
                    "w": 200,
                    "h": 300
                };
                f.artK = 1;
            }
        },
        // in front of a video, a move stands him up; after it he hops back into his seat facing us
        {
            "name": "tv-after-manual-hop",
            "setup": f => harness.afterAct(f, () => f.doAct("skate", "", null, {
                        "words": "manual:clean"
                    }), 0.3)
        },
        {
            "name": "tv-after-manual",
            "setup": f => harness.afterAct(f, () => f.doAct("skate", "", null, {
                        "words": "manual:clean"
                    }), 1.5)
        },
        {
            "name": "tv-after-180",
            "setup": f => harness.afterAct(f, () => f.doAct("skate", "", null, {
                        "words": "frontside_180:clean"
                    }), 1.5)
        },
        {
            "name": "tv-after-fall",
            "setup": f => harness.afterAct(f, () => f.fall(1, 0, "sit"), 1.5)
        },
        // his face replaces the picture while he does a move in front of a video
        {
            "name": "tv-move-face",
            "setup": f => {
                harness.afterAct(f, () => {}, 0);
                f.doAct("backflip", "");
                harness.run(f, 0.3);
                f.artK = 1;
            }
        },
        // the old TV's switch: the picture squeezed to a line, the line shrunk toward a dot, the picture opening
        {
            "name": "tv-off-squeeze",
            "setup": f => harness.tube(f, "off", 0.05)
        },
        {
            "name": "tv-off-line",
            "setup": f => harness.tube(f, "off", 0.1)
        },
        {
            "name": "tv-on-open",
            "setup": f => harness.tube(f, "on", 0.15)
        },
        {
            "name": "sv-tv-off-line",
            "setup": f => {
                f.comic = true;
                f.poseRate = 12;
                harness.tube(f, "off", 0.1);
            }
        },
        // the video paused: he stood up, himself again
        {
            "name": "tv-paused-stand",
            "setup": f => {
                harness.afterAct(f, () => {}, 0);
                f.artPlaying = false;
                harness.run(f, 1.5);
                f.artK = 1;
            }
        }
    ])
    property int index: -1
    // a tall poster as a data: URL, as Jellyfin gives a video's picture
    readonly property string poster: {
        const x = new XMLHttpRequest();
        x.open("GET", Qt.resolvedUrl("poster.datauri"), false);
        x.send();
        return x.responseText.trim();
    }

    // runs the face's clocks s seconds at 60 frames a second
    function run(f, s) {
        for (let i = 0; i < Math.round(s * 60); i++)
            f.step(1 / 60);
    }
    // seated in front of a video with its picture, he does what act() starts; drawn after seconds past its end
    function afterAct(f, act, after) {
        f.t = 5;
        f.tv = true;
        f.artPlaying = true;
        f.art = {
            "url": Qt.resolvedUrl("thumb.png"),
            "w": 320,
            "h": 180
        };
        run(f, 2);
        act();
        run(f, f.actLen + f.holdLen() + after);
        f.artK = 1;
    }

    // seated in front of a playing video, s seconds into the switch dir ("off": picture to face, "on": face to
    // picture)
    function tube(f, dir, s) {
        f.t = 5;
        f.clock = 10;
        f.tv = true;
        f.artPlaying = true;
        f.tvW = 1;
        f.art = {
            "url": Qt.resolvedUrl("thumb.png"),
            "w": 320,
            "h": 180
        };
        f.artK = 1;
        f.tvScreen = dir === "off" ? "face" : "art";
        f.tvTube = dir;
        f.tvAt = 10 - s;
    }
    // a face dancing at beat b of a song at 110 BPM (seed 1); g: more of the groove (move, energy)
    function dance(f, b, g) {
        f.t = 10 + b * 60 / 110;
        f.clock = f.t;
        f.groove = Object.assign({
            "bpm": 110,
            "t0": 10,
            "b0": 0,
            "energy": 0.5,
            "seed": 1
        }, g);
        f.grooveW = 1;
    }

    width: 320
    height: 360
    visible: true
    color: "transparent"

    // a fresh face, frozen, set up for the case and painted
    function start(face) {
        face.playing = false;
        cases[index].setup(face);
        face.painted.connect(settle.restart);
        face.redraw();
    }
    function save(face, file) {
        face.grabToImage(r => {
            r.saveToFile(file);
            next();
        });
    }
    function next() {
        index++;
        if (index >= cases.length) {
            Qt.quit();
            return;
        }
        loader.source = "";
        loader.source = faceUrl;
    }

    Loader {
        id: loader
        anchors.fill: parent
        onLoaded: harness.start(item)
    }
    // the pointer is no part of a frame: a hover Qt sends at its last place (off his screen, before or after the
    // paint, as the load goes) would undo the screenHover a case sets. This takes every hover over the face
    MouseArea {
        anchors.fill: parent
        hoverEnabled: true
    }
    // the threaded canvas hands its picture to the scene graph a little after it painted
    Timer {
        id: settle
        interval: 150
        onTriggered: {
            const name = harness.cases[harness.index].name;
            harness.save(loader.item, harness.outDir + "/" + name + ".png");
        }
    }
    Component.onCompleted: next()
}
