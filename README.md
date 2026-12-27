# Galatsa

Galatsa is a presentation program built around an infinite canvas. The presenter moves a camera across the canvas and saves paths of slides (the places where the camera stops), so a presentation is a path through one large picture. Presentations are meant to work fully offline and without an account.

What it does today:

- **The canvas.** Text, shapes, image files and frames on one canvas without edges; frames in three styles, colours and gradients, guides and snapping, undo for everything.
- **Quick and advanced mode.** Quick mode shows the basic tools; advanced mode, one button away, shows every tool and setting. What is set in advanced mode stays when quick mode hides the controls.
- **Tables and charts.** Tables with merged cells, pasted from a spreadsheet or read from a CSV file; bar, line and pie charts with their own data sheet, or made from a table.
- **Images, shapes and drawing.** Brightness, contrast, colour and masks for image files, without changing the file; free shapes with points and curves, and more shapes; lines and arrows that stay fastened to what they join; freehand drawing, highlighting and erasing, with a pen's pressure.
- **Maps.** A map of any place in the world, from map data that comes with the program: layers, colours and mountains, disputed borders as one party or another has them, places with symbols, territories, curved arrows and front lines, drawn along borders, coasts and rivers where wanted. Files of old borders, tracks and places (GeoJSON, KML, GPX, Shapefile) can be put on it, and the details of a town or a valley, and finer heights, are fetched when the user asks for them. The guide has a finished example.
- **Text and colours.** Text styles of your own, a style per paragraph, underlining, links to a web address or to a slide, your own fonts carried in the presentation, colours that follow the palette, and patterns and dashed lines.
- **Measuring.** Rulers, guides dragged out of them, a grid, and how large each text is on the screen in each slide, with a way to make the sizes equal.
- **Video and sound.** Videos and sounds on the canvas, played when their slide is reached or at a click, trimmed, repeated, or playing on as background sound. Large files are saved and opened in pieces, with no limit but the file system's, and the media can be kept in a folder beside the presentation file so that saving is quick.
- **From other programs.** PowerPoint files (`.pptx`) and PDF files become frames and a path through them, with a list of what could not be brought along; an SVG drawing can be turned into shapes. A Prezi presentation can come in through its PowerPoint or PDF export.
- **Paths and presenting.** Paths of slides through the canvas, slides that show elements one at a time, a presentation with free movement and an overview, notes for the presenter in a window of their own, and with two screens in the desktop app the presentation on the other screen by itself.
- **Taking it along and sharing it.** A presentation as one HTML file that plays in any browser without the program, video included, as PDF, as pictures (PNG, JPG) and as SVG drawings; a copy to share with the image files made smaller.
- **The library.** A start page with every presentation, templates, folders and tags, a version history for each presentation, reusable elements, and frames taken from one presentation into another.
- **Anywhere.** The web edition works offline once opened; the desktop app for Linux, Windows and macOS keeps presentations as files and in a library folder, and its portable edition runs from a memory stick and leaves nothing on the machine.
- **In English and Norwegian**, with a guide in the program (F1) to the canvas, paths, presenting and each tool.

