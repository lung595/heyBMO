// The installer's words and sums for Settings › System › Dependencies, BMO's first run and the chat's offers, from
// the daemon's state (shared/protocol.ts InstallState): the capabilities and their sentences, the summary, each row's
// status and its way out, a failure in plain words, the first run's steps and what they start. Pure: node tests it
// (test/qml/install.test.ts).

// The seven cards, in the order the page shows them (layout A, by what BMO can do); optional: never in the summary
// nor in Install all, each row installed on its own
export const CAPS = [
    {
        id: "voice",
        name: "Voice",
        icon: "record_voice_over",
        with: "BMO says his replies aloud, in his own voice.",
        without: "He answers on his screen only. Everything else works.",
    },
    {
        id: "dictation",
        name: "Dictation",
        icon: "mic",
        with: "Hold Space and talk: BMO writes what you say. Nothing leaves this PC.",
        without: "You type. BMO cannot hear you.",
    },
    {
        id: "tools",
        name: "PC tools",
        icon: "build",
        with: "BMO joins your Wi-Fi, changes the sound, drives your player, helps with printers…",
        without: "BMO says what he cannot do, and offers the tool.",
    },
    {
        id: "music",
        name: "Music",
        icon: "library_music",
        optional: true,
        with: "BMO plays your music folder and YouTube Music when you ask. Your player, Feishin and Spotify need nothing here.",
        without: "BMO plays music in your player, Feishin or Spotify only.",
    },
    {
        id: "web",
        name: "Web search",
        icon: "travel_explore",
        optional: true,
        with: "BMO searches the web with his own search engine, run on this PC only while he is awake.",
        without: "BMO cannot search the web.",
    },
    {
        id: "local",
        name: "Local AI",
        icon: "memory",
        with: "BMO thinks on this PC, free and offline, with a model from Local AI.",
        without: "BMO needs the internet to think.",
    },
    {
        id: "core",
        name: "Basics",
        icon: "deployed_code",
        with: "What BMO runs on: Node, git, PipeWire's tools, the keyring.",
        without: "BMO does not start (Node), or keeps keys in a file (no keyring).",
    },
];

// the daemon's last InstallState: a link made later (System opened again, the search's Enter) shows it at once
let lastState = null;
export function remember(st) {
    lastState = st;
    return st;
}
export const recalled = () => lastState;

const WANTS = ["missing", "failed", "paused", "sched"];
// the row still needs something done (the daemon's plan.ts says the same)
export const wants = (r) => WANTS.includes(r.status);
// the rows a card's readiness counts: not the expressive voice (asked for on its own) unless Settings › Voice engine
// is Expressive (engine), nothing not for this PC, nothing BMO only looks for (claude), and no helper nothing still needs
export function counts(r, rows, engine) {
    return (
        (!r.big || (engine === "expressive" && r.id === "expressive")) &&
        r.status !== "na" &&
        r.kind !== "ext" &&
        !spare(r, rows, engine)
    );
}
// rows that are only there for others: the build tools (whisper.cpp), uv (the voices) and Intel's GPU runtime and
// headers (the expressive voices, which bring them when asked for: never in Install all on their own)
const HELPERS = ["build", "uv", "levelzero", "lzdev"];
// a helper whose items are all there (whisper.cpp built, the voice in its venv): missing, it misses nothing
function spare(r, rows, engine) {
    return (
        HELPERS.includes(r.id) &&
        !rows.some((o) => o.needs?.includes(r.id) && o.status !== "ok" && counts(o, rows, engine))
    );
}

// Sizes as the page writes them: 96 MB, 9.6 GB, 2.8 TB
export function size(mb) {
    if (mb >= 1e6) return trim(mb / 1e6) + " TB";
    if (mb >= 1000) return trim(mb / 1000) + " GB";
    return Math.max(1, Math.round(mb)) + " MB";
}
function trim(n) {
    return (n >= 10 ? Math.round(n) : Math.round(n * 10) / 10).toString();
}
// About how long: 15 s, about 4 min
export function about(secs) {
    if (secs < 50) return Math.max(5, Math.round(secs / 5) * 5) + " s";
    return "about " + Math.max(1, Math.round(secs / 60)) + " min";
}

