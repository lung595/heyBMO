pragma ComponentBehavior: Bound

import QtQuick
import Quickshell
import qs.DCommon.Widgets
import "../common"
import "install.mjs" as Install

// Settings › System › Dependencies (layout A, by capability): what BMO needs to talk, hear, act on the PC and think
// on it, with what he found on this PC, the summary and Install all (never the expressive voice: it is asked for
// on its own), a card per capability, the plan before anything runs, the job going on, the failures in plain
// words, and the disk: what his downloads take, the unfinished ones, Remove everything. Everything goes through
// the daemon (InstallLink): the page can close while it installs.
Column {
    id: page

    // the page's own line; the chat's offer and first run have theirs
    property InstallLink link: InstallLink {}
    readonly property var st: link.install
    readonly property var rows: st?.rows ?? []
    readonly property var env: st?.env ?? ({})
    // Settings › Voice engine: on Expressive, the expressive voice counts like the rest
    property string engine: "auto"
    readonly property var sum: st ? Install.summary(st, engine) : null
    readonly property string dataDir: {
        const home = Quickshell.env("HOME");
        return home ? (Quickshell.env("XDG_DATA_HOME") || home + "/.local/share") + "/heybmo" : "";
    }

    // the plan: the ids asked for, shown or not, and a single small item that may start without it
    property var asked: []
    property bool planShown: false
    // the chips explained (What BMO found on this PC)
    property bool foundShown: false
    property bool direct: false
    // the root step's failure the user put away
    property string dismissed: ""
    readonly property var sysErr: st?.sysErr && dismissed !== st.sysErr.kind + st.sysErr.cmd ? st.sysErr : null
    readonly property var sysText: Install.sysWords(sysErr, rows)
    property bool removingAll: false
    // DMS's narrowest window: Install all goes under the summary, Set up with BMO under the chips
    readonly property bool narrow: width < 400

    function ask(ids, many) {
        asked = ids;
        direct = !many;
        link.askPlan(ids, many);
    }
    function sysAct(a) {
        if (a === "retry")
            link.retry({});
        else if (a === "others")
            link.retry({
                "others": true
            });
        else if (a === "copyName")
            Quickshell.clipboardText = sysErr.pkg ?? "";
        else if (a === "copyCmd")
            Quickshell.clipboardText = sysErr.cmd;
        else if (a === "check")
            link.check();
        else if (a === "dismiss")
            dismissed = sysErr.kind + sysErr.cmd;
    }

    Connections {
        target: page.link
        // one small item with nothing to say starts at once; the rest shows its plan
        function onPlanned(plan) {
            if (page.direct && !plan.ask && plan.ids.length && !plan.offline && plan.battery === "ok" && !plan.tight) {
                page.link.start(plan.ids);
                page.planShown = false;
            } else
                page.planShown = true;
            page.direct = false;
        }
    }
    Component.onCompleted: link.check()

    width: parent?.width ?? 0
    spacing: 12

    // under Settings › System's Dependencies title
    Column {
        width: parent.width
        spacing: 4
        M3Text {
            width: parent.width
            text: "What BMO needs to talk, hear you, act on the PC and think on it. He installs it himself, one thing or everything at once, into his own folder; system packages go through your package manager, with the command shown first."
            color: M3E.color.onSurfaceVariant
            wrapMode: Text.Wrap
        }
    }

    M3Text {
        visible: !page.st
        text: page.link.connected ? "BMO looks at this PC…" : "Waiting for BMO's daemon…"
        color: M3E.color.onSurfaceVariant
    }

    // the summary
    Rectangle {
        // the settings' search lights it (entries.mjs: dependencies)
        readonly property string settingKey: "dependencies"
        function light() {
            sumLit.light();
        }
        visible: !!page.sum
        width: parent.width
        height: page.narrow ? sumText.implicitHeight + (allCol.visible ? allCol.implicitHeight + 12 : 0) + 40 : Math.max(sumText.implicitHeight, allCol.implicitHeight) + 40
        radius: M3E.shape.extraLarge
        color: M3E.color.surfaceContainerHigh
        Lit {
            id: sumLit
        }
        Ring {
            id: ring
            x: 20
            y: page.narrow ? 20 : (parent.height - height) / 2
            value: page.sum?.ready ?? 0
            total: page.sum?.total ?? 5
        }
        Column {
            id: sumText
            x: ring.x + ring.width + 16
            width: parent.width - x - (page.narrow ? 20 : allCol.width + 36)
            y: page.narrow ? 20 : (parent.height - implicitHeight) / 2
            spacing: 2
            M3Text {
                text: page.sum?.title ?? ""
                role: M3E.type.titleLarge
            }
            M3Text {
                width: parent.width
                text: page.sum?.text ?? ""
                color: M3E.color.onSurfaceVariant
                wrapMode: Text.Wrap
            }
        }
        Column {
            id: allCol
            x: page.narrow ? sumText.x : parent.width - width - 20
            y: page.narrow ? sumText.y + sumText.implicitHeight + 12 : (parent.height - implicitHeight) / 2
            spacing: 6
            visible: (page.sum?.things ?? 0) > 0
            M3Button {
                anchors.right: parent.right
                variant: "filled"
                icon: "download"
                label: "Install all (" + (page.sum?.things ?? 0) + ")"
                enabled: page.env.online !== false
                onClicked: page.ask(page.sum.ids, true)
            }
            M3Text {
                anchors.right: parent.right
                text: page.sum ? Install.allLine(page.sum) : ""
                role: M3E.type.labelSmall
                color: M3E.color.onSurfaceVariant
            }
        }
    }

    // what BMO found on this PC
    Item {
        visible: !!page.st
        width: parent.width
        height: page.narrow ? chips.implicitHeight + 8 + setupButton.height : Math.max(chips.implicitHeight, setupButton.height)
        Flow {
            id: chips
            width: parent.width - (page.narrow ? 0 : setupButton.width + 12)
            spacing: 8
            Chip {
                onClicked: page.foundShown = !page.foundShown
                icon: "deployed_code"
                text: (page.env.os || "Linux") + (page.env.manager ? " · " + page.env.manager : "")
                warn: !Install.runsRoot(page.env)
            }
            Chip {
                onClicked: page.foundShown = !page.foundShown
                visible: !!page.env.gpu
                icon: "memory"
                text: page.env.gpu ?? ""
            }
            Chip {
                onClicked: page.foundShown = !page.foundShown
                icon: "hard_drive"
                text: Install.size(page.env.freeMB ?? 0) + " free"
            }
            Chip {
                onClicked: page.foundShown = !page.foundShown
                visible: !!page.env.onBattery
                icon: "battery_alert"
                text: "On battery · " + (page.env.battery ?? "?") + " %"
                warn: true
            }
            Chip {
                onClicked: page.foundShown = !page.foundShown
                visible: page.env.online === false || !!page.env.metered
                icon: page.env.online === false ? "wifi_off" : "network_check"
                text: page.env.online === false ? "Offline" : "Metered connection"
                warn: true
            }
        }
        M3Button {
            id: setupButton
            x: page.narrow ? 0 : parent.width - width
            y: page.narrow ? chips.implicitHeight + 8 : 0
            variant: "tonal"
            size: "xs"
            icon: "auto_fix_high"
            label: "Set up with BMO"
            onClicked: {
                page.link.setup({
                    "state": "on",
                    "step": "hello"
                });
                Quickshell.execDetached(["dms", "ipc", "call", "heybmo", "show"]);
            }
        }
    }

    // what the chips mean, when one is clicked
    Rectangle {
        visible: page.foundShown && !!page.st
        width: parent.width
        height: foundCol.implicitHeight + 32
        radius: M3E.shape.large
        color: M3E.color.surfaceContainerHigh
        Column {
            id: foundCol
            x: 16
            y: 16
            width: parent.width - 32
            spacing: 10
            M3Text {
                text: "What BMO found on this PC"
                role: M3E.type.titleMedium
            }
            Repeater {
                model: page.foundShown && page.st ? Install.found(page.env) : []
                Row {
                    id: foundLine
                    required property var modelData
                    width: foundCol.width
                    spacing: 12
                    DIcon {
                        name: foundLine.modelData.icon
                        size: 20
                        color: M3E.color.onSurfaceVariant
                    }
                    Column {
                        width: foundLine.width - 32
                        spacing: 2
                        M3Text {
                            text: foundLine.modelData.title
                            role: M3E.type.titleSmall
                        }
                        M3Text {
                            width: parent.width
                            text: foundLine.modelData.text
                            role: M3E.type.bodySmall
                            color: M3E.color.onSurfaceVariant
                            wrapMode: Text.Wrap
                        }
                    }
                }
            }
            Row {
                anchors.right: parent.right
                spacing: 8
                M3Button {
                    variant: "text"
                    label: "Check again"
                    onClicked: page.link.check()
                }
                M3Button {
                    variant: "tonal"
                    label: "OK"
                    onClicked: page.foundShown = false
                }
            }
        }
    }

    PlanCard {
        visible: page.planShown && !!page.link.plan
        width: parent.width
        link: page.link
        plan: page.link.plan
        rows: page.rows
        asked: page.asked
        onClosed: page.planShown = false
        onReasked: ids => {
            page.asked = ids;
            page.link.askPlan(ids, true);
        }
    }

    RunBanner {
        visible: !!page.st?.run
        width: parent.width
        link: page.link
    }

    Notice {
        visible: !!page.sysText
        width: parent.width
        title: page.sysText?.title ?? ""
        body: page.sysText?.body ?? ""
        raw: page.sysText?.raw ?? ""
        actions: (page.sysText?.actions ?? []).map(a => ({
                    "id": a,
                    "label": a === "others" && page.sysErr?.others ? "Install the " + (page.sysErr.others.length === 1 ? "other one" : page.sysErr.others.length + " others") : Install.SYS_ACTIONS[a]
                }))
        onActed: a => page.sysAct(a)
    }

    // an atomic system, or a package manager BMO does not know: he runs nothing as root, the list is yours to copy
    Rectangle {
        visible: !!page.st?.copy
        width: parent.width
        height: copyCol.implicitHeight + 32
        radius: M3E.shape.large
        color: M3E.color.surfaceContainerHigh
        Rectangle {
            width: 4
            height: parent.height
            radius: 2
            color: M3E.color.primary
        }
        Column {
            id: copyCol
            x: 18
            y: 16
            width: parent.width - 36
            spacing: 10
            Row {
                spacing: 10
                DIcon {
                    name: "terminal"
                    size: 24
                    color: M3E.color.primary
                }
                M3Text {
                    text: page.env.atomic ? "This system is image-based (atomic)" : "BMO does not know this system's package manager"
                    role: M3E.type.titleMedium
                }
            }
            M3Text {
                width: parent.width
                text: page.env.atomic ? "BMO runs nothing as root here: a new image needs a restart, which is yours to choose. He still installs everything that lives in your home folder. For the rest, run this, restart, then press Check again:" : "He knows dnf, pacman, apt and zypper. He still installs everything that lives in your home folder. For the rest, install these your way, then press Check again:"
                color: M3E.color.onSurfaceVariant
                wrapMode: Text.Wrap
            }
            CodeBox {
                width: parent.width
                text: page.st?.copy ?? ""
            }
            M3Button {
                variant: "tonal"
                label: "Check again"
                onClicked: page.link.check()
            }
        }
    }

    Notice {
        visible: page.env.online === false
        width: parent.width
        error: false
        icon: "wifi_off"
        title: "You are offline"
        body: "What is installed keeps working: BMO answers with a local model if he has one, and quick commands work. Installing waits until you are back online."
    }

    Repeater {
        model: Install.CAPS
        CapCard {
            required property var modelData
            visible: page.rows.some(r => r.cap === modelData.id)
            width: page.width
            cap: modelData
            rows: page.rows
            env: page.env
            engine: page.engine
            link: page.link
            dataDir: page.dataDir
            onInstallAsked: ids => page.ask(ids, ids.length > 1)
        }
    }

    // the disk: what BMO's downloads take, the unfinished ones, and Remove everything
    Rectangle {
        id: disk
        // the settings' search lights it (entries.mjs: depRemove)
        readonly property string settingKey: "depRemove"
        function light() {
            diskLit.light();
        }
        visible: !!page.st
        width: parent.width
        height: diskCol.implicitHeight + 32
        radius: M3E.shape.extraLarge
        color: M3E.color.surfaceContainerHigh
        readonly property var d: page.st?.disk ?? ({})
        readonly property real total: (d.voice ?? 0) + (d.dictation ?? 0) + (d.engine ?? 0) + (d.models ?? 0) + (d.other ?? 0) + (d.partial ?? 0)
        Lit {
            id: diskLit
        }
        Column {
            id: diskCol
            x: 16
            y: 16
            width: parent.width - 32
            spacing: 10
            Row {
                spacing: 10
                DIcon {
                    name: "hard_drive"
                    size: 24
                    color: M3E.color.onSurfaceVariant
                }
                M3Text {
                    text: "Disk · " + Install.size(disk.total) + " in BMO's folder"
                    role: M3E.type.titleMedium
                }
            }
            M3Text {
                width: parent.width
                text: [["Voices", disk.d.voice], ["Dictation", disk.d.dictation], ["Local AI engine", disk.d.engine], ["Local AI models", disk.d.models], ["uv", disk.d.other]].filter(p => p[1] > 0).map(p => p[0] + " " + Install.size(p[1])).join(" · ") || "Nothing downloaded yet."
                color: M3E.color.onSurfaceVariant
                wrapMode: Text.Wrap
            }
            Row {
                visible: (disk.d.partial ?? 0) > 0
                spacing: 8
                M3Text {
                    anchors.verticalCenter: parent.verticalCenter
                    text: "Unfinished downloads: " + Install.size(disk.d.partial ?? 0)
                    color: M3E.color.onSurfaceVariant
                }
                M3Button {
                    anchors.verticalCenter: parent.verticalCenter
                    variant: "text"
                    label: "Clear"
                    enabled: !page.st?.run
                    onClicked: page.link.clearPartial()
                }
            }
            M3Text {
                width: parent.width
                text: "Only the voice you chose updates by itself. Each download is checked against its published fingerprint (sha256) before it is used. System packages follow your system's updates. If you delete heyBMO's folder, BMO removes his downloads by himself."
                role: M3E.type.bodySmall
                color: M3E.color.onSurfaceVariant
                wrapMode: Text.Wrap
            }
            M3Button {
                visible: !page.removingAll
                variant: "outlined"
                icon: "delete_sweep"
                label: "Remove everything BMO downloaded"
                enabled: disk.total > 0
                onClicked: page.removingAll = true
            }
            Column {
                visible: page.removingAll
                width: parent.width
                spacing: 8
                M3Text {
                    width: parent.width
                    text: "Remove everything BMO downloaded?"
                    role: M3E.type.titleSmall
                }
                M3Text {
                    width: parent.width
                    text: "Frees " + Install.size(disk.total) + ": his voices, dictation, the local AI's engine and models, uv and its Pythons. Your conversations, settings and keys stay, and so do the system packages. Anything installing now stops."
                    color: M3E.color.onSurfaceVariant
                    wrapMode: Text.Wrap
                }
                Row {
                    spacing: 8
                    M3Button {
                        variant: "text"
                        label: "Cancel"
                        onClicked: page.removingAll = false
                    }
                    M3Button {
                        variant: "filled"
                        label: "Remove everything"
                        roles: Object.assign({}, M3E.color, {
                            "primary": M3E.color.error,
                            "onPrimary": M3E.color.onError
                        })
                        onClicked: {
                            page.removingAll = false;
                            page.link.removeAll();
                        }
                    }
                }
            }
        }
    }
}
