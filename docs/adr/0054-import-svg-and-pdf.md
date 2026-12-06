# 0054 Importing PDF, and converting SVG images to shapes

- Status: proposed
- Date: 2026-12-06
- Code:
  - `packages/extensions/pdf`: the importer (`index.ts`, `read.ts`, `layout.ts`) and pdf.js behind `import()` (`pdfjs.ts`).
  - `packages/extensions/svg`, the conversion:
    - `xml.ts`, `css.ts`, `geometry.ts`, `read.ts`: the reader, loaded on first use;
    - `place.ts` and `matrix.ts`: placing, also loaded on first use;
    - `convert.ts`: the work;
    - `index.ts`: the commands.
  - `apps/web/pdf-resources/plugin.ts`: pdf.js's files, served by the program itself.
  - `packages/extension-api` (interface 1.32): the `imports` service and fragments with frames, groups and routes (`services.ts`, `transfer-ops.ts`).
  - `packages/editor`: `ImportRuns`, `reportLines` (`import.ts`), `ImportStatus.svelte`, and the wiring in `editor.ts`.
  - `apps/desktop`: the `pdf` check, and `'wasm-unsafe-eval'` in the CSP.
- Tests:
  - unit: `packages/extensions/pdf/src/pdf.test.ts`, `packages/extensions/svg/src/svg.test.ts`, `packages/editor/src/import-runs.test.ts`, `packages/extension-api/src/fragment.test.ts`;
  - end-to-end: `tests/e2e/import-pdf.spec.ts`, `tests/e2e/import-svg.spec.ts`;
  - the app: the `pdf` check in `apps/desktop/src/check.ts`.

## Context

Package F3-10 asks for three things:

- a PDF file becomes slides;
- an SVG file, inserted as an image as before, can be turned into shapes that can each be edited;
- what an import leaves out or approximates is listed for the user.

The program must work offline and in the app. pdf.js, which draws PDF pages, must stay out of the program's start and out of the player. A cancelled import must leave nothing behind.

## Decision

### Imports with progress, cancelling and a report

The editor runs one import at a time (`ImportRuns`). This covers files that are dropped, pasted or picked, and work a command starts.

- After 400 ms a card shows the progress, with a Cancel button.
- A cancelled import inserts nothing and says nothing.
- When an import ends with more than one notice, a dialog lists them. Equal notices are merged, with how many times each came. A single notice is shown as before, in the notice line.

Interface 1.32 adds the `imports` service for commands that must read before they write. `start(work)` runs `work.read(context)` with the import context: the asset store, progress and cancellation. It then runs the command the work names, with the arguments the work returns, as one undo step. The notices go to the report. A command that fails at that point gives a notice of its own.

Fragments may now hold frames and groups with children, and routes through their elements (`FragmentContainer`, `FragmentRoute`). The PDF importer uses them.

### PDF: a frame per page, and a path

Each page becomes a frame the size of the page. Inside it, the page is drawn as an image that fills the frame. A path named after the file runs through the frames in page order. A frame is named after its page label where the file has one (for example "iv"), and otherwise after its page number.

- **Layout.** The frames are laid out in rows of about √n, so the whole file is a near-square on the canvas. The first page is fitted to 80 % of the view, with a gap of a tenth between pages.
- **Drawing.** pdf.js draws each page on a white background:
  - the longest side at 3840 pixels, at most 12 megapixels;
  - stored as PNG or JPEG (quality 0.92), whichever is smaller.
- **One page at a time.** Pages are read and stored one by one, with progress for each page. A cancel stops between pages, and inside a page. A page that fails gives a notice and is left out.
- **Limits and errors.**
  - At most 1000 pages: two elements per page, within the 2000 elements the canvas was measured with ([0004](0004-rendering-engine.md)).
  - A file with a password gives a notice, and nothing is inserted.
  - Scripts in a PDF never run: pdf.js 6 has no `eval`, and forms (XFA) are turned off.
- **Offline.** pdf.js (6.5.438) and its worker are loaded with `import()` the first time a PDF is imported. They are not in the start or the player. Its files are served from the program's own origin under `pdfjs/`, and the service worker keeps them for offline use (188 files, 3.3 MB). These are:
  - character maps;
  - standard fonts;
  - the image decoders as WebAssembly, with their fallbacks (the QuickJS sandbox, which runs PDF scripts, is left out);
  - colour profiles.
- **The app.** The app's CSP gains `'wasm-unsafe-eval'`. This was measured: without it, the app refuses WebAssembly, and pdf.js falls back to approximate print colours. `script-src` still allows only the program's own scripts. The app's `pdf` check imports a three-page PDF with a print colour and requires WebAssembly.

### SVG: "Convert to shapes"

An SVG file is inserted as an image, as before. The command "Convert to shapes" works on one selected SVG image that is not a background. It is in the selection's context menu and in the command search, in quick mode too. It replaces the image with a group of shapes, text boxes and images:

- in the image's place in the stacking order;
- where the image showed them;
- as one undo step.

Slides that showed the image now show the group. Visibility and builds of the image move to the group. The group is selected.

#### Reading

The reader is our own, so that a file reads the same in every engine and in the tests. Both the reader and the code that places its drawing are loaded the first time an image is converted.

- **XML.**
  - Lenient: an unclosed element ends with its parent.
  - It never throws.
  - It skips the document type and expands no entity except the five XML defines.
  - It never loads anything.
  - At most 200 000 elements and 256 levels deep.
