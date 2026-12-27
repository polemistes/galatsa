#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-or-later
#
# Puts the built program and its files where Linux distributions keep them,
# under a root (a package's staging folder): the program, the desktop file,
# the file type, the icons, the licences. Every package (Arch, deb, rpm)
# uses it, so they install the same files.
#
# Usage: install-files.sh <program> <root> <licence folder name>
#   e.g. install-files.sh target/release/galatsa "$pkgdir" licenses/galatsa
set -eu
program=$1
root=$2
licences=${3:-licenses/galatsa}
here=$(dirname "$0")
repo=$here/../../../..

install -Dm755 "$program" "$root/usr/bin/galatsa"
install -Dm644 "$here/galatsa.desktop" "$root/usr/share/applications/galatsa.desktop"
install -Dm644 "$here/galatsa.xml" "$root/usr/share/mime/packages/galatsa.xml"
for size in 32 48 64 128 256 512; do
  install -Dm644 "$here/icons/galatsa-$size.png" \
    "$root/usr/share/icons/hicolor/${size}x${size}/apps/galatsa.png"
done
install -Dm644 "$here/icons/galatsa.svg" "$root/usr/share/icons/hicolor/scalable/apps/galatsa.svg"
install -Dm644 "$repo/LICENSE" "$root/usr/share/$licences/LICENSE"
for font in noto-sans noto-serif noto-sans-mono; do
  install -Dm644 "$repo/apps/web/dist/licenses/fonts/$font.txt" \
    "$root/usr/share/$licences/fonts/$font.txt"
done
# Where the coarse map data in the program comes from. The fine is a package of
# its own, galatsa-map-data (docs/adr/0081-map-data-in-the-editions.md).
install -Dm644 "$repo/apps/web/dist/licenses/map-data.txt" "$root/usr/share/$licences/map-data.txt"
