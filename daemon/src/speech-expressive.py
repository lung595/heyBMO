"""BMO's expressive voice, with safeguards, behind the same protocol as speech-worker.py, so speech.ts runs either
one (Settings › Voice engine). speech.ts starts it on a GPU when the PC is not saving power, and kills it after 10 minutes without
a word, which frees its VRAM. Settings › Expressive voice (BMO_VOICE_EXPRESSIVE) picks what generates the sound:
  hybrid-bmo  : M3 (below) cloning bmo.onnx says the sentences; the interjection takes come from fish-speech, turned to
                bmo.onnx's timbre by RVC, made once
  hybrid-fish : M3 cloning the Fish Audio BMO voice's sample says the sentences; fish-speech's takes as they are (the
                default)
  m3          : Chatterbox multilingual v3 weights in English, its exaggeration set by the reply's mood (about 4.4 GB),
                its own interjection takes
  fish        : fish-speech 1.5 cloning the Fish Audio BMO voice's sample (speech-fish.py, a child in its own venv)
  fast        : Chatterbox Nano (about 3 GB) cloning the same sample, with hybrid-fish's takes: the quickest, a few
                more wrong words, no moods; Auto's pick when M3 has no room
A hybrid holds M3 alone while it speaks: fish-speech (and RVC) run only while its takes are made, before M3 loads.

stdin, JSON lines:  {"type": "say", "id": "u3", "text": "...", "mood": "excited"}  |  {"type": "cancel"}
stdout, JSON lines: {"type": "ready", "sr": 24000}
                    {"type": "chunk", "id": "u3", "pcm": "<base64 s16le mono>", "phonemes": [["t", 0.1, 0.04], ...],
                     "mood": "excited", "engine": "expressive", "tries": 1}
                    {"type": "done", "id": "u3"}
It is ready at once: until the voice has loaded (15 to 30 s), and for a sentence that still fails its check after
the retries, the light voice says it (speech-worker.py, Piper, a child process; its chunks keep Piper's phonemes).
Each sentence: interjections respelled (normtext), one under eight words joined to the next, generated, checked
(a wav2vec2 CTC transcript against the text, and the voice lab's acoustic checks), generated again while it fails
(RETRIES, within BUDGET_S), its letters timed by the same CTC pass and turned into phonemes for the mouth (the light
voice's phonemizer, speech_marks.py; a kept take's phonemes ship with it, timed ahead: <take>.json), then turned
back to bmo.onnx's timbre by RVC (speech-rvc.py, a child process in RVC's own venv) with BMO_VOICE_RVC=1 (off by
default: on M3 it did not bring the timbre closer and lost interjections). A bare interjection ("Ta-da!" alone) is
replayed from takes made once (at the first load, or by `--takes` when installing), at the head of a carrier sentence
and cut there, and kept only when whisper hears the interjection (cache/<voice>/ in the files folder, a file "done"
once all are made; one added later is made at the next load), alone or at the head of a sentence, without the same
take twice in a row, from its first sound: at its sentence's loudness (LOUDER), the take whose last pitch is nearest
the sentence's first.
Speed: M3's flow takes FLOW_STEPS (5, not heard against 10), and T3 runs in bf16 in CUDA graphs (speech_t3.py) from the
load; between replies they give way to torch.compile's, one at a time, once a child process has filled its cache
(TORCHINDUCTOR_CACHE_DIR, ~/.cache/heybmo/inductor: ~35 s and 2 GB of VRAM the first time, ~8 s after). A reply that opens on a kept
interjection ("Done!", "Beep boop!") plays it at once while the rest is generated.
Files: BMO_EXPRESSIVE (default ~/.local/share/heybmo/expressive): venv/ (this python), hf/ (HF_HOME: Chatterbox,
wav2vec2), ref.wav (M3's voice prompt, bmo.onnx's own voice), fish/ (venv/, checkpoint/: fish-speech 1.5, whose
weights are CC-BY-NC-SA-4.0; fish.wav + fish.txt: the Fish Audio BMO voice's sample and its transcript), rvc/ (venv/,
applio/, bmo.pth, bmo.index), aligner/ (speech_align.py's model, only where a take was made here).
"""

import base64
import ctypes
import filecmp
import json
import os
import queue
import re
import shutil
import subprocess
import sys
import threading
import time

ctypes.CDLL(None).prctl(15, b"bmo-voice", 0, 0, 0)  # PR_SET_NAME, first: the process list shows BMO Voice
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
# first: it keeps stdout for the protocol
from speech_shared import Light, dropped, emit, jobs, mood_of, pieces, reader, resample, s16, wait_loaded  # noqa: E402

