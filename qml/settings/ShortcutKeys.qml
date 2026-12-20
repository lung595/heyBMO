pragma ComponentBehavior: Bound

import QtQuick
import "../common"
import "combo.mjs" as Combo

// Settings › General › Shortcuts: one of BMO's keys in niri (fn: toggle, or the voice keys listen and dictate), drawn
// as key caps, and Change, which takes the next combo pressed (Esc cancels, Backspace puts back the toggle's default
// or takes a voice key away). The daemon checks it (shared/shortcut.ts): one niri
// already has is refused, naming niri's action; one an app uses too gets a note, kept if the user wants; then the
// daemon writes heybmo.kdl, checked by niri validate and put back on a refusal. When niri's config does not include
// that file, a card shows the exact line and adds it on Add the line only.
SettingRow {
    id: row

    required property BrainLink link
    property string fn: "toggle"
    // the toggle's combo and default, or a voice key's (no default)
    readonly property var current: fn === "toggle" ? link.shortcut : Object.assign({}, link.shortcut, {
        "combo": link.shortcut[fn] ?? "",
        "def": ""
    })
    // waiting for the keys
    property bool capturing: false
    // the combo pressed: waiting for the daemon's check, then for Keep it on a note
    property string pending: ""
    readonly property var checked: pending !== "" && link.shortcutCheck?.combo === pending ? link.shortcutCheck : null
    readonly property bool noted: !!checked && !checked.error && !checked.clash && checked.apps.length > 0
    readonly property bool refused: !!checked && (!!checked.error || !!checked.clash)
    // Not now on the include card, until the page opens again
    property bool includeLater: false

    function start() {
        pending = "";
        capturing = true;
        capture.forceActiveFocus();
    }
    function cancel() {
        capturing = false;
        pending = "";
    }
    function check(combo) {
        capturing = false;
        pending = combo;
        link.shortcutDo({
            "action": "check",
            "combo": combo
        });
    }
    function keep() {
        const combo = pending;
        pending = "";
        if (combo !== current.combo)
            link.shortcutDo({
                "action": "set",
                "combo": combo,
                "fn": fn
            });
    }
    function backspace() {
        return current.def ? "Backspace puts back " + current.def : "Backspace takes it away";
    }
    // why the combo pressed or the last change was refused ("": it was not)
    function refusal() {
        if (checked?.error)
            return checked.error;
        if (checked?.clash)
            return "niri already uses " + pending + ": " + checked.clash.action + " (" + checked.clash.file + "). Choose another, or change that one first.";
        return link.shortcutError;
    }
    // what a key does while capturing; the keyboard's focus goes back to Change after
    function press(key, modifiers) {
        const back = key === Qt.Key_Backspace && !(modifiers & (Qt.ControlModifier | Qt.AltModifier | Qt.MetaModifier | Qt.ShiftModifier));
        const combo = back ? current.def : Combo.comboOf(key, modifiers);
        if (key !== Qt.Key_Escape && !combo && !back)
            return;
        changeButton.forceActiveFocus(Qt.TabFocusReason);
        if (key === Qt.Key_Escape)
            cancel();
        else if (!combo) {
            // a voice key taken away
            capturing = false;
            keep();
        } else
            check(combo);
    }

    settingKey: fn === "toggle" ? "shortcutKeys" : fn + "Keys"

    // a combo with nothing in its way is saved at once; the others wait for the user
    Connections {
        target: row.link
        function onShortcutCheckChanged() {
            // the link's own: row.checked may not have followed yet
            const c = row.link.shortcutCheck;
            if (c && c.combo === row.pending && !c.error && !c.clash && !c.apps.length)
                row.keep();
        }
    }

    trailing: Row {
        spacing: 8
        // the keys as caps: the current combo, the one pressed, or the invitation to press
        Repeater {
            model: Combo.capsOf(row.capturing ? "" : row.pending && !row.refused ? row.pending : row.current.combo)
            Rectangle {
                id: cap
                required property string modelData
                anchors.verticalCenter: parent?.verticalCenter
                width: Math.max(32, capText.implicitWidth + 16)
                height: 32
                radius: M3E.shape.small
                color: M3E.color.surfaceContainerHighest
                border.width: 1
                border.color: M3E.color.outlineVariant
                M3Text {
                    id: capText
                    anchors.centerIn: parent
                    text: cap.modelData
                    role: M3E.type.labelLarge
                    emphasized: true
                }
            }
        }
        M3Text {
            anchors.verticalCenter: parent.verticalCenter
            visible: !row.capturing && !row.pending && !row.current.combo
            text: row.current.known ? "None" : "…"
            role: M3E.type.labelLarge
            color: M3E.color.onSurfaceVariant
        }
        // the keys are taken here while capturing
        Rectangle {
            id: capture
            objectName: "capture"
            visible: row.capturing
            anchors.verticalCenter: parent.verticalCenter
            width: pressText.implicitWidth + 32
            height: 32
            radius: M3E.shape.small
            color: M3E.color.primaryContainer
            border.width: 2
            border.color: M3E.color.primary
            Accessible.role: Accessible.Button
            Accessible.name: "Press the new shortcut. Escape cancels, " + row.backspace()
            Keys.onShortcutOverride: event => event.accepted = true
            Keys.onPressed: event => {
                event.accepted = true;
                row.press(event.key, event.modifiers);
            }
            onActiveFocusChanged: {
                if (!activeFocus && row.capturing)
                    row.cancel();
            }
            M3Text {
                id: pressText
                anchors.centerIn: parent
                text: "Press the keys"
                role: M3E.type.labelLarge
                color: M3E.color.onPrimaryContainer
            }
        }
        M3Button {
            id: changeButton
            objectName: "change"
            anchors.verticalCenter: parent.verticalCenter
            variant: row.capturing ? "text" : "outlined"
            size: "s"
            label: row.capturing ? "Cancel" : row.link.shortcutBusy ? "Saving…" : row.current.combo ? "Change" : "Set"
            enabled: row.link.connected && !row.link.shortcutBusy
            onClicked: row.capturing ? row.cancel() : row.start()
        }
    }

    below: Column {
        width: parent?.width ?? 0
        spacing: 8
        M3Text {
            width: parent.width
            visible: row.capturing
            text: "Esc cancels. " + row.backspace() + "."
            role: M3E.type.bodySmall
            wrapMode: Text.Wrap
            color: M3E.color.primary
        }
        // refused: not a combo, or niri's own
        M3Text {
            objectName: "refused"
            width: parent.width
            visible: text !== ""
            text: row.refusal()
            role: M3E.type.bodyMedium
            wrapMode: Text.Wrap
            color: M3E.color.error
        }
        // an app's shortcut too: kept if the user wants
        Column {
            objectName: "note"
            width: parent.width
            visible: row.noted
            spacing: 8
            M3Text {
                width: parent.width
                text: row.noted ? row.pending + " is also " + row.checked.apps.join(", ").replace(/, ([^,]*)$/, " and $1") + ". niri keeps the keys: there, BMO gets them instead." : ""
                role: M3E.type.bodyMedium
                wrapMode: Text.Wrap
                color: M3E.color.onSurfaceVariant
            }
            Row {
                spacing: 8
                M3Button {
                    objectName: "keep"
                    variant: "tonal"
                    size: "s"
                    label: "Keep it"
                    onClicked: row.keep()
                }
                M3Button {
                    variant: "text"
                    size: "s"
                    label: "Choose another"
                    onClicked: row.start()
                }
            }
        }
        // niri's config does not read BMO's file: the exact line, added on yes only
        Rectangle {
            objectName: "includeCard"
            width: parent.width
            height: card.height + 24
            visible: row.fn === "toggle" && row.current.known && !row.current.included && !row.includeLater
            radius: M3E.shape.medium
            color: M3E.color.surfaceContainerHighest
            Column {
                id: card
                x: 16
                y: 12
                width: parent.width - 32
                spacing: 10
                M3Text {
                    width: parent.width
                    text: "niri does not read BMO's shortcut yet. Add this line at the end of niri's config.kdl?"
                    role: M3E.type.bodyMedium
                    wrapMode: Text.Wrap
                }
                Rectangle {
                    width: parent.width
                    height: line.implicitHeight + 16
                    radius: M3E.shape.small
                    color: M3E.color.surfaceContainerLowest
                    M3Text {
                        id: line
                        x: 12
                        y: 8
                        width: parent.width - 24
                        text: "include optional=true \"heybmo.kdl\""
                        font.family: M3E.mono
                        wrapMode: Text.WrapAnywhere
                    }
                }
                Row {
                    spacing: 8
                    M3Button {
                        objectName: "addLine"
                        variant: "filled"
                        size: "s"
                        icon: "check"
                        label: "Add the line"
                        enabled: row.link.connected && !row.link.shortcutBusy
                        onClicked: row.link.shortcutDo({
                            "action": "include"
                        })
                    }
                    M3Button {
                        variant: "outlined"
                        size: "s"
                        label: "Not now"
                        onClicked: row.includeLater = true
                    }
                }
            }
        }
    }
}
