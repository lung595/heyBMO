// The weather act (docs/design/web-tools.md, Weather scenes on BMO): DMS's WMO code, wind and day or night pick a
// scene (sceneFor); a scene is BMO's keys, as bmo_act's, and what is drawn round him (sky, sun, rain, umbrella...),
// x seconds into its ~4 s. Face.qml plays the keys as the act "weather" and draws the props on two canvases, behind
// and in front of him, in the space of the mockup (docs/design/weather-scenes, branch feat/weather-scenes): his
// 320 x 360 sheet at 40, 80 in a 400 x 460 frame.

const TAU = 2 * Math.PI;
const INK = "#1c1c1c";
// one outline weight for every prop's ink
const LINE = 2.5;

// same i, same k: same number, every frame (no frame mixes random choices)
function rnd(i, k) {
    const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
    return s - Math.floor(s);
}
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const smooth = (v) => {
    const u = clamp01(v);
    return u * u * (3 - 2 * u);
};
// 0 before a, 1 after b, eased between
const ramp = (x, a, b) => smooth((x - a) / (b - a));

// a comic freeze: bg plates and word as Moves.ACT_MOMENTS
function moment(at, word, bg, col, size) {
    return { at: at, len: 0.8, inTime: 0.8, bg: bg, word: [word, 160, 318, size || 46, -0.07, col || "#ffe23d"] };
}
const PAGE_BLUE = ["#2a33b8", "#3d55e0", "#22d4e8", "#fffbe6"],
    PAGE_SUN = ["#ffd23f", "#ffab1f", "#ff7a2a", "#fff7cf"],
    PAGE_ICE = ["#bfe9ff", "#7cc8f0", "#3d8fe0", "#ffffff"],
    PAGE_NIGHT = ["#3b1a6b", "#5a2a9c", "#7d47d6", "#ffd23f"],
    PAGE_STORM = ["#3b1a6b", "#1b1036", "#ffe23d", "#fffbe6"],
    PAGE_GREY = ["#c9cfd6", "#9aa5b1", "#6b7785", "#ffffff"];

