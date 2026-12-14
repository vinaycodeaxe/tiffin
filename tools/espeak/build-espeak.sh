#!/usr/bin/env bash
# Builds eSpeak NG for Tiffin's text to speech, reproducibly, from a pinned release:
#   tools/espeak/dist/espeak-ng.mjs — eSpeak NG compiled to WebAssembly with its English and Hindi data
#   (LANGS), as one ES module. apps/web ships it as vendor/phonemizer/espeak-ng.mjs, loaded only
#   by its own worker (vendor/phonemizer/worker.js), never in a chunk with Tiffin's code.
#
# Source: eSpeak NG 1.52.0 (https://github.com/espeak-ng/espeak-ng/tree/1.52.0), GPL-3.0-or-later, with
# tools/espeak/espeak-ng.patch, built with Emscripten (emsdk 7.0.5) by the steps below. The output is
# GPL-3.0-or-later too; this script and the patch are its build instructions.
#
# Needs git, curl, a C/C++ compiler, make and Python 3 (3.10+ is fetched, pinned, if the system's is older).
# Everything it downloads goes outside the repository: emsdk to $EMSDK_DIR (~/.local/emsdk), the rest to
# $WORK (~/.cache/tiffin-espeak).
# Usage: tools/espeak/build-espeak.sh          (English and Hindi; Hindi adds ~31 KB gzipped)
#        LANGS=en tools/espeak/build-espeak.sh
set -euo pipefail

ESPEAK_TAG=1.52.0
ESPEAK_COMMIT=4870adfa25b1a32b4361592f1be8a40337c58d6c
EMSDK_VERSION=7.0.5
CMAKE_VERSION=3.31.6
# python-build-standalone, for systems whose Python is older than emsdk needs.
PYTHON_RELEASE=20261211
PYTHON_VERSION=3.12.16
LANGS=${LANGS:-en hi}

HERE=$(cd "$(dirname "$0")" && pwd)
EMSDK_DIR=${EMSDK_DIR:-$HOME/.local/emsdk}
WORK=${WORK:-$HOME/.cache/tiffin-espeak}
SRC=$WORK/espeak-ng-$ESPEAK_TAG
JOBS=$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 4)
mkdir -p "$WORK" "$HERE/dist"

# 0. Python 3.10+ (emsdk's requirement).
PYTHON=python3
if ! python3 -c 'import sys; sys.exit(sys.version_info < (3, 10))' 2>/dev/null; then
	case "$(uname -s)-$(uname -m)" in
		Darwin-arm64) TRIPLE=aarch64-apple-darwin SHA=d23c2f686408b109ed02e3ad3aa23cbd7dcc2da2cc98b52a7992f1b368a74d97 ;;
		Darwin-x86_64) TRIPLE=x86_64-apple-darwin SHA=d642d077d284f2cb95c9ddef23f186257f3383ea6a8d249c54cb4129f6f0a88e ;;
		Linux-aarch64) TRIPLE=aarch64-unknown-linux-gnu SHA=8a128b065cf47c8bc1a1d2174b590e5a0243f0d9fb70387b006d78129f4934a1 ;;
		Linux-x86_64) TRIPLE=x86_64-unknown-linux-gnu SHA=cd959f38722c05b785b263c2514ef9fae32ee0f216de415986e673d6af73dda7 ;;
		*) echo "Install Python 3.10 or newer" >&2; exit 1 ;;
	esac
	if [ ! -x "$WORK/python/bin/python3" ]; then
		TARBALL=$WORK/python.tar.gz
		curl -fsSL -o "$TARBALL" "https://github.com/astral-sh/python-build-standalone/releases/download/$PYTHON_RELEASE/cpython-$PYTHON_VERSION%2B$PYTHON_RELEASE-$TRIPLE-install_only.tar.gz"
		echo "$SHA  $TARBALL" | shasum -a 256 -c - >/dev/null
		tar -xzf "$TARBALL" -C "$WORK"
		rm "$TARBALL"
	fi
	PYTHON=$WORK/python/bin/python3
fi
export EMSDK_PYTHON=$PYTHON

# 1. CMake, from PyPI into a private virtual environment.
if [ ! -x "$WORK/venv/bin/cmake" ]; then
	rm -rf "$WORK/venv"
	"$PYTHON" -m venv "$WORK/venv"
	"$WORK/venv/bin/pip" install --quiet "cmake==$CMAKE_VERSION"
fi
export PATH="$WORK/venv/bin:$PATH"

# 2. Emscripten.
if [ ! -d "$EMSDK_DIR/.git" ]; then
	git clone --quiet https://github.com/emscripten-core/emsdk.git "$EMSDK_DIR"
fi
git -C "$EMSDK_DIR" fetch --quiet --tags
git -C "$EMSDK_DIR" checkout --quiet "$EMSDK_VERSION"
"$EMSDK_DIR/emsdk" install "$EMSDK_VERSION" >/dev/null
"$EMSDK_DIR/emsdk" activate "$EMSDK_VERSION" >/dev/null
# shellcheck disable=SC1091
EMSDK_QUIET=1 source "$EMSDK_DIR/emsdk_env.sh"

