# SPDX-License-Identifier: GPL-3.0-or-later
#
# Galatsa for Fedora and other RPM distributions (docs/adr/0040-linux-packages.md),
# from a built program and its files as install-files.sh lays them out
# (Source0, a tar of that tree). The dependencies on the system's libraries,
# WebKitGTK among them, are found by RPM from the program. Video and sound
# play through GStreamer, whose plugins are not libraries the program links:
# the base and good plugins are needed to play at all (sound output, WebM),
# the libav plugin for H.264 (MP4) is recommended.

Name:           galatsa
Version:        %{galatsa_version}
Release:        1%{?dist}
Summary:        Presentations on an infinite canvas
License:        GPL-3.0-or-later AND OFL-1.1 AND CC0-1.0 AND LicenseRef-Fedora-Public-Domain
URL:            https://github.com/polemistes/galatsa
Source0:        galatsa-%{version}-files.tar.gz
ExclusiveArch:  x86_64
Requires:       hicolor-icon-theme
Requires:       gstreamer1-plugins-base
Requires:       gstreamer1-plugins-good
Recommends:     gstreamer1-plugin-libav
# Maps are made of coarser data without it (docs/adr/0081).
Recommends:     galatsa-map-data

%global debug_package %{nil}
%global __brp_strip /usr/lib/rpm/brp-strip /usr/bin/strip

%description
Galatsa makes presentations on an infinite canvas, with a camera and saved
paths of slides that can be left and taken up again. It works without a
network and without an account, and shares a presentation as one HTML file,
as PDF or as pictures.

%prep
%setup -q -c -n galatsa-%{version}

%build
# Built already: the program is the one the other packages carry.

%install
cp -a usr %{buildroot}/

%files
%license %{_datadir}/licenses/galatsa/LICENSE
%license %{_datadir}/licenses/galatsa/fonts/
%license %{_datadir}/licenses/galatsa/map-data.txt
%{_bindir}/galatsa
%{_datadir}/applications/galatsa.desktop
%{_datadir}/mime/packages/galatsa.xml
%{_datadir}/icons/hicolor/*/apps/galatsa.png
%{_datadir}/icons/hicolor/scalable/apps/galatsa.svg

%changelog
* Wed Dec 02 2026 Robert Emil Berge <post@robertemilberge.no> - 0.1.0-1
- A test build of the desktop app.
