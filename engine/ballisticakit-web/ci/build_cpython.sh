#!/bin/bash
# Builds CPython 3.13 for the browser into deps/cpython-3.13 (skips if built).
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
CPY="$HERE/deps/cpython-3.13"
CPYTHON_SHA=cf31c2454b81145ba25a15b19e739424dd0869c2
[ -f "$CPY/builddir/emscripten-browser/libpython3.13.a" ] && { echo "cpython already built"; exit 0; }
source "$HERE/../../emsdk/emsdk_env.sh" >/dev/null 2>&1
mkdir -p "$CPY" && cd "$CPY"
if [ ! -f configure ]; then
  git init -q . && git remote add origin https://github.com/python/cpython.git
  git fetch -q --depth 1 origin "$CPYTHON_SHA" && git checkout -q FETCH_HEAD
fi
JOBS=$(getconf _NPROCESSORS_ONLN)
mkdir -p builddir/build && (cd builddir/build && ../../configure -C >/dev/null && make -j"$JOBS" >/dev/null)
BUILD_PY="$CPY/builddir/build/python"; [ -x "$BUILD_PY" ] || BUILD_PY="$BUILD_PY.exe"
mkdir -p builddir/emscripten-browser && cd builddir/emscripten-browser
CONFIG_SITE="$CPY/Tools/wasm/config.site-wasm32-emscripten" emconfigure ../../configure -C \
  --host=wasm32-unknown-emscripten --build="$(../../config.guess)" \
  --with-emscripten-target=browser --enable-wasm-dynamic-linking \
  --with-build-python="$BUILD_PY" CFLAGS=-DPY_CALL_TRAMPOLINE >/dev/null
emmake make -j"$JOBS" >/dev/null
ls -la libpython3.13.a