# 3. eSpeak NG at the pinned release, checked against its commit.
if [ ! -d "$SRC/.git" ]; then
	git clone --quiet --depth 1 --branch "$ESPEAK_TAG" https://github.com/espeak-ng/espeak-ng.git "$SRC"
fi
if [ "$(git -C "$SRC" rev-parse HEAD)" != "$ESPEAK_COMMIT" ]; then
	echo "eSpeak NG $ESPEAK_TAG is not commit $ESPEAK_COMMIT" >&2
	exit 1
fi
git -C "$SRC" checkout --quiet -- .
git -C "$SRC" clean --quiet -fdx
(cd "$SRC" && patch --quiet -p1 <"$HERE/espeak-ng.patch")

COMMON=(-DCMAKE_BUILD_TYPE=Release -DUSE_MBROLA=OFF -DUSE_LIBSONIC=OFF -DUSE_LIBPCAUDIO=OFF -DUSE_ASYNC=OFF)

# 4. The data (phonemes, intonations, dictionaries), compiled by a native eSpeak NG as upstream does.
cmake -S "$SRC" -B "$WORK/native" "${COMMON[@]}" >/dev/null
cmake --build "$WORK/native" --target data -j "$JOBS" >/dev/null
DATA=$WORK/data/espeak-ng-data
rm -rf "$WORK/data"
mkdir -p "$DATA/lang"
for f in phondata phonindex phontab intonations; do cp "$WORK/native/espeak-ng-data/$f" "$DATA/"; done
for lang in $LANGS; do
	cp "$WORK/native/espeak-ng-data/${lang}_dict" "$DATA/"
	# The language's voice files (e.g. lang/gmw/en, lang/gmw/en-US, lang/inc/hi).
	(cd "$WORK/native/espeak-ng-data/lang" && find . -type f \( -name "$lang" -o -name "$lang-*" \) -print) |
		while read -r f; do
			mkdir -p "$DATA/lang/$(dirname "$f")"
			cp "$WORK/native/espeak-ng-data/lang/$f" "$DATA/lang/$f"
		done
done

# 5. The library, compiled to WebAssembly (phonemes only: no Klatt or speech-player synthesizers).
#    eSpeak NG's include/compat/wctype.h maps isw*() to its own Unicode functions with macros, which would
#    also rewrite musl's later declarations in <wchar.h>: including that first keeps them apart.
rm -rf "$WORK/wasm"
emcmake cmake -S "$SRC" -B "$WORK/wasm" "${COMMON[@]}" -DCMAKE_INSTALL_PREFIX=/usr \
	-DBUILD_SHARED_LIBS=OFF -DUSE_KLATT=OFF -DUSE_SPEECHPLAYER=OFF -DCMAKE_C_FLAGS="-include wchar.h" >/dev/null
cmake --build "$WORK/wasm" --target espeak-ng -j "$JOBS" >/dev/null

# 6. Upstream's emscripten glue (WebIDL bindings + the patched post.js), linked into one ES module with
#    the data embedded where the library looks for it (/usr/share/espeak-ng-data).
GLUE=$WORK/glue
rm -rf "$GLUE"
mkdir -p "$GLUE"
cp "$SRC/emscripten/espeakng_glue.cpp" "$SRC/emscripten/espeakng_glue.idl" "$SRC/emscripten/post.js" "$GLUE/"
(cd "$GLUE" && "$PYTHON" "$EMSDK/upstream/emscripten/tools/webidl_binder.py" espeakng_glue.idl glue)
LIBS=$(find "$WORK/wasm/src" -name '*.a' | sort)
# shellcheck disable=SC2086
em++ -O3 -I "$GLUE" -I "$SRC/src/include/espeak-ng" "$GLUE/espeakng_glue.cpp" $LIBS \
	-sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createEspeakNG -sENVIRONMENT=worker,node \
	-sSINGLE_FILE=1 -sALLOW_MEMORY_GROWTH=1 -sFORCE_FILESYSTEM=1 -sDYNAMIC_EXECUTION=0 \
	-sEXPORTED_RUNTIME_METHODS=FS \
	--embed-file "$DATA@/usr/share/espeak-ng-data" \
	--post-js "$GLUE/glue.js" --post-js "$GLUE/post.js" \
	-o "$HERE/dist/espeak-ng.mjs"

{
	echo "eSpeak NG $ESPEAK_TAG ($ESPEAK_COMMIT), GPL-3.0-or-later"
	echo "Built by tools/espeak/build-espeak.sh with tools/espeak/espeak-ng.patch, Emscripten $EMSDK_VERSION"
	echo "Languages: $LANGS"
	echo "SHA-256: $(shasum -a 256 "$HERE/dist/espeak-ng.mjs" | cut -d' ' -f1)"
} >"$HERE/dist/BUILD.txt"
cat "$HERE/dist/BUILD.txt"
ls -l "$HERE/dist/espeak-ng.mjs"
