"""The expressive voice's mouth marks, as real phonemes: the sentence's espeak phonemes (Piper's phonemizer, the
light voice's child) put on the letter timings the CTC pass already gives for the sound itself. Letters and phonemes
are walked together (dynamic time warping over what a letter usually sounds like): a letter with two sounds ("x": k s,
"i": a ɪ) shares its time between them, letters that make one sound ("th", "ee", a silent "e") give it all of theirs.
Marks are Piper's: [[ipa character, start, length], ...] in seconds, a stress mark before its vowel, " " at a word gap.
A voice that streams has no whole sentence to align when its first chunk leaves: spread() places the phonemes instead.
"""

VOWELS = "aɑæʌɐɒeɛəɜɚɝᵻiɪoɔuʊyøœ"
# what each letter usually sounds like, as espeak IPA characters
SOUNDS = {
    "a": "aɑæʌɐɒeɛəɔoɪ", "e": "eɛiɪəɜɚᵻ", "i": "iɪaəᵻj", "o": "oɔɑʌuʊəwɐɒa", "u": "uʊʌəjwɐɜ", "y": "jiɪa",
    "b": "b", "c": "ksʃt", "d": "dtʒɾ", "f": "fv", "g": "ɡʒdŋf", "h": "hθðʃtf", "j": "dʒ", "k": "k", "l": "l",
    "m": "m", "n": "nŋ", "p": "pf", "q": "k", "r": "ɹɚɝɾr", "s": "szʃʒ", "t": "tɾθðʃʔd", "v": "v", "w": "wuʊ",
    "x": "ksɡz", "z": "zsʒ",
}  # fmt: skip
STRESS = "ˈˌ"
MARKS = STRESS + "ːʲ"  # not sounds of their own
# a letter that shares the sound of the one before (silent, or the second of "th"), a sound that shares a letter
JOIN = 0.6


def _cost(letter, sound):
    if letter == " " or sound == " ":
        return 0.0 if letter == sound else 2.5
    if sound in SOUNDS.get(letter, ""):
        return 0.0
    return 1.0 if (letter in "aeiouy") == (sound in VOWELS) else 2.0


# the cost of reaching letter i on sound j: both new, the letter on the sound before it had, the sound on its letter
def _steps(d, letters, sounds, i, j):
    c = _cost(letters[i - 1][0], sounds[j - 1][1])
    return d[i - 1][j - 1] + c, d[i - 1][j] + JOIN + min(c, 0.4), d[i][j - 1] + JOIN + c / 2


# letters: [[letter, start, length], ...] (CTC, " " between words); chars: the phonemizer's characters for the same
# words. -> phoneme marks, or the letters as they came when either is empty
def phoneme_marks(letters, chars):
    sounds = [(i, c) for i, c in enumerate(chars) if c == " " or c.isalpha() and c not in MARKS]
    if not letters or not any(c != " " for _, c in sounds):
        return letters
    n, m = len(letters), len(sounds)
    inf = float("inf")
    d = [[inf] * (m + 1) for _ in range(n + 1)]
    d[0][0] = 0.0
    for i in range(1, n + 1):
        for j in range(1, m + 1):
            d[i][j] = min(_steps(d, letters, sounds, i, j))
    # each letter's sounds, back along the cheapest path
    of = [[] for _ in range(n)]
    i, j = n, m
    while i > 0 and j > 0:
        of[i - 1].insert(0, j - 1)
        k = min(range(3), key=_steps(d, letters, sounds, i, j).__getitem__)
        i, j = i - (k != 2), j - (k != 1)
    span = [None] * m  # each sound's [start, end]
    for (_, s, ln), js in zip(letters, of):
        for k, j in enumerate(js):
            a, e = s + ln * k / len(js), s + ln * (k + 1) / len(js)
            span[j] = [min(a, span[j][0]), max(e, span[j][1])] if span[j] else [a, e]
    for j in range(m):  # a sound no letter reached (the path's first corner): none of its own time
        if span[j] is None:
            at = next((span[k][0] for k in range(j + 1, m) if span[k]), letters[-1][1] + letters[-1][2])
            span[j] = [at, at]
    out, j = [], 0
    for i, c in enumerate(chars):
        if j < m and sounds[j][0] == i:
            a, e = span[j]
            out.append([c, round(a, 3), round(e - a, 3)])
            j += 1
        elif c in STRESS and j < m:
            out.append([c, round(span[j][0], 3), 0.0])
        elif c == "ː" and out:
            out.append([c, round(out[-1][1] + out[-1][2], 3), 0.0])
    return out