Galatsa has no AI features and needs no account. It is in development; nothing has been released yet. Builds for trying out are on the [releases page](https://github.com/polemistes/galatsa/releases) (marked as pre-releases), and the web edition is at [polemistes.github.io/galatsa](https://polemistes.github.io/galatsa/).

Galatsa is licensed under the GNU General Public License, version 3 or later (GPL-3.0-or-later). See [LICENSE](LICENSE).

The player has an exception. A presentation exported as an HTML file carries a copy of the player, and the [Galatsa Player Exception](LICENSES/AdditionRef-Galatsa-Player-exception-1.0.txt), an additional permission under section 7 of the GPL, lets such a file be given on under any terms the one who made it chooses. The player itself stays under the GPL. The files it covers say so on their first line: `SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0`.

## Requirements

- Node.js 24 or newer. The check scripts are TypeScript files that Node runs directly. On Node 24 this prints an "ExperimentalWarning" about type stripping, which is harmless.
- pnpm 12, the version named in the `packageManager` field of `package.json`. Install it with `npm install -g pnpm@12`, or with one of the other methods on [pnpm.io/installation](https://pnpm.io/installation). If a different pnpm version is installed, pnpm switches to the pinned version by itself.

## Running the checks

```sh
pnpm install
pnpm check
```

`pnpm check` runs, in order: type checking, linting, format checking, the license header check, the workspace check, the translation check, unit tests, the dependency license check and the release-age check. It exits with a non-zero code on the first failure. It does not need `pnpm build` first: workspace packages import each other from source (see `tsconfig.base.json`). GitHub Actions runs `pnpm check` and then `pnpm build` on Linux and Windows, and on macOS when asked to.

The dependency license check covers the JavaScript dependencies of every workspace package, including the optional platform packages for every operating system. To make that possible, `pnpm-workspace.yaml` tells pnpm to install the platform packages for all systems, not only the current one. Every dependency of a workspace package counts as production and must be compatible with GPL-3.0-or-later. The root's `devDependencies` (repository tooling) only need a free license. The license lists and the sources behind them are described in [docs/adr/0002-kontroll-av-forutsetninger.md](docs/adr/0002-kontroll-av-forutsetninger.md) (in Norwegian).

The Rust crates of the desktop app have a check of their own in GitHub Actions (the "desktop" workflow: their licences and the same two-week rule). The player exception can only cover the project's own code, so the code of others in the exported player is held to a stricter list: licences that ask for nothing, not even a notice (CC0-1.0, 0BSD, Unlicense). A test builds the player as it is exported and fails on any file of ours without the exception and any file of others under another licence (`scripts/lib/viewer-bundle.test.ts`).

The release-age check enforces the project rule that a third-party package version is used only after it has been published for at least two weeks. pnpm applies the same rule when it resolves versions (`minimumReleaseAge` in `pnpm-workspace.yaml`); the check verifies every version in `pnpm-lock.yaml`, pnpm itself included, against the publish dates in the npm registry, and fails on any `minimumReleaseAgeExclude` entry that is not a listed exception (`scripts/lib/release-age-exceptions.ts`). It needs network access the first time; the dates are cached in `node_modules/.cache`. Without a network, `GALATSA_CHECK_OFFLINE=1 pnpm check` (or `pnpm check:release-age --offline`) skips the dates that are not cached, with a warning. In CI the check never skips. A run counts as CI when `CI` is set to anything but empty, `0` or `false`, or when a variable that the CI service sets itself is present (`GITHUB_ACTIONS` on GitHub Actions, which a workflow cannot overwrite), whatever `CI` says (`scripts/lib/ci.ts`). With `minimumReleaseAge` set, pnpm also checks the lockfile against registry data on `pnpm install`, so installing without a network may fail when pnpm has not cached that data. Registry requests that fail with a rate limit or a server error are retried with increasing waits.

The two-week rule covers only the dependencies the project chooses and bundles (npm packages now, Rust crates later). System libraries from a Linux distribution (for example webkit2gtk or gtk) are tested by the distribution and always accepted, however new they are; the check never sees them. A distribution package build (PKGBUILD, deb, rpm) should not run the release-age check: setting `GALATSA_DISTRIBUTION_BUILD=1` makes `pnpm check` skip it, and `pnpm_config_minimum_release_age=0` turns off pnpm's own rule for that build (pnpm 12 reads its settings from `pnpm_config_*` environment variables). In CI the check fails if either is set, and also for the upper-case spelling `PNPM_CONFIG_MINIMUM_RELEASE_AGE`, which pnpm honours too, and the other `minimum_release_age` variables.

`pnpm check` also runs the workspace check, which enforces the rules for the project's own packages. See [docs/new-package.md](docs/new-package.md) before adding one. Only `packages/server` is licensed AGPL-3.0-or-later, and nothing from it may reach the shipped program: besides the workspace check, every Vite build contains a guard that fails the build when anything from `packages/server` would be bundled (`scripts/lib/agpl-guard.ts`), and the workspace check fails when a Vite or Vitest config lacks it.

Other scripts:

| Script         | What it does                                                                                                                                                                                                                                                                                                                               |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm build`   | Builds all packages that have a `build` script                                                                                                                                                                                                                                                                                             |
| `pnpm test`    | Runs unit tests with Vitest                                                                                                                                                                                                                                                                                                                |
| `pnpm e2e`     | Runs end-to-end tests with Playwright. Needs `pnpm --filter @galatsa/e2e exec playwright install chromium firefox` the first time. Not part of `pnpm check`. Includes the benchmark meter checks in Chromium and Firefox, which take about 15 minutes (see [bench/README.md](bench/README.md)).                                            |
| `pnpm format`  | Formats the repository with Prettier                                                                                                                                                                                                                                                                                                       |
| `pnpm release` | Starts the release run on GitHub for the version in `package.json` (`pnpm release v0.2.0`), waits for it and downloads every package, the web edition and their checksums into `release/`. It publishes nothing (see [docs/adr/0046-release.md](docs/adr/0046-release.md)). The version is set with `node scripts/version.ts --set 0.2.0`. |

## Repository layout

```
packages/   core, extension-api, renderer, format, player, editor, i18n, extensions, server
apps/       web, desktop
bench/      performance measurements
tests/e2e/  end-to-end tests
docs/adr/   decision records
scripts/    project checks
```
