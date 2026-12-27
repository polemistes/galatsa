# 0074 Inserting a map and choosing what it shows

- Status: proposed
- Date: 2026-12-26
- Code: `packages/extensions/map`: the user's commands (`commands.ts`), the two tools (`tools.ts`), the state they share with the panel (`chooser.ts`, `view-panel.ts`, `ViewPanel.svelte`), drafts (`drafts.ts` in the viewing part, `make/draft.ts`), moving about in the world (`make/look.ts`), the quick choices (`make/quick.ts`), the search (`make/search.ts`), what a map shows when its box changes (`fit.ts`), its data as an asset the editor has made (`derive.ts`), what makes maps, kept for the page (`workshop.ts`), a map in words (`text.ts`), and the work after a command (`index.ts`); in `packages/extension-api` (interface 2.5): `DerivedAsset`, `FrameFilling` (`element-editing.ts`), `frameFillers`, `fillPreview`, `fillFrame` (`element-ops.ts`), `AfterCommand`'s `edited` (`command.ts`), `ToolHandler.moveView` and `settle`, `ToolDefinition.unlisted` (`tool.ts`), `TextAbout` (`element-type.ts`); in `packages/editor`: `derived.ts`, what is laid over an element's data (`scene-source.ts`), `Editor.settled` and `settleForSave`, `EditorDocument.beforeSave`, the wait and what is shown in `export.ts`, `keepWhatIsHeld` (`app.ts`), panels over the canvas (`ui/panels.ts`, `ui/FloatingPanels.svelte`), the properties of what fills a frame (`ui/properties.ts`), the list of backgrounds (`background.ts`); in `packages/extensions/select`: the preview of a frame's sides (`tool.ts`) and no outline round a map (`frames.ts`); in `packages/player`: the text of a slide asks for more (`mirror.ts`, `player.ts`); in `apps/web`: which map data is kept (`offline/precache.ts`, `src/service-worker.ts`).
- Tests: `packages/editor/src/derived.test.ts`; `apps/web/src/maps-in-editor.test.ts` (any commands, two users, a map opened with old data, the tool); `make/look.test.ts`, `draw.test.ts` and `text.test.ts` in the map package; `apps/web/offline/precache.test.ts` and `src/service-worker.test.ts`; `tests/e2e/map-insert.spec.ts`, a map in `tests/e2e/offline.spec.ts`, `tests/e2e/webkitgtk/map_check.py`, and `map` in the app's own check (`apps/desktop/src/check.ts`).

## Context

[0073](0073-the-map-element.md) built the map element and the maker of its data, but no way for a user to have one. The plan's goal: Insert, Map, type a name, Enter, and there is a finished map, without a network; and what it shows can be changed later. A map's data takes 0.1 to 1.5 seconds to make in a worker, while commands are synchronous, so it cannot be part of the command that changes the view.

What matters most is that no work is lost by that: a save never waits for a map for long, an undo gives the picture from before at once, and opening a presentation, showing it and receiving others' changes write nothing.

Everything below is Claude's choice, unless it says otherwise.

## Decision

### A map is a frame

`galatsa.map/new` makes a frame with `clip` on and no outline, and in it, filling it, a map marked as a background (`core.background`, [0021](0021-colours-and-the-canvas-background.md)). The pointer passes over the map to the frame, so it is moved, scaled, copied and put in a path as a frame is, and what is drawn on it lies in the frame.

The map says that it fills its frame (`ElementTypeEditing.fillsFrame`, `FrameFilling`). From that:

- its properties and commands stand under the frame's when the frame is selected (since [0078](0078-layers-colours-and-disputed-areas.md) a map has a panel of its own over them);
- the background dialog does not list it;
- the selection tool's preview gives it all of the frame while a side is dragged (`fillPreview`).

**After every command** (`AfterCommand`), a map whose frame has another size than it has gets all of the frame (`fillFrame`). A corner handle scales both, so there is nothing to do: the same map, larger. For any other change, a side handle, a number in the panel, another extension's command, the projection stays and the view becomes the part of its plane that the frame now covers (`viewFilling`): everything in view keeps its place to the last decimal, and there is more or less of the world at the sides. What lies on the map stays where it is on the canvas, since the frame's own resize keeps it there ([0014](0014-stacking-and-frames.md)). Where the frame was removed and its content kept, the mark as a background is taken off: the map is an element like others.

`AfterCommand` now also gets the elements whose data or `ext` a command changed (`edited`), apart from those it moved. The map needs only that it is called; what lies on the map is moved from this ([0082](0082-places-and-pins.md)).

### Assets made from an element's data

A type lists what the program makes from an element's own data (`ElementTypeEditing.derived`): the key it is stored under, a word for what is wanted now (a map's view and shape), whether what is stored is that, and a function that makes it. `DerivedAssets` in the editor decides when:

| What happened                                                               | What it does                                                                                                                                                 |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A command, an undo or a redo here changed the element                       | Makes it, and writes it when it is done if it still is what is wanted                                                                                        |
| It came so: a file opened, another user's change, two users' changes merged | Makes it and lays it over the element's data wherever the document is drawn: the canvas, thumbnails, a presentation, exports. The document is not written to |
| The user then changes anything here, a slide's name too                     | What is laid over is written                                                                                                                                 |
| The element is changed again meanwhile, or is gone                          | What is being made is stopped. A result that comes late is kept, not written                                                                                 |
| It could not be made                                                        | Tried again after the user's next change of the element, and when the network is back                                                                        |

It looks after each transaction, in a microtask: a command, an undo and a redo are synchronous, so it is done before the next picture. All that was made is remembered while the document is open (the bytes are in the store), so an undo and a redo have it at once.

**What is written is not an undo step, and not work on the element** ([0001](0001-document-model-and-file-format.md), section 5.5): it uses the origin of `addAsset`, `ORIGIN.create`. Were it work, a map another user deleted a moment before its data was written would come back. Nothing in `packages/core/src/ydoc`, in the undo manager or in `packages/storage` is changed.

**`cut` has the shape of the box too:** `{asset, for, aspect}` (and since [0080](0080-names-on-a-map.md) the language of its names, where that is not one every map has), and so do `relief` and `heights`. 0071 had only the view's id. Two users who change the view and the frame's size at the same time can end with one's view and the other's box, and the data made for that view is then too low or too high for the box, with nothing to tell. A view says how wide it is, the box how high.

**Saving as a file** waits for what is being made for four seconds at the most (`SAVE_WAIT_MS`, a continent on a slow machine), once the user has said where, and then writes the file as the document is. The recipient's editor makes the rest. The store in the browser gets every change as before, with no wait at all. **An export** waits until it is done, with the dialog's progress and Cancel, since a map in an exported file cannot be made later. Both are tested with a maker that never answers.

### Choosing what a map shows

Two tools share one state (`Chooser`) and one panel. `galatsa.map/new-map` is in the toolbar's Insert menu; `galatsa.map/view` is in no menu (`unlisted`) and is picked by "Change the area" (`change-view`), over the selection, in the properties and in the menu of a right click.

While the view is chosen, **nothing is in the document**: a gesture shows it, and one command writes it (`set-view`, one undo step). What is held back is written, not dropped, when another tool is picked, and by the new `ToolHandler.settle`: before the presentation is saved, shown, exported or closed, and when the page is hidden or left. Only Escape and Cancel drop it.

**The world follows the hand** (`make/look.ts`). A tool may take the moves of the canvas's view (`ToolHandler.moveView`: the wheel, a trackpad, two fingers); this one does over the map. After each move the middle of the map is the projection's centre again, so north is up there and what is in the middle has its true shape. The place the pointer took hold of stays under it exactly: the centre that does it is worked out in closed form (iterated for the conformal projection). Over a pole, north would have to point down; there the map stops.

**The projection:** equal-area about the middle for all that fits in a hemisphere, else `world`. In advanced mode the user can choose one of the five, and turn the map.

**What is seen meanwhile.** For every view a draft is projected in the page from the 1:110m data (`Drafter`) and kept by the view's id for the drawing (`drafts.ts`), in the same colours by the same code. When the world has stood still for 150 ms, the worker makes a draft of 1:50m, and then the map's own data, which goes on a shelf until it is wanted (`workshop.ts`). So the map mostly is finished when the user is, and nothing moves when its data takes the draft's place. When only a side was moved, the draft lies under what was there, so that the new part is there at once and the rest stays as fine as it was.

**Finding a place** goes on in the worker, over all the names in Norwegian and English. Places with the very name come first, countries before what shares their name; then countries that begin so; then the rest as [0072](0072-the-map-data-package.md) orders them. The quick choices are found by name too, since the data has no Nordic countries and no Africa. Enter may come before the answer: it waits for it, and takes the place for what is written then.

### Panels over the canvas

`location: "floating"` was in the interface and nowhere drawn. Such a panel now stands over the canvas while its `visible` holds: at the middle of the top, or at the bottom where it would hide less of what is selected.

### Without a network

The web edition keeps the 1:50m and 1:110m levels and their names from the first visit, some 3.5 MB (9.5 with the coarse heights and forest, [0079](0079-map-topography.md), and the names in other languages, [0080](0080-names-on-a-map.md)), and the rest of the map data (`whenUsed`) from the first time a map needs it, through updates. Where the finest level is not to be had, a map is made of 1:50m, and a message says so. The app has all of it. [0081](0081-map-data-in-the-editions.md) has what became of this: the user is told before the view is taken as well, on Linux the finest level is a package of its own, and a map can get finer data later.

### In words