// The scenes: the WMO codes and wind that pick them, the sky, what is drawn, BMO's keys, the comic freeze
// biome-ignore format: tables of keys and data read best as rows
export const SCENES = {
    sun: { label: "Soleil", codes: "0, 1 (jour)", sky: ["#4fa8ee", "#bfe6ff"], sun: true, glasses: 0.5, len: 4,
        keys: [{ "t": 0.25, "armL": 0.45, "armR": 0.45 }, { "t": 0.4, "armL": 0.6, "armR": 0.6, "mood": "surprised" },
               { "t": 0.8, "sq": 1 }, { "t": 0.95, "sq": 0.94 }, { "t": 1.1, "sq": 1.03, "mood": "content" },
               { "t": 1.25, "sq": 1, "lean": 0, "turn": 0, "roll": 0, "armL": 0.6, "armR": 0.6 },
               { "t": 1.6, "lean": -0.2, "turn": -0.3, "roll": 0.05, "armL": 2.95, "armR": 2.95, "mood": "proud" },
               { "t": 2.3, "lean": -0.22, "turn": -0.3, "roll": 0.06, "armL": 2.95, "armR": 2.95 },
               { "t": 2.75, "lean": 0, "turn": 0, "roll": 0, "armL": 0.45, "armR": 0.45, "mood": "happy" },
               { "t": 4.0, "lean": 0, "turn": 0, "roll": 0, "sq": 1, "armL": 0.45, "armR": 0.45 }],
        hold: moment(1.0, "COOL !", PAGE_SUN, "#22e0ee", 50) },
    night: { label: "Nuit claire", codes: "0, 1 (nuit)", sky: ["#0b1238", "#2a3470"], moon: true, stars: true, dark: 0.18, len: 4,
        keys: [{ "t": 0.5, "mood": "tired" }, { "t": 0.85, "sq": 1, "lean": 0, "armL": 0.45, "armR": 0.45 },
               { "t": 1.1, "sq": 0.95, "armL": 0.3, "armR": 0.3 },
               { "t": 1.5, "sq": 1.1, "lean": -0.12, "armL": 3.0, "armR": 3.0, "mood": "dizzy" },
               { "t": 2.1, "sq": 1.08, "lean": -0.1, "armL": 2.9, "armR": 2.9 },
               { "t": 2.45, "sq": 0.97, "lean": 0.04, "armL": 0.4, "armR": 0.4, "mood": "tired" },
               { "t": 2.7, "sq": 1, "lean": 0, "armL": 0.45, "armR": 0.45, "mood": "content" },
               { "t": 4.0, "sq": 1, "lean": 0, "armL": 0.45, "armR": 0.45 }],
        hold: moment(1.8, "YAAAWN...", PAGE_NIGHT, "#fffbe6", 40) },
    clouds: { label: "Nuages", codes: "2, 3", sky: ["#8fb8dc", "#dbe9f5"], sun: true, cloud: true, len: 4,
        keys: [{ "t": 0.8, "mood": "surprised" }, { "t": 0.9, "sq": 1 }, { "t": 1.2, "sq": 0.96, "mood": "tired" },
               { "t": 1.7, "roll": 0, "lean": 0, "turn": 0, "sq": 1, "armL": 0.45, "armR": 0.45 },
               { "t": 2.0, "roll": 0.22, "lean": 0.08, "turn": -0.3, "armL": 1.2, "armR": 0.5, "mood": "surprised" },
               { "t": 2.5, "roll": 0.24, "lean": 0.08, "turn": -0.32 },
               { "t": 2.9, "roll": 0, "lean": 0, "turn": 0, "armL": 0.45, "armR": 0.45, "mood": "happy" },
               { "t": 4.0, "roll": 0, "lean": 0, "turn": 0, "sq": 1, "armL": 0.45, "armR": 0.45 }],
        hold: moment(2.1, "PEEKABOO !", PAGE_BLUE, "#ffe23d", 34) },
    fog: { label: "Brouillard", codes: "45, 48", sky: ["#b9c1c8", "#dfe3e6"], fog: true, len: 4,
        keys: [{ "t": 0.5, "mood": "embarrassed" }, { "t": 1.05, "armL": 0.45, "armR": 0.45, "mood": "tired" },
               { "t": 1.3, "armL": 2.6, "armR": 0.5 }, { "t": 1.55, "armL": 1.7, "armR": 2.5 }, { "t": 1.8, "armL": 2.7, "armR": 1.6 },
               { "t": 2.05, "armL": 1.7, "armR": 2.6 }, { "t": 2.3, "armL": 2.6, "armR": 1.7 },
               { "t": 2.65, "armL": 0.45, "armR": 0.45, "mood": "happy" }, { "t": 4.0, "armL": 0.45, "armR": 0.45 }],
        hold: moment(2.05, "FWOOSH !", PAGE_GREY, "#ffffff", 46) },
    rain: { label: "Pluie", codes: "51-55, 61, 63, 80, 81", sky: ["#5d7690", "#a9b9c8"], rain: { n: 70, v: 520, from: 0 }, umbrella: { openAt: 1.1 }, len: 4,
        keys: [{ "t": 0.45, "sq": 0.96, "armR": 0.45, "mood": "surprised" },
               { "t": 0.6, "armR": 2.55, "sq": 1.03 }, { "t": 1.0, "sq": 1, "mood": "content" },
               { "t": 3.5, "armR": 2.55 }, { "t": 3.8, "armR": 0.45 }, { "t": 4.0, "mood": "happy", "armR": 0.45, "sq": 1 }],
        hold: moment(1.15, "SPLOSH !", PAGE_BLUE, "#ffe23d", 48) },
    heavy: { label: "Grosse pluie", codes: "65, 82", sky: ["#3c4f66", "#7d8fa3"], rain: { n: 150, v: 700, from: 0, bounce: true }, umbrella: { openAt: 0.7 }, len: 4,
        keys: [{ "t": 0.15, "armR": 0.45 }, { "t": 0.4, "armR": 2.55, "mood": "surprised" }, { "t": 0.75, "sq": 1, "lean": 0 },
               { "t": 0.9, "sq": 0.93, "lean": 0.06 }, { "t": 1.3, "sq": 0.97, "lean": 0.03, "mood": "embarrassed" }, { "t": 1.7, "lean": 0 },
               { "t": 2.0, "sq": 0.95 }, { "t": 2.6, "sq": 0.97, "mood": "tired" }, { "t": 3.0, "sq": 1 },
               { "t": 3.5, "armR": 2.55 }, { "t": 3.8, "armR": 0.45 }, { "t": 4.0, "armR": 0.45, "sq": 1, "lean": 0 }],
        hold: moment(1.4, "PLINK PLONK !", PAGE_BLUE, "#ffe23d", 34) },
    freezing: { label: "Pluie verglaçante", codes: "56, 57, 66, 67", sky: ["#7fa0bd", "#d4e6f2"], icy: true, rain: { n: 70, v: 480, from: 0, icy: true }, umbrella: { openAt: 0.7 }, len: 4,
        keys: [{ "t": 0.2, "armR": 0.45 }, { "t": 0.45, "armR": 2.55, "mood": "surprised" },
               { "t": 1.0, "armL": 0.45, "sq": 1, "roll": 0 }, { "t": 1.2, "armL": 0.15, "mood": "tired", "sq": 0.95 },
               { "t": 1.3, "roll": 0.05 }, { "t": 1.38, "roll": -0.05 }, { "t": 1.46, "roll": 0.05 }, { "t": 1.54, "roll": -0.05 },
               { "t": 1.62, "roll": 0.05 }, { "t": 1.7, "roll": -0.05 }, { "t": 1.78, "roll": 0.04 }, { "t": 1.86, "roll": -0.04 },
               { "t": 1.94, "roll": 0.04 }, { "t": 2.02, "roll": -0.04 }, { "t": 2.1, "roll": 0.03 }, { "t": 2.18, "roll": -0.03 },
               { "t": 2.6, "roll": 0, "mood": "embarrassed" }, { "t": 3.2, "sq": 1, "armL": 0.15 }, { "t": 3.5, "armR": 2.55 }, { "t": 3.8, "armR": 0.45, "armL": 0.45 }, { "t": 4.0, "armR": 0.45, "armL": 0.45, "sq": 1, "roll": 0 }],
        hold: moment(1.55, "BRRR !", PAGE_ICE, "#ffffff", 54) },
    snow: { label: "Neige", codes: "71-77, 85, 86", sky: ["#9fb4c9", "#eef3f8"], snow: { n: 60, v: 55 }, cap: true, shakeAt: 2.6, len: 4,
        keys: [{ "t": 0.6, "mood": "surprised" }, { "t": 1.6, "mood": "happy" }, { "t": 2.3, "mood": "embarrassed" },
               { "t": 2.45, "roll": 0, "sq": 1, "armL": 0.45, "armR": 0.45 },
               { "t": 2.55, "roll": 0.12, "sq": 0.96 }, { "t": 2.65, "roll": -0.14 }, { "t": 2.75, "roll": 0.12 }, { "t": 2.85, "roll": -0.1 },
               { "t": 2.95, "roll": 0.06, "sq": 1.04 }, { "t": 3.1, "roll": 0, "sq": 1, "mood": "happy", "armL": 1.0, "armR": 1.0 },
               { "t": 3.5, "armL": 0.45, "armR": 0.45 }, { "t": 4.0, "roll": 0, "sq": 1, "armL": 0.45, "armR": 0.45 }],
        hold: moment(2.75, "FLUMP !", PAGE_ICE, "#3d55e0", 50) },
    storm: { label: "Orage", codes: "95", sky: ["#1f2533", "#4a5366"], dark: 0.12, rain: { n: 120, v: 650, from: 0 }, umbrella: { openAt: 0.65 }, flash: 1.5, len: 4,
        keys: [{ "t": 0.15, "armR": 0.45 }, { "t": 0.4, "armR": 2.55, "mood": "embarrassed" },
               { "t": 1.5, "sq": 1, "hop": 0, "armL": 0.45 }, { "t": 1.56, "hop": 0.06, "sq": 1.1, "armL": 2.4, "mood": "surprised" },
               { "t": 1.72, "hop": 0, "sq": 0.9 }, { "t": 1.85, "sq": 1.02 }, { "t": 2.0, "sq": 1 },
               { "t": 2.6, "armL": 0.45, "mood": "embarrassed" }, { "t": 3.5, "armR": 2.55 }, { "t": 3.8, "armR": 0.45 }, { "t": 4.0, "armR": 0.45, "armL": 0.45, "sq": 1, "hop": 0 }],
        hold: moment(1.67, "KRAKOOM !", PAGE_STORM, "#ffe23d", 44) },
    hail: { label: "Orage de grêle", codes: "96, 99", sky: ["#262c3a", "#58617a"], dark: 0.1, rain: { n: 50, v: 650, from: 0 }, hail: { n: 45, v: 380 }, umbrella: { openAt: 0.65 }, flash: 2.4, len: 4,
        keys: [{ "t": 0.15, "armR": 0.45 }, { "t": 0.4, "armR": 2.55, "mood": "surprised" }, { "t": 0.85, "sq": 1 },
               { "t": 1.0, "sq": 0.95, "mood": "embarrassed" }, { "t": 1.2, "sq": 1 }, { "t": 1.5, "sq": 0.95 }, { "t": 1.7, "sq": 1 },
               { "t": 2.4, "sq": 1, "hop": 0 }, { "t": 2.46, "hop": 0.05, "sq": 1.08, "mood": "surprised" }, { "t": 2.6, "hop": 0, "sq": 0.93 },
               { "t": 2.8, "sq": 1, "mood": "embarrassed" }, { "t": 3.5, "armR": 2.55 }, { "t": 3.8, "armR": 0.45 }, { "t": 4.0, "armR": 0.45, "sq": 1, "hop": 0 }],
        hold: moment(1.25, "TOK TOK !", PAGE_STORM, "#ffffff", 44) },
    wind: { label: "Vent (≥ 40 km/h)", codes: "tout code, vent ≥ 40 km/h (soleil ou nuages)", sky: ["#5fb0ee", "#cfeaff"], sun: true, wind: true, len: 4,
        keys: [{ "t": 0.5, "roll": 0.1, "mood": "surprised", "armL": 1.0, "armR": 0.9 },
               { "t": 1.0, "roll": -0.24, "lean": 0.12, "dip": 0.03, "armL": 1.9, "armR": 0.2, "mood": "embarrassed" },
               { "t": 1.6, "roll": -0.27 }, { "t": 2.1, "roll": -0.22 }, { "t": 2.6, "roll": -0.28 }, { "t": 3.1, "roll": -0.23 },
               { "t": 3.6, "roll": 0.05, "lean": 0, "dip": 0, "armL": 0.45, "armR": 0.45, "mood": "happy" }, { "t": 4.0, "roll": 0 }],
        hold: moment(1.1, "WHOOOSH !", PAGE_BLUE, "#ffffff", 40) },
    windrain: { label: "Vent + pluie", codes: "pluie + vent ≥ 40 km/h", sky: ["#4f6680", "#9fb0c2"], wind: true, rain: { n: 80, v: 560, from: 0, slant: 0.55 }, umbrella: { openAt: 0.65, flipAt: 1.78 }, len: 4,
        keys: [{ "t": 0.15, "armR": 0.45 }, { "t": 0.4, "armR": 2.55, "mood": "content" }, { "t": 1.0, "roll": 0, "lean": 0 },
               { "t": 1.4, "roll": -0.1, "lean": 0.05 },
               { "t": 1.9, "roll": 0.08, "sq": 1.04, "mood": "surprised" }, { "t": 2.05, "roll": -0.12, "sq": 0.95 },
               { "t": 2.6, "roll": -0.16, "mood": "embarrassed" }, { "t": 3.4, "roll": -0.12, "armR": 2.55 }, { "t": 3.8, "armR": 0.45 }, { "t": 4.0, "roll": 0, "lean": 0, "armR": 0.45, "sq": 1 }],
        hold: moment(1.95, "FLOP !", PAGE_BLUE, "#ffe23d", 52) },
};
// clouds and wind at night: the same scene, the moon and the night sky in place of the sun
for (const name of ["clouds", "wind"])
    SCENES["night" + name] = Object.assign({}, SCENES[name], {
        label: SCENES[name].label + " (nuit)",
        sky: SCENES.night.sky,
        sun: false,
        moon: true,
        dark: SCENES.night.dark,
    });
