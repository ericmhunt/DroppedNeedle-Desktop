#!/bin/sh
# Regenerates the icon masters and raster icons from assets/icon-square.svg (the single icon source).
# Requires ImageMagick 7 with an SVG renderer (librsvg or the internal MSVG renderer).
# The SVG is a traced bitmap, so the 1024 master is the highest-fidelity render available; every other size downsamples from it.
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
SOURCE="$ROOT/assets/icon-square.svg"
MASTER="$ROOT/assets/icon-square-1024.png"

magick -background none -density 1200 "$SOURCE" -resize 1024x1024 -depth 8 "$MASTER"

for size in 16 32 48 64 128 256; do
  magick -background none -depth 8 "$MASTER" -resize "${size}x${size}" "$ROOT/packaging/linux/icons/${size}x${size}.png"
done

# Runtime icon (BrowserWindow, managed Linux launcher, Windows installer source). 256 is the largest size the hicolor set uses.
magick -background none -depth 8 "$MASTER" -resize 256x256 "$ROOT/assets/icon-square.png"
