#!/bin/sh
# Regenerates the raster icons from assets/icon-square.svg (the single icon source).
# Requires ImageMagick 7 with an SVG renderer (librsvg or the internal MSVG renderer).
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
SOURCE="$ROOT/assets/icon-square.svg"

for size in 16 32 48 64 128 256; do
  magick -background none -depth 8 "$SOURCE" -resize "${size}x${size}" "$ROOT/packaging/linux/icons/${size}x${size}.png"
done

# Runtime icon (BrowserWindow, managed Linux launcher, Windows installer source). 256 is the largest size the hicolor set uses.
magick -background none -depth 8 "$SOURCE" -resize 256x256 "$ROOT/assets/icon-square.png"