export const ORDER = [
    "sun",
    "night",
    "clouds",
    "fog",
    "rain",
    "heavy",
    "freezing",
    "snow",
    "storm",
    "hail",
    "wind",
    "windrain",
    "nightclouds",
    "nightwind",
];

// ---------------------------------------------------------------- where BMO is, from his drawing's touch areas
// T: { body: hull points, screenQuad: [top left, top right, bottom left] }, already in the window's coordinates
export function bodyBox(T) {
    const b = T.body || [];
    if (!b.length) return { x0: 120, x1: 260, y0: 100, y1: 300, top: [] };
    let x0 = 1e9,
        x1 = -1e9,
        y0 = 1e9,
        y1 = -1e9;
    for (const p of b) {
        x0 = Math.min(x0, p[0]);
        x1 = Math.max(x1, p[0]);
        y0 = Math.min(y0, p[1]);
        y1 = Math.max(y1, p[1]);
    }
    // the top of his box: the hull's upper edge, a point every 7 px
    // (the upper hull, left to right, without its steep sides)
    const up = [],
        top = [];
    for (const p of b.slice().sort((p, q) => p[0] - q[0])) {
        while (up.length > 1) {
            const a = up[up.length - 2],
                c = up[up.length - 1];
            if ((c[0] - a[0]) * (p[1] - a[1]) - (c[1] - a[1]) * (p[0] - a[0]) <= 0) up.pop();
            else break;
        }
        up.push(p);
    }
    for (let i = 1; i < up.length; i++) {
        const a = up[i - 1],
            c = up[i],
            n = Math.max(1, Math.round(Math.hypot(c[0] - a[0], c[1] - a[1]) / 7));
        if (Math.abs(c[1] - a[1]) > 1.2 * Math.abs(c[0] - a[0])) continue;
        for (let k = 0; k < n; k++) top.push([a[0] + ((c[0] - a[0]) * k) / n, a[1] + ((c[1] - a[1]) * k) / n]);
    }
    return { x0: x0, x1: x1, y0: y0, y1: y1, top: top };
}
// His right hand raised for the umbrella (armR 2.55): its point on his screen's plane (u, v in screen widths and
// heights from its top left corner), measured on his drawing, so it moves, leans and zooms with him; k: his size
// against the home pose's (a comic panel's camera shrinks him).
// shortcut: right for armR 2.55 only, and the hand is read off the screen's plane, not the arm; the real scene
// would draw the umbrella in body.mjs at the wrist
function handOf(B, T) {
    const q = T && T.screenQuad;
    if (!q) return { p: [B.x1 + 11, B.y0 + (B.y1 - B.y0) * 0.45], k: 1 };
    const ex = [q[1][0] - q[0][0], q[1][1] - q[0][1]],
        ey = [q[2][0] - q[0][0], q[2][1] - q[0][1]];
    return {
        p: [q[0][0] + 1.375 * ex[0] + 0.885 * ey[0], q[0][1] + 1.375 * ex[1] + 0.885 * ey[1]],
        k: Math.hypot(ex[0], ex[1]) / 79.1,
    };
}
// the umbrella's canopy: centre of its rim, half width, dome height (negative: blown inside out)
export function umbrellaAt(sc, x, B, T) {
    const u = sc.umbrella;
    // it opens at openAt and closes again 0.8 s before the end (gone 0.3 s later, the arm then goes down): the loop
    // ends on the pose it starts with
    const shut = (sc.len || 4) - 0.8;
    if (!u || x < u.openAt - 0.25 || x > shut + 0.3) return null;
    const H = handOf(B, T),
        h = H.p,
        k = H.k,
        open = ramp(x, u.openAt - 0.25, u.openAt + 0.05) * (1 - ramp(x, shut, shut + 0.3)),
        flip = u.flipAt ? ramp(x, u.flipAt, u.flipAt + 0.12) : 0;
    // the canopy over his head, its rim 118 px over his hand (home size): its dome clears the chat's top; blown
    // inside out, 162 px: the dome hanging under its rim clears his head
    const R = k * (20 + 82 * open),
        cx = h[0] - k * 58 * open,
        cy = h[1] - k * (118 + 44 * flip);
    return { h: h, k: k, c: [cx, cy], R: R, dome: k * (8 + 38 * open) * (1 - 2 * flip), open: open, flip: flip };
}
function domeY(U, px) {
    if (U.flip > 0.5) return null;
    const d = (px - U.c[0]) / U.R;
    return Math.abs(d) >= 1 ? null : U.c[1] - U.dome * Math.sqrt(1 - d * d);
}

// ---------------------------------------------------------------- drawing helpers
function poly(ctx, pts, fill, ink, lw) {
    ctx.beginPath();
    pts.forEach((p, i) => {
        if (i) ctx.lineTo(p[0], p[1]);
        else ctx.moveTo(p[0], p[1]);
    });
    ctx.closePath();
    if (fill) {
        ctx.fillStyle = fill;
        ctx.fill();
    }
    if (ink) {
        ctx.strokeStyle = ink;
        ctx.lineWidth = lw || 2.5;
        ctx.lineJoin = "round";
        ctx.stroke();
    }
}
function disc(ctx, x, y, r, fill, ink, lw) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    if (fill) {
        ctx.fillStyle = fill;
        ctx.fill();
    }
    if (ink) {
        ctx.strokeStyle = ink;
        ctx.lineWidth = lw || 2.5;
        ctx.stroke();
    }
}
// a cartoon cloud: round lobes under one ink line
function cloud(ctx, cx, cy, s, col, comic) {
    const lobes = [
        [0, 0, 1],
        [-1.05, 0.25, 0.72],
        [1.0, 0.3, 0.66],
        [-0.45, -0.45, 0.7],
        [0.5, -0.4, 0.62],
    ];
    const path = (grow) => {
        ctx.beginPath();
        for (const l of lobes) {
            ctx.moveTo(cx + l[0] * s + l[2] * s + grow, cy + l[1] * s);
            ctx.arc(cx + l[0] * s, cy + l[1] * s, l[2] * s + grow, 0, TAU);
        }
    };
    path(2.2);
    ctx.fillStyle = INK;
    ctx.fill();
    path(0);
    ctx.fillStyle = col;
    ctx.fill();
    // the shade under it, its light top
    ctx.save();
    path(0);
    ctx.clip();
    ctx.fillStyle = "rgba(60,70,90,0.18)";
    ctx.fillRect(cx - 3 * s, cy + 0.35 * s, 6 * s, 2 * s);
    if (comic) halftone(ctx, cx - 2.2 * s, cy + 0.1 * s, 4.4 * s, 1.2 * s, "rgba(40,50,80,0.35)", 5);
    ctx.restore();
}
// comic: a field of dots, bigger toward its bottom
function halftone(ctx, x, y, w, h, col, step) {
    ctx.fillStyle = col;
    for (let j = 0; j * step < h; j++)
        for (let i = 0; i * step < w; i++) {
            const r = 0.2 + (step * 0.42 * j * step) / h;
            ctx.beginPath();
            ctx.arc(x + i * step + (j % 2) * step * 0.5, y + j * step, r, 0, TAU);
            ctx.fill();
        }
}

