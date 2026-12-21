// The chat's timeline as data: one exchange per question ({ at, ask, reply, session, tools, widgets, changes,
// stats, cmds, before }), built from the daemon's events. Plain functions that return new objects, so the QML
// bindings see each change, and node can test them (test/qml/exchanges.test.ts).

// The icon and the word a tool gives an exchange on the rail
export const TOPICS = {
    media_control: ["music_note", "music"],
    play_music: ["library_music", "music"],
    volume: ["volume_up", "volume"],
    list_windows: ["select_window", "windows"],
    focus_window: ["select_window", "windows"],
    move_window: ["select_window", "windows"],
    close_window: ["select_window", "windows"],
    screenshot: ["screenshot_monitor", "screenshot"],
    clipboard: ["content_paste", "clipboard"],
    notifications: ["notifications", "notifications"],
    list_apps: ["apps", "apps"],
    open_app: ["apps", "apps"],
    open_path: ["folder_open", "file"],
    run_shell: ["terminal", "command"],
    dms_ipc: ["dashboard", "shell"],
    system_info: ["monitor_heart", "system"],
    install_updates: ["system_update_alt", "updates"],
    read_file: ["description", "file"],
    write_file: ["edit_document", "file"],
    audio_output: ["speaker", "output"],
    wifi: ["wifi", "wi-fi"],
    bluetooth: ["bluetooth", "bluetooth"],
    screen: ["brightness_medium", "screen"],
    power_profile: ["battery_std", "power"],
    pc_power: ["power_settings_new", "power"],
    show_widget: ["widgets", "card"],
    bmo_settings: ["settings", "settings"],
    memory: ["bookmark", "memory"],
    notes: ["sticky_note_2", "notes"],
    web_search: ["travel_explore", "web"],
    web_read: ["article", "web"],
    weather: ["partly_cloudy_day", "weather"],
    agenda: ["event", "agenda"],
};

// The live card a tool's subject shows
export const WIDGET_FOR = {
    volume: "audio",
    media_control: "audio",
    audio_output: "audio",
    wifi: "network",
    bluetooth: "network",
    screen: "screen",
    power_profile: "power",
};

// The tools whose work shows on the screen itself as a row (commands, files, the access categories), never as a chip
export const SCREEN_TOOLS = [
    "run_shell",
    "dms_ipc",
    "read_file",
    "write_file",
    "system_info",
    "clipboard",
    "notifications",
    "list_windows",
    "focus_window",
    "move_window",
    "close_window",
    "screenshot",
    "notes",
];

// The icon and the word for an exchange: from the first tool it used, else its first words
export function topicOf(e) {
    const t = TOPICS[e?.tools?.[0]];
    if (t) return { icon: t[0], label: t[1] };
    const words = (e?.ask ?? "").split(/\s+/).slice(0, 3).join(" ");
    return { icon: "chat_bubble", label: words };
}

// What a reply cut short (the daemon or claude died mid-reply) shows after its words
export const INTERRUPTED = "⚠ Interrupted";

// The daemon's history (user and bmo messages) as exchanges; a reply still streaming fills the last one
export function fromHistory(ev) {
    const list = [];
    for (const m of ev.messages) {
        if (m.role === "user")
            list.push({
                at: m.at,
                ask: m.text,
                reply: "",
                session: m.session ?? "",
                tools: m.tools ?? [],
                widgets: m.widgets ?? [],
                changes: m.changes ?? [],
            });
        else if (list.length) {
            list[list.length - 1].reply = m.interrupted ? (m.text ? m.text + "\n" : "") + INTERRUPTED : m.text;
            list[list.length - 1].stats = m.stats;
            list[list.length - 1].cmds = m.cmds ?? [];
            list[list.length - 1].by = m.by ?? "";
        }
    }
    if (ev.busy && list.length) Object.assign(list[list.length - 1], { reply: ev.reply ?? "", cmds: ev.cmds ?? [] });
    return list;
}

// The exchange at i begins a new conversation (another claude session than the one before): the timeline
// leaves a gap there
export function startsConversation(exchanges, i) {
    const a = exchanges[i - 1]?.session,
        b = exchanges[i]?.session;
    return !!a && !!b && a !== b;
}

// The timeline without the exchange asked at `at`, and the one on screen after: the same exchange, or when it
// was the one deleted, the nearest (the next one, else the one before)
export function withoutExchange(exchanges, selected, at) {
    const i = exchanges.findIndex((e) => e.at === at);
    if (i < 0) return { exchanges, selected };
    const list = exchanges.slice(0, i).concat(exchanges.slice(i + 1));
    return { exchanges: list, selected: Math.min(selected > i ? selected - 1 : selected, list.length - 1) };
}

