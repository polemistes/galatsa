#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-or-later
#
# Makes the portable Galatsa for macOS: a folder "Galatsa" with Galatsa.app,
# the galatsa-data folder next to it that makes it portable (the program
# keeps its library there), a README and the licences; packed as a zip with
# ditto, which keeps the app's links and signature.
#
# Usage: make-portable.sh <Galatsa.app> <output folder>
set -eu
app=$1
out=$2
here=$(cd "$(dirname "$0")" && pwd)
repo=$here/../../../..
work=$(mktemp -d)
folder=$work/Galatsa
mkdir -p "$folder/galatsa-data" "$folder/licenses/fonts"
ditto "$app" "$folder/Galatsa.app"
cp "$here/README.txt" "$folder/README.txt"
cp "$here/../portable-data-README.txt" "$folder/galatsa-data/README.txt"
cp "$repo/LICENSE" "$folder/LICENSE.txt"
for font in noto-sans noto-serif noto-sans-mono; do
  cp "$repo/apps/web/dist/licenses/fonts/$font.txt" "$folder/licenses/fonts/$font.txt"
done
# The map data itself is in Galatsa.app (docs/adr/0081-map-data-in-the-editions.md).
cp "$repo/apps/web/dist/licenses/map-data.txt" "$folder/licenses/map-data.txt"
mkdir -p "$out"
ditto -c -k --keepParent "$folder" "$out/galatsa-portable-macos-universal.zip"
rm -rf "$work"
