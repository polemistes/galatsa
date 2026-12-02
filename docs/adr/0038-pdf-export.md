# 0038 The path as PDF

- Status: proposed
- Date: 2026-12-02
- Code: `packages/extensions/export-pdf` (`@galatsa/extension-export-pdf`: the PDF writer in `pdf.ts`, the pages in `plan.ts`, the text layer, the overview and the map in `layer.ts`, the exporter in `index.ts`); qpdf and poppler in the Linux jobs of `check.yml` and `editor-e2e.yml`; tests in `export-pdf/src/pdf.test.ts` and `tests/e2e/export-pdf.spec.ts`

## Context

The users' note: the experience "can to some degree be recreated through a series of single pictures". F2-04: one page per slide of a path in the presentation's screen format (E19), an overview first with the path drawn and numbered and linked to the pages, a small "you are here" map on each page, pages between slides far apart (a rule that can be turned off), text that can be searched and copied (an invisible layer in reading order), the notes as an option, one page per slide or per step for slides shown one at a time. Pages are pictures at the chosen quality; vector PDF is not now. The library was to be chosen by licence, age and size, loaded only when the export is used. D13: nothing older has to be read.

## Decision

### No library: a PDF writer of our own

The pages are pictures, and what goes over them is simple, so `pdf.ts` writes PDF 1.7 itself, from ISO 32000-1, in about 250 lines:

- each page is one JPEG image put in as it is (DCTDecode): the renderer encodes it, nothing is decoded again;
- the text layer is text in rendering mode 3 (invisible, section 9.3.6) in Type 3 fonts whose glyphs draw nothing (section 9.6.5), each with a ToUnicode map (section 9.10.3). Any character can be searched and copied, Norwegian and Greek letters as any other, without a font in the file. A font holds 256 characters; more are made as needed. Each run is stretched (Tz) to the width the text covers, so a selection lies over it;
- vector drawing for the overview's path and the map, and the slide numbers in the standard font Helvetica (ASCII digits);
- links are Link annotations with a destination page (section 12.5.6.5).

So nothing is loaded that the program does not already have, and there is no dependency to check for licence or age. pdf-lib (MIT) was the alternative: it needs fontkit and an embedded font for searchable Greek, several hundred kilobytes, for what the glyphless fonts do without one.

### The pages (`plan.ts`)

- **Overview** first (an option, on by default): the canvas as the overview shows it, the path as a line through the slides' centres, a numbered circle on each, which links to the slide's page.
- **One page per slide**, the slide's region fitted to the screen format; with "one page per step", one per step of a slide shown one at a time (as the picture export, [0034](0034-export-to-pictures.md)).
- **A page between** two slides when the camera moves far (an option, on by default): their centres more than two widths of the larger apart, or one more than four times as wide as the other (`FAR_APART`, `DEEP_ZOOM`: Claude's choice, not measured). It shows both, as the arrival at the second.
- The page count is the slides (or steps) plus the overview plus the pages between; slides that show nothing are left out, and the export says how many.
- **The map** (an option, on by default): a box in the lower right corner with the canvas, the path, and the page's region outlined in red.
- **Notes** (an option, off by default): written under the picture by the browser's canvas in the program's font, in a band of 35 % of the picture's height, and in the text layer.

The pages are 960 points wide (a 16:9 screen is 960 by 540 points) and as high as the screen format gives.

### The text layer (`layer.ts`)

The texts the page shows (not hidden by the slide, inside its region), in reading order: rows of a twentieth of the page's height, top to bottom, then left to right. Each text gives one run per line where its line breaking is stored ([0032](0032-same-text-everywhere.md)): the line's characters, its baseline and its width, scaled from the stored reference pixels by the text's box height over the stored height. A text without stored lines gives one run at its top.

### Quality

The levels of [0037](0037-file-size.md) as the pictures' width: Full 3840 pixels at quality 0.92, Optimised 2560 at 0.85 (default), Small 1280 at 0.75. The size is shown before Save (`sizeBeforeSave`).

## User behaviour (Claude's choices)

- Overview, map and pages between are on by default and can be turned off; they are Claude's proposals from the first plan, which the users can take out once they have seen them.
- Notes are off by default: a PDF is more often given to an audience than kept by the speaker.
- The PDF is of a path (the export dialog's "every slide of a path"); the whole canvas as one picture is the poster of the picture export.

## Known limitations

- Pages are pictures: no vector graphics (could build on F2-16's drawing later).
- The text layer ignores a text's rotation: a turned text is searchable, but a selection lies level over it.
- The notes are plain text; their formatting is not kept.
- All pages are kept in memory until the file is written (each a JPEG of a few hundred kilobytes at Optimised).

## Tests

- `pdf.test.ts`: `qpdf --check` finds no errors; `pdftotext` reads Norwegian, Greek and more characters than one Type 3 font holds; the links lead to the pages they name (qpdf and pdftotext required in CI on Linux).
- `tests/e2e/export-pdf.spec.ts` (Chromium, Firefox): three slides, the second far from the first, a Norwegian and Greek text, notes on the first; exported with notes from the export menu: `qpdf --check`, five pages (overview, slide 1, a page between, slides 2 and 3), the text and the notes found with pdftotext, the overview's numbers linking to the slides' pages.
