#!/usr/bin/env bash
# Installs Piper, the text-to-speech BMO speaks with, in a venv of its own under ~/.local/share/heybmo/piper
# (CPU only, about 210 MB). The voice itself ships in the repo (assets/voice/bmo.onnx). The daemon finds the
# venv's python there, or in BMO_PIPER. Uses uv when it is there (it fetches a Python Piper supports), else
# python3.12 or python3.11.
set -euo pipefail
venv="${BMO_PIPER_VENV:-$HOME/.local/share/heybmo/piper}"
here="$(cd "$(dirname "$0")/.." && pwd)"
if command -v uv >/dev/null; then
    # Fedora's /etc/uv/uv.toml forbids the download otherwise
    UV_PYTHON_DOWNLOADS=automatic uv venv --python 3.12 --allow-existing "$venv"
    uv pip install --python "$venv/bin/python" 'piper-tts[alignment]==1.9.1'
else
    py="$(command -v python3.12 || command -v python3.11 || true)"
    [ -n "$py" ] || { echo "install uv, or Python 3.11 or 3.12" >&2; exit 1; }
    "$py" -m venv "$venv"
    "$venv/bin/pip" install --quiet 'piper-tts[alignment]==1.9.1'
fi
# a short line, synthesized and never played, to check the venv, the voice and its phoneme timings together
n=$(printf '%s\n' '{"type":"say","id":"check","text":"Beemo can talk."}' |
    "$venv/bin/python" "$here/daemon/src/speech-worker.py" | grep -c '"phonemes": \[\["' || true)
[ "$n" -ge 1 ] || { echo "Piper installed, but the voice check failed" >&2; exit 1; }
echo "Piper is ready: $venv"