// The sun, the moon and the cloud over them sit for the chat's box, whose left edge is at x 30 of the frame; a taller
// box (the chat's window) shows less on the left (T.view: the frame's visible left and top), and they move in with it
function skyShift(T) {
    return Math.max(0, (T.view ? T.view[0] : 30) - 30);
}

// ---------------------------------------------------------------- behind him: the sky and what hangs in it
export function drawBack(ctx, sc, x, comic, T, W, H) {
    const B = bodyBox(T);
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, sc.sky[0]);
    g.addColorStop(1, sc.sky[1]);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    if (comic) halftone(ctx, 0, 0, W, H * 0.55, "rgba(255,255,255,0.13)", 9);
    // the ground he stands on, on one line in every scene (his feet's at home, 18 px under his box), whatever he does
    ctx.fillStyle = sc.snow ? "#f4f8fb" : sc.night || sc.moon ? "#1d2a3a" : "rgba(40,60,40,0.18)";
    ctx.fillRect(0, 347, W, H);
    // a comic freeze frame: the panel covers him and most of the sky, its props would only peek out round it
    if (T.held) return tint(ctx, sc, x, W, H);
    const U = umbrellaAt(sc, x, B, T);
    if (sc.stars)
        for (let i = 0; i < 28; i++) {
            const px = rnd(i, 1) * W,
                py = rnd(i, 2) * H * 0.5,
                tw = 0.5 + 0.5 * Math.sin(x * 4 + i * 1.7);
            star(ctx, px, py, 1.5 + 2.5 * rnd(i, 3) * tw, "#fff7c2");
        }
    const dx = skyShift(T);
    if (sc.moon) {
        // a crescent: the disc with a bite out of it (a clip with a hole), inked on both edges
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, W, H);
        ctx.arc(92 + dx, 76, 26, 0, TAU, true);
        ctx.clip();
        disc(ctx, 78 + dx, 86, 30, "#fff3b0", INK, 2.5);
        ctx.restore();
        ctx.save();
        ctx.beginPath();
        ctx.arc(78 + dx, 86, 31, 0, TAU);
        ctx.clip();
        disc(ctx, 92 + dx, 76, 26, null, INK, 2.5);
        ctx.restore();
    }
    if (sc.sun) {
        // the sun, the moon and the cloud over them clear the chat's face box's round top left corner (its top is
        // at y 12 of this frame)
        const cx = 72 + dx,
            cy = 84,
            spin = (comic ? Math.floor(x * 12) / 12 : x) * 0.6;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(spin);
        for (let i = 0; i < 10; i++) {
            ctx.rotate(TAU / 10);
            poly(
                ctx,
                [
                    [34, -6],
                    [54 + (i % 2) * 8, 0],
                    [34, 6],
                ],
                "#ffd23f",
                INK,
                LINE,
            );
        }
        ctx.restore();
        disc(ctx, cx, cy, 32, "#ffe23d", INK, 2.5);
        if (comic) {
            ctx.save();
            ctx.beginPath();
            ctx.arc(cx, cy, 30, 0, TAU);
            ctx.clip();
            halftone(ctx, cx - 30, cy, 60, 30, "rgba(255,140,30,0.55)", 5);
            ctx.restore();
        }
    }
    if (sc.wind) {
        // speed lines and leaves blown across
        ctx.strokeStyle = "rgba(255,255,255,0.75)";
        ctx.lineCap = "round";
        ctx.lineWidth = 2;
        for (let i = 0; i < 9; i++) {
            const y = 40 + rnd(i, 4) * (H - 120),
                len = 40 + 60 * rnd(i, 5),
                px = ((x * (420 + 200 * rnd(i, 6)) + rnd(i, 7) * (W + 200)) % (W + 200)) - 100;
            ctx.beginPath();
            ctx.moveTo(px, y);
            ctx.lineTo(px + len, y);
            ctx.stroke();
        }
    }
    if (sc.flash) {
        const f = x - sc.flash;
        if (f > -0.02 && f < 0.25) {
            // a bolt across the sky, the sky lit round it for a moment and fading: a soft glow behind him, never the
            // whole frame gone white
            const a = 0.45 * (1 - smooth(f / 0.25)),
                glow = ctx.createRadialGradient(78, 60, 10, 78, 60, 320);
            glow.addColorStop(0, "rgba(255,250,215," + a + ")");
            glow.addColorStop(1, "rgba(255,250,215,0)");
            ctx.fillStyle = glow;
            ctx.fillRect(0, 0, W, H);
            poly(
                ctx,
                [
                    [60, 0],
                    [96, 0],
                    [78, 60],
                    [104, 60],
                    [52, 160],
                    [66, 84],
                    [42, 84],
                ],
                "#ffe23d",
                INK,
                LINE,
            );
        }
    }
    tint(ctx, sc, x, W, H);
    // the umbrella's shaft goes up behind him from the hand on his far side (the canopy is drawn in front)
    if (U) shaft(ctx, U);
}
// the scene's light over the sky and what hangs in it, behind him (he keeps his own colours in every scene): dark
// for night and storms, cold for ice, the cloud's shade while it covers the sun
function tint(ctx, sc, x, W, H) {
    if (sc.dark) {
        ctx.fillStyle = "rgba(10,15,40," + sc.dark + ")";
        ctx.fillRect(0, 0, W, H);
    }
    if (sc.icy) {
        ctx.fillStyle = "rgba(170,220,255,0.12)";
        ctx.fillRect(0, 0, W, H);
    }
    if (sc.cloud) {
        const over = ramp(x, 0.9, 1.3) * (1 - ramp(x, 2.9, 3.4));
        if (over > 0) {
            ctx.fillStyle = "rgba(30,40,70," + 0.22 * over + ")";
            ctx.fillRect(0, 0, W, H);
        }
    }
}

function star(ctx, x, y, r, col) {
    const pts = [];
    for (let i = 0; i < 8; i++)
        pts.push([
            x + Math.cos((i * TAU) / 8) * (i % 2 ? r * 0.35 : r),
            y + Math.sin((i * TAU) / 8) * (i % 2 ? r * 0.35 : r),
        ]);
    poly(ctx, pts, col);
}

