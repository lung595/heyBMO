# BMO's voice

`bmo.onnx` and `bmo.onnx.json` are the **Custom BMO Voice Model (v1.0)** by brenpoly, from the release
[`v1.0-voice`](https://github.com/brenpoly/be-more-agent/releases/tag/v1.0-voice) of
[brenpoly/be-more-agent](https://github.com/brenpoly/be-more-agent), copied here unchanged.

- **What it is:** a [Piper](https://github.com/OHF-Voice/piper1-gpl) text-to-speech voice, fine-tuned by
  brenpoly on top of Piper's `en_US-amy-medium`. English only. heyBMO runs it with Piper
  (`scripts/install-voice.sh`) in a separate process, on the CPU.
- **Licence:** the be-more-agent project is released under the MIT License, Copyright (c) 2026 brenpoly:

  > Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
  > documentation files (the "Software"), to deal in the Software without restriction, including without
  > limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the
  > Software, and to permit persons to whom the Software is furnished to do so, subject to the following
  > conditions: The above copyright notice and this permission notice shall be included in all copies or
  > substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.

- **Piper** and its base voices come from the Rhasspy / Open Home Foundation projects (`en_US-amy-medium`: see
  its model card). Piper itself (`piper-tts`, GPL-3.0) is not in this repo: the install script fetches it.

## french/

BMO's French voice, for VoxCPM2 (Settings › Voice › Spoken language). **A big thank you to Julie Basecqz**, the French
voice of BMO, for agreeing to lend it to this little console, and to **Niki Yang**, BMO's original voice. Not under the
MIT license: see [its license](french/LICENSE).

The light French voice is not in this repo: BMO downloads Piper's `fr_FR-siwis-medium`, made from the
[SIWIS French Speech Synthesis Database](https://datashare.is.ed.ac.uk/handle/10283/2353), CC-BY 4.0.

## hey.wav

BMO's "Hey!" for the hey gag: a recorded "hey" whose rights lung595 acquired, made to sound like it comes out of a
small game console (8 bit at 11 kHz, then a small speaker: 450 to 4500 Hz, +5 dB at 2.3 kHz, light drive), same
intonation and grain. It is not under the MIT license: it is used here under that license only.

## rizz.wav

BMO's "Feeling needy, huh?" for the rizz gag, played with his bubble whichever voice engine is set, so the line is
always the same take and needs no GPU. A take of the expressive voice's default (M3, Chatterbox multilingual v3,
cloning the Fish Audio BMO voice's sample: ARCHITECTURE.md), teasing: exaggeration 0.75, cfg 0.35. Only its
silences are trimmed (30 ms kept before the voice, 150 ms after); 1.34 s, 24 kHz.

## songs/

BMO's Christmas songs, sung in his voice: `we-wish-you.flac` ("We Wish You a Merry Christmas", 21 s) and
`jingle-bells.flac` ("Jingle Bells", verse and chorus, 56 s), with their notes and pages (`<id>.json`).

- **The songs:** both are in the public domain ("We Wish You a Merry Christmas", English traditional;
  "Jingle Bells", James Lord Pierpont, 1857). Their melody and words were written down for heyBMO from the public
  domain tunes, in C major for his range; no recording, arrangement or score of anyone else's was used.
- **The voice:** made once in the voice lab, in two steps.
  [SoulX-Singer](https://github.com/Soul-AILab/SoulX-Singer) (Apache-2.0 code and weights) sings the score with
  the English singer prompt of its own examples (in its Apache-2.0 repository; not shipped here). Then the voice
  lab's `bmo-light` RVC model turns that singer into BMO: an RVC v2 model (Applio, MIT; its HiFi-GAN pretrained
  base, ContentVec and RMVPE, MIT) trained by the voice lab only on speech made with `bmo.onnx` above (MIT), so
  his timbre is the one he speaks with in Piper. The pitch it sings is the score's (each note, a 60 ms glide, a
  light vibrato on the long notes), not the singer's. Then the silences between phrases are kept silent, the rare
  clicks softened and the breath between the harmonics of the held vowels lowered by 6 dB. No fish-speech or
  Chatterbox output is in them. Applio's terms ask for the rights to the audio it processes: the singer prompt
  (Apache-2.0) and `bmo.onnx` (MIT) give them; the takes come under the same terms as `bmo.onnx`, with the
  disclaimer below.
- **The backing:** a soft chiptune, as a little game console plays it: the melody an octave up on a 25 % pulse
  and a bass on a square (each bar's root, then its fifth), from the same score and the tunes' plain chords
  written for heyBMO, synthesized in the voice lab, 12 dB under his voice.
- Loudness matched to rizz.wav; 24 kHz, 16-bit FLAC.

## warm.wav

BMO's "BMO is so warm!" at the end of the winter sweater's scene, played whichever voice engine is set, like rizz.wav.
A take of the expressive voice's default (M3, Chatterbox multilingual v3, cloning the Fish Audio BMO voice's
sample), cosy: exaggeration 0.75, cfg 0.35, one of 16 takes that whisper heard right. Only its silences are trimmed
(30 ms kept before the voice, 150 ms after); 1.59 s, 24 kHz.

## Fan project disclaimer

heyBMO and this voice are a non-commercial fan project. "BMO" and Adventure Time are trademarks and copyrights of
Cartoon Network and Warner Bros. Discovery. This project is not affiliated with, endorsed by, or sponsored by
Cartoon Network or its parent companies. The voice imitates the character; it is meant for personal,
non-commercial use.
