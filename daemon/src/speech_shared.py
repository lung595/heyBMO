"""What the expressive voices' workers share (speech-expressive.py, speech-voxcpm2.py): the protocol's channel, the
sentences that wait and their cancel, the light voice's child and the sound's format. Import it before anything heavy:
it keeps stdout for the protocol."""

import base64
import json
import os
import queue
import re
import subprocess
import sys
import threading
import time
from math import gcd

PROTO = sys.stdout  # the protocol's channel: anything a library prints goes to stderr
sys.stdout = sys.stderr

import numpy as np  # noqa: E402
from scipy.signal import resample_poly  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
HOME = os.environ.get("BMO_EXPRESSIVE") or os.path.expanduser("~/.local/share/heybmo/expressive")
os.environ.setdefault("HF_HUB_OFFLINE", "1")  # the weights are installed: never download while BMO talks
os.environ.setdefault("TQDM_DISABLE", "1")  # the models' progress bars would fill the daemon's log
# torch.compile's kernels, kept: compiled again only when torch or the code changes (~60 s instead of ~10 s)
os.environ.setdefault("TORCHINDUCTOR_CACHE_DIR", os.path.expanduser("~/.cache/heybmo/inductor"))
# a reply that comes while the voice still loads (from the Island opening) waits for it, at most this
# long: the light voice would say it at once, but it is another voice, and the user hears it as a worse one
LOAD_WAIT_S = float(os.environ.get("BMO_VOICE_LOAD_WAIT_S", "40"))
lock = threading.Lock()
jobs = queue.Queue()
generation = 0  # a cancel bumps it: a job from an older generation stops


def emit(obj):
    with lock:
        PROTO.write(json.dumps(obj, ensure_ascii=False) + "\n")
        PROTO.flush()


def reader():
    global generation
    for line in sys.stdin:
        try:
            msg = json.loads(line)
        except ValueError:
            continue
        if msg.get("type") == "cancel":
            generation += 1
            while not jobs.empty():
                jobs.get_nowait()
        elif msg.get("type") == "say":
            jobs.put({**msg, "gen": generation, "at": time.monotonic()})
    jobs.put(None)  # stdin closed: finish what waits, then quit


def dropped(job):
    return job["gen"] != generation


# loaded: an Event set once the load ended, well or not
def wait_loaded(job, loaded, most=LOAD_WAIT_S):
    # a line of a fall or a gag is said at once, by the light voice if need be (which has no French)
    if job.get("now") and job.get("lang") != "fr":
        return
    # from when it came: a reply's sentences wait together, not one after the other
    end = job["at"] + most  # in steps: a cancel frees the queue for the next job at once
    while not dropped(job) and not loaded.wait(0.1) and time.monotonic() < end:
        pass


# a sentence's sound (float32) and its phonemes, sent with its mood, which the mouth plays; more: what a voice adds
def chunk(job, y, phonemes, engine, **more):
    mood = {"mood": job["mood"]} if job.get("mood") else {}
    emit({"type": "chunk", "id": job["id"], "pcm": base64.b64encode(s16(y)).decode(), "phonemes": phonemes, **mood,
          "engine": engine, **more})


def resample(y, sr_from, sr_to):
    if sr_from == sr_to:
        return y
    g = gcd(sr_from, sr_to)
    try:
        return resample_poly(y, sr_to // g, sr_from // g).astype(np.float32)
    except AttributeError:
        # scipy looks for torch.Tensor while load() still imports torch (a sentence said by the light voice then):
        # a plain interpolation, rather than the worker dying with the sentence
        n = round(len(y) * sr_to / sr_from)
        return np.interp(np.arange(n) * sr_from / sr_to, np.arange(len(y)), y).astype(np.float32)


def s16(y):
    return (np.clip(y, -1, 1) * 32767).astype("<i2").tobytes()


# The text's sentences, one under eight words joined to the next (short ones are where the voices glitch most)
def pieces(text):
    out = []
    for s in re.split(r"(?<=[.!?…])\s+", text.strip()):
        if out and len(out[-1].split()) < 8:
            out[-1] += " " + s
        elif s:
            out.append(s)
    return out


# the light voice has French too, once its model is installed (speech.ts gives its path)
FRENCH = os.path.isfile(os.environ.get("BMO_VOICE_MODEL_FR", ""))


# The light voice, a child process, for what the expressive one cannot say; its sound comes back at rate sr
class Light:
    def __init__(self, sr):
        self.out = sr
        python = os.environ.get("BMO_PIPER") or os.path.expanduser("~/.local/share/heybmo/piper/bin/python")
        self.p = subprocess.Popen(
            [python, os.path.join(HERE, "speech-worker.py")], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True
        )
        self.sr = json.loads(self.p.stdout.readline())["sr"]
        self.n = 0
        # the load thread asks phonemes while the main thread says a line: each reads the child's stdout to its own
        # answer and drops the rest, so one at a time
        self.lock = threading.Lock()

    # the text's phonemes (espeak IPA, one character each), without a sound
    def phonemes(self, text, lang="en"):
        with self.lock:
            self.n += 1
            jid = f"p{self.n}"
            self.p.stdin.write(json.dumps({"type": "phonemes", "id": jid, "text": text, "lang": lang}) + "\n")
            self.p.stdin.flush()
            for line in self.p.stdout:
                m = json.loads(line)
                if m.get("id") == jid:
                    return list(m["phonemes"])
            return []

    # -> [(float32 sound at the worker's rate, Piper's phonemes)], one per sentence
    def say(self, text, lang="en"):
        with self.lock:
            self.n += 1
            jid = f"l{self.n}"
            self.p.stdin.write(json.dumps({"type": "say", "id": jid, "text": text, "lang": lang}) + "\n")
            self.p.stdin.flush()
            out = []
            for line in self.p.stdout:
                m = json.loads(line)
                if m.get("id") != jid:
                    continue
                if m["type"] == "done":
                    break
                y = np.frombuffer(base64.b64decode(m["pcm"]), "<i2").astype(np.float32) / 32768
                out.append((resample(y, self.sr, self.out), m["phonemes"]))
            return out