// A command of the turn changed (asked, running, done): kept on the exchange, with what it printed so far
// A card with many rows (MANY_ROWS or more, its turn over): the reply comes first, and the rows that ran on their
// own fold under one line (open: unfolded). A card's row and a real failure stay in sight. folded: how many hide
export const MANY_ROWS = 5;
export function rowsOf(cmds, live, open) {
    if (live || cmds.length < MANY_ROWS) return { first: false, rows: cmds, folded: 0 };
    const hides = (c) => !!c.auto && (!c.failed || !!c.fixed);
    return { first: true, rows: open ? cmds : cmds.filter((c) => !hides(c)), folded: cmds.filter(hides).length };
}

export function withCmd(e, cmd) {
    const list = (e.cmds ?? []).slice(),
        i = list.findIndex((c) => c.id === cmd.id);
    list[i < 0 ? list.length : i] = Object.assign({ out: "" }, i < 0 ? {} : list[i], cmd);
    return Object.assign({}, e, { cmds: list });
}

// What a running command printed, the last 20 000 characters
export function withOutput(e, id, text) {
    const list = (e.cmds ?? []).map((c) =>
        c.id === id ? Object.assign({}, c, { out: (c.out + text).slice(-20000) }) : c,
    );
    return Object.assign({}, e, { cmds: list });
}

export function withWidget(e, name) {
    return (e.widgets ?? []).includes(name) ? e : Object.assign({}, e, { widgets: (e.widgets ?? []).concat([name]) });
}

// What changed in the cards during an exchange, from its readings before to now: "Volume 47% → 30%"
export function changesOf(e, now) {
    const out = [];
    for (const w of e.widgets ?? [])
        for (const k in now[w] ?? {})
            if (e.before?.[w]?.[k] !== undefined && e.before[w][k] !== now[w][k])
                out.push(k + " " + e.before[w][k] + " → " + now[w][k]);
    return out;
}

// What you asked, oldest first, each once in a row: ↑ walks back through it like a shell
export function asked(exchanges) {
    return exchanges.map((e) => e.ask).filter((a, i, l) => a && a !== l[i - 1]);
}

// The strip's segments for the exchange on screen: icon (or a ring for the context, 0..1), value, unit, and what
// a hover tells more. The cost is the conversation's, the reply's in the hover; a model with no known price shows
// no cost, and tokens the server did not count are guesses (~).
export function statSegments(shown, exchanges) {
    const s = shown?.stats,
        ls = [...exchanges].reverse().find((e) => e.stats)?.stats;
    const k = (n) => (n >= 1000 ? (n / 1000).toFixed(1) + "k" : String(n));
    const usd = (n) => "$" + n.toFixed(n < 0.1 ? 3 : 2);
    const out = [];
    if (s) {
        out.push({ icon: "speed", value: String(s.tps), unit: "tok/s", tip: "Speed of this reply" });
        const about = s.estimated ? "~" : "";
        out.push({
            icon: "data_usage",
            value: about + k(s.in) + " / " + about + k(s.out),
            unit: "tokens",
            tip: s.estimated
                ? "Tokens read / written for this reply, guessed: the server did not count them"
                : "Tokens read / written for this reply",
        });
    }
    if (ls) {
        if (!ls.unpriced)
            out.push({
                icon: "payments",
                value: usd(ls.conv),
                unit: "",
                tip: "This conversation" + (s && !s.unpriced ? " · this reply " + usd(s.cost) : ""),
            });
        if (ls.window)
            out.push({
                ring: Math.min(1, ls.ctx / ls.window),
                value: Math.max(1, Math.round((ls.ctx / ls.window) * 100)) + "%",
                unit: "context",
                tip: k(ls.ctx) + " of " + k(ls.window) + " tokens of context used",
            });
    }
    return out;
}

