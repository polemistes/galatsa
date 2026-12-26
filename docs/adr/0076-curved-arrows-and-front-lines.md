# 0076 Curved arrows and front lines

- Status: proposed
- Date: 2026-12-26
- Code: in `packages/extensions/shape`: the two kinds (`kinds/sweep.ts`, `kinds/front.ts`), what they share (`kinds/course.ts`: the points, the ends, the bend), the area a pen covers along a line (`band.ts`), drawing point by point (`pen-tool.ts`), the handle that bends (`end-handles.ts`), points of any kind that has them (`convert.ts`, `point-tool.ts`), the commands `switch-side` and `bend`, and the changes of kind (`index.ts`), `DataParam.form`, `ShapeKind.solid`, `pointByPoint` and `description` (`kind.ts`), `EndsNow` (`kinds/ends.ts`); in `packages/editor`: two icons, two lines in the guide, and narrower spaces in the toolbar (`ui/Toolbar.svelte`). The extension interface is unchanged.
- Tests: `packages/extensions/shape/src/course.test.ts` and `kinds.test.ts`; `packages/format/src/courses.test.ts`; `tests/e2e/courses.spec.ts`; both kinds in `tests/e2e/shapes-visual.spec.ts`, `export-svg.spec.ts`, `export-images.spec.ts`, `export-html.spec.ts` (one at a time) and `export-pdf.spec.ts`.

## Context

The map track ([0071](0071-map-data-and-the-map-element.md)) needs two kinds of line that ordinary shapes lack: an arrow for a movement, bent, narrow behind and wide in front, and a front line with triangles or half circles along one side. They are useful in any presentation, so they are ordinary shape kinds ([0010](0010-shapes.md)) that know nothing of maps. Following a border, and fastening to borders and places on a map, come later.

## Decision

### Two kinds drawn along a line of points

Both kinds are drawn along a **course**: one open run of points with handles, under the key `nodes` that free shapes have ([0053](0053-free-shapes.md)). They are also kinds drawn from point to point ([0063](0063-lines-fastened-to-elements.md)), with ends of their own (`ShapeKind.ends`), as the right-angle line is. That gives them the drawing tool, fastened ends, the handles on the ends and the change of kind between lines, with no new way of doing any of it.

| Key         | Kind    | Value                                                                                              | Default    |
| ----------- | ------- | -------------------------------------------------------------------------------------------------- | ---------- |
| `nodes`     | both    | One run `{ closed: false, points }` of two points or more, in fractions of the box                 | A bow      |
| `tipLength` | `sweep` | The tip's length, in widths of the arrow (0.5 to 5)                                                | 1.6        |
| `tipWidth`  | `sweep` | The tip's width, in widths of the arrow (1 to 5)                                                   | 2.2        |
| `taper`     | `sweep` | How much narrower it is where it starts: 0 as wide as in front, 1 down to a point                  | 0.7        |
| `tooth`     | `front` | `triangle`, `round` or `none`                                                                      | `triangle` |
| `toothSize` | `front` | A tooth's width along the line, in widths of the line (1 to 20)                                    | 5          |
| `toothGap`  | `front` | The space between two teeth, in widths of a tooth (0 to 10)                                        | 1          |
| `toothSide` | `front` | The side of the teeth: 1 on the left of the way from start to end, -1 on the right                 | 1          |
| four keys   | both    | `fromEl`, `fromAt`, `toEl`, `toAt`, as every line has ([0063](0063-lines-fastened-to-elements.md)) | null       |

- The arrow's width is the outline width (`strokeWidth`), and its colour the outline colour (`stroke`), as for the other lines; `fill` is not used. A colour of the palette works as elsewhere ([0059](0059-palette-colours-and-patterns.md)).
- **The tip is two keys, not one.** The plan had one key, `head`, with the tip's length and width. Two numbers are two fields, checked, shown and tested by the framework as they are, and two users who each change one both keep their change. One key with a pair would need a reader, a command and fields of its own, and would lose one of the changes. The names are new, since `headLength` and `headSize` mean other things in other kinds, and a key never changes its meaning.
- Sizes are in widths, not in world units, so a shape drawn at any zoom looks the same, and a stretched one keeps its width while its line is stretched.
- `nodes` has the same form and meaning as a free shape's, but another default and a stricter rule for writing. The framework now allows that for data parameters that name the same `form`; other parameters still share a key only by being the same object. More runs, or a closed one, as a later version may write, are drawn along the first run and left alone by the commands.

### How they are drawn

