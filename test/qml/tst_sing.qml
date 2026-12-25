import QtQuick
import QtTest
import Quickshell
import "../../qml/chat"

// He sings (the real Client on stubs of DMS and Quickshell): a sing event hands the song to the face and marks him
// singing till its end, Voice Off too; a hush, or his voice going quiet, ends it at once; typing in the field (a
// recalled message too) does not. Run by qmltestrunner
// (sing.test.ts).
Item {
    id: root

    Client {
        id: daemon
        voice: "off"
    }
    Composer {
        id: composer
        width: 600
        client: daemon
    }
    Component {
        id: window
        Client {}
    }
    SignalSpy {
        id: sang
        target: daemon
        signalName: "sang"
    }

    TestCase {
        name: "Sing"

        function event(len) {
            return JSON.stringify({
                "type": "sing",
                "id": "we-wish-you",
                "title": "We Wish You a Merry Christmas",
                "at": Date.now(),
                "len": len,
                "bpm": 144,
                "lead": 0.5,
                "notes": [[500, 400]],
                "panels": []
            });
        }

        function test_singing() {
            daemon.handle(event(150));
            compare(sang.count, 1);
            compare(sang.signalArguments[0][0].id, "we-wish-you");
            verify(daemon.singing);
            // with Voice Off nothing says it ended: its length does
            tryCompare(daemon, "singing", false, 1000);

            daemon.handle(event(5000));
            verify(daemon.singing);
            daemon.hush();
            verify(!daemon.singing);

            daemon.handle(event(5000));
            daemon.handle(JSON.stringify({
                "type": "speaking",
                "on": false
            }));
            verify(!daemon.singing);
        }

        function sent(type) {
            // Object(): written is the stubs' own (test/qml/stubs), unknown to the real Quickshell qmllint reads
            return Object(Quickshell).written.filter(m => m.type === type);
        }
        function listen(on) {
            daemon.handle(JSON.stringify({
                "type": "listen",
                "on": on
            }));
        }

        // a click-to-talk left on when the Island or the window closes: the mic stops, the room is not recorded
        function test_closing_stops_the_mic() {
            daemon.chatOpen = true;
            listen(true);
            Object(Quickshell).written = [];
            daemon.chatOpen = false;
            verify(sent("listen").some(m => m.cancel), "the Island closed");
            listen(false);
            Object(Quickshell).written = [];
            daemon.chatOpen = true;
            daemon.chatOpen = false;
            compare(sent("listen").length, 0, "nothing to stop");

            const w = Object(window.createObject(root));
            w.handle(JSON.stringify({
                "type": "listen",
                "on": true
            }));
            Object(Quickshell).written = [];
            w.destroy();
            tryVerify(() => sent("listen").some(m => m.cancel), 1000, "the window closed");
        }

        // a config: the settings win over what the daemon had; Settings › Model only once the daemon knows its
        // provider, and once it is there nothing more is sent (the two would answer each other forever)
        function test_config_takes_the_settings() {
            const config = (model, providers) => daemon.handle(JSON.stringify({
                    "type": "config",
                    "voice": "always",
                    "voiceEngine": "auto",
                    "expressiveVoice": "hybrid-fish",
                    "speakLang": "en",
                    "chatLang": "fr",
                    "model": model,
                    "fast": false,
                    "models": [],
                    "providers": providers
                }));
            daemon.defaultModel = "m2";
            Object(Quickshell).written = [];
            config("m1", []);
            compare(sent("set"), [
                {
                    "type": "set",
                    "voice": "off"
                }
            ]);
            Object(Quickshell).written = [];
            config("m1", [
                {
                    "id": "claude"
                }
            ]);
            compare(sent("set").filter(m => m.model), [
                {
                    "type": "set",
                    "provider": "claude",
                    "model": "m2"
                }
            ]);
            Object(Quickshell).written = [];
            config("m2", [
                {
                    "id": "claude"
                }
            ]);
            compare(sent("set").filter(m => m.model), []);
            daemon.defaultModel = "";
        }

        // the daemon gone: no recording, no ask is left from it (it sends its live asks again)
        function test_a_lost_daemon_leaves_nothing_stuck() {
            // Object(): the stubs' Scope is an Item, its Socket among its resources
            const res = Object(daemon).resources;
            let socket = null;
            for (let i = 0; i < res.length; i++)
                if (res[i].parser !== undefined)
                    socket = res[i];
            daemon.chatOpen = true;
            listen(true);
            daemon.listenAsked = true;
            daemon.handle(JSON.stringify({
                "type": "ask",
                "id": "q1",
                "title": "Run"
            }));
            socket.connected = false;
            verify(!daemon.listening);
            verify(!daemon.listenAsked);
            compare(daemon.asks.length, 0);
            // the plugin's starter (common/Daemon.qml) starts the daemon (the stubs' execDetached runs nothing), the
            // retry finds it back: warmed again with the voice settings
            Object(Quickshell).written = [];
            tryVerify(() => socket.connected, 1000);
            const w = sent("warm").pop();
            compare([w?.on, w?.voice], [true, "off"]);
            daemon.chatOpen = false;
        }

        // a turn through handle(): the history keeps the exchange on screen, a new one is followed as it streams,
        // done and error end it
        function test_turn() {
            const ev = o => daemon.handle(JSON.stringify(o));
            ev({
                "type": "history",
                "messages": [
                    {
                        "role": "user",
                        "at": 1,
                        "text": "one"
                    },
                    {
                        "role": "bmo",
                        "text": "1"
                    },
                    {
                        "role": "user",
                        "at": 2,
                        "text": "two"
                    }
                ]
            });
            compare(daemon.exchanges.length, 2);
            ev({
                "type": "user",
                "at": 3,
                "text": "three"
            });
            compare(daemon.selected, 2, "the new one followed");
            verify(daemon.busy);
            Object(Quickshell).written = [];
            ev({
                "type": "delta",
                "text": "Hel"
            });
            ev({
                "type": "delta",
                "text": "lo"
            });
            ev({
                "type": "tool",
                "name": "volume"
            });
            // the deltas grow liveReply; the exchange takes the words when the turn ends
            compare(daemon.shownReply, "Hello");
            compare(daemon.shown.reply, "");
            compare(daemon.shown.tools, ["volume"]);
            verify(sent("widget").some(m => m.name === "audio"));
            ev({
                "type": "done",
                "stats": {
                    "tps": 40,
                    "in": 10,
                    "out": 2,
                    "unpriced": true
                }
            });
            verify(!daemon.busy);
            compare(daemon.shown.reply, "Hello");
            compare(daemon.shownReply, "Hello");
            ev({
                "type": "error",
                "message": "down"
            });
            compare(daemon.shown.reply, "Hello\n⚠ down");
            daemon.selected = 0;
            ev({
                "type": "history",
                "messages": [
                    {
                        "role": "user",
                        "at": 1,
                        "text": "one"
                    },
                    {
                        "role": "user",
                        "at": 3,
                        "text": "three"
                    }
                ]
            });
            compare(daemon.selected, 0, "the history keeps the one on screen");
            daemon.selected = daemon.exchanges.length - 1;
        }

        // a warning with no exchange yet (the first message, or after /clear) shows on one of its own
        function test_warning_on_an_empty_timeline() {
            const w = Object(window.createObject(root));
            w.handle(JSON.stringify({
                "type": "error",
                "message": "nothing was sent"
            }));
            compare(w.exchanges.length, 1);
            compare(w.shown.reply, "⚠ nothing was sent");
            w.destroy();
        }

        function test_typing_keeps_the_song() {
            daemon.handle(event(5000));
            composer.setText("what time is it");
            verify(daemon.singing);
            daemon.hush();
            verify(!daemon.singing);
        }
    }
}