// ---------------------------------------------------------------- in front of him: weather, umbrella, his props
export function drawFront(ctx, sc, x, comic, T, W, H) {
    const B = bodyBox(T),
        U = umbrellaAt(sc, x, B, T),
        P = T.held && T.panel;
    // a comic freeze frame: what is in front of him stays inside the panel (its ink border included)
    if (P) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(P[0] + 3, P[1] + 3, P[2] - 6, P[3] - 6);
        ctx.clip();
    }
    if (sc.cloud && !P) {
        // it drifts over the sun and stops (tint shades the sky); at 2.9 s it goes on its way
        const cx = -112 + 210 * ramp(x, 0.2, 1.3) + 420 * ramp(x, 2.9, 3.9) + skyShift(T);
        // hidden in a freeze frame: the panel's corner would cut it
        cloud(ctx, cx, 82, 42, "#f4f7fb", comic);
    }
    if (sc.glasses !== undefined) glasses(ctx, T, x, sc.glasses);
    if (sc.flash) flicker(ctx, T, x - sc.flash, comic);
    if (sc.cap) snowCap(ctx, B, x, sc.shakeAt, comic);
    // in a freeze frame the canopy comes down until most of it shows under the panel's top
    // (blown inside out, the canopy hangs under its rim: only the rim needs to clear the panel's top)
    if (U && P) U.c = [U.c[0], Math.max(U.c[1], P[1] + 3 + (U.flip > 0.5 ? 8 * U.k : Math.abs(U.dome)))];
    if (U && P) shaft(ctx, U, B);
    if (U) umbrella(ctx, U, x, sc, comic);
    if (sc.rain) rain(ctx, sc.rain, x, U, comic, W, H, sc.wind);
    if (sc.hail) hail(ctx, sc.hail, x, U, comic, W, H);
    if (sc.snow) snow(ctx, sc.snow, x, comic, W, H, B);
    if (sc.fog) fog(ctx, x, comic, W, H);
    if (sc.wind && !sc.rain) leaves(ctx, x, comic, W, H);
    if (P) ctx.restore();
}