// Qt's JavaScript has no flatMap
const flat = (lists) => [].concat(...lists);
const byId = (rows, id) => rows.find((r) => r.id === id);
const nameOf = (rows, id) => byId(rows, id)?.name ?? id;

// A card: its rows, ready (every counted row there), what it misses (ids), a row that needs the user, one that runs
export function capOf(rows, cap, engine) {
    const mine = rows.filter((r) => r.cap === cap);
    const counted = mine.filter((r) => counts(r, rows, engine));
    const missing = counted.filter(wants).map((r) => r.id);
    const failed = mine.some((r) => r.status === "failed");
    const running = mine.some((r) => ["running", "queued", "wait"].includes(r.status));
    const ready = counted.length > 0 && counted.every((r) => r.status === "ok");
    return {
        rows: mine,
        ready,
        missing,
        failed,
        running,
        badge: running
            ? "Installing"
            : failed
              ? "Needs you"
              : ready
                ? "Ready"
                : mine.some((r) => r.status === "paused")
                  ? "Paused"
                  : mine.some((r) => r.status === "sched")
                    ? "When you plug in"
                    : "Missing",
        sentence: sentence(cap, mine, counted),
    };
}

function sentence(cap, mine, counted) {
    const ok = (id) => byId(mine, id)?.status === "ok";
    const here = counted.filter((r) => r.status === "ok").length;
    if (cap === "voice")
        return ok("expressive")
            ? "BMO speaks with his expressive voice."
            : ok("piper")
              ? "BMO speaks with his light voice."
              : "BMO has no voice yet.";
    if (cap === "dictation")
        return (ok("whisper") && ok("wmodel")) || (ok("transcribe") && ok("cmodel"))
            ? "Hold Space and talk: BMO hears you."
            : "BMO cannot hear you yet.";
    if (cap === "tools")
        return here === counted.length
            ? "All " + here + " PC tools are here."
            : here + " of " + counted.length + " PC tools are here.";
    if (cap === "music")
        return here === counted.length
            ? "BMO can play your music folder and YouTube Music."
            : here + " of " + counted.length + " music tools are here.";
    if (cap === "web")
        return ok("podman") && ok("searxng")
            ? "BMO can search the web (turn Web on in Approvals)."
            : ok("podman")
              ? "Podman is here; the search engine is not downloaded yet."
              : "Web search needs podman and its search engine.";
    if (cap === "local")
        return ok("engine")
            ? "llama.cpp is here. Its models are in Local AI."
            : "No engine yet: BMO thinks online only.";
    return here === counted.length
        ? "Everything BMO runs on is here."
        : counted.length -
              here +
              " missing: " +
              counted
                  .filter((r) => r.status !== "ok")
                  .map((r) => r.name)
                  .join(", ") +
              ".";
}

// What a card misses, in the summary's words
function lack(cap, missing) {
    if (cap === "voice") return "his voice";
    if (cap === "dictation") return "dictation";
    if (cap === "tools") return missing.length + (missing.length === 1 ? " PC tool" : " PC tools");
    if (cap === "local") return "local AI";
    return missing.length + (missing.length === 1 ? " basic" : " basics");
}

// Root goes through the package manager BMO runs; an atomic system or one he does not know: a line to copy
export const runsRoot = (env) => !!env.manager && !env.atomic && env.manager !== "rpm-ostree";

// The summary: n of the cards ready, what is missing, and Install all (every missing row but the expressive
// voice, unless it is the engine picked): its ids, how many things, the download, the time, the password
export function summary(st, engine) {
    const caps = CAPS.filter((c) => !c.optional)
        .map((c) =>
            Object.assign(
                {
                    id: c.id,
                },
                capOf(st.rows, c.id, engine),
            ),
        )
        .filter((c) => c.rows.some((r) => counts(r, st.rows, engine)));
    const ready = caps.filter((c) => c.ready).length;
    const left = caps.filter((c) => !c.ready && c.missing.length);
    const ids = flat(left.map((c) => c.missing));
    const rows = ids.map((id) => byId(st.rows, id));
    const sys = rows.some((r) => r.kind === "sys");
    return {
        ready,
        total: caps.length,
        title: ready === caps.length ? "BMO has everything" : ready + " of " + caps.length + " ready",
        text:
            ready === caps.length
                ? "The voice you chose follows heyBMO's updates. The rest stays as you installed it."
                : left.length
                  ? "Still missing: " +
                    left.map((c) => lack(c.id, c.missing)).join(", ") +
                    ". BMO still works, and tells you when he needs one of them."
                  : "Something needs you below.",
        ids,
        things: left.length,
        dl: rows.reduce((n, r) => n + r.dl, 0),
        secs: rows.reduce((n, r) => n + r.secs, 0),
        password: sys && runsRoot(st.env),
    };
}

