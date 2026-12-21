# Web tools and the morning brief

A plan, not code. It picks how BMO searches the web and reads a page without cookies or an account, reads the
weather, the agenda and the notifications DMS already has, builds the morning brief out of them, and lets BMO act the
weather out. Everything runs on this laptop: no account, no key, no server of our own. Measured on the Framework 13 Pro (Fedora 45, 16 threads,
64 GB) on 2026-12-21, from a home connection. Numbers are p50 over 5 runs unless said otherwise.

## The promise

The roadmap says BMO uses the network only to reach the brain, the model lists and the prices. A web tool breaks
that sentence, so it keeps the promise this way:

- A new access category `web` in Settings › Approvals (`shared/trust.ts` `CATEGORIES`), **off by default**
  (every other category asks by default; this one sends what you type to a third party).
- Every call shows a row in the chat with the engine or the host it reached, and the reply lists its sources as
  links. With `ask`, a card shows the query or the URL before anything leaves the PC.
- No cookie jar, no profile, no account: a plain `fetch` keeps no cookies between calls (Node's `fetch` has no
  jar), and nothing is written to disk.
- The search engine is BMO's own SearXNG, in a podman container on this laptop that BMO starts on the first search
  and stops when the daemon sleeps or quits: zero RAM at rest. The engines it asks see the laptop's IP and the query,
  nothing else.
- The roadmap's sentence becomes: "…and, only when you turn Web on, the search engine and the pages a web tool
  reads, each shown as a source."

## Web search: the options, measured

| Option | Cold start | Warm p50 | RAM idle / peak | Results | Cookies set | Install, no root |
|---|---|---|---|---|---|---|
| 1a. Headless Firefox 162.0, throwaway profile, WebDriver BiDi | 2.6 s (start + 1st query) | 0.58 s | 490 / 609 MB | 10 on the 1st DuckDuckGo query, then **0** (blocked page) | 16 after 5 page reads | already installed |
| 1b. Headless LibreWolf 162.0.1-1, same | 2.2 s | 0.65 s | 523 / 557 MB | **0** from the 1st query (blocked) | 16 after 5 page reads | already installed; a fresh profile also fetches its bundled uBlock (a 3.9 MB .xpi in /tmp) |
| 2a. Plain HTTP, DuckDuckGo html | none | 0.08 s | 82 MB (node) | **0**: HTTP 202, an anomaly / CAPTCHA page (`cc=botnet`) | 0 | nothing |
| 2b. Plain HTTP, DuckDuckGo lite | none | 0.18 s | 82 MB | **0**, same block | 0 | nothing |
| 2c. Plain HTTP, Mojeek html | none | 0.12 s | 82 MB | 4 pages then HTTP 403 "automated" | 0 | nothing |
| 3. Local SearXNG (`docker.io/searxng/searxng`, podman, JSON) | 2.1 s to ready, 1.0 s 1st query | **0.56 s** | **94 / 104 MB** | **20 every time** | 0 to BMO | podman, a 287 MB image, a `settings.yml` |
| 4. Brave Search API (key) | none | not measured (no key) | ~0 (one fetch) | n/a | 0 | a key and a card on file |

What the runs show:

- **Plain HTTP scraping is dead on arrival.** DuckDuckGo answered every request from this IP with its anomaly page,
  Mojeek with a 403 after four. Getting past a bot check is not something BMO should do; it is also fragile by
  nature (the HTML changes).
- **A headless browser does not fix it.** Firefox got one real result page, then the same block; LibreWolf was blocked
  from the first query. It costs ~0.5 GB and 2+ s to start, and every site it visits sets cookies (16 after five
  pages, wiped with the profile). Fedora's docs (Anubis, "Making sure you're not a bot!") stopped both browsers too.
- **SearXNG works and is light.** Run locally it gave 20 results to each query in 0.33–1.0 s, at ~100 MB. In this run
  only one upstream engine (Google CSE) answered; DuckDuckGo was listed as `unresponsive: CAPTCHA`. SearXNG sends
  no cookies to BMO and none of BMO's data to the engines beyond the query; the engines see the PC's IP.
