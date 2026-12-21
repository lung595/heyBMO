import QtQuick
import QtTest
import Quickshell
import "../../qml/common"
import "../../qml/settings"
import "localStates.mjs" as States

// The settings page (qml/settings/SettingsPage.qml) with the real store, rail, search, sections and BMO, on stubs of
// DMS and Quickshell (test/qml/stubs): run by qmltestrunner (settings.test.ts), which also saves the page's pictures
// in test/qml/out. Two pages share one store, as the window, the Island and the DMS page do.
Item {
    id: root

    width: 960 + 720
    height: 640

    // DMS's plugin service: the settings as DMS keeps them, and the signal it sends when one changes
    QtObject {
        id: service
        property var data: ({})
        property int saves: 0
        signal pluginDataChanged(string pluginId)
        function loadPluginData(id, key, fallback) {
            return key in data ? data[key] : fallback;
        }
        function savePluginData(id, key, value) {
            const d = Object.assign({}, data);
            d[key] = value;
            data = d;
            saves++;
            pluginDataChanged(id);
        }
    }
    Store {
        id: settings
        pluginService: service
    }
    SettingsPage {
        id: wide
        width: 960
        height: 640
        store: settings
        property string asked: ""
        onAskBmo: q => asked = q
    }
    SettingsPage {
        id: island
        x: 960
        width: 720
        height: 528
        compact: true
        store: settings
    }

    function find(item, test) {
        if (!item)
            return null;
        if (test(item))
            return item;
        for (const c of item.children) {
            const f = find(c, test);
            if (f)
                return f;
        }
        return null;
    }
    function row(page, key) {
        return find(page, i => i.settingKey === key && i.light !== undefined);
    }
    function text(page, t) {
        return find(page, i => i.text === t && i.visible);
    }
    function railItem(page, id) {
        return find(page, i => i.modelData?.id === id && i.count !== undefined);
    }
    function named(item, name) {
        return find(item, i => i.objectName === name);
    }

    TestCase {
        id: test
        name: "Settings"
        when: windowShown

        function shot(page, name) {
            // the pointer leaves what the test clicked, so no hover stays drawn
            mouseMove(root, root.width - 2, root.height - 2);
            mouseMove(page, page.width - 3, 3);
            wait(60);
            page.grabToImage(r => r.saveToFile(Qt.resolvedUrl("out/settings-" + name + ".png").toString().replace("file://", "")));
            wait(60);
        }
        function init() {
            wide.find("");
            island.find("");
            wide.open("general");
            island.open("general");
            wide.asked = "";
            wait(50);
        }

        function test_1_rail_opens_each_section_and_the_header_follows() {
            for (const id of ["appearance", "voice", "general"]) {
                const item = root.find(wide, i => i.modelData?.id === id && i.count !== undefined);
                verify(item, id);
                mouseClick(item);
                compare(wide.section, id);
                tryCompare(wide.current, "name", item.modelData.name);
            }
            verify(root.row(wide, "chatLang"));
            mouseClick(root.find(island, i => i.modelData?.id === "voice" && i.count !== undefined));
            compare(island.section, "voice");
            verify(root.row(island, "voiceLang"));
            verify(root.row(island, "dictationEngine"));
        }

        function test_2_search_reads_accents_french_and_typos() {
            wide.find("MÉMOIRE vidéo");
            compare(wide.results[0].id, "localMemory");
            wide.find("presse-papiers");
            compare(wide.results[0].id, "clipboard");
            verify(wide.results[0].how.includes("presse papiers → clipboard"));
            wide.find("dicsionnaire");
            compare(wide.results[0].id, "dictWords");
            wide.find("voix");
            compare(wide.results[0].id, "voice");
            compare(wide.current.name, "Search");
            // the rail counts each section's results, a section without dims
            const voice = root.find(wide, i => i.modelData?.id === "voice" && i.count !== undefined);
            const appearance = root.find(wide, i => i.modelData?.id === "appearance" && i.count !== undefined);
            verify(voice.count > 0);
            compare(appearance.count, 0);
            tryCompare(appearance, "opacity", 0.38);
            verify(root.text(wide, "voix → speak"), "the chip says how it was understood");
            test.shot(wide, "w-search");
            island.find("voix");
            test.shot(island, "i-search");
        }

        function test_3_enter_opens_the_section_scrolls_and_lights_the_row() {
            wide.focusSearch();
            keyClick("h");
            keyClick("i");
            keyClick("v");
            keyClick("e");
            keyClick("r");
            compare(wide.query, "hiver");
            keyClick(Qt.Key_Return);
            compare(wide.section, "appearance");
            compare(wide.query, "");
            const r = root.row(wide, "winterOutfit");
            verify(r);
            tryVerify(() => root.find(wide, i => i.contentY !== undefined && i.contentHeight !== undefined).contentY > 100, 2000, "scrolled to the row");
            tryVerify(() => root.find(r, i => i.color !== undefined && i.opacity > 0.5 && i.color.toString() === "#495731") !== null, 1000, "the row lights");
            test.shot(wide, "w-lit");
        }

        function test_4_nothing_found_asks_bmo() {
            wide.asked = "";
            wide.find("zzzqqq");
            compare(wide.results.length, 0);
            verify(root.text(wide, "No setting for “zzzqqq”"));
            test.shot(wide, "w-empty");
            // Ask BMO: the words go to him in the chat (the page's askBmo)
            mouseClick(root.find(wide, i => i.label === "Ask BMO" && i.visible));
            compare(wide.asked, "zzzqqq");
        }

        function test_5_a_choice_saves_to_the_store_and_every_page_follows() {
            const before = service.saves;
            const r = root.row(wide, "chatLang");
            mouseClick(root.find(r, i => i.text === "English"));
            compare(service.saves, before + 1);
            compare(service.data.chatLang, "en");
            compare(settings.chatLang, "en");
            compare(root.find(root.row(island, "chatLang"), i => i.options !== undefined).value, "en");
            // a change made elsewhere (the chat's /lang, the DMS page) shows here
            service.savePluginData("heybmo", "chatLang", "auto");
            compare(root.find(r, i => i.options !== undefined).value, "auto");
            // BMO plays it: a hello in the reply language
            compare(wide.children.find(c => c.now !== undefined).now.bubble, "Salut ! Hi!");
            service.savePluginData("heybmo", "chatLang", "fr");
            // a switch
            wide.open("appearance");
            const dance = root.row(wide, "danceMusic");
            mouseClick(root.find(dance, i => i.checked !== undefined && i.toggled !== undefined));
            compare(service.data.danceMusic, false);
            compare(settings.danceMusic, false);
            service.savePluginData("heybmo", "danceMusic", true);
            // the winter outfit, on by default
            const winter = root.row(wide, "winterOutfit");
            verify(!winter.soon);
            const sw = root.find(winter, i => i.checked !== undefined && i.toggled !== undefined);
            verify(sw.checked);
            // below the fold: its signal, as a click sends it
            sw.toggled(false);
            compare(service.data.winterOutfit, false);
            compare(settings.winterOutfit, false);
            service.savePluginData("heybmo", "winterOutfit", true);
            // his window, floating by default; off, niri tiles it (Plugin.qml)
            wide.open("general");
            const win = root.find(root.row(wide, "windowFloat"), i => i.checked !== undefined && i.toggled !== undefined);
            verify(win.checked);
            win.toggled(false);
            compare(service.data.windowFloat, false);
            compare(settings.windowFloat, false);
            service.savePluginData("heybmo", "windowFloat", true);
            // the hearing engine, a two-choice M3E picker
            wide.open("voice");
            const engine = root.row(wide, "dictationEngine");
            verify(engine);
            const picker = root.find(engine, i => i.options !== undefined);
            verify(picker);
            compare(picker.value, "whisper");
            picker.picked("cohere");
            compare(service.data.dictationEngine, "cohere");
            compare(settings.dictationEngine, "cohere");
            service.savePluginData("heybmo", "dictationEngine", "whisper");
        }

        function test_6_soon_rows_are_greyed_and_do_nothing() {
            wide.open("appearance");
            for (const key of ["swapClosed", "swapEvery"]) {
                const r = root.row(wide, key);
                verify(r.soon, key);
                const control = root.find(r, i => i.checked !== undefined && i.toggled !== undefined);
                verify(!control.enabled, key + " is disabled");
                const saves = service.saves;
                mouseClick(control);
                compare(service.saves, saves, key + " saved nothing");
                verify(root.find(r, i => i.text === "Soon" && i.visible), key + " says Soon");
            }
            verify(!root.row(wide, "danceMusic").soon);
        }

        function test_14_a_brief_starts_by_itself_on_the_first_unlock_or_at_a_time() {
            const link = root.find(wide, i => i.setBriefs !== undefined && i.briefsKnown !== undefined);
            link.briefs = [
                {
                    "id": "brief",
                    "name": "Brief",
                    "sources": [],
                    "phrases": [],
                    "command": "",
                    "unlock": {
                        "on": false,
                        "after": "06:00"
                    },
                    "at": {
                        "on": false,
                        "time": "07:30",
                        "days": [1, 2, 3, 4, 5]
                    }
                }
            ];
            link.briefsKnown = true;
            wide.open("briefs");
            wait(300);
            const unlock = root.row(wide, "briefUnlock");
            verify(!unlock.soon, "the first unlock is built");
            verify(!root.find(unlock, i => i.text === "Soon" && i.visible), "no Soon badge");
            const sw = root.find(unlock, i => i.checked !== undefined && i.toggled !== undefined);
            verify(sw.enabled);
            mouseClick(sw);
            compare(link.briefs[0].unlock.on, true);
            const after = root.named(unlock, "briefUnlockAfter");
            after.text = "07:15";
            after.accepted();
            compare(link.briefs[0].unlock.after, "07:15");
            // not an hour: the field goes back, nothing is sent
            after.text = "7h";
            after.accepted();
            compare(link.briefs[0].unlock.after, "07:15");
            compare(after.text, "07:15");

            const at = root.row(wide, "briefAt");
            verify(!at.soon, "a time is built");
            wide.open("briefs", "briefAt");
            wait(700);
            mouseClick(root.find(at, i => i.checked !== undefined && i.toggled !== undefined && i.label === undefined));
            compare(link.briefs[0].at.on, true);
            const time = root.named(at, "briefAtTime");
            time.text = "08:05";
            time.accepted();
            compare(link.briefs[0].at.time, "08:05");
            // its days, Monday first: Saturday added, Monday taken out
            mouseClick(root.find(at, i => i.label === "Sat"));
            mouseClick(root.find(at, i => i.label === "Mon"));
            compare(JSON.stringify(link.briefs[0].at.days), "[2,3,4,5,6]");
            // a phrase the daemon refused: said on its card, with the quick command it clashes with
            link.briefsRefused = [
                {
                    "brief": "Brief",
                    "phrase": "coupe le wifi",
                    "clash": "wifi"
                }
            ];
            wide.open("briefs", "briefPhrases");
            wait(400);
            verify(root.find(wide, i => i.text === "“coupe le wifi” is BMO's quick command wifi: not kept." && i.visible), "the refusal shows");
            wait(200);
            test.shot(wide, "w-briefs");
        }

        function test_7_bmo_pops_out_in_the_island_and_back() {
            const stage = island.children.find(c => c.now !== undefined);
            // the earlier tests' changes popped him out: a click puts him back
            if (stage.popped)
                mouseClick(stage);
            verify(!stage.popped);
            tryCompare(stage, "width", 44);
            island.open("appearance", "thinkDance");
            wait(900);
            mouseClick(root.find(root.row(island, "thinkDance"), i => i.text === "New dance"));
            verify(stage.popped);
            tryCompare(stage, "width", 200);
            compare(stage.now.think, "new");
            test.shot(island, "i-bmo");
            // a click puts him back, another pops him out
            mouseClick(stage);
            verify(!stage.popped);
            tryCompare(stage, "width", 44);
            mouseClick(stage);
            verify(stage.popped);
            mouseClick(stage);
            verify(!stage.popped);
            service.savePluginData("heybmo", "thinkDance", "busy");
        }

        function test_11_the_shortcut_keys_change_check_note_and_include() {
            const r = root.row(wide, "shortcutKeys");
            verify(r, "the Shortcut row in General");
            const link = root.find(wide, i => i.shortcutDo !== undefined);
            const said = ev => link.handle(JSON.stringify(Object.assign({
                    "type": "shortcut",
                    "combo": "Mod+Shift+B",
                    "included": true,
                    "def": "Ctrl+Shift+B",
                    "file": "/home/u/.config/niri/heybmo.kdl"
                }, ev)));
            // Object(): written is the stubs' own (test/qml/stubs), unknown to the real Quickshell qmllint reads
            const written = () => Object(Quickshell).written;
            const last = () => written()[written().length - 1];
            // a page that connects asks what niri has
            verify(written().some(m => m.type === "shortcut" && m.action === "get"));
            said({});
            for (const k of ["Super", "Shift", "B"])
                verify(root.find(r, i => i.text === k && i.visible), k + " cap");
            const change = root.named(r, "change");
            const capture = root.named(r, "capture");
            compare(change.label, "Change");
            // Change takes the next keys; Esc cancels and the page stays open
            mouseClick(change);
            verify(capture.visible && capture.activeFocus);
            compare(change.label, "Cancel");
            test.shot(wide, "w-shortcut-capture");
            const sent = written().length;
            keyClick(Qt.Key_Escape);
            verify(!r.capturing);
            verify(!capture.visible);
            compare(written().length, sent);
            // a modifier alone waits; a combo goes to the daemon's check
            mouseClick(change);
            keyPress(Qt.Key_Control, Qt.ControlModifier);
            keyRelease(Qt.Key_Control);
            verify(r.capturing);
            keyClick(Qt.Key_A, Qt.MetaModifier);
            compare(JSON.stringify(last()), JSON.stringify({
                "type": "shortcut",
                "action": "check",
                "combo": "Super+A"
            }));
            // niri's own: refused, its action named, nothing set
            said({
                "check": {
                    "combo": "Super+A",
                    "clash": {
                        "action": "Control Center",
                        "file": "dms/binds.kdl"
                    },
                    "apps": []
                }
            });
            compare(root.named(r, "refused").text, "niri already uses Super+A: Control Center (dms/binds.kdl). Choose another, or change that one first.");
            compare(last().action, "check");
            test.shot(wide, "w-shortcut-clash");
            // Backspace puts back the default: an app's shortcut too, so a note first, then Keep it
            mouseClick(change);
            keyClick(Qt.Key_Backspace);
            compare(last().combo, "Ctrl+Shift+B");
            said({
                "check": {
                    "combo": "Ctrl+Shift+B",
                    "apps": ["Firefox and LibreWolf's bookmarks toolbar", "Chrome's bookmarks bar", "VS Code's build task"]
                }
            });
            const note = root.named(r, "note");
            verify(note.visible);
            verify(root.find(note, i => i.text === "Ctrl+Shift+B is also Firefox and LibreWolf's bookmarks toolbar, Chrome's bookmarks bar and VS Code's build task. niri keeps the keys: there, BMO gets them instead."));
            compare(root.named(r, "refused").text, "");
            test.shot(wide, "w-shortcut-note");
            mouseClick(root.named(r, "keep"));
            compare(JSON.stringify(last()), JSON.stringify({
                "type": "shortcut",
                "action": "set",
                "combo": "Ctrl+Shift+B",
                "fn": "toggle"
            }));
            compare(change.label, "Saving…");
            verify(!change.enabled);
            said({
                "combo": "Ctrl+Shift+B"
            });
            compare(change.label, "Change");
            verify(!note.visible);
            for (const k of ["Ctrl", "Shift", "B"])
                verify(root.find(r, i => i.text === k && i.visible), k + " cap");
            // a combo nothing uses is set at once; niri's refusal shows
            mouseClick(change);
            keyClick(Qt.Key_F9, Qt.MetaModifier | Qt.ShiftModifier);
            compare(last().combo, "Super+Shift+F9");
            said({
                "combo": "Ctrl+Shift+B",
                "check": {
                    "combo": "Super+Shift+F9",
                    "apps": []
                }
            });
            compare(last().action, "set");
            said({
                "combo": "Ctrl+Shift+B",
                "error": "niri refused it, put back as it was: invalid key: F9 (heybmo.kdl)"
            });
            compare(root.named(r, "refused").text, "niri refused it, put back as it was: invalid key: F9 (heybmo.kdl)");
            // niri's config without the include line: the card shows the exact line, added on yes only
            said({
                "combo": "Ctrl+Shift+B",
                "included": false
            });
            const card = root.named(r, "includeCard");
            verify(card.visible);
            verify(root.find(card, i => i.text === "include optional=true \"heybmo.kdl\""));
            test.shot(wide, "w-shortcut-include");
            mouseClick(root.named(r, "addLine"));
            compare(JSON.stringify(last()), JSON.stringify({
                "type": "shortcut",
                "action": "include"
            }));
            said({
                "combo": "Ctrl+Shift+B"
            });
            verify(!card.visible);
            // the search finds it by its words, in French too
            wide.find("raccourci");
            compare(wide.results[0].id, "shortcutKeys");
            wide.find("");
        }

        function test_9_the_rail_by_keyboard_one_tab_stop_arrows_and_enter() {
            const ids = ["general", "appearance", "bar", "voice", "brain", "local", "permissions", "system"];
            const items = ids.map(id => root.railItem(wide, id));
            // the rail is one Tab stop: the section shown
            for (const it of items)
                compare(it.activeFocusOnTab, it.modelData.id === "general", it.modelData.id);
            items[0].forceActiveFocus(Qt.TabFocusReason);
            verify(items[0].activeFocus);
            verify(root.named(items[0], "focusRing").visible, "the focus ring shows");
            // the arrows move the focus only, Enter opens and the focus stays on the rail
            keyClick(Qt.Key_Down);
            verify(items[1].activeFocus);
            compare(wide.section, "general");
            verify(!root.named(items[0], "focusRing").visible);
            keyClick(Qt.Key_Return);
            compare(wide.section, "appearance");
            verify(items[1].activeFocus);
            compare(items[1].activeFocusOnTab, true);
            compare(items[0].activeFocusOnTab, false);
            // round: Up from the first goes to the last; Space opens
            keyClick(Qt.Key_Up);
            keyClick(Qt.Key_Up);
            verify(items[7].activeFocus);
            keyClick(Qt.Key_Space);
            compare(wide.section, "system");
            keyClick(Qt.Key_Down);
            verify(items[0].activeFocus);
            keyClick(Qt.Key_End);
            verify(items[7].activeFocus);
            keyClick(Qt.Key_Home);
            verify(items[0].activeFocus);
            keyClick(Qt.Key_Enter);
            compare(wide.section, "general");
            // Tab leaves the rail at once, Shift+Tab comes back on the section shown
            keyClick(Qt.Key_Tab);
            verify(!items.some(i => i.activeFocus), "one Tab leaves the rail");
            keyClick(Qt.Key_Backtab);
            verify(items[0].activeFocus);
            // a search shows: the first section is the Tab stop
            wide.find("voix");
            compare(items[0].activeFocusOnTab, true);
            wide.find("");
            // the Island's collapsed rail answers the same keys
            const small = ids.map(id => root.railItem(island, id));
            small[0].forceActiveFocus(Qt.TabFocusReason);
            keyClick(Qt.Key_Down);
            keyClick(Qt.Key_Down);
            keyClick(Qt.Key_Return);
            compare(island.section, "bar");
            verify(small[2].activeFocus);
            test.shot(island, "i-rail-focus");
        }

        function test_10_the_rail_on_hover_lights_its_state_layer_only() {
            for (const page of [wide, island]) {
                page.open("general");
                const voice = root.railItem(page, "voice");
                const layer = root.named(voice, "stateLayer");
                mouseMove(root, root.width - 2, root.height - 2);
                tryCompare(layer, "opacity", 0);
                // over the item: the hover layer on its pill, nothing else changes
                mouseMove(voice, voice.width / 2, voice.height / 2);
                tryCompare(layer, "opacity", M3E.state.hover);
                compare(page.section, "general");
                verify(!root.named(voice, "focusRing").visible, "hover is not focus");
                // pressed: the pressed layer; released on it: it opens, and no focus ring (the mouse)
                mousePress(voice, voice.width / 2, voice.height / 2);
                tryCompare(layer, "opacity", M3E.state.pressed);
                mouseRelease(voice, voice.width / 2, voice.height / 2);
                compare(page.section, "voice");
                verify(!root.named(voice, "focusRing").visible);
                if (page === wide)
                    test.shot(wide, "w-rail-hover");
                // the pointer leaves: the layer goes
                mouseMove(root, root.width - 2, root.height - 2);
                tryCompare(layer, "opacity", 0);
            }
        }

        function test_8_every_section_at_both_sizes() {
            // BMO back in his seat in the Island's header
            const stage = island.children.find(c => c.now !== undefined);
            if (stage.popped)
                stage.toggle();
            for (const id of ["general", "appearance", "bar", "voice", "system"]) {
                wide.open(id);
                island.open(id);
                wait(400);
                test.shot(wide, "w-" + id);
                test.shot(island, "i-" + id);
            }
            wide.open("voice");
            wait(300);
            const f = root.find(wide, i => i.contentY !== undefined && i.contentHeight !== undefined);
            f.contentY = f.contentHeight - f.height;
            wait(700);
            test.shot(wide, "w-voice-end");
            wide.open("appearance");
            service.savePluginData("heybmo", "motion", "spiderverse");
            wait(300);
            test.shot(wide, "w-bmo-look");
            service.savePluginData("heybmo", "motion", "smooth");
            wide.open("voice");
            service.savePluginData("heybmo", "voiceLang", "en");
            wait(300);
            test.shot(wide, "w-bmo-listen");
            service.savePluginData("heybmo", "voiceLang", "fr");
        }

        function test_11_bar_and_island_saves_its_choices_and_its_chips() {
            wide.open("bar");
            wait(200);
            // the style
            mouseClick(root.find(root.row(wide, "miniStyle"), i => i.text === "Pixel LCD"));
            compare(service.data.miniStyle, "pixel");
            compare(settings.miniStyle, "pixel");
            service.savePluginData("heybmo", "miniStyle", "smooth");
            // the Island's place shows only with him in the Island
            verify(!root.row(wide, "miniSide").visible);
            mouseClick(root.find(root.row(wide, "miniIsland"), i => i.checked !== undefined && i.toggled !== undefined));
            compare(settings.miniIsland, true);
            tryCompare(root.row(wide, "miniSide"), "visible", true);
            // a filter chip: on, then off again (the search brings its row into view)
            wide.open("bar", "miniKinds");
            wait(400);
            const shots = root.find(root.row(wide, "miniKinds"), i => i.toggled !== undefined && i.modelData === "screenshots");
            verify(!shots.checked);
            mouseClick(shots);
            verify(service.data.miniKinds.includes("screenshots"));
            verify(shots.checked);
            test.shot(wide, "w-bar-island");
            mouseClick(shots);
            verify(!service.data.miniKinds.includes("screenshots"));
            compare(service.data.miniKinds.length, 6);
            // how long he stays lit
            wide.open("bar", "miniStandby");
            wait(400);
            mouseClick(root.find(root.row(wide, "miniStandby"), i => i.text === "30 s"));
            compare(settings.miniStandby, 30000);
            service.savePluginData("heybmo", "miniStandby", 10000);
            service.savePluginData("heybmo", "miniIsland", false);
        }
        // round-1 fixes on the page's line to the daemon: the approvals are placeholders until its trust comes, and a
        // key saved while the link is down is refused (false, nothing sent), so ProviderPanel keeps it in its field
        function test_12_the_link_waits_for_trust_and_refuses_a_key_while_down() {
            const link = root.find(wide, i => i.setKey !== undefined);
            const socket = link.data.find(o => o.path !== undefined);
            const written = () => Object(Quickshell).written;
            verify(!link.trustKnown);
            link.handle(JSON.stringify({
                "type": "trust",
                "level": "all",
                "clipboard": "allowed"
            }));
            verify(link.trustKnown);
            compare(link.trustLevel, "all");
            compare(link.access.clipboard, "allowed");
            verify(link.setKey("openai", "sk-one"));
            compare(JSON.stringify(written()[written().length - 1]), JSON.stringify({
                "type": "setKey",
                "provider": "openai",
                "key": "sk-one"
            }));
            socket.connected = false;
            const sent = written().length;
            verify(!link.setKey("openai", "sk-two"));
            compare(written().length, sent);
            socket.connected = true;
            link.trustKnown = false;
            link.trustLevel = "readonly";
            link.access = Object.assign({}, link.access, {
                "clipboard": "ask"
            });
            link.waiting = ({});
        }

        // Settings › Local AI from the daemon's state (localStates.mjs, made by the picks code): the engine, the pick for
        // this PC, the catalogue's filters, a download with its progress, the disk and the memory setting, sent as the
        // daemon reads them; the whole section is saved as a picture at each state (settings-local-*.png)
        function test_13_local_ai_from_the_daemon_state() {
            const links = [wide, island].map(p => root.find(p, i => i.localDo !== undefined));
            const written = () => Object(Quickshell).written;
            const last = () => written()[written().length - 1];
            const set = st => links.forEach(l => l.local = st);
            const full = name => {
                const s = root.find(wide, i => i.inUse !== undefined && i.st !== undefined && i.use !== undefined);
                wait(80);
                s.grabToImage(r => r.saveToFile(Qt.resolvedUrl("out/settings-local-" + name + ".png").toString().replace("file://", "")));
                wait(80);
            };
            wide.open("local");
            island.open("local");
            wait(300);
            // the section asks for the state as it opens
            verify(written().some(m => m.type === "local" && m.action === "status"));
            verify(root.text(wide, "Asking BMO's daemon…"));
            set(States.DESKTOP);
            // Gemma 4 12B is the brain in use
            const was = [links[0].provider, links[0].model];
            links.forEach(l => {
                l.provider = "llama";
                l.model = "gemma-4-12b-it-qat-q4_0";
            });
            wait(300);
            verify(root.text(wide, "In use"));
            verify(root.text(wide, "Gemma 4 12B"));
            verify(root.text(wide, "Best for this PC"));
            verify(root.text(wide, "llama.cpp v1.1.1  ·  build b12977"));
            verify(root.text(wide, "CUDA 13 · RTX 5080 16 GB · 873 MB"));
            test.shot(wide, "w-local");
            test.shot(island, "i-local");
            full("desktop");
            // the catalogue: the models that fit, a size bucket, a download asked
            const card = root.find(wide, i => i.settingKey === "localCatalogue" && i.light !== undefined);
            const count = () => root.find(card, i => i.text !== undefined && /^\d+ models?$/.test(i.text) && i.visible).text;
            compare(count(), "6 models");
            // below the fold: their signals, as a click sends them
            const sizes = root.find(card, i => i.options !== undefined && i.picked !== undefined && i.options.length === 4);
            sizes.picked("l");
            compare(count(), "2 models");
            sizes.picked("all");
            root.find(card, i => i.label === "Fits this PC").toggled();
            compare(count(), "6 models");
            // the search by name: typed, folded, every word found; a line when none is; Escape clears it
            const find = root.find(card, i => i.placeholder === "Search models");
            compare(find.height, M3E.size.buttonS);
            find.take(false);
            for (const k of "QWEN 3.5")
                keyClick(k);
            compare(count(), "3 models");
            full("search");
            for (const k of " zz")
                keyClick(k);
            compare(count(), "0 models");
            verify(root.text(card, 'No model matches "QWEN 3.5 zz".'));
            keyClick(Qt.Key_Escape);
            compare(find.text, "");
            compare(count(), "6 models");
            const qwen = root.find(card, i => i.modelData?.name === "Qwen 3.5 9B" && i.has !== undefined);
            root.find(qwen, i => i.icon === "download" && i.clicked !== undefined).clicked();
            compare(JSON.stringify(last()), JSON.stringify({
                "type": "local",
                "action": "pull",
                "ref": "unsloth/Qwen3.5-9B-GGUF:Q4_K_M"
            }));
            // its progress, as the daemon sends it
            set(Object.assign({}, States.DESKTOP, {
                "job": {
                    "kind": "pull",
                    "ref": "unsloth/Qwen3.5-9B-GGUF:Q4_K_M",
                    "done": 2100000000,
                    "total": 6598688544
                }
            }));
            wait(200);
            verify(root.find(card, i => i.text === "Qwen 3.5 9B" && i.visible && i.role === M3E.type.titleSmall));
            verify(root.find(card, i => i.text?.startsWith?.("2.1 of 6.6 GB") && i.visible));
            full("pulling");
            root.find(card, i => i.icon === "close" && i.clicked !== undefined && i.visible).clicked();
            compare(last().action, "cancel");
            // the memory setting goes to the daemon; the delay only for On use
            set(States.DESKTOP);
            const mem = root.find(wide, i => i.settingKey === "localMemory" && i.light !== undefined);
            root.find(mem, i => i.options !== undefined && i.picked !== undefined).picked("onUse");
            compare(JSON.stringify(last()), JSON.stringify({
                "type": "local",
                "action": "memory",
                "keep": "onUse"
            }));
            // an update asked for, never on its own
            mouseClick(root.find(wide, i => i.label === "Check for update" && i.visible));
            compare(last().action, "latest");
            // the laptop: a shared GPU, its own measured speed, no local brain in use
            links.forEach(l => {
                l.provider = was[0];
                l.model = was[1];
            });
            set(States.LAPTOP);
            wait(300);
            verify(root.text(wide, "Best for this PC"));
            full("laptop");
            test.shot(island, "i-local-laptop");
            // nothing installed yet, with a failure in words
            set(Object.assign({}, States.LAPTOP, {
                "engine": null,
                "models": [],
                "error": "a/model-GGUF changed since BMO's catalogue measured it: not downloaded."
            }));
            wait(300);
            verify(root.text(wide, "Not installed"));
            verify(root.text(wide, "a/model-GGUF changed since BMO's catalogue measured it: not downloaded."));
            mouseClick(root.find(wide, i => i.label === "Install" && i.visible));
            compare(last().action, "install");
            full("none");
            set(null);
        }
    }
}
