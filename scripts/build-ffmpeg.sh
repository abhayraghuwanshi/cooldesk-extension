#!/usr/bin/env bash
# The trimmed ffmpeg CoolDesk ships inside the app (Tauri externalBin, see
# src-tauri/tauri.macos.conf.json) to play videos WebKit can't decode itself:
# AV1 on Macs before M3, and MKV, AVI, WMV, FLV, MPG, … files.
# src-tauri/src/video_compat.rs converts those to H.264 for the player.
#
# Everything is switched off, then only what that needs goes back in: reading
# the common containers and codecs, Apple's H.264 encoder (VideoToolbox),
# AAC, MP4 out, and JPEG stills for thumbnails.
# LGPL only: no --enable-gpl or nonfree parts (so no x264). dav1d (BSD, the
# AV1 decoder) is built here and linked in statically, so the result is one
# self-contained file with no dependencies beyond macOS.
#
# Output: src-tauri/binaries/ffmpeg-aarch64-apple-darwin (CoolDesk is Apple
#         Silicon only), plus src-tauri/binaries/README-ffmpeg.md (the
#         licence notice: versions, sources, how it was built).
# Usage:  scripts/build-ffmpeg.sh [--force]
# Needs:  Xcode command line tools, python3 (meson and ninja are installed
#         from PyPI into a venv inside the build folder, nothing system-wide),
#         and network the first time. Sources and build files stay in
#         src-tauri/target/ffmpeg-build.
set -euo pipefail

FFMPEG_VERSION=9.0.1
DAV1D_VERSION=1.5.4
# Checked on every build: a changed tarball stops it.
FFMPEG_SHA256=cf38e0e28c7e5605942c4a77755349b0145804a397af37eb1fb4c77cb237f635
DAV1D_SHA256=686616b7c69eb88d44459391ab25cac13b6647a3b288835c5784e71c1514a5c5

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT_DIR="$ROOT/src-tauri/binaries"
OUT="$OUT_DIR/ffmpeg-aarch64-apple-darwin"
WORK="$ROOT/src-tauri/target/ffmpeg-build"
PREFIX="$WORK/prefix"
JOBS="$(sysctl -n hw.ncpu 2>/dev/null || echo 4)"
export MACOSX_DEPLOYMENT_TARGET=11.0

if [[ "$(uname -s)" != Darwin ]]; then
  echo "build-ffmpeg: macOS only, skipping"
  exit 0
fi
if [[ "$(uname -m)" != arm64 ]]; then
  echo "build-ffmpeg: build on an Apple Silicon Mac (CoolDesk ships arm64 only)" >&2
  exit 1
fi
if [[ -x "$OUT" && "${1:-}" != "--force" ]]; then
  echo "build-ffmpeg: $OUT is already built (--force to rebuild)"
  exit 0
fi

mkdir -p "$WORK" "$OUT_DIR"
cd "$WORK"

# fetch URL FILE SHA256: download once, then check it against the pinned sum.
fetch() {
  local url=$1 file=$2 want=$3 got
  if [[ ! -f "$file" ]]; then
    echo "build-ffmpeg: downloading $url"
    curl -fL --retry 3 -o "$file.part" "$url"
    mv "$file.part" "$file"
  fi
  got="$(shasum -a 256 "$file" | cut -d' ' -f1)"
  if [[ -n "$want" && "$got" != "$want" ]]; then
    echo "build-ffmpeg: $file checksum $got, expected $want" >&2
    exit 1
  fi
  echo "build-ffmpeg: $file sha256 $got"
}

fetch "https://ffmpeg.org/releases/ffmpeg-$FFMPEG_VERSION.tar.xz" "ffmpeg-$FFMPEG_VERSION.tar.xz" "$FFMPEG_SHA256"
fetch "https://downloads.videolan.org/pub/videolan/dav1d/$DAV1D_VERSION/dav1d-$DAV1D_VERSION.tar.xz" "dav1d-$DAV1D_VERSION.tar.xz" "$DAV1D_SHA256"

# meson + ninja for dav1d, kept inside the build folder.
if [[ ! -x "$WORK/venv/bin/meson" ]]; then
  python3 -m venv "$WORK/venv"
  "$WORK/venv/bin/pip" install --quiet --disable-pip-version-check meson ninja
fi
export PATH="$WORK/venv/bin:$PATH"

# ── dav1d, static ──────────────────────────────────────────────────────────
rm -rf "dav1d-$DAV1D_VERSION" dav1d-build "$PREFIX"
tar xf "dav1d-$DAV1D_VERSION.tar.xz"
meson setup dav1d-build "dav1d-$DAV1D_VERSION" \
  --prefix="$PREFIX" --libdir=lib --buildtype=release --default-library=static \
  -Denable_tools=false -Denable_tests=false -Denable_examples=false -Denable_docs=false
ninja -C dav1d-build install