`ElementTypeView.text` gets the element's name (or its frame's), a way to read assets, and translations (`TextAbout`). A map says its name, the countries that take the most of it and the most important towns. The player asks again when the map's data has been read, and says nothing of the map until then.

### The measurement page

The map package now has a Svelte component, which code that Node runs must not reach (`check:workspace`), and the bench is such code. The page that measures and draws the test maps is therefore a development page of the web app, `apps/web/map.html`, as the shape gallery is.

## Measured

On one laptop that others used at the same time (load 7 to 20 on 16 processors), 2026-12-26, in the development build; Chromium / Firefox.

| What                                                   | Time                                          |
| ------------------------------------------------------ | --------------------------------------------- |
| From Enter after a place's name until the map is there | 0.2 s the first time, then 25 to 75 ms        |
| … until it has its own data: the Caucasus              | 0.9 / 0.9 s the first time, 0.3 / 0.3 s again |
| … Norway; Switzerland                                  | 1.1 / 1.0 s; 0.2 / 0.3 s                      |
| A search, there and back, for each letter (the worker) | 3 / 26 ms; the first 35 / 262 ms              |
| A draft while the world is dragged: the whole world    | 22 / 26 ms, and 6 / 12 ms to draw             |
| … Europe; the Nordic countries                         | 25 / 17 ms; 12 / 8 ms                         |

The drafts are slower than the 4 to 5 ms 0071 measured with throwaway code that drew the shapes and nothing else; here they become a cut, which the map's own drawing draws. The search was measured in Node to 9 to 27 ms in 0072.

## User behaviour (Claude's choices)

1. **Enter in the search field is the end:** the place is shown and the tool put away. A click on a place in the list shows it and leaves the tool open.
2. Picking Map in the menu puts nothing on the canvas yet. The panel says what can be done: type a place, choose a part of the world, or drag where the map is to be. A place or a part of the world makes the map in the middle of what is seen, in the frame that is there, but never in another map nor right on top of one.
3. A map drawn with a drag or a click shows the whole world until a place is chosen. Escape then leaves it so; an undo takes it away.
4. The map is one undo step, and each time its view is chosen is one more. A map made with a place is one step in all.
5. A frame is named after the first place looked up, or "Map". Another search in the same session renames it, unless the user has named it.
6. A place smaller than 250 km gets a map 250 km wide: the data is not good for less. The user can zoom in further, to a kilometre.
7. The rest of the canvas is dimmed while a view is chosen, and the panel fades while the world is moved, so that all of the map is seen.
8. The wheel does over the map what it does on the canvas by the user's setting: with a mouse it zooms, with a trackpad two fingers move the world. Outside the map the canvas moves.
9. The projection and the turn are in the panel in advanced mode only, with a sentence on what each projection is good for.
10. A frame filled by a map has no dashed outline in the editor: it looked like a border on the map.
11. While a view of less than about 290 km is chosen, the panel says that such a map can have details, once it is chosen ([0089](0089-details-for-a-map.md)).
12. A map made without a network keeps its coarser lines until its view is changed again, or until the user asks for finer data in its panel ([0081](0081-map-data-in-the-editions.md)).

## Known limitations

- Changing from equal-area to `world` when zooming out past a hemisphere is a jump: two projections of the same place look different.
- After a side has been moved, the projection's centre is no longer in the middle. The first move in the tool puts it there again, and a map of a continent then bends a little.
- A map without a frame (its frame was removed) is an element like others: its side handles change its size and shape but not which side gets more of the world.
- A map whose data is damaged or gone from the file is not made again by itself, since what is stored is for what it shows. Changing the view does.
- While the pointer holds the world still, the draft stays at 1:110m. It gets finer when the pointer lets go.
- Undo and the commands that change the document are off while a view is chosen and not written yet.
- The data of every view that was stopped at and written stays in the browser's store until the presentation is deleted there, as image files that are taken out do. It is not in the file.
- Drafts drawn while the world is moved have no towns, roads or names; the finer ones, once it stands still, have ([0080](0080-names-on-a-map.md)).
- A file saved while a map was being made, and opened in a player and not in the editor, shows what there was: the map as it was before, or sea.
- The iPad's keyboard is not opened when the panel opens; the user taps the field.

## Alternatives considered

- **A map as an element of its own, without a frame:** everything a frame has, a place for other elements that move with it, clipping, stops, would have to be made again.
- **The view written to the document while it is moved,** in one undo step at the end: every other user, and the store, would get every step.
- **Choosing a place writes at once, and Enter does nothing more:** each look at a place would be an undo step.
- **An origin of its own for what is written here:** a change in `core/ydoc` for a name; what `ORIGIN.create` stands for there, neither work nor undoable, is what is needed.
- **Making the data in the command, with a wait:** commands are synchronous, and a map would hold the program.
- **Marking in the document that a map's data is old:** the view's id in `cut` says it already.
