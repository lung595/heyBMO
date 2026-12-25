import QtQuick
import QtTest
import "../../qml/common"
import "../../qml/settings"

// DMS's page for heyBMO (qml/settings/Settings.qml) in a pane as wide as DMS gives it (measured in DMS: 880 px at
// most, 664 in its window's default 1100 px, 388 in its narrowest 500 px window), next to BMO's own settings page on one plugin service as in the shell:
// the search on top, the rail on the left with BMO's page's eight sections, one section at a time, the keyboard and
// the pointer on the rail, a change on either page shows on the other, the source's link at the foot (run by
// qmltestrunner from settings.test.ts; pictures in test/qml/out). Brain, Local AI and Permissions are still DMS's
// own widgets, which the stubs do not have: only their titles show here.
Item {
    id: root

    width: 860 + 960
    height: 760

    QtObject {
        id: service
        property var data: ({})
        // the plugin's daemon as DMS lists it: what Ask BMO sent it
        property var pluginDaemonInstances: ({
                "heybmo": daemon
            })
        signal pluginDataChanged(string pluginId)
        function loadPluginData(id, key, fallback) {
            return key in data ? data[key] : fallback;
        }
        function savePluginData(id, key, value) {
            const d = Object.assign({}, data);
            d[key] = value;
            data = d;
            pluginDataChanged(id);
        }
    }
    QtObject {
        id: daemon
        property string asked: ""
        function askSettings(words) {
            asked = words;
            return "asked";
        }
    }
    Flickable {
        id: scroller
        width: 880
        height: parent.height
        contentHeight: dms.height
        clip: true
        // DMS's settings window behind the page
        Rectangle {
            width: scroller.width
            height: Math.max(dms.height, scroller.height)
            color: M3E.color.surfaceContainer
        }
        Settings {
            id: dms
            width: scroller.width
            pluginService: service
        }
    }
    Store {
        id: prefs
        pluginService: service
    }
    SettingsPage {
        id: wide
        x: 860
        width: 960
        height: 640
        store: prefs
    }

    function find(item, test) {
        if (test(item))
            return item;
        for (const c of item.children) {
            const f = find(c, test);
            if (f)
                return f;
        }
        return null;
    }
    function all(item, test, out) {
        if (test(item))
            out.push(item);
        for (const c of item.children)
            all(c, test, out);
        return out;
    }
    function row(page, key) {
        return find(page, i => i.settingKey === key && i.light !== undefined);
    }
    function railItem(page, id) {
        return find(page, i => i.modelData?.id === id && i.count !== undefined);
    }
    function named(item, name) {
        return find(item, i => i.objectName === name);
    }
    readonly property var ids: ["general", "appearance", "bar", "voice", "brain", "local", "permissions", "system"]

    TestCase {
        id: test
        name: "DmsPage"
        when: windowShown

        function shot(name) {
            mouseMove(root, root.width - 2, root.height - 2);
            wait(80);
            scroller.grabToImage(r => r.saveToFile(Qt.resolvedUrl("out/settings-" + name + ".png").toString().replace("file://", "")));
            wait(80);
        }
        function sized(w) {
            scroller.width = w;
            scroller.contentY = 0;
            wait(80);
        }
        function init() {
            sized(880);
            dms.open("general");
            wait(80);
        }
        // the rail as DMS's page has it
        function rail() {
            return root.find(dms, i => i.tabStop !== undefined);
        }
        function search() {
            return root.find(dms, i => i.entered !== undefined && i.take !== undefined);
        }

        function test_1_search_on_top_the_rail_on_the_left_one_section() {
            const r = rail();
            const s = search();
            verify(r && s);
            // the search spans the page on top, the rail starts at its left under it
            compare(s.mapToItem(dms, 0, 0).x, 0);
            compare(s.width, dms.width);
            compare(r.mapToItem(dms, 0, 0).x, 0);
            verify(r.mapToItem(dms, 0, 0).y > s.mapToItem(dms, 0, 0).y + s.height);
            // BMO's page's eight sections, in its order
            const items = root.ids.map(id => root.railItem(dms, id));
            verify(items.every(i => i), "every section");
            for (let k = 1; k < items.length; k++)
                verify(items[k].mapToItem(dms, 0, 0).y > items[k - 1].mapToItem(dms, 0, 0).y, root.ids[k]);
            // one section at a time, right of the rail
            const lang = root.row(dms, "chatLang");
            verify(lang);
            verify(lang.mapToItem(dms, 0, 0).x >= r.width + 16);
            verify(!root.row(dms, "motion"), "Appearance waits for the rail");
            mouseClick(items[1]);
            compare(dms.section, "appearance");
            verify(root.row(dms, "motion"));
            verify(!root.row(dms, "chatLang"));
            // Bar & Island, BMO in the bar's own section
            mouseClick(items[2]);
            compare(dms.section, "bar");
            for (const key of ["miniWidget", "miniIsland", "miniScreens", "miniStyle", "miniStandby", "miniWakeDelay", "miniSleep", "miniKinds"])
                verify(root.row(dms, key), key);
            shot("dms-bar");
            mouseClick(items[3]);
            for (const key of ["voice", "speakLang", "voiceEngine", "expressiveVoice", "voiceLang", "conversation", "dictWords"])
                verify(root.row(dms, key), key);
            // the DMS link is not on DMS's own page
            mouseClick(items[7]);
            verify(!root.find(dms, i => i.label === "DMS page" && i.visible));
        }

        function test_2_wide_and_default_names_beside_icons_narrow_icons_only() {
            for (const [w, name] of [[880, "dms-wide"], [664, "dms-default"]]) {
                sized(w);
                const r = rail();
                verify(!r.compact, w + ": names beside the icons");
                compare(r.width, 180);
                verify(root.find(root.railItem(dms, "permissions"), i => i.text === "Permissions" && i.visible), "the name shows");
                shot(name);
            }
            sized(388);
            const r = rail();
            verify(r.compact && !r.labels, "icons only");
            compare(r.width, 64);
            const voice = root.railItem(dms, "voice");
            verify(!root.find(voice, i => i.text === "Voice" && i.visible), "no name under the icon");
            // every row keeps its control inside it: a wide one goes under the text
            const lang = root.row(dms, "chatLang");
            verify(lang.tight, "the language's choices go under its text");
            const choice = root.find(lang, i => i.options !== undefined);
            const at = choice.mapToItem(lang, 0, 0);
            verify(at.x >= 0 && at.x + choice.width <= lang.width, "inside the row");
            verify(at.y > root.find(lang, i => i.text === "Reply language").mapToItem(lang, 0, 0).y + 20, "under the text");
            shot("dms-narrow");
            // in every part-1 section, the button groups wrap to stay inside their row
            for (const id of ["general", "appearance", "voice"]) {
                dms.open(id);
                wait(120);
                const rows = root.all(dms, i => i.settingKey !== undefined && i.light !== undefined && i.visible, []);
                verify(rows.length > 2, id);
                for (const row of rows)
                    for (const group of root.all(row, i => i.full !== undefined && i.options !== undefined, [])) {
                        const p = group.mapToItem(row, 0, 0);
                        verify(p.x >= 0 && p.x + group.width <= row.width + 0.5, row.settingKey + " keeps its buttons inside");
                        for (const b of group.children.filter(c => c.modelData !== undefined))
                            verify(b.mapToItem(row, 0, 0).x + b.width <= row.width + 0.5, row.settingKey + ": " + b.modelData.label);
                    }
                if (id !== "general")
                    shot("dms-narrow-" + id);
            }
            dms.open("general");
            wait(80);
            // the pointer on an icon: its name beside it, over the section
            const tip = root.named(voice, "tip");
            verify(!tip.visible);
            mouseMove(voice, voice.width / 2, voice.height / 2);
            tryCompare(tip, "visible", true);
            verify(tip.mapToItem(dms, 0, 0).x >= r.width, "beside the rail");
            compare(root.find(tip, i => i.text !== undefined).text, "Voice");
            wait(60);
            scroller.grabToImage(g => g.saveToFile(Qt.resolvedUrl("out/settings-dms-narrow-tip.png").toString().replace("file://", "")));
            wait(80);
            mouseMove(root, root.width - 2, root.height - 2);
            tryCompare(tip, "visible", false);
            // the focus shows it too
            voice.forceActiveFocus(Qt.TabFocusReason);
            verify(tip.visible);
            sized(880);
        }

        function test_3_the_rail_by_keyboard() {
            const items = root.ids.map(id => root.railItem(dms, id));
            // "/" from the page goes to the search
            mouseClick(dms, dms.width - 4, dms.height - 80);
            keyClick(Qt.Key_Slash);
            verify(search().activeFocus, "/ takes you to the search");
            // Tab goes on to the rail: one stop, the section shown
            keyClick(Qt.Key_Tab);
            verify(items[0].activeFocus, "the rail after the search");
            verify(root.named(items[0], "focusRing").visible);
            // the arrows move the focus, Enter opens, the focus stays on the rail
            keyClick(Qt.Key_Down);
            keyClick(Qt.Key_Down);
            verify(items[2].activeFocus);
            compare(dms.section, "general");
            keyClick(Qt.Key_Return);
            compare(dms.section, "bar");
            verify(items[2].activeFocus);
            compare(items[2].activeFocusOnTab, true);
            compare(items[0].activeFocusOnTab, false);
            keyClick(Qt.Key_End);
            verify(items[7].activeFocus);
            keyClick(Qt.Key_Down);
            verify(items[0].activeFocus, "round");
            keyClick(Qt.Key_End);
            keyClick(Qt.Key_Home);
            keyClick(Qt.Key_Down);
            keyClick(Qt.Key_Space);
            compare(dms.section, "appearance");
            shot("dms-keys");
            // Tab leaves the rail for the section, Shift+Tab comes back
            keyClick(Qt.Key_Tab);
            verify(!items.some(i => i.activeFocus), "one Tab leaves the rail");
            keyClick(Qt.Key_Backtab);
            verify(items[1].activeFocus);
        }

        function test_4_the_rail_on_hover_and_press() {
            const voice = root.railItem(dms, "voice");
            const layer = root.named(voice, "stateLayer");
            mouseMove(root, root.width - 2, root.height - 2);
            tryCompare(layer, "opacity", 0);
            mouseMove(voice, voice.width / 2, voice.height / 2);
            tryCompare(layer, "opacity", M3E.state.hover);
            compare(dms.section, "general");
            verify(!root.named(voice, "focusRing").visible, "hover is not focus");
            mouseMove(voice, voice.width / 2, voice.height / 2);
            wait(60);
            scroller.grabToImage(g => g.saveToFile(Qt.resolvedUrl("out/settings-dms-hover.png").toString().replace("file://", "")));
            wait(80);
            mousePress(voice, voice.width / 2, voice.height / 2);
            tryCompare(layer, "opacity", M3E.state.pressed);
            mouseRelease(voice, voice.width / 2, voice.height / 2);
            compare(dms.section, "voice");
            verify(!root.named(voice, "focusRing").visible, "the mouse draws no ring");
            mouseMove(root, root.width - 2, root.height - 2);
            tryCompare(layer, "opacity", 0);
        }

        function test_5_the_search_counts_opens_and_asks_bmo() {
            const s = search();
            s.take(true);
            keyClick(Qt.Key_L);
            for (const c of "anguage")
                keyClick(c);
            verify(dms.searching);
            verify(dms.results.length > 0);
            // the rail counts the results by section, a section with none dims
            verify(root.railItem(dms, "general").count > 0);
            compare(root.railItem(dms, "system").opacity < 1 || root.railItem(dms, "system").count > 0, true);
            verify(!root.row(dms, "chatLang") || !root.row(dms, "chatLang").visible, "the results in the section's place");
            shot("dms-search");
            // Enter: the first result's section, its row lit
            const first = dms.grouped.first;
            keyClick(Qt.Key_Return);
            compare(dms.section, first.section);
            verify(!dms.searching);
            const lit = root.row(dms, first.id);
            tryVerify(() => root.find(lit, i => i.color !== undefined && i.opacity > 0.5 && i.color.toString() === "#495731") !== null, 1000, "the row lights");
            // nothing found: Ask BMO sends the words to his chat
            s.take(true);
            for (const c of "zzzqqq")
                keyClick(c);
            compare(dms.results.length, 0);
            shot("dms-empty");
            mouseClick(root.find(dms, i => i.label === "Ask BMO" && i.visible));
            compare(daemon.asked, "zzzqqq");
            // Escape clears the search
            s.take(true);
            keyClick(Qt.Key_Escape);
            verify(!dms.searching);
        }

        function test_6_a_change_on_either_page_shows_on_the_other() {
            mouseClick(root.find(root.row(dms, "chatLang"), i => i.text === "English"));
            compare(service.data.chatLang, "en");
            compare(root.find(root.row(wide, "chatLang"), i => i.options !== undefined).value, "en");
            wide.open("appearance");
            dms.open("appearance");
            wait(200);
            mouseClick(root.find(root.row(wide, "thinkDance"), i => i.text === "New dance"));
            compare(service.data.thinkDance, "new");
            compare(root.find(root.row(dms, "thinkDance"), i => i.options !== undefined).value, "new");
            scroller.contentY = root.row(dms, "thinkDance").mapToItem(dms, 0, 0).y - 100;
            wait(50);
            mouseClick(root.find(root.row(dms, "thinkDance"), i => i.text === "Current dance"));
            compare(root.find(root.row(wide, "thinkDance"), i => i.options !== undefined).value, "busy");
        }

        function test_7_links_and_clear_history() {
            // Clear history asks first, in DMS's dialog
            dms.open("general");
            wait(80);
            // General grew past the viewport: the row is scrolled to, as a user would
            scroller.contentY = Math.max(0, root.row(dms, "history").mapToItem(dms, 0, 0).y - 100);
            wait(50);
            mouseClick(root.find(root.row(dms, "history"), i => i.label === "Clear history"));
            const modal = root.find(dms, i => i.options !== undefined && i.showWithOptions !== undefined);
            compare(modal.options.title, "Clear history?");
            compare(modal.options.danger, true);
        }

        function test_8_the_source_at_the_foot() {
            for (const id of ["general", "voice", "system"]) {
                dms.open(id);
                wait(80);
                const link = root.find(dms, i => i.label === "github.com/lung595/heyBMO");
                verify(link, id);
                verify(dms.height - link.mapToItem(dms, 0, 0).y < 60, "at the very foot");
                compare(Math.round(link.mapToItem(dms, 0, 0).x + link.width / 2), Math.round(dms.width / 2));
            }
            // on BMO's page it stays at the pane's foot whatever the scroll
            const foot = root.find(wide, i => i.label === "github.com/lung595/heyBMO");
            const y0 = foot.mapToItem(wide, 0, 0).y;
            const f = root.find(wide, i => i.contentY !== undefined && i.contentHeight !== undefined);
            f.contentY = 300;
            wait(50);
            compare(foot.mapToItem(wide, 0, 0).y, y0);
            verify(y0 > wide.height - 48);
            dms.open("voice");
            wait(80);
            scroller.contentY = Math.max(0, scroller.contentHeight - scroller.height);
            wait(100);
            shot("dms-foot");
        }
        function test_9_the_shortcut_keys_narrow_by_keyboard() {
            sized(388);
            const r = root.row(dms, "shortcutKeys");
            verify(r, "the Shortcut row in General");
            const link = root.find(dms, i => i.shortcutDo !== undefined);
            link.handle(JSON.stringify({
                "type": "shortcut",
                "combo": "Mod+Shift+B",
                "included": true,
                "def": "Ctrl+Shift+B",
                "file": "/home/u/.config/niri/heybmo.kdl"
            }));
            const change = root.named(r, "change");
            const at = change.mapToItem(r, 0, 0);
            verify(r.tight, "the caps and Change go under the text");
            verify(at.x >= 0 && at.x + change.width <= r.width, "inside the row");
            // Tab to Change, Space takes the keys, the combo goes to the check, the focus comes back to Change
            change.forceActiveFocus(Qt.TabFocusReason);
            keyClick(Qt.Key_Space);
            verify(r.capturing);
            verify(root.named(r, "capture").activeFocus);
            keyClick(Qt.Key_K, Qt.ControlModifier | Qt.AltModifier);
            verify(!r.capturing);
            compare(r.pending, "Ctrl+Alt+K");
            verify(change.activeFocus);
            link.handle(JSON.stringify({
                "type": "shortcut",
                "combo": "Mod+Shift+B",
                "included": true,
                "def": "Ctrl+Shift+B",
                "check": {
                    "combo": "Ctrl+Alt+K",
                    "clash": {
                        "action": "spawn kitty",
                        "file": "dms/binds.kdl"
                    },
                    "apps": []
                }
            }));
            verify(root.named(r, "refused").visible);
            dms.open("general", "shortcutKeys");
            wait(200);
            shot("dms-narrow-shortcut");
            // Esc while taking the keys cancels and keeps the page
            keyClick(Qt.Key_Space);
            verify(r.capturing);
            keyClick(Qt.Key_Escape);
            verify(!r.capturing);
            verify(change.activeFocus);
            compare(dms.visible, true);
            sized(880);
        }
    }
}
