# 0056 Importing PowerPoint files, part 2: shapes, tables, colours and the report

- Status: proposed
- Date: 2026-12-06
- Builds on: [0055](0055-import-powerpoint.md)
- Code, in `packages/extensions/pptx`:
  - `geometry.ts`: outlines. Preset shapes become our kinds or points, and custom shapes become free shapes;
  - `style.ts`: fills and lines, including the theme's styles that a shape refers to;
  - `table.ts`: tables and table styles;
  - `theme.ts`: colour variants;
  - `slides.ts`: what the master and layout draw, backgrounds, marked boxes, animations and transitions;
  - `read.ts`: the elements made from all of this, and the report by slide.
  - `packages/extensions/table`: `newTableData` is exported for the importer.
- Tests:
  - unit: `packages/extensions/pptx/src/pptx.test.ts`, with the parts "colours", "shapes", "tables", "what the template draws, and backgrounds" and "the report";
  - end-to-end: `tests/e2e/import-pptx.spec.ts` now has a table, a shape and a chart;
  - a file made in LibreOffice Impress was imported and looked at. It is in the private plan repository, not here.

## Context

Package F3-11b asks for the rest of what a PowerPoint file holds:

- preset shapes as our shape kinds, and custom shapes as free shapes;
- theme colours with their lighter and darker variants;
- gradients of two colours;
- tables as tables, with merged cells;
- a background picture as the frame's background;
- what the master and the layout draw on every slide;
- a report that lists, slide by slide, what was not brought along.

Nothing may disappear silently. The colour arithmetic must match values worked out by hand from the standard.

## Decision

### Colours

A colour's variants are applied in the order the file gives them (ECMA-376 part 1, 20.1.2.3).

