// What BMO installs or looks for (Settings › System › Dependencies), by what it lets him do: each item's capability,
// its kind (a system package through the package manager and pkexec, a download into BMO's own folder that needs no
// root, or a program BMO only looks for), its sizes, what it needs first, the commands that say it is there, and each
// package's name per package manager. Also the files the installer fetches, each pinned to its sha256, and the
// command lines it shows before it runs them. Pure: tests/install.test.ts checks every command line.
import type { VoiceDevice } from '../../../shared/protocol.ts';
import { type Hardware, voiceDevice } from '../local/hardware.ts';

export type Cap = 'voice' | 'dictation' | 'tools' | 'music' | 'web' | 'local' | 'core';
export type Kind = 'sys' | 'user' | 'ext';
// The package managers BMO runs, in the order the probe looks for them: the first one found is the system's
export const MANAGERS = ['dnf', 'zypper', 'pacman', 'apt-get'] as const;
export type Manager = (typeof MANAGERS)[number];

export type Item = {
  id: string;
  cap: Cap;
  kind: Kind;
  name: string;
  // its programs or files, as the row's small print
  mono: string;
  use: string;
  // what BMO cannot do without it (a PC tool): "control your player"
  lost?: string;
  // the commands that say a system package is there, and files for the ones with no command (headers)
  bins?: string[];
  files?: string[];
  // its packages, by their Fedora names (NAMES gives the others)
  pkgs?: string[];
  // the items it needs first
  needs?: string[];
  // MB to download, MB on the disk, seconds it takes about
  dl: number;
  disk: number;
  secs: number;
  // never in "Install all": asked for on its own (the expressive voice, ~11.5 GB)
  big?: boolean;
  // not listed on a PC it cannot be on (na): a part of another item, for some GPUs only
  hidden?: boolean;
  version?: string;
};

