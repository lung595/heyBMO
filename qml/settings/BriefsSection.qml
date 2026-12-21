pragma ComponentBehavior: Bound

import QtQuick
import "../common"

// Settings › Briefs: the presets (shared/briefs.ts), each a card: its name, its sources on or off in their order, the
// phrases and the short command that start it, Try it now, Duplicate and Delete. Every change goes to the daemon at
// once, which checks it, saves it in ~/.config/heybmo/briefs.json and sends it back. The first unlock and a time
// come next (Soon).
Column {
    id: section

    required property Store store
    // every section gets the store and the daemon's line (SettingsPage.load)
    required property BrainLink link

    readonly property var briefs: link.briefs ?? []
    // the source, what it reads and the Permissions category that gates it
    readonly property var sourceInfo: ({
            "weather": {
                "label": "Weather",
                "help": "From DMS, where you are",
                "category": "systemRead"
            },
            "agenda": {
                "label": "Agenda and tasks",
                "help": "Today and tomorrow, from DMS's calendar",
                "category": "agenda"
            },
            "notifications": {
                "label": "Notifications",
                "help": "Those since the last brief",
                "category": "notifications"
            }
        })

    // a copy of the list with brief i changed by f, sent
    function change(i, f) {
        const list = JSON.parse(JSON.stringify(section.briefs));
        f(list[i], list);
        link.setBriefs(list);
    }
    function fresh(name) {
        let n = 1;
        while (section.briefs.some(b => b.id === "brief-" + n))
            n++;
        return {
            "id": "brief-" + n,
            "name": name,
            "sources": ["weather", "agenda", "notifications"].map(k => ({
                        "key": k,
                        "on": true
                    })),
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
        };
    }

    width: parent?.width ?? 0
    spacing: 24

    Group {
        title: "Briefs"
        text: "A brief gathers what you pick and BMO tells it in a few lines. Say one of its phrases, or type /brief in the chat."
        Column {
            width: parent.width
            spacing: 12
            Repeater {
                model: section.briefs.length
                Card {
                    id: card
                    required property int index
                    readonly property var brief: section.briefs[index] ?? ({})
                    settingKey: "briefPreset"
                    title: brief.name ?? ""
                    help: index === 0 ? "The first one: /brief alone starts it." : ""
                    Field {
                        id: nameField
                        width: Math.min(parent.width, 320)
                        label: "Name"
                        text: card.brief.name ?? ""
                        onAccepted: if (text.trim())
                            section.change(card.index, b => b.name = text.trim())
                        onActiveFocusChanged: if (!activeFocus && text.trim() && text.trim() !== card.brief.name)
                            section.change(card.index, b => b.name = text.trim())
                    }
                    M3Text {
                        text: "Sources"
                        role: M3E.type.titleSmall
                        color: M3E.color.primary
                    }
                    Repeater {
                        model: card.brief.sources ?? []
                        Item {
                            id: src
                            required property var modelData
                            required property int index
                            readonly property var info: section.sourceInfo[modelData.key] ?? {}
                            readonly property bool gated: section.link.access?.[info.category] === "off"
                            width: parent.width
                            height: 48
                            M3Switch {
                                id: srcSwitch
                                anchors.verticalCenter: parent.verticalCenter
                                checked: src.modelData.on
                                onToggled: on => section.change(card.index, b => b.sources[src.index].on = on)
                            }
                            Column {
                                anchors.left: srcSwitch.right
                                anchors.leftMargin: 16
                                anchors.right: arrows.left
                                anchors.verticalCenter: parent.verticalCenter
                                opacity: src.gated ? 0.5 : 1
                                M3Text {
                                    text: src.info.label ?? src.modelData.key
                                    role: M3E.type.bodyLarge
                                }
                                M3Text {
                                    width: parent.width
                                    text: src.gated ? "Off in Permissions: left out" : src.info.help ?? ""
                                    role: M3E.type.bodySmall
                                    color: M3E.color.onSurfaceVariant
                                    elide: Text.ElideRight
                                }
                            }
                            Row {
                                id: arrows
                                anchors.right: parent.right
                                anchors.verticalCenter: parent.verticalCenter
                                M3Button {
                                    variant: "standard"
                                    size: "xs"
                                    icon: "arrow_upward"
                                    enabled: src.index > 0
                                    Accessible.name: "Move " + (src.info.label ?? "") + " up"
                                    onClicked: section.change(card.index, b => b.sources.splice(src.index - 1, 0, b.sources.splice(src.index, 1)[0]))
                                }
                                M3Button {
                                    variant: "standard"
                                    size: "xs"
                                    icon: "arrow_downward"
                                    enabled: src.index < (card.brief.sources?.length ?? 0) - 1
                                    Accessible.name: "Move " + (src.info.label ?? "") + " down"
                                    onClicked: section.change(card.index, b => b.sources.splice(src.index + 1, 0, b.sources.splice(src.index, 1)[0]))
                                }
                            }
                        }
                    }
                    M3Text {
                        text: "Phrases"
                        role: M3E.type.titleSmall
                        color: M3E.color.primary
                    }
                    Flow {
                        width: parent.width
                        spacing: 8
                        Repeater {
                            model: card.brief.phrases ?? []
                            FilterChip {
                                required property string modelData
                                required property int index
                                label: modelData + "  ×"
                                checked: true
                                Accessible.name: "Remove the phrase " + modelData
                                onToggled: section.change(card.index, b => b.phrases.splice(index, 1))
                            }
                        }
                    }
                    Row {
                        width: parent.width
                        spacing: 12
                        Field {
                            id: phraseField
                            width: Math.min(parent.width - commandField.width - 12, 320)
                            label: "Add a phrase"
                            placeholder: "quoi de neuf"
                            onAccepted: {
                                const p = text.trim();
                                if (p && !(card.brief.phrases ?? []).includes(p))
                                    section.change(card.index, b => b.phrases.push(p));
                                text = "";
                            }
                        }
                        Field {
                            id: commandField
                            width: 140
                            mono: true
                            label: "Short command"
                            placeholder: "!b"
                            text: card.brief.command ?? ""
                            onAccepted: section.change(card.index, b => b.command = text.trim())
                            onActiveFocusChanged: if (!activeFocus && text.trim() !== (card.brief.command ?? ""))
                                section.change(card.index, b => b.command = text.trim())
                        }
                    }
                    Row {
                        spacing: 8
                        M3Button {
                            variant: "filled"
                            size: "s"
                            icon: "play_arrow"
                            label: "Try it now"
                            onClicked: section.link.runBrief(card.brief.name)
                        }
                        M3Button {
                            variant: "outlined"
                            size: "s"
                            icon: "content_copy"
                            label: "Duplicate"
                            enabled: section.briefs.length < 12
                            onClicked: section.change(card.index, (b, list) => {
                                const copy = section.fresh(b.name + " 2");
                                copy.sources = b.sources;
                                copy.phrases = [];
                                list.splice(card.index + 1, 0, copy);
                            })
                        }
                        M3Button {
                            variant: "text"
                            size: "s"
                            icon: "delete"
                            label: "Delete"
                            onClicked: section.change(card.index, (b, list) => list.splice(card.index, 1))
                        }
                    }
                }
            }
            M3Button {
                variant: "tonal"
                size: "s"
                icon: "add"
                label: "New brief"
                enabled: section.link.briefsKnown && section.briefs.length < 12
                onClicked: section.link.setBriefs(section.briefs.concat([section.fresh("New brief")]))
            }
        }
    }
    Group {
        title: "Automatic"
        SettingRow {
            settingKey: "briefUnlock"
            trailing: M3Switch {
                enabled: false
            }
        }
        SettingRow {
            settingKey: "briefAt"
            trailing: M3Switch {
                enabled: false
            }
        }
    }
}
