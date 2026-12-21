pragma ComponentBehavior: Bound

import QtQuick
import qs.Common
import qs.DCommon.Widgets
import qs.Widgets
import "../common"

// Settings › Approvals: what BMO may do without a card. The trust level, the access categories (system info,
// clipboard, notifications, windows and screenshots, Obsidian notes, music, the web, the agenda: off, ask or allowed) and the kinds of commands always allowed
// from a card. They live in the daemon (~/.config/heybmo/approvals.json),
// which the PC tools read at every call. Admin and private places always ask, whatever is set here.
Column {
    id: approvals

    required property BrainLink link

    readonly property var levels: ["ask", "readonly", "all"]
    readonly property var levelNames: ["Always ask", "Read-only automatic", "Everything except admin"]
    readonly property var levelTexts: ["Every command and every file read waits for your yes on a card.", "Commands that only read (date, ls, df, journalctl, git status, systemctl status…) and ordinary files run at once. Anything that can change something shows a card.", "Everything runs at once but admin commands, private places and deleting your home folder. Use with care."]
    readonly property var choices: ["off", "ask", "allowed"]
    readonly property var categories: [
        {
            "key": "systemRead",
            "name": "System info",
            "text": "Temperatures, memory, disks, battery, load, heaviest apps, Fedora version, pending updates, GPU and network, read without a command."
        },
        {
            "key": "clipboard",
            "name": "Clipboard",
            "text": "Read the text you copied (secrets masked before BMO sees it) and copy text for you."
        },
        {
            "key": "notifications",
            "name": "Notifications",
            "text": "Read your latest notifications, send you one, turn do-not-disturb on or off."
        },
        {
            "key": "windows",
            "name": "Windows and screenshots",
            "text": "List, focus and move your windows; take a screenshot of a screen or a window. A screenshot reaches BMO as it is: nothing on it is masked."
        },
        {
            "key": "notes",
            "name": "Obsidian notes",
            "text": "Search and read the notes of your Obsidian vault. Creating, adding to, sorting, merging or summarizing notes always shows a card first, whatever is set here, and Undo puts them back. A note is never deleted: a merge moves the old one to the vault's trash."
        },
        {
            "key": "music",
            "name": "Music",
            "text": "Play an album, a playlist, an artist or a song you ask for: in your default player when it can search (Dux Music), Feishin (its remote control), your music folder, YouTube Music or a Spotify link. Searching never asks."
        },
        {
            "key": "web",
            "name": "Web",
            "text": "Search the web with BMO's own search engine (SearXNG, run on this PC while he is awake) and read pages, with no cookies. What you search goes to the search engines, and the sites see this PC's address. Off by default. Addresses on your local network are read only when you typed them."
        },
        {
            "key": "agenda",
            "name": "Agenda",
            "text": "Read the events and tasks of DMS's calendar (khal or DankCalendar, with the accounts you set there), for today and the next days. Read only: BMO never creates, changes or deletes an event."
        }
    ]
    readonly property int levelIndex: Math.max(0, levels.indexOf(link.trustLevel))
    // a change sent while the daemon is down would be lost, and the values shown are only placeholders
    readonly property bool live: link.connected && link.trustKnown

    width: parent?.width ?? 0
    spacing: Theme.spacingL

    Column {
        width: parent.width
        spacing: Theme.spacingXS
        StyledText {
            text: "Approvals"
            font.pixelSize: Theme.fontSizeLarge
            font.weight: Theme.fontWeightMedium
            color: Theme.surfaceText
        }
        StyledText {
            width: parent.width
            wrapMode: Text.WordWrap
            text: "What BMO may do on this PC without asking. Every command still shows in the chat with its output. Admin commands always ask, and the system asks your password; private places (SSH and GPG keys, keyrings, browser profiles, .env files…) always ask too. Secrets in what BMO reads reach him masked."
            font.pixelSize: Theme.fontSizeSmall
            color: Theme.surfaceVariantText
        }
        StyledText {
            visible: !approvals.live
            width: parent.width
            wrapMode: Text.WordWrap
            text: "BMO is not running: approvals cannot be read or changed now."
            font.pixelSize: Theme.fontSizeSmall
            color: Theme.error
        }
    }

    Rectangle {
        width: parent.width
        height: body.implicitHeight + 2 * Theme.spacingL
        radius: M3E.shape.extraLarge
        color: Theme.surfaceContainer

        Column {
            id: body
            enabled: approvals.live
            x: Theme.spacingL
            y: Theme.spacingL
            width: parent.width - 2 * Theme.spacingL
            spacing: Theme.spacingL

            // the trust level
            Column {
                width: parent.width
                spacing: Theme.spacingS
                StyledText {
                    text: "Trust level"
                    font.pixelSize: Theme.fontSizeMedium
                    font.weight: Theme.fontWeightMedium
                    color: Theme.surfaceText
                }
                DButtonGroup {
                    arrowKeysSelect: false
                    // capped only when it does not fit: a cap splits the width evenly and cuts the longest label
                    maximumWidth: naturalWidth > body.width ? body.width : -1
                    model: approvals.levelNames
                    currentIndex: approvals.levelIndex
                    onSelectionChanged: (index, selected) => {
                        if (selected)
                            approvals.link.setTrust({
                                "level": approvals.levels[index]
                            });
                    }
                }
                StyledText {
                    width: parent.width
                    wrapMode: Text.WordWrap
                    text: approvals.levelTexts[approvals.levelIndex]
                    font.pixelSize: Theme.fontSizeSmall
                    color: approvals.levelIndex === 2 ? Theme.error : Theme.surfaceVariantText
                }
            }

            Rectangle {
                width: parent.width
                height: 1
                color: Theme.outlineVariant
            }

            // the access categories: off, ask (a card each time) or allowed (no card, the row still shows)
            Column {
                width: parent.width
                spacing: Theme.spacingM
                StyledText {
                    width: parent.width
                    wrapMode: Text.WordWrap
                    text: "Off: BMO cannot. Ask: a card each time. Allowed: no card; the chat still shows what he did."
                    font.pixelSize: Theme.fontSizeSmall
                    color: Theme.surfaceVariantText
                }
                Repeater {
                    model: approvals.categories
                    Row {
                        id: category
                        required property var modelData
                        width: body.width
                        spacing: Theme.spacingM
                        Column {
                            width: parent.width - accessGroup.width - Theme.spacingM
                            anchors.verticalCenter: parent.verticalCenter
                            spacing: Theme.spacingXS
                            StyledText {
                                text: category.modelData.name
                                font.pixelSize: Theme.fontSizeMedium
                                font.weight: Theme.fontWeightMedium
                                color: Theme.surfaceText
                            }
                            StyledText {
                                width: parent.width
                                wrapMode: Text.WordWrap
                                text: category.modelData.text
                                font.pixelSize: Theme.fontSizeSmall
                                color: Theme.surfaceVariantText
                            }
                        }
                        DButtonGroup {
                            id: accessGroup
                            anchors.verticalCenter: parent.verticalCenter
                            size: "small"
                            arrowKeysSelect: false
                            model: ["Off", "Ask", "Allowed"]
                            currentIndex: approvals.choices.indexOf(approvals.link.access[category.modelData.key])
                            onSelectionChanged: (index, selected) => {
                                if (selected)
                                    approvals.link.setTrust({
                                        [category.modelData.key]: approvals.choices[index]
                                    });
                            }
                        }
                    }
                }
            }

            Rectangle {
                width: parent.width
                height: 1
                color: Theme.outlineVariant
            }

            // the kinds always allowed from a card
            Column {
                width: parent.width
                spacing: Theme.spacingS
                StyledText {
                    text: "Always allowed"
                    font.pixelSize: Theme.fontSizeMedium
                    font.weight: Theme.fontWeightMedium
                    color: Theme.surfaceText
                }
                StyledText {
                    width: parent.width
                    wrapMode: Text.WordWrap
                    text: approvals.link.allowed.length ? (approvals.link.trustLevel === "ask" ? "Kept, but Always ask is on: they ask too." : "These commands run without a card, unless they reach a private place.") : "Nothing yet. Choose Always allow on a card and its command shows here."
                    font.pixelSize: Theme.fontSizeSmall
                    color: Theme.surfaceVariantText
                }
                Repeater {
                    model: approvals.link.allowed
                    Rectangle {
                        id: entry
                        required property string modelData
                        width: body.width
                        height: 48
                        radius: M3E.shape.large
                        color: Theme.surfaceContainerHigh
                        DIcon {
                            id: entryIcon
                            x: Theme.spacingL
                            anchors.verticalCenter: parent.verticalCenter
                            name: "terminal"
                            size: 20
                            color: Theme.primary
                        }
                        StyledText {
                            anchors.left: entryIcon.right
                            anchors.leftMargin: Theme.spacingM
                            anchors.right: removeButton.left
                            anchors.rightMargin: Theme.spacingS
                            anchors.verticalCenter: parent.verticalCenter
                            text: entry.modelData
                            elide: Text.ElideRight
                            color: Theme.surfaceText
                            font.family: "monospace"
                            font.pixelSize: Theme.fontSizeMedium
                        }
                        DIconButton {
                            id: removeButton
                            anchors.right: parent.right
                            anchors.rightMargin: Theme.spacingXS
                            anchors.verticalCenter: parent.verticalCenter
                            iconName: "close"
                            tooltipText: "Remove: ask again"
                            onClicked: approvals.link.setTrust({
                                "forget": entry.modelData
                            })
                        }
                    }
                }
            }
        }
    }
}
