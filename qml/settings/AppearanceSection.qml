import QtQuick
import "../common"

// Settings › Appearance: his look, his dances, his outfit and the battery swap's scene.
Column {
    id: section

    required property Store store
    // every section gets the store and the daemon's line (SettingsPage.load)
    required property BrainLink link

    width: parent?.width ?? 0
    spacing: 24

    Group {
        title: "Look"
        text: "How BMO is drawn, everywhere. He can switch it himself when you ask (/look)."
        LookPicker {
            store: section.store
        }
    }
    Group {
        title: "Dance"
        SettingRow {
            settingKey: "danceMusic"
            trailing: M3Switch {
                checked: section.store.danceMusic
                onToggled: on => section.store.save("danceMusic", on)
            }
        }
        SettingRow {
            settingKey: "thinkDance"
            trailing: Choice {
                options: [
                    {
                        "value": "off",
                        "label": "Off"
                    },
                    {
                        "value": "busy",
                        "label": "Current dance"
                    },
                    {
                        "value": "new",
                        "label": "New dance"
                    }
                ]
                value: section.store.thinkDance
                onPicked: v => section.store.save("thinkDance", v)
            }
        }
    }
    Group {
        title: "Weather"
        SettingRow {
            settingKey: "weatherScenes"
            trailing: M3Switch {
                checked: section.store.weatherScenes
                onToggled: on => section.store.save("weatherScenes", on)
            }
        }
    }
    Group {
        title: "Outfit"
        SettingRow {
            settingKey: "winterOutfit"
            trailing: M3Switch {
                checked: section.store.winterOutfit
                onToggled: on => section.store.save("winterOutfit", on)
            }
        }
    }
    Group {
        title: "Battery swap"
        SettingRow {
            settingKey: "swapClosed"
            trailing: M3Switch {}
        }
        SettingRow {
            settingKey: "swapEvery"
            trailing: M3Switch {}
        }
    }
}