// The small print under Install all: 684 MB · about 1 min · password once
export function allLine(s) {
    return [size(s.dl), about(s.secs)].concat(s.password ? ["password once"] : []).join(" · ");
}

const view = (icon, tone, note, action) => ({
    icon,
    tone,
    note,
    action,
});

// A row as the page shows it: its icon, tone (ok, todo, run, err, na), the words on its right, and its button
// (install, resume, retry, again, cpu, unschedule, claude, cancel), or none
export function rowView(r, rows) {
    if (wants(r) && spare(r, rows)) return view("check", "na", "Not needed now", "");
    switch (r.status) {
        case "ok":
            return view("check_circle", "ok", "Installed", "");
        case "na":
            return view("block", "na", "Not on this PC", "");
        case "running":
            return view("downloading", "run", r.pct >= 0 ? r.pct + " %" : "Starting", "cancel");
        case "queued":
            return view("schedule", "run", "Waiting its turn", "");
        case "wait":
            return view(
                "hourglass_empty",
                "run",
                "Waits for " +
                    r.needs
                        .filter((n) => byId(rows, n)?.status !== "ok")
                        .map((n) => nameOf(rows, n))
                        .join(", "),
                "",
            );
        case "sched":
            return view("power", "todo", "Starts when you plug in", "unschedule");
        case "paused":
            return view("pause_circle", "todo", r.pct > 0 ? "Paused at " + r.pct + " %" : "Paused", "resume");
        case "failed":
            return view(
                "error",
                "err",
                "Needs you",
                ["auth", "noagent", "lock", "pkg"].includes(r.err?.kind) ? "" : rowFix(r.err),
            );
    }
    if (r.kind === "ext") return view("help", "todo", "Not found", "claude");
    return view("download", "todo", size(r.dl) + (r.secs >= 50 ? " · " + about(r.secs) : ""), "install");
}
function rowFix(e) {
    if (e?.kind === "build") return "cpu";
    if (e?.kind === "sum" || e?.kind === "sum2") return "again";
    return e?.kind === "battery" ? "schedule" : "retry";
}

// A button's words
export const ACTIONS = {
    install: "Install",
    resume: "Resume",
    retry: "Try again",
    again: "Download again",
    cpu: "Build the processor version",
    unschedule: "Not when I plug in",
    claude: "Get Claude Code",
    cancel: "Stop",
    schedule: "When I plug in",
};

// A row's failure in plain words: what happened, what changed (or not), and the line as it came for who wants it
export function rowError(r, env, rows) {
    const e = r.err;
    if (!e) return null;
    const words = {
        net: [
            "The connection dropped",
            (r.pct > 0 ? "BMO keeps the " + r.pct + " % that arrived" : "Nothing is lost") +
                ": Resume goes on from there.",
        ],
        sum: [
            "The download was not as published",
            "BMO deleted it, and installed nothing. It may have been cut on the way.",
        ],
        sum2: [
            "Twice the download was not as published",
            "BMO stops trying by himself. Try later, or on another network.",
        ],
        build: [
            "whisper.cpp did not build for your graphics card",
            "BMO can build the processor version: slower, about 2 s a sentence, and it works everywhere.",
        ],
        disk: [
            "Not enough room",
            "It needs " + size(r.disk) + ", and " + size(env?.freeMB ?? 0) + " is free. Make room, then try again.",
        ],
        offline: ["You are offline", "Nothing started. Try again once you are online."],
        battery: ["The battery is under 20 %", "Nothing started. Plug in: BMO can start by himself then."],
        needs: [
            "It waits for " + nameOf(rows ?? [], e.need ?? ""),
            "What it needs did not install. Fix that one first.",
        ],
        auth: ["The password was not given", "No system package was installed."],
        noagent: ["No password dialog can show", "See the message above."],
        lock: ["The package manager is busy", "See the message above."],
        pkg: ["A package was not found", "See the message above."],
        other: ["It did not work", "Nothing else changed. The log below says why."],
    }[e.kind] ?? ["It did not work", ""];
    return {
        title: words[0],
        body: words[1],
        raw: e.detail ?? "",
    };
}

