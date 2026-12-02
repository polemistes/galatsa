# 0034 Export to pictures

- Status: proposed
- Date: 2026-12-02
- Code: `packages/extensions/export-image` (`@galatsa/extension-export-image`, was `export-png`: the PNG and JPG exporters in `index.ts`, `png.ts`, a band-wise JPEG encoder in `jpeg.ts`); saving a set of files in `packages/editor/src/export-files.ts` (a new folder, or a ZIP file); `output: "files"`, `ExportOutput.file(name)`, `ExportInput.name` and a JPEG `quality` in `packages/extension-api/src/transfer.ts`; `renderRegion` and `renderTile` wait for fonts in `packages/renderer` (`renderer.ts`, `fonts.ts`); tests in `export-image/src/export.test.ts`, `editor/src/export-files.test.ts`, `renderer/src/fonts.test.ts`, `tests/e2e/export-images.spec.ts`

## Context

[0031](0031-export.md) built the export host and one exporter, a slide as PNG, and left F2-05 the rest: PNG and JPG of a slide, every slide of a path as numbered files, the selection, and the whole canvas as a poster in a chosen resolution; transparent background as a choice for PNG; for a slide shown one at a time, one picture with everything shown or one per step. A poster 20 000 pixels wide must be made in all three browsers, or the user told why not. D13 (the users' decision): nothing older has to be read.

## Decision

- **One package, two exporters.** `export-png` is renamed `export-image`, since it now writes JPG too: "PNG picture" and "JPG picture", each with the four scopes (`stop`, `route`, `selection`, `canvas`). They share the planning (what each picture shows) and differ in the encoder.
- **Several files: an addition to the interface.** An exporter declares `output: "files"` and asks its output for `file(name)` per file. The host collects them and saves only a finished set: one file as a file; several in a new subfolder of a folder the user picks where the browser allows it (`showDirectoryPicker`, Chromium), never writing over anything and removing the folder if saving fails; elsewhere as one ZIP file. The ZIP writer is ours, from [APPNOTE.TXT 6.3.10](https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT): files stored (method 0, pictures are compressed already), UTF-8 names.
- **Posters larger than a canvas** are drawn in bands (0031's `BandRenderer`). PNG uses 0031's `PngWriter`, which now keeps alpha in bands when the background is transparent or not opaque (it dropped it before). JPG uses a band-wise baseline encoder of our own, written from ITU-T T.81 and JFIF 1.02 (4:2:0, the Annex K tables scaled as the IJG library scales them), because a browser's encoder needs the whole picture in one canvas. In one piece the browser encodes both formats.
- **Fonts before drawing.** `renderRegion` and `renderTile` now wait for the fonts the text uses, as they waited for images; a stored text was otherwise drawn with a fallback font until the fonts came.
- **JPEG quality 0.92**, the default of Chromium's and Firefox's canvas encoders, so a picture is the same whichever encoder writes it. A choice of quality is F2-06's.
- No new dependency.

### Interface

Additive, in `@galatsa/extension-api/editing`: `ExporterDefinition.output?: "file" | "files"`, `ExportOutput.file(name)`, `ExportInput.name` (the presentation's name, for file names), `quality` on a JPEG `RegionRequest`. Version 1.21.

## User behaviour (Claude's choices)

- A set is named after the presentation: "name 01.png", and "name 02-1.png" for the steps of slide 2. The folder or ZIP file has the name without extension.
- "The selection" is the area around the selected elements with everything shown there (like a screenshot), with a slide's air; not the selected elements alone.
- "The whole canvas" is framed as the overview frames it (5 % air).
- One at a time: one picture with everything shown is the default; "one per step" gives the arrival and one per element.
- The width applies to every scope; the height follows the screen format (slide, path) or the content (selection, canvas).
- JPG is drawn over white where the picture is not opaque.
- The exporter's own message (for example "images left out") replaces "Exported to …", as the host already did; a message of "nothing to export" is now the exporter's own, not the host's generic one.

## Known limitations

- No ZIP64: a set of 4 GiB or more, or more than 65 535 files, is refused with a message.
- Chromium empties a chosen existing file before writing (from 0031); a new folder is not affected.
- Our JPEG encoder and the browser's do not give identical bytes, only pictures alike within JPEG's loss.
- The band encoders run on the main thread, with a pause every 64 rows; a poster takes seconds. A worker is for later if users find it slow.
- The dialog's file name shows ".png" also for a set.
- A selection across containers is computed in the root's space (precision far from the origin).

## Tests

The comparison of an exported slide with the presentation's picture runs in Chromium and Firefox; Playwright's WebKit draws the presentation at its screen's size whatever the window, and the comparison at that size runs out of time there.

- `export.test.ts`: the PNG and JPEG writers read back (bands of any height, alpha, refusals), the IJG table scaling, and the exporters' plans for each scope and one-at-a-time.
- `export-files.test.ts`: a set saved as a folder (nothing overwritten, a failed save removed) and as a ZIP read back.
- `tests/e2e/export-images.spec.ts` (Chromium, Firefox; WebKit in GitHub): an exported picture equals the screen of the same view within the threshold the screenshot tests use; JPG in one piece and in bands; every slide of a path; the poster 20 000 pixels wide.
