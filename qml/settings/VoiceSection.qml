pragma ComponentBehavior: Bound

import QtQuick
import "../common"

// Settings › Voice: how BMO speaks (when, in which language, with which engine and voice), how you speak to him (the dictation
// language and engine), the conversation mode and the dictionary.
Column {
    id: section

    required property Store store
    required property BrainLink link

    width: parent?.width ?? 0
    spacing: 24

    Group {
        title: "BMO speaks"
        SettingRow {
            settingKey: "voice"
            below: Choice {
                options: [
                    {
                        "value": "off",
                        "label": "Off",
                        "icon": "voice_over_off"
                    },
                    {
                        "value": "dictation",
                        "label": "When I dictate",
                        "icon": "mic"
                    },
                    {
                        "value": "always",
                        "label": "Always",
                        "icon": "volume_up"
                    }
                ]
                value: section.store.voice
                onPicked: v => section.store.setVoice(v)
            }
        }
        SettingRow {
            settingKey: "speakLang"
            trailing: Choice {
                options: [
                    {
                        "value": "auto",
                        "label": "Auto"
                    },
                    {
                        "value": "fr",
                        "label": "Français"
                    },
                    {
                        "value": "en",
                        "label": "English"
                    }
                ]
                value: section.store.speakLang
                onPicked: v => section.store.save("speakLang", v)
            }
        }
        SettingRow {
            settingKey: "voiceEngine"
            below: Choice {
                options: [
                    {
                        "value": "light",
                        "label": "Light",
                        "icon": "bolt"
                    },
                    {
                        "value": "expressive",
                        "label": "Expressive",
                        "icon": "theater_comedy"
                    },
                    {
                        "value": "auto",
                        "label": "Auto",
                        "icon": "auto_awesome"
                    }
                ]
                value: section.store.voiceEngine
                onPicked: v => section.store.save("voiceEngine", v)
            }
        }
        SettingRow {
            settingKey: "expressiveVoice"
            visible: section.store.voiceEngine !== "light"
            below: Choice {
                options: [
                    {
                        "value": "hybrid-bmo",
                        "label": "Hybrid · bmo.onnx"
                    },
                    {
                        "value": "hybrid-fish",
                        "label": "Hybrid · Fish"
                    },
                    {
                        "value": "m3",
                        "label": "M3"
                    },
                    {
                        "value": "fish",
                        "label": "Fish"
                    },
                    {
                        "value": "fast",
                        "label": "Fast"
                    },
                    {
                        "value": "voxcpm2",
                        "label": "VoxCPM2"
                    }
                ]
                value: section.store.expressiveVoice
                onPicked: v => section.store.save("expressiveVoice", v)
            }
        }
    }
    Group {
        title: "You speak"
        SettingRow {
            settingKey: "voiceLang"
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
                value: section.store.voiceLang
                onPicked: v => section.store.setVoiceLang(v)
            }
        }
        SettingRow {
            settingKey: "dictationEngine"
            below: Choice {
                options: [
                    {
                        "value": "whisper",
                        "label": "Whisper"
                    },
                    {
                        "value": "cohere",
                        "label": "Cohere Nano"
                    }
                ]
                value: section.store.dictationEngine
                onPicked: v => section.store.setDictationEngine(v)
            }
        }
        SettingRow {
            settingKey: "holdSpace"
        }
    }
    Group {
        title: "Conversation mode"
        SettingRow {
            settingKey: "conversation"
            trailing: M3Switch {}
        }
        SettingRow {
            settingKey: "listenTime"
            below: Row {
                spacing: 16
                // 3 to 30 s, 8 by default
                Item {
                    width: 240
                    height: 24
                    anchors.verticalCenter: parent.verticalCenter
                    readonly property real at: (8 - 3) / (30 - 3)
                    Rectangle {
                        width: parent.width * parent.at - 6
                        height: 16
                        anchors.verticalCenter: parent.verticalCenter
                        radius: 8
                        color: Qt.alpha(M3E.color.onSurface, 0.38)
                    }
                    Rectangle {
                        x: parent.width * parent.at - 2
                        width: 4
                        height: 24
                        radius: 2
                        color: Qt.alpha(M3E.color.onSurface, 0.38)
                    }
                    Rectangle {
                        x: parent.width * parent.at + 6
                        width: parent.width - x
                        height: 16
                        anchors.verticalCenter: parent.verticalCenter
                        radius: 8
                        color: Qt.alpha(M3E.color.onSurface, 0.12)
                    }
                }
                M3Text {
                    anchors.verticalCenter: parent.verticalCenter
                    text: "8 s"
                    role: M3E.type.labelLarge
                    color: Qt.alpha(M3E.color.onSurface, 0.38)
                }
            }
        }
        SettingRow {
            settingKey: "listenSign"
            below: Choice {
                options: [
                    {
                        "value": "pill",
                        "label": "Mic pill"
                    },
                    {
                        "value": "glow",
                        "label": "Glow on his screen"
                    },
                    {
                        "value": "both",
                        "label": "Both"
                    }
                ]
                value: "both"
            }
        }
    }
    Group {
        title: "Dictionary"
        text: "Kept on this PC (~/.config/heybmo/dictionary.json, readable only by you). Never sent to the model."
        DictionaryCards {
            link: section.link
        }
    }
}
