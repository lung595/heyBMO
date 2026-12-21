import QtQuick

// One of BMO's faces in the bar or the Island: MiniFace showing the plugin's Presence and Settings › BMO in the
// bar, his hover counted, a click and the pick-up handed to the plugin. origin: the window's top left on its
// screen, so a drop lands where the pointer is.
MiniFace {
    id: bmo

    // the plugin (Plugin.qml): its presence, its settings, what a click and a drop do; null while DMS starts it
    property var plugin: null
    property var screen: null
    property point origin: Qt.point(0, 0)
    // false while nobody can see him (the bar hidden, the screen locked or off)
    property bool shown: true
    readonly property var presence: plugin?.presence ?? null
    // the presence this face is one of (its faces), and whether the pointer counted in it
    property var registered: null
    property bool counted: false

    face: held ? "wow" : presence?.shownFace ?? "idle"
    sign: presence?.sign ?? ""
    dots: presence?.dots ?? 3
    lit: (presence?.lit ?? true) || held
    asleep: presence?.asleep ?? false
    style: plugin?.store.miniStyle ?? "smooth"
    comic: plugin?.store.comic ?? false
    running: shown && visible

    // the pointer on him counts once, until it leaves or he goes
    function count(on) {
        if (!presence || on === counted)
            return;
        counted = on;
        presence.hovers += on ? 1 : -1;
    }
    // Waking him by hover takes a deliberate rest of the pointer (Settings › Bar & Island › Wake on hover, 0.6 s by
    // default; -1: a click only). It starts when the pointer moves on him, his backlight starts to glow as it fills,
    // and leaving cancels it: a pointer passing by, or arriving without moving, does not wake him. Lit, the pointer
    // counts at once and keeps him awake. A click wakes him at once.
    readonly property int wakeDelay: plugin?.store.miniWakeDelay ?? 600
    readonly property bool resting: hovered && stirred
    property real dwell: 0
    hint: dwell * 0.45
    function settleHover() {
        if (!resting) {
            dwelling.stop();
            if (dwell > 0)
                undwell.start();
            count(false);
            return;
        }
        if (presence?.lit ?? true) {
            dwelling.stop();
            count(true);
            return;
        }
        if (wakeDelay < 0 || dwelling.running)
            return;
        undwell.stop();
        dwelling.duration = Math.max(1, wakeDelay * (1 - dwell));
        dwelling.start();
    }
    onRestingChanged: settleHover()
    NumberAnimation {
        id: dwelling
        target: bmo
        property: "dwell"
        to: 1
        easing.type: Easing.InQuad
        onFinished: if (bmo.resting) {
            bmo.play("wake");
            bmo.count(true);
        }
    }
    NumberAnimation {
        id: undwell
        target: bmo
        property: "dwell"
        to: 0
        duration: 150
    }
    function register() {
        if (registered === presence)
            return;
        if (registered)
            registered.faces = registered.faces.filter(f => f !== bmo);
        registered = presence;
        if (presence)
            presence.faces = presence.faces.concat([bmo]);
    }
    onPresenceChanged: register()
    Component.onCompleted: {
        register();
        // the weather he reads (Plugin.qml's weatherSign); a running shell keeps the MiniFace type it loaded first:
        // one from before the weather sign has no such property
        if ("weather" in this)
            weather = Qt.binding(() => plugin?.weatherSign ?? null);
    }
    Component.onDestruction: {
        count(false);
        if (held)
            plugin?.pickBack();
        if (registered)
            registered.faces = registered.faces.filter(f => f !== bmo);
    }
    Connections {
        target: bmo.presence
        function onMoveSeqChanged() {
            bmo.play(bmo.presence.move);
        }
        // an event woke him while the pointer rests on him: it counts now
        function onLitChanged() {
            bmo.settleHover();
        }
        // his voice: his mouth says it too
        function onSpoke(at, shapes, len, mood) {
            bmo.speak(at, shapes, len, mood);
        }
        function onHushed() {
            bmo.hush();
        }
    }

    onClicked: {
        presence?.wake();
        plugin?.openFromMini();
    }
    onPickedUp: plugin?.pickUp(bmo)
    onDragged: at => plugin?.pickMove(bmo, origin.x + at.x, origin.y + at.y)
    onDropped: at => plugin?.pickDrop(bmo, origin.x + at.x, origin.y + at.y)
    onBroughtBack: plugin?.pickBack()
}