# spread()'s knobs, in 10 ms frames, tuned on 23 sentences against speech_align.py
RATE = 5.0  # a consonant's length at the start of a sentence (a vowel lasts 1.5 times that)
PAUSE = 20  # a silence this long is a pause, the end of a phrase
AHEAD = 20  # the marks run this far past the sound: the face draws ahead of it


# A streamed sentence's marks from the sound heard so far, better at each chunk: the phonemes run at an estimated rate
# while there is voice, and a pause puts them back on the nearest comma or full stop, which also gives the real rate.
# chars: the phonemizer's; loud: is there voice, one per 10 ms heard; over: the sentence is whole.
# shortcut: a guess (half the sounds within 0.06 s of an alignment, one in ten off by 0.2 s or more), upgrade to a
# streaming aligner if his lips look off
def spread(chars, loud, over):
    at = [0.0]  # each sound's place, a consonant counting for one
    for c in chars:
        at.append(at[-1] + (1.5 if c in VOWELS else 0.8 if c == "ː" else float(c.isalpha() and c not in MARKS)))
    breaks = [at[k] for k, c in enumerate(chars) if c in ",.!?;:…—"]
    runs = []  # the stretches of voice between pauses: [first frame, end]
    for i, on in enumerate(loud):
        if on and runs and i - runs[-1][1] < PAUSE:
            runs[-1][1] = i + 1
        elif on:
            runs.append([i, i + 1])
    out, place, spent, end = [], 0.0, 0, 0  # place, spent: the sounds placed so far and the voice they took
    for a, b in runs:
        if out:
            out.append([" ", end / 100, (a - end) / 100])
        last = b == runs[-1][1]
        going = last and not over and len(loud) - b < PAUSE
        end = len(loud) + AHEAD if going else b
        guess = place + (end - a) * (15 + place) / (15 * RATE + spent)  # the start's rate counts for 15 sounds
        near = min((x for x in breaks if x > place), key=lambda x: abs(x - guess), default=at[-1])
        if last and over:
            to = at[-1]
        elif not going and abs(near - guess) <= 5 + 0.3 * (guess - place):
            to = near
        else:
            to = min(at[-1], guess)
        for k, c in enumerate(chars):
            if place <= at[k] < to:
                one = (end - a) / 100 / (to - place)
                out.append([c, a / 100 + (at[k] - place) * one, (min(at[k + 1], to) - at[k]) * one])
        spent += end - a
        place = to
    return [[c, round(t, 3), round(d, 3)] for c, t, d in out]


if __name__ == "__main__":  # python3 speech_marks.py: the self-check
    L = [["f", 0.44, 0.08], ["i", 0.52, 0.06], ["x", 0.58, 0.06], ["e", 0.64, 0.02], ["d", 0.66, 0.02], [" ", 0.68, 0.08],
         ["t", 0.76, 0.02], ["h", 0.78, 0.02], ["e", 0.8, 0.1]]  # fmt: skip
    got = phoneme_marks(L, list("fˈɪkst ðə"))
    assert [c for c, _, _ in got] == list("fˈɪkst ðə"), got
    at = {c: s for c, s, _ in got}
    assert at["f"] == 0.44 and at["ˈ"] == at["ɪ"] == 0.52, got
    assert at["k"] == 0.58 and at["s"] == 0.61 and at["t"] == 0.66, "x is k then s, the e is silent: " + str(got)
    assert at["ð"] == 0.76 and at["ə"] == 0.8, "t and h make one sound: " + str(got)
    assert phoneme_marks(L, []) == L and phoneme_marks([], list("a")) == []
    # 0.1 s of silence, "tada!", a pause, "ok" (0.3 s heard of it, then 0.5 s, the end)
    C, start = list("tada! ok"), [False] * 10 + [True] * 25 + [False] * 30
    got = {c: s for c, s, _ in spread(C, start[:20], False)}
    assert got["t"] == 0.1 and "k" not in got, "from its first sound, a little past what is heard: " + str(got)
    got = spread(C, start, False)
    assert [c for c, _, _ in got] == list("tada") and got[-1] == ["a", 0.275, 0.075], "a pause ends it: " + str(got)
    got = spread(C, start + [True] * 50, True)
    assert got[4] == [" ", 0.35, 0.3] and [s for c, s, _ in got if c == "o"] == [0.65], "after the pause: " + str(got)
    assert got[-1] == ["k", 0.95, 0.2], "to its last sound: " + str(got)
    assert spread(C, [], False) == [] == spread(C, [False] * 9, True)
    # French "un an" (œ̃ ɑ̃): a nasal vowel lasts as any other, its tilde (a character of its own) takes no time
    got = spread(list("œ̃n ɑ̃"), [True] * 40, True)
    assert [(c, d) for c, _, d in got if c.isalpha()] == [("œ", 0.15), ("n", 0.1), ("ɑ", 0.15)], got
    print("ok")
