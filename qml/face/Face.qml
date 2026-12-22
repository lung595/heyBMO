import QtQuick
import "acts.mjs" as Acts
import "blend.mjs" as Blend
import "body.mjs" as Body
import "comic.mjs" as Comic
import "dance.mjs" as Dance
import "lipsync.mjs" as Lipsync
import "moves.mjs" as Moves
import "poses.mjs" as Poses
import "projection.mjs" as Projection
import "realism.mjs" as Realism
import "sing.mjs" as Sing
import "skate.mjs" as Skate
import "swap.mjs" as Swap
import "swap-comic.mjs" as SwapComic
import "tv.mjs" as Tv
import "weather.mjs" as Weather

// The open Island's face, drawn like the show in 2D: flat fills, black ink.
// The box is projected, so it turns in volume, never like a card. This item runs the clocks, picks the pose
// (the idle, a move, a gag, a fall, a scene) and paints it on a canvas; the drawing itself is in the .mjs
// modules next to it: body (the drawing), projection, poses and moves, acts (gags and falls), swap (the battery
// swap scene), tv (his screen in front of a video), comic (Spider-Verse's panels and lettering), effects, ink
// (colours and strokes).
Item {
    id: face

    // The Island's controller, told the size of the sheet; null in a preview
    property var controller: null
    // Changes of the line boil per second: slow, like drawings held on twos, while the motion runs at the screen's rate
    property real boilRate: 12
    // Line wobble in pixels at each boil
    property real boil: 0.5
    // Drawings per second: 0 moves Bmo at the screen's rate (smooth); 12 holds each drawing
    // for 1/12 s like Spider-Verse, while the camera keeps the screen's rate. The plugin sets it
    // from the "motion" setting
    property real poseRate: 0
    // The Spider-Verse look, set by the plugin together with poseRate 12: halftone, colour
    // plates out of register, smears, the glitch, spider-sense, panels, the leap on ones.
    // false draws exactly the plain face
    property bool comic: false
    // Seconds of the idle loop
    property real t: 0
    // The boil's drawing number (video frames set it themselves)
    property int pose: 0
    // Seconds painted since the start, the boil's clock
    property real clock: 0
    // The scene playing ("swap") and its clock in seconds
    property string scene: ""
    property real sceneT: 0
    // The idle pose the scene started from, so it leaves the idle with no pop
    property var startPose: null
    // he leans in to listen, on his own feet (the chat sets it; realism.mjs)
    property bool listening: false
    // the lean's spring, and the pointer's hold: picked up, let go, his feet stepping after his turn
    property var attendS: Realism.attendInit()
    property var grabS: Realism.grabInit()
    // the pose while he works with no dance (thinkDance "off")
    property var thinkS: Realism.attendInit()
    // false freezes the clocks (previews and video frames set t or sceneT themselves)
    property bool playing: true
    // someone can see him: false pauses his clocks and his drawing (the screen locked or off, a fullscreen app over
    // the Island), as playing false does, without the tests' frozen clock
    property bool seen: true
    // Milliseconds the last paint took
    property real paintMs: 0
    // Seconds the scene lasts, when sceneFinished fires: the smooth swap, or the comic one, longer by the
    // moments it holds as freeze frames
    readonly property real sceneLength: comic ? SwapComic.COMIC_LENGTH : Swap.SWAP_LENGTH

    readonly property int sheetWidth: 320
    readonly property int sheetHeight: 360
    implicitWidth: sheetWidth
    implicitHeight: sheetHeight

    signal sceneFinished
    // after each paint, for video frames
    signal painted
    // knocked over: how he takes it (vexed, dazed, laugh) and the seconds until he is up again
    // (what: "skate" when he fell off his skateboard; hitAt: the seconds until he hits the ground)
    signal fell(string reaction, real upAt, string what, real hitAt)

    // Where the last full drawing put him, for the mouse: the box's outline and the buttons
    property var touch: ({
            "body": [],
            "buttons": []
        })
    // The comic renderer's drawings, kept while the drawing on screen stays the same
    property var comicCache: ({})

    function redraw() {
        canvas.requestPaint();
    }

    function play(name) {
        const was = scene ? null : poseAt(t);
        startPose = scene ? null : poseAt(comic ? held(t) : t);
        scene = name;
        sceneT = 0;
        carry(was);
    }

    // What the pose he was in had over the new one when what he does changed at once (a move starts, is cut by
    // another or ends, a fall, a scene, the seat), and when: the drawings that follow carry it on, fading
    // (blend.mjs), so he goes on from where he was instead of snapping to where the new one starts
    property var carried: null
    property real carriedAt: 0
    readonly property real carryLen: 0.3
    // was: the pose just before the change; call it once the change is made
    function carry(was) {
        carried = null;
        if (!was)
            return;
        carried = Blend.delta(was, scene === "swap" ? Swap.sceneAt(sceneT, startPose) : poseAt(t));
        carriedAt = scene ? sceneT : clock;
    }
    function carriedOn(o) {
        // on the clock that runs: a scene's own while it plays
        const k = carried ? 1 - ((scene ? sceneT : clock) - carriedAt) / carryLen : 0;
        return k > 0 ? Blend.shift(o, carried, k * k * (3 - 2 * k)) : o;
    }
    // The scene's pose at x seconds; his sweater's back lifted off the hatch when he wears it
    function scenePose(x) {
        const o = carriedOn(Swap.sceneAt(x, startPose));
        if (sweater)
            o.sweater = {
                "lift": Swap.sweaterLift(x)
            };
        return o;
    }

    Component.onCompleted: {
        loadArt();
        controller?.setPowerMenuContentWidth(sheetWidth);
        controller?.setDestinationContentHeight("powermenu", sheetHeight);
        controller?.markVisualsReady("powermenu");
    }
    Component.onDestruction: controller?.setVisualsReady("powermenu", false)

    // The chat sets these: the mouth moves while he answers, he dances on the spot while he works.
    // Both false leave the idle exactly as it was
    property bool talking: false
    property bool dancing: false
    // How far he is into the dance on the spot (0: the idle); the clocks ease it, a still frame sets it
    property real busyW: 0
    // While he works: "busy" (the dance on the spot), "new" (the music's dance at a fixed tempo) or "off"
    property string thinkDance: "busy"

    // Music: the beat he dances on (dance.mjs), or null. bpm; t0 and b0: the beat b0 falls at t0 on the idle's
    // clock; energy (0 to 1); seed (the song's, so a song always gets the same dance)
    property var groove: null
    // How far he is into the music's dance (0: the idle), and into the gentle sway he does while he speaks;
    // the clocks ease them, a still frame sets them
    property real grooveW: 0
    property real calmW: 0
    // Paints a second while he dances to music (the plugin lowers it on battery)
    property real danceFps: 60
    readonly property var thinkGroove: ({
            "bpm": 110,
            "t0": 0,
            "b0": 0,
            "energy": 0.6,
            "seed": 7
        })
    // The beat he should dance on: the music's, else the fixed one while he works (thinkDance "new"), else null
    function grooveTarget() {
        return groove ?? (dancing && thinkDance === "new" ? thinkGroove : null);
    }
    // The beat he dances on now: the target, else the last one while he eases out of the dance
    function grooveNow() {
        return grooveTarget() ?? grooveLast;
    }
    // The last beat, and the one before it with when it changed: a new song, a seek or the tempo heard at last
    // blends from the old beat's dance into the new one's for a moment instead of jumping
    property var grooveLast: null
    property var grooveFrom: null
    property real grooveFromAt: -1
    // The beat at x on the idle's clock; a fast song is danced at half time
    function beatAt(x, g) {
        const b = g.b0 + (x - g.t0) * g.bpm / 60;
        return g.bpm > 135 ? b / 2 : b;
    }
    // Spider-Verse: a freeze frame of the dance ("GROOVE !"): when it started (clock), the idle's time then, and it
    property var grooveHold: null
    property real lastBeat: 0

    // Video mode: he sits facing us and his screen shows art ({ url, w, h }), the video's picture. The art also
    // shows for a moment when a song changes (flashArt)
    property bool tv: false
    property var art: null
    property bool artPlaying: false
    property real tvW: 0
    property real artK: 0
    property real artUntil: -1
    // the pointer is on his screen: the media controls show there
    property bool screenHover: false
    // what his screen shows in video mode (tv.mjs): "" (not in it), "art" or "face"; the old TV's switch to it
    // ("off": the picture goes, "on": it comes), from tvAt on the clock
    property string tvScreen: ""
    property string tvTube: ""
    property real tvAt: -1
    // he spoke or thought until then: his face stays a moment between two sentences
    property real faceUntil: -1
    // the video plays: he sits and watches it; paused, he is himself
    readonly property bool watching: tv && artPlaying
    function tubeRunning() {
        return tvTube !== "" && clock - tvAt < Tv.tubeLen(tvTube);
    }
    // the media controls are there: the picture on his screen, not switching
    function tvControls() {
        return tv && tvScreen !== "face" && !tubeRunning() && artK > 0.5;
    }
    // his voice plays (or is about to)
    function voiceOn() {
        return mouthTracks.some(tr => clock >= tr.from - 0.2 && clock < tr.from + tr.len);
    }
    // a click on his screen in video mode: "prev", "toggle" or "next"
    signal screenClicked(string what)
    function flashArt() {
        artUntil = clock + 2.2;
    }
    // the picture is loaded at most this big: a video's full HD thumbnail drawn at each paint costs a lot
    function sizeOf(a) {
        const k = a?.w > 0 && a?.h > 0 ? Math.min(1, 360 / Math.max(a.w, a.h)) : 0;
        return k ? {
            "w": Math.round(a.w * k),
            "h": Math.round(a.h * k)
        } : null;
    }
    readonly property var artSize: sizeOf(art)
    // The canvas keeps a picture by its URL at the size of its first load: the size comes from the new art
    // itself (artSize may not follow yet), and a picture no longer shown is let go (a video's thumbnail can be
    // a data: URL of hundreds of kB)
    property var artLoaded: null
    // the canvas holds the picture art names, ready to draw
    property bool artReady: false
    onArtChanged: loadArt()
    function loadArt() {
        const s = sizeOf(art), was = artLoaded;
        if (was && (was.url !== art?.url || !s || was.w !== s.w || was.h !== s.h)) {
            canvas.unloadImage(was.url);
            artLoaded = null;
        }
        if (!art?.url || artLoaded) {
            artReady = !!artLoaded && canvas.isImageLoaded(art.url);
            return;
        }
        artLoaded = {
            "url": art.url,
            "w": s?.w ?? 0,
            "h": s?.h ?? 0
        };
        if (s)
            canvas.loadImage(art.url, Qt.size(s.w, s.h));
        else
            canvas.loadImage(art.url);
        artReady = canvas.isImageLoaded(art.url);
    }

    // His voice: each sentence's mouth shapes (lipsync.mjs), on the face's clock
    property var mouthTracks: []
    // at: when the sentence's sound starts (ms since the epoch); shapes: [ms from then, viseme, how open]; len in
    // ms; mood: the sentence's
    function speak(at, shapes, len, mood) {
        speakAt(clock + (at - Date.now()) / 1000, shapes, len, mood);
    }
    function speakAt(from, shapes, len, mood) {
        mouthTracks = Lipsync.addTrack(mouthTracks, from, shapes, len, clock, mood);
    }
    function hush() {
        mouthTracks = [];
        // stopped before its end: he stops singing at once (at its end the pose eases out by itself)
        if (song && clock - songFrom < song.len / 1000 - 0.15)
            song = null;
    }

    // A song he sings (sing.mjs), the daemon's take: its notes and pages, and when its sound starts on the clock.
    // Its mouth comes as a sentence's does (speak)
    property var song: null
    property real songFrom: 0
    // a click on him: the chat stops what he sings or says
    signal stopRequested
    // at: when the song's sound starts (ms since the epoch); s: the song as the daemon sends it
    function sing(at, s) {
        singAt(clock + (at - Date.now()) / 1000, s);
    }
    function singAt(from, s) {
        songFrom = from;
        song = s;
    }
    // Seconds into the song at the drawing of time x on the idle's clock, or null when he does not sing then
    function songX(x) {
        const sx = clock - (face.t - x) - songFrom;
        return song && Sing.weight(song, sx) > 0 ? sx : null;
    }
    function singing() {
        return songX(face.t) !== null;
    }
    // Spider-Verse: the song's page now ({ mo, u }), or null
    function songMoment() {
        const sx = songX(face.t);
        return sx === null ? null : Sing.moment(song, sx);
    }

    function poseAt(t) {
        return carriedOn(poseRaw(t));
    }
    // the pose at t on the idle's clock, before what the pose he was in still carries on
    function poseRaw(t) {
        let o = Poses.idleAt(t);
        if (busyW > 0.001) {
            // into the dance on the spot and out of it from the idle, an arm mid-wave included
            const d = Poses.idleAt(t);
            Poses.dance(d, t);
            o = Blend.mix(o, d, 1 - busyW * busyW * (3 - 2 * busyW));
        }
        const ax = actX();
        // the music's dance (or the new one while he works); a move or a fall takes over, then he comes back in
        const g = grooveNow(), w = g && ax >= actLen ? grooveW * Math.min(1, actLen > 0 ? (ax - actLen) / 0.6 : 1) : 0;
        const from = grooveFrom && clock - grooveFromAt < 0.6 ? grooveFrom : null;
        if (w > 0.001)
            Dance.pose(o, beatAt(t, g), {
                "seed": g.seed,
                "energy": g.energy,
                "w": w * w * (3 - 2 * w),
                "calm": calmW,
                "move": g.move,
                // the idle's weight on a leg, which the dance comes from and goes back to (none in his seat)
                "sway": tvW > 0.001 ? 0 : Realism.weight(t),
                "from": from ? {
                    "beat": beatAt(t, from),
                    "seed": from.seed,
                    "energy": from.energy,
                    "k": (clock - grooveFromAt) / 0.6
                } : null
            });
        if (tvW > 0.001 && ax >= actLen)
            Poses.sit(o, tvW);
        // the voice's mouth at the time this drawing stands for (a held one in Spider-Verse)
        const voiced = mouthTracks.length ? Lipsync.mouthAt(mouthTracks, clock - (face.t - t), comic && poseRate > 0 ? 1 / poseRate : 0) : null;
        if (talking && !voiced)
            Poses.talk(o, t);
        if (ax < actLen && act === "skate")
            Skate.pose(o, skatePlan, ax, restTurn + yawOff, t);
        else if (ax < actLen && actTail && ax >= actMain) {
            // dizzy after many in a row
            Realism.keyPose(o, actTail, ax - actMain, restTurn + yawOff, t);
            Acts.dizzyEnd(o, ax - actMain);
        } else if (ax < actLen) {
            if (!actKeys)
                Acts.formulaMove(o, act, (ax % actOne) / actOne);
            if (actMood)
                Object.assign(o.screen, Poses.MOODS[actMood] || {});
            if (actKeys)
                Realism.keyPose(o, actKeys, ax, restTurn + yawOff, t);
            Acts.gag(o, act, fallKind, ax);
            if (act === "fall")
                Skate.feetFrom(o, feetFrom, ax, actLen);
        }
        // at rest, or in a move drawn by a formula (not in his seat): on planted feet
        if (!o.real && !o.dance && o.skTurn === undefined && !(tvW > 0.001 && ax >= actLen))
            Realism.idle(o, t, restTurn + yawOff, attendS, grabS, yawOff, thinkS);
        // a move started in his seat rises out of it (the skateboard's tricks are left alone: it rides under him)
        if (ax < actRise && actSeat > 0.001 && act !== "skate") {
            const seat = Poses.idleAt(t);
            Poses.sit(seat, actSeat);
            Poses.rise(o, seat, actSeat, ax / actRise);
            // rising, his feet swing in under him and he stands up on them
            Realism.riseFeet(o, restTurn + yawOff, actSeat, ax / actRise);
        }
        // he sings: the sway on the beat, the notes, his eyes on the long notes (a move or a gag takes over)
        const sx = songX(t);
        if (sx !== null && ax >= actLen)
            Sing.pose(o, song, sx);
        if (voiced)
            o.screen.lips = voiced;
        // the board on its own, knocked away with him
        if (looseBoard)
            Skate.loose(o, looseBoard, clock - looseBoard.at);
        // the picture, or his face, or the old TV's switch between them at this drawing's time
        const tube = tvTube && art && artReady ? Tv.tubeAt(tvTube, clock - (face.t - t) - tvAt) : null;
        if (tube?.fx)
            o.screen.tube = tube.fx;
        const showArt = tube ? tube.show === "art" : tvScreen !== "face";
        if (showArt && artK > 0.001 && art && artReady)
            o.screen.art = {
                "url": art.url,
                "w": artSize?.w ?? 0,
                "h": artSize?.h ?? 0,
                "k": tube ? 1 : artK,
                "ui": !tube && tvControls() && screenHover ? (artPlaying ? "pause" : "play") : ""
            };
        else if (tube?.show === "none")
            o.screen.blank = true;
        // the winter sweater; the put-on scene draws its own (acts.mjs)
        if (sweater && o.sweater === undefined)
            o.sweater = {};
        o.turn += restTurn + yawOff;
        Dance.finish(o);
        o.camTilt = (o.camTilt || 0) + pitchOff;
        if (pressed && (grab.pressed || clock < pressUntil))
            o.press = pressed;
        if (reaction && clock < reactUntil)
            Object.assign(o.screen, reaction);
        Skate.finish(o);
        return o;
    }

    // Something Bmo does when asked (the bmo_act tool): a move, and a face, for a moment
    property string act: ""
    property string actMood: ""
    property real actFrom: 0
    property real actLen: 0
    // The move's keyframes as tracks, when it is made of keys
    property var actKeys: null
    // Done several times in a row: one move drawn by a formula lasts actOne; the moves end at actMain, then the
    // dizzy end's tracks (after DIZZY_FROM of them) until actLen
    property real actOne: 0
    property real actMain: 0
    property var actTail: null
    // how far into his seat he was when the move started, and the seconds he takes to rise out of it
    property real actSeat: 0
    readonly property real actRise: 0.3
    // Spider-Verse: the moments the move is held as freeze frames, by time
    property var actHolds: []
    // The winter sweater (sweater.mjs), worn while true: the plugin's Wardrobe sets it (December to February, with
    // Settings › Appearance › Winter outfit on). The scenes where he puts it on and takes it off are the acts
    // "sweater" and "sweaterOff"; in the battery swap its back lifts off the hatch
    property bool sweater: false
    // The rizz gag's line, for its comic bubble: the chat sets it before doAct("rizz")
    property string rizzLine: ""
    // The weather act's scene (weather.mjs SCENES, picked by Weather.sceneFor): the chat sets it before
    // doAct("weather"); weatherX: seconds into it at the last drawing, -1 when none plays (its props hidden)
    property string weatherScene: ""
    property real weatherX: -1
    // the room over his item his frame gives the scene's sky (the chat's box: its top margin)
    property real weatherAbove: 0
    // The skate act laid out (skate.mjs), the board knocked away on its own, and where his feet were then
    property var skatePlan: null
    property var looseBoard: null
    property var feetFrom: null
    // skate: tricks (one, a combo, none for one at random) and bail (the one that fails; none given, one in six),
    // or words as the IPC takes them (skate.mjs); times: a named move done that many times in a row (1 to
    // Moves.MAX_TIMES), dizzy at the end from Moves.DIZZY_FROM on
    function doAct(move, mood, keys, skate, times) {
        const was = scene ? null : poseAt(t), riding = act === "skate" && actX() < actLen;
        startAct(move, mood, keys, skate, times);
        // cut while he rode: the board is left to roll off along its nose
        if (riding && was?.board && act !== "skate")
            looseBoard = {
                "at": clock,
                "b": was.board,
                "dir": [0.9 * Math.cos(was.board.yaw), 0, -0.9 * Math.sin(was.board.yaw)]
            };
        carry(was);
    }
    function startAct(move, mood, keys, skate, times) {
        actSeat = act !== "" && actX() < actLen ? 0 : tvW;
        looseBoard = null;
        feetFrom = null;
        actTail = null;
        if (move === "skate") {
            const sk = skate?.words !== undefined ? Skate.parseWords(skate.words) : {
                "names": skate?.tricks,
                "bail": skate?.bail
            };
            skatePlan = Skate.plan(sk.names, sk.bail);
            act = "skate";
            actMood = "";
            actFrom = clock;
            actKeys = null;
            actLen = actOne = actMain = skatePlan.len;
            actHolds = comic ? skatePlan.moments : [];
            if (skatePlan.bail) {
                fallKind = skatePlan.bail.kind;
                fell(skatePlan.bail.reaction, realAt(skatePlan.bail.upAt), "skate", realAt(skatePlan.bail.at + 0.4));
            }
            return;
        }
        // keys of his own win over a named move; the weather act plays its scene's
        const wx = move === "weather" ? Weather.SCENES[weatherScene] ?? null : null;
        const tracks = Realism.tracksOf;
        const own = tracks(wx ? wx.keys : keys);
        act = wx ? "weather" : own ? "keys" : move || "";
        actMood = mood || "";
        actFrom = clock;
        const n = own || act === "fart" || act === "hey" || act === "rizz" ? 1 : Math.max(1, Math.min(Moves.MAX_TIMES, Math.floor(+times || 1)));
        const named = Moves.KEY_MOVES[act];
        actKeys = own || (named && n > 1 ? tracks(Moves.repeatKeys(named, n), true) : tracks(named));
        actOne = actKeys ? actKeys.len : Moves.ACT_LENGTHS[act] ?? 1.5;
        actMain = actKeys ? actKeys.len : actOne * n;
        actTail = n >= Moves.DIZZY_FROM ? tracks(Acts.DIZZY_KEYS) : null;
        actLen = actMain + (actTail ? actTail.len : 0);
        let hold = comic ? wx ? wx.hold : Moves.ACT_MOMENTS[act] ?? (own ? Moves.keyMoment(keys) : null) ?? (actMood === "surprised" ? Moves.ACT_MOMENTS.surprised : null) : null;
        // the rizz bubble says the line of the moment (none: no bubble)
        if (act === "rizz" && hold)
            hold = Object.assign({}, hold, {
                "say": rizzLine ? [hold.say[0], rizzLine.toUpperCase()].concat(hold.say.slice(2)) : null
            });
        actHolds = hold ? [hold] : [];
    }
    // Knocked over by a hard pull while he moves (a move, a dance), never at rest or in a scene
    property string fallKind: ""
    function canFall() {
        if (scene || act === "fall" || (act === "skate" && skatePlan.bail && actX() >= skatePlan.bail.at))
            return false;
        return dancing || grooveW > 0.5 || (act !== "" && actX() < actLen);
    }
    // dx, dy: the pull (dx >= 0 to the screen's right); kind: one of Acts.FALL_KINDS, else picked by the pull
    function fall(dx, dy, kind) {
        const pool = Acts.fallsFor(dx, dy);
        fallKind = Acts.FALL_KINDS.includes(kind) ? kind : pool[Math.floor(Math.random() * pool.length)];
        // from where he is now (mid-flip, mid-dance, his back turned), so the fall starts with no jump: his
        // turns as their nearest ones to rest (late in a backflip he is a little short of upright, not a turn
        // away from it), his arms where they were
        const cur = poseAt(t), arms = Dance.armAngles(cur);
        const keys = [
            {
                "t": 0,
                "flip": Blend.near(cur.flip || 0),
                "roll": Blend.near(cur.roll || 0),
                "lean": cur.lean || 0,
                "sq": cur.sq || 1,
                "turn": Blend.near(cur.turn - restTurn - yawOff - Poses.idleAt(t).turn),
                "armL": arms[0],
                "armR": arms[1]
            }
        ].concat(Acts.fallKeys(fallKind, dx >= 0 ? 1 : -1, Math.abs(Blend.near(cur.flip || 0)) > 0.5 || Math.abs(Blend.near(cur.roll || 0)) > 0.5));
        // off the skateboard: from his height on it; the board flies off toward the pull
        const board = act === "skate" ? cur.board : null;
        if (act === "skate")
            keys[0].lift = cur.skLift;
        // how he gets up: the face on the last key, and what he says in the chat
        const reaction = ["vexed", "dazed", "laugh"][Math.floor(Math.random() * 3)];
        keys[keys.length - 1].mood = Acts.FALL_MOODS[reaction];
        const feet = board ? cur.skFeet : null;
        startAct("", "", keys);
        act = "fall";
        actHolds = comic ? [Acts.fallMoment(fallKind, dx)] : [];
        if (board) {
            feetFrom = feet;
            looseBoard = {
                "at": clock,
                "b": board,
                "dir": [dx >= 0 ? 0.9 : -0.9, 0, dx >= 0 ? -0.435 : 0.435]
            };
        }
        carry(scene ? null : cur);
        // in Spider-Verse he is up later by the freeze frame's hold
        fell(reaction, keys[keys.length - 1].t + holdLen(), board ? "skate" : "", 0.4);
    }
    // The held moment now (h, or null) and the act's seconds with the holds before it taken out (x)
    function holdAt() {
        let x = clock - actFrom;
        for (const h of actHolds) {
            if (x < h.at)
                break;
            if (x < h.at + holdLen(h))
                return {
                    "h": h,
                    "x": x
                };
            x -= addedLen(h);
        }
        return {
            "h": null,
            "x": x
        };
    }
    // Seconds into the act, stopped while one of its moments is held
    function actX() {
        const n = holdAt();
        return n.h ? n.h.at : n.x;
    }
    // How long a moment holds on screen (SwapComic.holdTime); with none, the time all of them add to the act
    function holdLen(h) {
        return h ? SwapComic.holdTime(h) : actHolds.reduce((a, m) => a + addedLen(m), 0);
    }
    // The seconds a moment adds to the act: a moment held on the move's own clock (inTime, the seconds of the move
    // it takes up) adds only what it lasts beyond them
    function addedLen(h) {
        return Math.max(0, holdLen(h) - (+h.inTime || 0));
    }
    // The moment held now, or null
    function holdNow() {
        return holdAt().h;
    }
    // Seconds into the held moment at the comic pace, or -1
    function holdU() {
        const n = holdAt();
        return n.h ? (n.x - n.h.at) * SwapComic.COMIC_PACE : -1;
    }
    // Seconds on the clock from the act's start to a moment a of the act, the held moments before it included
    function realAt(a) {
        return a + actHolds.filter(h => h.at < a).reduce((s, h) => s + addedLen(h), 0);
    }
    // Spider-Verse: the idle's time a drawing shows. A freeze frame holds it back (the dance's, or a move's own,
    // so the drawing stays still); after a move's it catches up over 0.6 s instead of jumping ahead by the hold
    function drawTime() {
        if (grooveHold)
            return grooveHold.t;
        let x = clock - actFrom, lag = 0;
        for (const h of actHolds) {
            const len = holdLen(h);
            if (x < h.at)
                break;
            if (x < h.at + len)
                return t - lag - (x - h.at) * SwapComic.COMIC_PACE;
            const u = Math.min(1, (x - h.at - len) / 0.6);
            lag += len * SwapComic.COMIC_PACE * (1 - u * u * (3 - 2 * u));
            x -= addedLen(h);
        }
        return t - lag;
    }

    // At rest he faces the chat on his right. A drag turns him off it (yawOff about his upright
    // axis, pitchOff his top toward the viewer or away) against a rubber band; let go, a spring takes him back
    readonly property real restTurn: 0.9
    property real yawOff: 0
    property real pitchOff: 0
    property real yawVel: 0
    property real pitchVel: 0
    // The most a pull can give: tanh never gets there, and the yaw stays short of his back's full view one way (pi - 0.45)
    readonly property real yawMax: 3.0
    readonly property real pitchMax: 0.22
    // A button held down, or just clicked, and his answer to a click
    property string pressed: ""
    property real pressUntil: 0
    property var reaction: null
    property real reactUntil: 0

    // A damped spring to rest: 12 rad/s, damping ratio 0.6, so it overshoots by about a tenth
    function settle(dt) {
        if (grab.dragging || Realism.grabHolds(grabS))
            return;
        yawVel += (-144 * yawOff - 14.4 * yawVel) * dt;
        yawOff += yawVel * dt;
        pitchVel += (-144 * pitchOff - 14.4 * pitchVel) * dt;
        pitchOff += pitchVel * dt;
    }

    // What is under (x, y) on the last drawing: a button's id, "body" or ""
    function hit(x, y) {
        const b = touch.buttons.find(b => {
            const xs = b.pts.map(p => p[0]), ys = b.pts.map(p => p[1]);
            // the box around the button and 3 px more: the small ones are only a few pixels wide
            return x > Math.min(...xs) - 3 && x < Math.max(...xs) + 3 && y > Math.min(...ys) - 3 && y < Math.max(...ys) + 3;
        });
        if (b)
            return b.id;
        const q = touch.body;
        let inside = false;
        for (let i = 0, j = q.length - 1; i < q.length; j = i++)
            if ((q[i][1] > y) !== (q[j][1] > y) && x < q[i][0] + (q[j][0] - q[i][0]) * (y - q[i][1]) / (q[j][1] - q[i][1]))
                inside = !inside;
        return inside ? "body" : "";
    }

    // Where (x, y) falls on his screen, u across and v down from its top left corner (0 to 1), or null
    function screenAt(x, y) {
        const q = touch.screenQuad;
        if (!q)
            return null;
        const ax = q[1][0] - q[0][0], ay = q[1][1] - q[0][1], bx = q[2][0] - q[0][0], by = q[2][1] - q[0][1];
        const det = ax * by - ay * bx;
        if (Math.abs(det) < 1)
            return null;
        const dx = x - q[0][0], dy = y - q[0][1], u = (dx * by - dy * bx) / det, v = (ax * dy - ay * dx) / det;
        return u >= 0 && u <= 1 && v >= 0 && v <= 1 ? {
            "u": u,
            "v": v
        } : null;
    }
    // In front of a video, his screen is a TV: along its bottom, previous, play or pause, next; elsewhere play or pause
    function screenControl(x, y) {
        const p = tvControls() ? screenAt(x, y) : null;
        if (!p)
            return "";
        if (p.v > 0.72 && screenHover)
            return p.u < 0.38 ? "prev" : p.u > 0.62 ? "next" : "toggle";
        return "toggle";
    }

    // A click: the button stays down a moment, his face answers for about a second
    function poke(id) {
        stopRequested();
        pressUntil = clock + 0.15;
        reaction = Poses.REACTIONS[id] || null;
        reactUntil = clock + (id === "body" ? 0.3 : 1.0);
    }

    // Drawings a second at x: poseRate, and in comic mode the swap's leap on ones (24)
    function rateAt(x) {
        return comic && poseRate > 0 && scene === "swap" && x >= SwapComic.ONES[0] && x < SwapComic.ONES[1] ? 24 : poseRate;
    }
    // A time held on its last drawing
    function held(x) {
        const r = rateAt(x);
        return r > 0 ? Math.floor(x * r) / r : x;
    }

    function poseNow() {
        if (scene !== "swap")
            return poseAt(held(t));
        // Bmo on held time, the camera on the real time
        const o = scenePose(held(sceneT));
        o.cam = Swap.sceneAt(sceneT, startPose).cam;
        return o;
    }

    // Paints a second at most: the clocks run at the screen's rate, the drawing is redone at most
    // this often (a 165 Hz screen would repaint him 165 times a second for no visible gain).
    // Painting is the costly part (about half a core at 60), so the full rate is kept for motion:
    // a scene, a move, a drag, the turn back; at rest 30, and 12 in Spider-Verse, its drawing rate
    property real maxFps: 60
    function paintFps() {
        const moving = scene !== "" || grab.dragging || Math.abs(yawVel) + Math.abs(pitchVel) > 0.05 || (act !== "" && clock - actFrom < actLen + holdLen() + 0.6) || tubeRunning() || (tvW > 0.001 && tvW < 0.999) || Realism.busy(attendS, grabS) || Realism.busy(thinkS, grabS);
        if (moving)
            return maxFps;
        // Spider-Verse draws on twos anyway; sitting in front of a video he hardly moves
        if (singing() || grooveW > 0.001)
            return comic ? 12 : Math.min(maxFps, danceFps);
        return comic || (tv && tvW > 0.999 && Math.abs(artK - (art ? 1 : 0)) < 0.001) ? 12 : 30;
    }
    property real sincePaint: 0

    // The weights follow what goes on, at a pace: into the dance and out of it, the sway while he speaks, the
    // seat in front of a video, the picture on his screen
    function toward(x, to, rate, dt) {
        return to > x ? Math.min(to, x + rate * dt) : Math.max(to, x - rate * dt);
    }
    function ease(dt) {
        const target = grooveTarget();
        if (target && target !== grooveLast) {
            if (grooveLast && grooveW > 0.01) {
                grooveFrom = grooveLast;
                grooveFromAt = clock;
            }
            grooveLast = target;
        }
        const g = grooveNow();
        grooveW = toward(grooveW, target && !watching ? 1 : 0, 1.6, dt);
        busyW = toward(busyW, dancing && thinkDance === "busy" ? 1 : 0, 3.5, dt);
        if (!target && grooveW <= 0)
            grooveLast = null;
        calmW = toward(calmW, talking || mouthTracks.length ? 1 : 0, 2, dt);
        // a move, a scene or the video paused stands him up; after it he hops back into his seat, never snapped down
        const acting = act !== "" && actX() < actLen;
        const seat = Tv.seatWant({
            "tv": tv,
            "playing": artPlaying,
            "acting": acting,
            "scene": !!scene
        });
        // he starts to sit from where he was (dancing, an arm mid-wave)
        const up = seat && tvW <= 0.001 ? poseAt(t) : null;
        tvW = toward(tvW, seat ? 1 : 0, 1.8, dt);
        if (up)
            carry(up);
        artK = toward(artK, art && artReady && (tv || clock < artUntil) ? 1 : 0, 4, dt);
        tvSwitch(acting);
        // Spider-Verse: now and then a freeze frame on the dance, on the beat its set holds it
        if (grooveHold && clock - grooveHold.from >= SwapComic.holdTime(grooveHold.mo))
            grooveHold = null;
        if (!g)
            return;
        const b = beatAt(t, g), bps = (g.bpm > 135 ? g.bpm / 2 : g.bpm) / 60;
        const mo = grooveW > 0.99 && comic && poseRate > 0 && !grooveHold && actX() >= actLen ? Dance.holdBetween(g.seed, g.energy, lastBeat, b, bps) : null;
        if (mo)
            grooveHold = {
                "from": clock,
                "t": t,
                "mo": mo
            };
        lastBeat = b;
    }

    // His screen in video mode: his face whenever he is himself (a move, a gag, a scene, his voice, the chat
    // thinking, the video paused once he stood up, not yet back in his seat), else the picture; one switch at a
    // time, each the old TV's
    function tvSwitch(acting) {
        if (talking || dancing || voiceOn())
            faceUntil = clock + 0.4;
        const want = Tv.screenWant({
            "tv": tv,
            "playing": artPlaying,
            "acting": acting,
            "scene": !!scene,
            "seated": tvW > 0.999,
            "up": tvW < 0.001,
            "held": clock < faceUntil,
            "shown": tvScreen
        });
        if (want === tvScreen || tubeRunning())
            return;
        const visible = art && artReady && artK > 0.5;
        tvTube = tvScreen === "art" && visible ? "off" : want === "art" && art && artReady ? "on" : "";
        tvAt = clock;
        // out of video mode the picture is gone (the switch drew it): only a song's cover comes back
        if (want === "")
            artK = 0;
        tvScreen = want;
    }

    // dt seconds of the clocks; the tests call it to run him frozen (playing false) at a fixed rate
    function step(dt) {
        // opened in front of a video that plays: already in his seat
        if (clock === 0 && watching && !scene && !act) {
            tvW = 1;
            tvScreen = "art";
        }
        // a move about to end, or his rise from the seat: the pose it leaves, to go on from
        const ax = actX(), acting = !scene && act !== "" && ax < actLen, rising = !scene && tvW > 0.001 && tvW < 0.12;
        // the music's dance about to start or to end: the same (from the pose while he thinks, his lean to listen)
        const grooving = grooveW > 0.001, turning = !scene && (grooving ? grooveW < 0.05 && !grooveTarget() : !!grooveTarget() && !watching);
        const was = acting || rising || turning ? poseAt(t) : null;
        clock += dt;
        sincePaint += dt;
        if (scene) {
            sceneT += dt;
            if (sceneT >= sceneLength) {
                const last = poseNow();
                scene = "";
                startPose = null;
                // the music's anchor moves with the idle clock: the dance stays on the beat the track is on now
                if (groove) {
                    groove = Object.assign({}, groove, {
                        "t0": groove.t0 - t - sceneT
                    });
                    grooveLast = groove;
                    grooveFrom = null;
                }
                t = 0;
                // the scene ends facing front: he turns back to the chat on the spring
                yawOff = -restTurn;
                yawVel = 0;
                // into what he does next (the music's dance) from the scene's last pose
                carry(last);
                sceneFinished();
            }
        } else {
            t += dt;
            settle(dt);
            Realism.attendStep(attendS, dt, listening);
            Realism.attendStep(thinkS, dt, dancing && thinkDance === "off");
            Realism.grabStep(grabS, dt, grab.dragging, yawOff, yawVel);
        }
        ease(dt);
        // (the dizzy end after many in a row starts from the last one's pose too)
        if (was && !scene && (acting ? actX() >= (actTail && ax < actMain ? actMain : actLen) : rising ? tvW <= 0.001 : grooving !== (grooveW > 0.001)))
            carry(was);
        // the lines boil when the drawing changes
        pose = Math.floor((scene ? sceneT : t) * boilRate);
    }

    // His clock when the canvas's thread was handed the paint it has not drawn yet, -1 when it drew them all
    property real inkAt: -1
    // dt seconds of the clocks, then a paint when one is due; the tests call it to run him at a fixed rate
    function frame(dt) {
        step(dt);
        // a little slack so a frame that lands just early still paints. Not while the last paint waits: Qt queues
        // them all for the canvas's thread, and the queue a heavy scene leaves (the Spider-Verse swap on a HiDPI
        // screen) plays back many times too fast once the paints get rare again (one lost: on after half a second)
        if (sincePaint >= 0.95 / paintFps() && (inkAt < 0 || clock - inkAt > 0.5)) {
            sincePaint = 0;
            canvas.requestPaint();
        }
    }

    // The clocks run on the time that really passed, at the screen's rate
    FrameAnimation {
        running: face.visible && face.playing && face.seen
        onTriggered: face.frame(Math.min(0.1, frameTime))
    }

    // The weather act's sky and props behind him, then in front of him (weather.mjs), drawn in the scene's frame
    // (his sheet at 40, 80 in 400 x 460) at its own size, the canvas scaled onto his sheet: Qt's canvas loses what
    // ctx.transform draws after a ctx.scale, and the glasses and the static on his screen are drawn that way.
    // T: his touch areas in that frame
    readonly property real weatherK: Math.min(width / sheetWidth, height / sheetHeight)
    function weatherPaint(c, front) {
        const sc = Weather.SCENES[weatherScene];
        // over: the last drawing stays while it fades out
        if (!sc || weatherX < 0)
            return;
        const ctx = c.getContext("2d");
        ctx.reset();
        const k = weatherK, ox = width / 2 - 200 * k, oy = height / 2 - 260 * k;
        const m = p => [(p[0] - ox) / k, (p[1] - oy) / k];
        const T = {
            "body": (touch.body || []).map(m),
            "screenQuad": touch.screenQuad ? touch.screenQuad.map(m) : null,
            "held": comic && !!holdNow(),
            "panel": [48, 88, 304, 344],
            // the frame's visible left and top: the sun and the moon keep clear of the box's edge
            "view": [-ox / k, -(oy + weatherAbove) / k]
        };
        if (front)
            Weather.drawFront(ctx, sc, weatherX, comic, T, 400, 460);
        else
            Weather.drawBack(ctx, sc, weatherX, comic, T, 400, 460);
        // no card round it: what the weather brings fades out toward the edges of the room it has (his item and the
        // room over it), so nothing stops on a line in the chat
        const x0 = -ox / k, y0 = -(oy + weatherAbove) / k, w = width / k, h = (height + weatherAbove) / k, f = 16 / k;
        ctx.globalCompositeOperation = "destination-in";
        for (const across of [true, false]) {
            const g = across ? ctx.createLinearGradient(x0, 0, x0 + w, 0) : ctx.createLinearGradient(0, y0, 0, y0 + h);
            const e = f / (across ? w : h);
            g.addColorStop(0, "rgba(0,0,0,0)");
            g.addColorStop(e, "rgba(0,0,0,1)");
            g.addColorStop(1 - e, "rgba(0,0,0,1)");
            g.addColorStop(1, "rgba(0,0,0,0)");
            ctx.fillStyle = g;
            ctx.fillRect(x0, y0, w, h);
        }
        ctx.globalCompositeOperation = "source-over";
    }
    onPainted: {
        if (weatherX >= 0) {
            weatherBack.requestPaint();
            weatherFront.requestPaint();
        }
    }
    Item {
        y: -face.weatherAbove
        width: face.width
        height: face.height + face.weatherAbove
        clip: true
        opacity: face.weatherX >= 0 ? 1 : 0
        visible: opacity > 0
        // (frozen, as in the tests: no fade, every frame the same)
        Behavior on opacity {
            enabled: face.playing
            NumberAnimation {
                duration: 250
            }
        }
        Canvas {
            id: weatherBack
            x: face.width / 2 - 200 * face.weatherK
            y: face.height / 2 - 260 * face.weatherK + face.weatherAbove
            width: 400
            height: 460
            scale: face.weatherK
            transformOrigin: Item.TopLeft
            renderStrategy: Canvas.Threaded
            onPaint: face.weatherPaint(weatherBack, false)
        }
    }
    Canvas {
        id: canvas
        anchors.fill: parent
        // the drawing is rasterised off the UI thread, so the chat and the timeline stay smooth
        renderStrategy: Canvas.Threaded
        onPainted: {
            face.inkAt = -1;
            face.painted();
        }
        // his screen's picture came in
        onImageLoaded: {
            face.artReady = !!face.art && isImageLoaded(face.art.url);
            requestPaint();
        }
        onPaint: {
            face.inkAt = face.clock;
            const t0 = Date.now();
            const ctx = getContext("2d");
            ctx.reset();
            // this face's touch areas, filled by the drawing
            const touch = {
                "body": face.touch.body,
                "buttons": face.touch.buttons
            };
            Body.setTouch(touch);
            if (face.comic) {
                const inScene = face.scene === "swap";
                // the comic scene's clock holds the action at each comic moment
                // a move's own moment holds the idle's clock too, so the drawing stays still
                // the dance's freeze frame holds the drawing of its beat while the music goes on
                const gh = inScene ? null : face.grooveHold;
                const hu = inScene ? -1 : gh ? (face.clock - gh.from) * SwapComic.COMIC_PACE : face.holdU();
                // a song's page lives on the beat around him as he sings: the drawing goes on
                const sm = inScene || gh || hu >= 0 ? null : face.songMoment();
                const ct = inScene ? SwapComic.comicTime(face.sceneT) : {
                    "a": face.drawTime(),
                    "fz": -1,
                    "u": Math.max(0, hu)
                };
                const x = ct.a;
                const th = face.held(x);
                const from = face.startPose;
                Comic.comicPaint(ctx, width, height, face.sheetWidth, face.sheetHeight, {
                    "pose": inScene ? face.scenePose : face.poseAt,
                    "t": x,
                    "th": th,
                    "dt": 1 / (face.rateAt(x) || 12),
                    "scene": inScene,
                    "fz": ct.fz,
                    "u": sm ? sm.u : ct.u,
                    "mo": gh ? gh.mo : hu >= 0 ? face.holdNow() : sm ? sm.mo : null,
                    "key": (inScene ? "s" : "i") + th + (from ? ":" + from.turn : ""),
                    // the lines boil when the drawing changes
                    "boil": face.boil,
                    "seed": face.poseRate > 0 ? (Math.round(th * 24) + Math.floor(ct.u * 12)) % 5 : face.pose % 5,
                    "cache": face.comicCache
                });
            } else {
                const o = face.poseNow();
                Projection.frame(o, width, height, face.sheetWidth, face.sheetHeight);
                o.boil = face.boil;
                o.seed = face.pose % 5;
                Body.draw(ctx, o);
            }
            face.touch = touch;
            // the weather act's props go round this drawing, at its time (a comic drawing's, on twelfths)
            const wa = face.act === "weather" ? face.actX() : -1;
            face.weatherX = wa >= 0 && wa < face.actLen ? (face.comic ? Math.floor(wa * 12 + 1e-6) / 12 : wa) : -1;
            face.paintMs = Date.now() - t0;
        }
    }

    Item {
        y: -face.weatherAbove
        width: face.width
        height: face.height + face.weatherAbove
        clip: true
        opacity: face.weatherX >= 0 ? 1 : 0
        visible: opacity > 0
        // (frozen, as in the tests: no fade, every frame the same)
        Behavior on opacity {
            enabled: face.playing
            NumberAnimation {
                duration: 250
            }
        }
        Canvas {
            id: weatherFront
            x: face.width / 2 - 200 * face.weatherK
            y: face.height / 2 - 260 * face.weatherK + face.weatherAbove
            width: 400
            height: 460
            scale: face.weatherK
            transformOrigin: Item.TopLeft
            renderStrategy: Canvas.Threaded
            onPaint: face.weatherPaint(weatherFront, true)
        }
    }

    // Press on him and drag to turn him; a press that hardly moves is a click
    MouseArea {
        id: grab
        property bool dragging: false
        property bool over: false
        // the pointer moved over him since it came in: only then does its leaving hide the media controls
        property bool moved: false
        property point from
        // the pointer's last place and time, for its speed
        property point last
        property real lastAt: 0
        // where the rubber band stood at the press, so a grab mid-spring does not jump
        property real yaw0: 0
        property real pitch0: 0

        function atanh(x) {
            x = Math.max(-0.999, Math.min(0.999, x));
            return 0.5 * Math.log((1 + x) / (1 - x));
        }

        anchors.fill: parent
        enabled: !face.scene
        hoverEnabled: true
        cursorShape: dragging ? Qt.ClosedHandCursor : face.screenHover && face.tvControls() ? Qt.PointingHandCursor : over ? Qt.OpenHandCursor : Qt.ArrowCursor
        onPressed: mouse => {
            const id = face.hit(mouse.x, mouse.y);
            if (!id) {
                mouse.accepted = false;
                return;
            }
            from = Qt.point(mouse.x, mouse.y);
            last = from;
            lastAt = Date.now();
            yaw0 = atanh(face.yawOff / face.yawMax);
            pitch0 = atanh(face.pitchOff / face.pitchMax);
            face.pressed = id === "body" ? "" : id;
        }
        onPositionChanged: mouse => {
            over = !!face.hit(mouse.x, mouse.y);
            moved = true;
            face.screenHover = face.tv && !!face.screenAt(mouse.x, mouse.y);
            if (!pressed)
                return;
            const dx = mouse.x - from.x, dy = mouse.y - from.y;
            if (!dragging && Math.hypot(dx, dy) < 5)
                return;
            // a hard pull while he moves knocks him over, toward the pull
            const now = Date.now(), dt = Math.max(1, now - lastAt), sp = Math.hypot(mouse.x - last.x, mouse.y - last.y) / dt * 1000;
            last = Qt.point(mouse.x, mouse.y);
            lastAt = now;
            if (face.canFall() && Math.hypot(dx, dy) > 40 && sp > 900) {
                dragging = false;
                face.pressed = "";
                face.fall(dx, dy);
                return;
            }
            dragging = true;
            face.pressed = "";
            // the rubber band: the further the pull, the less he gives
            face.yawOff = face.yawMax * Math.tanh(yaw0 + dx / 450);
            face.pitchOff = face.pitchMax * Math.tanh(pitch0 + dy / 160);
            face.yawVel = 0;
            face.pitchVel = 0;
        }
        onReleased: mouse => {
            const tvKey = dragging ? "" : face.screenControl(mouse.x, mouse.y);
            if (tvKey)
                face.screenClicked(tvKey);
            else if (!dragging)
                face.poke(face.hit(mouse.x, mouse.y) || "body");
            dragging = false;
        }
        onExited: {
            if (moved)
                face.screenHover = false;
            moved = false;
        }
        onCanceled: {
            dragging = false;
            face.pressed = "";
        }
    }
}
