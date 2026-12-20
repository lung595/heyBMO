#!/usr/bin/env bash
# Builds transcribe.cpp for the processor and fetches the Cohere Transcribe 2.0 Nano model Bmo uses when
# Settings › Voice › Hearing engine is Cohere Nano. Everything stays in your home folder.
# Needs once: sudo dnf install -y cmake gcc-c++ git
set -euo pipefail
dir="$HOME/.local/share/heybmo/transcribe"
src="$dir/src"
build="$dir/build"
model="$HOME/.local/share/heybmo/models/cohere-transcribe-2.0-nano-Q8_0.gguf"
[ -d "$src/.git" ] || git clone --depth 1 --branch v0.6.0 https://github.com/handy-computer/transcribe.cpp "$src"
cmake -S "$src" -B "$build" -DTRANSCRIBE_VULKAN=OFF -DCMAKE_BUILD_TYPE=Release -DTRANSCRIBE_BUILD_TESTS=OFF
cmake --build "$build" -j"$(nproc)" --target transcribe-cli
# each file checked against the sha256 the daemon's installer pins (daemon/src/install/catalog.ts)
fetch() {
    [ -f "$1" ] && return
    mkdir -p "$(dirname "$1")"
    curl -fL --retry 3 -o "$1.part" "$2"
    echo "$3  $1.part" | sha256sum -c - || exit 1
    mv "$1.part" "$1"
}
fetch "$model" https://huggingface.co/handy-computer/cohere-transcribe-2.0-nano-gguf/resolve/main/cohere-transcribe-2.0-nano-Q8_0.gguf 2afb16bce03e75f2c25aefc3dbc0eaba8734a98a6ddb3bba50147d6b6fcbcd89
"$build/bin/transcribe-cli" -m "$model" -l fr --style clean --timestamps none -q "$src/samples/fleurs-fr.wav" | grep -q '^text: '
