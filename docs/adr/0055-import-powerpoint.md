# 0055 Importing PowerPoint files, part 1: slides, text and images

- Status: proposed
- Date: 2026-12-06
- Code:
  - `packages/extensions/pptx`, the importer:
    - `index.ts`: the importer, which loads the reader on first use;
    - `package.ts`: the file's parts and relationships;
    - `theme.ts`, `fonts.ts`, `text.ts`, `slides.ts`, `read.ts`: the reader.
  - `packages/format/src/zip.ts`: `openForeignZip`, for archives other programs wrote.
  - Shared from other importers: the XML reader (`@galatsa/extension-svg/xml`), the layout of frames (`@galatsa/extension-pdf/layout`) and the facts of image files (`@galatsa/extension-image/facts`).
  - `packages/editor` and `packages/renderer`: the slides' pictures in the path panel are told when images arrive (`Editor.imagesChanged`, `Thumbnails.imagesChanged`).
  - `apps/desktop`: the `pptx` check.
- Tests:
  - unit: `packages/extensions/pptx/src/pptx.test.ts`, `packages/format/src/foreign-zip.test.ts`, and a picture whose image arrives while it is drawn in `packages/renderer/src/thumbnails.test.ts`;
  - end-to-end: `tests/e2e/import-pptx.spec.ts`;
  - the app: the `pptx` check in `apps/desktop/src/check.ts`.

## Context

Package F3-11a asks for a `.pptx` file to become slides:

- each slide a frame, and a path through the frames in the slides' order;
- text boxes with paragraphs, bold, italic, colour, size, alignment and lists;
- title and body placeholders with the Title and Body styles;
- images with their crop and rotation;
- the speaker notes as the slides' notes;
- the slide's background colour as the frame's fill.

Shapes, tables and colour variants are part 2 (F3-11b). The import must work offline, be one undo step, leave nothing behind when cancelled, and refuse a hostile archive.

## Decision

### Reading the file

The reader is our own code, without a library. It is loaded with `import()` the first time a file is imported, so it is not in the program's start or in the player.

- **The archive.** A `.pptx` file is a zip archive of XML parts tied together by relationship parts (Open Packaging Conventions). The format's reader for `.galatsa` files accepts only the strict subset Galatsa writes. Office programs write sizes after each entry's data, and may add comments and folder entries. `openForeignZip` reads these, with the same guards against hostile archives as for `.galatsa` files:
  - limits on the number of entries and on what is inflated in all;
  - inflating stops at the size an entry declares;
  - checksums are checked;
  - names must be safe and unique;
  - entries may not overlap;
  - encrypted and zip64 archives are refused.

  Parts are inflated one at a time, when they are read.

- **The XML** is read with the SVG importer's reader ([0054](0054-import-svg-and-pdf.md)), not the browser's. The package's plan said the browser's; the change was Claude's choice: the file then reads the same in every engine, and in the tests, which run in Node.
- **The slides' order** comes from the presentation's slide list (`sldIdLst`), through its relationship ids.
- **Placeholders** inherit what they do not set themselves. A slide's placeholder inherits from the layout placeholder with the same `idx`. A layout placeholder inherits from the master placeholder of the same type ([python-pptx, "Understanding placeholders"](https://python-pptx.readthedocs.io/en/stable/user/placeholders-understanding.html)). Title and centred title count as one type, and so do body, object and subtitle. A placeholder without a place of its own takes the layout's, and then the master's.
- **Text** properties are taken from the first of these that sets them:
  1. the run;
  2. the paragraph;
  3. the shape's list style;
  4. the layout placeholder's list style;
  5. the master placeholder's list style;
  6. the master's text styles (title, body or other);
  7. the presentation's default text style.

  The text body's insets, anchor, wrapping and autofit scale are inherited the same way.

