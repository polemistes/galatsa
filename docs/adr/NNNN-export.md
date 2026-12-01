# NNNN The export foundation

- Status: proposed
- Date: 2026-12-01
- Code: the export host in `packages/editor` (`export.ts`: what the dialog offers and starts with, running an exporter, saving its file; `export-render.ts`: drawing a purged snapshot, in one piece or in bands of tiles; `ui/ExportMenu.svelte`, `ui/ExportDialog.svelte`; the command `editor.shell/export` in `shell-commands.ts`; the exporters in `ui/command-search.ts`; the `export.*` and `search.exporter` messages); the interface in `packages/extension-api` (`transfer.ts`: scopes, options, `RegionRequest`, `BandRenderer`, `RenderLimits`; `transfer-ops.ts`: `prepareSnapshotExport`, `exportOptionValues`, `exporterProblem`; the `exports` service in `services.ts`; `EditorHost.exporter`); the first exporter, `packages/extensions/export-png` (`@galatsa/extension-export-png`, with a PNG encoder for pictures drawn in bands); `renderTile` and a whole-picture backdrop in `packages/renderer` (`renderer.ts`, `paint.ts`); `pickFileToSave` with a file type, `downloadTarget` with a media type and `FileTarget.writeBlob` in `packages/storage` (`files.ts`); the entry `@galatsa/extension-routes/format`; tests in `packages/editor/src/export.test.ts`, `packages/extension-api/src/export.test.ts`, `packages/extensions/export-png/src/png.test.ts`, `tests/e2e/export.spec.ts` and `tests/e2e/webkitgtk/export_check.py`

## Context

The interface for exporters has existed since phase 0 ([0005](0005-extension-interface.md), section 6.2: `ExporterDefinition`, `ExportContext`, `RegionRenderer`, and `prepareExport`, which purges the document for sharing), but nothing ran an exporter: the editor had no export host and no menu. Phase 2 has three exports that build on one foundation, and they must not wait for each other: a standalone HTML file (F2-03), pictures, including posters larger than any canvas (F2-05), and PDF (F2-04); F2-06 then adds a choice of quality with the size before saving, and F2-16 SVG. F2-15 builds the foundation and one exporter as its proof: the slide as PNG.

The criteria: an exporter added as one file appears in the menu without a change to the editor; an export that is cancelled leaves no half file; tested in Chromium, Firefox and WebKit; no hard-coded text. T15 (Claude's choice, approved in the revision): an export always uses the document "for sharing", so deleted content never goes with it. D13 (the users' decision): no older files, versions or clipboards need to be read, so the interface changes without a compatibility path.

## Decision

### The interface (since 1.next)

Everything below is in `@galatsa/extension-api/editing`. An exporter is still one `ExporterDefinition` in an extension's `contributes.exporters`; what it adds:

- **`scopes`** (required, at least one): what it can export, from `ExportScopeKind`: `"stop"` (one slide as a path plays it: the route, the position in its steps, the entry and the slide), `"route"` (every slide of a path), `"selection"` and `"canvas"`. The dialog offers those the document has.
- **`options`**: choices of its own the dialog shows, `ExportOption` (key, label, quick, a control of the field kinds that need nothing of the document — number, select, toggle, text — a default, and `applies(scope)`). The host gives the exporter every option's value: the chosen one if it is offered in the mode and scope and fits its control (`optionValue`: a finite number within its limits and on its steps, a boolean, a string, one of a select's values), else the default (`exportOptionValues`).
- **`description`**, a longer text the command search searches.
- **`ExportInput`** has `scope` (an `ExportScope`) and `options` in place of `route` and `selection` (D13: no exporter used them).
- **`RegionRequest.hidden`**: the elements a slide hides there (`hiddenAt`), left out with everything inside them, as the thumbnails do. **`transparent`**: no canvas background.
- **`renderBands`** (`BandRenderer`): draws a picture of any size up to `limits.maxSide` on each side and hands it over as bands of rows from the top, RGBA, so that an exporter encodes as it goes and never holds the whole picture. **`limits`** (`RenderLimits`: `maxSide`, `maxPixels`) says what `render` draws in one piece (`fitsInOnePiece`); a larger picture is a RangeError from `render`.
- **`ExportOutput.write`** is unchanged, but the host now promises what it does: what is written is kept until the exporter's promise settles, and only a finished export reaches a file.
- **The `exports` service** (`ExportService`: `open(request?)`, `isOpen()`), with an `ExportRequest` (an exporter, a scope, a path and a step), so that another extension can open the dialog at a slide of its own (the path panel could offer "Export this slide").
- **`EditorHost.exporter(id)`**, and a load-time check of every exporter (`exporterProblem`: at least one scope, each known and once, unique option keys, every default fitting its control). A wrong declaration keeps its extension from loading, as other wrong manifests do ([0005](0005-extension-interface.md), section 9.4).

