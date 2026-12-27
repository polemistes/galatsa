# 0083 Symbols

- Status: proposed
- Date: 2026-12-27
- Code: in `packages/extensions/map`: the symbols (`symbols.ts`), how a place is drawn, found and kept at a size (`place.ts`), choosing one, also from a file (`symbol-choice.ts`), the library (`SymbolPicker.svelte`, `SymbolPicture.svelte`), over the properties (`SymbolPanel.svelte`) and in the tool's panel (`PlacePanel.svelte`), the command `set-symbol` and the two properties (`place-commands.ts`), handles (`place-handles.ts`). In `packages/extension-api` (interface 2.9): `ElementBox.viewHeight` and `ElementTypeView.seen` (`element-type.ts`), the last argument of `ViewHost.drawElement` (`host.ts`), `RegionRequest.pickedOut` (`transfer.ts`), `elementHandles` with the view's height (`element-ops.ts`). In `packages/renderer` (`renderer.ts`), `packages/editor` (`text-edit.ts`, `export-render.ts`, `reusables.ts`), `packages/extensions/select` (`tool.ts`) and `export-image`: that height given to element types.
- Tests: `symbols.test.ts` and `place.test.ts` in the map package; `apps/web/src/symbols-in-editor.test.ts`; `packages/format/src/maps.test.ts`; "an element that keeps its size on the screen" in `packages/renderer/src/hit.test.ts`, and `screen.test.ts`; `packages/extensions/export-image/src/export.test.ts`; `tests/e2e/map-symbols.spec.ts`.

## Context

A place on a map ([0082](0082-places-and-pins.md)) was a dot, a ring or a star. The users chose what else they need on a map: a town, a capital, a battle, a fortress, a harbour, a camp, a flag, a church, a monastery, a mine, an airport, a cross and a star, and image files of their own. A place also grew with everything else as the camera came nearer, so that a town a presentation flies to from a map of the world became a disc as large as the screen.

Everything below is Claude's choice, unless it says otherwise.

## Decision

### The symbols

Fifteen, drawn for this program; no icon set is used, so nobody's terms follow with the users' files. Their names are part of the file format, and never change their meaning:

`dot`, `ring`, `town`, `capital`, `star`, `battle`, `fortress`, `camp`, `flag`, `harbour`, `airport`, `mine`, `church`, `monastery`, `x-mark`

One this version does not know is drawn as a dot and kept as it is. The cross is `x-mark` and not `cross`, which could be taken for a Christian one.

Each is a filled shape in the place's colour, with what is inside it (a door, a hole in a ring) in its other colour, `outline`, which is also the line round it that parts it from the map. They are few and heavy shapes, so that they are told apart twelve pixels across.

**No symbol takes sides.** A battle is two crossed swords, alike and in one colour. A monastery is a building with arches and a bell, without the sign of any faith, since monasteries are of several. A church has a plain cross on its spire, which is what makes it a church, in no confession's own form. A flag is of no country.

The program's symbols are drawn in the largest square in the middle of the box, so that nothing makes them wide or flat.

### An image as a symbol

`image` holds an asset, as an image element's does ([0012](0012-images-and-assets.md)), and is drawn in place of the symbol. So it is saved, copied, exported, kept with a reusable ([0044](0044-library-part-2.md)) and tidied up as every other image, by the same code: assets are found by their ids wherever they stand. It is also drawn by the same code, in reduced versions, with its colours right where it is seen through, and an SVG file without its scripts and without anything it would fetch. The library's small pictures of such files go through the same cleaning (`svgAtSize`).

- **The box gets the image's shape**, about the same middle, with as large an area as before; one of the program's symbols makes it square again. So an image is not drawn out of its proportions, and a wide one is not seen as much larger than others. A place keeps its shape when one of its sides is given by a number.
- `symbol` stays under the image, and is drawn where the image is missing.
- The program's own symbols have two colours; an image has those it has, and no line round it.

An image is chosen from a file in the library, and is then offered to other places of the same presentation. The file is read as an import reads it, with the same progress and report: what it is, is seen from its bytes.

### A size that is kept on the screen

`hold` is null, or how high the symbol is at the most, as a share of the height of what the camera shows. The place is then drawn

> min(1, `hold` × the height the camera shows ÷ the height of the box)

times its own size, about the middle of its box: the symbol, the line round it, the name and how far away it stands. **The box is the largest it can be.** So it is never drawn outside its bounds, the pin's point is where it was, and seen from far away it shrinks as all else on the map.

