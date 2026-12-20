pragma ComponentBehavior: Bound

import QtQuick
import qs.DCommon.Widgets
import "../common"
import "../install" as Install
import "local.mjs" as Local

// Settings › Local AI: llama.cpp run by BMO on this PC, from the daemon's local state (BrainLink.local): the engine
// (installed or updated only when asked, the driver's notice), the models suggested for this PC and the whole
// catalogue (LocalCatalogue), what is on disk, and how long a model stays in memory.
Column {
    id: section

    required property Store store
    required property BrainLink link
    readonly property var st: link.local
    readonly property string inUse: link.provider === "llama" ? link.model : ""
    // the model the memory note speaks of: the one in use, else the best pick
    readonly property var model: (st?.picks ?? []).find(p => p.id === inUse) ?? (st?.picks ?? []).find(p => p.best) ?? null

    function use(id) {
        store.setModel("llama", id);
        link.select("llama", id);
    }

    width: parent?.width ?? 0
    spacing: 24
    Component.onCompleted: link.localDo("status")

    Connections {
        target: section.link
        function onConnectedChanged() {
            if (section.link.connected)
                section.link.localDo("status");
        }
    }

    Group {
        title: "Local AI"
        text: "BMO's own brain on this PC: free, private, and it works offline. It is also the fallback when the subscription runs out, and the small fast model for direct commands."
        // the last failure, in words
        Rectangle {
            width: parent.width
            visible: !!section.st?.error
            height: visible ? error.height + 24 : 0
            radius: M3E.shape.large
            color: M3E.color.errorContainer
            DIcon {
                x: 16
                y: 12
                name: "error"
                size: 20
                color: M3E.color.onErrorContainer
            }
            M3Text {
                id: error
                x: 48
                y: 12
                width: parent.width - 64
                text: section.st?.error ?? ""
                role: M3E.type.bodyMedium
                wrapMode: Text.Wrap
                color: M3E.color.onErrorContainer
            }
        }
        M3Text {
            width: parent.width
            visible: !section.st
            topPadding: 8
            text: section.link.connected ? "Asking BMO's daemon…" : "Waiting for BMO's daemon…"
            role: M3E.type.bodyMedium
            color: M3E.color.onSurfaceVariant
        }
    }

    Card {
        id: engine
        settingKey: "localEngine"
        visible: !!section.st
        readonly property var e: section.st?.engine ?? null
        readonly property var job: section.st?.job?.kind === "install" ? section.st.job : null
        badge: e ? "Installed" : ""
        // narrow (the Island, DMS's page): the buttons go under the text
        Flow {
            id: engineFlow
            width: parent.width
            spacing: 16
            readonly property bool narrow: width < 640
            Row {
                width: engineFlow.narrow ? engineFlow.width : engineFlow.width - engineActions.width - 16
                spacing: 16
                Rectangle {
                    width: 48
                    height: 48
                    radius: 24
                    color: engine.e ? M3E.color.primaryContainer : M3E.color.surfaceContainerHighest
                    DIcon {
                        anchors.centerIn: parent
                        name: engine.e ? "memory" : "download_for_offline"
                        size: 24
                        color: engine.e ? M3E.color.onPrimaryContainer : M3E.color.onSurfaceVariant
                    }
                }
                Column {
                    width: parent.width - 64
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: 2
                    M3Text {
                        width: parent.width
                        text: engine.job ? "Installing llama.cpp" : engine.e ? "llama.cpp " + engine.e.version + "  ·  build " + engine.e.build : "Not installed"
                        role: M3E.type.titleMedium
                        elide: Text.ElideRight
                    }
                    M3Text {
                        width: parent.width
                        text: engine.job ? Local.jobLine(engine.job, null, 0) : engine.e ? Local.engineLine(section.st) : "BMO downloads llama.cpp's official build for " + Local.gpuName(section.st?.hardware) + " (" + (Local.BACKENDS[section.st?.hardware?.backends?.[0]] ?? "") + "), checks it and keeps it in his own folder. No password needed, and nothing installs until you press Install."
                        role: M3E.type.bodyMedium
                        wrapMode: Text.Wrap
                        color: M3E.color.onSurfaceVariant
                    }
                }
            }
            Row {
                id: engineActions
                leftPadding: engineFlow.narrow ? 52 : 0
                spacing: 4
                M3Button {
                    visible: !engine.e && !engine.job
                    icon: "download"
                    label: "Install"
                    enabled: !section.st?.job
                    onClicked: section.link.localDo("install")
                }
                M3Button {
                    visible: !!engine.e && !engine.job && (engine.e.latest ?? "") === ""
                    variant: "text"
                    icon: "update"
                    label: "Check for update"
                    onClicked: section.link.localDo("latest")
                }
                M3Button {
                    visible: !!engine.e && !engine.job && !!engine.e.latest && engine.e.latest !== engine.e.build
                    icon: "upgrade"
                    label: "Update to " + (engine.e?.latest ?? "")
                    enabled: !section.st?.job
                    onClicked: section.link.localDo("install")
                }
                M3Text {
                    visible: !!engine.e && !engine.job && engine.e.latest === engine.e.build
                    anchors.verticalCenter: parent.verticalCenter
                    rightPadding: 8
                    text: "Up to date"
                    role: M3E.type.labelLarge
                    color: M3E.color.onSurfaceVariant
                }
                M3Button {
                    visible: !!engine.job
                    variant: "text"
                    label: "Cancel"
                    onClicked: section.link.localDo("cancel")
                }
                M3Button {
                    visible: !!engine.e && !engine.job
                    variant: "text"
                    icon: "delete"
                    label: "Remove"
                    enabled: !section.st?.job
                    onClicked: section.link.localDo("remove")
                }
            }
        }
        Install.Wavy {
            width: parent.width
            visible: !!engine.job
            pct: engine.job?.total ? engine.job.done / engine.job.total * 100 : -1
        }
        // why an NVIDIA card runs without CUDA, and what brings it back
        Rectangle {
            width: parent.width
            visible: !!engine.e?.notice
            height: visible ? notice.height + 24 : 0
            radius: M3E.shape.medium
            color: M3E.color.tertiaryContainer
            M3Text {
                id: notice
                x: 16
                y: 12
                width: parent.width - 32
                text: engine.e?.notice ?? ""
                role: M3E.type.bodyMedium
                wrapMode: Text.Wrap
                color: M3E.color.onTertiaryContainer
            }
        }
        M3Text {
            width: parent.width
            text: Local.pcLine(section.st)
            role: M3E.type.bodySmall
            wrapMode: Text.Wrap
            color: M3E.color.onSurfaceVariant
        }
    }

    LocalCatalogue {
        visible: !!section.st
        link: section.link
        inUse: section.inUse
        onUsed: id => section.use(id)
    }

    Card {
        id: disk
        settingKey: "localDisk"
        visible: !!section.st
        readonly property real engineBytes: section.st?.disk?.engine ?? 0
        readonly property real modelBytes: section.st?.disk?.models ?? 0
        readonly property real free: section.st?.disk?.free ?? 0
        Row {
            width: parent.width
            M3Text {
                width: parent.width - total.width
                text: Local.size(disk.engineBytes + disk.modelBytes) + " used by the local AI"
                role: M3E.type.titleSmall
            }
            M3Text {
                id: total
                text: disk.free ? Local.size(disk.free) + " free" : ""
                role: M3E.type.bodyMedium
                color: M3E.color.onSurfaceVariant
            }
        }
        // the engine and the models against what is free
        Row {
            width: parent.width
            height: 8
            spacing: 2
            readonly property real all: Math.max(1, disk.engineBytes + disk.modelBytes + disk.free)
            Rectangle {
                width: Math.max(4, (parent.width - 4) * disk.engineBytes / parent.all)
                height: 8
                radius: 4
                color: M3E.color.secondary
            }
            Rectangle {
                width: Math.max(4, (parent.width - 4) * disk.modelBytes / parent.all)
                height: 8
                radius: 4
                color: M3E.color.primary
            }
            Rectangle {
                width: Math.max(0, parent.width - 4 - (parent.children[0].width + parent.children[1].width))
                height: 8
                radius: 4
                color: M3E.color.surfaceContainerHighest
            }
        }
        M3Text {
            text: "llama.cpp " + Local.size(disk.engineBytes) + "  ·  Models " + Local.size(disk.modelBytes)
            role: M3E.type.bodySmall
            color: M3E.color.onSurfaceVariant
        }
        Repeater {
            model: section.st?.models ?? []
            Rectangle {
                id: kept
                required property var modelData
                readonly property var pick: (section.st?.picks ?? []).find(p => p.id === modelData.id) ?? null
                readonly property bool here: section.inUse === modelData.id
                width: parent.width
                height: 64
                radius: M3E.shape.medium
                color: M3E.color.surfaceContainer
                DIcon {
                    x: 16
                    anchors.verticalCenter: parent.verticalCenter
                    name: kept.here ? "check_circle" : "deployed_code"
                    size: 24
                    color: kept.here ? M3E.color.primary : M3E.color.onSurfaceVariant
                }
                Column {
                    x: 56
                    width: parent.width - x - keptActions.width - 16
                    anchors.verticalCenter: parent.verticalCenter
                    M3Text {
                        width: parent.width
                        text: kept.pick?.name ?? kept.modelData.id
                        role: M3E.type.bodyLarge
                        elide: Text.ElideRight
                    }
                    M3Text {
                        width: parent.width
                        text: [kept.modelData.repo, kept.modelData.vision ? "with vision" : "", !kept.modelData.complete ? "not complete" : "", kept.modelData.speed ? Math.round(kept.modelData.speed.tps) + " /s here" : "", kept.here ? "in use" : ""].filter(s => s).join(" · ")
                        role: M3E.type.bodySmall
                        elide: Text.ElideRight
                        color: M3E.color.onSurfaceVariant
                    }
                }
                Row {
                    id: keptActions
                    anchors.right: parent.right
                    anchors.rightMargin: 8
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: 4
                    M3Text {
                        anchors.verticalCenter: parent.verticalCenter
                        rightPadding: 8
                        text: Local.size(kept.modelData.bytes)
                        role: M3E.type.bodyMedium
                        color: M3E.color.onSurfaceVariant
                    }
                    M3Button {
                        visible: !kept.here && kept.modelData.complete
                        variant: "tonal"
                        size: "xs"
                        label: "Use"
                        onClicked: section.use(kept.modelData.id)
                    }
                    M3Button {
                        variant: "standard"
                        icon: "speed"
                        visible: kept.modelData.complete && !!section.st?.engine
                        enabled: !section.st?.job
                        Accessible.name: "Measure " + (kept.pick?.name ?? kept.modelData.id) + " on this PC"
                        onClicked: section.link.localDo("check", {
                            "model": kept.modelData.id
                        })
                    }
                    M3Button {
                        variant: "standard"
                        icon: "delete"
                        enabled: !section.st?.job
                        Accessible.name: "Delete " + (kept.pick?.name ?? kept.modelData.id)
                        onClicked: section.link.localDo("delete", {
                            "model": kept.modelData.id
                        })
                    }
                }
            }
        }
        M3Text {
            visible: (section.st?.models ?? []).length === 0
            text: "No model yet: download one from the catalogue."
            role: M3E.type.bodyMedium
            color: M3E.color.onSurfaceVariant
        }
    }

    Card {
        id: mem
        settingKey: "localMemory"
        visible: !!section.st
        readonly property string keep: section.st?.memory?.keep ?? "island"
        readonly property int idle: section.st?.memory?.idleMin ?? 5
        Choice {
            room: parent.width
            options: [
                {
                    "value": "island",
                    "label": "While open",
                    "icon": "visibility"
                },
                {
                    "value": "onUse",
                    "label": "On use",
                    "icon": "timer"
                },
                {
                    "value": "always",
                    "label": "Always",
                    "icon": "bolt"
                }
            ]
            value: mem.keep
            onPicked: v => section.link.localDo("memory", {
                    "keep": v
                })
        }
        Row {
            spacing: 16
            enabled: mem.keep === "onUse"
            M3Text {
                anchors.verticalCenter: parent.verticalCenter
                text: "Unload after"
                role: M3E.type.bodyMedium
                color: Qt.alpha(M3E.color.onSurfaceVariant, parent.enabled ? 1 : 0.38)
            }
            Choice {
                options: [1, 5, 15, 30, 60].map(n => ({
                            "value": n,
                            "label": n + " min"
                        }))
                value: mem.idle
                onPicked: v => section.link.localDo("memory", {
                        "idleMin": v
                    })
            }
        }
        M3Text {
            width: parent.width
            text: Local.memoryNote(mem.keep, mem.idle, section.model?.name ?? "", section.model ? Local.memory(section.model, section.st?.hardware) : "")
            role: M3E.type.bodyMedium
            wrapMode: Text.Wrap
        }
        M3Text {
            width: parent.width
            text: "32k context, one conversation at a time: the rest of the memory stays free for BMO's voice."
            role: M3E.type.bodySmall
            wrapMode: Text.Wrap
            color: M3E.color.onSurfaceVariant
        }
    }
}
