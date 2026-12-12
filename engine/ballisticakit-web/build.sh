#!/bin/bash
# Builds the BombGang web client into ballisticakit-web/build.
# Needs: ../emsdk (4.0.10), CPython 3.13 built for emscripten-browser in deps/cpython-3.13
# (CFLAGS=-DPY_CALL_TRAMPOLINE), and assets from `make assets-cmake`.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$HERE/.."
source "$ROOT/../emsdk/emsdk_env.sh" >/dev/null 2>&1
A="$ROOT/build/assets/ba_data"
for p in "data:data" "textures:assets_textures" "meshes:assets_meshes" "fonts:assets_fonts" "audio:assets_audio"; do
  rsync -a --delete --exclude '*.png' "$A/${p%%:*}/" "$HERE/${p##*:}/"
done
# Game name shown in menus and messages.
find "$HERE/data/languages" -name '*.json' -exec perl -pi -e 's/BombSquad/BombGang/g' {} +
emcmake cmake -S "$HERE" -B "$HERE/build" -G Ninja -DCMAKE_BUILD_TYPE=Release >/dev/null
# Relink every time so changed Python and data files get repackaged.
rm -f "$HERE"/build/BallisticaKit.{html,js,wasm,data}
cmake --build "$HERE/build" -j"$(getconf _NPROCESSORS_ONLN)"
SIZE=$(wc -c < "$HERE/build/BallisticaKit.data" | tr -d " ")
DATA_VERSION=$(cat "$HERE/build/BallisticaKit.data" "$HERE/build/BallisticaKit.js" | shasum -a 256 | cut -c1-16)
sed -e "s/^var TOTAL_SIZE = [0-9]*;/var TOTAL_SIZE = $SIZE;/" -e "s/__DATA_VERSION__/$DATA_VERSION/" "$HERE/web/index.html" > "$HERE/build/index.html"
cp "$HERE"/web/*.png "$HERE"/web/*.js "$HERE/build/"
cp "$HERE"/web/manifest.webmanifest "$HERE/build/"
echo "Built. Serve with: cd $HERE/build && python3 -m http.server 8090"