- **Tint and shade** mix with white and with black. The mixing is done in linear light, through the sRGB curve, with one rounding at the end. The standard only says "mix". Office's own values show linear light:
  - accent 4472C4 shaded 50 % is 2F528F ([betteroffice PR 1540](https://github.com/openooxml/betteroffice/pull/1540));
  - ED7D31 shaded 50 % is AE5A21 ([docx-editor PR 1836](https://github.com/eigenpal/docx-editor/pull/1836)).

  LibreOffice uses a gamma of 2.3, which gives slightly different values.

- **Luminance, saturation and hue** are changed in HSL. These are lumMod, lumOff, satMod and the like, which are what the colour picker's "lighter 40 %" writes.
- **Others:**
  - alpha becomes the colour's alpha (`#rrggbbaa`);
  - inverse and the channel variants are done in linear light;
  - gray, complement and gamma are applied too.
- A variant this reader does not know leaves the colour as it was, and the report says so.

The test checks values that were worked out by hand, which are also the ones Office shows:

| Colour | Variant      | Value  |
| ------ | ------------ | ------ |
| 4472C4 | shade 50 %   | 2F528F |
| ED7D31 | shade 50 %   | AE5A21 |
| 4472C4 | tint 40 %    | CFD5EA |
| 4472C4 | tint 20 %    | E9EBF5 |
| 4472C4 | inverse      | F8EBB3 |
| 4472C4 | lighter 80 % | DAE3F3 |
| 4472C4 | lighter 60 % | B4C7E7 |
| 4472C4 | lighter 40 % | 8FAADC |
| 4472C4 | darker 25 %  | 2F5597 |
| 4472C4 | darker 50 %  | 203864 |
| white  | 85 %         | D9D9D9 |

### Shapes

Each shape gets a fill, an outline and a place.

- **The fill and the outline** are the shape's own where it sets them. Otherwise they come from the theme's fill and line that the shape's style refers to (`fillRef`, `lnRef`), drawn in the colour the reference gives ("phClr"). Most shapes made in PowerPoint are coloured this way. The colour the style gives its text (`fontRef`) is the text's colour under what the text sets itself.
- **Gradients** take their first and last colours. A straight gradient keeps its angle: DrawingML counts 0 as left to right, CSS counts 0 as up, so 90 is added. A round gradient goes from the middle out.

A preset shape becomes the first of these that fits:

1. **One of our kinds**, with its adjustments as the kind's parameters. Rectangles, rounded rectangles, ellipses, triangles, right triangles, parallelograms, polygons of 5, 7, 10 and 12 sides, stars, the plus sign, block arrows in four directions, the cloud, rectangular callouts and brackets are mapped like this. Some notes on the mapping:
   - An arrow up is our arrow to the right turned three quarters, in a box with its sides swapped.
   - Mirroring is a change of parameter where a kind has one (a triangle's apex, a parallelogram's slant, a callout's tail), and otherwise a half turn.
   - The stars' default inner radii are written from memory of the presets.
2. **Points written here**, as a free shape, for some common presets without a kind of ours:
   - the diamond, trapezoid, hexagon, octagon, chevron and pentagon arrow;
   - the double arrows, the donut, the frame, the can;
   - a few flowchart shapes.
3. **A rectangle**, for any other preset. The report names the presets drawn this way.

A custom shape (custGeom) becomes a free shape. Its guides are worked out with the standard's formula language (20.1.9.11), and its arcs become curves. The angles of an arc are the angles seen from the centre, not the ellipse's parameter, as [uvrt/ooxml-common PR 1](https://github.com/uvrt/ooxml-common/pull/1) shows and Apache POI does too.

**Lines and connectors:**

- A straight one becomes our line, or our arrow where it has an arrowhead.
- A bent or curved one becomes an open free shape. Its arrowheads are marks, filled with the line's colour.

### Tables

A table becomes a table:

- the columns keep their widths as shares;
- each row's height becomes its least height;
- merged cells become merges;
- each cell's fill, its vertical alignment and its first paragraph's alignment become the cell's format;
- bold, italic and colour stay on the text;
- the table's text has the size most of it has.

How a cell looks comes from the table's style, and over that from the cell's own properties. The style is the file's own (`ppt/tableStyles.xml`). Its parts apply as the table turns them on, from the weakest to the strongest: whole table, banded columns, banded rows, first and last column, last row, first row.

PowerPoint's default style, "Medium Style 2 - Accent 1", is not always written into the file, so it is built in, as LibreOffice has it ([predefined-table-styles.cxx](https://github.com/LibreOffice/core/blob/master/oox/source/drawingml/table/predefined-table-styles.cxx)):

- the whole table is accent 1 at 20 %;
- the bands are accent 1 at 40 %;
- the first row is accent 1 with light text;
- the borders are thin and light.

Our table has one border. It becomes the border most of the cells' sides have, and the report tells it when there were several.

### What the template draws, and backgrounds

- **The master's and the layout's shapes** that are not placeholders are put on every slide, under the slide's own: a logo, a stripe, a text in a footer. The master's are left out where the layout hides them, and both are left out where the slide hides them.
- **A background picture** becomes an image the size of the slide, at the bottom of its frame. A frame cannot have a picture as its fill, and changing the frame's data was not part of this package.
- **A gradient background** becomes the frame's fill.

### What cannot be drawn

- **Charts, SmartArt, and embedded objects without a picture** become a marked box: a light grey rectangle with the element's name from the file in it, such as "Chart 3". An embedded object with a picture of itself in the file becomes that picture.
- **A picture in a format the program cannot show** (EMF, WMF) becomes a marked box with the file's name.
- **Video and audio** keep the picture shown before playing.

### The report

Each kind of thing left out or changed is told once, with the slides it was on, for example "Charts in "Lecture.pptx" were not kept. They are marked boxes with their names (slide 2, 5)". The kinds are:

- charts, SmartArt, embedded objects, and pictures in formats the program cannot show;
- video and audio, animations, and transitions;
- presets drawn as rectangles;
- picture and pattern fills, gradients of more than two colours, and dashed lines;
- shadows and 3D effects, and pictures cropped to a shape;
- a missing table style, mixed table borders, and tables cut at the cell limit;
- colour variants this reader does not know;
- the kinds from part 1.

A slide list longer than 30 slides ends in "…".

An empty transition element is not a transition. LibreOffice writes one on every slide.

### Choices about user behaviour (Claude's)

- **Text in a shape** stays a text box on top of the shape, as in part 1. It is not made part of the shape.
- **A flipped shape keeps its text the right way round,** as PowerPoint draws it. Only a flipped text box alone is told.
- **The marked box** carries the element's name from the file, not a text in the program's language. An importer has no way to know the user's language, and the name tells which part it was.
- **A preset we cannot draw becomes a rectangle** in its place, with its fill and outline, rather than nothing. The report names it.

### Interface

The extension interface is unchanged at 1.32. The table extension exports `newTableData`, which is internal to the program's packages.

### Sizes

The JavaScript loaded with the start page was measured against main, built the same way:

|               | main      | this package | change |
| ------------- | --------- | ------------ | ------ |
| start, bytes  | 1 279 781 | 1 285 034    | +0.4 % |
| start, gzip   | 420 884   | 424 564      | +0.9 % |
| reader, bytes | 19 939    | 47 756       |        |
| reader, gzip  | 7 921     | 17 313       |        |

The start grows by the report's texts in two languages. The reader is loaded on first use.

### Dependencies

None new. The importer now uses the shape and table extensions, which are part of the program already.

## Known limitations

- **Presets without a kind or points here** are rectangles. PowerPoint has about 180 presets, and the common ones are covered.
- **Our kinds draw some presets a little differently**: stars and polygons fill their box, the cloud is ours, and a rounded rectangle's corners are circles.
- **SmartArt** is a marked box. The file usually keeps a drawing of it as shapes (`ppt/diagrams/drawing*.xml`), which a later version could read.
- **Gradients** keep two colours. **Patterns** are their foreground colour until patterns come (F3-16). **Dashes** are solid.
- **A picture used as a shape's fill** is left out. So is a picture fill from the theme.
- **One border per table**, padding as the program's tables have it, and one text size per table.
- **Mirrored groups** are placed without the mirroring, as in part 1.
- **No file written by PowerPoint itself** has been read. The tests build their files as PowerPoint writes them, and one file was made in LibreOffice Impress. The users' own files are still to come (A23).