export const ITEMS: Item[] = [
  {
    id: 'piper',
    cap: 'voice',
    kind: 'user',
    name: 'Light voice',
    mono: 'piper + bmo.onnx',
    use: 'His own voice, on the processor. Any PC, even on battery.',
    needs: ['uv'],
    dl: 74,
    disk: 210,
    secs: 60,
    version: '1.9.1',
  },
  {
    id: 'expressive',
    cap: 'voice',
    kind: 'user',
    name: 'Expressive voice',
    mono: 'chatterbox + takes',
    use: 'Moods, laughs and “Ta-da!”. On the graphics card, about 4 GB of its memory while he talks (3 GB for Fast).',
    needs: ['piper', 'uv'],
    dl: 11500,
    disk: 13000,
    secs: 720,
    big: true,
    version: 'M3',
  },
  // big: neither is for everybody, so Install all leaves them; choosing French brings them (installer.ts, auto)
  {
    id: 'piperfr',
    cap: 'voice',
    kind: 'user',
    name: 'French light voice',
    mono: 'fr_FR-siwis-medium',
    use: 'Speaks French on the processor, when the French expressive voice cannot. The SIWIS voice, CC-BY 4.0.',
    needs: ['piper'],
    dl: 63,
    disk: 63,
    secs: 15,
    big: true,
    version: 'siwis medium',
  },
  {
    id: 'voxcpm2',
    cap: 'voice',
    kind: 'user',
    name: 'French expressive voice',
    mono: 'VoxCPM2',
    use: 'Speaks French and English with moods, on the graphics card: about 7 GB of its memory while he talks.',
    needs: ['piper', 'uv'],
    dl: 8500,
    disk: 14000,
    secs: 900,
    big: true,
    version: '2.0.3',
  },
  // what PyTorch's XPU build needs of the system to see an Intel GPU (Level Zero: its loader and Intel's driver);
  // only the expressive voice on an Intel GPU asks for it
  {
    id: 'levelzero',
    cap: 'voice',
    kind: 'sys',
    name: 'Intel GPU runtime',
    hidden: true,
    mono: 'level-zero',
    use: 'Lets the expressive voice use your Intel graphics.',
    pkgs: ['oneapi-level-zero', 'intel-level-zero'],
    files: [
      '/usr/lib64/libze_loader.so.1|/usr/lib/x86_64-linux-gnu/libze_loader.so.1|/usr/lib/libze_loader.so.1',
      '/usr/lib64/libze_intel_gpu.so.1|/usr/lib/x86_64-linux-gnu/libze_intel_gpu.so.1|/usr/lib/libze_intel_gpu.so.1',
    ],
    dl: 4,
    disk: 20,
    secs: 10,
  },
  // what torch.compile builds VoxCPM2's Intel code with: without it the voice is slower than speech
  {
    id: 'lzdev',
    cap: 'voice',
    kind: 'sys',
    name: 'Intel GPU headers',
    hidden: true,
    mono: 'level-zero headers, g++',
    use: 'Lets the French expressive voice speak without holes on your Intel graphics.',
    pkgs: ['oneapi-level-zero-devel', 'gcc-c++'],
    bins: ['g++'],
    files: ['/usr/include/level_zero/ze_api.h'],
    dl: 40,
    disk: 120,
    secs: 15,
  },
  {
    id: 'build',
    cap: 'dictation',
    kind: 'sys',
    name: 'Build tools',
    mono: 'cmake, g++, glslc, vulkan',
    use: 'To build whisper.cpp for your graphics card',
    pkgs: ['cmake', 'make', 'gcc-c++', 'glslc', 'vulkan-loader-devel', 'vulkan-tools'],
    bins: ['cmake', 'make', 'g++', 'glslc'],
    files: ['/usr/include/vulkan/vulkan.h'],
    dl: 96,
    disk: 320,
    secs: 20,
  },
  {
    id: 'whisper',
    cap: 'dictation',
    kind: 'user',
    name: 'whisper.cpp',
    mono: 'whisper-cli 1.8.3',
    use: 'Turns your voice into text, on your GPU. BMO builds it here.',
    needs: ['build', 'git'],
    dl: 12,
    disk: 441,
    secs: 150,
    version: '1.8.3',
  },
  {
    id: 'wmodel',
    cap: 'dictation',
    kind: 'user',
    name: 'Hearing model',
    mono: 'ggml-large-v3-turbo-q5_0',
    use: 'What whisper hears with, and the silence detector',
    dl: 549,
    disk: 549,
    secs: 70,
    version: 'v3 turbo',
  },
  // optional second hearing engine, chosen in Settings › Voice: built on the processor, so it never needs Vulkan
  {
    id: 'transcribe',
    cap: 'dictation',
    kind: 'user',
    name: 'Cohere Transcribe',
    mono: 'transcribe-cli 0.6.0',
    use: 'Turns your voice into text with Cohere Nano, on the processor. BMO builds it here.',
    needs: ['build', 'git'],
    dl: 8,
    disk: 200,
    secs: 90,
    big: true,
    version: '0.6.0',
  },
  {
    id: 'cmodel',
    cap: 'dictation',
    kind: 'user',
    name: 'Cohere Nano model',
    mono: 'cohere-transcribe-2.0-nano-Q8_0',
    use: 'What Cohere hears with: smaller and more accurate in French, on the processor.',
    dl: 504,
    disk: 504,
    secs: 60,
    big: true,
    version: '2.0 Nano',
  },
  tool('nmcli', 'Wi-Fi and network', 'nmcli', 'NetworkManager', 'Join a network, say why the internet is down'),
  tool('bluetoothctl', 'Bluetooth', 'bluetoothctl', 'bluez', 'Connect your headphones, switch Bluetooth'),
  tool('pactl', 'Sound', 'pactl', 'pulseaudio-utils', 'Volume, speakers or headset, the microphone'),
  tool(
    'playerctl',
    'Your player',
    'playerctl',
    'playerctl',
    'Play, pause and skip when you ask',
    'control your player',
  ),
  tool('wlclip', 'Clipboard', 'wl-copy, wl-paste', 'wl-clipboard', 'Read what you copied, copy an answer for you'),
  tool('notify', 'Notifications', 'notify-send', 'libnotify', 'Tell you when a long task is done'),
  tool('gtk', 'Open apps', 'gtk-launch', 'gtk3', 'Open an app by its name'),
  tool(
    'ffmpeg',
    'Big screenshots',
    'ffmpeg',
    'ffmpeg-free',
    'Shrinks a 4K screenshot before BMO looks at it',
    'look at very large screenshots',
  ),
  tool('cups', 'Printers', 'lpstat, lp', 'cups-client', 'The print queue, print a file', 'help with printers'),
  tool('rsync', 'Backups', 'rsync', 'rsync', 'Copy folders to an external disk, never a delete', 'make a backup'),
  tool('upower', 'Battery', 'upower', 'upower', 'Battery health, what drains it', 'read the battery'),
  tool('sensors', 'Temperatures', 'sensors', 'lm_sensors', 'How hot the PC runs', 'read the temperatures'),
  // Music (optional, never in Install all): what plays the music folder and YouTube Music (play_music)
  {
    ...tool('mpv', 'Player', 'mpv', 'mpv', 'Plays your music folder and YouTube Music', 'play your music folder'),
    cap: 'music',
  },
  {
    ...tool(
      'ytdlp',
      'YouTube Music',
      'yt-dlp',
      'yt-dlp',
      'Finds an album or a song on YouTube Music',
      'play from YouTube Music',
    ),
    cap: 'music',
  },
  // Web search (optional, never in Install all): podman, then BMO's own SearXNG image (daemon/src/searxng.ts),
  // pulled only from its row
  {
    ...tool(
      'podman',
      'Containers',
      'podman',
      'podman',
      'Runs BMO’s own search engine while he is awake',
      'search the web',
    ),
    cap: 'web',
  },
  {
    id: 'searxng',
    cap: 'web',
    kind: 'user',
    name: 'Search engine',
    mono: 'SearXNG 2026.12.20',
    use: 'BMO’s own SearXNG, run on this PC (127.0.0.1 only) when he searches, stopped when he sleeps.',
    needs: ['podman'],
    dl: 104,
    disk: 290,
    secs: 40,
    version: '2026.12.20',
  },
  {
    id: 'engine',
    cap: 'local',
    kind: 'user',
    name: 'llama.cpp',
    mono: 'llama-server',
    use: 'Runs AI models on this PC. Official build, picked for your card.',
    dl: 678,
    disk: 870,
    secs: 15,
  },
  core('node', 'Node.js', 'node 22', 'nodejs', 'Runs BMO’s daemon and his PC tools', ['node']),
  core('git', 'git', 'git', 'git', 'Fetches whisper.cpp’s source and heyBMO’s updates', ['git']),
  core('pw', 'Sound in and out', 'pw-play, pw-record', 'pipewire-utils', 'Plays his voice, records your microphone', [
    'pw-play',
    'pw-record',
  ]),
  core('secret', 'Keyring', 'secret-tool', 'libsecret', 'Keeps API keys in the system keyring', ['secret-tool']),
  {
    id: 'uv',
    cap: 'core',
    kind: 'user',
    name: 'Python fetcher',
    mono: 'uv 0.13',
    use: 'Brings the Python the voices need. BMO’s own copy, in his folder.',
    dl: 17,
    disk: 48,
    secs: 6,
    version: '0.13.15',
  },
  {
    id: 'claude',
    cap: 'core',
    kind: 'ext',
    name: 'Claude Code',
    mono: 'claude',
    use: 'Your Claude subscription, through the claude command. Set in Brain.',
    bins: ['claude'],
    dl: 0,
    disk: 0,
    secs: 0,
  },
  {
    id: 'bmo',
    cap: 'core',
    kind: 'user',
    name: 'Terminal command',
    mono: '~/.local/bin/bmo',
    use: 'bmo "…" in a terminal: BMO animated while he answers, or bmo alone for a small chat. His frames drawn once.',
    dl: 0,
    disk: 2,
    secs: 40,
    // optional: never in Install all nor in the Basics' count, installed from its own row
    big: true,
  },
];

