pragma ComponentBehavior: Bound

import QtQuick
import QtTest
import "../../qml/mini"

// BMO in the bar woken by hover (MiniBmo): the pointer must rest on him (0.6 s here), his backlight starting to
// glow meanwhile; a pass, a pointer arriving without moving, or one leaving early does not wake him. And his voice:
// his mouth follows the presence's. Run by qmltestrunner (mini.test.ts).
Item {
    id: root

    width: 200
    height: 120

    // the plugin's presence as BMO's faces see it
    QtObject {
        id: fakePresence
        property bool awake: false
        property int hovers: 0
        readonly property bool lit: awake || hovers > 0
        property var faces: []
        property string shownFace: "idle"
        property string sign: ""
        property int dots: 3
        property bool asleep: false
        property string move: ""
        property int moveSeq: 0
        property int woken: 0
        // times he lit up
        property int lits: 0
        onLitChanged: if (lit)
            lits++
        function wake() {
            woken++;
            awake = true;
        }
        signal spoke(real at, var shapes, real len, string mood)
        signal hushed
    }
    QtObject {
        id: fakePlugin
        readonly property var presence: fakePresence
        property var store: ({
                "miniWakeDelay": 600,
                "miniStyle": "smooth",
                "comic": false
            })
        property int opened: 0
        // the pick-up as the plugin hears it: picked up, then dropped at a point (or brought back)
        property int picked: 0
        property var dropAt: null
        property int backs: 0
        // the weather he just read (Weather.miniSign), as Plugin.qml's weatherSign; null: none
        property var weatherSign: null
        function openFromMini() {
            opened++;
        }
        function pickUp(face) {
            picked++;
        }
        function pickMove(face, x, y) {
        }
        function pickDrop(face, x, y) {
            dropAt = Qt.point(x, y);
        }
        function pickBack() {
            backs++;
        }
    }

    MiniBmo {
        id: bmo
        x: 80
        y: 40
        width: 34
        height: 28
        plugin: fakePlugin
    }

    Component {
        id: otherFace
        MiniBmo {
            x: 150
            y: 40
            width: 34
            height: 28
            plugin: fakePlugin
        }
    }

    TestCase {
        name: "MiniHover"
        when: windowShown

        function init() {
            mouseMove(root, 5, 5);
            fakePresence.awake = false;
            fakePresence.hovers = 0;
            fakePresence.woken = 0;
            fakePresence.lits = 0;
            fakePlugin.opened = 0;
            fakePlugin.picked = 0;
            fakePlugin.dropAt = null;
            fakePlugin.backs = 0;
            fakePlugin.weatherSign = null;
            fakePlugin.store = {
                "miniWakeDelay": 600,
                "miniStyle": "smooth",
                "comic": false
            };
            wait(200);
            compare(bmo.dwell, 0);
        }

        // across him in a few moves, as on the way to another screen
        function test_a_pass_does_not_wake() {
            for (let x = 70; x <= 125; x += 6)
                mouseMove(root, x, 54, 8);
            mouseMove(root, 150, 54);
            wait(800);
            compare(fakePresence.lits, 0, "never lit, not even for a moment");
            compare(bmo.dwell, 0);
        }

        // the pointer comes to rest on him: the backlight starts to glow, then he wakes
        function test_a_rest_wakes_him_with_a_hint() {
            mouseMove(root, 95, 52);
            mouseMove(root, 98, 54);
            wait(300);
            verify(bmo.dwell > 0 && bmo.dwell < 1, "half way: " + bmo.dwell);
            verify(bmo.hint > 0, "the backlight starts to glow");
            compare(fakePresence.hovers, 0);
            tryCompare(fakePresence, "hovers", 1, 600);
            verify(fakePresence.lit);
        }

        // leaving before the time cancels it
        function test_leaving_early_cancels() {
            mouseMove(root, 95, 52);
            mouseMove(root, 98, 54);
            wait(350);
            mouseMove(root, 150, 54);
            wait(700);
            compare(fakePresence.lits, 0);
            compare(bmo.dwell, 0);
        }

        // arriving on him without moving (another screen, the bar appearing under it) does not count
        function test_arriving_still_does_not_count() {
            mouseMove(root, 97, 53);
            wait(900);
            compare(fakePresence.lits, 0);
        }

        // awake, the pointer counts at once and keeps him awake
        function test_lit_counts_at_once() {
            fakePresence.awake = true;
            mouseMove(root, 95, 52);
            mouseMove(root, 98, 54);
            compare(fakePresence.hovers, 1);
            mouseMove(root, 150, 54);
            compare(fakePresence.hovers, 0);
        }

        // a click wakes him at once and opens the chat
        function test_a_click_wakes_at_once() {
            mouseMove(root, 97, 53);
            mouseClick(root, 97, 53);
            compare(fakePresence.woken, 1);
            compare(fakePlugin.opened, 1);
            verify(fakePresence.lit);
        }

        // held 150 ms he is picked up; pulled away and let go, the plugin opens his window where the pointer is
        function test_hold_then_drop() {
            mouseMove(root, 97, 53);
            mousePress(root, 97, 53);
            wait(60);
            compare(fakePlugin.picked, 0, "not before 150 ms");
            tryCompare(fakePlugin, "picked", 1, 300);
            verify(bmo.held);
            mouseMove(root, 170, 100, -1, Qt.LeftButton);
            verify(bmo.out, "pulled out of his place");
            mouseRelease(root, 170, 100);
            compare(fakePlugin.dropAt, Qt.point(170, 100));
            compare(fakePlugin.opened, 0, "a drop is no click");
            verify(!bmo.held);
        }

        // a hold the compositor takes away (an overview, a lock) puts him back: the full-screen pick-up goes
        function test_a_cancelled_hold_brings_him_back() {
            mousePress(root, 97, 53);
            tryCompare(fakePlugin, "picked", 1, 300);
            bmo.enabled = false;
            verify(!bmo.held);
            compare(fakePlugin.backs, 1);
            bmo.enabled = true;
            mouseRelease(root, 97, 53);
        }

        // a face gone while held (the Island's list rebuilt) puts him back too
        function test_a_face_gone_while_held_brings_him_back() {
            const other = otherFace.createObject(root);
            mousePress(root, 167, 53);
            tryCompare(fakePlugin, "picked", 1, 300);
            tryCompare(other, "held", true);
            other.destroy();
            tryCompare(fakePlugin, "backs", 1, 300);
            mouseRelease(root, 167, 53);
        }

        // His voice: a sentence's mouth from the presence moves his own, its end puts it back to rest
        function test_his_mouth_follows_his_voice() {
            verify(!bmo.lips);
            fakePresence.spoke(Date.now(), [[0, "open", 1]], 2000, "happy");
            compare(bmo.mouthTracks.length, 1);
            tryVerify(() => bmo.lips && bmo.lips.name === "open", 500, "his mouth opens");
            fakePresence.hushed();
            verify(!bmo.lips);
        }

        // The weather he reads: its small icon in his corner while the plugin shows it, looping; gone with it; the
        // LCD has none
        function test_the_weather_he_reads_shows_in_his_corner() {
            verify(!bmo.weatherShown);
            fakePlugin.weatherSign = {
                "scene": "rain",
                "line": "Il pleut, 12°",
                "mood": "content"
            };
            compare(bmo.weather.scene, "rain");
            verify(bmo.weatherShown);
            const at = bmo.weatherAt;
            tryVerify(() => bmo.weatherAt !== at, 300, "the icon loops");
            fakePlugin.store = {
                "miniWakeDelay": 600,
                "miniStyle": "pixel",
                "comic": false
            };
            verify(!bmo.weatherShown, "none on the LCD");
            fakePlugin.store = {
                "miniWakeDelay": 600,
                "miniStyle": "smooth",
                "comic": false
            };
            fakePlugin.weatherSign = null;
            verify(!bmo.weatherShown);
        }

        // Click only: resting never wakes him
        function test_click_only() {
            fakePlugin.store = {
                "miniWakeDelay": -1,
                "miniStyle": "smooth",
                "comic": false
            };
            mouseMove(root, 95, 52);
            mouseMove(root, 98, 54);
            wait(1000);
            compare(fakePresence.lits, 0);
        }
    }
}