// sunglasses drop from the sky onto his screen (at: when they land), then sit on his eyes
function glasses(ctx, T, x, at) {
    const q = T.screenQuad;
    if (!q || x < at - 0.45) return;
    const fall = 1 - ramp(x, at - 0.45, at),
        bounce = x > at && x < at + 0.2 ? Math.sin(((x - at) / 0.2) * Math.PI) * 0.06 : 0;
    ctx.save();
    ctx.translate(0, -fall * 160);
    ctx.transform(q[1][0] - q[0][0], q[1][1] - q[0][1], q[2][0] - q[0][0], q[2][1] - q[0][1], q[0][0], q[0][1]);
    ctx.translate(0, -bounce);
    // in the screen's own square (0 to 1): two dark lenses and the bridge
    ctx.lineWidth = 0.035;
    ctx.strokeStyle = INK;
    ctx.fillStyle = "#1a1a2a";
    for (const cx of [0.32, 0.68]) {
        ctx.beginPath();
        ctx.moveTo(cx - 0.17, 0.27);
        ctx.lineTo(cx + 0.17, 0.27);
        ctx.quadraticCurveTo(cx + 0.16, 0.5, cx, 0.5);
        ctx.quadraticCurveTo(cx - 0.16, 0.5, cx - 0.17, 0.27);
        ctx.fill();
        ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(0.48, 0.3);
    ctx.lineTo(0.52, 0.3);
    ctx.stroke();
    // a glint
    ctx.strokeStyle = "rgba(255,255,255,0.8)";
    ctx.lineWidth = 0.025;
    ctx.beginPath();
    ctx.moveTo(0.22, 0.33);
    ctx.lineTo(0.27, 0.3);
    ctx.stroke();
    ctx.restore();
}

// the storm: his screen goes dark and buzzes with static for half a second after the flash
function flicker(ctx, T, f, comic) {
    const q = T.screenQuad;
    if (!q || f < 0.05 || f > 0.6) return;
    const k = Math.floor(f * (comic ? 12 : 30));
    if (k % 3 === 1) return;
    ctx.save();
    ctx.transform(q[1][0] - q[0][0], q[1][1] - q[0][1], q[2][0] - q[0][0], q[2][1] - q[0][1], q[0][0], q[0][1]);
    ctx.fillStyle = k % 2 ? "#26322b" : "#0e1512";
    ctx.fillRect(0, 0, 1, 1);
    ctx.fillStyle = "rgba(210,246,216,0.7)";
    for (let i = 0; i < 6; i++) ctx.fillRect(0, rnd(k, i), 1, 0.02 + 0.03 * rnd(i, k));
    ctx.restore();
}

// snow on his head, growing; shaken off at s it flies away in lumps
function snowCap(ctx, B, x, s, _comic) {
    const grow = ramp(x, 0.5, 2.4),
        cx = (B.x0 + B.x1) / 2 + 8,
        _w = (B.x1 - B.x0) * 0.5;
    if (x < s) {
        if (grow <= 0 || !B.top.length) return;
        const r = 3 + 8 * grow;
        // two passes: the ink round every lump, then the white
        for (const pass of [0, 1])
            B.top.forEach((p, i) => {
                const rr = r * (0.75 + 0.5 * rnd(i, 51));
                disc(ctx, p[0], p[1] + 4 - rr * 0.35, rr + (pass ? 0 : 2.2), pass ? "#ffffff" : INK);
            });
        return;
    }
    const u = (x - s) / 0.9;
    if (u > 1) return;
    for (let i = 0; i < 9; i++) {
        const dir = (i % 2 ? 1 : -1) * (0.6 + rnd(i, 9)),
            px = cx + dir * (30 + 150 * u),
            py = B.y0 - 10 - 90 * u * (1 - u) * (1 + rnd(i, 8)) + 120 * u * u,
            r = 5 + 5 * rnd(i, 7);
        disc(ctx, px, py, r * (1 - u * 0.4), "#ffffff", INK, LINE);
    }
}

// the shaft, through his hand and on 14 px under it to the J handle, up to the canopy's top. B (a freeze frame,
// drawn in front of the panel): the part behind him left out, from his hand up to his box's top
function shaft(ctx, U, B) {
    const c = U.c,
        h = U.h,
        k = U.k,
        top = [c[0], c[1] - U.dome],
        n = Math.hypot(h[0] - top[0], h[1] - top[1]) || 1,
        end = [h[0] + ((h[0] - top[0]) / n) * 14 * k, h[1] + ((h[1] - top[1]) / n) * 14 * k];
    ctx.lineCap = "round";
    ctx.save();
    if (B) {
        // in front of the panel: everywhere but over his box (a hole: the box wound the other way)
        ctx.beginPath();
        ctx.rect(-1e4, -1e4, 2e4, 2e4);
        ctx.moveTo(B.x0, B.y0 + 6);
        ctx.lineTo(B.x0, B.y1);
        ctx.lineTo(B.x1, B.y1);
        ctx.lineTo(B.x1, B.y0 + 6);
        ctx.closePath();
        ctx.clip();
    }
    ctx.beginPath();
    ctx.moveTo(end[0], end[1]);
    ctx.lineTo(top[0], top[1]);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 6 * k;
    ctx.stroke();
    ctx.strokeStyle = "#8a5a2a";
    ctx.lineWidth = 3 * k;
    ctx.stroke();
    ctx.lineWidth = 3 * k;
    ctx.strokeStyle = INK;
    ctx.beginPath();
    ctx.arc(end[0] + 6 * k, end[1], 6 * k, 0, Math.PI);
    ctx.stroke();
    ctx.restore();
}
function umbrella(ctx, U, x, sc, comic) {
    const c = U.c,
        col = sc.icy ? "#7fc4ff" : "#ff4d6d";
    // comic: the canopy smeared over the drawings it opens or flips in
    // (speed arcs only: a translucent ghost canopy read as a grey trail over his head)
    if (comic && ((U.open > 0.05 && U.open < 0.95) || (U.flip > 0.05 && U.flip < 0.95))) {
        ctx.strokeStyle = "rgba(255,255,255,0.9)";
        ctx.lineWidth = 2;
        for (let k = 0; k < 4; k++) {
            ctx.beginPath();
            ctx.arc(c[0], c[1], U.R + 8 + k * 7, Math.PI * 1.15 + k * 0.1, Math.PI * 1.45 + k * 0.1);
            ctx.stroke();
        }
    }
    canopy(ctx, U, col, comic);
    if (sc.icy && U.open > 0.9) {
        // icicles along the rim
        for (let i = -4; i <= 4; i++) {
            const px = c[0] + (i / 4.6) * U.R,
                len = 6 + 8 * rnd(i + 9, 3) * ramp(x, 1.2, 2.5);
            poly(
                ctx,
                [
                    [px - 3, c[1] + 1],
                    [px + 3, c[1] + 1],
                    [px, c[1] + 1 + len],
                ],
                "#e8f7ff",
                INK,
                LINE,
            );
        }
    }
}
function canopy(ctx, U, col, comic) {
    const c = U.c,
        R = U.R,
        d = U.dome,
        n = 6;
    ctx.beginPath();
    ctx.moveTo(c[0] - R, c[1]);
    // the dome, then the scalloped rim back
    for (let i = 0; i <= 24; i++) {
        const a = Math.PI - (i / 24) * Math.PI;
        ctx.lineTo(c[0] + Math.cos(a) * R, c[1] - Math.sin(a) * d);
    }
    for (let i = n; i > 0; i--) {
        const x0 = c[0] - R + (i / n) * 2 * R,
            x1 = c[0] - R + ((i - 1) / n) * 2 * R;
        ctx.quadraticCurveTo((x0 + x1) / 2, c[1] - Math.sign(d) * 7, x1, c[1]);
    }
    ctx.closePath();
    ctx.fillStyle = col;
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = LINE;
    ctx.lineJoin = "round";
    ctx.stroke();
    // the ribs
    ctx.lineWidth = 1.5;
    for (let i = 1; i < n; i++) {
        const px = c[0] - R + (i / n) * 2 * R;
        ctx.beginPath();
        ctx.moveTo(c[0], c[1] - d);
        ctx.quadraticCurveTo(px, c[1] - d * 0.9 * Math.sqrt(1 - Math.pow((px - c[0]) / R, 2)), px, c[1]);
        ctx.stroke();
    }
    if (comic) {
        ctx.save();
        ctx.clip();
        halftone(ctx, c[0] - R, c[1] - Math.abs(d) * 0.4, 2 * R, Math.abs(d), "rgba(120,0,40,0.35)", 5);
        ctx.restore();
    }
}

// rain: streaks (comic: three halftone dots each), stopped by the umbrella with a splash; heavy rain bounces
// off it; windy rain slants
function rain(ctx, r, x, U, comic, W, H, windy) {
    const slant = r.slant || 0,
        span = H + 60;
    ctx.lineCap = "round";
    for (let i = 0; i < r.n; i++) {
        const v = r.v * (0.85 + 0.3 * rnd(i, 2)),
            fall = (x * v + rnd(i, 3) * span) % span,
            y = fall - 40,
            px = rnd(i, 1) * (W + 120) - 60 + slant * fall,
            len = 14 + 10 * rnd(i, 4);
        let stop = null;
        if (U) {
            const sy = domeY(U, px);
            if (sy !== null && y > sy) stop = sy;
        }
        if (stop !== null) {
            // it hits the canopy: a splash there for a moment, then gone
            const since = (y - stop) / v;
            if (since < 0.08) splash(ctx, px, stop, comic, since / 0.08);
            if (r.bounce && since < 0.35) {
                const s = since,
                    side = px < U.c[0] ? -1 : 1;
                disc(ctx, px + side * 90 * s, stop - 140 * s + 600 * s * s, 1.8, "#cfe6ff");
            }
            continue;
        }
        if (comic) {
            ctx.fillStyle = r.icy ? "#e8f7ff" : "#cfe6ff";
            for (let k = 0; k < 3; k++) {
                ctx.beginPath();
                ctx.arc(px - slant * k * 6, y - k * 6, 2.2 - k * 0.5, 0, TAU);
                ctx.fill();
            }
        } else {
            ctx.strokeStyle = r.icy ? "rgba(235,250,255,0.95)" : "rgba(210,230,255,0.85)";
            ctx.lineWidth = r.icy ? 2.4 : 1.8;
            ctx.beginPath();
            ctx.moveTo(px, y);
            ctx.lineTo(px - slant * len, y - len);
            ctx.stroke();
        }
    }
    if (windy) leaves(ctx, x, comic, W, H);
}
function splash(ctx, px, py, comic, u) {
    ctx.strokeStyle = comic ? "#ffffff" : "rgba(220,240,255,0.9)";
    ctx.lineWidth = 1.5;
    for (const a of [-2.4, -1.57, -0.7]) {
        ctx.beginPath();
        ctx.moveTo(px + Math.cos(a) * 3, py + Math.sin(a) * 3);
        ctx.lineTo(px + Math.cos(a) * (5 + 6 * u), py + Math.sin(a) * (5 + 6 * u));
        ctx.stroke();
    }
}
// hail: white stones; on the umbrella they bounce off with a TOK mark
function hail(ctx, r, x, U, _comic, W, H) {
    const span = H + 60;
    for (let i = 0; i < r.n; i++) {
        const v = r.v * (0.9 + 0.2 * rnd(i, 12)),
            fall = (x * v + rnd(i, 13) * span) % span,
            y = fall - 40,
            px = rnd(i, 11) * (W + 40) - 20,
            sz = 3 + 2.5 * rnd(i, 14);
        const sy = U ? domeY(U, px) : null;
        if (sy !== null && y > sy) {
            const s = (y - sy) / v;
            if (s > 0.5) continue;
            const side = px < U.c[0] ? -1 : 1;
            disc(ctx, px + side * 110 * s, sy - 160 * s + 650 * s * s, sz, "#f4fbff", INK, LINE);
            if (s < 0.07) {
                ctx.strokeStyle = "#ffffff";
                ctx.lineWidth = 2;
                for (const a of [-2.6, -1.57, -0.5]) {
                    ctx.beginPath();
                    ctx.moveTo(px + Math.cos(a) * 6, sy + Math.sin(a) * 6);
                    ctx.lineTo(px + Math.cos(a) * 12, sy + Math.sin(a) * 12);
                    ctx.stroke();
                }
            }
            continue;
        }
        disc(ctx, px, y, sz, "#f4fbff", INK, LINE);
    }
}
// snow: flakes drifting down and swaying (comic: halftone discs)
function snow(ctx, r, x, comic, W, H, B) {
    const span = H + 40;
    for (let i = 0; i < r.n; i++) {
        const v = r.v * (0.7 + 0.6 * rnd(i, 22)),
            y = ((x * v + rnd(i, 23) * span) % span) - 20,
            px = rnd(i, 21) * W + 10 * Math.sin(x * 2 + i),
            s = 2.5 + 3 * rnd(i, 24);
        // the flakes that land on his head stay there (the cap): skip them over his top
        if (px > B.x0 + 20 && px < B.x1 && y > B.y0 - 6 && y < B.y1) continue;
        if (comic) {
            disc(ctx, px, y, s, "#ffffff", INK, LINE);
            ctx.fillStyle = "rgba(120,150,200,0.5)";
            ctx.beginPath();
            ctx.arc(px + s * 0.3, y + s * 0.3, s * 0.4, 0, TAU);
            ctx.fill();
        } else {
            ctx.strokeStyle = "#ffffff";
            ctx.lineWidth = 1.4;
            for (let k = 0; k < 3; k++) {
                const a = (k * Math.PI) / 3 + x * 0.8 + i;
                ctx.beginPath();
                ctx.moveTo(px - Math.cos(a) * s, y - Math.sin(a) * s);
                ctx.lineTo(px + Math.cos(a) * s, y + Math.sin(a) * s);
                ctx.stroke();
            }
        }
    }
}
// fog: soft banks of mist, wide and low, drifting slowly each its own way over a pale veil; his waves (1.3 to
// 2.6 s) push them off to the sides. Comic: the same banks in flat steps of tone (no gradient), dotted
function fog(ctx, x, comic, W, H) {
    // the mist moves on its own 15 steps a second (it drifts a pixel or two a step): a GIF keeps the frames in
    // between to his own motion, and stays light
    x = Math.floor(x * 15 + 1e-6) / 15;
    const clear = ramp(x, 1.4, 2.8);
    ctx.fillStyle = "rgba(225,229,233," + 0.4 * (1 - 0.75 * clear) + ")";
    ctx.fillRect(0, 0, W, H);
    // Spider-Verse: fewer, larger banks, a flat core and a soft edge (12 flat ovals read as stacked plates)
    for (let i = 0; i < (comic ? 7 : 12); i++) {
        const r = (80 + 70 * rnd(i, 32)) * (comic ? 1.45 : 1),
            span = W + 2 * r,
            v = (6 + 10 * rnd(i, 33)) * (i % 2 ? 1 : -1),
            drift = ((((rnd(i, 31) * span + x * v) % span) + span) % span) - r,
            py = 50 + (i / (comic ? 6 : 11)) * (H - 90) + 24 * (rnd(i, 35) - 0.5),
            push = clear * (drift < W / 2 ? -1 : 1) * (220 + 80 * rnd(i, 34)),
            px = drift + push,
            a = (comic ? 0.45 : 0.62) * (1 - clear);
        if (a <= 0.01) continue;
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r),
            c = "rgba(242,244,246,";
        if (comic) {
            g.addColorStop(0, c + a + ")");
            g.addColorStop(0.45, c + a + ")");
            g.addColorStop(0.46, c + a * 0.5 + ")");
            g.addColorStop(1, c + "0)");
        } else {
            g.addColorStop(0, c + a + ")");
            g.addColorStop(0.55, c + a * 0.6 + ")");
            g.addColorStop(1, c + "0)");
        }
        ctx.save();
        ctx.translate(px, py);
        ctx.scale(1, 0.42);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, TAU);
        ctx.fill();
        ctx.restore();
    }
    if (comic && clear < 1) halftone(ctx, 0, H * 0.45, W, H * 0.55, "rgba(255,255,255," + 0.35 * (1 - clear) + ")", 9);
}
// leaves blown across, tumbling
function leaves(ctx, x, _comic, W, H) {
    for (let i = 0; i < 6; i++) {
        const v = 380 + 160 * rnd(i, 41),
            px = ((x * v + rnd(i, 42) * (W + 100)) % (W + 100)) - 50,
            py = 60 + rnd(i, 43) * (H - 160) + 20 * Math.sin(x * 5 + i),
            a = x * 9 + i;
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(a);
        ctx.beginPath();
        ctx.ellipse(-8, -4, 16, 8, 0, 0, TAU);
        ctx.fillStyle = i % 2 ? "#e0892b" : "#8cc43c";
        ctx.fill();
        ctx.strokeStyle = INK;
        ctx.lineWidth = LINE;
        ctx.stroke();
        ctx.restore();
    }
}

