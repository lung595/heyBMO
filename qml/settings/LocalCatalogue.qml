pragma ComponentBehavior: Bound

import QtQuick
import qs.DCommon.Widgets
import "../common"
import "../install" as Install
import "local.mjs" as Local

// Settings › Local AI › Catalogue: the model recommended for this PC with its facts here (measured once installed,
// else estimated), every model of the catalogue with filters, and any other GGUF by name from Hugging Face, with the
// download's progress. Each model is downloaded, used or too big for this PC.
Card {
    id: cat

    required property BrainLink link
    required property string inUse
    signal used(string id)

    readonly property var st: link.local
    readonly property var hw: st?.hardware ?? null
    readonly property var best: (st?.picks ?? []).find(p => p.best) ?? null
    property var on: ["fits"]
    property string bucket: "all"
    readonly property var shown: Local.filter(st?.picks ?? [], on, bucket, find.text)
    readonly property var job: st?.job && st.job.kind !== "install" ? st.job : null
    // the download's last sample, to give its speed
    property var last: null
    property var sample: null

    function get(ref) {
        link.localDo("pull", {
            "ref": ref
        });
    }

    settingKey: "localCatalogue"
    onJobChanged: {
        last = sample;
        sample = job ? {
            "done": job.done,
            "at": Date.now()
        } : null;
    }

    // ── Recommended for this PC ──
    Rectangle {
        id: rec
        visible: !!cat.best
        width: parent.width
        height: recBox.height + 32
        radius: M3E.shape.large
        color: "transparent"
        border.width: 1
        border.color: M3E.color.outlineVariant
        readonly property string has: cat.best ? Local.stateOf(cat.best, cat.st, cat.inUse) : ""
        Column {
            id: recBox
            x: 16
            y: 16
            width: parent.width - 32
            spacing: 12
            Row {
                width: parent.width
                spacing: 16
                Rectangle {
                    width: 48
                    height: 48
                    radius: M3E.shape.medium
                    color: M3E.color.primaryContainer
                    DIcon {
                        anchors.centerIn: parent
                        name: cat.hw?.device === "shared" || cat.hw?.device === "cpu" ? "laptop" : "auto_awesome"
                        filled: true
                        size: 24
                        color: M3E.color.onPrimaryContainer
                    }
                }
                Column {
                    width: parent.width - 64
                    spacing: 2
                    Row {
                        spacing: 8
                        M3Text {
                            text: cat.best?.name ?? ""
                            role: M3E.type.titleLarge
                        }
                        Rectangle {
                            anchors.verticalCenter: parent.verticalCenter
                            width: bestText.implicitWidth + 16
                            height: 22
                            radius: M3E.shape.small
                            color: cat.best?.fits ? M3E.color.primary : M3E.color.tertiaryContainer
                            M3Text {
                                id: bestText
                                anchors.centerIn: parent
                                text: cat.best?.fits ? "Best for this PC" : "The quickest here"
                                role: M3E.type.labelSmall
                                emphasized: true
                                color: cat.best?.fits ? M3E.color.onPrimary : M3E.color.onTertiaryContainer
                            }
                        }
                    }
                    M3Text {
                        width: parent.width
                        text: (cat.best?.about ?? "") + " " + (cat.best?.license ?? "") + (cat.best?.fits ? "" : " " + Local.why(cat.best ?? {}, cat.hw))
                        role: M3E.type.bodyMedium
                        wrapMode: Text.Wrap
                        color: M3E.color.onSurfaceVariant
                    }
                }
            }
            // its four facts on this PC
            Row {
                id: facts
                width: parent.width
                spacing: 8
                readonly property real tile: (width - 3 * spacing) / 4
                Repeater {
                    model: cat.best ? [[cat.best.tools + "/16", "BMO's tools"], [Local.dots(cat.best.french), "French"], [Local.cold(cat.best), "first word, cold"], [Local.tps(cat.best), "words a second"]] : []
                    Rectangle {
                        id: fact
                        required property var modelData
                        width: facts.tile
                        height: 64
                        radius: M3E.shape.medium
                        color: M3E.color.surfaceContainerHighest
                        Column {
                            x: 12
                            anchors.verticalCenter: parent.verticalCenter
                            width: parent.width - 24
                            M3Text {
                                width: parent.width
                                text: fact.modelData[0]
                                role: M3E.type.titleMedium
                                elide: Text.ElideRight
                            }
                            M3Text {
                                width: parent.width
                                text: fact.modelData[1]
                                role: M3E.type.bodySmall
                                elide: Text.ElideRight
                                color: M3E.color.onSurfaceVariant
                            }
                        }
                    }
                }
            }
            M3Text {
                width: parent.width
                text: cat.best?.measured ? "Speed measured on this PC." : "Speed estimated (≈) from this PC's memory bandwidth; measured here once it is installed."
                role: M3E.type.bodySmall
                wrapMode: Text.Wrap
                color: M3E.color.onSurfaceVariant
            }
            Flow {
                width: parent.width
                spacing: 8
                Repeater {
                    model: cat.best ? [["build", "Tools"], cat.best.vision ? ["visibility", "Vision"] : null, cat.best.french >= 4 ? ["translate", "Good French"] : null, ["memory", Local.memory(cat.best, cat.hw)], ["download", Local.size(cat.best.bytes)]].filter(c => c) : []
                    Install.Chip {
                        required property var modelData
                        icon: modelData[0]
                        text: modelData[1]
                    }
                }
            }
            Row {
                anchors.right: parent.right
                spacing: 8
                M3Button {
                    visible: rec.has === "use" || rec.has === "have"
                    variant: "text"
                    label: "Delete"
                    enabled: !cat.st?.job
                    onClicked: cat.link.localDo("delete", {
                        "model": cat.best.id
                    })
                }
                M3Button {
                    icon: rec.has === "use" ? "check" : rec.has === "have" ? "" : "download"
                    label: rec.has === "use" ? "In use" : rec.has === "have" ? "Use" : rec.has === "pulling" ? "Downloading…" : "Download " + Local.size(cat.best?.bytes ?? 0)
                    enabled: rec.has === "have" || (rec.has === "get" && !cat.st?.job)
                    onClicked: rec.has === "have" ? cat.used(cat.best.id) : cat.get(cat.best.ref)
                }
            }
        }
    }

    // ── All models ──
    Row {
        width: parent.width
        topPadding: 8
        M3Text {
            width: parent.width - count.width
            text: "All models"
            role: M3E.type.titleMedium
        }
        M3Text {
            id: count
            text: cat.shown.length + (cat.shown.length === 1 ? " model" : " models")
            role: M3E.type.bodySmall
            color: M3E.color.onSurfaceVariant
        }
    }
    // centred, as tall as the size choice below: the page's 48 px bar would outweigh the list's own controls
    SearchBar {
        id: find
        anchors.horizontalCenter: parent.horizontalCenter
        width: Math.min(parent.width, 406)
        height: M3E.size.buttonS
        placeholder: "Search models"
        hint: false
        onEscaped: {
            if (text)
                text = "";
            else
                cat.forceActiveFocus();
        }
    }
    Flow {
        width: parent.width
        spacing: 8
        Repeater {
            model: [["fits", "Fits this PC", ""], ["tools", "Tools", "build"], ["vision", "Vision", "visibility"], ["french", "Good French", "translate"], ["fast", "Fast", "bolt"]]
            FilterChip {
                required property var modelData
                label: modelData[1]
                icon: modelData[2]
                checked: cat.on.includes(modelData[0])
                onToggled: cat.on = checked ? cat.on.filter(k => k !== modelData[0]) : cat.on.concat([modelData[0]])
            }
        }
    }
    Choice {
        room: parent.width
        options: [
            {
                "value": "all",
                "label": "Any size"
            },
            {
                "value": "s",
                "label": "Up to 3 GB"
            },
            {
                "value": "m",
                "label": "3 to 7 GB"
            },
            {
                "value": "l",
                "label": "Over 7 GB"
            }
        ]
        value: cat.bucket
        onPicked: v => cat.bucket = v
    }
    Column {
        width: parent.width
        spacing: 2
        Repeater {
            model: cat.shown
            Rectangle {
                id: row
                required property var modelData
                required property int index
                readonly property string has: Local.stateOf(modelData, cat.st, cat.inUse)
                readonly property bool big: modelData.why === "memory"
                width: parent.width
                height: rowText.height + 24
                topLeftRadius: index === 0 ? M3E.shape.large : M3E.shape.extraSmall
                topRightRadius: topLeftRadius
                bottomLeftRadius: index === cat.shown.length - 1 ? M3E.shape.large : M3E.shape.extraSmall
                bottomRightRadius: bottomLeftRadius
                color: M3E.color.surfaceContainer
                opacity: row.big ? 0.6 : 1
                DIcon {
                    x: 16
                    y: 14
                    name: row.big ? "block" : row.modelData.best ? "auto_awesome" : row.modelData.router ? "alt_route" : "deployed_code"
                    size: 24
                    color: M3E.color.onSurfaceVariant
                }
                Column {
                    id: rowText
                    x: 56
                    y: 12
                    width: parent.width - x - rowActions.width - 16
                    spacing: 2
                    M3Text {
                        width: parent.width
                        text: row.modelData.name
                        role: M3E.type.bodyLarge
                    }
                    M3Text {
                        width: parent.width
                        text: row.modelData.about
                        role: M3E.type.bodyMedium
                        wrapMode: Text.Wrap
                        color: M3E.color.onSurfaceVariant
                    }
                    M3Text {
                        width: parent.width
                        text: row.modelData.fits ? Local.facts(row.modelData, cat.hw) : Local.why(row.modelData, cat.hw)
                        role: M3E.type.bodySmall
                        wrapMode: Text.Wrap
                        color: row.modelData.fits ? M3E.color.onSurfaceVariant : M3E.color.tertiary
                    }
                }
                Row {
                    id: rowActions
                    anchors.right: parent.right
                    anchors.rightMargin: 12
                    y: 12
                    spacing: 8
                    M3Text {
                        anchors.verticalCenter: parent.verticalCenter
                        text: Local.size(row.modelData.bytes)
                        role: M3E.type.bodyMedium
                        color: M3E.color.onSurfaceVariant
                    }
                    Rectangle {
                        visible: row.has === "use" || row.big
                        anchors.verticalCenter: parent.verticalCenter
                        width: tag.implicitWidth + 16
                        height: 22
                        radius: M3E.shape.small
                        color: row.big ? M3E.color.errorContainer : M3E.color.primaryContainer
                        M3Text {
                            id: tag
                            anchors.centerIn: parent
                            text: row.big ? "Too big" : "In use"
                            role: M3E.type.labelSmall
                            emphasized: true
                            color: row.big ? M3E.color.onErrorContainer : M3E.color.onPrimaryContainer
                        }
                    }
                    M3Button {
                        visible: row.has === "have"
                        anchors.verticalCenter: parent.verticalCenter
                        variant: "tonal"
                        size: "xs"
                        label: "Use"
                        onClicked: cat.used(row.modelData.id)
                    }
                    M3Button {
                        visible: (row.has === "get" || row.has === "pulling") && !row.big
                        anchors.verticalCenter: parent.verticalCenter
                        variant: "tonal"
                        icon: row.has === "pulling" ? "downloading" : "download"
                        enabled: row.has === "get" && !cat.st?.job
                        Accessible.name: "Download " + row.modelData.name
                        onClicked: cat.get(row.modelData.ref)
                    }
                }
            }
        }
    }
    M3Text {
        width: parent.width
        visible: cat.shown.length === 0
        text: Local.noMatch(find.text, cat.on, cat.bucket)
        role: M3E.type.bodyMedium
        color: M3E.color.onSurfaceVariant
    }

    // ── Any other by name ──
    Row {
        width: parent.width
        topPadding: 8
        spacing: 12
        Field {
            id: ref
            width: parent.width - getButton.width - parent.spacing
            label: "Model on Hugging Face"
            placeholder: "owner/name-GGUF:Q4_K_M"
            mono: true
            onAccepted: getButton.clicked()
        }
        M3Button {
            id: getButton
            anchors.verticalCenter: ref.verticalCenter
            icon: "download"
            label: "Download"
            enabled: ref.text.trim() !== "" && !cat.st?.job
            onClicked: cat.get(ref.text.trim())
        }
    }
    M3Text {
        width: parent.width
        text: "owner/name, \":Q8_0\" for a quant, or a link to a .gguf file. Checked against Hugging Face's checksum."
        role: M3E.type.bodySmall
        wrapMode: Text.Wrap
        color: M3E.color.onSurfaceVariant
    }
    // the download or the check going on
    Row {
        width: parent.width
        visible: !!cat.job
        spacing: 12
        DIcon {
            anchors.verticalCenter: parent.verticalCenter
            name: cat.job?.kind === "check" ? "speed" : "downloading"
            size: 24
            color: M3E.color.primary
        }
        Column {
            width: parent.width - 24 - stop.width - 24
            spacing: 4
            Row {
                width: parent.width
                M3Text {
                    width: parent.width - jobText.width
                    text: ((cat.st?.picks ?? []).find(p => p.ref === cat.job?.ref || p.id === cat.job?.ref)?.name ?? cat.job?.ref ?? "")
                    role: M3E.type.titleSmall
                    elide: Text.ElideRight
                }
                M3Text {
                    id: jobText
                    text: Local.jobLine(cat.job, cat.last, cat.sample?.at ?? 0)
                    role: M3E.type.bodySmall
                    color: M3E.color.onSurfaceVariant
                }
            }
            Install.Wavy {
                width: parent.width
                pct: cat.job?.total ? cat.job.done / cat.job.total * 100 : -1
            }
            M3Text {
                text: cat.job?.kind === "check" ? "llama-bench, with nothing else loaded: it waits for a reply to end" : "Weights and vision part · checked, then kept · resumes where it stopped"
                role: M3E.type.bodySmall
                color: M3E.color.onSurfaceVariant
            }
        }
        M3Button {
            id: stop
            anchors.verticalCenter: parent.verticalCenter
            variant: "standard"
            icon: "close"
            Accessible.name: "Cancel"
            onClicked: cat.link.localDo("cancel")
        }
    }
    M3Text {
        width: parent.width
        text: Local.catalogueLine(cat.st?.catalogue)
        role: M3E.type.bodySmall
        color: M3E.color.onSurfaceVariant
    }
}
