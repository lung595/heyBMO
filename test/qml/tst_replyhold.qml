import QtQuick
import QtTest
import "../../qml/chat"

// The weather scene on the big face holds the reply (qml/chat/ReplyScreen.qml hold, the real Client on stubs of DMS
// and Quickshell): the words that stream in meanwhile wait, then show all at once and stream on.
// Run by qmltestrunner (replyhold.test.ts).
Item {
    id: root

    width: 460
    height: 560

    Client {
        id: daemon
        chatLang: "fr"
        lang: "auto"
        voice: "dictation"
    }
    ReplyScreen {
        id: screen
        width: 416
        room: 528
        client: daemon
    }
    function delta(text) {
        daemon.handle(JSON.stringify({
            type: "delta",
            text: text
        }));
    }

    TestCase {
        name: "ReplyHold"
        when: windowShown

        function cleanup() {
            screen.hold(0);
        }

        function init() {
            daemon.handle(JSON.stringify({
                type: "user",
                text: "quel temps fait-il ?",
                at: 1
            }));
            daemon.selected = daemon.exchanges.length - 1;
            root.delta("Je regarde. ");
        }

        function test_hold_then_release() {
            const reply = findChild(screen, "replyBody");
            compare(reply.reply, "Je regarde. ");
            screen.hold(300);
            root.delta("Il pleut, ");
            root.delta("12°.");
            // held: what was on screen when the scene started
            compare(reply.reply, "Je regarde. ");
            // released: everything received, then it streams on
            tryCompare(reply, "reply", "Je regarde. Il pleut, 12°.", 1000);
            root.delta(" Prends un parapluie.");
            compare(reply.reply, "Je regarde. Il pleut, 12°. Prends un parapluie.");
        }

        function test_no_scene_streams_at_once() {
            const reply = findChild(screen, "replyBody");
            root.delta("Il pleut.");
            compare(reply.reply, "Je regarde. Il pleut.");
        }

        // the scene cut short (another act): hold(0) lets the words out at once
        function test_release_early() {
            const reply = findChild(screen, "replyBody");
            screen.hold(5000);
            root.delta("Il pleut.");
            screen.hold(0);
            compare(reply.reply, "Je regarde. Il pleut.");
        }

        // another exchange opened during the hold shows its own words, not the held ones
        function test_hold_stays_on_its_exchange() {
            const reply = findChild(screen, "replyBody");
            daemon.handle(JSON.stringify({
                type: "done"
            }));
            daemon.handle(JSON.stringify({
                type: "user",
                text: "et demain ?",
                at: 2
            }));
            const at = daemon.exchanges.length - 1;
            daemon.selected = at;
            root.delta("Demain : ");
            screen.hold(5000);
            root.delta("soleil.");
            daemon.selected = at - 1;
            compare(reply.reply, "Je regarde. ");
            daemon.selected = at;
            compare(reply.reply, "Demain : ");
        }
    }
}