const esc = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// A web link in Markdown, or a bare one (its end stops before the punctuation after it): only http and https
const WEB_LINK = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>()\]]*[^\s<>()\].,;:!?'"])/g;
// The site a link is on, without its www.
const siteOf = (url) => (url.match(/^https?:\/\/([^/?#:]+)/)?.[1] ?? url).toLowerCase().replace(/^www\./, "");

// A reply as rich text: `commands` and ```blocks``` become links that copy themselves (codes: what each copies)
export function richText(s, font) {
    const codes = [];
    const link = (code, block) => {
        codes.push(code.trim());
        const body = esc(code.trim()).replace(/\n/g, "<br>");
        return '<a href="copy:' + (codes.length - 1) + '">' + body + "</a>" + (block ? "<br>" : "");
    };
    let html = "";
    const re = /```(?:[\w+#.-]*\n)?([\s\S]*?)```|`([^`\n]+)`/g;
    let last = 0;
    for (let m = re.exec(s); m; m = re.exec(s)) {
        html +=
            prose(s.slice(last, m.index), last === 0 || s[last - 1] === "\n", font) +
            link(m[1] ?? m[2], m[1] !== undefined);
        last = re.lastIndex;
    }
    html += prose(s.slice(last), last === 0 || s[last - 1] === "\n", font);
    return { html: html, codes: codes };
}

// Text between codes as the screen draws it: escaped, then Markdown drawn (headings and **bold** in bold, *italic*,
// "- " lists as bullets) and web links shown by their title, opened on a click. atStart: it starts a line
function prose(t, atStart, font) {
    const links = [];
    t = t.replace(WEB_LINK, (_, title, url, bare) => {
        const href = esc(url ?? bare).replace(/"/g, "&quot;");
        const face = font ? "font-family:'" + String(font).replace(/['"<>]/g, "") + "'; font-size:23px; " : "";
        links.push(
            '<a href="' +
                href +
                '"><span style="' +
                face +
                'color:#8fd3ff; text-decoration:underline">' +
                esc(title ?? siteOf(bare)) +
                "</span></a>",
        );
        return "\x01" + (links.length - 1) + "\x01";
    });
    return (
        esc(t)
            .split("\n")
            .map((line, i) => {
                if (i === 0 && !atStart) return line;
                const h = line.match(/^#{1,6}\s+(.*)$/);
                if (h) return "<b>" + h[1] + "</b>";
                return line.replace(/^\s*[-*•]\s+/, "• ");
            })
            .join("<br>")
            .replace(/\*\*(\S(?:[^*\n]*?\S)?)\*\*|__(\S(?:[^_\n]*?\S)?)__/g, (_, a, b) => "<b>" + (a ?? b) + "</b>")
            .replace(/(^|[^\w*])\*(\S(?:[^*\n]*?\S)?)\*(?![\w*])/g, "$1<i>$2</i>")
            // the links back in place of their marks (odd pieces)
            .split("\x01")
            .map((p, i) => (i % 2 ? links[Number(p)] : p))
            .join("")
    );
}

// The "Sources:" line at the end of a reply (its links on it, or listed under it): its links as chips, one per page,
// and the text before it; null without one
export function sourcesOf(s) {
    const m = s.match(
        /(^|\n)[ \t]*[*_]{0,2}[ \t]*Sources?[ \t]*:?[ \t]*[*_]{0,2}[ \t]*:?([^\n]*(?:\n[ \t]*(?:[-*•][ \t]*)?(?:\[[^\]\n]*\]\(https?:|https?:)[^\n]*)*)\s*$/i,
    );
    if (!m) return null;
    const items = [];
    // exec, not matchAll, and not a copy through .source: Qt's JS engine has neither right ("\/" comes back "\\/")
    const re = WEB_LINK;
    re.lastIndex = 0;
    for (let l = re.exec(m[2]); l; l = re.exec(m[2])) {
        const url = l[2] ?? l[3];
        if (!items.some((i) => i.url === url)) items.push({ title: l[1] ?? siteOf(url), site: siteOf(url), url: url });
    }
    return items.length ? { text: s.slice(0, m.index), items: items } : null;
}

// A number as BMO writes it ("1241 Mo", "9,8", "1,241", "72%"), or NaN: a comma before three digits groups
// thousands, before fewer it is a decimal point
function numberIn(t) {
    const m = String(t)
        .replace(/\s/g, "")
        .match(/(-?\d{1,3}(?:,\d{3})+(?:\.\d+)?)(?!\d)|-?\d+(?:[.,]\d+)?/);
    return !m ? NaN : m[1] ? Number(m[1].replace(/,/g, "")) : Number(m[0].replace(",", "."));
}

// The power of 1024 a size unit stands for (kB 1, MiB 2, Go 3, 1.2T 4), or -1 without one: "1.2 GB" beats "926 MB"
function unitPower(t) {
    const u = String(t).match(/\d\s*([kmgt])(?:i?[bo])?(?![a-z])/i);
    return u ? " kmgt".indexOf(u[1].toLowerCase()) : -1;
}
const sized = (t, p) => numberIn(t) * 1024 ** Math.max(0, p);

// Markdown marks the screen does not draw inside a chart or a table: `code`, **bold**
const plain = (t) => t.replace(/\*\*|__|`/g, "").trim();

// The lines of a ```bars or ```gauge block: an optional "# title", then "label: value" (or "label | value"), as
// item(label, value) reads them; the lines it cannot read stay as text
function readItems(body, item) {
    const out = { title: "", items: [], rest: [] };
    for (const raw of body.split("\n")) {
        const line = raw.trim().replace(/^[-*•]\s+/, "");
        if (!line) continue;
        const m = line.match(/^(.+?)\s*[:|]\s*(.+)$/);
        const it = !line.startsWith("#") && m && item(plain(m[1]), plain(m[2]));
        if (line.startsWith("#")) out.title = plain(line.replace(/^#+/, ""));
        else if (it) out.items.push(it);
        else out.rest.push(line);
    }
    return out;
}

// A bar: its value as a size, so units can mix
function bar(label, text) {
    const value = sized(text, unitPower(text));
    return Number.isNaN(value) ? null : { label: label, text: text, value: value };
}

// A gauge: "used/max unit" (a unit on one side counts for both) or "72%"
function gauge(label, text) {
    const [a, b] = text.split("/");
    const pa = unitPower(a),
        pb = b === undefined ? -1 : unitPower(b);
    const used = sized(a, pa < 0 ? pb : pa);
    const max = b !== undefined ? sized(b, pb < 0 ? pa : pb) : /%/.test(text) ? 100 : NaN;
    if (Number.isNaN(used) || !(max > 0)) return null;
    return { label: label, text: text, share: Math.max(0, Math.min(1, used / max)) };
}

const cells = (line) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map(plain);

// A markdown pipe table starting at lines[i] (a header, then a |---| rule), with how many lines it took
function tableAt(lines, i) {
    if (!/^\s*\|/.test(lines[i] ?? "") || !/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1] ?? ""))
        return null;
    const head = cells(lines[i]);
    const align = cells(lines[i + 1]).map((c) => (/^:-+:$/.test(c) ? "center" : /-:$/.test(c) ? "right" : "left"));
    const rows = [];
    let j = i + 2;
    for (; j < lines.length && /^\s*\|/.test(lines[j]); j++) rows.push(cells(lines[j]));
    // numbers line up on the right when nothing says otherwise
    head.forEach((_, c) => {
        if (
            align[c] === "left" &&
            rows.length &&
            rows.every(
                (r) => r[c] === undefined || r[c] === "" || (!Number.isNaN(numberIn(r[c])) && /^[-\d\s.,%]/.test(r[c])),
            )
        )
            align[c] = "right";
    });
    return { block: { kind: "table", head: head, align: align, rows: rows }, used: j - i };
}

// A reply cut into what the screen shows: text, tables, bar charts (```bars, at most 8 bars) and gauges
// (```gauge). While it streams, a block still coming in shows its whole lines, and a fence just opening waits.
// A block with nothing to draw stays as text.
export function blocks(s, streaming) {
    const out = [];
    const sources = sourcesOf(s);
    if (sources) s = sources.text;
    const pushText = (t) => {
        if (!t) return;
        const lines = t.split("\n");
        let buf = [];
        const flush = () => {
            if (buf.join("\n").trim()) out.push({ kind: "text", text: buf.join("\n").replace(/^\n+|\n+$/g, "") });
            buf = [];
        };
        for (let i = 0; i < lines.length; i++) {
            const tb = tableAt(lines, i);
            if (tb) {
                flush();
                out.push(tb.block);
                i += tb.used - 1;
            } else buf.push(lines[i]);
        }
        flush();
    };
    if (streaming && (s.match(/```/g) ?? []).length % 2) s = s.replace(/\n?```[\w+#.-]*$/, "");
    const re = /```(bars|gauge)[^\n]*\n([\s\S]*?)(```|$)/g;
    let last = 0;
    for (let m = re.exec(s); m; m = re.exec(s)) {
        pushText(s.slice(last, m.index));
        // still coming in: only its whole lines, and nothing until one reads
        const open = streaming && !m[3];
        const data = readItems(open ? m[2].slice(0, m[2].lastIndexOf("\n") + 1) : m[2], m[1] === "bars" ? bar : gauge);
        if (data.items.length)
            out.push({ kind: m[1], title: data.title, items: m[1] === "bars" ? data.items.slice(0, 8) : data.items });
        if (data.items.length) pushText(data.rest.join("\n"));
        else if (!open) pushText((data.title ? ["# " + data.title] : []).concat(data.rest).join("\n"));
        last = re.lastIndex;
    }
    pushText(s.slice(last));
    if (sources) out.push({ kind: "sources", items: sources.items });
    return out.length ? out : [{ kind: "text", text: s }];
}