### The host

`ExportController` (`export.ts`) is the editor's, one per editor (`editor.exports`):

1. **What is offered** is read from the extension host every time: the exporters of the current mode, their scopes that the document has now (a slide or a path where a path has slides, the selection where something is selected, the canvas always) and their options. Nothing in the editor names an exporter.
2. **The choice the dialog starts with**: the request's where it can be had, else the first exporter, its first scope the document has, the slide in view (below), its options' defaults, and a file name made from the presentation's title (with the slide's number and name, or the path's name) and the format's extension.
3. **Export**: the document is read as it is at that moment (`toSnapshot`), purged for sharing (`prepareSnapshotExport`, [0001](0001-document-model-and-file-format.md) section 5.8), and the chosen scope looked up in the purged snapshot; a slide that is gone since is refused with a message. The exporter never sees the live document, and the asset reader serves only what the purged document refers to, so nothing deleted can leave the program through an export (T15). Editing may go on meanwhile; the export is of the state when Export was pressed.
4. **Drawing** (`export-render.ts`) is by a renderer of its own over the snapshot, made for the export and let go after it, never the canvas's: so the export sees one state, and what the user sees on screen does not change. The background is the document's, white where it sets none, as on the canvas. Images come from the editor's image source (the stored reduced versions, and the original where a picture needs it, [0012](0012-images-and-assets.md)).
5. **Output**: what the exporter writes goes into a blob (`BlobCollector`, joining chunks a few MiB at a time, so the blob is not rebuilt for every chunk and the bytes are held once, by the browser). Progress and cancellation go to the dialog: Cancel aborts the signal the exporter's `Cancellation` is made from, and `write` refuses once it is aborted.
6. **Saving**, only once the exporter has resolved: the storage layer's file targets (`pickFileToSave` with the exporter's file type: the browser's save dialog where there is the File System Access API, else a download), writing the blob whole (`writeBlob`; the File System Access API's writable stream writes to a temporary file and replaces the file only when it is closed, [MDN](https://developer.mozilla.org/en-US/docs/Web/API/FileSystemFileHandle/createWritable)). The save dialog may only be opened right after a click ([MDN, `showSaveFilePicker`](https://developer.mozilla.org/en-US/docs/Web/API/Window/showSaveFilePicker): "SecurityError … if … it was not called via a user interaction"); when the export took longer than the browser allows, or the user closed the save dialog, the finished file waits in the dialog with its size for a click on Save.

So an export that fails or is cancelled writes nothing anywhere: the file is chosen only after the export is done.

### Large pictures, in tiles

A canvas has limits, by engine (checked in the sources):

- Chromium: at most 32768 × 8192 = 2²⁸ pixels, and 65535 on each side (`kMaxCanvasArea` and `kMaxSkiaDim` in [`canvas_rendering_context_host.cc`](https://chromium.googlesource.com/chromium/src/third_party/+/master/blink/renderer/core/html/canvas/canvas_rendering_context_host.cc)).
- Firefox: 65535 on each side (`gfx.canvas.max-size`) and 1073741823 pixels (`gfx.canvas.max-area`), the defaults in [`StaticPrefList_gfx.h`](https://searchfox.org/firefox-main/source/__GENERATED__/__linux64__/modules/libpref/init/StaticPrefList_gfx.h); memory runs out before that.
- WebKit: an area of 16384 × 16384 = 2²⁸ device pixels, and 8192 × 8192 on iOS, with no limit per side (`maxCanvasArea` in [`CanvasBase.cpp`](https://raw.githubusercontent.com/WebKit/WebKit/main/Source/WebCore/html/CanvasBase.cpp)).

The numbers the host uses, and why:

- **One piece: at most 8192 × 8192 pixels** (`ONE_PIECE_PIXELS`), the smallest area any of the three allows (WebKit on iOS). Up to it `render` draws one canvas and the browser encodes it.
- **The largest side of an exported picture: 65535** (`EXPORT_MAX_SIDE`), the largest side Chromium and Firefox allow a canvas, and the largest a JPEG can record (its sizes are 16-bit), so that F2-05's formats share one limit.
- **A tile: at most 4096 × 4096 pixels** (`TILE_PIXELS`). Not a browser's limit but memory: 64 MiB of canvas, and as much again when its pixels are read.
- **A tile at most 16384 wide** (`TILE_SIDE`), the side of WebKit's largest square canvas outside iOS.

`renderBands` cuts the picture into bands of whole rows, as many as a tile holds over the whole width, and each band into tiles side by side (`planBands`). The renderer draws a tile as the part of the whole picture it is (`renderTile`: the camera of the whole picture, moved by whole pixels), so tiles meet without a seam, and a gradient background spans the whole picture, not each tile (the renderer's `backdrop`). Between tiles the host gives the page a turn (`yieldToPage`, a task of its own), so the progress is drawn and Cancel can be clicked; without it a large export held the page until it was done (found by the test of cancelling).

### The slide as PNG

`@galatsa/extension-export-png` is one exporter in one extension, loaded with the program's extensions (`apps/web/src/extensions.ts`); the editor names it nowhere. It exports one slide (`scopes: ["stop"]`) as a screen of the presentation's format shows it at rest (`fitToAspect` with the routes extension's screen format, read through the new entry `@galatsa/extension-routes/format`), with what the path shows there, everything a slide shows one at a time included. Options: the width (default 1920, a full HD screen's width; from 16 to 65535) and a transparent background. Up to one piece, the browser encodes the PNG; above it the exporter draws in bands and encodes them itself (`PngWriter`): the signature, IHDR, IDAT chunks of at most 256 KiB from one zlib stream, IEND, each with its CRC-32, written from the [PNG specification](https://www.w3.org/TR/png-3/). The zlib stream is the platform's `CompressionStream("deflate")` (the [Compression Streams standard](https://compression.spec.whatwg.org/) defines "deflate" as RFC 1950, the zlib format PNG uses; Baseline in browsers since May 2023 per [MDN](https://developer.mozilla.org/en-US/docs/Web/API/CompressionStream)). Each row gets the filter of None, Sub and Up whose output has the smallest sum of absolute values, as signed bytes, the heuristic of the specification's section 12.7 over three of its five filters (Average and Paeth cost more per pixel in JavaScript and win little on slides, which are mostly flat; Claude's choice, not measured). No new dependency.

### What the next packages find here

- **F2-03 (HTML)**: the scopes `"canvas"` or `"route"`, progress and cancellation as they are, and a stream of chunks that is held once. It needs, and the interface can take later without breaking anything: the stored reduced versions of an image (an optional `assets.versions?`), the program's font files to take subsets of (an optional `fonts` in the context), and the player's bundle (the exporter's own).
- **F2-05 (pictures)**: `renderBands` and `PngWriter` for posters; a series of files needs more than one output. The intended shape is an optional `output: "files"` on the definition and an output with `file(name)`, which the host saves as a folder where the browser can (`showDirectoryPicker`, Chromium) or as one ZIP file elsewhere; additive, so it is F2-05's to build. "One per step" of a slide shown one at a time fits `hiddenAt(…, built)`.
- **F2-04 (PDF)**: pictures through `render`; the library is the exporter's, loaded when it is used.
- **F2-06 (quality)**: the dialog has the place for the choice and the size, under the format's options (the comment at the top of `ExportDialog.svelte`); the size of the finished file is already shown before it is saved when the save waits for a click.

## User behaviour (Claude's choices)

- **Where**: an export button (an arrow out of a tray) in the toolbar's file group, after Open and Save, with a menu of the exporters by name; the command "Export …" in the command search; and every exporter in the command search by its own name, tagged "Export". Each opens the same dialog.
- **The dialog**: Format, What to export (radio buttons: One slide, Every slide of a path, What is selected, The whole canvas — only those the format and the document allow), Path and Slide (lists, by name or number), the format's options, File name, then Export and Close. A format with nothing to export says why ("The presentation has no slides in a path yet …").
- **Which slide it starts at**: the one the view shows most of, if it shares more than half with the view (`AT_SLIDE_OVERLAP`, overlap over union): after a jump to a slide from the path panel, the camera shows that slide. Else the first slide of the first path. The path panel's own choice of slide is the routes extension's and is not read (see the limitations).
- **The file name** follows the choice (title, slide number and name) until the user types one; the format's extension is added when it lacks it.
- **While it runs**: "Exporting …" with a progress bar and Cancel. Escape cancels a running export and otherwise closes the dialog. Cancelled: back to the choice, nothing saved, no message.
- **After**: the save dialog (or the download) at once where the browser allows it, then the dialog closes with the editor's notice "Exported to “…”." Where it does not, the dialog says "The file “…” is ready (size). Choose where to save it." with Save, Back and Close.
- **PNG**: 1920 pixels wide unless the user chooses; the height follows the presentation's screen format; the background is the canvas's unless "Transparent background" is ticked (advanced mode only).

## Known limitations

- **The path panel's chosen slide is not the default.** The routes extension keeps it to itself; the dialog starts at the slide in view instead. The `exports` service takes a request with a slide, so the path panel can open the dialog at its slide later.
- **A download is not known to have arrived.** Where there is no File System Access API (Firefox, Safari) the file is handed to the browser as a download, and "Exported to …" means only that; a browser that blocks a download it did not see a click for is not detected. Not seen in the tests, which wait a few seconds at most; not tried with exports that take minutes.
- **Large PNGs take long.** Filtering is JavaScript on the main thread with a pause every 64 rows and between tiles; a picture 30000 pixels wide took a few seconds in Chromium on this machine (seen once in a test run, not measured). Moving it to a worker is for F2-05 if the posters show it is needed.
- **The PNG drawn in bands is not compressed as well** as the browser's own encoder would compress it (three filters, the platform's default deflate level); its size has not been compared.
- **Images in one piece wait for their versions**, as the thumbnails do (`renderRegion` waits up to 20 rounds); one that never loads is drawn as its stand-in without a notice.
- **WebKit**: the flow was run in WebKitGTK 2.54.3 (under Xvfb) and in Playwright's WebKit in GitHub; Safari on a Mac has not been tried.
- **The last bit of a gradient**: the test of tiles allows a difference of 2 per channel between the picture drawn in one piece and in tiles, for an encoder's rounding; none was seen in Chromium or Firefox.

## Tests

- `packages/extension-api/src/export.test.ts`: option values (limits, steps, kinds, mode, scope), the declaration check, a wrong exporter refused at load, `exporter(id)`, `fitsInOnePiece`.
- `packages/editor/src/export.test.ts`: an extension's exporters, written in that one file, appear in the host, the dialog's list and the command search, and the command search opens the dialog with one chosen; scopes as the document has them; the start at the slide in view and its file name; the exporter gets the purged document (a deleted frame is not in it) and its options held to their limits; chunks joined into the saved file; nothing saved when cancelled, when the dialog is closed during an export, when the exporter fails (with its message), or when the slide is gone; the file waits when the save dialog is cancelled or refused, and Save saves it; file names, sizes, the blob, the plan of bands and tiles.
- `packages/extensions/export-png/src/png.test.ts`: the PNG encoder, read back with every chunk's CRC and the rows unfiltered (with and without alpha, bands of any height), out-of-order bands refused, a refusing output stops it without waiting for ever; the exporter in one piece and in bands.
- `tests/e2e/export.spec.ts` (Chromium, Firefox, Playwright's WebKit in GitHub): the menu, the dialog and a PNG of 640 × 360 with the frame's colour in the middle, saved over the private file system in Chromium and downloaded elsewhere; the command search; Escape; a cancelled export of 30000 pixels writes no file and asks for no save dialog; a picture drawn in bands of three tiles across equals the one drawn in one piece, gradient background included; the dialog in Norwegian.
- `tests/e2e/webkitgtk/export_check.py`: the export and the cancelled export in WebKitGTK with real input.

## Alternatives considered

- **Choosing the file first, then exporting into it.** A browser allows the save dialog only right after a click, so asking first would always work there; but the file is then chosen before there is anything to write, and whether a browser's save dialog creates it at once (and so leaves an empty file behind when the export is cancelled or fails) is the browser's (not checked here). Exporting first and saving the finished file keeps the criterion without depending on how a browser creates files, at the price of a second click after a long export.
- **Exporting from the live document, or with the canvas's renderer.** Simpler, but the exporter would see deleted content unless every exporter purged it itself, and a long export would see edits made meanwhile; T15 asks for the one way.
- **One command per exporter**, registered by the editor when an extension loads. The command search would find them with nothing new, but contributions are declared, not registered from code ([0005](0005-extension-interface.md), section 9.1); a third kind of entry in the search keeps that.
- **Probing the canvas limit at run time** (making ever larger canvases until one fails). A failing canvas is not always reported (some engines give a canvas that draws nothing), and memory, not the limit, is what a tile size must respect; fixed, documented numbers are simpler to reason about.
- **A PNG library** (UPNG.js, pngjs and the like). The encoder is about 250 lines over the platform's deflate, and a dependency would bring a deflate of its own.
