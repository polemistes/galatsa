# 0040 Linux packages and the portable edition for Linux

- Status: proposed
- Date: 2026-12-02
- Code: `apps/desktop/packaging/linux` (the desktop file, the file type, the icons, `install-files.sh`), `packaging/arch/PKGBUILD`, `packaging/deb` (`build-deb.sh`, `control`, `changelog`, `copyright`), `packaging/rpm/galatsa.spec`, `packaging/portable-linux` (`start-galatsa`, `make-portable.sh`, `README.txt`); `--portable` in `scripts/desktop-check.ts`; `.github/workflows/linux-packages.yml`

## Context

F2-12a: an Arch package, a deb and an rpm that use the system's web engine and other system libraries as dependencies (R13, the users' requirement), with a desktop file, an icon and the `.galatsa` file type; built and installed in clean containers in GitHub, the app started there without a screen, the distributions' own checks (`namcap`, `lintian`, `rpmlint`) without errors. And the portable edition for Linux (S4, T20): a folder for a USB stick, with the program and the library together, that writes nowhere else and says plainly when the web engine is missing. The maintainer is the name and address of the machine's git identity (P15, the users' decision). The two-week rule does not apply to distribution builds (L8).

## Decision

### One set of files

Since [0081](0081-map-data-in-the-editions.md) there is a second package, `galatsa-map-data`, with the fine map data for every kind of machine, which this one recommends; the portable edition has it in its folder `maps`; and the checks run both without it and with it.

`install-files.sh` lays out what every package installs: `/usr/bin/galatsa`, `galatsa.desktop` (with the file type, `Office;Presentation`), the shared-mime-info file type `application/vnd.galatsa.presentation+zip` for `*.galatsa` (a kind of zip), the icon in the hicolor sizes from 32 to 512 and as SVG, and the licences (GPL, and the fonts' OFL). The distributions' own hooks or triggers update the desktop, MIME and icon caches, so the packages have no scripts of their own.

### Arch: from the source

As Arch packages are: the PKGBUILD clones the repository at a commit, installs the npm packages and fetches the crates in `prepare`, builds with `tauri build --no-bundle` in `build`, and installs the files in `package`. `GALATSA_DISTRIBUTION_BUILD=1` and `pnpm_config_minimum_release_age=0` turn off the two-week rule there (L8); the build's paths are kept out of the program (`--remap-path-prefix`). Depends: `webkit2gtk-4.1`, `gtk3`, `glib2`, `cairo`, `gdk-pixbuf2`, `libsoup3`, `hicolor-icon-theme`.

### deb and rpm: the built program

Both carry the program built once in the workflow (Ubuntu's glibc is older than Debian's and Fedora's, so it runs on both):

- **deb** (`build-deb.sh`, on Debian): the files, the program stripped, the dependencies on the system's libraries found by `dpkg-shlibdeps` (WebKitGTK among them), a machine-readable `copyright` that points to `/usr/share/common-licenses/GPL-3`, and a `changelog.Debian.gz`.
- **rpm** (`galatsa.spec`): the files from a tar of the laid-out tree; RPM finds the dependencies on the system's libraries from the program.

### The portable edition

A folder `galatsa` with the program, `start-galatsa`, an empty `galatsa-data` (which makes the program keep its library and its web view's data there, 0036), a short README and the licences. `start-galatsa` checks for WebKitGTK 4.1 and, if it is missing, says so with what to install for Debian and Ubuntu, Fedora and Arch (in Norwegian or English after the system's language, in the terminal and, where zenity or kdialog is there, in a window). Then it points the places programs keep caches and settings (`XDG_CACHE_HOME`, `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_STATE_HOME`) at folders in `galatsa-data/system`, so that GTK, WebKitGTK and Mesa write there too, and starts the program in its place (`exec`).

### Video and sound (F3-09b)

WebKitGTK plays video and sound through the system's GStreamer, whose plugins are not libraries the program links, so no tool finds them. Each package names them after its distribution's custom (R13); the packages of the distributions' own WebKitGTK, checked:

- **Debian** ([libwebkit2gtk-4.1-0 in trixie](https://packages.debian.org/trixie/libwebkit2gtk-4.1-0)) depends on `gstreamer1.0-plugins-base` and `-good` and recommends `-libav` and `-bad`. Galatsa's `control` says the same itself: `Depends` for what playing needs at all, `Recommends` for more formats ([Debian policy, 7.2](https://www.debian.org/doc/debian-policy/ch-relationships.html#binary-dependencies-depends-recommends-suggests-enhances-pre-depends)).
- **Fedora** ([webkit2gtk4.1 in Fedora 43](https://packages.fedoraproject.org/pkgs/webkitgtk/webkit2gtk4.1/fedora-43.html)) requires only `gstreamer1-plugins-base`. Galatsa's spec requires `gstreamer1-plugins-base` and `-good` and recommends [`gstreamer1-plugin-libav`](https://packages.fedoraproject.org/pkgs/gstreamer1-plugin-libav/gstreamer1-plugin-libav/) (a weak dependency, which dnf installs by default; [Fedora's guidelines](https://docs.fedoraproject.org/en-US/packaging-guidelines/WeakDependencies/)).
- **Arch** ([webkit2gtk-4.1](https://archlinux.org/packages/extra/x86_64/webkit2gtk-4.1/)) lists `gst-plugins-good`, `-bad` and `gst-libav` as optional ("media decoding"). Galatsa needs the good plugins to play at all, so the PKGBUILD depends on `gst-plugins-base` and `gst-plugins-good`, and lists `gst-libav` and `gst-plugins-bad` in `optdepends`.
- **The portable edition** cannot depend on anything: `start-galatsa` names the good plugins' package for each distribution when they are missing, and the README says what to install.

Without the good plugins, WebKitGTK's page process stops answering at the first media element ("GStreamer element autoaudiosink not found", seen in the Arch container before this). The app therefore looks for GStreamer's plugin files at the start (`media_engine.rs`: `libgstplayback.so` and `libgstautodetect.so`, which on Arch belong to `gst-plugins-base-libs` and `gst-plugins-good`, checked with `pacman -Qo`); where one is missing, the page makes no media element (`refuseMedia` in the renderer), a video shows its still picture, and the first time something would play, a window names the packages to install.

### Tests in clean containers (`linux-packages.yml`)

- **build** (Ubuntu): the program, the laid-out files, the portable edition.
- **Arch** (`archlinux`): `makepkg` from this commit, `namcap` on the PKGBUILD and the package (no error), installed with pacman.
- **Debian** (`debian:trixie`): the deb built, `lintian --fail-on error`, installed with apt.
- **Fedora** (`fedora:43`): the rpm built, `rpmlint`, installed with dnf.
- In each, the installed app is started without a screen (Xvfb) and runs `scripts/desktop-check.ts`: the store's contract, the main flow, a file given on the command line, work offered after a kill, video and sound, media beside the file. The large file of the check `large` is made with `bench/src/large-file.ts` built into one file in the build job (`scripts/bundle-large-file.ts`), since the containers have no workspace.
- **Portable** (`debian:trixie`, without Galatsa): first without WebKitGTK, `start-galatsa` must refuse and say so; then with it and the GStreamer plugins its README names, the checks run with no network (`unshare -n`, with only the loopback up, which the app plays media through, [0068](0068-playing-from-the-disk.md)) and an empty home folder, which must still be empty afterwards; the test's own session (D-Bus and its services) keeps its files elsewhere.

In the containers the checks run as root with WebKitGTK's sandbox off (`WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS`), because containers give no user namespaces for its bubblewrap; only the test does this, never a package.

## User behaviour (Claude's choices)

- The menu entry is "Galatsa", "Presentation program" (nb: "Presentasjonsprogram"), under Office.
- Double-clicking a `.galatsa` file opens it in Galatsa once a package is installed.
- The portable edition starts with `start-galatsa`; the program alone in the folder also works but then lets GTK and WebKitGTK write their caches in the home folder.

## Known limitations

- Not yet installed by the users (the Arch package on the user's machine, the portable edition from a USB stick).
- The packages are not in any distribution's repositories; they are files to install (and the PKGBUILD can go to the AUR when there is a release, F2-13).
- The deb and rpm carry a program built on Ubuntu, not built on Debian or Fedora themselves.
- No manual page.