function tool(id: string, name: string, mono: string, pkg: string, use: string, lost?: string): Item {
  const bins = mono.split(', ');
  return { id, cap: 'tools', kind: 'sys', name, mono, use, lost, bins, pkgs: [pkg], dl: 2, disk: 6, secs: 4 };
}
function core(id: string, name: string, mono: string, pkg: string, use: string, bins: string[]): Item {
  return { id, cap: 'core', kind: 'sys', name, mono, use, bins, pkgs: [pkg], dl: 2, disk: 6, secs: 4 };
}

export const ITEM: Record<string, Item> = Object.fromEntries(ITEMS.map((i) => [i.id, i]));

// Each package's name where a manager names it otherwise than Fedora (rpm-ostree takes Fedora's). Arch's and Debian
// 13's checked against their package lists and the files each package ships (2026-12); openSUSE's names move between
// releases (nodejs22, ffmpeg-7…), so zypper gets the program's path, which it resolves to the package shipping it.
const RENAMES: Record<Exclude<Manager, 'dnf'>, Record<string, string>> = {
  pacman: {
    'gcc-c++': 'gcc',
    'oneapi-level-zero': 'level-zero-loader',
    'oneapi-level-zero-devel': 'level-zero-headers',
    'intel-level-zero': 'intel-compute-runtime',
    glslc: 'shaderc',
    'vulkan-loader-devel': 'vulkan-headers',
    NetworkManager: 'networkmanager',
    bluez: 'bluez-utils',
    'pulseaudio-utils': 'libpulse',
    'ffmpeg-free': 'ffmpeg',
    'cups-client': 'cups',
    'pipewire-utils': 'pipewire',
  },
  'apt-get': {
    'gcc-c++': 'g++',
    'oneapi-level-zero': 'libze1',
    'oneapi-level-zero-devel': 'libze-dev',
    'intel-level-zero': 'libze-intel-gpu1',
    'vulkan-loader-devel': 'libvulkan-dev',
    NetworkManager: 'network-manager',
    libnotify: 'libnotify-bin',
    gtk3: 'libgtk-3-bin',
    'ffmpeg-free': 'ffmpeg',
    lm_sensors: 'lm-sensors',
    'pipewire-utils': 'pipewire-bin',
    libsecret: 'libsecret-tools',
  },
  zypper: {
    'vulkan-loader-devel': 'vulkan-devel',
    'oneapi-level-zero': '/usr/lib64/libze_loader.so.1',
    'oneapi-level-zero-devel': '/usr/include/level_zero/ze_api.h',
    'intel-level-zero': '/usr/lib64/libze_intel_gpu.so.1',
    glslc: '/usr/bin/glslc',
    libnotify: '/usr/bin/notify-send',
    gtk3: '/usr/bin/gtk-launch',
    'ffmpeg-free': '/usr/bin/ffmpeg',
    lm_sensors: '/usr/bin/sensors',
    nodejs: '/usr/bin/node',
    'pipewire-utils': '/usr/bin/pw-play',
    'pulseaudio-utils': '/usr/bin/pactl',
    'cups-client': '/usr/bin/lpstat',
    libsecret: '/usr/bin/secret-tool',
  },
};
export function nameFor(mgr: Manager | 'rpm-ostree' | '', pkg: string): string {
  if (mgr === '' || mgr === 'dnf' || mgr === 'rpm-ostree') return pkg;
  return RENAMES[mgr][pkg] ?? pkg;
}