// The scene for DMS's weather now: its WMO code, its wind in km/h and day or night. Wind from WINDY km/h wins over sun
// and clouds, and turns rain into the scene where the umbrella flips. null: a code with no scene
export const WINDY = 40;
const RAIN = [51, 53, 55, 61, 63, 80, 81],
    HEAVY = [65, 82],
    FREEZING = [56, 57, 66, 67],
    SNOW = [71, 73, 75, 77, 85, 86];
export function sceneFor(code, wind, isDay) {
    const windy = +wind >= WINDY;
    const wet = RAIN.includes(code) || HEAVY.includes(code) || FREEZING.includes(code);
    if (wet) return windy ? "windrain" : FREEZING.includes(code) ? "freezing" : HEAVY.includes(code) ? "heavy" : "rain";
    const night = isDay === false ? "night" : "";
    if (code === 0 || code === 1) return windy ? night + "wind" : night || "sun";
    if (code === 2 || code === 3) return night + (windy ? "wind" : "clouds");
    if (code === 45 || code === 48) return "fog";
    if (SNOW.includes(code)) return "snow";
    if (code === 95) return "storm";
    if (code === 96 || code === 99) return "hail";
    return null;
}

// ---------------------------------------------------------------- the closed Island: a small animated sign
// 22 x 22 at 1x (k: scale), u seconds into a 2 s loop played while the pill shows; comic: held on twelfths
// The Island's weather icon. Every icon is drawn in a 22 x 22 box with its ink inside the middle 18 x 18 (2..20 on
// both axes, centred on 11, 11), one stroke weight (1.5) and the big scenes' colours, so the twelve icons read at
// one size beside his face. The loop is 2 s: every motion repeats at 2 s. Spider-Verse steps time at 12 a second
// and makes the drops dots (its halftone); the beats land at the same time in both looks.
export function drawMini(ctx, name, u, k, comic) {
    const t = comic ? Math.floor(u * 12) / 12 : u;
    const LW = 1.5;
    ctx.save();
    ctx.scale(k, k);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const sun = (cx, cy, r, ray) => {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate((t * Math.PI) / 4);
        ctx.strokeStyle = "#ffd23f";
        ctx.lineWidth = LW;
        for (let i = 0; i < 8; i++) {
            ctx.rotate(TAU / 8);
            ctx.beginPath();
            ctx.moveTo(r + 1.6, 0);
            ctx.lineTo(ray, 0);
            ctx.stroke();
        }
        ctx.restore();
        disc(ctx, cx, cy, r, "#ffe23d");
    };
    // a cloud of three puffs, flat bottom, (cx, cy) the middle of its body; 15 wide, 9 tall at s = 4.5
    const puff = (cx, cy, s, col) => {
        // each part filled on its own (Qt's canvas fills overlaps even-odd)
        for (const l of [
            [0, -0.2, 0.9],
            [-0.95, 0.25, 0.65],
            [0.95, 0.25, 0.65],
        ])
            disc(ctx, cx + l[0] * s, cy + l[1] * s, l[2] * s, col);
        ctx.fillStyle = col;
        ctx.fillRect(cx - 0.95 * s, cy + 0.25 * s, 1.9 * s, 0.65 * s);
    };
    const bite = (cx, cy, r) => {
        ctx.globalCompositeOperation = "destination-out";
        disc(ctx, cx, cy, r, "#ffffff");
        ctx.globalCompositeOperation = "source-over";
    };
    // something falling from y0 to y1, fading in and out so it never pops; c turns per second (2 s loop: c * 2 whole)
    const fall = (i, c, y0, y1, edge) => {
        // the start of each one spread out of order, so a row of them never reads as a staircase
        const p = (t * c + i * 0.618) % 1;
        ctx.globalAlpha = Math.min(1, Math.sin(p * Math.PI) * (edge || 4));
        return y0 + p * (y1 - y0);
    };
    const drops = (n, c, col, slant) => {
        ctx.strokeStyle = col;
        ctx.fillStyle = col;
        ctx.lineWidth = LW;
        for (let i = 0; i < n; i++) {
            const y = fall(i, c, 13, 19.5),
                px = 6.5 + i * (9 / Math.max(1, n - 1)) - (slant || 0) * (y - 13);
            ctx.beginPath();
            if (comic) {
                ctx.arc(px, y, 1.05, 0, TAU);
                ctx.fill();
            } else {
                ctx.moveTo(px, y);
                ctx.lineTo(px + (slant || 0) * 3, y - 3);
                ctx.stroke();
            }
        }
        ctx.globalAlpha = 1;
    };
    switch (name) {
        case "sun":
            sun(11, 11, 4.5, 8.2);
            break;
        // the crescent: a disc cut out of the moon, so the Island's own surface shows through whatever its colour
        case "night": {
            disc(ctx, 8.5, 12, 6.5, "#fff3b0");
            bite(12.1, 9.4, 5.6);
            for (let i = 0; i < 3; i++)
                star(
                    ctx,
                    [17.8, 18.3, 4][i],
                    [4.5, 13.5, 4][i],
                    1.3 + 0.6 * (0.5 + 0.5 * Math.sin(t * TAU + i * 2)),
                    "#fff7c2",
                );
            break;
        }
        case "nightclouds":
            disc(ctx, 13.4, 8.4, 3.6, "#fff3b0");
            bite(15.4, 6.8, 3.1);
            puff(8.8 + 0.4 * Math.sin(t * Math.PI), 15.5, 4.2, "#c9cfd6");
            break;
        case "clouds":
            sun(14, 8, 3, 5.5);
            puff(8.8 + 0.4 * Math.sin(t * Math.PI), 15.5, 4.2, "#c9cfd6");
            break;
        case "fog": {
            // four soft wisps, each in two pieces, drifting a little against each other
            ctx.strokeStyle = "#dfe3e6";
            ctx.lineWidth = LW;
            const rows = [
                [3.6, 18.4, 18.4, 18.4],
                [3.1, 7.8, 10.3, 18.9],
                [4.2, 18.9, 18.9, 18.9],
                [3.1, 12, 14.5, 17.6],
            ];
            rows.forEach((r, i) => {
                const dx = 0.6 * Math.sin(t * Math.PI + i * 1.7),
                    y = 5 + i * 4;
                ctx.beginPath();
                ctx.moveTo(r[0] + dx, y);
                ctx.lineTo(r[1] + dx, y);
                ctx.moveTo(r[2] + dx, y);
                ctx.lineTo(r[3] + dx, y);
                ctx.stroke();
            });
            break;
        }
        // (the drops first: they come out from under the cloud)
        case "rain":
            drops(3, 1, "#7fc4ff");
            puff(11, 8, 5.6, "#c9cfd6");
            break;
        case "heavy":
            drops(5, 1.5, "#7fc4ff");
            puff(11, 8, 5.6, "#9aa5b1");
            break;
        case "freezing":
            drops(2, 1, "#bfe9ff");
            puff(11, 8, 5.6, "#c9cfd6");
            flake(ctx, 16.5, 16.5, 2.8, (t * Math.PI) / 2);
            break;
        case "snow":
            for (let i = 0; i < 3; i++) {
                const y = fall(i, 0.5, 5, 17, 10);
                flake(ctx, [5.5, 11, 16.5][i], y, 2.6, i);
            }
            ctx.globalAlpha = 1;
            break;
        case "storm": {
            // the flash: the bolt lights and the cloud pales, twice a loop; no glow outside the box
            const on = t % 1 < 0.17;
            poly(
                ctx,
                [
                    [12, 10],
                    [7.5, 15.5],
                    [10.5, 15.5],
                    [8.5, 20],
                    [15, 13.5],
                    [12, 13.5],
                    [14, 10],
                ],
                "#ffe23d",
            );
            if (!on)
                poly(
                    ctx,
                    [
                        [12, 10],
                        [7.5, 15.5],
                        [10.5, 15.5],
                        [8.5, 20],
                        [15, 13.5],
                        [12, 13.5],
                        [14, 10],
                    ],
                    "rgba(0,0,0,0.45)",
                );
            puff(11, 8, 5.6, on ? "#9aa5b1" : "#6b7785");
            break;
        }
        case "hail": {
            for (let i = 0; i < 3; i++) disc(ctx, 7 + i * 4, fall(i, 1, 10, 19), 1.4, "#f4fbff");
            ctx.globalAlpha = 1;
            puff(11, 8, 5.6, "#6b7785");
            break;
        }
        case "wind":
        case "nightwind":
            // three gusts that curl at their end, swaying a little in place
            ctx.strokeStyle = "#cfe6ff";
            ctx.lineWidth = LW;
            [
                [3.6, 14, 8],
                [2.9, 17.1, 13],
                [4.5, 13, 18],
            ].forEach((g, i) => {
                const dx = 0.5 * Math.sin(t * Math.PI + i * 2.1);
                ctx.beginPath();
                ctx.moveTo(g[0] + dx, g[2]);
                ctx.lineTo(g[1] + dx, g[2]);
                ctx.arc(g[1] + dx, g[2] - 2, 2, Math.PI / 2, -Math.PI / 2, true);
                ctx.stroke();
            });
            break;
        case "windrain": {
            // a small umbrella that flips inside out and back, once a loop
            const f = 0.5 - 0.5 * Math.cos(Math.min(1, Math.max(0, Math.sin(t * Math.PI) * 4 - 1.6)) * Math.PI);
            ctx.translate(0, -1);
            drops(2, 1.5, "#7fc4ff", 0.6);
            ctx.strokeStyle = "#c9cfd6";
            ctx.lineWidth = LW;
            ctx.beginPath();
            ctx.moveTo(11, 9.5);
            ctx.lineTo(11, 17.5);
            ctx.arc(9.5, 17.5, 1.5, 0, Math.PI);
            ctx.stroke();
            ctx.fillStyle = "#ff4d6d";
            ctx.beginPath();
            // inside out: the rim rises as the middle drops, the cup keeps its depth and stays on the handle
            ctx.moveTo(2, 9.5 - 6 * f);
            ctx.quadraticCurveTo(11, -1 + 16.5 * f, 20, 9.5 - 6 * f);
            ctx.closePath();
            ctx.fill();
            break;
        }
    }
    ctx.restore();
}
function flake(ctx, x, y, s, t) {
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1.5;
    for (let k = 0; k < 3; k++) {
        const a = (k * Math.PI) / 3 + t;
        ctx.beginPath();
        ctx.moveTo(x - Math.cos(a) * s, y - Math.sin(a) * s);
        ctx.lineTo(x + Math.cos(a) * s, y + Math.sin(a) * s);
        ctx.stroke();
    }
}
// his face for the line he says in the Island
// biome-ignore format: data
export const MINI_MOODS = {
    sun: "happy", night: "content", clouds: "happy", fog: "think", rain: "content", heavy: "wow", freezing: "alert",
    snow: "joy", storm: "wow", hail: "alert", wind: "wow", windrain: "alert", nightclouds: "content", nightwind: "wow",
};
// biome-ignore format: data
const LINES = {
    fr: { sun: "Grand soleil", night: "Nuit claire", clouds: "Nuageux", nightclouds: "Nuageux", fog: "Brouillard",
          rain: "Il pleut", heavy: "Grosse pluie", freezing: "Pluie verglaçante", snow: "Il neige", storm: "Orage",
          hail: "Grêle", wind: "Vent fort", nightwind: "Vent fort", windrain: "Pluie et vent" },
    en: { sun: "Sunny", night: "Clear night", clouds: "Cloudy", nightclouds: "Cloudy", fog: "Fog", rain: "Rain",
          heavy: "Heavy rain", freezing: "Freezing rain", snow: "Snow", storm: "Storm", hail: "Hail", wind: "Strong wind",
          nightwind: "Strong wind", windrain: "Wind and rain" },
};
// the line he says in the Island: the weather in a few words, in the reply language (English for one it lacks),
// then the degrees, or the wind for the wind scenes; temp undefined: the words alone
export function miniLine(scene, temp, wind, lang) {
    const words = (LINES[lang] ?? LINES.en)[scene] ?? "";
    if (SCENES[scene]?.wind) return `${words}, ${Math.round(+wind)} km/h`;
    return Number.isFinite(temp) ? `${words}, ${Math.round(temp)}°` : words;
}
// what the closed Island shows for the daemon's weather event: the scene, his line and his face; null: no scene
export function miniSign(ev, lang) {
    const scene = sceneFor(ev.code, ev.wind, ev.day);
    return scene ? { scene, line: miniLine(scene, ev.temp, ev.wind, lang), mood: MINI_MOODS[scene] } : null;
}