// The root step's failure (one per batch, above the cards): its words, the line as it came, and the ways out
// (retry, others, copyName, copyCmd, check, dismiss)
export function sysWords(err, rows) {
    if (!err) return null;
    const pkgs = [...new Set(flat(err.ids.map((id) => byId(rows, id)?.pkgs ?? [])))];
    const bin = err.bin || "The package manager";
    const w = (title, body, actions, raw) => ({
        title,
        body,
        actions,
        raw: raw ?? err.detail ?? "",
    });
    switch (err.kind) {
        case "auth":
            return w(
                "You closed the password dialog",
                "No system package was installed, and nothing changed on your system. What needs no password goes on.",
                ["retry", "dismiss"],
                "",
            );
        case "noagent":
            return w(
                "No password dialog can show here",
                "BMO asks the system for your password, and nothing here can ask you. Run this in a terminal, then press Check again:",
                ["copyCmd", "check"],
                err.cmd,
            );
        case "lock":
            return w(
                "Another program is installing software",
                bin + " is busy, most often with updates. BMO tries again by himself in 30 s, once.",
                ["retry", "dismiss"],
                "",
            );
        case "pkg": {
            const others = err.others.length;
            return w(
                bin + " does not know “" + err.pkg + "”",
                "So it installed none of the " +
                    pkgs.length +
                    " packages: it is all or nothing." +
                    (others
                        ? " BMO can install the " + (others === 1 ? "other one" : others + " others") + " now."
                        : "") +
                    " For “" +
                    err.pkg +
                    "”, your system may need one more software source.",
                (others ? ["others"] : []).concat(["copyName", "copyCmd", "dismiss"]),
            );
        }
        case "net":
            return w(
                "The connection dropped",
                bin + " could not download its packages. Nothing changed on your system.",
                ["retry", "dismiss"],
            );
        case "disk":
            return w("The disk is full", bin + " needs more room for its packages. Nothing changed.", [
                "retry",
                "dismiss",
            ]);
    }
    return w(bin + " stopped", "BMO does not know why: the last lines it wrote are below.", [
        "retry",
        "copyCmd",
        "dismiss",
    ]);
}
export const SYS_ACTIONS = {
    retry: "Try again",
    others: "Install the others",
    copyName: "Copy the name",
    copyCmd: "Copy the command",
    check: "Check again",
    dismiss: "Dismiss",
};

// ── BMO's first run (layout A: he guides in the Island, a question at a time) ──

// The questions, the local AI's only with a graphics card; the list last
export function steps(st) {
    return ["voice", "dictation", "brain"].concat(st.env.vulkan || st.env.nvidia ? ["local"] : []).concat(["list"]);
}
// questions not answered yet (the Finish setup chip's count)
export function left(st) {
    const s = st.setup;
    return steps(st).filter((k) => k !== "list" && (s[k] ?? "") === "").length;
}
// the first question not answered, else the list
export function nextStep(st) {
    const s = st.setup;
    return steps(st).find((k) => k === "list" || (s[k] ?? "") === "");
}
// What BMO says on his screen at each step
export const LINES = {
    hello: ["Hi! I am BMO, from your Island!", "A few little questions first?"],
    voice: ["First, my voice!", "Do you want to hear BMO talk?"],
    dictation: ["Now my ears!", "Do you want to talk to BMO?"],
    brain: ["Who thinks for BMO?", "Pick my brain!"],
    local: ["BMO can think on this PC too!", "Free, private, and it works offline."],
    list: ["BMO made a list!", "Say yes, and I do the rest."],
    done: ["All done! BMO is ready.", "Talk to me!"],
    working: ["BMO is getting ready!", "You can talk to me while I work."],
};