// The commands BMO runs as root (one pkexec per batch, every name once), and the ones he only shows
const HEADS: Record<Manager, string[]> = {
  dnf: ['dnf', 'install', '-y'],
  pacman: ['pacman', '-S', '--needed', '--noconfirm'],
  'apt-get': ['apt-get', 'install', '-y'],
  zypper: ['zypper', '--non-interactive', 'install'],
};
const REMOVES: Record<Manager, string[]> = {
  dnf: ['dnf', 'remove', '-y'],
  // -R refuses when another package needs it: nothing else goes with it
  pacman: ['pacman', '-R', '--noconfirm'],
  'apt-get': ['apt-get', 'remove', '-y'],
  zypper: ['zypper', '--non-interactive', 'remove'],
};
export const installArgv = (mgr: Manager, names: string[]) => ['pkexec', ...HEADS[mgr], ...unique(names)];
export const removeArgv = (mgr: Manager, names: string[]) => ['pkexec', ...REMOVES[mgr], ...unique(names)];
// A removal's dry run, as the user: dnf and apt-get also remove every package that needs the named ones, and -y
// takes that without asking. BMO removes nothing then. pacman -R refuses by itself; zypper is not offered a remove
const CHECKS: Partial<Record<Manager, string[]>> = {
  dnf: ['dnf', 'remove', '--assumeno'],
  'apt-get': ['apt-get', '-s', 'remove'],
};
export const removeCheckArgv = (mgr: Manager, names: string[]) => {
  const c = CHECKS[mgr];
  return c ? [...c, ...unique(names)] : null;
};
// The packages a dry run would remove besides the named ones
export function dependents(mgr: Manager, out: string, names: string[]): string[] {
  if (mgr === 'apt-get')
    return unique([...out.matchAll(/^Remv (\S+)/gm)].map((m) => m[1].replace(/:.*$/, ''))).filter(
      (n) => !names.includes(n),
    );
  const m = /^Removing dependent packages:\n((?:[ \t]+\S.*\n?)*)/m.exec(out);
  return m
    ? unique(
        m[1]
          .trim()
          .split('\n')
          .map((l) => l.trim().split(/\s+/)[0]),
      )
    : [];
}
// An atomic system (Silverblue, Bazzite…) or no manager BMO knows: the line to copy; BMO runs nothing as root there
export const copyLine = (mgr: Manager | 'rpm-ostree' | '', names: string[]) =>
  mgr === 'rpm-ostree'
    ? `rpm-ostree install --idempotent ${unique(names).join(' ')}`
    : mgr
      ? `sudo ${HEADS[mgr].join(' ')} ${unique(names).join(' ')}`
      : unique(names).join(' ');
