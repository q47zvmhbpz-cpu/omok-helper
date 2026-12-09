#!/usr/bin/env bash
# Builds Rapfi (renju 15x15 weights only) to WebAssembly into web/engine/.
# Requires emsdk activated (emcc on PATH).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VENDOR="$ROOT/engine/vendor"
RAPFI_COMMIT=1387d11312190ec66665d361ff07a7c70221b78a
NETWORKS_COMMIT=7eeb19b55219a48138756293f92211a1539bab4d

mkdir -p "$VENDOR"
if [ ! -d "$VENDOR/rapfi/.git" ]; then
  git clone https://github.com/dhbloo/rapfi "$VENDOR/rapfi"
fi
git -C "$VENDOR/rapfi" fetch --depth 1 origin "$RAPFI_COMMIT"
git -C "$VENDOR/rapfi" checkout -q "$RAPFI_COMMIT"
if [ ! -d "$VENDOR/rapfi/Networks/mix9svq" ]; then
  rm -rf "$VENDOR/rapfi/Networks"
  git clone https://github.com/dhbloo/rapfi-networks "$VENDOR/rapfi/Networks"
fi
git -C "$VENDOR/rapfi/Networks" checkout -q "$NETWORKS_COMMIT"

# Upstream header misses <vector> with newer libc++ (emsdk 4+).
H="$VENDOR/rapfi/Rapfi/search/searchoutput.h"
grep -q '#include <vector>' "$H" || sed -i '0,/^#include/s//#include <vector>\n#include/' "$H"

# Newer Emscripten ignores Module.noExitRuntime; with EXIT_RUNTIME=1 the
# runtime exits as soon as main() returns (single-thread build returns at once).
sed -i 's/-s EXIT_RUNTIME=1 /-s EXIT_RUNTIME=0 /' "$VENDOR/rapfi/Rapfi/CMakeLists.txt"

# Our config and a preload list holding only the renju networks.
cp "$ROOT/engine/config.toml" "$VENDOR/rapfi/engine-config.toml"
cp "$ROOT/engine/wasm_preloads.txt" "$VENDOR/rapfi/Networks/wasm_preloads.txt"

mkdir -p "$ROOT/web/engine"
for SIMD in ON; do  # current Rapfi needs SIMD (iOS Safari 16.4+ has it)
  B="$VENDOR/build-simd-$SIMD"
  emcmake cmake -S "$VENDOR/rapfi/Rapfi" -B "$B" -DCMAKE_BUILD_TYPE=Release \
    -DNO_COMMAND_MODULES=ON -DNO_MULTI_THREADING=ON -DUSE_WASM_SIMD=$SIMD >/dev/null
  cmake --build "$B" -j"$(nproc)"
  cp "$B"/rapfi-single*.js "$B"/rapfi-single*.wasm "$B"/rapfi-single*.data "$ROOT/web/engine/"
done
ls -la "$ROOT/web/engine"
