pragma ComponentBehavior: Bound

import QtQuick
import Quickshell
import "exchanges.mjs" as Exchanges
import "../common"

// Bmo's green screen: the chosen exchange (what you asked, the commands he ran, the reply, what he touched),
// what you are saying, or a question from Bmo with Allow and Deny. As tall as its text, within `room`; an open
// card takes its height from the screen, down to the title and two lines, and gives it back closed. Its text
// selects with the mouse (ChatText), a right click on it asks for its menu (textMenuAsked: Chat.qml's TextMenu). The
// newest exchange follows its reply as it grows while its end is in sight; scrolled up, it stays where it is.
Rectangle {
    id: screen

    required property Client client
    // the height there is for the screen and the cards under it
    property real room: 0
    property bool cardsShown: false
    property real cardsNeed: 44
    // the battery swap plays
    property bool recharging: false

    // a command he ran, before the reply or after its fold
    component Cmd: CommandRow {
        required property int index
        modelData: screen.rowsView.rows[index]
        objectName: "row-" + modelData.id
        width: screenCol.width
        onStopRequested: id => screen.client.stopCmd(id)
    }
    property string fontFamily: ""
    // the text's own height, for the Island's
    readonly property real textHeight: screenCol.height
    // a question from Bmo needs the screen: the open card folds
    signal askShown
    // an error the brain's settings can fix: its button
    signal settingsRequested
    // a right click on a text (a ChatText): its menu, at this point of the screen
    signal textMenuAsked(ChatText target, string whole, point at)

    readonly property bool live: client.listening
    readonly property var ask: client.asks[0] ?? null
    // the command just copied, shown a moment on the screen
    property string copied: ""
    // the top line is your message (in capitals on the screen, as you wrote it when copied)
    readonly property bool asked: !recharging && !ask && !client.listening && !copied && !!client.shown
    readonly property bool streaming: client.busy && client.selected === client.exchanges.length - 1
    // the end of the text is out of sight (the scroll-down button shows)
    readonly property bool scrolledUp: replyView.contentHeight - replyView.height - replyView.contentY > 2
    // the end stays in sight as the text grows: the newest exchange's, until the user scrolls up, again once back down
    property bool following: true
    // the screen scrolls itself: not the user's scroll
    property bool steering: false
    // many rows: the reply first, the auto ones folded under a line (rowsOpen: unfolded)
    property bool rowsOpen: false
    readonly property var rowsView: Exchanges.rowsOf(ask ? [] : client.shown?.cmds ?? [], streaming, rowsOpen)
    readonly property string label: recharging ? "> RECHARGING…" : ask ? "> " + ask.title.toUpperCase() : client.listening ? "> LISTENING…" : copied ? "> COPIED ✓  " + copied : asked ? "> " + client.shown.ask : "> BEEP!"

    // the weather scene on his face: the reply's words wait for it (ms; 0 lets them out at once), shown as they were
    property string heldReply: ""
    // the exchange the words were held on: another one opened meanwhile shows its own
    property int heldAt: -1
    function hold(ms) {
        if (!holdTimer.running) {
            heldReply = client.shownReply;
            heldAt = client.selected;
        }
        holdTimer.interval = Math.max(1, ms);
        if (ms > 0)
            holdTimer.restart();
        else
            holdTimer.stop();
    }
    Timer {
        id: holdTimer
    }
    function copy(code) {
        Quickshell.clipboardText = code;
        // its first line, cut at 40 characters
        const line = code.split("\n")[0];
        copied = line.length > 40 || line !== code ? line.slice(0, 40) + "…" : code;
        copiedClear.restart();
    }
    // the screen's text under a point of the screen, the innermost
    function textAt(x, y) {
        let item = screenCol, p = mapToItem(screenCol, x, y);
        for (let c = item.childAt(p.x, p.y); c; c = item.childAt(p.x, p.y)) {
            p = item.mapToItem(c, p.x, p.y);
            item = c;
            if (c instanceof ChatText)
                return c;
        }
        return null;
    }
    // to the end of the text, gliding (the button) or at once (the text grew, a message sent), and follow it
    function toBottom(glides) {
        replyView.cancelFlick();
        glide.stop();
        following = true;
        const end = Math.max(0, replyView.contentHeight - replyView.height);
        if (glides) {
            glide.to = end;
            glide.start();
            return;
        }
        steering = true;
        replyView.contentY = end;
        steering = false;
    }

    height: Math.min(room - (cardsShown ? Math.max(44, Math.min(cardsNeed, room - 104)) : 0), screenCol.height + 36)
    radius: M3E.shape.large
    Behavior on height {
        NumberAnimation {
            duration: M3E.motion.defaultSpatial.duration
            easing.type: Easing.BezierSpline
            easing.bezierCurve: M3E.motion.defaultSpatial.curve
        }
    }
    onAskChanged: if (ask)
        askShown()
    // Bmo's own colour, a quiet green: a filled card, no outline
    color: M3E.bmo.surfaceContainer

    Timer {
        id: copiedClear
        interval: 1400
        onTriggered: screen.copied = ""
    }
    TapHandler {
        acceptedButtons: Qt.RightButton
        onTapped: point => {
            const t = screen.textAt(point.position.x, point.position.y);
            const p = t ? screen.mapToItem(t, point.position.x, point.position.y) : null;
            if (t)
                screen.textMenuAsked(t, t.wholeAt(p.x, p.y), point.position);
        }
    }
    NumberAnimation {
        id: glide
        target: replyView
        property: "contentY"
        // an effects curve: a spatial one would overshoot the end
        duration: M3E.motion.defaultEffects.duration
        easing.type: Easing.BezierSpline
        easing.bezierCurve: M3E.motion.defaultEffects.curve
    }

    Flickable {
        id: replyView
        anchors.fill: parent
        anchors.margins: 18
        contentHeight: screenCol.height
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        objectName: "replyView"
        onContentHeightChanged: if (screen.following)
            screen.toBottom(false)
        onHeightChanged: if (screen.following)
            screen.toBottom(false)
        onContentYChanged: if (!screen.steering && !glide.running)
            screen.following = !screen.scrolledUp
        // the user's flick or wheel wins over the glide and the follow
        onMovementStarted: {
            glide.stop();
            screen.following = false;
        }
        onMovementEnded: screen.following = !screen.scrolledUp
        Column {
            id: screenCol
            width: replyView.width
            spacing: 4
            // another exchange fades and slides in
            Connections {
                target: screen.client
                function onSelectedChanged() {
                    // an older exchange from its top, the newest at its end
                    screen.steering = true;
                    replyView.contentY = 0;
                    screen.steering = false;
                    screen.following = screen.client.selected === screen.client.exchanges.length - 1;
                    if (screen.following)
                        Qt.callLater(screen.toBottom, false);
                    screen.rowsOpen = false;
                    swap.restart();
                }
            }
            ParallelAnimation {
                id: swap
                NumberAnimation {
                    target: screenCol
                    property: "opacity"
                    from: 0
                    to: 1
                    duration: M3E.motion.defaultEffects.duration
                    easing.type: Easing.BezierSpline
                    easing.bezierCurve: M3E.motion.defaultEffects.curve
                }
                NumberAnimation {
                    target: screenCol
                    property: "y"
                    from: 8
                    to: 0
                    duration: M3E.motion.defaultSpatial.duration
                    easing.type: Easing.BezierSpline
                    easing.bezierCurve: M3E.motion.defaultSpatial.curve
                }
            }
            ChatText {
                objectName: "askLine"
                width: parent.width
                text: screen.label
                whole: screen.asked ? screen.client.shown.ask : text
                textFormat: TextEdit.PlainText
                // one line, as wide as the screen; Copy takes all of it
                wrapMode: TextEdit.NoWrap
                clip: true
                font.capitalization: screen.asked ? Font.AllUppercase : Font.MixedCase
                // your words in your DMS colour, Bmo's in his green
                color: screen.client.listening ? M3E.bmo.primary : M3E.color.primary
                font.family: screen.fontFamily
                font.pixelSize: 17
            }
            Repeater {
                // a count, not the rows: an output batch updates each row, never rebuilds them (or undoes a row opened)
                model: screen.rowsView.first ? 0 : screen.rowsView.rows.length
                delegate: Cmd {}
            }
            AskCard {
                width: parent.width
                visible: !!screen.ask
                ask: screen.ask
                onAnswered: (yes, always) => screen.client.answer(yes, always)
            }
            // the reply cut into text and data (tables, bar charts, gauges), or the hint before the first message
            ReplyBody {
                objectName: "replyBody"
                width: parent.width
                visible: !screen.live && !screen.ask
                reply: screen.client.shown ? holdTimer.running && screen.client.selected === screen.heldAt ? screen.heldReply : screen.client.shownReply : "Write to me below, or hold Space and talk."
                streaming: screen.streaming
                fontFamily: screen.fontFamily
                onCopyRequested: code => screen.copy(code)
            }
            // who answered when it was not the model picked: failover's brain, the small model (· auto) or a quick
            // command, done without a model (Settings › Brain › Speed)
            Text {
                width: parent.width
                visible: !screen.live && !screen.ask && !!screen.client.shown?.by
                text: screen.client.shown?.by === "quick command" ? "⚡ done without a model" : "↪ answered by " + (screen.client.shown?.by ?? "")
                textFormat: Text.PlainText
                color: "#7fbf9a"
                font.family: screen.fontFamily
                font.features: {
                    "liga": 0
                }
                font.pixelSize: 17
                elide: Text.ElideRight
            }
            // the error is the brain's settings' business: one click opens them
            M3Button {
                visible: !screen.live && !screen.ask && screen.client.shown?.fix === "settings"
                variant: "tonal"
                icon: "settings"
                label: "Open settings"
                roles: M3E.bmo
                onClicked: screen.settingsRequested()
            }
            // the small model or a quick command answered: the same question again, to the model picked
            M3Button {
                readonly property string by: screen.client.shown?.by ?? ""
                visible: !screen.live && !screen.ask && !screen.client.busy && (by === "quick command" || by.endsWith(" · auto"))
                variant: "tonal"
                icon: "replay"
                label: "Ask the big model"
                roles: M3E.bmo
                onClicked: screen.client.send(screen.client.shown?.ask ?? "", [], false, "", true)
            }
            // many rows, after the reply: those that ran on their own fold under this line, a click unfolds them
            Text {
                id: foldLine
                objectName: "foldLine"
                width: parent.width
                topPadding: 6
                visible: !screen.live && !screen.ask && screen.rowsView.folded > 0
                text: (screen.rowsOpen ? "▾ " : "▸ ") + screen.rowsView.folded + " auto command" + (screen.rowsView.folded === 1 ? "" : "s")
                color: "#7fbf9a"
                font.family: screen.fontFamily
                font.features: {
                    "liga": 0
                }
                font.pixelSize: 17
                MouseArea {
                    Accessible.role: Accessible.Button
                    Accessible.name: screen.rowsOpen ? "Fold the auto commands" : "Show the auto commands"
                    anchors.fill: parent
                    cursorShape: Qt.PointingHandCursor
                    onClicked: screen.rowsOpen = !screen.rowsOpen
                }
            }
            Repeater {
                model: screen.rowsView.first && !screen.live ? screen.rowsView.rows.length : 0
                delegate: Cmd {}
            }
            Text {
                visible: screen.client.listening
                text: "█"
                color: M3E.bmo.onSurface
                font.family: screen.fontFamily
                font.features: {
                    "liga": 0
                }
                font.pixelSize: 23
                SequentialAnimation on opacity {
                    running: screen.client.listening
                    loops: Animation.Infinite
                    NumberAnimation {
                        to: 0
                        duration: 450
                    }
                    NumberAnimation {
                        to: 1
                        duration: 450
                    }
                }
            }
            // what he touched: what changed, on an older exchange; the tools no live card shows
            Flow {
                width: parent.width
                spacing: 8
                topPadding: 8
                visible: !screen.live && !screen.ask
                Repeater {
                    model: !screen.client.liveShown && screen.client.shown?.changes?.length ? screen.client.shown.changes : (screen.client.shown?.tools ?? []).filter(t => !Exchanges.SCREEN_TOOLS.includes(t) && !(screen.client.liveShown && Exchanges.WIDGET_FOR[t]))
                    // a chip, in his green and his font
                    Rectangle {
                        id: chip
                        required property string modelData
                        width: chipText.implicitWidth + 24
                        height: M3E.size.chip
                        radius: M3E.shape.small
                        color: M3E.bmo.secondaryContainer
                        Text {
                            id: chipText
                            anchors.centerIn: parent
                            text: chip.modelData
                            // a Wi-Fi or a headset named like markup is drawn as typed, it loads no picture
                            textFormat: Text.PlainText
                            color: M3E.bmo.onSecondaryContainer
                            font.family: screen.fontFamily
                            font.features: {
                                "liga": 0
                            }
                            font.pixelSize: 16
                        }
                    }
                }
            }
        }
    }
    // more text below: the last line fades out instead of being cut
    Rectangle {
        x: replyView.x
        y: replyView.y + replyView.height - height
        width: replyView.width
        height: 22
        visible: !replyView.atYEnd
        gradient: Gradient {
            GradientStop {
                position: 0
                color: Qt.alpha(screen.color, 0)
            }
            GradientStop {
                position: 1
                color: screen.color
            }
        }
    }
}