- **One area.** Each shape is filled once, in the outline's colour. Drawn as a stroked line with filled teeth, there would be a faint line between them, or, with a transparent colour, a dark one where they overlap. A line style (dashes) therefore has nothing to apply to, and its field is hidden for the two (`ShapeKind.solid`).
- **The band** (`band.ts`) is what a pen of a given width covers along the course. Its two sides are the course moved out by half the width, as cubic curves that follow the true line to within 1/250 of the width, so the edge is smooth at any zoom and a converted shape has few points. A corner is round on the outside.
- **Loops are cut off.** Where the line turns more sharply than half the width, the inner side runs backwards and crosses itself. The side is cut at the crossing. The outline is then checked against points along the band, and where something would still be left out, the band is drawn as many small areas instead. In 1000 lines of the kind people draw, at five widths from 2 to 40 pixels, that never happened; it is for lines that turn back on themselves in less room than they are wide. [0062](0062-freehand.md) turned an outline down for the pen because of such holes; here an outline is worth more, since these shapes are made free shapes and edited.
- **The arrow's tip** points from its foot to the end of the line. An arrow too short for its tip is drawn smaller, whole, so the tip takes at most half of it.
- **The teeth** stand evenly along the line, half a space from each end, and there are more or fewer of them as the line gets longer or shorter. Each stands on the line between its two feet and points straight out from there, so it is on the same side all the way. Where the line turns by more than 60 degrees at a point, the line is parted there and the teeth stand evenly on each part, so none is squeezed on the corner. A line shorter than a tooth has one.
- **Lines of very many points**, as a coast may have: points closer to the line than 1/40 of its width are left out of the drawing, and what a line is drawn as is kept until it changes. At most 2000 teeth are drawn (a trip wire): beyond that they stand further apart.

### Ends, bend and points

- **The handles.** A course of two points has three: its ends, and one in its middle that bends it (the command `bend`, one undo step). They work in quick mode, where the point tool is not offered. A course of more points has the ends' handles and the box's.
- **Moving an end** turns and scales a course of two points whole, so an arrow keeps its bend. With more points, only that end moves, with its handle; the others stay where the user put them. When both ends move alike, everything moves.
- **The ends can be fastened** to elements as a line's are, while drawing and afterwards, and follow as in [0063](0063-lines-fastened-to-elements.md): it came with the ends at no cost.
- **The point tool** edits a course as it is, without making it a free shape, and a double click opens it. Closing a course is not offered.
- **"Convert to free shape"** makes the outline as drawn points, filled with the outline's colour. It looks the same; the arrow is then an outline, no longer a line with a width.

### Changes of kind

A line keeps its ends when it becomes one of the two, and the other way round. Between a curved arrow, a front line and a free shape, the points are kept as well: a line drawn with the pen can be made a front. A closed free shape is opened. A box becomes a bow that fills it. On the way, a small fault was put right: a line straight down that became a box kind got a box of no width.

## Choices about user behaviour (Claude's)

- **The curved arrow is in both modes, the front line in advanced mode** (the plan's choice). Both are in the shapes' group. Keys: U and W.
- **A drag gives a curved arrow a bow a fifth as deep as it is long**, to the left of the way: upwards for one drawn to the right. **Alt** bends it to the other side. Shift keeps the angle to steps of 15 degrees, as for lines. A click gives an arrow 100 pixels long.
- **A front line is straight when it is dragged**, as other lines, and goes smoothly through the points when they are **clicked** one by one: Enter or a click on the last point ends it, Backspace takes a point back, Escape drops it.
- A new arrow is 20 pixels wide on the screen, a new front line 4.
- **"Switch side"** is a button in the properties panel and in the command search. It takes several fronts at once, and is not shown for a line without teeth.
- **The toolbar's spaces are narrower** (6 pixels between two groups, not 9). With one more button in quick mode, the switch to advanced mode and Settings went into the More menu at 1280 pixels, the smallest laptop screen we count on ([0047](0047-advanced-mode.md)). Folding the lines behind one button was the alternative; it would have moved the line and the arrow, which people know where to find.

## Known limitations

- One colour each: no outline in another colour, no gradient and no dashes. A new key can add an outline later without changing what is stored now.
- On the inside of a sharp corner, teeth near it may lie over the other part of the line, or over each other.
- The teeth do not follow from one line to the next: two front lines that meet each have their own even spacing.
- The ends of a front line drawn point by point are not fastened while drawing; drag the end's handle to an element afterwards.
- The two known limitations of points and of fastened ends apply: two users who change the same line's points at the same time keep one version ([0053](0053-free-shapes.md)), and a line does not follow a text while it is typed in ([0063](0063-lines-fastened-to-elements.md)).
- A free shape made from a front line has one run per tooth and a filled line, not a line with a width.
- Not tried in WebKit on this machine; the tests run there in GitHub.

## Alternatives considered

- **A fill and an outline, as the block arrow has.** More ways to look, but the arrow would need a width of its own beside the outline width, and would behave unlike the line and the arrow it stands beside.
- **Teeth as a line style of any shape.** A front is often a closed line around an area, and a style would give that. It would touch every kind and every export; a front line can be drawn round an area with points.
- **Teeth moved away from a corner one by one.** Uneven spaces at each corner; parting the line keeps each part even.