import numpy as np  # noqa: E402
from speech_align import viterbi  # noqa: E402
from speech_marks import phoneme_marks  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
HOME = os.environ.get("BMO_EXPRESSIVE") or os.path.expanduser("~/.local/share/heybmo/expressive")
os.environ.setdefault("HF_HOME", os.path.join(HOME, "hf"))
os.environ.setdefault("HF_HUB_OFFLINE", "1")  # the weights are installed: never download while BMO talks
os.environ.setdefault("TQDM_DISABLE", "1")  # Chatterbox's progress bars would fill the daemon's log
# torch.compile's kernels, kept: compiled again only when torch or the code changes (~60 s instead of ~10 s)
os.environ.setdefault("TORCHINDUCTOR_CACHE_DIR", os.path.expanduser("~/.cache/heybmo/inductor"))
RVC = os.path.join(HOME, "rvc")
USE_RVC = os.environ.get("BMO_VOICE_RVC") == "1" and os.path.exists(os.path.join(RVC, "bmo.pth"))
VOICE = os.environ.get("BMO_VOICE_EXPRESSIVE") or "hybrid-fish"
HYBRID = VOICE.startswith("hybrid-") or VOICE == "fast"
TAKES = "hybrid-fish" if VOICE == "fast" else VOICE  # whose interjection takes it replays (cache/<TAKES>/)
# fish-speech's interjections to bmo.onnx's timbre, raised toward M3's sentences (285 Hz; fish's takes: 242 Hz)
FISH_TO_BMO_PITCH = 2
SR = 24000  # what it sends: every voice's sound is resampled to it
# Per mood (the <say mood="..."> the model writes): exaggeration and cfg weight, the voice lab's C4. Lower
# exaggeration with a higher cfg is calmer, and it invents fewer words
MOODS = {
    "excited": (1.0, 0.3),
    "happy": (0.85, 0.3),
    "proud": (0.9, 0.3),
    "question": (0.7, 0.4),
    "neutral": (0.6, 0.4),
    "sad": (0.5, 0.5),
    "sleepy": (0.4, 0.5),
}
RETRIES = int(os.environ.get("BMO_VOICE_RETRIES", "2"))
# a sentence is not generated again once this much time went into it: the light voice says it instead
BUDGET_S = float(os.environ.get("BMO_VOICE_BUDGET_S", "3"))
MAX_CER = 0.35
# S3Gen's flow steps (Chatterbox: 10): the voice lab heard no difference at 5, and it halves the flow's time
FLOW_STEPS = 5
# the GPU, as installed (speech.ts gives it, from the installer's device file): torch calls ROCm's GPU "cuda" too
DEVICE = os.environ.get("BMO_VOICE_DEVICE") or "cuda"
TORCH_DEVICE = "xpu" if DEVICE == "xpu" else "cuda"


# Loudness (dB) of a replayed interjection against the sentence it starts: a whisper or a hum a touch under, an
# exclamation a touch over. Alone, against LINE_DB: a sentence's usual level (sentences all end at one peak)
LOUDER = {"psst": -4, "hmm": -2, "tada": 2, "whoa": 2}
LINE_DB = 1.3
_F2 = np.fft.rfftfreq(512, 1 / SR) ** 2
_A = 12194**2 * _F2**2 / ((_F2 + 20.6**2) * np.sqrt((_F2 + 107.7**2) * (_F2 + 737.9**2)) * (_F2 + 12194**2))
_A2 = (_A / _A[np.argmin(abs(_F2 - 1e6))]) ** 2  # A-weighting: a whisper's hiss counts as loud as it sounds


# active speech level, A-weighted (dB): the mean power of the 10 ms frames within 35 dB of the loudest
def level(y):
    y = np.pad(y, (0, max(0, 512 - len(y))))
    n = (len(y) - 512) // 240 + 1
    fr = np.stack([y[i * 240 : i * 240 + 512] for i in range(n)]) * np.hanning(512)
    p = (np.abs(np.fft.rfft(fr, axis=1)) ** 2 * _A2).sum(1) / 512 + 1e-12
    db = 10 * np.log10(p)
    return float(10 * np.log10(p[db > db.max() - 35].mean()))


# y brought to db, never clipped
def fitted(y, db):
    return y * min(10 ** ((db - level(y)) / 20), 0.98 / max(1e-6, float(np.abs(y).max())))


# median F0 (Hz) of the first or last (end) 0.15 s that is voiced; None when unvoiced
def edge_f0(y, end, sr=SR):
    import parselmouth

    p = parselmouth.Sound(y.astype(np.float64), sr).to_pitch(time_step=0.01, pitch_floor=90, pitch_ceiling=700)
    f = p.selected_array["frequency"]
    t = p.xs()[f > 0]
    if len(t) < 2:
        return None
    return float(np.median(f[f > 0][t >= t[-1] - 0.15 if end else t <= t[0] + 0.15]))


# a child process dies with this one (PR_SET_PDEATHSIG): unloading the voice frees all its VRAM
def _with_parent():
    import signal

    ctypes.CDLL(None).prctl(1, signal.SIGKILL)


# ── Text ──

