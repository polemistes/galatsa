#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-or-later
#
# Makes the .deb with the fine map data for Galatsa, the same for every kind of
# machine (docs/adr/0081-map-data-in-the-editions.md), from the files as
# packages/map-data/scripts/lay-out.ts lays them out.
#
# Usage: build-map-data-deb.sh <laid out files (a folder with usr/)> <version> <output folder>
set -eu
files=$1
version=$2
out=$3
here=$(cd "$(dirname "$0")" && pwd)/map-data
work=$(mktemp -d)
root=$work/galatsa-map-data_${version}-1_all
doc=$root/usr/share/doc/galatsa-map-data

mkdir -p "$root/usr/share/galatsa"
cp -r "$files/usr/share/galatsa/maps" "$root/usr/share/galatsa/maps"
install -Dm644 "$here/copyright" "$doc/copyright"
sed "s/@VERSION@/$version/" "$here/changelog" | gzip -9n > "$work/changelog.Debian.gz"
install -Dm644 "$work/changelog.Debian.gz" "$doc/changelog.Debian.gz"
find "$root" -type d -exec chmod 755 {} +
find "$root" -type f -exec chmod 644 {} +

size=$(du -sk "$root/usr" | cut -f1)
mkdir -p "$root/DEBIAN"
sed -e "s/@VERSION@/$version/" -e "s/@SIZE@/$size/" "$here/control" > "$root/DEBIAN/control"
mkdir -p "$out"
dpkg-deb --root-owner-group -Zxz --build "$root" "$out/galatsa-map-data_${version}-1_all.deb"
rm -rf "$work"
