"""BMO's voice cloned from clips of your own: VoxCPM2 (openbmb/VoxCPM2, Apache-2.0) goes on from a real clip of the
wanted mood, behind the same protocol as speech-expressive.py, so speech.ts runs either one (Settings › Expressive
voice › VoxCPM2). It needs CUDA, or an Intel GPU (XPU), and about 6 GB of its memory. The clips are played slower
before they are cloned, and what the model says is played faster by as much: a high voice comes out more alive so.

stdin, JSON lines:  {"type": "say", "id": "u3", "text": "...", "mood": "excited", "lang": "en"}  |  {"type": "cancel"}
stdout, JSON lines: {"type": "ready", "sr": 48000}
                    {"type": "chunk", "id": "u3", "pcm": "<base64 s16le mono>", "phonemes": [["t", 0.1, 0.05], ...],
                     "more": true, "mood": "excited", "engine": "expressive"}
                    {"type": "failed"}  (the voice could not load: the light one goes on)
                    {"type": "done", "id": "u3"}  (with "failed": true when the loaded voice could not say a sentence)
A sentence comes in chunks of about 0.1 s, each sent as the model gives it; more: it goes on from the chunk before. The
phonemes are the whole sentence's so far, from its start, placed better at each chunk (speech_marks.py's spread).
It is ready at once: while the voice loads (10 to 30 s, over a minute the first time) a reply waits, and what the voice cannot say (files missing or
wrong, out of memory, an error) the light voice says, a child process (speech_shared.py): in French only with its French model,
which also says a French reply that comes more than half a second before the load ends. Without it, a French sentence stays
unsaid.

Files, in BMO_EXPRESSIVE/voxcpm2: venv/ (this python: voxcpm), hf/ (HF_HOME: the model) and voice/, the clips and
voice.json, which holds every setting of the voice (CONTRIBUTING.md, "Make a VoxCPM2 voice"):
  reference  the clip that gives the timbre
  moods      {mood: {"clip": file, "text": its exact words}}, neutral at least: the clip each mood goes on from
  slow       the speed the clips are cloned at (1: as they are, 0.67: a third slower)
  cfg, steps the model's guidance and its diffusion steps
  adapter    a LoRA adapter's folder (lora_config.json, lora_weights.safetensors), and strength (1); optional
  exclaim    how "!" is written for the model: "keep" (as it is) or what to put instead, such as "."; optional
  en         what English does otherwise: cfg, strength, clips (false: the reference alone, no mood clip) and styles
             ({mood: an instruction}, for clips false); optional
"""

import contextlib
import ctypes
import json
import os
import re
import sys
import tempfile
import textwrap
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from unittest import mock

ctypes.CDLL(None).prctl(15, b"bmo-voice", 0, 0, 0)  # PR_SET_NAME, first: the process list shows BMO Voice
# first: it keeps stdout for the protocol
from speech_shared import FRENCH, HOME, LOAD_WAIT_S, Light, chunk, dropped, emit, jobs, pieces, reader, wait_loaded  # noqa: E402

import numpy as np  # noqa: E402
from speech_marks import spread  # noqa: E402

VOICE = os.path.join(HOME, "voxcpm2/voice")  # the user's own voice, else the one heyBMO ships
if not os.path.isfile(os.path.join(VOICE, "voice.json")):
    VOICE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../assets/voice/french")
SYS = os.path.join(HOME, "voxcpm2/sys")  # Level Zero's headers and loader, when the system has none (speech.ts)
os.environ["HF_HOME"] = os.path.join(HOME, "voxcpm2/hf")  # whatever the session's: the model is there
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")
SR = 48000  # what it sends, the model's own rate
END_S = 1.5  # silent this long, a sentence is over (its own pauses: 1 s at most): the model may go on, in silence
PIECE = 500  # letters: a longer sentence is cut between two words, or the model would stop before its end
XPU = os.environ.get("BMO_VOICE_DEVICE") == "xpu"  # the GPU, as installed (speech.ts gives it)


