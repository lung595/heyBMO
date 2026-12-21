import QtQuick
import "../common"
import "../install" as Install
import "entries.mjs" as Entries

// A card of the settings page (m3.material.io/components/cards, filled) for what a row cannot hold: its title and
// help from entries.mjs by settingKey, a badge beside the title, then what it holds. light() flashes it, like a row.
Rectangle {
    id: card

    required property string settingKey
    readonly property var entry: Entries.BY_ID[settingKey] ?? null
    property string help: entry?.help ?? ""
    // the title, the entry's label unless the card names its own (a brief's preset)
    property string title: entry?.label ?? ""
    property string badge
    default property alias content: body.data

    function light() {
        lit.light();
    }

    width: parent?.width ?? 0
    height: column.height + 30
    radius: M3E.shape.large
    color: M3E.color.surfaceContainerHigh
    Accessible.role: Accessible.Grouping
    Accessible.name: entry?.label ?? ""

    Install.Lit {
        id: lit
        radius: card.radius
    }
    Column {
        id: column
        x: 16
        y: 14
        width: parent.width - 32
        spacing: 2
        Row {
            spacing: 10
            M3Text {
                text: card.title
                role: M3E.type.titleMedium
            }
            Rectangle {
                visible: card.badge !== ""
                anchors.verticalCenter: parent.verticalCenter
                width: badgeText.implicitWidth + 16
                height: 22
                radius: M3E.shape.small
                color: M3E.color.tertiaryContainer
                M3Text {
                    id: badgeText
                    anchors.centerIn: parent
                    text: card.badge
                    role: M3E.type.labelSmall
                    emphasized: true
                    color: M3E.color.onTertiaryContainer
                }
            }
        }
        M3Text {
            width: parent.width
            bottomPadding: 10
            text: card.help
            role: M3E.type.bodyMedium
            wrapMode: Text.Wrap
            color: M3E.color.onSurfaceVariant
        }
        Column {
            id: body
            width: parent.width
            spacing: 12
        }
    }
}