# ── ffmpeg, trimmed ────────────────────────────────────────────────────────
DEMUXERS=mov,matroska,avi,asf,flv,mpegts,mpegps,mpegvideo,ogg,dv
DECODERS=libdav1d,h264,hevc,vp8,vp9,mpeg1video,mpeg2video,mpeg4,h263,msmpeg4v1,msmpeg4v2,msmpeg4v3,wmv1,wmv2,wmv3,vc1,theora,prores,mjpeg,dvvideo
# Old Flash video (Sorenson, On2 VP6) and its audio; AMR is old phone video.
DECODERS+=,flv,vp6,vp6f,vp6a,adpcm_swf,nellymoser,amrnb,amrwb
# truehd/mlp and the Blu-ray/DVD PCM kinds: films in MKV, M2TS and VOB.
DECODERS+=,aac,aac_latm,mp3,mp3float,mp2,mp2float,ac3,eac3,dca,truehd,mlp,opus,vorbis,flac,alac,wmav1,wmav2,wmapro
DECODERS+=,pcm_s16le,pcm_s16be,pcm_s24le,pcm_s24be,pcm_s32le,pcm_f32le,pcm_u8,pcm_alaw,pcm_mulaw,pcm_bluray,pcm_dvd,adpcm_ima_qt
PARSERS=h264,hevc,av1,vp8,vp9,mpegvideo,mpeg4video,h263,vc1,mjpeg,dvd_nav,aac,aac_latm,ac3,dca,mlp,mpegaudio,opus,vorbis,flac
ENCODERS=h264_videotoolbox,aac,mjpeg
MUXERS=mp4,image2,null
FILTERS=scale,format,aformat,aresample,null,anull,copy,acopy
BSFS=aac_adtstoasc,extract_extradata

rm -rf "ffmpeg-$FFMPEG_VERSION"
tar xf "ffmpeg-$FFMPEG_VERSION.tar.xz"
cd "ffmpeg-$FFMPEG_VERSION"
CONFIGURE=(
  --prefix="$PREFIX"
  --cc=clang
  --extra-cflags="-mmacosx-version-min=$MACOSX_DEPLOYMENT_TARGET -I$PREFIX/include"
  --extra-ldflags="-mmacosx-version-min=$MACOSX_DEPLOYMENT_TARGET -L$PREFIX/lib"
  --pkg-config-flags=--static
  --disable-everything --disable-autodetect --disable-network --disable-doc --disable-debug
  --disable-ffplay --disable-ffprobe --disable-avdevice
  --enable-static --disable-shared
  --enable-videotoolbox --enable-zlib --enable-libdav1d
  --enable-protocol=file,pipe
  --enable-demuxer="$DEMUXERS"
  --enable-decoder="$DECODERS"
  --enable-parser="$PARSERS"
  --enable-encoder="$ENCODERS"
  --enable-muxer="$MUXERS"
  --enable-filter="$FILTERS"
  --enable-bsf="$BSFS"
)
PKG_CONFIG_PATH="$PREFIX/lib/pkgconfig" ./configure "${CONFIGURE[@]}"
make -j"$JOBS"

# Refuse anything that would make the binary depend on more than macOS.
if otool -L ffmpeg | tail -n +2 | awk '{print $1}' | grep -v -E '^(/System/|/usr/lib/)'; then
  echo "build-ffmpeg: ffmpeg links a library outside macOS (above)" >&2
  exit 1
fi
if grep -q '^#define CONFIG_GPL 1' config.h || grep -q '^#define CONFIG_NONFREE 1' config.h; then
  echo "build-ffmpeg: this build would be GPL or nonfree" >&2
  exit 1
fi

cp ffmpeg "$OUT"
chmod 755 "$OUT"
strip -x "$OUT" 2>/dev/null || true
# The licences ship in the app, in Resources/licenses/ffmpeg (tauri.macos.conf.json).
cp COPYING.LGPLv2.1 "$OUT_DIR/COPYING.LGPLv2.1"
cp "../dav1d-$DAV1D_VERSION/COPYING" "$OUT_DIR/COPYING.dav1d"

cat > "$OUT_DIR/README-ffmpeg.md" <<EOF
# ffmpeg in CoolDesk

CoolDesk includes \`ffmpeg\` $FFMPEG_VERSION (https://ffmpeg.org), licensed under the
GNU Lesser General Public License v2.1 or later, and dav1d $DAV1D_VERSION
(https://code.videolan.org/videolan/dav1d), BSD 2-clause, linked into it.
It is used only to convert videos the system can't play for CoolDesk's viewer.
Their licences are in COPYING.LGPLv2.1 and COPYING.dav1d next to this file.

Built by \`scripts/build-ffmpeg.sh\` from the unmodified release sources:

- https://ffmpeg.org/releases/ffmpeg-$FFMPEG_VERSION.tar.xz
- https://downloads.videolan.org/pub/videolan/dav1d/$DAV1D_VERSION/dav1d-$DAV1D_VERSION.tar.xz

ffmpeg configure flags:

\`\`\`
${CONFIGURE[*]//"$WORK"/<build>}
\`\`\`
EOF

echo "build-ffmpeg: $(du -h "$OUT" | cut -f1) $OUT"