// The same with sudo, when no password dialog can show (no polkit agent)
export const sudoLine = (argv: string[]) => ['sudo', ...argv.slice(1)].join(' ');
const unique = (names: string[]) => names.filter((n, i) => names.indexOf(n) === i);

// An item as it is on this PC: its packages, sizes and words follow the graphics card (no Vulkan: dictation is built
// for the processor with a smaller model; the engine's size is its backend's), and a reason when it cannot be here
export type Effective = Item & { na: string };
// The expressive voice on each GPU, and why not on this PC (the first-run card and Settings › Dependencies say it)
export const VOICE_GPU: Record<VoiceDevice, string> = {
  cuda: 'Runs on your NVIDIA card (CUDA).',
  // measured on an Arc B390 (the processor's own): a sentence in ~5 s, so Auto keeps the light voice there
  xpu: 'Runs on your Intel graphics (XPU), slower: Auto keeps the light voice, pick Expressive in Settings › Voice.',
  rocm: 'Runs on your AMD card (ROCm). Auto keeps the light voice: pick Expressive in Settings › Voice.',
};
export const NO_VOICE_GPU =
  'Needs a graphics card PyTorch runs on: NVIDIA, Intel (Arc or the processor’s own) or an AMD card (not an AMD integrated GPU). BMO keeps his light voice.';
export function effective(id: string, hw: Hardware, o: { worker: boolean; whisperBinary: boolean }): Effective {
  const i: Effective = { ...ITEM[id], na: '' };
  const vulkan = hw.vulkan && hw.gpus.length > 0;
  const cuda = !!hw.nvidia;
  if (id === 'expressive') {
    const device = voiceDevice(hw);
    if (!device) i.na = NO_VOICE_GPU;
    else if (!o.worker) i.na = 'Comes with the expressive voice update of heyBMO.';
    if (device) i.use = `${i.use} ${VOICE_GPU[device]}`;
    if (device === 'xpu') i.needs = [...(i.needs ?? []), 'levelzero'];
  }
  if (id === 'voxcpm2') {
    const device = voiceDevice(hw);
    if (device !== 'cuda' && device !== 'xpu')
      i.na = 'Needs an NVIDIA or Intel graphics card. BMO keeps his light voice.';
    if (device === 'xpu') i.needs = [...(i.needs ?? []), 'levelzero', 'lzdev'];
  }
  if ((id === 'levelzero' || id === 'lzdev') && voiceDevice(hw) !== 'xpu') i.na = 'Only for an Intel graphics card.';
  if (id === 'engine') {
    const [dl, disk] = cuda ? [678, 870] : vulkan ? [96, 210] : [38, 92];
    Object.assign(i, { dl, disk });
    i.use = `Runs AI models on this PC. Official build for ${cuda ? 'your NVIDIA card (CUDA).' : vulkan ? 'your graphics card (Vulkan).' : 'the processor: small models only.'}`;
  }
  if (id === 'whisper' && o.whisperBinary) {
    i.needs = [];
    i.use = 'Turns your voice into text, on your GPU. The official build for this PC.';
  }
  if (!vulkan) {
    if (id === 'build')
      Object.assign(i, {
        pkgs: ['cmake', 'make', 'gcc-c++'],
        bins: ['cmake', 'make', 'g++'],
        files: [],
        dl: 58,
        disk: 210,
        mono: 'cmake, g++',
        use: 'To build whisper.cpp for your processor',
      });
    if (id === 'whisper' && !o.whisperBinary)
      i.use = 'Turns your voice into text, on the processor: about 2 s a sentence. BMO builds it here.';
    if (id === 'wmodel')
      Object.assign(i, {
        mono: 'ggml-small-q5_1',
        dl: 190,
        disk: 190,
        use: 'A smaller model, right for a processor, and the silence detector',
      });
  }
  return i;
}

