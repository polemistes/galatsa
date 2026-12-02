# 0040 Linux packages and the portable edition for Linux

- Status: proposed
- Date: 2026-12-02
- Code: `apps/desktop/packaging/linux` (the desktop file, the file type, the icons, `install-files.sh`), `packaging/arch/PKGBUILD`, `packaging/deb` (`build-deb.sh`, `control`, `changelog`, `copyright`), `packaging/rpm/galatsa.spec`, `packaging/portable-linux` (`start-galatsa`, `make-portable.sh`, `README.txt`); `--portable` in `scripts/desktop-check.ts`; `.github/workflows/linux-packages.yml`

## Context

F2-12a: an Arch package, a deb and an rpm that use the system's web engine and other system libraries as dependencies (R13, the users' requirement), with a desktop file, an icon and the `.galatsa` file type; built and installed in clean containers in GitHub, the app started there without a screen, the distributions' own checks (`namcap`, `lintian`, `rpmlint`) without errors. And the portable edition for Linux (S4, T20): a folder for a USB stick, with the program and the library together, that writes nowhere else and says plainly when the web engine is missing. The maintainer is the name and address of the machine's git identity (P15, the users' decision). The two-week rule does not apply to distribution builds (L8).

## Decision

### One set of files

`install-files.sh` lays out what every package installs: `/usr/bin/galatsa`, `galatsa.desktop` (with the file type, `Office;Presentation`), the shared-mime-info file type `application/vnd.galatsa.presentation+zip` for `*.galatsa` (a kind of zip), the icon in the hicolor sizes from 32 to 512 and as SVG, and the licences (GPL, and the fonts' OFL). The distributions' own hooks or triggers update the desktop, MIME and icon caches, so the packages have no scripts of their own.

### Arch: from the source

As Arch packages are: the PKGBUILD clones the repository at a commit, installs the npm packages and fetches the crates in `prepare`, builds with `tauri build --no-bundle` in `build`, and installs the files in `package`. `GALATSA_DISTRIBUTION_BUILD=1` and `pnpm_config_minimum_release_age=0` turn off the two-week rule there (L8); the build's paths are kept out of the program (`--remap-path-prefix`). Depends: `webkit2gtk-4.1`, `gtk3`, `glib2`, `cairo`, `gdk-pixbuf2`, `libsoup3`, `hicolor-icon-theme`.

### deb and rpm: the built program

Both carry the program built once in the workflow (Ubuntu's glibc is older than Debian's and Fedora's, so it runs on both):

- **deb** (`build-deb.sh`, on Debian): the files, the program stripped, the dependencies on the system's libraries found by `dpkg-shlibdeps` (WebKitGTK among them), a machine-readable `copyright` that points to `/usr/share/common-licenses/GPL-3`, and a `changelog.Debian.gz`.
- **rpm** (`galatsa.spec`): the files from a tar of the laid-out tree; RPM finds the dependencies on the system's libraries from the program.

### The portable edition

A folder `galatsa` with the program, `start-galatsa`, an empty `galatsa-data` (which makes the program keep its library and its web view's data there, 0036), a short README and the licences. `start-galatsa` checks for WebKitGTK 4.1 and, if it is missing, says so with what to install for Debian and Ubuntu, Fedora and Arch (in Norwegian or English after the system's language, in the terminal and, where zenity or kdialog is there, in a window). Then it points the places programs keep caches and settings (`XDG_CACHE_HOME`, `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_STATE_HOME`) at folders in `galatsa-data/system`, so that GTK, WebKitGTK and Mesa write there too, and starts the program in its place (`exec`).

### Tests in clean containers (`linux-packages.yml`)

- **build** (Ubuntu): the program, the laid-out files, the portable edition.
- **Arch** (`archlinux`): `makepkg` from this commit, `namcap` on the PKGBUILD and the package (no error), installed with pacman.
- **Debian** (`debian:trixie`): the deb built, `lintian --fail-on error`, installed with apt.
- **Fedora** (`fedora:43`): the rpm built, `rpmlint`, installed with dnf.
- In each, the installed app is started without a screen (Xvfb) and runs `scripts/desktop-check.ts`: the store's contract, the main flow, a file given on the command line, work offered after a kill.
- **Portable** (`debian:trixie`, without Galatsa): first without WebKitGTK, `start-galatsa` must refuse and say so; then with it, the checks run with no network (`unshare -n`) and an empty home folder, which must still be empty afterwards; the test's own session (D-Bus and its services) keeps its files elsewhere.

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
