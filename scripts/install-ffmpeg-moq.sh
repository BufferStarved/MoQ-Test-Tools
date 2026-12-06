#!/usr/bin/env bash
# Install the OpenMOQ ffmpeg build that includes the native `moq` muxer.
# This does not replace the system ffmpeg used for SRT, RTMP, and WHIP.
# The MoQ output picker calls tools/ffmpeg-moq/bin/ffmpeg only when
# moq_output=ffmpeg-moq.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$ROOT/tools/ffmpeg-moq"
BIN="$DEST/bin/ffmpeg"
REPO="${FFMPEG_MOQ_REPO:-openmoq/FFmpeg}"
TAG="${FFMPEG_MOQ_TAG:-moq-0.2.0}"

os="$(uname -s | tr '[:upper:]' '[:lower:]')"
arch="$(uname -m)"
case "$os-$arch" in
  darwin-arm64) asset="ffmpeg-moq-macos-arm64-aff18cf753.tar.xz" ;;
  darwin-x86_64) asset="ffmpeg-moq-macos-x86_64-aff18cf753.tar.xz" ;;
  linux-x86_64) asset="ffmpeg-moq-linux-x86_64-aff18cf753.tar.xz" ;;
  linux-aarch64|linux-arm64) asset="ffmpeg-moq-linux-aarch64-aff18cf753.tar.xz" ;;
  *)
    echo "No OpenMOQ ffmpeg asset for $os-$arch. Set FFMPEG_MOQ to a binary with -f moq." >&2
    exit 1
    ;;
esac

if [[ "${1:-}" != "--force" && -x "$BIN" ]]; then
  echo "OpenMOQ ffmpeg already installed: $BIN"
  "$BIN" -hide_banner -muxers 2>/dev/null | awk '$2=="moq"{found=1} END{exit !found}' \
    && echo "muxer: moq" \
    || echo "warning: installed binary did not list the moq muxer" >&2
  exit 0
fi

mkdir -p "$DEST"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
url="https://github.com/${REPO}/releases/download/${TAG}/${asset}"
echo "Downloading $url"
curl -fsSL "$url" -o "$tmp/ffmpeg-moq.tar.xz"
tar -xJf "$tmp/ffmpeg-moq.tar.xz" -C "$tmp"
found="$(find "$tmp" -type f -name ffmpeg -perm -111 | head -1)"
if [[ -z "$found" ]]; then
  echo "Archive did not contain an ffmpeg binary" >&2
  exit 1
fi
mkdir -p "$DEST/bin"
cp "$found" "$BIN"
chmod +x "$BIN"
"$BIN" -hide_banner -muxers | awk '$2=="moq"{found=1} END{exit !found}'
echo "Installed $BIN ($TAG)"
