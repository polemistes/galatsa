# 0085 Following lines on a map

- Status: proposed
- Date: 2026-12-27
- Code: in `packages/extensions/map`: the lines of the world put together in the worker (`make/lines.ts`, `lines` in `make/world.ts`), the ways along them (`line-net.ts`), the lines and places of a map (`lines-on-map.ts`), the user's choice and the panel (`following.ts`, `FollowPanel.svelte`). In `packages/extensions/shape`: the lines under a tool (`ground-lines.ts`), what a pen has drawn and where it came to be (`laid.ts`), the pen (`pen-tool.ts`), the tools of lines (`tool.ts`), what an end is fastened to (`end-handles.ts`). In `packages/extension-api` (interface 2.11): `ElementTypeEditing.linesOn` with `LinesOn`, `LineSpot`, `LineWay` and `LinesUse` (`element-editing.ts`), `linesUnder` (`element-ops.ts`).
- Tests: `make/lines.test.ts` and `lines-on-map.test.ts` (how far from the border) in the map package; `ground-lines.test.ts` in the shape package, on something that is no map; `apps/web/src/lines-in-editor.test.ts`; `tests/e2e/map-lines.spec.ts`.

## Context

A country can be made a shape of one's own, and an area can be drawn on a map with clicks ([0084](0084-areas-on-a-map.md)). Most areas people want are between the two: a front that follows a border for a while and then goes across the country, a zone along a coast, a realm that ended at a river. Drawn by hand, such an edge lies beside the line it is meant to follow. This record is about points that go to the lines and places of a map when they are near, and shapes that follow a line from one point on it to the next.

Everything below is Claude's choice, unless it says otherwise.

## Decision

### What is followed

The lines a map shows: coasts, borders, the shores of lakes, rivers, and the borders of provinces where they are on. A border between two areas that the map shows as one is not there, as it is not drawn ([0078](0078-layers-colours-and-disputed-areas.md)). Rivers and lakes are those the map has room for.

**From the world's data, in full, and not from the map's own piece of it.** The coast and the borders are those of all the world, so a way is found that goes outside what the map shows, and what follows a border lies on it when the map comes to show less of the world. Measured on a map 1 920 pixels wide, drawn along 300 km of the border between Norway and Sweden (`lines-on-map.test.ts`), the farthest that a point of the map's border is from the drawn edge:

| Drawn on a map   | Seen on a map    | Pixels |
| ---------------- | ---------------- | ------ |
| 760 km across    | 570 km across    | 0.001  |
| 3 800 km across  | 190 km across    | 0.001  |
| 760 km across    | of all of Europe | 0.001  |
| of all the world | 760 km across    | 0.001  |

It is as good as nothing since every point of the border is kept. A shape has at most 10 000 points ([0053](0053-free-shapes.md)); a drawing with more is thinned to 9 500, all its ways together, as the outline of a country is.

**Without the fine data** (the web edition without a network, a Linux machine without the package) the coarse lines are followed, and the user is told so once. Where no lines can be read at all, everything is drawn as before, and the panel says why. It is no error.

### Read in the worker, searched in the page

