# SPDX-License-Identifier: GPL-3.0-or-later
#
# The fine map data for Galatsa on Fedora and other RPM distributions
# (docs/adr/0081-map-data-in-the-editions.md), the same for every kind of
# machine: from the files as packages/map-data/scripts/lay-out.ts lays them out
# (Source0, a tar of that tree). The version is the data's own, so a new version
# of the program does not bring it down again.

Name:           galatsa-map-data
Version:        %{map_data_version}
Release:        1%{?dist}
Summary:        Fine map data for Galatsa
License:        GPL-3.0-or-later AND CC0-1.0 AND ODbL-1.0 AND LicenseRef-Fedora-Public-Domain
URL:            https://github.com/polemistes/galatsa
Source0:        galatsa-map-data-%{version}-files.tar.gz
BuildArch:      noarch
Enhances:       galatsa

%description
The maps in Galatsa are made of map data that comes with the program. This is
the finest of it: coasts, borders, lakes, rivers, roads, railways, towns and
forest for maps of countries and regions, and the heights that mountains are
drawn from. Without it, maps can be made of any place in the world, but with
coarser lines.

%prep
%setup -q -c -n galatsa-map-data-%{version}

%build
# Nothing to build: the files are used as they are.

%install
cp -a usr %{buildroot}/

%files
%license %{_datadir}/licenses/galatsa-map-data/LICENSE
%license %{_datadir}/licenses/galatsa-map-data/map-data.txt
%{_datadir}/galatsa/

%changelog
* Sun Dec 27 2026 Robert Emil Berge <post@robertemilberge.no> - 5.1.2.3-1
- The fine map data, in a package of its own.
