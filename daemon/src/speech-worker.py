"""BMO's voice: Piper with assets/voice/bmo.onnx, kept warm by the daemon (speech.ts) as long as it runs. A sentence
with "lang": "fr" is said by a French voice instead (BMO_VOICE_MODEL_FR), loaded at the first one.

stdin, JSON lines:  {"type": "say", "id": "r3", "text": "...", "mood": "happy"}  |  {"type": "cancel"}
                    {"type": "phonemes", "id": "p1", "text": "...", "lang": "fr"}  (the expressive voice asks: no
                    sound; lang: English without it)
stdout, JSON lines: {"type": "ready", "sr": 22050}
                    {"type": "chunk", "id": "r3", "pcm": "<base64 s16le mono>", "phonemes": [["h", 0.0, 0.09], ...]}
                    {"type": "done", "id": "r3"}
                    {"type": "phonemes", "id": "p1", "phonemes": "hˈeɪ ðˈɛɹ"}
A chunk comes with the mood its text was sent with: the mouth plays it. One chunk per sentence (Piper splits them); phonemes are espeak IPA with their start and length in seconds,
from the alignments Piper exposes when the model is patched in memory (include_alignments). The model comes
from BMO_VOICE_MODEL. A cancel drops what waits and stops the current text at its next sentence.
"""

import base64
import ctypes
import json
import os
import queue
import sys
import threading

ctypes.CDLL(None).prctl(15, b"bmo-voice-lite", 0, 0, 0)  # PR_SET_NAME, first: the process list shows BMO Voice Lite
PROTO = sys.stdout  # the protocol's channel: anything a library prints goes to stderr
sys.stdout = sys.stderr

import onnxruntime  # noqa: E402
from piper_tts import PiperVoice, SynthesisConfig  # noqa: E402

MODEL = os.environ.get("BMO_VOICE_MODEL") or os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "../../assets/voice/bmo.onnx"
)
# calmer than the voice's own 0.667 / 0.8: fewer garbled short words ("Oops!"), see the voice lab's report
CONFIG = SynthesisConfig(noise_scale=0.4, noise_w_scale=0.5, volume=0.8)

# 4 threads, not one per core: 0.24 CPU-s a sentence instead of 0.65 for 62 ms instead of 42 (Core Ultra, 16 cores).
# Spinning stays on: off, it was slower for no CPU saved. PiperVoice.load takes no session options: its
# SessionOptions are ours for the time it loads
_options = onnxruntime.SessionOptions


def _four_threads():
    o = _options()
    o.intra_op_num_threads = 4
    return o


onnxruntime.SessionOptions = _four_threads
voice = PiperVoice.load(MODEL, include_alignments=True)
onnxruntime.SessionOptions = _options
SR = voice.config.sample_rate
lock = threading.Lock()


french = None


def speaker(lang):
    global french
    if lang != "fr":
        return voice
    if not french:
        onnxruntime.SessionOptions = _four_threads
        french = PiperVoice.load(os.environ["BMO_VOICE_MODEL_FR"], include_alignments=True)
        onnxruntime.SessionOptions = _options
    return french


def emit(obj):
    with lock:
        PROTO.write(json.dumps(obj, ensure_ascii=False) + "\n")
        PROTO.flush()


# This voice often puts a long silence on a sentence's start mark (0.2 to 1.4 s, more on later sentences) and
# some on its end mark: both are cut to a short breath, from the sound and from the timings together
HEAD = int(0.04 * SR)
TAIL = int(0.1 * SR)


def trimmed(pcm, al):
    if al and al[0][0] == "^" and al[0][1] > HEAD:
        cut = al[0][1] - HEAD
        pcm, al[0][1] = pcm[cut * 2 :], HEAD
    if al and al[-1][0] == "$" and al[-1][1] > TAIL:
        cut = al[-1][1] - TAIL
        pcm, al[-1][1] = pcm[: len(pcm) - cut * 2], TAIL
    return pcm, al


# the text's phonemes alone, its sentences one after the other. The voice is English: French is espeak's, for a
# sentence VoxCPM2 says
def phonemes(text, lang):
    own = voice.config.espeak_voice
    voice.config.espeak_voice = "fr" if lang == "fr" else own
    try:
        return " ".join("".join(s) for s in voice.phonemize(text))
    finally:
        voice.config.espeak_voice = own


jobs = queue.Queue()
generation = 0  # a cancel bumps it: a job from an older generation stops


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
        elif msg.get("type") in ("say", "phonemes"):
            jobs.put({**msg, "gen": generation})
    jobs.put(None)  # stdin closed: finish what waits, then quit


threading.Thread(target=reader, daemon=True).start()
for _ in voice.synthesize("Hi.", CONFIG):  # the first call is slower: paid before ready
    pass
emit({"type": "ready", "sr": SR})
while True:
    job = jobs.get()
    if job is None:
        break
    if job["gen"] != generation:
        continue
    if job["type"] == "phonemes":
        emit({"type": "phonemes", "id": job["id"], "phonemes": phonemes(job["text"], job.get("lang"))})
        continue
    for ch in speaker(job.get("lang")).synthesize(job["text"], CONFIG, include_alignments=True):
        if job["gen"] != generation:
            break
        pcm, al = trimmed(ch.audio_int16_bytes, [[pa.phoneme, pa.num_samples] for pa in ch.phoneme_alignments or []])
        t, ph = 0, []
        for p, n in al:
            ph.append([p, round(t / SR, 4), round(n / SR, 4)])
            t += n
        mood = {"mood": job["mood"]} if job.get("mood") else {}
        emit({"type": "chunk", "id": job["id"], "pcm": base64.b64encode(pcm).decode(), "phonemes": ph, **mood})
    emit({"type": "done", "id": job["id"]})
