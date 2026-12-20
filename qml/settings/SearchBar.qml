import QtQuick
import qs.DCommon.Widgets
import "../common"

// The settings' search bar (m3.material.io/components/search): a 48 px pill in the highest container, the search
// icon, the field, and on the right a clear button while it has text, else the "/" that takes you there.
FocusScope {
    id: bar

    property alias text: input.text
    // what the empty field says (and its name for a screen reader); hint: the "/" key, only where "/" leads here
    property string placeholder: "Search settings"
    property bool hint: true
    // Enter: open the first result; Escape: clear, then leave
    signal entered
    signal escaped

    // the keyboard comes here; select: what is typed is selected, to be typed over
    function take(select) {
        input.forceActiveFocus();
        if (select)
            input.selectAll();
        else
            input.cursorPosition = input.text.length;
    }

    implicitHeight: 48
    Accessible.role: Accessible.EditableText
    Accessible.name: placeholder

    Rectangle {
        anchors.fill: parent
        radius: height / 2
        color: M3E.layer(M3E.color.surfaceContainerHighest, M3E.color.onSurface, hover.hovered && !input.activeFocus ? M3E.state.hover : 0)
    }
    HoverHandler {
        id: hover
        cursorShape: Qt.IBeamCursor
    }
    TapHandler {
        onTapped: input.forceActiveFocus()
    }
    DIcon {
        x: 16
        anchors.verticalCenter: parent.verticalCenter
        name: "search"
        size: 24
        color: M3E.color.onSurfaceVariant
    }
    TextInput {
        id: input
        x: 56
        width: parent.width - x - 52
        anchors.verticalCenter: parent.verticalCenter
        focus: true
        clip: true
        selectByMouse: true
        color: M3E.color.onSurface
        selectionColor: M3E.color.primary
        selectedTextColor: M3E.color.onPrimary
        font.family: M3E.font
        font.pixelSize: M3E.type.bodyLarge.size
        font.letterSpacing: M3E.type.bodyLarge.tracking
        Keys.onReturnPressed: bar.entered()
        Keys.onEnterPressed: bar.entered()
        Keys.onEscapePressed: bar.escaped()
    }
    M3Text {
        x: input.x
        anchors.verticalCenter: parent.verticalCenter
        visible: input.text === ""
        text: bar.placeholder
        role: M3E.type.bodyLarge
        color: M3E.color.onSurfaceVariant
    }
    // the key that brings you here
    Rectangle {
        visible: bar.hint && input.text === "" && !input.activeFocus
        anchors.right: parent.right
        anchors.rightMargin: 20
        anchors.verticalCenter: parent.verticalCenter
        width: 26
        height: 20
        radius: 6
        color: "transparent"
        border.width: 1
        border.color: M3E.color.outlineVariant
        M3Text {
            anchors.centerIn: parent
            text: "/"
            role: M3E.type.labelMedium
            color: M3E.color.onSurfaceVariant
        }
    }
    M3Button {
        visible: input.text !== ""
        anchors.right: parent.right
        anchors.rightMargin: 4
        anchors.verticalCenter: parent.verticalCenter
        variant: "standard"
        icon: "close"
        Accessible.name: "Clear the search"
        onClicked: {
            input.text = "";
            input.forceActiveFocus();
        }
    }
}