# Interjections spelled the way Chatterbox says them more reliably (the voice lab's normtext, without "Yaay" and
# "Whoaa", which did worse than the plain words in the review's spelling test)
SPELLING = [
    (r"\bTa-?da+h?\b", "Tah-dah"),
    (r"\bUh-oh\b", "Uh oh"),
    (r"\bHm+\b(\.\.\.|…)?", "Hmmm..."),
    (r"\bPss+t\b", "Psst"),
]
# The bare interjections (a whole sentence of one word): Chatterbox glitches on most of them said alone, far less
# at the head of a sentence. word, mood, what whisper must hear for a take to be kept
BARE = {
    "tada": ("Ta-da!", "neutral", r"ta-?da+h?|tah-?dah"),  # less exaggeration: fewer "Da-da"; "ta, da" is no good
    "whoa": ("Whoa!", "excited", r"whoa+|woah"),
    "yay": ("Yay!", "excited", r"ya+y+"),
    "oops": ("Oops!", "sad", r"w?hoops|oops"),
    "uhoh": ("Uh-oh!", "sad", r"uh-? ?oh"),
    "hmm": ("Hmm...", "neutral", r"h*m+h*m*"),
    "boing": ("Boing!", "excited", r"boi+ng|boeing"),
    "psst": ("Psst.", "neutral", r"ps+t"),
    # as he hits the ground in a fall (FaceBox.qml's ouchLines)
    "ouch": ("Ouch!", "sad", r"ouch"),
    "ow": ("Ow!", "sad", r"ow+"),
    "oof": ("Oof!", "sad", r"oo+f|ouf"),
    "owie": ("Owie!", "sad", r"owie|owey|ow-?ee"),
    # how his replies often start: replayed at once, the voice starts with the text while the rest is made
    "done": ("Done!", "happy", r"done"),
    "alldone": ("All done!", "happy", r"all done"),
    "beepboop": ("Beep boop!", "excited", r"beep[ -]?bo+p"),
    "yes": ("Yes!", "excited", r"yes+"),
    "okay": ("Okay!", "happy", r"okay|ok"),
    "goodnews": ("Good news!", "happy", r"good news"),
    "ooh": ("Ooh!", "excited", r"o+h+"),
}
CARRIER = " That is what Beemo says."
KEEP = 6  # takes kept per interjection
# hybrid-fish's Ta-da: like the take the user picked by ear (round 5's i01_tada_s2), whose "da" falls: it starts
# about 5 semitones over the "ta", goes 2 up at once, comes back down and stays level to its end, held 0.57 s.
# TADA_REF, that take as ta_da_shape measures it: the "ta"'s pitch (Hz), the "da"'s length (s), the "da"'s pitch at
# 10 even steps in semitones over the "ta". About 1 take in 100 comes out within TADA_NEAR of it: made in rounds of 16
# until KEEP do (8 rounds at most), and only those kept, fewer if so; none: the nearest whose "da" falls
TADA_SPELL = "Ta-daaa!"
TADA_REF = (223.0, 0.57, [4.6, 6.38, 7.3, 6.71, 5.16, 4.99, 5.01, 4.76, 4.96, 5.39])
TADA_NEAR = 2.6
# CTC splits his name ("BE MO"): one word for the checks
NAME_SPLIT = re.compile(r"\b(?:BE|BEE|BI|B) ?(?:MO|MOE|MOW|EMO|MORE|MOH)\b")


def bare(text):
    t = re.sub(r"[.!?…,\s]+$", "", text.strip()).lower()
    return next((k for k, (w, _, _) in BARE.items() if t == re.sub(r"[.!?…]+$", "", w).lower()), None)


def normtext(text):
    for pat, rep in SPELLING:
        text = re.sub(pat, rep, text, flags=re.I)
    return text


def letters(text):
    t = re.sub(r"[^A-Z' ]", " ", text.upper().replace("BMO", "BEEMO"))
    return " ".join(t.split())


def syllables(text):
    n = 0
    for w in re.findall(r"[A-Za-z']+", text.lower()):
        if w in ("bmo", "beemo"):
            n += 2
        elif w in ("psst", "shh", "hmm", "hmmm", "hm"):
            n += 1
        else:
            g = re.findall(r"[aeiouy]+", w)
            n += max(1, len(g) - (1 if w.endswith("e") and len(g) > 1 and not w.endswith(("le", "ee")) else 0))
    return n


def _lev(a, b):
    d = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        p, d[0] = d[0], i
        for j, cb in enumerate(b, 1):
            p, d[j] = d[j], min(d[j] + 1, d[j - 1] + 1, p + (ca != cb))
    return d[-1]


def _runs(b):
    out, c = [], 0
    for x in list(b) + [False]:
        if x:
            c += 1
        elif c:
            out.append(c)
            c = 0
    return out


# The voice lab's acoustic checks (glitch.py), on 10 ms frames: burst (loud, noise-flat frames where a vowel should
# be: the "krr" on Ta-da), f0jump (squeaks: three pitch jumps over 7 semitones; two were mostly the tracker slipping an
# octave on BMO's high voice in takes the user heard clean), dur (far longer or shorter than the text needs), gap (a long
# silence inside: babble after the line seemed over)
def acoustic(y, sr, text):
    import librosa
    import parselmouth

    y = y / max(1e-6, float(np.abs(y).max()))
    hop, win = int(0.01 * sr), int(0.025 * sr)
    db = 20 * np.log10(librosa.feature.rms(y=y, frame_length=win, hop_length=hop)[0] + 1e-9)
    idx = np.flatnonzero(db > db.max() - 35)
    span = (idx[-1] - idx[0] + 1) * 0.01 if len(idx) else 0.0
    gaps = float((np.diff(idx) * 0.01).max()) if len(idx) > 1 else 0.0
    expect = 0.2 * syllables(text) + 0.25 * len(re.findall(r"[.!?,;:]+\s+\S|\.\.\.", text)) + 0.1
    S = np.abs(librosa.stft(y, n_fft=1024, hop_length=hop, win_length=win)) + 1e-10
    flat = np.exp(np.mean(np.log(S), 0)) / np.mean(S, 0)
    n = min(len(flat), len(db))
    f0 = parselmouth.Sound(y.astype(np.float64), sr).to_pitch_ac(time_step=0.01, pitch_floor=75, pitch_ceiling=900)
    f0 = f0.selected_array["frequency"]
    both = (f0[1:] > 0) & (f0[:-1] > 0)
    st = np.abs(12 * np.log2(f0[1:][both] / f0[:-1][both]))
    return {
        "burst": any(r >= 3 for r in _runs((db[:n] > db.max() - 12) & (flat[:n] > 0.30))),
        "f0jump": int(np.sum(st > 7)) >= 3,
        "dur": span > 2.3 * expect + 0.7 or span < 0.35 * expect,
        "gap": gaps > 0.9,
    }


