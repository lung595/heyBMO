import QtQuick
import QtTest
import Quickshell
import "../../qml/chat"

// The composer's slash menu with the real Composer, SlashMenu and Client (on stubs of DMS and Quickshell,
// test/qml/stubs): run by qmltestrunner (slash.test.ts), which also saves the menu's pictures in test/qml/out.
Item {
    id: root

    width: 720
    height: 528

    property int dictionaryOpened: 0
    // as on Chat.qml: /dico opens the dictionary
    function openDictionary() {
        dictionaryOpened++;
    }

    // what the glass blurs: a sheet's colors
    Rectangle {
        id: stage
        anchors.fill: parent
        color: "#18120c"
        Rectangle {
            x: 6
            y: 6
            width: 262
            height: composer.y - 10
            radius: 18
            color: "#2f6f5e"
        }
        Rectangle {
            x: 282
            y: 64
            width: 416
            height: composer.y - 90
            radius: 14
            color: "#7fcf9e"
        }
    }
    Client {
        id: daemon
        chatLang: "fr"
        lang: "auto"
        voice: "dictation"
    }
    Composer {
        id: composer
        x: 22
        width: parent.width - 44
        y: parent.height - 14 - height
        client: daemon
        slash: menu
    }
    SlashMenu {
        id: menu
        text: composer.text
        current: ({
                "chatLang": daemon.chatLang,
                "voiceLang": daemon.lang,
                "bothLangs": daemon.chatLang === daemon.lang ? daemon.lang : "",
                "voice": daemon.voice,
                "motion": "smooth"
            })
        x: composer.x
        y: composer.y - height - 8
        onTextAsked: text => composer.setText(text)
        onRan: (command, setting, value) => {
            composer.setText("");
            if (command === "dico")
                root.openDictionary();
        }
    }
    SignalSpy {
        id: ran
        target: menu
        signalName: "ran"
    }

    TestCase {
        name: "SlashMenu"
        when: windowShown

        // Object(): written is the stubs' own (test/qml/stubs), unknown to the real Quickshell qmllint reads
        function init() {
            composer.setText("");
            ran.clear();
            Object(Quickshell).written = [];
            root.dictionaryOpened = 0;
        }
        function type(text) {
            for (const c of text)
                keyClick(c);
        }
        // what ran: each call's (command, setting, value)
        function runs() {
            return Array.from({
                "length": ran.count
            }, (_, i) => Array.from(ran.signalArguments[i]));
        }
        function said() {
            return Object(Quickshell).written.filter(m => m.type === "say").map(m => m.text);
        }
        // the menu as it shows now, once its fade is over
        function shot(name) {
            wait(250);
            grabImage(root).save(Qt.resolvedUrl("out/slash-" + name + ".png").toString().replace(/^file:\/\//, ""));
        }

        function test_1_opens_and_filters() {
            composer.focusInput();
            verify(!menu.open);
            type("/");
            tryVerify(() => menu.open);
            compare(menu.items.map(i => i.name), ["new", "model", "lang", "voice", "look", "export", "dico", "settings", "brief", "clear"]);
            shot("open");
            type("l");
            compare(menu.items.map(i => i.name), ["lang", "look"]);
            keyClick(Qt.Key_Down);
            compare(menu.index, 1);
            shot("filtered");
            keyClick(Qt.Key_Down);
            compare(menu.index, 0, "Down wraps round");
            keyClick(Qt.Key_Up);
            compare(menu.index, 1, "Up wraps round");
            // Up and Down are the menu's: the history's recall did not move
            compare(composer.recall, -1);
            compare(composer.text, "/l");
        }
        function test_2_tab_completes_and_opens_the_choices() {
            composer.focusInput();
            type("/la");
            keyClick(Qt.Key_Tab);
            compare(composer.text, "/lang ");
            compare(menu.list.command, "lang");
            compare(menu.items.length, 7);
            compare(menu.items[0].label, "French for both");
            compare(menu.index, 1, "on the reply language in use");
            shot("lang");
            type("dict");
            compare(menu.items.map(i => i.setting + ":" + i.value), ["voiceLang:fr", "voiceLang:en", "voiceLang:auto"]);
            compare(menu.index, 2, "on the dictation language in use");
            keyClick(Qt.Key_Up);
            keyClick(Qt.Key_Return);
            compare(runs(), [["lang", "voiceLang", "en"]]);
            compare(composer.text, "");
            verify(!menu.open);
        }
        function test_3_enter_runs_and_opens() {
            composer.focusInput();
            type("/n");
            keyClick(Qt.Key_Return);
            compare(runs(), [["new", "", ""]]);
            type("/voice");
            keyClick(Qt.Key_Enter);
            compare(composer.text, "/voice ");
            compare(menu.index, 1, "on Dictation, in use");
            shot("voice");
            keyClick(Qt.Key_Down);
            keyClick(Qt.Key_Return);
            compare(runs()[1], ["voice", "voice", "always"]);
            // /clear erases at the first Enter
            type("/cl");
            compare(menu.items.map(i => i.name), ["clear"]);
            shot("clear");
            keyClick(Qt.Key_Return);
            compare(runs()[2], ["clear", "", ""]);
            compare(composer.text, "");
            verify(!menu.open);
            compare(said(), [], "nothing went to BMO");
        }
        function test_4_escape_closes_and_keeps_the_text() {
            composer.focusInput();
            type("/look");
            verify(menu.open);
            keyClick(Qt.Key_Escape);
            verify(!menu.open);
            compare(composer.text, "/look");
            // the menu is closed: Enter sends the text as it is
            keyClick(Qt.Key_Return);
            compare(ran.count, 0);
            compare(said(), ["/look"]);
            // typing opens it again
            type("/lo");
            verify(menu.open);
        }
        // a /word no command has: the menu says so, and Enter, Tab or the arrows send nothing; after Esc, Enter does
        function test_5_a_typo_is_not_sent() {
            composer.focusInput();
            type("/nope");
            verify(menu.open, "the menu says so");
            compare(menu.items.length, 0);
            compare(menu.list.unknown, "/nope");
            shot("nomatch");
            keyClick(Qt.Key_Return);
            keyClick(Qt.Key_Tab);
            keyClick(Qt.Key_Down);
            keyClick(Qt.Key_N, Qt.ControlModifier);
            compare(composer.text, "/nope", "nothing changed");
            compare(said(), [], "not sent");
            keyClick(Qt.Key_Escape);
            verify(!menu.open);
            keyClick(Qt.Key_Return);
            compare(said(), ["/nope"]);
            type("/new idea");
            verify(!menu.open);
            keyClick(Qt.Key_Return);
            compare(said(), ["/nope", "/new idea"]);
            compare(ran.count, 0);
        }
        function test_6_a_click_runs() {
            composer.focusInput();
            type("/");
            tryVerify(() => menu.open);
            wait(250);
            const look = menu.items.findIndex(i => i.name === "look");
            // the rows under the title (40) are 32 high, 2 apart, the menu 8 inside
            mouseClick(menu, 40, 8 + 40 + 2 + look * 34 + 16);
            compare(composer.text, "/look ");
            // the second level laid out
            waitForRendering(menu);
            mouseClick(menu, 40, 8 + 40 + 2 + 34 + 16);
            compare(runs(), [["look", "motion", "spiderverse"]]);
            // the field kept the keyboard
            type("x");
            compare(composer.text, "x");
        }
        // the field says so (a message clears it: Client's "user", which needs DMS's services)
        function test_8_new_says_so() {
            verify(daemon.newConversation());
            compare(Object(Quickshell).written, [
                {
                    "type": "new"
                }
            ]);
            verify(daemon.newAsked);
            shot("new");
        }
        // the first row of /lang: French for the replies and the dictation at once; checked when both are
        function test_9_french_for_both() {
            composer.focusInput();
            type("/la");
            keyClick(Qt.Key_Tab);
            keyClick(Qt.Key_Up);
            keyClick(Qt.Key_Return);
            compare(runs(), [["lang", "bothLangs", "fr"]]);
            daemon.lang = "fr";
            type("/la");
            keyClick(Qt.Key_Tab);
            compare(menu.index, 0, "both in French: the menu starts on it");
            shot("lang-both");
            keyClick(Qt.Key_Escape);
            daemon.lang = "auto";
        }
        // the chat has a dictionary (openDictionary): /dico is listed and opens it
        function test_10_dico_opens_the_dictionary() {
            composer.focusInput();
            type("/di");
            compare(menu.items.map(i => i.name), ["dico"]);
            shot("dico");
            keyClick(Qt.Key_Return);
            compare(runs(), [["dico", "", ""]]);
            compare(root.dictionaryOpened, 1);
            compare(composer.text, "");
            verify(!menu.open);
        }
        // Tab and Shift+Tab out of the menu type nothing, and the field keeps the keyboard
        function test_11_tab_types_nothing() {
            composer.focusInput();
            keyClick(Qt.Key_Tab);
            compare(composer.text, "", "no tab character");
            // still empty: Space held talks
            keyPress(Qt.Key_Space);
            wait(400);
            keyRelease(Qt.Key_Space);
            compare(Object(Quickshell).written.filter(m => m.type === "listen").map(m => m.on), [true, false]);
            type("hello");
            keyClick(Qt.Key_Tab);
            keyClick(Qt.Key_Backtab, Qt.ShiftModifier);
            compare(composer.text, "hello");
            verify("cursorPosition" in root.Window.activeFocusItem, "the field keeps the keyboard");
            composer.setText("");
            type("/l");
            keyClick(Qt.Key_Down);
            keyClick(Qt.Key_Backtab, Qt.ShiftModifier);
            verify(menu.open);
            compare(menu.index, 1, "Shift+Tab does not move in the menu");
            compare(composer.text, "/l");
            verify("cursorPosition" in root.Window.activeFocusItem, "the field keeps the keyboard");
        }
        // Tab writes the command (and a space) or the choice, and never runs it: Enter does
        function test_12_tab_writes_never_runs() {
            composer.focusInput();
            type("/n");
            keyClick(Qt.Key_Tab);
            compare(composer.text, "/new ", "the name, then a space");
            compare(menu.items.map(i => i.name), ["new"]);
            composer.setText("");
            type("/voice al");
            keyClick(Qt.Key_Tab);
            compare(composer.text, "/voice always");
            compare(menu.items.map(i => i.value), ["always"]);
            keyClick(Qt.Key_Tab);
            compare(composer.text, "/voice always");
            compare(ran.count, 0, "Tab ran nothing");
            shot("tab-choice");
            keyClick(Qt.Key_Return);
            compare(runs(), [["voice", "voice", "always"]]);
            type("/la");
            keyClick(Qt.Key_Tab);
            keyClick(Qt.Key_Tab);
            compare(composer.text, "/lang reply fr", "the row in use, written");
            compare(ran.count, 1, "Tab twice ran nothing");
            keyClick(Qt.Key_Return);
            compare(runs()[1], ["lang", "chatLang", "fr"]);
            compare(said(), [], "nothing went to BMO");
        }
        function test_13_ctrl_n_and_ctrl_p_move() {
            composer.focusInput();
            type("/");
            keyClick(Qt.Key_N, Qt.ControlModifier);
            compare(menu.index, 1);
            keyClick(Qt.Key_P, Qt.ControlModifier);
            keyClick(Qt.Key_P, Qt.ControlModifier);
            compare(menu.index, menu.items.length - 1, "Ctrl+P wraps round");
            compare(composer.text, "/");
        }
        function test_7_space_still_talks_on_an_empty_field() {
            composer.focusInput();
            keyPress(Qt.Key_Space);
            wait(400);
            keyRelease(Qt.Key_Space);
            compare(Object(Quickshell).written.filter(m => m.type === "listen").map(m => m.on), [true, false]);
            compare(composer.text, "");
        }
        // outside the menu: ↑ / ↓ walk through what was asked back to the draft, Enter sends and empties the field
        function test_14_enter_sends_and_recall() {
            daemon.exchanges = [
                {
                    "ask": "a"
                },
                {
                    "ask": "b"
                }
            ];
            composer.focusInput();
            type("x");
            // what the mic put there: a recalled ask is sent as typed, the dictionary learns nothing from it
            composer.dictated = true;
            composer.heard = "x";
            const seen = [];
            for (const k of [Qt.Key_Up, Qt.Key_Up, Qt.Key_Down, Qt.Key_Down]) {
                keyClick(k);
                seen.push(composer.text);
            }
            compare(seen, ["b", "a", "b", "x"]);
            keyClick(Qt.Key_Return);
            compare(said(), ["x"]);
            compare(Object(Quickshell).written.filter(m => m.type === "say").pop().dictated, false);
            compare(composer.text, "");
            daemon.exchanges = [];
        }
        // an ask waiting, the field empty: Enter allows the first, Esc denies the next; an Enter as the card
        // comes (the Island takes the keyboard, a double press reaches the next card) allows nothing
        function test_15_ask_keys() {
            daemon.asks = [
                {
                    "id": "q"
                },
                {
                    "id": "r"
                }
            ];
            composer.focusInput();
            keyClick(Qt.Key_Return);
            compare(daemon.asks.length, 2);
            wait(650);
            keyClick(Qt.Key_Return);
            keyClick(Qt.Key_Return);
            compare(daemon.asks.length, 1);
            keyClick(Qt.Key_Escape);
            compare(Object(Quickshell).written.filter(m => m.type === "answer").map(m => [m.id, m.yes]), [["q", true], ["r", false]]);
            compare(said(), []);
            compare(daemon.asks.length, 0);
        }
        // the chat opens: the warm carries its voice settings, so a daemon that restarted loads no voice that is off
        function test_16_warm_has_the_voice() {
            daemon.chatOpen = true;
            const w = Object(Quickshell).written.filter(m => m.type === "warm").pop();
            compare([w.on, w.voice, w.chatLang, w.voiceEngine, w.speakLang], [true, "dictation", "fr", "auto", "en"]);
            daemon.chatOpen = false;
        }
        // what the mic heard, sent with Enter: dictated (Voice › Dictation speaks the reply), the dictionary
        // learns from what it heard, not from what was typed after it
        function test_17_dictation_is_sent_dictated() {
            composer.focusInput();
            composer.addHeard("bimo");
            composer.addHeard("is here");
            type("!");
            keyClick(Qt.Key_Return);
            const say = Object(Quickshell).written.filter(m => m.type === "say").pop();
            compare([say.text, say.dictated, say.heard], ["bimo is here!", true, "bimo is here"]);
            verify(!composer.dictated);
            compare(composer.heard, "");
        }
    }
}