- **Units.** Sizes are in EMU, 12 700 to a point. Rotation is in 60 000ths of a degree, clockwise. A crop is in 1000ths of a percent of each side ([Transform2D](https://learn.microsoft.com/en-us/dotnet/api/documentformat.openxml.drawing.transform2d), [SourceRectangle](https://learn.microsoft.com/en-us/dotnet/api/documentformat.openxml.drawing.sourcerectangle)). These were checked against a file LibreOffice Impress wrote.
- **Colours** are read as RGB, preset names, system colours and theme colours. A theme colour goes through the master's colour map to the theme's colour scheme.

### What a slide becomes

- **A frame** the size of the slide, filled with the slide's background colour. The background is the slide's own, else the layout's, else the master's. Of a gradient, the first colour is taken. The frame clips, as a slide does.
- **The frames** are laid out in rows of about √n, as PDF pages are, with the first fitted to 80 % of the view. A frame is named after the slide's title, else its number.
- **Texts** become text boxes, inside the shape's insets, turned about the shape's centre.
  - A title placeholder gets the Title style, a subtitle the Subtitle style, and the rest the Body style.
  - The size is the text's most common size, written as the style's size times a scale.
  - Bold, italic, colour and alignment are written only where they differ from the style.
  - A line break in a paragraph stays a line break. The texts' heights and line breaks are fitted when the slides are put in ([0023](0023-text-styles.md), [0032](0032-same-text-everywhere.md)).
- **Images** become image elements with their crop and rotation. An image used on several slides is stored once. Where a file has an SVG version of an image as well as a PNG, the SVG is taken.
- **Groups** are worked out: what is inside a group is placed where the group shows it.
- **The path** is named after the file and goes through the frames in the slides' order. The notes are plain text.
- At most **1000 slides** and **2000 elements**: the elements the canvas was measured with ([0004](0004-rendering-engine.md)), as for PDF files.

### What the report lists

The report ([0054](0054-import-svg-and-pdf.md)) lists each kind once:

- hidden slides;
- fonts that were stood in for, by family and by name;
- lists in several levels;
- text boxes with several sizes;
- underlining;
- colour variants;
- images in formats the program cannot show;
- what is left out: shapes (their text is kept), tables, charts, SmartArt, embedded objects, video and audio (the picture shown before playing is kept), what the template draws, mirroring, linked images, vertical text, and elements without a place.

A file that is not a `.pptx` says so. An older `.ppt` file, or one protected by a password, says to save it as `.pptx`, and nothing is inserted.

### The slides' pictures

Testing this found a bug in the path panel's pictures. A picture drawn before an image's reduced versions were stored showed the image as missing until something else drew the picture again. The pictures are drawn by a renderer of their own, which was never told that images had arrived. The editor now tells both renderers. A picture whose image arrived while it was being encoded is drawn again.

### Choices about user behaviour (Claude's)

- **Hidden slides** become frames, but are left out of the path. They are then still in the presentation, and are not shown.
- **Fonts** become the nearest of the program's three families, by a list of names: serif names (Times, Georgia, Cambria and others), mono names (Courier, Consolas and others), and sans-serif for every other name.
- **Lists in several levels** become one level. The bullet or number goes on the first line of each paragraph.
- **One size per text box**: the most common one.
- **Frames that clip**, filled with the slide's background, so that a slide looks as it did.

### Interface

The extension interface did not change, so its version stays 1.32.

### Sizes

The program's start was measured as the JavaScript loaded with the start page, against main. It grew from 1 546 678 to 1 558 107 bytes (+0.7 %), or 513 840 to 518 062 bytes gzipped (+0.8 %). The growth is the importer's registration and its texts in two languages. The reader, 20 kB (8 kB gzipped), is loaded on first use.

### Dependencies

None new. The archive is read with fflate, which the format already uses. The end-to-end test writes its file with fflate as well.

## Known limitations

- **Shapes, tables and charts** are left out until part 2. A shape's text is kept as a text box.
- **Theme colours** are taken as the scheme has them. Lighter and darker variants (`lumMod` and the like) come in part 2.
- **Fonts** are the program's own, so widths differ from the file's, and lines may break elsewhere.
- **A text centred or anchored at the bottom** of its box is placed from a guess of its height.
- **One size per text box**, and one list level.
- **The approval check with the users' own files** is still to come. They have none at hand, and the package was built and approved without them, as they decided. The test files are built by the tests, and one was made in LibreOffice Impress. No file written by PowerPoint itself has been read.