# voice.json, checked: a wrong one says what is wrong
def read_voice(folder):
    def need(ok, what):
        if not ok:
            raise ValueError(f"voice.json: {what}")

    def number(x):
        return isinstance(x, (int, float)) and not isinstance(x, bool) and x > 0

    def known(o, name, keys):
        need(isinstance(o, dict), f"{name} is not an object")
        need(not set(o) - set(keys), f"{name} has unknown fields: {', '.join(sorted(set(o) - set(keys)))}")

    def file(name, f, *inside):
        ok = isinstance(f, str) and f and all(map(os.path.isfile, [os.path.join(folder, f, *i) for i in inside or [()]]))
        need(ok, f"{name}: {f!r} is not in the voice folder" + (", or not whole" if inside else ""))

    try:
        with open(os.path.join(folder, "voice.json"), encoding="utf-8") as f:
            v = json.load(f)
    except ValueError as e:
        need(False, e)
    known(v, "the file", ["reference", "moods", "slow", "cfg", "steps", "adapter", "strength", "exclaim", "en"])
    v = {"adapter": None, "strength": 1, "exclaim": "keep", "en": {}, **v}
    file("reference", v.get("reference"))
    need(isinstance(v.get("moods"), dict) and "neutral" in v["moods"], "moods needs neutral at least")
    for mood, m in v["moods"].items():
        known(m, f"moods.{mood}", ["clip", "text"])
        file(f"moods.{mood}.clip", m.get("clip"))
        need(isinstance(m.get("text"), str) and m["text"].strip(), f"moods.{mood}.text: the clip's exact words")
    need(number(v.get("slow")) and v["slow"] <= 1, "slow: a number over 0, 1 at most")
    need(number(v.get("cfg")), "cfg: a number over 0")
    need(number(v.get("steps")) and isinstance(v["steps"], int), "steps: a whole number over 0")
    if v["adapter"] is not None:
        file("adapter", v["adapter"], ["lora_config.json"], ["lora_weights.safetensors"])
    need(v["strength"] == 0 or number(v["strength"]), "strength: a number, 0 or more")
    need(isinstance(v["exclaim"], str), 'exclaim: "keep" or what to write instead of "!"')
    en = v["en"]
    known(en, "en", ["cfg", "strength", "clips", "styles"])
    need("cfg" not in en or number(en["cfg"]), "en.cfg: a number over 0")
    need(en.get("strength", 0) == 0 or number(en["strength"]), "en.strength: a number, 0 or more")
    need(isinstance(en.get("clips", True), bool), "en.clips: true or false")
    need(isinstance(en.get("styles", {}), dict), "en.styles is not an object")
    return v


# The text as the model says it best: no space before ? and !. speech.ts writes his name and the numbers out
def written(text, exclaim):
    text = re.sub(r"\s+([?!])", r"\1", text)
    return text if exclaim == "keep" else re.sub(r"!+", lambda _: exclaim, text)


# An Arc B390 makes a sentence about as fast as it is said, or a little slower: is there enough of it (made, in s) to
# start now and have no hole? What is left, guessed from its letters, comes at the pace seen so far (s of work for 1 s of
# sound); a twentieth more and 0.1 s for what the guess and the pace miss
def enough(made, letters, pace):
    left = max(0, 0.8 + letters / 17 - made)
    return made >= left * (max(pace, 1) - 0.95) + 0.1


# voxcpm fills the weights with random numbers, in float32, before it reads them from the file: 8 s of a load. Neither
# here; the file has every weight but the adapter's, which start at 0
@contextlib.contextmanager
def bare():
    import torch

    def same(t, *_, **__):
        return t

    was = torch.get_default_dtype()
    torch.set_default_dtype(torch.bfloat16)
    try:
        with mock.patch.multiple(torch.Tensor, uniform_=same, normal_=same):
            yield
    finally:
        torch.set_default_dtype(was)


# voxcpm 2.0.3 knows CUDA alone: on Intel's GPU, what its own load does there is done here. The adapter goes into the
# weights (merge: English and French have the same strength) and the parts that repeat are compiled: 1.4x to 1x. The big
# ones layer by layer, all alike: compiled once for all, 2 s less of a load
def intel(m, merge):
    import torch

    with torch.no_grad():
        for layer in m._iter_lora_modules() if merge else ():
            by = (layer.lora_B.float() @ layer.lora_A.float()) * float(layer._base_scaling * merge)
            layer.weight.add_(by.to(layer.weight.dtype))
            layer.r = 0  # its forward is the plain one from now on
    # torch.compile builds against Level Zero's headers: without them the voice runs as it is, slower
    if not any(os.path.isfile(os.path.join(d, "level_zero/ze_api.h")) for d in (f"{SYS}/include", "/usr/include")):
        return
    m._feat_encoder_raw = m.feat_encoder
    steps = [(layer, "forward_step") for lm in (m.base_lm, m.residual_lm) for layer in lm.layers]
    for part, name in (*steps, (m, "feat_encoder"), (m.feat_decoder, "estimator")):
        setattr(part, name, torch.compile(getattr(part, name), fullgraph=True))