- **It follows the height that is shown, not pixels.** A picture 3 840 pixels wide looks like one of 960, and like the screen.
- **The name is laid out once,** in its own size, and drawn smaller (`TextDrawOptions.scale`, 2.7). No line is broken in another way during a flight, and the browser has the letters it made for the frame before.
- When it is turned on, it is set to the share the symbol has when all of its map fills a screen. So nothing changes at the map's own slide, wherever the editor's camera is, and the symbol stays that size from there and inwards.
- Making the place larger, with the handle or a number, makes `hold` larger by as much; otherwise nothing would be seen to happen near the place. Scaled together with its map it is not changed, since the map is then seen from as much farther away.

### Interface 2.9

- **`ElementBox.viewHeight`:** how high what the camera shows is, in world units. It is given where an element is drawn, found with the pointer, edited in place and has its handles shown, so that a type works out its size in one way everywhere. `DrawContext.view` (2.4) has it for drawing alone. Where it is absent, no camera shows the element, and it is as large as it can be.
- **`ElementTypeView.seen`:** what an element takes of its box now. It is what is outlined when it is selected.
- **`RegionRequest.pickedOut`:** a picture of some elements by themselves (an exported selection, the small picture of a reusable) is not what a camera shows. A symbol alone would else be a hundredth of its own picture. One frame alone is what a slide of it shows, and is drawn so.
- **`hitTest` is asked within twice the tolerance** of an element's bounds. A type decides what it takes; the default is as before. A place is taken from at least eight pixels from its middle, however small it is seen: the tools ask within four.

## User behaviour (Claude's choices)

1. The library stands folded over the properties of the places that are selected: a button with the symbol they have. Open, it has a field to search in, all symbols with their names, the presentation's own images, and "From an image file …". It stays open, to try several.
2. In the panel of the place tool the same library chooses the symbol of the places that come next, for as long as the presentation is open. It shuts once one is chosen, so that the map is seen.
3. A symbol is found by its name and by other words for it ("sword", "castle", "anchor"), in the program's language. Enter takes the first.
4. The colour is offered in quick mode, the other colour ("Line and details") in advanced mode, as before. An image has no colour field.
5. "Keep its size on the screen" and "Height on the screen", in per cent, are in advanced mode. It is off for new places.
6. The names of places that keep their size keep theirs too. There is no choice of only one of them.
7. A town of the map that is made a place of its own looks as it did, a capital as a ring, and does not get one of the new symbols by itself.

## Measured

On one laptop that others used heavily at the same time (a load of about 41 on 16 processors), 2026-12-27, the development build, no window: a frame with 100 places of one symbol, without names, 1 280 by 720; milliseconds, the least / the median / 95 of 100 frames under.

| Symbol              | Chromium          | Firefox     |
| ------------------- | ----------------- | ----------- |
| Dot                 | 5.0 / 8.7 / 15.1  | 4 / 7 / 26  |
| Town                | 4.9 / 8.8 / 15.8  | 4 / 7 / 14  |
| Battle, the dearest | 7.9 / 13.0 / 21.8 | 8 / 12 / 33 |
| Harbour             | 7.1 / 12.4 / 21.1 | 6 / 10 / 22 |
| Monastery           | 5.6 / 11.2 / 19.5 | 5 / 9 / 20  |

So the dearest symbol takes about 0.04 ms more to draw than a dot. The same picture of the symbols was drawn in Firefox and in WebKit to within 0.2 % of the pixels (`tests/e2e/map-symbols.spec.ts`).

## Known limitations

- In a window of another shape than the slides, the camera shows more than the slide. A symbol that keeps its size is then as large on the screen as it should be, and a little larger on the map than in the exported picture.
- What lines itself up with others, what a rubber band or the rulers take, and where a line fastened to a place ([0063](0063-lines-fastened-to-elements.md)) ends, go by the whole box, also where the place is seen smaller. Close up there is then a gap between an arrow and the symbol it points to.
- An image as a symbol has no line round it, and is hard to see on a map of its own colours; it can be given one in the file.
- Own images are offered in the presentation that has them. To another they come with a copy or a reusable.
- If two users give a place images of different shapes at the same moment, it may have the one's image in the other's shape until a symbol is chosen again.
- A picture of a selected place by itself shows the symbol, and its name only as far as the picture's edge goes.
- The symbol is not said to a screen reader; the name is.

## Alternatives considered

- **A size in pixels:** then a symbol is a quarter as large in a picture for a 4K screen as on the screen it was made on.
- **Working `hold` out from `DrawContext.view` alone:** the pointer, the handles and the text being written would each have needed another way to the same number.
- **A box that is made smaller as the camera comes nearer:** the document would change with the camera, and differ between two users who look at the same map.
- **The image's shape stored beside it,** and the box always square: every host that asks for the box (selection, snapping, lines fastened to a place) would have the wrong one.
- **Symbols as SVG files among the program's assets:** they could not have the place's colours, and would be in every file that uses them.
- **Emoji:** they look different on every system, and have colours of their own.
