"""BMO's voice cloned from clips of your own: VoxCPM2 (openbmb/VoxCPM2, Apache-2.0) goes on from a real clip of the
wanted mood, behind the same protocol as speech-expressive.py, so speech.ts runs either one (Settings › Expressive
voice › VoxCPM2). It needs CUDA and about 6 GB of its memory. The clips are played slower before they are cloned, and
what the model says is played faster by as much: a high voice comes out more alive so.

stdin, JSON lines:  {"type": "say", "id": "u3", "text": "...", "mood": "excited", "lang": "en"}  |  {"type": "cancel"}
stdout, JSON lines: {"type": "ready", "sr": 48000}
                    {"type": "chunk", "id": "u3", "pcm": "<base64 s16le mono>", "phonemes": [["t", 0.1, 0.05], ...],
                     "more": true, "mood": "excited", "engine": "expressive"}
                    {"type": "done", "id": "u3"}  (with "failed": true when a French sentence could not be said)
A sentence comes in chunks of about 0.1 s, each sent as the model gives it; more: it goes on from the chunk before. The
phonemes are the whole sentence's so far, from its start, placed better at each chunk (speech_marks.py's spread).
It is ready at once: while the voice loads (15 to 30 s, over a minute the first time) a reply waits, and what the voice cannot say (files missing or
wrong, out of memory, an error) the light voice says, a child process (speech_shared.py), in English alone: a French
sentence stays unsaid then.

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

import base64
import ctypes
import json
import os
import re
import sys
import tempfile
import threading
from concurrent.futures import ThreadPoolExecutor

ctypes.CDLL(None).prctl(15, b"bmo-voice", 0, 0, 0)  # PR_SET_NAME, first: the process list shows BMO Voice
# first: it keeps stdout for the protocol
from speech_shared import Light, dropped, emit, jobs, mood_of, pieces, reader, s16, wait_loaded  # noqa: E402

import numpy as np  # noqa: E402
from speech_marks import spread  # noqa: E402

HOME = os.environ.get("BMO_EXPRESSIVE") or os.path.expanduser("~/.local/share/heybmo/expressive")
VOICE = os.path.join(HOME, "voxcpm2/voice")
os.environ.setdefault("HF_HOME", os.path.join(HOME, "voxcpm2/hf"))
os.environ.setdefault("HF_HUB_OFFLINE", "1")  # the weights are installed: never download while BMO talks
os.environ.setdefault("TQDM_DISABLE", "1")  # the model's progress bars would fill the daemon's log
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")
# torch.compile's kernels, kept: a load compiles them again only when torch or the code changes
os.environ.setdefault("TORCHINDUCTOR_CACHE_DIR", os.path.expanduser("~/.cache/heybmo/inductor"))
SR = 48000  # what it sends, the model's own rate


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


class Voice:
    def __init__(self):
        v = self.v = read_voice(VOICE)
        import soundfile as sf
        import soxr
        from voxcpm import VoxCPM
        from voxcpm.model.voxcpm2 import LoRAConfig
        from voxcpm.modules.minicpm4.cache import StaticKVCache

        self.soxr = soxr
        # the model keeps room for 8192 steps: 2048 hold minutes of speech, and save 230 MB of VRAM
        init = StaticKVCache.__init__
        StaticKVCache.__init__ = lambda self, *a, **kw: init(self, *a, **{**kw, "max_length": 2048})
        lora = {}
        if v["adapter"]:
            path = os.path.join(VOICE, v["adapter"])
            with open(os.path.join(path, "lora_config.json"), encoding="utf-8") as f:
                # its own rank: voxcpm 2.0.3 takes a default one, which does not fit the weights
                lora = {"lora_weights_path": path, "lora_config": LoRAConfig(**json.load(f)["lora_config"])}
        self.m = VoxCPM.from_pretrained("openbmb/VoxCPM2", load_denoiser=False, device="cuda", **lora).tts_model
        self.strength = 1
        with tempfile.TemporaryDirectory() as tmp:

            def slowed(clip):
                y, sr = sf.read(os.path.join(VOICE, clip), dtype="float32", always_2d=True)
                out = os.path.join(tmp, f"{len(os.listdir(tmp))}.wav")
                sf.write(out, soxr.resample(y.mean(1), sr * v["slow"], sr, quality="HQ"), sr, subtype="PCM_16")
                return out

            ref = slowed(v["reference"])
            self.alone = self.m.build_prompt_cache(reference_wav_path=ref)
            self.moods = {
                mood: self.m.build_prompt_cache(
                    prompt_text=m["text"].strip() + " ", prompt_wav_path=slowed(m["clip"]), reference_wav_path=ref
                )
                for mood, m in v["moods"].items()
            }
        for _ in self.say("Hello there, my friend.", "en", None):  # the first one is slower: paid before it is used
            pass

    # -> the sentence's sound at SR, piece by piece: (float32, is it the last one)
    def say(self, text, lang, mood):
        v = {**self.v, **(self.v["en"] if lang == "en" else {})}
        if v["strength"] != self.strength:
            for layer in self.m._iter_lora_modules():
                layer.scaling.fill_(layer._base_scaling * v["strength"])
            self.strength = v["strength"]
        text = written(text, v["exclaim"])
        if v.get("clips", True):
            clip = self.moods.get(mood) or self.moods["neutral"]
        else:
            clip, style = self.alone, v.get("styles", {}).get(mood)
            text = f"({style}){text}" if style else text
        rate = self.m.sample_rate / v["slow"]
        faster = self.soxr.ResampleStream(rate, SR, 1, dtype="float32", quality="HQ")
        made = self.m._generate_with_prompt_cache(
            target_text=text,
            prompt_cache=clip,
            max_len=600,  # a minute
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
    finally:
        loaded.set()


# the VRAM torch holds for nothing goes back to the others
def free():
    import gc

    import torch

    gc.collect()
    torch.cuda.empty_cache()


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
    try:
        chars = light.phonemes(re.sub(r"\.{2,}|…", ".", text), lang)  # espeak drops an ellipsis, and it is a pause
        over = False
        while not over:
            y, over = gpu.submit(next, said).result()
            if dropped(job):
                break
            more, sound = len(sound) > 0, np.concatenate([sound, y])
            emit({"type": "chunk", "id": job["id"], "pcm": base64.b64encode(s16(y)).decode(), "more": more,
                  "phonemes": spread(chars, voiced(sound), over), **mood_of(job), "engine": "expressive"})
        return True
    except Exception as e:  # out of VRAM, a CUDA error: the worker goes on
        print(f"bmo voice: {e}", file=sys.stderr)
        gpu.submit(free)
        return False
    finally:
        gpu.submit(said.close)


def main():
    global light
    light = Light(SR)
    threading.Thread(target=reader, daemon=True).start()
    gpu.submit(load)
    emit({"type": "ready", "sr": SR})
    while (job := jobs.get()) is not None:
        wait_loaded(job, loaded)
        failed = False
        for text in pieces(job["text"]):
            if dropped(job):
                break
            if voice and stream(job, text) or dropped(job):
                continue
            if job.get("lang") == "fr":  # no other voice speaks it; a voice still loading has not failed
                failed = failed or loaded.is_set()
                continue
            for pcm, ph in light.say(text):
                emit({"type": "chunk", "id": job["id"], "pcm": base64.b64encode(s16(pcm)).decode(),
                      "phonemes": ph, **mood_of(job), "engine": "light"})
        emit({"type": "done", "id": job["id"], **({"failed": True} if failed else {})})


if __name__ == "__main__":
    main()
