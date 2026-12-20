import QtQuick
import "../common"

// Settings › General: the reply language, the shortcuts, his window, the history and BMO's memory. clearAsked: the
// page asks first, then clears (Clearing.qml); go: a link to another section's row.
Column {
    id: section

    required property Store store
    // every section gets the store and the daemon's line (SettingsPage.load)
    required property BrainLink link
    // the history is being cleared
    property bool clearing: false
    signal go(string section, string key)
    signal clearAsked

    width: parent?.width ?? 0
    spacing: 24

    Group {
        title: "Language"
        text: "BMO always speaks aloud in English, his own voice; the screen keeps your language. The language you dictate in is in Voice."
        SettingRow {
            settingKey: "chatLang"
            trailing: Choice {
                options: [
                    {
                        "value": "fr",
                        "label": "Français"
                    },
                    {
                        "value": "en",
                        "label": "English"
                    },
                    {
                        "value": "auto",
                        "label": "Auto"
                    }
                ]
                value: section.store.chatLang
                onPicked: v => section.store.setChatLang(v)
            }
        }
    }
    Group {
        title: "Shortcuts"
        ShortcutKeys {
            link: section.link
        }
        SettingRow {
            settingKey: "shortcut"
            below: Choice {
                options: [
                    {
                        "value": "last",
                        "label": "Where I left him",
                        "icon": "history"
                    },
                    {
                        "value": "island",
                        "label": "Always the Island",
                        "icon": "call_to_action"
                    }
                ]
                value: section.store.shortcut
                onPicked: v => section.store.save("shortcut", v)
            }
        }
        ShortcutKeys {
            link: section.link
            fn: "listen"
        }
        ShortcutKeys {
            link: section.link
            fn: "dictate"
        }
    }
    Group {
        title: "Window"
        SettingRow {
            settingKey: "windowFloat"
            trailing: M3Switch {
                checked: section.store.windowFloat
                onToggled: on => section.store.save("windowFloat", on)
            }
        }
    }
    Group {
        title: "History and memory"
        SettingRow {
            settingKey: "history"
            trailing: M3Button {
                variant: "outlined"
                size: "s"
                icon: "delete_sweep"
                label: section.clearing ? "Clearing…" : "Clear history"
                enabled: !section.clearing
                // a red outline button: it erases
                roles: Object.assign({}, M3E.color, {
                    "onSurfaceVariant": M3E.color.error
                })
                onClicked: section.clearAsked()
            }
        }
        SettingRow {
            settingKey: "memory"
            trailing: M3Button {
                variant: "outlined"
                size: "s"
                label: "Open"
            }
        }
    }
    Group {
        title: "Rest"
        SettingRow {
            settingKey: "sleepAfter"
            trailing: Choice {
                options: [
                    {
                        "value": 5,
                        "label": "5 min"
                    },
                    {
                        "value": 15,
                        "label": "15 min"
                    },
                    {
                        "value": 30,
                        "label": "30 min"
                    },
                    {
                        "value": 0,
                        "label": "Never"
                    }
                ]
                value: section.store.sleepAfter
                onPicked: v => section.store.save("sleepAfter", v)
            }
        }
    }
    Group {
        SettingRow {
            settingKey: "sync"
        }
    }
}
