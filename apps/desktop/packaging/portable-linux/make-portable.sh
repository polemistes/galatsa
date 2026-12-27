#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-or-later
#
# Makes the portable Galatsa for Linux: a folder "galatsa" with the program,
# the script that starts it, the empty galatsa-data folder that makes it
# portable, the fine map data, and the licences; packed as a tar.gz.
#
# Usage: make-portable.sh <program> <output folder>
set -eu
program=$1
out=$2
here=$(cd "$(dirname "$0")" && pwd)
repo=$here/../../../..
work=$(mktemp -d)
folder=$work/galatsa
install -Dm755 "$program" "$folder/galatsa"
strip --strip-unneeded "$folder/galatsa"
install -Dm755 "$here/start-galatsa" "$folder/start-galatsa"
install -Dm644 "$here/README.txt" "$folder/README.txt"
mkdir -p "$folder/galatsa-data"
install -Dm644 "$repo/LICENSE" "$folder/LICENSE"
for font in noto-sans noto-serif noto-sans-mono; do
  install -Dm644 "$repo/apps/web/dist/licenses/fonts/$font.txt" "$folder/licenses/fonts/$font.txt"
done
install -Dm644 "$repo/apps/web/dist/licenses/map-data.txt" "$folder/licenses/map-data.txt"
# All of the map data (docs/adr/0081-map-data-in-the-editions.md): the fine
# part beside the program, where it looks for it.
cp -r "$repo/apps/desktop/dist/maps" "$folder/maps"
mkdir -p "$out"
tar -C "$work" -czf "$out/galatsa-portable-linux-x86_64.tar.gz" galatsa
rm -rf "$work"
