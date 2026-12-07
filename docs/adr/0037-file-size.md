# 0037 File size: image quality for sharing, and the image files

- Status: proposed
- Date: 2026-12-02
- Code: `reduceImage` in `packages/renderer/src/previews.ts`; `ImageQuality`, `IMAGE_QUALITY_LEVELS`, `ExportAssets.reduced` and `ReducedImage` in `packages/extension-api/src/transfer.ts` (through `prepareSnapshotExport`); the host's `reduced` in `packages/editor/src/assets.ts`; the levels in the HTML export (`packages/extensions/export-html`); a copy to share in `packages/extensions/share-copy`; the list of image files in `packages/editor/src/assets-panel.ts` and `ui/AssetsDialog.svelte`, opened from the export menu and the command search (`editor.shell/assets`); tests in `share-copy/src/share-copy.test.ts`, `export-html/src/html.test.ts`, `tests/e2e/file-size.spec.ts`

## Context

The users' note (R10): a file that is shared should not be needlessly large. F2-03 put the stored reduced versions in the HTML file ("Reduced"), which for a 3000-pixel photo topped out at 1024 pixels: soft on a large screen ([0035](0035-html-export.md), known limitations). F2-06 gives the exports a choice of quality, a copy of the presentation to share, and a view of what takes room, with a way to remove what is not used (D2: tidying up is a button, and cannot be undone). D13: nothing older has to be read.

## Decision

### Three levels

| Level               | Longest side | Encoder quality | Why                                                       |
| ------------------- | ------------ | --------------- | --------------------------------------------------------- |
| Full                | the original | the original    | Nothing lost                                              |
| Optimised (default) | 2560 px      | 0.85            | Sharp with the image filling a 2560 × 1440 screen         |
| Small               | 1280 px      | 0.75            | Sharp filling a laptop's screen, at half of a full-HD one |

The sides are claims about screens, not measurements; the qualities are the stored versions' (0.85, [0012](0012-images-and-assets.md)) and one step below. A copy is made from the original when an export asks (`ExportAssets.reduced`; nothing is stored), scaled down to the side and encoded again: WebP where the browser can encode it, else JPEG for opaque images and PNG with transparency, as the stored versions. Where the copy would not be smaller, the original goes as it is; SVG (sharp at any size) and GIF (perhaps animated) always do.

### The HTML file

"Image files": Full (the stored versions and the original), Optimised, Small (the stored versions under the level's side, then the copy at that side, or the original). Without copies from the host, the original if it is within the side, else the stored versions.

### A copy to share (.galatsa)

An exporter of its own, "A copy to share (.galatsa)", with the same choice, the size shown before Save. It is written from the document for sharing (T15): nothing deleted goes with it, and no merge history (0001 section 5.8). A smaller copy of an image is a new asset (its id is the SHA-256 of its bytes), and every reference to the original's id in the copy is changed to it. Its description keeps the original's natural size, since crops are in the original's pixels; the renderer draws an image at its natural size whatever its pixels. The presentation itself is never changed.

### The image files in the presentation

"Image files in the presentation …" (the export menu, the command search; since [0058](0058-own-fonts.md) "Files in the presentation …", with the fonts too): each file's name, size, pixels and how many elements show it, largest first, with the total; files no element shows are marked "not used". "Tidy up …" asks first, then runs `tidyUp` (0001 section 5.8: deleted content and the descriptions nothing refers to are removed for good) and clears the undo history, since an undo step could point at what was removed; it says what it removed.

### Size shown before saving

Both exports build the file first and show its size (`sizeBeforeSave`, 0035); the size is the built file's, so it matches the saved file (the dialog rounds to three digits). In the test with 50 photo-like images of 2400 × 1600 (`tests/e2e/file-size.spec.ts`): originals 68 MB in Chromium (146 MB in Firefox, whose JPEG encoder writes larger files), optimised copy 56 MB (64), small 1 MB (3). The test images are noise over gradients: scaling down averages the noise away, so "small" is smaller here than it would be for photographs.

### The editing thread

0006 section 11 point 9 asks whether building large files should move to a worker. Measured in the same test (Chromium, headless, this machine): the longest task on the page's thread while the optimised copy was built was 123 ms. Decoding and encoding run off the thread (`createImageBitmap`, `convertToBlob`); the longest part is writing the archive. Not moved.

### Interface

Additive, in `@galatsa/extension-api/editing`: `ImageQuality`, `ReducedQuality`, `IMAGE_QUALITY_LEVELS`, `ReducedImage`, `ExportAssets.reduced`. Version 1.23.

## User behaviour (Claude's choices)

- Optimised is the default for both exports: a shared file is usually shown on a screen.
- The choice is a list with the reason in each name ("sharp on large screens").
- The list of image files is reached from the export menu, where size matters.
- Tidy up asks once, with what it does and that it cannot be undone.

## Known limitations

- A copy to share holds every asset's bytes in memory while it is written (the format's writer takes them synchronously): for "Full" with many large images, twice their size.
- The copy carries no reduced versions; the receiver makes them when it is opened.
- The list counts the elements that show a file, not the slides or paths it appears in.
- PDF (F2-04) will offer the same levels.