- **Geometry.**
  - The file's viewBox (or its width and height) is fitted to the image's natural size, as the program draws the file as an image (`svgAtSize`). `preserveAspectRatio` is respected.
  - Transforms are worked into the points.
  - All path commands are read. Quadratic curves and arcs become cubic curves.
  - Every basic shape is read (rect with rounded corners, circle, ellipse, line, polyline, polygon).
  - Also followed: `use` and `symbol`, nested `svg`, `a` and `switch`.
- **Style.** The order of precedence is:
  1. the `style` attribute;
  2. rules of `<style>` by specificity and order (selectors of element names, classes and ids);
  3. presentation attributes;
  4. inheritance.

  Also handled:
  - `currentColor` and `inherit`;
  - font sizes in em, % and keywords;
  - the opacity of fill and stroke, worked into the colour's alpha;
  - an element's opacity, and its groups', in the shape's opacity.

- **Shapes** become free shapes (kind `path`, [0053](0053-free-shapes.md)), with their joins and caps.
  - The even-odd fill rule is turned into the shapes' nonzero rule by turning each closed run the way its depth says. This is exact for holes that do not cross.
  - A filled run that is open, which SVG fills as if closed, becomes a filled shape and a stroked shape.
  - Gradients become our fill: the first and last colours, and the direction of a straight gradient through the shape's transform.
- **Text** becomes text boxes:
  - one per `text` element, with lines where a `tspan` starts a new line;
  - bold, italic and colour per piece;
  - the alignment from `text-anchor`;
  - the first baseline on the text's anchor;
  - turned as the transform turns it.

  The font becomes the nearest of the program's sans, serif and mono.

- **Images** are kept only when they are in the file (a `data:` URL of PNG, JPEG or WebP; GIF is not stored). This is what the program draws inside an SVG anyway. The images are stored as assets, with their crop from `preserveAspectRatio`.
- **Groups** stay groups. A group of one element is left out.

#### Placing

The image's pixels go where the image shows them: through its crop, its box and its turn. The image's opacity multiplies into the result.

Where the drawing reaches outside what the image showed (outside its viewBox, or outside its crop), the result is put in a frame that clips. Frames do not turn, so for a turned image this is not done, and the report says so.

The image's adjustments and mask are not carried over, and the report says that too. The image is checked again when the result is put in: if it has been changed or removed in the meantime, nothing is done.

#### What the report lists

Everything the conversion leaves out or approximates gives a notice:

- dashes (drawn solid);
- markers, filters, masks, clipping and patterns;
- text on a path, and text with a position or angle for each letter;
- several font sizes in one text;
- fonts that are replaced (by name);
- gradients with more than two colours, and gradients in outlines;
- skewed or mirrored texts and images, which are straightened;
- outlines scaled unevenly;
- the opacity of groups, which is given to each part;
- even-odd holes that cross;
- images from elsewhere, which are never loaded;
- HTML in the file;
- style rules that cannot be matched (with their count);
- a file that could not be read completely.

A drawing that would make more than **2000 elements** is not converted, and the image stays.

### Choices about user behaviour (Claude's)

- «Sett inn bildefil …» is now called **«Sett inn fra fil …»** ("Insert from a file…"), since the picker also takes PDF and CSV files.
- **400 ms** before the progress shows, so that a small file does not make it flash.
- **3840 pixels and 12 megapixels** for PDF pages: sharp on a 4K screen, and within what browsers' canvases allow.
- **Frames in rows of about √n**, and frame names from page labels.
- **"Convert to shapes" in quick mode**, in the context menu: it is how an SVG becomes editable.
- **A frame that clips** where the drawing reaches past the image's edge, so that the result looks as the image did.
- The report is a **dialog** only when there is more than one notice.

### Sizes

The program's start was measured as the JavaScript loaded with the start page, against main. It grew from 1 511 180 to 1 546 579 bytes (+2.3 %), or 495 672 to 513 849 bytes gzipped (+3.7 %). The growth comes from:

- the two commands, the importer and their texts in two languages;
- the progress card and the report;
- the bundler splitting shared modules into more files now that two more parts are loaded on demand.

Not in the start:

- pdf.js: 444 kB, and its worker 1.27 MB;
- the SVG reader and placing: 37 kB.

### Licences of pdf.js and its files

These were checked so that we do not break the licences of others. All are shipped with their licence texts, in `licenses/pdfjs/`:

| What                 | Licence                                         |
| -------------------- | ----------------------------------------------- |
| pdf.js               | Apache-2.0                                      |
| Foxit fonts          | BSD style (PDFium)                              |
| Liberation fonts     | GPL-2 with a font exception                     |
| OpenJPEG decoder     | BSD-2                                           |
| JBIG2 decoder        | BSD style (PDFium); pdf.js's wrapper Apache-2.0 |
| QCMS                 | MIT                                             |
| Adobe character maps | BSD-3                                           |
| Colour profiles      | CC0                                             |

The Liberation fonts are data that pdf.js uses to draw PDFs, shipped beside the program with their licence. They are not part of our code.

## Known limitations

- **SVG is approximated where the program has no equal.** Filters, masks, clipping paths, patterns, markers, dashes and text on a path are left out. Gradients get two colours, and their geometry follows CSS rather than SVG. The report lists each of these.
- **Text** uses the program's fonts, so widths differ from the file's. Letter positions and per-letter angles are lost. A text box is made wide enough not to wrap; its width is a guess.
- **CSS** is read only as far as selectors of names, classes and ids. Combinators, attribute selectors, pseudo-classes and `@media` are counted in the report.
- **A turned image** that was cropped (or whose drawing reaches past its viewBox) shows the hidden parts after conversion.
- **PDF pages are pictures**: their text cannot be edited or searched. PDF forms and annotations are drawn as pdf.js draws them, and links do not work.
- **Two users** who convert the same image at the same time each make a group; one image is gone, as with any concurrent delete.
