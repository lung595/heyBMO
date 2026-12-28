// The daemon: a Unix socket the chats, the `heybmo` command and the MCP server's tools connect to, speaking
// JSON lines (shared/protocol.ts). It routes each message to the conversation (and its voice), the approvals or
// the dictation, sends their events to every client, and quits after a while with nothing to do.
import { spawn } from 'node:child_process';
import { statSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { createServer, type Socket } from 'node:net';
import { join } from 'node:path';
import { loadBriefs, saveBriefs } from '../../shared/briefs.ts';
import { exportChat } from '../../shared/export.ts';
import { type ServerEvent, WIDGETS, type Widget } from '../../shared/protocol.ts';
import { addInclude, check, isFn, niri, setCombo, setDefault, state as shortcutState } from '../../shared/shortcut.ts';
import { seedSkills } from '../../shared/skills.ts';
import { actEvent, weatherEvent } from './act.ts';
import { Approvals } from './approvals.ts';
import { Beat } from './beat.ts';
import { checkBriefs } from './brief.ts';
import { tryConnect } from './client.ts';
import { copyText, pasteText } from './clipboard.ts';
import { BRAIN_DIR, CACHE_DIR, DATA_DIR, IDLE_MS, SOCKET_PATH, sleepMs, TEMPO_FILE } from './config.ts';
import { Conversation } from './conversation.ts';
import { repairDeps } from './deps.ts';
import { Dictation } from './dictation.ts';
import { Dictionary } from './dictionary.ts';
import { refreshGuides, watchPlugins, watchTurnedOn } from './guides.ts';
import { loadHistory } from './history.ts';
import { ITEMS } from './install/catalog.ts';
import { power, probe } from './install/detect.ts';
import { Installer } from './install/installer.ts';
import { gpuNow, Prefill, prefilled, wantPrefill } from './install/prefill.ts';
import { readLines, writeLine } from './json-lines.ts';
import { refreshProfile } from './knowledge.ts';
import { logged } from './log.ts';
import { showNames } from './names.ts';
import { Brains } from './providers/hub.ts';
import { isProvider } from './providers/registry.ts';
import { direct, movePending, SANDS } from './quick.ts';
import { IMAGE, imageHere, MISSING_IMAGE, MISSING_PODMAN, Searxng } from './searxng.ts';
import { AUTO_FREE_MB, EXPRESSIVE, EXPRESSIVE_WORKER, expressiveEnv, machine, Speaker, voiceReady } from './speech.ts';
import { TempoCache } from './tempo-cache.ts';
import { dictationEngine, dictationReady } from './voice.ts';

const isWidget = (name: unknown): name is Widget => WIDGETS.includes(name as Widget);

const alreadyRunning = () => {
  console.error('bmo: already running');
  process.exit(0);
};

export async function serve(): Promise<void> {
  // a second daemon (two starts at once) leaves the first one its socket
  const other = await tryConnect();
  if (other) {
    other.end();
    alreadyRunning();
  }
  // the socket is claimed at once, before the slow start below, so daemons started together find each other; a
  // client waits for the start to end before its welcome
  const ready = Promise.withResolvers<void>();
  await rm(SOCKET_PATH, { force: true });
  const server = createServer(
    (c) =>
      void ready.promise.then(() => {
        if (!c.destroyed) welcome(c);
      }),
  );
  // another daemon took it in between: it is the one
  server.once('error', alreadyRunning);
  await new Promise<void>((done) => server.listen(SOCKET_PATH, done));
  server.off('error', alreadyRunning);
  console.error(`bmo listening on ${SOCKET_PATH}`);
  void repairDeps(join(import.meta.dirname, '../..'));
  // quit removes the socket only while it is still this daemon's
  const mine = statSync(SOCKET_PATH).ino;
  try {
    showNames();
  } catch (e) {
    console.error(`bmo: the process list's names: ${(e as Error).message}`);
  }
  const clients = new Set<Socket>();
  // the sockets of open chats (the Island, the window): the local AI keeps its model loaded while there is one
  const chats = new Set<Socket>();
  // what each client reads (its hello's topics): one that named none gets every event
  const reads = new WeakMap<Socket, Set<string>>();
  // what was broadcast to a client before its welcome: it follows the welcome
  const early = new Map<Socket, ServerEvent[]>();
  const broadcast = (ev: ServerEvent, except?: Socket) => {
    for (const c of clients)
      if (c !== except && (reads.get(c)?.has(ev.type) ?? true)) {
        const q = early.get(c);
        if (q) q.push(ev);
        else writeLine(c, ev);
      }
  };
  let idle: ReturnType<typeof setTimeout> | undefined;
  // Settings › General › Sleep after (0: never), as the chats say it
  let sleep = IDLE_MS;
  // an open chat, a turn going on, a download going on, an install (or one waiting for the charger) or a local model kept loaded keeps it up
  const touch = () => {
    clearTimeout(idle);
    if (!sleep) return;
    idle = setTimeout(
      () =>
        chats.size || conversation.busy || brains.local.awake() || installer.awake() || prefill.awake()
          ? touch()
          : quit(),
      sleep,
    );
  };
  // a chat's Sleep after (minutes): the clocks start again on it, the voice's too
  const sleepAfter = (min: unknown) => {
    speaker.setIdle(min);
    const ms = sleepMs(min, process.env.BMO_IDLE_MS);
    if (ms === undefined || ms === sleep) return;
    sleep = ms;
    touch();
  };
  const approvals = new Approvals(broadcast);
  // web_search's engine: started on the first search, stopped when BMO sleeps or quits
  const searxng = new Searxng({ dir: process.env.XDG_RUNTIME_DIR || CACHE_DIR });
  const dictionary = new Dictionary(broadcast);
  // a voice key's words: a dictated message to BMO (Voice › Dictation says the reply), or pasted where the cursor is
  const dictation = new Dictation(broadcast, dictionary, async (to, text) => {
    if (to === 'cursor') return pasteText(text);
    // no chat in view: the rizz gag stays out (seen false)
    conversation.say(text, [], undefined, true);
    return '';
  });
  const saved = await loadHistory();
  const brains = await Brains.open(Conversation.savedBrains(saved));
  const speaker = new Speaker(broadcast);
  const beat = new Beat(broadcast, new TempoCache(TEMPO_FILE));
  const conversation = new Conversation(saved, { broadcast, approvals, speaker, touch, brains });
  // The voice's CUDA cache, filled once while BMO is idle (install/prefill.ts): the daemon stays up for it. seen: the
  // user's last word, message or opening of the Island
  let seen = Date.now();
  const voiceNow = () => conversation.config().expressiveVoice;
  const prefill = new Prefill({
    idle: () => {
      const c = conversation.config();
      return {
        // (not for VoxCPM2, whose loads fill the cache as they come)
        wanted:
          c.expressiveVoice !== 'voxcpm2' &&
          wantPrefill(c.voice, c.voiceEngine, machine(c.expressiveVoice)) &&
          !prefilled(),
        voice: speaker.loaded === 'expressive',
        localAI: brains.local.awake(),
        busy: conversation.busy,
        quietMs: Date.now() - seen,
        needMb: AUTO_FREE_MB[voiceNow()],
        gpu: gpuNow,
      };
    },
    // the worker alone, loading the voice then quitting, at the lowest priority
    spawn: () =>
      spawn('nice', ['-n', '19', join(EXPRESSIVE, 'venv/bin/python'), EXPRESSIVE_WORKER, '--load'], {
        env: expressiveEnv(voiceNow()),
        stdio: ['ignore', 'ignore', 'inherit'],
      }),
  });
  setInterval(() => prefill.tick(), 60_000).unref();
  brains.local.emit = (ev) => broadcast(ev);
  brains.local.busy = () => conversation.busy;
  // Settings › System › Dependencies: what it finds is read when first asked, never at start
  const names = [...new Set(ITEMS.flatMap((i) => [...(i.bins ?? []), ...(i.files ?? [])]))];
  const installer = new Installer({
    data: DATA_DIR,
    cache: CACHE_DIR,
    root: join(import.meta.dirname, '../..'),
    probe: async () => {
      const [pc, image] = await Promise.all([
        probe({
          names: [...names, 'pkexec', 'uv', '/usr/include/vulkan/vulkan.h'],
          dataDir: DATA_DIR,
          hardware: () => brains.local.hardware(),
        }),
        imageHere(),
      ]);
      // web search's engine is an image in podman's store, not a file: the row reads it from here
      if (image) pc.found.add(IMAGE);
      return pc;
    },
    power: () => power(),
    engine: brains.local.installHooks(),
    // the first run gives BMO his shortcut, Super+Shift+B, unless niri has a heybmo.kdl already
    firstRun: () => setDefault(niri()).then((e) => e && console.error(`bmo: no default shortcut: ${e}`)),
  });
  installer.emit = (ev) => broadcast(ev);
  // what a feature just asked for needs: offered to the chats, once
  const offer = (feature: string) =>
    installer
      .offer(feature)
      .then((ev) => ev && broadcast(ev))
      .catch((e) => console.error(`bmo: offer ${feature} failed: ${e?.message}`));
  const bringVoice = () =>
    void installer.auto(conversation.config()).catch((e) => console.error(`bmo: his voice: ${e?.message}`));
  const config = () => broadcast(conversation.config());

  // Settings › General › Shortcuts: a combo checked goes back to the page that asked, so does a change that failed;
  // a change made goes to every page
  async function shortcut(m: Record<string, unknown>, from: Socket): Promise<void> {
    const n = niri();
    const combo = String(m.combo ?? '');
    if (m.action === 'check')
      return writeLine(from, { type: 'shortcut', ...(await shortcutState(n)), check: await check(combo, n) });
    const fn = isFn(m.fn) ? m.fn : 'toggle';
    const error =
      m.action === 'set' ? await setCombo(combo, n, fn) : m.action === 'include' ? await addInclude(n) : null;
    const ev: ServerEvent = { type: 'shortcut', ...(await shortcutState(n)), ...(error && { error }) };
    if (m.action === 'get' || error) writeLine(from, ev);
    else broadcast(ev);
  }

  // Settings › Provider and Model: the answer goes to the client that asked; what changes goes to every chat
  async function settings(m: Record<string, unknown>, from: Socket): Promise<void> {
    const p = m.provider;
    if (m.type === 'failover') {
      brains.failover(m);
      return config();
    }
    if (m.type === 'speed') {
      brains.speed(m);
      return config();
    }
    if (!isProvider(p)) return;
    const reply = (ok: boolean, message: string) => writeLine(from, { type: 'tested', provider: p, ok, message });
    switch (m.type) {
      case 'setKey':
        if (await brains.setKey(p, String(m.key ?? ''))) config();
        else reply(false, 'That does not look like a key.');
        break;
      case 'clearKey':
        await brains.clearKey(p);
        config();
        break;
      case 'setUrl':
        if (brains.setUrl(p, String(m.url ?? ''))) config();
        else reply(false, 'That is not an http:// or https:// URL.');
        break;
      case 'testProvider': {
        const r = await brains.test(p);
        reply(r.ok, r.message);
        break;
      }
      case 'models':
        writeLine(from, { type: 'models', provider: p, ...(await brains.models(p, m.refresh === true)) });
        break;
      case 'pin':
        if (typeof m.model === 'string') brains.pin(p, m.model, m.on === true);
        config();
        break;
      case 'toolsOverride':
        if (typeof m.model === 'string') brains.override(p, m.model, m.value);
        config();
        break;
    }
  }

  function dispatch(m: Record<string, unknown>, from: Socket): void {
    const id = typeof m.id === 'string' ? m.id : null;
    // the user is here: the cache's prefill gives the GPU back at once
    if (m.type === 'say' || m.type === 'listen' || m.type === 'speak' || (m.type === 'warm' && m.on === true)) {
      seen = Date.now();
      prefill.stop();
    }
    switch (m.type) {
      case 'say':
        if (typeof m.text === 'string') {
          // a dictated text the user edited: the dictionary learns the corrections
          if (m.dictated === true && typeof m.heard === 'string') dictionary.learn(m.heard, m.text);
          // a reply Settings › Voice would say aloud, and no voice to say it: his voice is offered
          if (conversation.wouldSpeak(m.dictated === true) && !voiceReady()) offer('voice');
          const cwd = typeof m.cwd === 'string' && m.cwd.startsWith('/') ? m.cwd : '';
          // BMO is in view: the open chat that sent it (its warm said so), or the `bmo` terminal
          conversation.say(
            m.text,
            m.images,
            m.look,
            m.dictated === true,
            m.big === true,
            cwd,
            chats.has(from) || !!cwd,
          );
        }
        break;
      case 'speak':
        if (typeof m.text === 'string') conversation.speakLine(m.text);
        break;
      // the Island opened (on) or closed: what the first message needs starts now, or stops
      case 'warm':
        sleepAfter(m.sleepMin);
        if (m.on === true) {
          // the chat's settings first: the voice it loads and the prompt claude starts with are the user's
          conversation.set(m);
          bringVoice();
          touch();
          chats.add(from);
          conversation.warmVoice();
        } else {
          chats.delete(from);
          dictation.drop(from);
        }
        brains.local.open(chats.size > 0);
        // cools only when the last chat closes; a throw here must not end the daemon
        if (m.on === true || !chats.size)
          conversation.warm(m.on === true).catch((e) => console.error(`bmo: warm failed: ${logged(e)}`));
        break;
      case 'hush':
        conversation.hush();
        break;
      case 'set':
        sleepAfter(m.sleepMin);
        conversation.set(m);
        bringVoice();
        break;
      case 'clear':
      case 'reset':
        conversation.clear();
        break;
      case 'delete':
        if (typeof m.at === 'number') conversation.delete(m.at);
        break;
      case 'new':
        conversation.startNew();
        break;
      case 'searxng':
        searxng.url().then((r) => {
          writeLine(from, { type: 'searxng', id: String(m.id), ...r });
          // podman or the image is missing: the chat offers them, the user installs with a click
          if ('error' in r && (r.error === MISSING_PODMAN || r.error === MISSING_IMAGE)) offer('web');
        });
        break;
      case 'typed':
        writeLine(from, { type: 'typed', id: String(m.id), yes: conversation.typed(String(m.url)) });
        break;
      case 'export': {
        const messages = conversation.messages();
        copyText(exportChat(messages)).then((error) =>
          writeLine(from, { type: 'exported', count: messages.length, ...(error ? { error } : {}) }),
        );
        break;
      }
      case 'abort':
        conversation.abort();
        break;
      case 'setKey':
      case 'clearKey':
      case 'setUrl':
      case 'testProvider':
      case 'models':
      case 'pin':
      case 'toolsOverride':
      case 'failover':
      case 'speed':
        settings(m, from).catch((e) => console.error(`bmo: ${m.type} failed: ${e?.message}`));
        break;
      case 'act':
        broadcast(actEvent(m));
        break;
      case 'weather': {
        const ev = weatherEvent(m);
        if (ev) broadcast(ev);
        break;
      }
      case 'sing':
        conversation.sing(typeof m.song === 'string' ? m.song : 'random');
        break;
      case 'listen':
        touch();
        // the user starts talking: BMO stops, and his voice loads for the reply
        if (m.on === true) {
          conversation.hush();
          // Space held with the chosen engine missing: installing it is offered instead
          const engine = dictationEngine(m.engine);
          if (!dictationReady(engine)) {
            offer(engine === 'cohere' ? 'cohere' : 'dictation');
            // a voice key has no chat to show the offer: it says why in the Island
            if (m.to)
              writeLine(from, {
                type: 'heard',
                text: '',
                to: m.to === 'cursor' ? 'cursor' : 'bmo',
                error: 'Dictation is not installed: open BMO to install it.',
              });
            break;
          }
          conversation.warmVoice(true);
        }
        dictation.handle(m, from);
        break;
      case 'dictionary':
        dictionary.edit(m);
        break;
      case 'ask':
        if (id) approvals.ask(m, from);
        break;
      case 'run':
        if (id) approvals.run(m, from);
        break;
      case 'answer':
        if (id) approvals.answer(id, m.yes === true, m.always === true);
        break;
      case 'trust':
        approvals.setTrust(m);
        break;
      case 'briefs': {
        if (!Array.isArray(m.briefs)) {
          broadcast({ type: 'briefs', briefs: loadBriefs() });
          break;
        }
        // a phrase that is a quick command is taken out, and the page says which one (refused)
        void checkBriefs(m.briefs).then(({ kept, refused }) => {
          try {
            saveBriefs(kept);
          } catch (e) {
            console.error(`bmo: briefs not saved: ${logged(e)}`);
          }
          broadcast({ type: 'briefs', briefs: loadBriefs(), refused });
        });
        break;
      }
      case 'out':
        approvals.out(String(m.id), String(m.text), from);
        break;
      case 'ran':
        approvals.ran(String(m.id), Number(m.code), from, typeof m.failed === 'string' ? m.failed : undefined);
        break;
      case 'stop':
        if (id) approvals.stop(id);
        break;
      // the cards: show_widget is kept on the exchange; the user's kept value goes to the tool that changed it
      case 'widget':
        if (isWidget(m.name)) {
          conversation.noteWidget(m.name);
          broadcast({ type: 'widget', name: m.name });
        }
        break;
      case 'override':
        if (typeof m.key === 'string')
          broadcast({ type: 'override', key: m.key.slice(0, 100), value: String(m.value).slice(0, 100) });
        break;
      case 'changes':
        if (Array.isArray(m.changes)) conversation.noteChanges(m.at, m.changes);
        break;
      case 'tempo':
        beat.handle(m).catch((e) => console.error(`bmo: tempo failed: ${e?.message}`));
        break;
      case 'local':
        touch();
        brains.local.handle(m).catch((e) => console.error(`bmo: local ${m.action} failed: ${e?.message}`));
        break;
      case 'install':
        touch();
        installer
          .handle(m)
          .then((ev) => ev && writeLine(from, ev))
          .catch((e) => console.error(`bmo: install ${m.action} failed: ${e?.message}`));
        break;
      case 'shortcut':
        shortcut(m, from).catch((e) => console.error(`bmo: shortcut ${m.action} failed: ${e?.message}`));
        break;
      // bmo-pc found no such command: the PC tool it belongs to is offered
      case 'missing': {
        const id = installer.toolFor(String(m.program));
        if (id) offer(`tool:${id}`);
        break;
      }
    }
  }

  await mkdir(BRAIN_DIR, { recursive: true });
  // his own skills folder gets the repo's skills it does not have yet
  await seedSkills().catch((e) => console.error(`bmo: skills not seeded: ${e?.message}`));
  // what he knows of the PC, made again in the background: the next turn's prompt reads it
  if (process.env.BMO_PROFILE !== 'off')
    refreshProfile().catch((e) => console.error(`bmo: PC profile not made: ${e?.message}`));
  // the PC guides: checked at the start (an unchanged source is not read again), and when a plugin comes, changes or goes
  if (process.env.BMO_GUIDES !== 'off') {
    // then a reminder of BMO's that waits for Sands moves into it, if it came. One refresh at a time: they share
    // guides.json's tmp file
    let refreshing: Promise<unknown> = Promise.resolve();
    const guides = () =>
      (refreshing = refreshing
        .catch(() => {})
        .then(() => refreshGuides())
        .then((b) => {
          console.error(`bmo: guides ready (${Object.keys(b.guides.targets).length} targets)`);
          return movePending(direct);
        }));
    guides().catch((e) => console.error(`bmo: guides not made: ${e?.message}`));
    watchPlugins(guides);
    // Sands turned back on in DMS's settings: its folder stays as it was
    watchTurnedOn(guides, SANDS);
  }
  // A client says first what it reads (hello: its topics, and how much history: all, the last exchange or none); one
  // that says nothing within 100 ms, or something else first, gets everything
  function welcome(c: Socket): void {
    clients.add(c);
    early.set(c, []);
    const greet = (hello?: Record<string, unknown>) => {
      const q = early.get(c);
      if (!q) return;
      early.delete(c);
      clearTimeout(wait);
      const topics = Array.isArray(hello?.topics) ? new Set(hello.topics.filter((t) => typeof t === 'string')) : null;
      if (topics) reads.set(c, topics);
      const history = hello?.history === 'last' || hello?.history === 'none' ? hello.history : 'all';
      const first = [
        ...conversation.welcome(history),
        ...approvals.pending(),
        approvals.trust(),
        dictionary.event(),
        { type: 'briefs' as const, briefs: loadBriefs() },
      ];
      for (const ev of [...first, ...q]) if (!topics || topics.has(ev.type)) writeLine(c, ev);
    };
    const wait = setTimeout(greet, 100);
    const gone = () => {
      clearTimeout(wait);
      early.delete(c);
      clients.delete(c);
      approvals.drop(c);
      dictation.drop(c);
      if (chats.delete(c)) brains.local.open(chats.size > 0);
      // no chat left (one closed with its click-to-talk on): the mic stops recording the room
      if (!chats.size) dictation.cancel(true);
    };
    c.on('close', gone).on('error', gone);
    readLines(c, (m) => {
      if (m.type === 'hello') return greet(m);
      greet();
      dispatch(m, c);
    });
  }

  function quit() {
    prefill.stop();
    dictation.cancel();
    installer.close();
    // closing the server removes its socket: a spare daemon whose path another one took leaves that one's alone
    if (statSync(SOCKET_PATH, { throwIfNoEntry: false })?.ino === mine) server.close();
    Promise.allSettled([conversation.close(), searxng.stop()]).finally(() => process.exit(0));
  }
  process.on('SIGTERM', quit).on('SIGINT', quit);
  // a crash leaves its trace in the log, not its message (log.ts); it still ends the daemon
  process.on('uncaughtException', (e) => {
    console.error(`bmo: crashed: ${logged(e)}`);
    process.exit(1);
  });
  touch();
  ready.resolve();
}