# What whisper.cpp hears in each take (lowercase, no punctuation), or None without whisper
def whisper(takes, sr):
    import tempfile

    import soundfile as sf

    cli = os.environ.get("BMO_WHISPER") or os.path.expanduser("~/.local/src/whisper.cpp/build/bin/whisper-cli")
    model = os.environ.get("BMO_WHISPER_MODEL") or os.path.expanduser(
        "~/.local/share/heybmo/models/ggml-large-v3-turbo-q5_0.bin"
    )
    if not takes or not os.path.exists(cli) or not os.path.exists(model):
        return None
    with tempfile.TemporaryDirectory() as d:
        files = []
        for i, z in enumerate(takes):
            pad = np.zeros(6400, np.float32)  # short clips without silence around make whisper invent words
            files.append(os.path.join(d, f"{i}.wav"))
            sf.write(files[-1], np.concatenate([pad, resample(z, sr, 16000), pad]), 16000, subtype="PCM_16")
        cmd = [cli, "-m", model, "-l", "en", "-nt", "-np", "-otxt"] + sum([["-f", f] for f in files], [])
        subprocess.run(cmd, capture_output=True, timeout=120)
        out = []
        for f in files:
            t = open(f + ".txt").read() if os.path.exists(f + ".txt") else ""
            out.append(" ".join(re.sub(r"[^\w' -]", " ", t.lower()).split()))
        return out


# ── RVC, back to bmo.onnx's timbre ──


