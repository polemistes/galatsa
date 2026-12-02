#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-or-later
#
# Makes Galatsa's .deb from a built program, on Debian (docs/adr/0040-linux-packages.md):
# the files where install-files.sh puts them, the program stripped, the
# dependencies on the system's libraries found by dpkg-shlibdeps, a
# machine-readable copyright file and a changelog, as Debian wants them.
#
# Usage: build-deb.sh <program> <version> <output folder>
set -eu
program=$1
version=$2
out=$3
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
root=$work/galatsa_${version}-1_amd64

sh "$here/../linux/install-files.sh" "$program" "$root" "doc/galatsa"
# Debian keeps the GPL in /usr/share/common-licenses; the copyright file names it.
rm "$root/usr/share/doc/galatsa/LICENSE"
strip --strip-unneeded --remove-section=.comment --remove-section=.note "$root/usr/bin/galatsa"
install -Dm644 "$here/copyright" "$root/usr/share/doc/galatsa/copyright"
sed "s/@VERSION@/$version/" "$here/changelog" | gzip -9n > "$work/changelog.Debian.gz"
install -Dm644 "$work/changelog.Debian.gz" "$root/usr/share/doc/galatsa/changelog.Debian.gz"

# The libraries the program links to, as Debian names their packages.
mkdir -p "$work/debian"
printf 'Source: galatsa\n\nPackage: galatsa\nArchitecture: any\n' > "$work/debian/control"
depends=$(cd "$work" && dpkg-shlibdeps -O -e"$root/usr/bin/galatsa" 2>/dev/null | sed -n 's/^shlibs:Depends=//p')
size=$(du -sk "$root/usr" | cut -f1)

mkdir -p "$root/DEBIAN"
sed -e "s/@VERSION@/$version/" -e "s/@DEPENDS@/$depends/" -e "s/@SIZE@/$size/" \
  "$here/control" > "$root/DEBIAN/control"
mkdir -p "$out"
dpkg-deb --root-owner-group -Zxz --build "$root" "$out/galatsa_${version}-1_amd64.deb"
rm -rf "$work"
