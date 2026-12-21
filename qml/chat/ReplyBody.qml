pragma ComponentBehavior: Bound

import QtQuick
import "exchanges.mjs" as Exchanges
import "../common"

// The reply on BMO's screen, cut into its text (commands copy themselves on a click; the mouse selects, ChatText) and
// the data it shows as tables, bar charts and gauges (DataBlock). While it streams, a cursor follows the last words.
Column {
    id: body

    property string reply: ""
    property bool streaming: false
    property string fontFamily: ""
    readonly property var parts: Exchanges.blocks(reply, streaming)
    // a command or a code block clicked: what it copies
    signal copyRequested(string code)

    spacing: 4

    Repeater {
        // by count: a delta changes the parts in place, the delegates stay (an array model rebuilds them all)
        model: body.parts.length
        Column {
            id: part
            required property int index
            readonly property var modelData: body.parts[index] ?? ({})
            width: body.width
            ChatText {
                id: replyText
                objectName: "replyText"
                width: parent.width
                visible: part.modelData.kind === "text"
                readonly property var r: Exchanges.richText(part.modelData.text ?? "", body.fontFamily)
                textFormat: TextEdit.RichText
                text: visible ? "<style>a { color: #ffcf7a; text-decoration: none; font-family: monospace; font-size: 15px; } b { color: #ffffff; }</style>" + r.html + (body.streaming && part.index === body.parts.length - 1 ? " █" : "") : ""
                codes: r.codes
                whole: body.reply
                // a click on a code copies it, on a web link opens it in the browser; a drag or a double click selects
                TapHandler {
                    onSingleTapped: point => {
                        const l = replyText.linkAt(point.position.x, point.position.y);
                        if (!l || replyText.selectedText)
                            return;
                        if (/^https?:\/\//.test(l))
                            Qt.openUrlExternally(l);
                        else
                            body.copyRequested(replyText.wholeAt(point.position.x, point.position.y));
                    }
                }
                HoverHandler {
                    cursorShape: replyText.hoveredLink ? Qt.PointingHandCursor : Qt.IBeamCursor
                }
                color: "#b9f5cf"
                font.family: body.fontFamily
                font.pixelSize: 23
            }
            // the pages the reply relied on: one chip per page, its site's name; a click opens it in the browser
            Flow {
                width: parent.width
                visible: part.modelData.kind === "sources"
                spacing: 8
                topPadding: 6
                Repeater {
                    model: part.modelData.kind === "sources" ? part.modelData.items : []
                    Rectangle {
                        id: source
                        required property var modelData
                        width: sourceText.implicitWidth + 24
                        height: M3E.size.chip
                        radius: M3E.shape.small
                        color: sourceArea.containsMouse ? M3E.bmo.secondary : M3E.bmo.secondaryContainer
                        Text {
                            id: sourceText
                            anchors.centerIn: parent
                            text: source.modelData.site
                            // a page's name is drawn as typed, it loads no picture
                            textFormat: Text.PlainText
                            color: sourceArea.containsMouse ? M3E.bmo.onSecondary : M3E.bmo.onSecondaryContainer
                            font.family: body.fontFamily
                            font.features: {
                                "liga": 0
                            }
                            font.pixelSize: 16
                        }
                        MouseArea {
                            id: sourceArea
                            anchors.fill: parent
                            hoverEnabled: true
                            cursorShape: Qt.PointingHandCursor
                            onClicked: Qt.openUrlExternally(source.modelData.url)
                        }
                        // the page's title over the chip
                        M3Tooltip {
                            shown: sourceArea.containsMouse
                            y: -height - 6
                            text: source.modelData.title
                        }
                    }
                }
            }
            DataBlock {
                width: parent.width
                visible: part.modelData.kind !== "text" && part.modelData.kind !== "sources"
                block: part.modelData
                fontFamily: body.fontFamily
                topPadding: 4
                bottomPadding: 6
            }
        }
    }
}