// ── The files the installer fetches, each pinned to its sha256 ──

export type Pinned = { url: string; sha256: string; mb: number };
const GH = 'https://github.com';
const HF = 'https://huggingface.co';
const SIWIS = `${HF}/rhasspy/piper-voices/resolve/6992629d6fdfcf57cbf19cae34e747a532a390f6/fr/fr_FR/siwis/medium/fr_FR-siwis-medium`;
export type Files = {
  uv: Record<'x64' | 'arm64', Pinned>;
  model: Record<'large' | 'small', Pinned & { name: string }>;
  vad: Pinned & { name: string };
  // Piper's French voice and its config, side by side
  piperfr: (Pinned & { name: string })[];
  // whisper.cpp's official Linux builds for this release, by backend: null while it publishes none (1.8.3 has
  // Windows builds only), and then BMO builds it
  whisper: Record<'vulkan' | 'cpu', Pinned | null>;
  whisperGit: { url: string; tag: string };
  // Cohere Transcribe 2.0 Nano through transcribe.cpp: its release ships libraries only, so BMO builds the CLI
  transcribeGit: { url: string; tag: string };
  cohereModel: Pinned & { name: string };
  chatterbox: string;
};
export const FILES: Files = {
  uv: {
    x64: {
      url: `${GH}/astral-sh/uv/releases/download/0.13.15/uv-x86_64-unknown-linux-gnu.tar.gz`,
      sha256: '0bfe1e1319fcf977189b2cae1e39de6525f9412714a580b5c6d209d03e7dceab',
      mb: 17,
    },
    arm64: {
      url: `${GH}/astral-sh/uv/releases/download/0.13.15/uv-aarch64-unknown-linux-gnu.tar.gz`,
      sha256: '9c7ffc5ef480251577f6388ef1c09b5d717a61df5b23bdbd03ebf63ee9102767',
      mb: 17,
    },
  },
  model: {
    large: {
      name: 'ggml-large-v3-turbo-q5_0.bin',
      url: `${HF}/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin`,
      sha256: '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2',
      mb: 574,
    },
    small: {
      name: 'ggml-small-q5_1.bin',
      url: `${HF}/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin`,
      sha256: 'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb',
      mb: 190,
    },
  },
  vad: {
    name: 'ggml-silero-v5.1.2.bin',
    url: `${HF}/ggml-org/whisper-vad/resolve/main/ggml-silero-v5.1.2.bin`,
    sha256: '29940d98d42b91fbd05ce489f3ecf7c72f0a42f027e4875919a28fb4c04ea2cf',
    mb: 1,
  },
  piperfr: [
    {
      name: 'fr_FR-siwis-medium.onnx.json',
      url: `${SIWIS}.onnx.json`,
      sha256: '3b3efdbcdcae930c40d8255527170ec5c87bf05e510b67f53d75fd028df40f43',
      mb: 1,
    },
    {
      name: 'fr_FR-siwis-medium.onnx',
      url: `${SIWIS}.onnx`,
      sha256: 'b1d946fd68d0347155fa59bce0a018924abbef3c1561181db45ca463d83963ef',
      mb: 63,
    },
  ],
  whisper: { vulkan: null, cpu: null },
  whisperGit: { url: `${GH}/ggml-org/whisper.cpp`, tag: 'v1.8.3' },
  transcribeGit: { url: `${GH}/handy-computer/transcribe.cpp`, tag: 'v0.6.0' },
  cohereModel: {
    name: 'cohere-transcribe-2.0-nano-Q8_0.gguf',
    url: `${HF}/handy-computer/cohere-transcribe-2.0-nano-gguf/resolve/main/cohere-transcribe-2.0-nano-Q8_0.gguf`,
    sha256: '2afb16bce03e75f2c25aefc3dbc0eaba8734a98a6ddb3bba50147d6b6fcbcd89',
    mb: 504,
  },
  // Chatterbox at the commit the voice lab's venv runs (M3, multilingual v3)
  chatterbox: 'git+https://github.com/resemble-ai/chatterbox@ab55923c27757c90cfcc407baa57dc25a7d25217',
};

// The official page that installs the claude command (BMO does not install it)
export const CLAUDE_SETUP = 'https://code.claude.com/docs/en/setup';