class Voice:
    def __init__(self):
        v = self.v = read_voice(VOICE)
        import soundfile as sf
        import soxr
        from voxcpm import VoxCPM
        from voxcpm.model import voxcpm2
        from voxcpm.modules.minicpm4.cache import StaticKVCache

        self.soxr = soxr
        # the model keeps room for 8192 steps: 2048 hold minutes of speech, and save 230 MB of VRAM. Intel's GPU is
        # quicker with 1024, which still hold a clip and the longest sentence
        room = 1024 if XPU else 2048
        init = StaticKVCache.__init__
        StaticKVCache.__init__ = lambda self, *a, **kw: init(self, *a, **{**kw, "max_length": room})
        lora = {}
        if v["adapter"]:
            path = os.path.join(VOICE, v["adapter"])
            with open(os.path.join(path, "lora_config.json"), encoding="utf-8") as f:
                # its own rank: voxcpm 2.0.3 takes a default one, which does not fit the weights
                lora = {"lora_weights_path": path, "lora_config": voxcpm2.LoRAConfig(**json.load(f)["lora_config"])}
        if XPU:
            voxcpm2.resolve_runtime_device = lambda *a, **k: "xpu"  # it refuses the name, not the GPU
            lora["optimize"] = False
        device = "xpu" if XPU else "cuda"
        with bare() if XPU else contextlib.nullcontext():
            self.m = VoxCPM.from_pretrained("openbmb/VoxCPM2", load_denoiser=False, device=device, **lora).tts_model
        self.strength = 1
        if XPU:
            merge = v["adapter"] and v["en"].get("strength", v["strength"]) == v["strength"]
            intel(self.m, v["strength"] if merge else 0)
            if merge:
                self.strength = v["strength"]

        def heard(clip, as_, **k):
            y, sr = sf.read(os.path.join(VOICE, clip), dtype="float32", always_2d=True)
            with tempfile.TemporaryDirectory() as tmp:
                out = os.path.join(tmp, "slowed.wav")
                sf.write(out, soxr.resample(y.mean(1), sr * v["slow"], sr, quality="HQ"), sr, subtype="PCM_16")
                return self.m.build_prompt_cache(**{as_: out}, **k)

        for m in v["moods"].values():  # one that is no sound fails here, not in the middle of a reply
            sf.info(os.path.join(VOICE, m["clip"]))
        self.heard = heard
        self.alone = heard(v["reference"], "reference_wav_path")
        self.moods = {}
        # the first one is slower: paid before it is used
        for i, _ in enumerate(self.say("Hello there, my friend.", "en", None)):
            if XPU and i == 3:  # all is compiled by then
                break

    # what the model goes on from for a mood: its clip after the reference. Made once, about 0.4 s
    def clip(self, mood):
        if mood not in self.moods:
            m = self.v["moods"][mood]
            made = self.heard(m["clip"], "prompt_wav_path", prompt_text=m["text"].strip() + " ")
            self.moods[mood] = {**self.alone, **made, "mode": "ref_continuation"}
        return self.moods[mood]

    # -> the sentence's sound at SR, piece by piece: (float32, is it the last one)
    def say(self, text, lang, mood):
        v = {**self.v, **(self.v["en"] if lang == "en" else {})}
        if v["strength"] != self.strength:
            for layer in self.m._iter_lora_modules():
                layer.scaling.fill_(layer._base_scaling * v["strength"])
            self.strength = v["strength"]
        text = written(text, v["exclaim"])
        if v.get("clips", True):
            clip = self.clip(mood if mood in v["moods"] else "neutral")
        else:
            clip, style = self.alone, v.get("styles", {}).get(mood)
            text = f"({style}){text}" if style else text
        rate = self.m.sample_rate / v["slow"]
        faster = self.soxr.ResampleStream(rate, SR, 1, dtype="float32", quality="HQ")
        made = self.m._generate_with_prompt_cache(
            target_text=text,
            prompt_cache=clip,
            max_len=600,  # a minute (PIECE is shorter)
            inference_timesteps=v["steps"],
            cfg_value=v["cfg"],
            streaming=True,
        )
        for y, _, _ in made:
            yield faster.resample_chunk(y.squeeze().float().cpu().numpy()), False
        # 10 ms of silence brings out what the resampler still holds
        yield faster.resample_chunk(np.zeros(round(rate / 100), np.float32), last=True), True