// What an answer starts at once (nothing that needs the password: that waits for the list)
export function startsNow(answer, st) {
    const ids =
        {
            light: ["piper"],
            expressive: ["expressive"],
            dictation: ["wmodel"],
            local: ["engine"],
        }[answer] ?? [];
    return ids.filter((id) => {
        const r = byId(st.rows, id);
        return r && wants(r) && r.kind !== "sys";
    });
}

// What the list installs once you say yes: every answer's items still missing, the PC tools and the basics if on
export function finishIds(st) {
    const s = st.setup,
        out = [];
    const want = (id) => {
        const r = byId(st.rows, id);
        if (r && wants(r) && r.kind !== "ext" && !out.includes(id)) out.push(id);
    };
    if (s.voice === "light") want("piper");
    if (s.voice === "expressive") want("expressive");
    if (s.dictation === "yes") {
        want("whisper");
        want("wmodel");
    }
    if (s.local === "yes" || s.brain === "local") want("engine");
    if (s.tools) for (const r of st.rows) if (r.kind === "sys" && (r.cap === "tools" || r.cap === "core")) want(r.id);
    return out;
}

// The list's lines: each thing asked for and where it is (Ready, its %, waits for your password, Not now)
export function listLines(st) {
    const s = st.setup,
        rows = st.rows;
    const line = (name, ids, asked) => {
        const mine = ids.map((id) => byId(rows, id)).filter((r) => r && !(wants(r) && spare(r, rows)));
        const run = mine.find((r) => r.status === "running");
        const sysLeft = mine.some((r) => r.kind === "sys" && wants(r));
        const begun = mine.some((r) => r.status === "ok" || r.status === "paused");
        const note = !asked
            ? "Not now"
            : mine.every((r) => r.status === "ok")
              ? "Ready"
              : mine.some((r) => r.status === "failed")
                ? "Needs you"
                : run
                  ? "Started · " + Math.max(0, run.pct) + " %"
                  : mine.some((r) => r.status === "queued" || r.status === "wait")
                    ? "Waiting its turn"
                    : sysLeft
                      ? begun
                          ? "Started · the rest needs your password"
                          : "Needs your password"
                      : "To install";
        return {
            name,
            note,
            ready: note === "Ready",
        };
    };
    const out = [];
    if (s.voice === "light" || s.voice === "expressive")
        out.push(
            line(
                s.voice === "light" ? "Light voice" : "Expressive voice",
                [s.voice === "light" ? "piper" : "expressive"],
                true,
            ),
        );
    if (s.dictation) out.push(line("Dictation", ["build", "whisper", "wmodel"], s.dictation === "yes"));
    if (s.local || s.brain === "local")
        out.push(line("Local AI engine", ["engine"], s.local === "yes" || s.brain === "local"));
    return out;
}

// The PC tools line on the list: the missing packages and what BMO could not do without them
export function toolsLine(st) {
    const miss = st.rows.filter((r) => r.cap === "tools" && wants(r));
    return {
        count: miss.length,
        pkgs: flat(miss.map((r) => r.pkgs)).join(", "),
        lost: miss
            .filter((r) => r.lost)
            .map((r) => r.lost)
            .join(", "),
    };
}

// The chat's offer: its title, the sentence, the size line
export function offerWords(ev) {
    const p = ev.plan;
    const cost = [size(p.dl), about(p.secs)].concat(p.argv?.length ? ["your password once"] : []).join(", ");
    if (ev.feature === "dictation")
        return {
            icon: "mic_off",
            title: "Dictation is not installed",
            body:
                "You held Space to talk. BMO needs whisper.cpp and its model: " +
                cost +
                ". It runs on this PC, nothing is sent.",
            done: "BMO hears you now! Hold Space and talk.",
        };
    if (ev.feature === "cohere")
        return {
            icon: "hearing",
            title: "Cohere Nano is not installed",
            body:
                "You picked Cohere Nano to hear you. BMO needs transcribe.cpp and its model: " +
                cost +
                ". It runs on this PC, on the processor, nothing is sent.",
            done: "BMO hears you with Cohere Nano now! Hold Space and talk.",
        };
    if (ev.feature === "voice")
        return {
            icon: "voice_over_off",
            title: "BMO has no voice yet",
            body:
                "This reply would be said aloud. BMO needs his light voice: " +
                cost +
                ". It runs on the processor, on any PC.",
            done: "BMO can talk now! His next reply is said aloud.",
        };
    return {
        icon: "build",
        title: ev.name + ": a PC tool is missing",
        body: "BMO needed " + (p.names?.join(", ") || ev.name) + " just now. Installing it: " + cost + ".",
        done: ev.name + " is here. Ask BMO again.",
    };
}

