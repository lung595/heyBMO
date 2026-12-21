// The briefs the plugin starts by itself (BriefTriggers.qml): the first unlock of the day after the preset's hour,
// and a time on its days. The daemon sleeps when idle, so this runs in the plugin. ran remembers the day each one
// last ran ({ [id]: { unlock, at } }, "YYYY-MM-DD"), so each comes once a day.

// a time this late after its minute still runs (a PC that woke a little late); later, it waits for the next day
const LATE_MS = 10 * 60000;

const dayOf = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
// "07:30" on the day of d
function at(d, hhmm) {
    const [h, m] = String(hhmm).split(":").map(Number);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).getTime();
}

// The brief to start now and by which trigger ({ brief, kind: "unlock" | "at" }), or null. why: "unlock" (the
// session was just unlocked) or "tick" (the clock); quiet: { dnd, fullscreen }, either skips it without counting it
export function due(briefs, why, now, ran, quiet) {
    if (!Array.isArray(briefs) || quiet?.dnd || quiet?.fullscreen) return null;
    const today = dayOf(now);
    const weekday = now.getDay() || 7;
    for (const b of briefs) {
        const last = ran?.[b?.id] ?? {};
        if (why === "unlock" && b?.unlock?.on && last.unlock !== today && now.getTime() >= at(now, b.unlock.after))
            return { brief: b, kind: "unlock" };
        if (why === "tick" && b?.at?.on && last.at !== today && (b.at.days ?? []).includes(weekday)) {
            const late = now.getTime() - at(now, b.at.time);
            if (late >= 0 && late < LATE_MS) return { brief: b, kind: "at" };
        }
    }
    return null;
}

// ran once hit started today
export function ranAfter(ran, hit, now) {
    const id = hit.brief.id;
    return Object.assign({}, ran, { [id]: Object.assign({}, ran?.[id], { [hit.kind]: dayOf(now) }) });
}
