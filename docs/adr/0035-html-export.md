# 0035 The presentation as one HTML file

- Status: proposed
- Date: 2026-12-02
- Code: `packages/extensions/export-html` (`@galatsa/extension-export-html`: the exporter in `index.ts`, the streamed writer in `html.ts`, the notice in `notice.ts`, the player's script loaded lazily in `player-script.ts`); the Vite plugin that builds the player as a chunk of the web app (`apps/web/player-script/plugin.ts`); in `packages/player`: `pageFrame` and `htmlComment` (`standalone/embed.ts`), `fontsUsed` (`standalone/fonts-used.ts`), waiting for the fonts before the start (`standalone/app.ts`), the safe area (`player.ts`); in the export host: the program's fonts (`packages/editor/src/export-fonts.ts`), the stored reduced versions and `sizeBeforeSave` (`export.ts`); the exception's text in `LICENSES/AdditionRef-Galatsa-Player-exception-1.0.txt` and its mark in `scripts/lib/spdx.ts`, `scripts/check-spdx.ts`, `scripts/lib/viewer-bundle.test.ts`; tests in `export-html/src/html.test.ts`, `player/src/standalone/fonts-used.test.ts`, `editor/src/export-fonts.test.ts`, `tests/e2e/export-html.spec.ts`, and the measurement `tests/e2e/export-html-measure.spec.ts`

## Context

[0030](0030-the-standalone-player.md) made the player a page of its own that runs from the disk without a network, with the document and its parts inside it. F2-03 makes that page from the editor: one `.html` file with the player, the document for sharing (T15), the image files and the fonts the text uses, that opens in Chromium, Firefox and WebKit from the disk. The player's code goes to whoever receives the file, under GPL-3.0-or-later with an exception the users approved (L9) so that a presentation can be shared without the GPL's terms reaching its content. D13: nothing older has to be read.

## Decision

- **One exporter, the whole presentation.** "Presentation as an HTML file", scope `canvas`: the file has every path, and the player's start screen lets the viewer choose. One choice, "Image files": reduced (default) or full quality, a select F2-06 can extend with its levels.
- **Streamed, one part at a time.** `writePresentation` writes the page's head with the notice, the JSON element (the document, the image levels, the fonts), then each part (image or font) as base64 in slices of 192 KiB, then the player's script. Only one part is held at a time, so a large presentation is not in memory several times over. The host collects the slices in a `Blob` (the browser may keep it on disk), and the file waits for Save with its size shown (`sizeBeforeSave`).
- **Nothing in the document becomes markup.** The data is JSON in a `<script type="application/json">` with `<`, `>`, `&`, U+2028 and U+2029 escaped; the notice is an HTML comment that refuses the sequences that would end it. The page's Content-Security-Policy is `default-src 'none'` with the player's script allowed by its hash: the file can make no request, and no script the document wrote can run.
- **Image files:** the stored reduced versions (F1-10) where the image has them, the original otherwise, for SVG, and with "full quality".
- **Fonts: the program's WOFF2 files for the scripts the text uses**, read from the page's own `@font-face` rules (the files the web edition keeps offline), unchanged. `fontsUsed` finds the faces (family, weight, style) and characters each text uses, by laying out every element with the player's own element types; a face's file goes in when its `unicode-range` covers a character used. Not subset to the characters themselves: that needs a WOFF2 decoder (Brotli and the glyph transform) or our own TrueType subsetting with GSUB closure, for little: Noto Sans latin 400 is 13.1 kB as WOFF2; subset to a 39-character Norwegian sentence it is 5.4 kB against 16.7 kB as WOFF (fontTools 4.68, `pyftsubset --layout-features='*'`; WOFF because this machine's fontTools has no Brotli). Some 10 kB per face, against image files of hundreds of kilobytes. This departs from 0030, which said "only the characters the text uses".
- **The player waits for its fonts** before it starts (at most 5 s, `FONT_WAIT_MS`), so a stored text is never drawn in a fallback font first. Its bar and panels keep clear of the safe area (`env(safe-area-inset-*)`), for phones with rounded corners and notches.
- **The player's script** is built by a Vite plugin from `packages/player`'s own build, as a chunk of the web app that is loaded only when the export runs and is kept for offline use.

### Licence

The file's notice (an HTML comment at the top) says that the player is Galatsa's, under GPL-3.0-or-later with the Galatsa Player Exception 1.0, where its source is (`https://github.com/polemistes/galatsa`), and gives the fonts' copyright and the SIL Open Font License 1.1 in full. OFL condition 2 allows the font software to be bundled with other software if the copyright notice and licence go with it "either as stand-alone text files, human-readable headers or in the appropriate machine-readable metadata fields" (the licence text in `@fontsource/noto-sans`); the Noto fonts reserve no font name, and the files are not changed. Every own source file in the player's bundle carries `SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0` (`AdditionRef-` is SPDX 3.0.1's form for an addition not on the SPDX list, [annex on licence expressions](https://spdx.github.io/spdx-spec/v3.0.1/annexes/spdx-license-expressions/)); `viewer-bundle.test.ts` builds the bundle and fails for an own file without it, and for others' code under a licence that asks for a notice (today only fractional-indexing, CC0-1.0).

### Interface

Additive, in `@galatsa/extension-api/editing`: `ExportAssets.versions(id)` and `version(id, v)` (the stored reduced versions, only for assets the purged document refers to), `AssetVersion`; `ExportContext.fonts` (`ProgramFonts`, `FontFile`: the program's font files, read on demand); `ExporterDefinition.sizeBeforeSave`. Version 1.22.

## User behaviour (Claude's choices)

- The whole presentation, every path; the start screen chooses.
- Reduced image files by default: the file is to be shared, and reduced versions are what a screen needs.
- The size is shown and Save must be pressed: a large file can then be reconsidered before it is written.
- The notice is a comment in the file, not text on the page: the presentation shows nothing it did not have.

## Known limitations

- Not yet opened in Safari on a Mac, on an iPhone or on Windows: the users are to try (A17).
- The receiving browser holds the whole file, every part as text in the page, and decodes a part when it is shown.
- A placeholder for an element type the player does not know is written in the exporter's language, not the viewer's.
- Characters no font of the program has (emoji, for one) are drawn with the viewer's fonts.
- The fonts are subset per script, not per character (above).
- **"Reduced" can be soft on a large screen.** It carries the stored versions only, and for a photo of 3000 pixels the largest is 1024 pixels wide: an image filling a full-HD screen is enlarged almost twice. F2-06's levels are to add a version made for the screen; until then "Full quality" is the choice for full-screen photos.

## Video and sound (F3-09b)

- Date: 2026-12-09
- Code: `mediaAssetsOf`, `MEDIA_PART_BYTES` and the media in `writePresentation` (`export-html/src/html.ts`); the option, `mediaPlace`, `MEDIA_IN_FILE_BYTES` and the set of files (`export-html/src/index.ts`); `EmbeddedMedia`, `MEDIA_FILE_NAME` and the reader (`player/src/standalone/data.ts`), `embeddedMedia` (`resources.ts`), the page's policy (`embed.ts`); `MediaAddress.cors` and `MediaUrls.cors` (`renderer/src/media.ts`); in the editor's export host, a file of a set that takes a Blob unread (`writeBlob`), `withCrc`, and a set that waits for Save (`export.ts`, `export-files.ts`).
- Tests: `html.test.ts` ("videos and sounds"), `standalone.test.ts` (the names the reader takes), `export-files.test.ts` (a Blob in a set and its CRC-32), `tests/e2e/export-html.spec.ts` (the video plays from the file, and from beside it in a folder or a ZIP file, opened from disk, with the notes window's pictures; Chromium and Firefox here, WebKit by hand in GitHub: `editor-e2e.yml` with `html`), the measurement `tests/e2e/export-html-media-measure.spec.ts`.

### Decision

- **In the page, or beside it.** The page's data names, per video or sound, either the parts of the page that hold it, one after another, each 3 MiB of the file (`MEDIA_PART_BYTES`: a part's text is then 4 MiB, far below the longest string an engine makes, and the player decodes one at a time into the file's Blob), or a file beside the page by its name, `<id>.<extension>` (the same names as the media folder of [0069](0069-media-beside-the-file.md)). The player takes only such a name (`MEDIA_FILE_NAME`, and it must begin with the asset's own id): never a path, an address or another asset's file. A video's still pictures go into the page as before, so it shows them until it plays and where it cannot.
- **The choice** ("Video and sound", in advanced mode): "In the HTML file, or beside it when they are large" (the default), "In the HTML file", "Beside the HTML file, in a folder". The default puts them in the file up to 100 MB of videos and sounds together (below), else beside it, and then says so after the export. The exporter writes a set of files (`output: "files"`, [0034](0034-export-to-pictures.md)): the page alone is saved as one file, as before; the page with its media files goes into a new folder where the browser has a folder dialog (Chromium, the app), else into one ZIP file. A media file is written from the asset's handle without being read (`writeBlob`, now also for a file of a set); its CRC-32 is read only if a ZIP file is made. A set, like one file, waits for Save with its size shown.
- **The page's policy** adds `media-src 'self' file: blob:`. Tried from disk in Playwright's headless Chromium and Firefox (this machine, 2026-12-09): Chromium refused a neighbour under `default-src 'none'` (error 4, "Loading media … violates … default-src") and loaded it with `'self'` or `file:`; Firefox loaded it under every policy tried. Playwright's WebKit on Linux plays both pages from disk with this policy (the tests, in GitHub by hand: `editor-e2e.yml` with `html`, run 48378463679, 2026-12-09; the folder there comes as a ZIP file, unpacked by the test). On a web server, `'self'` is the page's own place; no page there can load a `file:` address, and no script can name one, since only a media element loads, by the names the player has read.
- **CORS.** The players ask for a video as CORS (`crossOrigin = "anonymous"`, so that its still picture can be read back, [0064](0064-video-and-sound.md)). Chromium refuses a file beside a page on disk asked for that way ("Access to video at 'file:///…' from origin 'null' has been blocked by CORS policy", seen in the test). Such an address now says so (`MediaAddress.cors: false`), and its element asks without CORS.
- **Way A stays.** Drawn into the stage from such a file, the video makes Chromium's stage unreadable (`getImageData` throws `SecurityError`, tried); Firefox's stays readable. The player never reads its stage back: the notes window's pictures are drawn apart, from the still pictures (thumbnails get no `drawMedia`). The plan's trap (the notes' pictures) does not happen, so way B, a video element over the canvas, is not needed: the test plays the video beside the page in Chromium with the notes window open, sees it move on the screen, and sees the notes' picture drawn.

### The limit, and its number

`tests/e2e/export-html-media-measure.spec.ts`, by hand, Playwright's headless Chromium and Firefox on this machine (Linux, not under Xvfb), 2026-12-09: a slide with a video, its page made larger with parts of noise; each opened from disk in a fresh browser. "Ready": until the start screen is ready; "plays": from Start until the video plays at its slide (it is put together from its parts first); memory: PSS of that browser above an empty page.

| Video  | File   | Chromium: ready, plays | Chromium: memory after opening, highest | Firefox: ready, plays | Firefox: memory after opening, highest |
| ------ | ------ | ---------------------- | --------------------------------------- | --------------------- | -------------------------------------- |
| 25 MB  | 30 MB  | 0.2 s, 0.3 s           | 53 MB, 193 MB                           | 0.2 s, 0.4 s          | 102 MB, 223 MB                         |
| 100 MB | 130 MB | 0.8 s, 1.0 s           | 129 MB, 298 MB                          | 0.4 s, 1.6 s          | 223 MB, 592 MB                         |
| 200 MB | 265 MB | 1.4 s, 1.9 s           | 234 MB, 549 MB                          | 0.6 s, 2.9 s          | 392 MB, 1105 MB                        |
| 400 MB | 529 MB | 3.0 s, 3.8 s           | 435 MB, 953 MB                          | 1.3 s, 6.4 s          | 735 MB, 1770 MB                        |

The limit is 100 MB (Claude's choice): the largest size measured at which the video played within 2 s of its slide in both browsers and the browser took under 0.6 GB more at its highest. At 200 MB Firefox took 2.9 s and 1.1 GB. The file goes to others, whose phone or small laptop has less speed and memory than this machine; above the limit, a folder costs them nothing of either. Everything grows about in step with the size, so no size is a cliff: "In the HTML file" is there for one who wants one file anyway.

### Choices about the users' behaviour (Claude's)

- The default decides by size and says so; the choice is in advanced mode, since the default does the right thing for most.
- The media files beside the page are named by their ids, not their original names: names never collide, and the player can check them. The folder looks less tidy for it.
- What could not be read is said after the export, and the page shows the still picture.

### Known limitations

- WebKit (Safari) is tried only as Playwright's WebKit on Linux in GitHub; not in Safari on a Mac or an iPhone (the users are to try).
- From a ZIP file (Firefox, Safari), the user must unpack it before opening the page; opened inside an archive viewer the video is not found and the still picture shows.
- A video in the page is held as a Blob while it plays, besides the page's text; the first arrival at its slide waits for it to be put together (1.0 s for 100 MB in Chromium above).
- A ZIP file of 4 GiB or more is refused (no ZIP64, [0034](0034-export-to-pictures.md)); a folder has no such limit.

## Measurement: 200 image files

`tests/e2e/export-html-measure.spec.ts`, run by hand in Chromium (headless, this machine, 2026-12-02): 200 photo-like JPEGs of 3000 × 2000 (noise over shapes; 394 MB in all) imported into one presentation, then exported both ways. Memory is the PSS of every browser process below the test worker, sampled every 200 ms (`process-memory.ts`); "before" is after import, with the editor holding the presentation.

| Image files  | File   | Built     | Memory before | Highest during export |
| ------------ | ------ | --------- | ------------- | --------------------- |
| Reduced      | 6 MB   | under 1 s | 1 329 MB      | 1 385 MB              |
| Full quality | 531 MB | 12 s      | 1 329 MB      | 2 527 MB              |

The tab did not run out of memory either way. With full quality the memory rose by about 2.2 times the file's size while the file was collected and saved; the parts are read one at a time, but the collected `Blob` and the write to the disk are the browser's. The reduced file is small because a 3000-pixel original's largest stored version is 1024 pixels on its long side ([0012](0012-images-and-assets.md): versions from 256 up to the largest that is at most two thirds of the original).

## Tests

- `html.test.ts`: the page's parts in order, the JSON escaped, the notice and the OFL text, slices of parts, the reduced or full versions, a part that cannot be read written empty and counted, fonts chosen by `unicode-range`.
- `fonts-used.test.ts`: faces and characters per text, styles, list markers, placeholders.
- `export-fonts.test.ts`: the WOFF2 sources found through `@import` and `@media`.
- `viewer-bundle.test.ts`: the exception's mark on every own file in the bundle.
- `tests/e2e/export-html.spec.ts` (Chromium, Firefox; WebKit in GitHub): a presentation with two slides, one at a time, a background, bold, italic, Greek and a hostile text exported from the menu with its size shown before Save, then opened from the disk with every request blocked: it starts once its fonts are in, plays, roams, shows the overview with the background, the hostile text stays text, and nothing leaves the page, breaks its policy or fails. The text's line breaks are the stored ones ([0032](0032-same-text-everywhere.md)), so the three engines break alike by construction.