light = voice = None
loaded = threading.Event()  # the load ended: voice is there, or None if it failed
asked = threading.Event()  # a sentence came
# a French reply that comes while the voice loads waits this long, then the light voice says all of it: heard soon in
# another voice rather than in this one 10 s later
FRENCH_WAIT_S = min(0.5, LOAD_WAIT_S)
# the model's own thread: the graphs torch.compile makes on CUDA run only on the thread that made them
gpu = ThreadPoolExecutor(1)


def load():
    global voice
    try:
        made = Voice()
        free()  # the load held about 0.8 GB more than the voice needs
        voice = made
        print("bmo voice: expressive voice ready", file=sys.stderr)
    except Exception as e:  # no GPU, a wrong voice.json, out of memory: the light voice goes on saying everything
        print(f"bmo voice: expressive voice failed to load ({e})", file=sys.stderr)
        gpu.submit(free)
        emit({"type": "failed"})
    finally:
        loaded.set()
    # the other moods' clips, after the voice can speak: a sentence that comes meanwhile goes first, and one whose mood
    # is not made yet makes it
    for mood in voice.v["moods"] if voice else ():
        if asked.is_set():
            break
        voice.clip(mood)


# the VRAM torch holds for nothing goes back to the others
def free():
    import gc

    import torch

    gc.collect()
    (torch.xpu if XPU else torch.cuda).empty_cache()


# is there voice, every 10 ms (the model often starts on up to half a second of near silence)
def voiced(y):
    n = len(y) // 480
    db = 10 * np.log10((y[: n * 480].reshape(n, 480) ** 2).mean(1) + 1e-12)
    return (db > max(-50, db.max(initial=-120) - 35)).tolist()


# One sentence, each chunk sent as it comes, none after a cancel. False: it failed, and the light voice says an English
# one.
# shortcut: whole, even when the voice had begun it (those words are then heard twice), upgrade if it happens in use
def stream(job, text):
    lang = job.get("lang") or "en"
    said, sound = voice.say(text, lang, job.get("mood")), np.zeros(0, np.float32)
    sent, first = 0, None  # first: when the first piece came, and its length
    try:
        chars = light.phonemes(re.sub(r"\.{2,}|…", ".", text), lang)  # espeak drops an ellipsis, and it is a pause
        over = False
        while not over:
            y, over = gpu.submit(next, said).result()
            if dropped(job):
                break
            sound = np.concatenate([sound, y])
            heard = voiced(sound)
            over = over or any(heard) and not any(heard[-round(END_S * 100) :])
            if XPU and not sent and not over:
                now, made = time.monotonic(), len(sound) / SR
                first = first or (now, made)
                if made <= first[1] or not enough(made, len(text), (now - first[0]) / (made - first[1])):
                    continue
            chunk(job, sound[sent:], spread(chars, heard, over), "expressive", more=sent > 0)
            sent = len(sound)
        return True
    except Exception as e:  # out of VRAM, a CUDA error: the worker goes on
        print(f"bmo voice: {e}", file=sys.stderr)
        gpu.submit(free)
        return False
    finally:
        gpu.submit(said.close)


def main():
    global light
    threading.Thread(target=reader, daemon=True).start()
    emit({"type": "ready", "sr": SR})
    gpu.submit(load)
    light = Light(SR)  # half a second, the load going on meanwhile
    soon = None  # the reply the light voice says, to its end
    while (job := jobs.get()) is not None:
        asked.set()
        if job["id"] != soon:
            french = FRENCH and job.get("lang") == "fr"
            wait_loaded(job, loaded, FRENCH_WAIT_S if french else LOAD_WAIT_S)
            if french and not loaded.is_set():
                soon = job["id"]
        failed = False
        for text in [t for s in pieces(job["text"]) for t in textwrap.wrap(s, PIECE, break_on_hyphens=False)]:
            if dropped(job):
                break
            if voice and job["id"] != soon:
                if stream(job, text) or dropped(job):
                    continue
                failed = True
            if job.get("lang") != "fr" or FRENCH:
                for pcm, ph in light.say(text, job.get("lang") or "en"):
                    chunk(job, pcm, ph, "light")
        emit({"type": "done", "id": job["id"], **({"failed": True} if failed else {})})


if __name__ == "__main__":
    main()