// The plan's lines: each thing with its own size, the ones asked for checked; the expressive voice listed unchecked
// when it was not asked for and this PC can have it
export function planLines(plan, rows, asked) {
    const out = (plan?.things ?? []).map((t) =>
        Object.assign({}, t, {
            on: true,
            optional: t.big,
            // a thing of one item says what it is made of, not its name again
            parts:
                t.parts === t.name
                    ? t.ids
                          .map((id) => byId(rows, id)?.mono)
                          .filter(Boolean)
                          .join(", ")
                    : t.parts,
        }),
    );
    const x = byId(rows, "expressive");
    if (x && !asked.includes("expressive") && wants(x) && !x.na)
        out.push({
            id: "expressive",
            name: "Expressive voice",
            ids: ["expressive"],
            big: true,
            dl: x.dl,
            disk: x.disk,
            secs: x.secs,
            parts: "Moods, laughs and his recorded “Ta-da!”, on the graphics card",
            tight: false,
            on: false,
            optional: true,
        });
    return out;
}

// The plan's totals: 684 MB to download · 888 MB on the disk · 2.8 TB free · about 1 min
export function planTotals(plan) {
    return [size(plan.dl) + " to download", size(plan.disk) + " on the disk"]
        .concat(plan.freeMB ? [size(plan.freeMB) + " free"] : [])
        .concat([about(plan.secs)])
        .join(" · ");
}

// What BMO found on this PC, each with what it changes (the chips' explanation on Settings › System › Dependencies)
export function found(env) {
    const out = [
        {
            icon: "deployed_code",
            title: (env.os || "Linux") + (env.manager ? " · " + env.manager : ""),
            text: env.atomic
                ? "An atomic system: BMO runs nothing as root here. For system packages he gives you the line to copy."
                : env.manager
                  ? "Read from /etc/os-release. BMO looks for dnf, zypper, pacman and apt-get, in that order, and uses the first one found."
                  : "No package manager BMO knows. He installs what lives in your home folder, and gives you the line to copy for the rest.",
        },
        {
            icon: "memory",
            title: env.gpu || "No graphics card BMO can use",
            text: env.nvidia
                ? "NVIDIA: dictation and the local AI run on it, and the expressive voice when its memory has room."
                : env.vulkan
                  ? "Vulkan: dictation and the local AI run on it" +
                    (env.voice
                        ? ", and the expressive voice (" +
                          (env.voice === "xpu" ? "PyTorch XPU" : "ROCm") +
                          ") when you pick it."
                        : ". No graphics card PyTorch runs on: the expressive voice is not offered.")
                  : "Dictation and the local AI run on the processor, slower, with smaller models.",
        },
        {
            icon: env.onBattery ? "battery_alert" : "power",
            title: env.onBattery ? "On battery · " + (env.battery ?? "?") + " %" : "Plugged in",
            text: "On battery, big downloads and builds ask first, and can wait for the charger. Nothing starts under 20 %.",
        },
        {
            icon: env.online === false ? "wifi_off" : "wifi",
            title: env.online === false ? "Offline" : env.metered ? "Online · metered" : "Online",
            text:
                env.online === false
                    ? "What is installed keeps working; installing waits until you are back online."
                    : "On a metered connection (a phone's hotspot), big downloads ask first, as on battery.",
        },
        {
            icon: "hard_drive",
            title: size(env.freeMB ?? 0) + " free",
            text: "In BMO's folder. He keeps 2 GB free after a download: a batch that would not fit does not start.",
        },
    ];
    return out;
}

// The folder a user item lives in, under BMO's own (for Open its folder)
export const FOLDERS = {
    piper: "piper",
    expressive: "expressive",
    whisper: "whisper",
    wmodel: "models",
    engine: "llama",
    uv: "uv",
};