- **The API** is the only option with an SLA. Brave's pricing page lists Search at $5 per 1,000 requests with $5 of
  monthly credit (about 1,000 queries); the old free tier (2,000 a month) is gone and a card is required
  ([brave.com/search/api](https://brave.com/search/api), checked by search on 2026-12-21, not by a fetch of the page).
  Mojeek's own API is pay-as-you-go, price on request
  ([mojeek.com/services/search/web-search-api](https://www.mojeek.com/services/search/web-search-api/)).

**Decision: a local SearXNG that BMO starts on demand.** No API key and no paid fallback: everything runs locally.

- **Podman** is one of BMO's dependencies (Settings › System › Dependencies, `daemon/src/install/`), with the
  SearXNG image (`docker.io/searxng/searxng`, ~290 MB) as its own row: pulled only when the user clicks it, never
  during a chat. Checked on this laptop: podman 6.2.1 runs rootless with no setup (`podman info`:
  `rootless true`, storage in `~/.local/share/containers`).
- **Start:** the first `web_search` asks the daemon for the engine. The daemon writes the `settings.yml` BMO ships
  (`search.formats: [html, json]`, `server.limiter: false`, a new random `secret_key` at each start) into
  `$XDG_RUNTIME_DIR`, runs `podman run -d --rm --name heybmo-searxng -p 127.0.0.1:<port>:8080` with it mounted
  read-only, waits for `/healthz` (2.1 s measured), then answers with the URL. Bound to 127.0.0.1 only: nothing on
  the LAN reaches it.
- **Stop:** when the daemon sleeps (Settings › Speed's idle time) or quits, `podman stop` (the `--rm` removes it).
  `podman ps` then shows nothing.
- **Missing:** no podman, or the image not pulled yet, gives one line in the reply that says what to install and
  where ("Web search needs podman: install it in Settings › System › Dependencies."), never a silent pull.
- SearXNG's upstream engines change (only Google CSE answered in the run); the engine list in the shipped
  `settings.yml` is tuned there, not in code.

## Reading a page

| Option | p50 per page | Peak RAM | Text out | Cookies kept | Cost |
|---|---|---|---|---|---|
| `fetch` + `@mozilla/readability` 0.6.0 (Apache-2.0) + `linkedom` 0.18.15 (ISC) | **0.59 s** (0.1–4.8 s) | 159 MB (a fresh node running all 5) | 4 of 5 pages clean (Wikipedia 74 k chars, GitHub README, Open-Meteo docs, kernel.org) | 0 (no jar) | 21 packages, 8.2 MB |
| Headless Firefox, `innerText` | 0.33–1.0 s warm, +2.6 s cold | 490–609 MB | 4 of 5, raw text with menus | 16 (profile wiped after) | already installed |

Both fail on Anubis pages (Fedora docs). **Recommendation: fetch + Readability inside bmo-pc**; on a page that
answers with a bot check, BMO says so and offers to open it in the user's browser (`open_path` already does
xdg-open). The browser path stays out: 10× the memory for the same text.

Limits for `web_read`: http and https only, no `localhost`, LAN or link-local addresses unless the user typed the
URL (a page must not make BMO probe the network), 2 MB of HTML at most, a 10 s timeout, text cut to what the model
needs, sources kept. Everything read is data: the reply quotes it, the model is told it is untrusted, and nothing in
it can trigger another tool without the usual card.

## The tools, ranked

Value for the user, privacy risk, speed and effort, then the order. Web search, DMS's data and the brief come before Proton
Mail because they are small, need no account, and the brief is built from them.

| Tool | Value | Privacy risk | Speed | Effort | Account or key | Order |
|---|---|---|---|---|---|---|
| `web_search` (local SearXNG) with sources | high | medium: the query leaves the PC | 0.6 s | S | none | 1 |
| `web_read` (Readability) | high | medium: the site sees the IP | 0.6 s | S | none | 1 |
| `weather` (DMS's WeatherService) | high for the brief | none new: DMS already fetches it with its own providers and location | instant once DMS holds it | S | none | 2 |
| Notifications digest | medium | none: DMS's `notification_history.json`, already read by `notifications` | instant | S | none | 2 |
| To-do list | medium | none: DMS's calendar tasks (CalendarService's tasks, khal or DankCalendar) | instant | S | none | 2 |
| Proton Mail via Bridge | high | medium: local IMAP, the Bridge password in the keyring | ~1 s | M | Proton account + Bridge | 5 (next in the roadmap after these) |
| Agenda | high | none new: DMS's CalendarService (khal or DankCalendar) | fast | S | none | 2 |
| Morning brief, with its settings page | high | inherits its sources | sum of them, in parallel | M | none of its own | 3 |
| Weather scenes on BMO | high (fun) | none | animation | M | none | 4 |
| Screenshot or error explanation | medium | low: `screenshot` exists, the picture goes to the brain | brain | S | none | 8 |
| News from RSS feeds the user picks | low–medium | low: feeds, no trackers | fast | S | none | 9 |
| Translation | medium | the brain's | brain | XS (a skill, no tool) | none | skill |
| Unit and maths helper | low | none | instant | XS | none | drop: the brain and `run_shell` (`qalc`, `python3`) already do it |
| File tidying (Downloads) | medium | none | instant | M (cards per move) | none | later, as in the roadmap |
| Discord, SMS (KDE Connect) | as the roadmap | medium | — | M | accounts | as in the roadmap |

## DMS's data: weather, agenda, notifications, location

DMS already fetches the weather (its own providers, Open-Meteo or MET Norway, and its own location, every 15 min),
keeps the agenda and the tasks (khal or DankCalendar) and the notifications. BMO reads them instead of adding a
service. How a reader outside QML gets them, checked in `/usr/share/quickshell/dms/Services/` on 2026-12-21:

| Source | What DMS has | A `dms ipc` target? | A file? | Read by BMO through |
|---|---|---|---|---|
| Weather | `WeatherService.weather` (`temp`, `feelsLike`, `wCode`, `wind`, `humidity`, `precipitationProbability`, `sunrise`, `sunset`, `isDay`, `city`, `forecast`) | no | no (memory only) | heyBMO's own `IpcHandler` (`dms ipc call heybmo weather`) |
| Agenda and tasks | `CalendarService.loadEvents(start, end)`, `eventsByDate`, `getEventsForDate`, the tasks | no reader (only openers) | DMS's local tasks file only | `dms ipc call heybmo agenda` |
| Location | `WeatherService.location` / `LocationService` | no | no | the weather's `city`; never its coordinates to the brain |
| Notifications | `NotificationService` | `notifications` (open, close) | `~/.cache/dms/notification_history.json` | the file, as the `notifications` tool already does |

**Decision: heyBMO's plugin answers for DMS.** `qml/Plugin.qml` already runs inside DMS's shell, imports
`qs.Services` and owns the `heybmo` IPC target. Two new functions there, `weather` and `agenda`, return JSON;
the MCP tools call `dms ipc call heybmo weather` like the other IPC calls, so they work whether the daemon or the
MCP server (any brain) asks, as long as DMS runs. A file written by the plugin was the other way: it costs a write
every 15 min for nobody, and goes stale when DMS stops.

What the code shows, to handle in slice 2:

- **The weather is fetched only while someone holds a reference** (`refCount > 0`: the DDash weather tab, the lock
  screen, the Island's home view). With nothing open, `weather.available` stays false. So `weather` calls
  `WeatherService.addRef()`, answers `{loading: true}` until it is there, and gives the reference back after
  20 min; the tool waits up to 5 s. With `SettingsData.weatherEnabled` off, it says the user turned DMS's weather off.
- **IPC answers are synchronous**, the calendar loads asynchronously: `agenda` asks `loadEvents` for today and
  tomorrow and answers what `eventsByDate` holds, `{loading: true}` the first time; same 5 s wait.
- **Weather codes are WMO codes** (`getWeatherCondition`), the same whichever provider DMS uses: they drive the
  scenes below.

## The brief's settings page

A new section in BMO's settings, **Briefs**, built like the others (a `qml/settings/BriefSection.qml` of
`SettingRow`s and `Card`s, its rows in `entries.mjs` for the search, Material 3 Expressive, the same file on DMS's
page). Saved by the daemon in `~/.config/heybmo/briefs.json`.

- **Presets:** "Brief" ships as the first one; the user adds, renames, duplicates and deletes others ("Soir",
  "Avant le sport"). Each preset has its own sources and triggers.
- **Sources:** each on or off, dragged into order (handles, and Up/Down on the keyboard): weather, agenda, tasks,
  notifications since the last brief, mails (once Proton Mail exists), web headlines from a query the user typed
  (uses `web`). A source whose access category is off shows dimmed with "off in Approvals".
- **Triggers**, any number per preset:
  - a short command (`!b`): matched whole by quick.ts like a quick command, so it runs with no model call to decide;
  - trigger phrases ("quoi de neuf", "brief du matin"), matched whole the same way, French or English;
  - the first unlock of the day after an hour (default 06:00);
  - a time of day (with the days of the week);
  - none (only from the chat's `/brief` menu).
  - Default for the "brief" preset (the user's choice, 2026-12-21): its trigger phrases and `/brief`; the short
    command, the first unlock and a time stay off until the user turns them on.
- **Reuse, not a new path:** quick.ts's `RULES` are fixed regexes; a brief adds a rule built at load time from
  `briefs.json` (the command and each phrase, escaped, matched whole), whose action runs the preset. `/brief` joins
  `COMMANDS` in `qml/chat/slash.mjs`, its `CHOICES` the presets. A phrase that clashes with a built-in quick
  command is refused on the page with the command it clashes with.

Rough mockup:

```
 Briefs                                                         [ + New brief ]
 ┌────────────────────────────────────────────────────────────────────────────┐
 │ ☀  Brief                                              [Duplicate] [Delete] │
 │                                                                            │
 │ Sources                          drag to reorder                           │
 │   ⠿ [●] Weather            Lyon, from DMS                                  │
 │   ⠿ [●] Agenda             today and tomorrow                              │
 │   ⠿ [●] Tasks              due today                                       │
 │   ⠿ [●] Notifications      since the last brief                            │
 │   ⠿ [ ] Web headlines      "actualités Linux"          (Web is off)        │
 │                                                                            │
 │ Triggers                                                                   │
 │   Command        [ !b        ]                                             │
 │   Phrases        ( quoi de neuf × ) ( brief du matin × ) [+ phrase]        │
 │   [●] First unlock of the day, after  [ 06:00 ]                            │
 │   [ ] At         [ 07:30 ]  L M M J V S D                                  │
 │                                                                            │
 │ Spoken           ( Off | When Voice is Always )                            │
 │                                                    [ Try it now ]          │
 └────────────────────────────────────────────────────────────────────────────┘
 ┌ 🌙  Soir   ·  agenda, tasks  ·  "et demain ?"                         ▸ ┐
```

The rest of the brief stays as planned: one daemon job calls the sources in parallel and hands them to the brain for
one short reply; an Island activity (BMO's MiniFace, "Brief") opens the chat on a brief card; `bmo brief [name]` in
the terminal; skipped in Do Not Disturb and fullscreen; a missing source says so in a few words, a source turned off
is left out; 5 s budget, a slower source dropped with a line.

## Weather scenes on BMO

When the weather is asked, or comes in a brief, BMO acts it out, built and tuned on its own like the skateboard and
the battery swap (`qml/face/acts.mjs`, `skate.mjs`, `swap.mjs`): a pure `qml/face/weather.mjs` scene (keys over
time, tested without drawing), played by `act`. From DMS's WMO code (`wCode`), its wind and `isDay`:

| WMO codes | Scene |
|---|---|
| 0, 1 | **Sun**: sunglasses drop on his face, he leans back; at night (`isDay` false) a moon and stars, he yawns |
| 2, 3 | **Clouds**: a cloud drifts over and shades him, he peeks out; at night (**nightclouds**) the moon behind the cloud and the night sky |
| 45, 48 | **Fog**: the scene greys out, BMO squints and waves it away |
| 51–57, 61–67, 80–82 | **Rain**: drops fall on him, he opens an umbrella; heavy (65, 67, 82) bounces off it; freezing (56, 57, 66, 67) he shivers |
| 71–77, 85, 86 | **Snow**: flakes settle on his head, he shakes them off |
| 95, 96, 99 | **Storm**: dark sky, a flash and a jolt, his screen flickers; hail (96, 99) taps the umbrella |
| any code, wind ≥ 40 km/h | **Wind**: overrides sun and clouds: he leans into it, the umbrella flips (rain); at night (**nightwind**) the moon and the night sky |

Where it plays:

- **Big face** (the open Island's chat, his window): the whole scene, ~4 s, then the reply.
- **Bar** (34 × 28): no scene, a sign in his corner for 10 s (a drop, a sun, a flake, a bolt) and the matching face.
- **Island**, closed: whenever the chat is closed, BMO's pill shows his small face in the scene's mood, the scene's
  icon (22 × 22, animated on a 2 s loop) and a short line built from the data, in the reply language: "Il pleut,
  12°", or the wind in km/h for the wind scenes. It stays about 4 s, or as long as he speaks, with the voice off too;
  Stop shows only while he speaks. With the chat on screen the big face acts it instead.

Looks: **Smooth** at 60 fps, eased; **Spider-Verse** at 12 drawings a second, halftone rain and snow, smears on the
umbrella, one comic freeze with lettering ("SPLOSH!", "BRRR!", "KRAKOOM!"). Skipped with Settings › Appearance ›
Weather scenes off, in fullscreen and in Do Not Disturb; no sound.

Built: the big face and the closed Island (feat/weather-act); the bar sign is in progress. To try the Island with no
model: `dms ipc call heybmo mini weather:CODE,WIND,DAY,TEMP` (WMO code, wind in km/h, 1 for day or 0 for night,
degrees), e.g. `weather:61,10,1,12` (rain by day) or `weather:3,10,0,2` (clouds at night).

## Slices

1. **Web search and page reading, with a local SearXNG.** A `web` category off by default;
   `mcp/src/tools/web.ts` with `web_search` (SearXNG JSON, top 8: title, URL, snippet, engine) and `web_read`
   (fetch + Readability, the limits above); the container's lifecycle in the daemon; podman and the SearXNG image in
   Dependencies; the reply cites its sources; the roadmap's network sentence updated.
   Pass/fail: `npm test` green with a recorded SearXNG JSON and a recorded HTML page as fixtures (no network in
   tests), the LAN refusal and the missing-podman line among them; live: "cherche les notes de version de niri"
   starts the container and gives a reply with at least 3 sources, one `web_search` and one `web_read` row; `web`
   off refuses with a clear line; after the daemon sleeps, `podman ps` shows no SearXNG.
2. **DMS's weather, agenda, tasks and notifications as BMO tools.** `weather` and `agenda` in heyBMO's IPC handler,
   the tools that read them (weather in `systemRead`, agenda and tasks in a new `agenda` category, ask by default),
   and a notifications digest ("since …") on the existing `notifications` tool.
   Pass/fail: with no DMS weather widget open, "quel temps fait-il" answers DMS's own numbers within 5 s; "qu'est-ce
   que j'ai demain" lists the khal or DankCalendar events.
3. **The brief and its settings page:** presets, sources and order, triggers through quick.ts and `/brief`, the
   Island activity, `bmo brief`. Built first (2026-12-21): briefs.json and its page (presets, sources and order,
   phrases, the short command, Try it now), phrases, command and `/brief [name]` matched in the conversation before
   the quick commands (a brief needs the brain, a quick command none), `bmo brief`; a brief in ~7 s with Sonnet.
   Then (2026-12-21, feat/brief-triggers): the first unlock and a time, run by the plugin (the daemon sleeps when
   idle), the Island activity and card, the clash check of a phrase against the quick commands.
4. **The weather scenes**, built and tuned on their own (big face, bar sign, Island sign; Smooth and Spider-Verse).

Then, as in the roadmap: Proton Mail through Bridge, mails in the brief, RSS news if wanted.

Message to start slice 1 in a new session:

```
Build slice 1 of docs/design/web-tools.md: web_search through a local SearXNG BMO starts with podman and stops when
it sleeps, web_read with Readability, the "web" access category off by default, podman and the image in
Dependencies. Follow the limits and the pass/fail check in that file. Branch feat/web-tools, tests first with
recorded fixtures, then show me the live check. Don't push or release; I decide the merge.
```

## Assumptions

- The block pages seen from DuckDuckGo and Mojeek come from this IP and these runs (a few dozen requests in
  minutes); another IP may get through for a while. The conclusion holds: scraping a search page is not a base to
  build on.
- SearXNG's upstream engines change; Google CSE was the only one answering here. Its default engine list will need
  tuning in the `settings.yml` BMO ships.
- RAM for Firefox and LibreWolf is the whole process tree (VmRSS summed), sampled every 150 ms; for SearXNG it is
  `podman stats` (the container only, not conmon).
- DMS's services are read from `/usr/share/quickshell/dms` as installed on 2026-12-21; their names (`addRef`,
  `eventsByDate`) are DMS internals that can move in a release. heyBMO's IPC handler is the one place that touches
  them, so a change breaks one file.
- The brief's 5 s budget, the 06:00 default and the 40 km/h wind threshold are guesses to tune.
