# Web tools and the morning brief

A plan, not code. It picks how BMO searches the web and reads a page without cookies or an account, ranks the
next tools, and builds the morning brief out of them. Measured on the Framework 13 Pro (Fedora 45, 16 threads,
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

**Recommendation for search: SearXNG, with its URL in Settings › Web** (default `http://127.0.0.1:8888`).
BMO calls `/search?format=json` (needs `search.formats: [html, json]` in its `settings.yml`; checked in the run).
Who runs it is open (questions below): a podman container BMO starts on demand and stops when it sleeps, a
container the user keeps on the laptop, or one on the Proxmox server for every machine. A Brave key is the
optional fallback, off unless a key is set, in the keyring like the brains' keys.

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

Value for the user, privacy risk, speed and effort, then the order. The roadmap's own order (Proton Mail first) is
kept for the assistant work; web search and weather come first only because the brief and the search need them and
they are small.

| Tool | Value | Privacy risk | Speed | Effort | Account or key | Order |
|---|---|---|---|---|---|---|
| `web_search` (SearXNG) with sources | high | medium: the query leaves the PC | 0.6 s | S | none (SearXNG) / Brave key optional | 1 |
| `web_read` (Readability) | high | medium: the site sees the IP | 0.6 s | S | none | 1 |
| `weather` (Open-Meteo) | high for the brief | low: a city's coordinates, set once, never GeoIP | fast | S | none; free for non-commercial use, under 10,000 calls a day ([open-meteo.com/en/terms](https://open-meteo.com/en/terms)) | 2 |
| Notifications digest | medium | none: DMS's `notification_history.json` is already read by `notifications` | instant | S | none | 3 |
| To-do list | medium | none: a file in BMO's knowledge folder, like `prefs.md` | instant | S | none | 4 |
| Proton Mail via Bridge | high | medium: local IMAP, the Bridge password in the keyring | ~1 s | M | Proton account + Bridge | 5 (already next in the roadmap) |
| Agenda and reminders | high | low if local | fast | M | depends on the source (question below) | 6 |
| Morning brief | high | inherits its sources | sum of them, in parallel | S once the rest exists | none of its own | 7 |
| Screenshot or error explanation | medium | low: `screenshot` exists, the picture goes to the brain | brain | S | none | 8 |
| News from RSS feeds the user picks | low–medium | low: feeds, no trackers | fast | S | none | 9 |
| Translation | medium | the brain's | brain | XS (a skill, no tool) | none | skill |
| Unit and maths helper | low | none | instant | XS | none | drop: the brain and `run_shell` (`qalc`, `python3`) already do it |
| File tidying (Downloads) | medium | none | instant | M (cards per move) | none | later, as in the roadmap |
| Discord, SMS (KDE Connect) | as the roadmap | medium | — | M | accounts | as in the roadmap |

## The morning brief

A composition, not an engine: one daemon job that calls the tools above in parallel and hands the results to the
brain for one short reply.

- **Shows:** the weather (now, the day's high and low, rain), today's agenda, the important mails (unread from people,
  not lists), the reminders and timers, the to-do items due, what came in the notifications overnight; news only if
  feeds are set.
- **Appears:** as an Island live activity (BMO's MiniFace with "Morning brief", like the voice keys) that opens the
  chat on a brief card; spoken in BMO's English voice only when Settings › Voice is Always; `bmo brief` in the
  terminal prints the same card.
- **Triggers:** the first unlock of the day after a set hour (default 06:00), or asked ("brief", "quoi de neuf ce
  matin"). A setting turns the automatic one off. Skipped in Do Not Disturb and fullscreen, like the battery swap.
- **A source missing or offline:** its line says so in a few words ("Mail: Bridge isn't running") and the rest goes
  on; a source that is off in Approvals is left out silently. The whole brief has a 5 s budget; a slower source is
  dropped with a line.
- **Needs first:** weather, the notifications digest and the to-do list (all small, no account), then the agenda, then
  mail. A brief v1 with weather + reminders + notifications is worth shipping before mail and agenda exist.

## Slices

1. **Web search and page reading** (first slice, one session). A `web` category off by default; `mcp/src/tools/web.ts`
   with `web_search` (SearXNG JSON, top 8: title, URL, snippet, engine) and `web_read` (fetch + Readability, the limits
   above); Settings › Web: the SearXNG URL; the reply cites its sources; the roadmap sentence updated.
   Pass/fail: `npm test` green with a recorded SearXNG JSON and a recorded HTML page as fixtures (no network in tests);
   then live, with a SearXNG running: "cherche les notes de version de niri" gives a reply with at least 3 source
   links, the chat shows one `web_search` row and one `web_read` row, `web` off refuses with a clear line, and a
   `web_read` of `http://192.168.1.1` asked by the model is refused.
2. Weather (Open-Meteo, a city in Settings).
3. Notifications digest and the to-do list.
4. Morning brief v1 (weather, reminders, to-do, notifications), its Island activity and `bmo brief`.
5. Proton Mail through Bridge (the roadmap's next item), then mail in the brief.
6. Agenda, then agenda in the brief.
7. RSS news, if wanted.

Message to start slice 1 in a new session:

```
Build slice 1 of docs/design/web-tools.md (web_search with SearXNG and web_read with Readability, the "web"
access category off by default, Settings › Web for the SearXNG URL). Follow the limits and the pass/fail check
in that file. Work on a branch feat/web-tools, tests first with recorded fixtures, then show me the live check.
Don't push or release; I decide the merge.
```

## Assumptions

- The block pages seen from DuckDuckGo and Mojeek come from this IP and these runs (a few dozen requests in
  minutes); another IP may get through for a while. The conclusion holds: scraping a search page is not a base to
  build on.
- SearXNG's upstream engines change; Google CSE was the only one answering here. Its default engine list will need
  tuning in the `settings.yml` BMO ships.
- Brave's and Mojeek's prices come from their pages as found by a search on 2026-12-21, not from a key or a fetch.
- RAM for Firefox and LibreWolf is the whole process tree (VmRSS summed), sampled every 150 ms; for SearXNG it is
  `podman stats` (the container only, not conmon).
- The brief's 5 s budget and 06:00 default are guesses to tune.

## Questions for the user

1. Where does SearXNG run: started by BMO on the laptop when needed (podman, ~100 MB while awake), a container you
   keep running, or on the Proxmox server for every machine (NetBird)?
2. A Brave key as a fallback, or no paid API at all?
3. Which city for the weather?
4. Where does the agenda live (GNOME Calendar, Proton Calendar, a CalDAV server, nothing yet)? This decides slice 6.
5. The brief: automatic at the first unlock, or only when asked?