The worker reads the lines and puts them together once (`make/lines.ts`): parted wherever one meets another, with the places they meet in, and with what lies in each half degree of the globe. The page gets it as lists of numbers without a copy, and keeps those of the last two maps. From then on everything is worked out at once in the page (`line-net.ts`): what is near the pointer, and the shortest way (E. W. Dijkstra's method, over some ten thousand lines). So the way is shown while the pointer moves, and a click never waits for an answer or gets one for where the pointer was before.

- **The same kind of line first.** From one point on a coast to another it goes by the coast, though it is shorter along the border across the country. Between two kinds, or where there is no such way, it goes over all of them, but not on a way more than four times as long as the straight one: a point that landed on a river beside the border is not to be come to by the sea.
- **Which of several lines is meant** is decided by the way: where a border and a coast are both near, the point goes to the one that leads on from the point before.
- **The gaps in rivers** at dams and small lakes, and between a river and what it runs out in, are gone over where they are less than a kilometre. A river goes on through a lake, by the line the data has there. What is in a lake that is shown is only passed through, also a stretch the data does not mark, since lakes are drawn over rivers ([0087](0087-drawing-fine-maps.md)).
- **A way the map cannot show in one piece** (behind the globe, over the edge of the world) is no way.

### The shapes know nothing of maps

`ElementTypeEditing.linesOn` (interface 2.11): a type that may fill a frame can have lines and places. It answers two questions, at once: what is near a point, and which way leads from one such spot to another. The pen and the tools of lines ask it for whatever the frame they draw in shows; where there is nothing, they are as they were. How lines are found, which are followed and whether the user wants it is the map's own business.

### In the tools

- **The pen (D), "Draw a territory" and the front line** follow. Each point is remembered where it was put as well as where it went, so when the lines come while something is being drawn, it goes to them.
- **A front line follows in steps** of three widths of its line, smoothly, past inlets that are narrower than that. With every point of a coast, its teeth lay in a heap. An area has every point.
- **The ends of a front drawn with clicks are fastened** to the elements they are put on, as those of a dragged line are ([0063](0063-lines-fastened-to-elements.md)).
- **Lines and arrows that are dragged** (also the curved arrow) go to a town or a line with their ends, with the guides' distance and setting ([0025](0025-guides-and-snapping.md)), and to a town before a line. They follow nothing.
- **What an end is fastened to.** Not the frame the line is drawn in: on a map, whose frame is under everything, every arrow was fastened to the frame's side. Nor an area on a map. And another line is looked under, so that an arrow can start at the town where the last one ended.

## User behaviour (Claude's choices)

1. A point goes to a border, coast, shore, river, town or place of the user's within six pixels, as with the guides. A ring shows it before the click. On a place of the user's own it goes to the middle.
2. Two points on the same line are joined along it, and so is the side that closes a shape. The way is shown before the click, as it will be.
3. Of two ways, the shortest is taken. **Tab** takes the next, after the last of them a straight line, and then the first again. Without a keyboard, a point put in between leads the way.
4. **Ctrl** (Cmd) held puts a point where the pointer is, on nothing, as it does with guides.
5. Where no line leads from the one to the other (from an island to the mainland), it is a straight line, dashed in brown before the click instead of blue, and the panel says so.
6. A small panel over the canvas has "Follow the lines on the map", and says what the next click does. It is there for the tools that follow, where a map is seen. Turned off, points go to towns and places only. The choice is remembered for the next time.
7. **Following is in "Draw a territory" in both modes.** The plan had it in advanced mode only. A territory drawn on a map is mostly beside a border or a coast, and the quick mode would otherwise be where it is hardest. The pen and the front line are in advanced mode as before, the curved arrow in both.
8. The side that closes a shape does not go back over what is drawn. When a fifth of an island or more has been gone round, it goes on round the rest; elsewhere it is straight, and Tab has the other ways.
9. Backspace takes back a point with the way to it. A drawing is one undo step.

## Measured

On one laptop that others used at the same time (a load of 18 to 30 on 16 processors), 2026-12-27, the development build in Chromium, no window and no graphics processor, a map 1 100 by 620 pixels; milliseconds. The territory is drawn from a click on one point of the line to the pointer near the other.

| What                                                                       | 300 km of a border     | The coast of Norway, map of the Nordic countries | The same, map of the world |
| -------------------------------------------------------------------------- | ---------------------- | ------------------------------------------------ | -------------------------- |
| From the tool is picked until the lines are there; again on the same map   | 800 to 2 200; 50 to 70 | 600 to 1 000                                     | 650 to 1 000               |
| The first way to the other end, with its points put on the map             | 1 to 70                | 80 to 100                                        | 40                         |
| A move of the pointer after that, median / most                            | 1 / 7                  | 7 / 12                                           | 5 / 8                      |
| From one picture to the next while it moves, without the drawing / with it | 17 to 50 / 17          | 33 / 50 to 67                                    | 33 / 33                    |
| Making the shape                                                           | 15 to 24               | 75                                               | 53                         |
| Points in the shape                                                        | 42                     | 7 900, all there are                             | 7 900                      |

The lines of all the world, with the rivers and lakes of it, are 860 000 points in 12 000 lines, 19 MB in the page while they are kept, and take 1.6 seconds to put together (Node, the same machine).

## Known limitations

- What follows a line does not follow it later: when the map's borders are chosen otherwise or its data updated, the shape is as it was drawn ([0084](0084-areas-on-a-map.md)).
- Railways and ferries are not followed, nor roads on a map of the program's own data, nor the outlines of other areas the user has drawn.
- Two lines that lie beside each other in the data (a river, and the border that follows it) are two lines: to go from one to the other takes a point on each.
- On a globe, and on a map that cuts the world open, a line is not followed over the edge.
- Closer than the map data is made for (about 200 km across), the lines are as coarse as the map's own ([0071](0071-map-data-and-the-map-element.md)). A map with fetched details has its own lines followed, larger roads too; they end at its edge ([0089](0089-details-for-a-map.md)).
- When another user changes what the map shows while something is being drawn on it, it is made where it was seen.
- The point tool does not go to lines when points are moved afterwards.
- The first time on a map takes about a second, longer where the lines have to come over a network; until then the lines are straight.

## Alternatives considered

- **The map's own data:** it is there at once, but cut at the map's edge, so a coast would end there, and as coarse as the map is.
- **Ways found in the worker:** nothing would have to be handed over, but every move of the pointer would wait for an answer, seconds while the worker makes a map, and a quick click would come before it.
- **Following in the shapes' own code, with the map giving lines as data:** the shapes would need the globe and its projections.
- **Lines as elements to be fastened to:** the map would need an element for each border, and the shape would change with them.
- **Always the shortest way over all lines:** along the coast from Oslo to Kirkenes it went by the border.
- **A letter as the key for the other way:** the letters pick tools, and a drawing would be lost where the wrong one was pressed.