class Rvc:
    def __init__(self, pitch=-2):
        self.p = subprocess.Popen(
            [os.path.join(RVC, "venv/bin/python"), os.path.join(HERE, "speech-rvc.py"), RVC, str(pitch)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
        )
        self.sr = json.loads(self.p.stdout.readline())["sr"]

    def convert(self, y, sr):
        self.p.stdin.write(json.dumps({"pcm": base64.b64encode(s16(y)).decode(), "sr": sr}) + "\n")
        self.p.stdin.flush()
        m = json.loads(self.p.stdout.readline())
        return resample(np.frombuffer(base64.b64decode(m["pcm"]), "<i2").astype(np.float32) / 32768, m["sr"], SR)


# ── The voices: generate(text, mood) -> float32 sound at their own rate (sr) ──


# Chatterbox maps its checkpoints (saved on CUDA) to the CPU only for "cpu" and "mps": elsewhere than CUDA, torch.load
# reads them to the CPU, and Chatterbox moves the models to the GPU after
def _checkpoints_to_cpu():
    import torch

    if TORCH_DEVICE != "cuda" and not getattr(torch.load, "bmo", False):
        load = torch.load
        torch.load = lambda *a, **kw: load(*a, **{**kw, "map_location": kw.get("map_location") or "cpu"})
        torch.load.bmo = True


class M3:
    def __init__(self, ref):
        from chatterbox.mtl_tts import ChatterboxMultilingualTTS

        _checkpoints_to_cpu()
        self.tts = ChatterboxMultilingualTTS.from_pretrained(device=TORCH_DEVICE, t3_model="v3")
        self.tts.prepare_conditionals(ref, exaggeration=1.0)
        self.sr = self.tts.sr
        flow = self.tts.s3gen.inference
        self.tts.s3gen.inference = lambda *a, **kw: flow(*a, **{**kw, "n_cfm_timesteps": FLOW_STEPS})
        # T3 in CUDA graphs (speech_t3.py): plain ones at once, compiled ones between replies once torch.compile's
        # cache is filled, by a process of its own the first time (~35 s); T3.inference stays if the graphs fail
        self.t3 = self.child = None
        try:
            import torch
            from speech_t3 import GraphT3, filled

            if DEVICE == "cuda" and torch.cuda.is_bf16_supported():  # CUDA graphs: NVIDIA's only
                self.t3 = GraphT3(self.tts.t3)
                self.t3.plain()
                self.tts.t3.inference = self.t3.inference
                self.cold = not os.path.exists(filled())
        except Exception as e:
            print(f"bmo voice: T3 stays as it is ({e})", file=sys.stderr)
            self.t3 = None

    # between replies (the main thread: a child it starts dies with it): the cache filled, then the next compiled
    # graph (about a second each); False once there is nothing left to do
    def idle(self):
        from speech_t3 import filled

        if self.t3 is None:
            return False
        if self.cold and not self.child:
            os.makedirs(os.path.dirname(filled()), exist_ok=True)
            self.child = subprocess.Popen(
                [sys.executable, os.path.join(HERE, "speech_t3.py")],
                env={**os.environ, "TORCHINDUCTOR_COMPILE_THREADS": "4"},
                stdout=subprocess.DEVNULL,
                stderr=open(filled() + ".log", "w"),
                preexec_fn=_with_parent,
            )
        if self.child:
            if self.child.poll() is None:
                return True  # still filling the cache
            if self.child.returncode != 0:
                last = open(filled() + ".log").read().strip().splitlines()[-1:]
                print(f"bmo voice: T3 not compiled ({self.child.returncode} {' '.join(last)})", file=sys.stderr)
                self.t3 = None
                return False
            self.child, self.cold = None, False
        try:
            if self.t3.compile_next():
                return True
            print("bmo voice: T3 compiled", file=sys.stderr)
        except Exception as e:  # torch.compile needs a C compiler: without one, the plain graphs stay
            print(f"bmo voice: T3 not compiled ({e})", file=sys.stderr)
        self.t3 = None
        return False

    def generate(self, text, mood):
        ex, cfg = MOODS.get(mood, MOODS["excited"])  # no mood: C2's setting, the one the user picked by ear
        y = self.tts.generate(text, language_id="en", exaggeration=ex, cfg_weight=cfg, temperature=0.8)
        return y.squeeze(0).numpy()


# Chatterbox Nano (a GPT-2 small T3 and a 2-step S3Gen, about 3 GB): the quickest, a little less exact than M3 (4%
# of words wrong for whisper, M3 2%) and without its moods
class Nano:
    def __init__(self, ref):
        from chatterbox.tts_turbo import ChatterboxTurboTTS

        _checkpoints_to_cpu()
        self.tts = ChatterboxTurboTTS.from_pretrained(device=TORCH_DEVICE, nano=True)
        self.tts.prepare_conditionals(ref)
        self.sr = self.tts.sr

    def generate(self, text, mood):
        return self.tts.generate(text).squeeze(0).numpy()


# fish-speech reads the mood from the words and their punctuation: it has no knob for it
class Fish:
    def __init__(self, ref):
        d = os.path.join(HOME, "fish")
        self.p = subprocess.Popen(
            [os.path.join(d, "venv/bin/python"), os.path.join(HERE, "speech-fish.py"), d, ref],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
        )
        line = self.p.stdout.readline()
        if not line:
            raise RuntimeError("fish-speech did not start")
        self.rate = json.loads(line)["sr"]
        self.sr = SR  # its 44.1 kHz brought down at once: the checks are tuned for 24 kHz

    def generate(self, text, mood):
        self.p.stdin.write(json.dumps({"text": text}) + "\n")
        self.p.stdin.flush()
        m = json.loads(self.p.stdout.readline())
        return resample(np.frombuffer(base64.b64decode(m["pcm"]), "<i2").astype(np.float32) / 32768, self.rate, SR)


# a voice whose sound goes through RVC
class Converted:
    def __init__(self, voice, rvc):
        self.voice, self.rvc = voice, rvc

    def generate(self, text, mood):
        return self.rvc.convert(self.voice.generate(text, mood), SR)


# ── The expressive voice, checked ──


class Expressive:
    # speak=False: only the interjection takes are made (`--takes`)
    def __init__(self, speak=True):
        import torch
        from transformers import Wav2Vec2ForCTC, Wav2Vec2Processor

        self.torch = torch
        self.sr = SR
        self.proc = Wav2Vec2Processor.from_pretrained("facebook/wav2vec2-base-960h")
        self.ctc = Wav2Vec2ForCTC.from_pretrained("facebook/wav2vec2-base-960h").to(TORCH_DEVICE).eval()
        self.vocab = self.proc.tokenizer.get_vocab()
        self.rvc, self.last, self.ends = None, {}, {}
        self.cache = os.path.join(HOME, "cache", TAKES)
        if HYBRID:
            self.fill_cache()  # before M3 loads: fish-speech and M3 are never in VRAM together for long
        if not speak:
            return
        if VOICE == "fish":
            self.voice = Fish("fish")
        elif VOICE == "fast":
            self.voice = Nano(os.path.join(HOME, "fish/fish.wav"))
        else:
            self.voice = M3(os.path.join(HOME, "fish/fish.wav" if VOICE == "hybrid-fish" else "ref.wav"))
        self.sr = self.voice.sr
        if USE_RVC:
            try:
                self.rvc = Rvc()
            except Exception as e:  # no RVC: Chatterbox's own timbre
                print(f"bmo voice: no RVC ({e})", file=sys.stderr)
        self.say("Hi there, friend.", "neutral")  # the first generation is slower: paid before it is used
        if not HYBRID:
            self.fill_cache()

    def generate(self, text, mood):
        return self.voice.generate(text, mood)

    # between replies: the voice's own work (M3 compiles T3); False once there is none
    def idle(self):
        return self.voice.idle() if hasattr(self.voice, "idle") else False

    # the interjection at the head of a carrier sentence, cut at the CTC timings of the gap after it; None if the
    # whole take fails its check
    def carried(self, word, mood, maker=None, spell=None):
        said = spell or normtext(word)
        text = said + CARRIER
        y = (maker or self).generate(text, mood)
        lp = self.emissions(y)
        if not self.passes(y, text, lp):
            return None
        gaps = [m for m in self.align(text, lp) if m[0] == " "]
        n = len(letters(said).split())
        if len(gaps) < n:
            return None
        z = y[: int((gaps[n - 1][1] + min(gaps[n - 1][2], 0.25)) * self.sr)].copy()
        fade = min(len(z), int(0.03 * self.sr))
        z[len(z) - fade :] *= np.linspace(1, 0, fade)
        return z

    # how far a Ta-da is from TADA_REF (lower is nearer), and whether its "da" falls like it: at its highest in its
    # first half, a semitone or more under that by the end, and not going up again over its last 15% (s2's own end
    # rises 0.3 semitone as it fades). The "ta" and the "da" are split at the stop between them (the longest stretch
    # 20 dB under the loudest); none: not a Ta-da like it
    @staticmethod
    def ta_da_shape(z, sr=SR):
        import parselmouth

        hop = int(0.01 * sr)
        n = len(z) // hop
        db = 10 * np.log10((z[: n * hop].reshape(n, hop) ** 2).mean(1) + 1e-12)
        db -= db.max()
        on = np.flatnonzero(db > -35)
        quiet = np.flatnonzero(db[on[0] : on[-1]] < -20) + on[0]
        stop = max(np.split(quiet, np.flatnonzero(np.diff(quiet) > 1) + 1), key=len)
        if len(stop) < 3:
            return 99.0, False
        p = parselmouth.Sound(z.astype(np.float64), sr).to_pitch(time_step=0.01, pitch_floor=90, pitch_ceiling=700)
        f, i = p.selected_array["frequency"], np.minimum((p.xs() / 0.01).astype(int), n - 1)
        strong = (f > 0) & (db[i] > -15)  # the voiced frames, not the fading ends
        ta, da = f[strong & (i < stop[0])], np.flatnonzero(strong & (i > stop[-1]))
        if len(ta) < 3 or len(da) < 8:
            return 99.0, False
        ta_hz, ref_hz, ref_len, ref = float(np.median(ta)), *TADA_REF
        st, u = 12 * np.log2(f[da] / ta_hz), (da - da[0]) / (da[-1] - da[0])
        c, length = np.interp(np.linspace(0, 1, 10), u, st), (da[-1] - da[0] + 1) * 0.01
        near = float(np.sqrt(np.mean((c - ref) ** 2)) + 4 * abs(np.log(length / ref_len)))
        near += abs(12 * np.log2(ta_hz / ref_hz)) / 3
        end = np.median(st[u >= 0.85]) - np.median(st[(u >= 0.6) & (u < 0.85)])
        falls = u[np.argmax(st)] <= 0.5 and st.max() - np.median(st[u >= 0.75]) >= 1 and end <= 0.6
        return near, bool(falls)

    # once per voice: up to KEEP takes of each bare interjection that whisper hears right (whisper.cpp, installed for
    # dictation; without it, takes that pass the checks). A hybrid's come from fish-speech (through RVC for
    # bmo.onnx's timbre, before they are checked), which is unloaded once they are made
    def fill_cache(self):
        import soundfile as sf

        os.makedirs(self.cache, exist_ok=True)
        made = os.listdir(self.cache)
        # heyBMO's own takes (assets/voice/expressive) of a word added since: copied, not made again
        shipped = os.path.join(HERE, "..", "..", "assets", "voice", "expressive", TAKES)
        for f in sorted(os.listdir(shipped)) if os.path.isdir(shipped) else []:
            if f.endswith(".wav") and not any(m.startswith(f.rsplit("_", 1)[0] + "_") for m in made):
                shutil.copy(os.path.join(shipped, f), self.cache)
        # a shipped take's mouth marks go with it (a take made here has the same name, and often the same length)
        for f in sorted(os.listdir(shipped)) if os.path.isdir(shipped) else []:
            wav = os.path.join(self.cache, f[:-5] + ".wav")
            if f.endswith(".json") and not os.path.exists(os.path.join(self.cache, f)) and os.path.exists(wav):
                if filecmp.cmp(wav, os.path.join(shipped, f[:-5] + ".wav"), shallow=False):
                    shutil.copy(os.path.join(shipped, f), self.cache)
        made = os.listdir(self.cache)
        if all(any(f.startswith(tok + "_") for f in made) for tok in BARE):
            return  # each one made before (tok_none: no take was good, not tried again)
        maker = rvc = None
        try:
            if HYBRID:
                maker = Fish("fish")
                if VOICE == "hybrid-bmo":  # the whole carrier through RVC, then checked and cut: short clips convert badly
                    rvc = Rvc(FISH_TO_BMO_PITCH)
                    maker = Converted(maker, rvc)
            for tok, (word, mood, heard) in BARE.items():
                if any(f.startswith(tok + "_") for f in os.listdir(self.cache)):
                    continue  # made before (tok_none: no take was good, not tried again)

                def heard_right(new):
                    hyps = whisper(new, self.sr)
                    if hyps is None:
                        return new
                    # "beep-boop-bent" is three words: a take that kept a piece of its carrier
                    return [z for z, h in zip(new, hyps) if re.search(rf"\b(?:{heard})\b", h) and len(re.split(r"[\s-]+", h)) <= 2]

                takes = []
                if TAKES == "hybrid-fish" and tok == "tada":
                    scored = []
                    for _ in range(8):
                        new = [self.carried(word, mood, maker, TADA_SPELL) for _ in range(16)]
                        scored += [(*self.ta_da_shape(z), z) for z in heard_right([z for z in new if z is not None])]
                        if sum(near <= TADA_NEAR and falls for near, falls, _ in scored) >= KEEP:
                            break
                    scored.sort(key=lambda p: p[0])
                    takes = [z for near, falls, z in scored if near <= TADA_NEAR and falls]
                    takes = takes or [z for _, falls, z in scored if falls][:1]
                for _ in range(0 if takes else 3):  # three rounds of six takes at most
                    new = [z for z in (self.carried(word, mood, maker) for _ in range(6)) if z is not None]
                    takes += heard_right(new)
                    if len(takes) >= KEEP:
                        break
                for i, z in enumerate(takes[:KEEP]):
                    sf.write(os.path.join(self.cache, f"{tok}_{i}.wav"), z, self.sr, subtype="PCM_16")
                if not takes:
                    open(os.path.join(self.cache, f"{tok}_none"), "w").close()
                print(f"bmo voice: {len(takes[:KEEP])} takes of {word} kept", file=sys.stderr)
            open(os.path.join(self.cache, "done"), "w").close()
        except Exception as e:  # an interjection added later, and fish-speech gone: said like any word instead
            print(f"bmo voice: interjection takes not made ({e})", file=sys.stderr)
        finally:
            for child in (getattr(maker, "voice", maker), rvc):
                if child:
                    child.p.kill()
                    child.p.wait()

    def takes(self, tok):
        files = os.listdir(self.cache) if os.path.isdir(self.cache) else []
        return sorted(f for f in files if f.startswith(tok + "_") and f.endswith(".wav"))

    # a kept take of tok, not the one played last; before a sentence (after: its sound), one whose last pitch is
    # near the sentence's first
    def cached(self, tok, after=None):
        import random

        import soundfile as sf

        files = [f for f in self.takes(tok) if f != self.last.get(tok)] or self.takes(tok)
        if not files:
            return None
        start = edge_f0(after, end=False) if after is not None else None

        def miss(f):  # semitones from the take's end to the sentence's start
            if f not in self.ends:
                y, sr = sf.read(os.path.join(self.cache, f), dtype="float32")
                self.ends[f] = edge_f0(y, True, sr)
            return abs(12 * np.log2(start / self.ends[f])) if self.ends[f] else 99

        if start:  # at random among those within 2 semitones of the nearest: still not always the same take
            best = min(map(miss, files))
            files = [f for f in files if miss(f) <= best + 2]
        f = random.choice(files)
        self.last[tok] = f
        y = sf.read(os.path.join(self.cache, f), dtype="float32")[0]
        on = np.flatnonzero(np.abs(y) > 0.03 * np.abs(y).max())  # from its first sound: an Ouch lands on the hit
        self.cut = max(0, on[0] - int(0.02 * SR))
        return y[self.cut :]

    # the mouth marks shipped with the take cached() gave last, from where it was cut; None without them
    def take_marks(self, tok):
        try:
            marks = json.load(open(os.path.join(self.cache, self.last[tok][:-4] + ".json")))["marks"]
        except (OSError, ValueError, KeyError):
            return None
        cut = self.cut / self.sr
        return [[c, round(max(0.0, s - cut), 3), round(d - max(0.0, cut - s), 3)] for c, s, d in marks if s + d > cut]

    # letter timings as the mouth's phonemes (speech_marks.py); the letters themselves if the phonemizer is gone
    def phonemes(self, text, marks):
        try:
            return phoneme_marks(marks, light.phonemes(text))
        except Exception as e:
            print(f"bmo voice: no phonemes for the mouth ({e})", file=sys.stderr)
            return marks

    def emissions(self, y):
        import librosa

        x = librosa.resample(y, orig_sr=self.sr, target_sr=16000)
        inp = self.proc(x, sampling_rate=16000, return_tensors="pt").input_values.to(TORCH_DEVICE)
        with self.torch.inference_mode():
            return self.torch.log_softmax(self.ctc(inp).logits[0].float(), -1).cpu().numpy()  # 20 ms frames

    # the take says the text (a CTC transcript close to it) and has no acoustic glitch
    def passes(self, y, text, lp):
        hyp = NAME_SPLIT.sub("BEEMO", self.proc.decode(lp.argmax(-1)))
        if len(text.split()) <= 2:  # an interjection alone: CTC cannot spell it, so only no extra words
            ok = len(hyp.split()) <= 2
        else:
            ref = letters(text).replace(" ", "")
            ok = _lev(ref, re.sub(r"[^A-Z']", "", hyp.upper())) / max(1, len(ref)) <= MAX_CER
            h, t = hyp.split(), letters(text).split()
            if len(h) > len(t) > 0 and _lev(h[1], t[0]) < _lev(h[0], t[0]) and _lev(h[0] + h[1], t[0]) > 1:
                ok = False  # a word made up before the first one ("Aye! Beemo fixed…"); CTC's split words are fine
                # ("BLUE TOOTH" for "Bluetooth")
        return ok and not any(acoustic(y, self.sr, text).values())

    # letter timings by CTC forced alignment (Viterbi over the same emissions): [[letter, start, dur], ...]. CTC
    # marks a letter on one frame or two, so each one lasts until the next starts, like Piper's phonemes
    def align(self, text, lp):
        t = letters(text)
        seq = [self.vocab["|"] if c == " " else self.vocab.get(c, self.vocab["<unk>"]) for c in t]
        if not seq or lp.shape[0] < len(seq):
            return []
        first, last = viterbi(lp, seq, self.vocab["<pad>"])
        ks = [k for k in range(len(seq)) if first[k] is not None]
        ends = [first[k] for k in ks[1:]] + [last[ks[-1]] + 1] if ks else []
        return [[t[k].lower(), round(first[k] * 0.02, 3), round((e - first[k]) * 0.02, 3)] for k, e in zip(ks, ends)]

    # -> (float32 sound at SR, letter timings, tries: 0 for a kept take), or (None, None, tries) when no take
    # passed in time
    def say(self, text, mood, after=None):
        # a sentence that starts with a kept interjection ("Ta-da! Beemo fixed it.", "Whoa, that's a lot!") replays
        # it, then says the rest
        head = re.split(r"(?<=[.!?…,])\s+", text.strip(), maxsplit=1)
        tok = bare(head[0])
        if len(head) == 2 and tok and self.takes(tok):
            y1, m1, tries = self.say(head[1], mood)
            if y1 is None:
                return None, None, tries
            y0, m0, _ = self.say(head[0], mood, y1)
            a, b = len(y0) / SR, 0.12  # with the take's own tail, about the pause M3 makes there itself (0.3 s)
            gap = [[" ", round(a, 3), b]]
            return np.concatenate([y0, np.zeros(int(b * SR), np.float32), y1]), m0 + gap + [
                [c, round(s + a + b, 3), d] for c, s, d in m1
            ], tries
        tok = bare(text)
        y = self.cached(tok, after) if tok else None
        marks = self.take_marks(tok) if y is not None else None
        lp, tries = None, 0
        t0 = time.perf_counter()
        while y is None:
            tries += 1
            t1 = time.perf_counter()
            if tok:
                y = self.carried(BARE[tok][0], BARE[tok][1])
            else:
                y = self.generate(normtext(text), mood)
                lp = self.emissions(y)
                if not self.passes(y, normtext(text), lp):
                    y = None
            took = time.perf_counter() - t1
            if y is None and (tries > RETRIES or time.perf_counter() - t0 + took > BUDGET_S):
                return None, None, tries
        if marks is None:
            marks = self.phonemes(BARE[tok][0] if tok else text, self.align(normtext(text), self.emissions(y) if tok else lp))
        if self.rvc:
            try:
                y = self.rvc.convert(y, self.sr)
            except Exception as e:
                print(f"bmo voice: RVC stopped ({e})", file=sys.stderr)
                self.rvc = None
        y = resample(y, self.sr, SR)
        if tok:  # an interjection at its sentence's loudness (alone: a sentence's usual one), a touch over or under
            return fitted(y, (level(after[:SR]) if after is not None else LINE_DB) + LOUDER.get(tok, 0)), marks, tries
        return y * (0.8 / max(1e-6, float(np.abs(y).max()))), marks, tries


light = None  # the light voice (main starts it): what the expressive one cannot say, and the phonemizer
engine = None
loaded = threading.Event()  # the load ended: engine is the voice, or None if it failed


def load():
    global engine
    try:
        engine = Expressive()
        print("bmo voice: expressive voice ready", file=sys.stderr)
    except Exception as e:  # no GPU, no weights, out of memory: the light voice goes on saying everything
        print(f"bmo voice: expressive voice failed to load ({e})", file=sys.stderr)
    finally:
        loaded.set()


# A reply's first sentence that starts with a kept interjection ("Done! Beemo turned it off."): the take plays at once,
# at a sentence's usual loudness, while the rest is made (later ones are matched to their sentence instead); the rest
def opening(job, text):
    head = re.split(r"(?<=[.!?…,])\s+", text.strip(), maxsplit=1)
    tok = bare(head[0])
    if len(head) < 2 or not tok or not engine.takes(tok):
        return text
    y, marks, tries = engine.say(head[0], job.get("mood"))
    if y is None:
        return text
    y = np.concatenate([y, np.zeros(int(0.12 * SR), np.float32)])  # with the take's tail, about M3's own pause there
    emit({"type": "chunk", "id": job["id"], "pcm": base64.b64encode(s16(y)).decode(),
          "phonemes": marks, **mood_of(job), "engine": "expressive", "tries": tries})
    return head[1]


# The takes made here have no mouth marks of their own yet (the shipped ones come with theirs): speech_align.py times
# their sounds on the recordings, apart from the voice, at the lowest priority. take_marks reads what it wrote at the
# next use of a take; until then, and without its model, a take has the letter timings
def mark_takes(wait=False):
    cache = os.path.join(HOME, "cache", TAKES)
    files = os.listdir(cache) if os.path.isdir(cache) else []
    if all(f[:-4] + ".json" in files for f in files if f.endswith(".wav")):
        return
    p = subprocess.Popen(
        [sys.executable, os.path.join(HERE, "speech_align.py"), cache], stdout=sys.stderr, preexec_fn=_with_parent
    )
    if wait:
        p.wait()


def main():
    global light
    light = Light(SR)
    threading.Thread(target=reader, daemon=True).start()
    threading.Thread(target=load, daemon=True).start()
    emit({"type": "ready", "sr": SR})
    busy, opened = True, None  # the voice has work of its own between replies; the reply whose first piece went
    marked = False  # the takes' mouth marks, looked at once, when the voice first has nothing to do
    while True:
        try:
            job = jobs.get(timeout=0.5 if busy else None)
        except queue.Empty:
            busy = engine.idle() if engine else True
            if not busy and not marked:
                marked = True
                mark_takes()
            continue
        if job is None:
            break
        wait_loaded(job, loaded)
        for text in pieces(job["text"]):
            if dropped(job):
                break
            y, marks, tries = None, None, 0
            try:  # out of VRAM, a CUDA error, odd audio: the light voice says this sentence, the worker goes on
                if engine and job["id"] != opened:
                    text = opening(job, text)
                opened = job["id"]
                if engine:
                    y, marks, tries = engine.say(text, job.get("mood"))
            except Exception as e:
                print(f"bmo voice: {e}", file=sys.stderr)
            if dropped(job):
                break
            if y is None:
                for pcm, ph in light.say(text):
                    emit({"type": "chunk", "id": job["id"], "pcm": base64.b64encode(s16(pcm)).decode(),
                          "phonemes": ph, **mood_of(job), "engine": "light", "tries": tries})
            else:
                emit({"type": "chunk", "id": job["id"], "pcm": base64.b64encode(s16(y)).decode(),
                      "phonemes": marks, **mood_of(job), "engine": "expressive", "tries": tries})
        emit({"type": "done", "id": job["id"]})


if __name__ == "__main__":
    if "--takes" in sys.argv:  # the installer: make the interjection takes and their mouth marks now, then quit
        Expressive(speak=not HYBRID)
        mark_takes(wait=True)
    elif "--load" in sys.argv:  # a load alone, then quit: it fills CUDA's cache (install/prefill.ts)
        Expressive()
    else:
        main()
