// Settings › Local AI's words and filters, from the daemon's local state (shared/protocol.ts LocalState): sizes, the
// engine's line, each model's facts on this PC (measured or estimated), the catalogue's filters, the download's speed
// and the memory setting's note. Pure, so node tests it (test/qml/local.test.ts).

import { words } from "./search.mjs";

export const BACKENDS = { "cuda-13": "CUDA 13", "cuda-12": "CUDA 12", vulkan: "Vulkan", cpu: "the processor" };

// "7.2 GB", "873 MB"
export function size(bytes) {
    if (!(bytes > 0)) return "0 MB";
    if (bytes >= 1e12) return `${(bytes / 1e12).toFixed(1)} TB`;
    return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}
export const sizeMiB = (mib) => size(mib * 2 ** 20);

// "RTX 5080 16 GB", "Intel GPU (shared memory)", "the processor"
export function gpuName(hw) {
    if (!hw?.gpu) return "the processor";
    const name = hw.gpu.replace(/^NVIDIA GeForce /, "");
    return hw.shared ? `${name} (shared memory)` : `${name} ${Math.round(hw.vramMiB / 1024)} GB`;
}

// the installed engine's line: "CUDA 13 · RTX 5080 16 GB · 873 MB"
export function engineLine(st) {
    if (!st?.engine) return "";
    return [BACKENDS[st.engine.backend] ?? st.engine.backend, gpuName(st.hardware), size(st.disk?.engine ?? 0)].join(
        " · ",
    );
}

// what BMO knows of this PC and the builds it tries
export function pcLine(st) {
    const hw = st?.hardware;
    if (!hw) return "";
    const parts = [gpuName(hw), `${Math.round(hw.ramMiB / 1024)} GB RAM`, `${hw.cores} cores`];
    if (hw.gbs) parts.push(`${hw.gbs} GB/s`);
    const order = (hw.backends ?? []).map((b) => BACKENDS[b] ?? b).join(", ");
    return `This PC: ${parts.join(" · ")}. Builds tried in this order: ${order}. The first one that sees the card stays.`;
}

const where = (hw) =>
    hw?.device === "cuda" || hw?.device === "gpu" ? "of VRAM" : hw?.device === "shared" ? "of shared memory" : "of RAM";
// "8.1 GB of VRAM"
export const memory = (p, hw) => `${sizeMiB(p.needMiB)} ${where(hw)}`;
export const seconds = (ms) => (ms < 10000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 1000)} s`);
// estimated numbers say so
const est = (p, s) => (p.measured ? s : `≈ ${s}`);
export const tps = (p) => est(p, `${Math.round(p.tps)} /s`);
export const cold = (p) => est(p, seconds(p.coldMs));
export const dots = (n) => "●".repeat(n) + "○".repeat(5 - n);

// a model's line in the catalogue
export function facts(p, hw) {
    return [
        `Tools ${p.tools}/16`,
        `French ${dots(p.french)}`,
        `first word ${cold(p)} cold`,
        tps(p),
        memory(p, hw),
        p.vision ? "vision" : "",
    ]
        .filter((s) => s)
        .join(" · ");
}

// why a model does not suit this PC, in words ('' when it does)
export function why(p, hw) {
    if (p.why === "memory")
        return `Too big for this PC: it needs ${memory(p, hw)}, ${sizeMiB(hw?.budgetMiB ?? 0)} can go to a model.`;
    if (p.why === "slow")
        return `Slow on this PC: ${tps(p)} words a second, ${cold(p)} before the first word with nothing loaded.`;
    return "";
}

// The catalogue's filters (Fits this PC, Tools, Vision, Good French, Fast), its size: all, s (up to 3 GB), m (3 to
// 7), l (over 7), and the words typed in its search, each found in the name (folded as the settings' search folds)
export function filter(picks, on, bucket, query = "") {
    const gb = (p) => p.bytes / 1e9;
    const typed = words(query).map((w) => w.t);
    const named = (p) => {
        const name = words(p.name ?? "")
            .map((w) => w.t)
            .join(" ");
        return typed.every((t) => name.includes(t));
    };
    return (picks ?? []).filter(
        (p) =>
            named(p) &&
            (!on.includes("fits") || p.fits) &&
            (!on.includes("tools") || p.tools >= 12) &&
            (!on.includes("vision") || p.vision) &&
            (!on.includes("french") || p.french >= 4) &&
            (!on.includes("fast") || (p.tps >= 30 && p.coldMs <= 1000)) &&
            (bucket === "s"
                ? gb(p) <= 3
                : bucket === "m"
                  ? gb(p) > 3 && gb(p) <= 7
                  : bucket === "l"
                    ? gb(p) > 7
                    : true),
    );
}

// the line in place of an empty list: the words typed, and the filters when they also narrow it
export function noMatch(query, on, bucket) {
    const filtered = on.length > 0 || bucket !== "all";
    if (!query.trim()) return "No model matches these filters.";
    return `No model matches "${query.trim()}"${filtered ? " with these filters" : ""}.`;
}

// a model of the catalogue against what is on disk and in use: use (the brain's now), have (installed), get, pulling
export function stateOf(p, st, inUse) {
    if (st?.job?.kind === "pull" && st.job.ref === p.ref) return "pulling";
    if (inUse === p.id) return "use";
    return (st?.models ?? []).some((m) => m.id === p.id && m.complete) ? "have" : "get";
}

// The download's line: "2.1 of 6.6 GB · 96 MB/s · 47 s left". last: the sample before ({done, at}), to time it
export function jobLine(job, last, now) {
    if (!job) return "";
    if (job.kind === "check") return "Measuring its speed on this PC: a few seconds";
    if (!job.total) return "Starting…";
    const parts = [`${size(job.done).replace(/ GB$/, "")} of ${size(job.total)}`];
    const rate = last && now > last.at && job.done > last.done ? ((job.done - last.done) / (now - last.at)) * 1000 : 0;
    if (rate > 0)
        parts.push(`${Math.round(rate / 1e6)} MB/s`, `${seconds(((job.total - job.done) / rate) * 1000)} left`);
    return parts.join(" · ");
}

// Settings › Local AI › Memory: what the choice does, with the model in use
export function memoryNote(keep, idleMin, name, mem) {
    const m = name || "The model";
    if (keep === "always")
        return `${m} stays loaded (${mem}) while BMO runs, Island open or not: every reply starts at once, but games and other apps have less memory.`;
    if (keep === "onUse")
        return `${m} leaves the memory ${idleMin} minute${idleMin > 1 ? "s" : ""} after BMO's last reply. The next message waits a few seconds more while it loads.`;
    return `${m} loads as the Island opens and reads BMO's prompt, so his first word comes quickly. It leaves the memory when the Island closes: games and BMO's voice get it back.`;
}

// the catalogue's source: "Catalogue of 2026-12-14, from GitHub"
export function catalogueLine(c) {
    if (!c) return "";
    return `Catalogue of ${c.date}, ${c.source === "online" ? "from heyBMO on GitHub" : "the copy BMO came with"}.`;
}
