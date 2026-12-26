# 0018 The path panel and the side panels

- Status: proposed
- Date: 2026-11-30
- Code: `PanelDefinition.side`, `PresentationRequest.notes`, `ThumbnailService` and `EditorServices.thumbnails` in `packages/extension-api`; `Thumbnails` in `packages/renderer/src/thumbnails.ts`; `editorThumbnails` (`packages/editor/src/thumbnails.ts`), `Editor.thumbnails`, `EditorApp.setStageInsets` with `right`, the panel settings in `packages/editor/src/user-settings.ts`, and `EditorUi.svelte`, `Panels.svelte`, `panels.ts`, `Splitter.svelte`, `Toolbar.svelte` and `toolbar.ts` in `packages/editor/src/ui`; `PlayerOptions.notes` in `packages/player`; `RoutesPanel.svelte`, `StopPanel.svelte`, `Thumbnail.svelte`, `panel-model.ts`, `format.ts`, `run-command.ts`, the commands `present-with-notes` and `set-screen-format`, and the cache of the route line in `packages/extensions/routes`; `tests/e2e/routes.spec.ts`, `tests/e2e/shell.spec.ts`, `tests/e2e/presentation.spec.ts`

## Context

The routes panel ([0013](0013-routes-and-stops.md)) lay over the canvas at its right, opened with `Shift+R`, and listed the slides of a path by name only, with arrow buttons to move them. The properties panel stood at the left ([0016](0016-toolbar-and-properties.md)). The users asked for thumbnails of the slides as wide as the panel, for dragging slides up and down, and for panels they can make wider and narrower. It was decided to make the path panel and the strip of thumbnails one panel at the left, with the chosen slide's properties in the properties panel at the right, and to make the shape of the screen a setting of the presentation, the screen format, 16:9 by default, which the thumbnails (and later the editing of a path on the canvas) follow.

## What this replaces

- [0013](0013-routes-and-stops.md), "What the editor shows": the panel over the canvas, closed at start, with the chosen slide's fields under the list, "Stopp som finnes" as a list to pick from, and ↑ and ↓ buttons. The panel's "Presenter" button is gone ([0015](0015-presentation.md)): presenting is the toolbar's.
- [0016](0016-toolbar-and-properties.md), "Layout": the properties panel as a column at the left, 16 rem wide; custom panels over the canvas at its right; the toolbar's buttons for the routes panel and for presenting.

## Decision

### Two columns beside the canvas

The toolbar stays across the top. Under it, the **start column** (the left in a left-to-right language) holds the side panels that ask for it, the path panel; the **end column** holds the properties and, under them, the other side panels. The canvas lies between them, under neither (`EditorApp.setStageInsets` takes `right` too). The zoom controls, the document's bar, the editor's notice and the context menu follow the canvas's edges (`--galatsa-stage-right`).

- **Widths.** Each column is dragged wider or narrower at its edge towards the canvas, between 200 and 560 CSS pixels and at most 40 % of the window; together they always leave the canvas at least 320 pixels or 30 % of the window, so on a narrow window both are made narrower in proportion, below 200 if need be. The edge is an ARIA separator reached with Tab: the arrow keys change the width by 16 pixels (64 with Shift), Home and End give the narrowest and the widest. The edge works on the width the user wants: a drag or a key changes it from where it is, never from the narrower width a narrow window shows, and a press without a move (a click) changes nothing. The width is kept in the user's settings ([0017](0017-navigation-and-user-settings.md)) when the drag ends, not on every move: `panels.startWidth` (default 280) and `panels.endWidth` (default 272).
- **Folding.** The start column's panels are opened and closed with the panel service. A closed one is folded to a narrow edge with a button that unfolds it ("Show the panel: Paths"); `Shift+R` (`toggle-panel`) folds and unfolds the path panel, as it opened and closed it before. The folded panels are kept in the user's settings (`panels.folded`, a list of panel ids); a panel not listed is open, so the path panel is there at the first start. Panels of extensions this editor does not have keep their entry.

### Where a panel stands: `side`

`PanelDefinition` gets an optional `side`:

- `"start"`: in the start column, shown while open and folded while closed.
- `"end"`: in the end column under the properties, shown whenever `visible` holds, like the properties themselves, without being opened.

Since 2.5, a panel with `location: "floating"` stands over the canvas while it is visible ([0074](0074-inserting-a-map.md)).

- none: in the end column while open, as before (the frame's rename panel).

Additive. The panels re-read what they show on every change of the editor except the camera and the cursor, and on every update of the document: a pan no longer draws them again.

### The path panel

At the top: the path shown, a list to choose another, its name, "New path" and "Delete path". Under it, the slides of the path in order, numbered, each a **thumbnail** as wide as the panel in the presentation's screen format with the slide's name under it (its own, else the name of the frame it follows, else "Slide N"). At the bottom: "+ Slide from the visible area", "+ Slides from selected frames" while frames are selected, the screen format, and "Slides not in the path (N)", folded, with "Add" for each (a slide of another path is then shared, [0013](0013-routes-and-stops.md)). The row at the bottom has room for the button that starts editing the path on the canvas, which comes later.

- **A click** chooses the slide and flies there, as before.
- **A drag** up or down (5 pixels before it starts) moves the slide: a line shows where it lands, the list scrolls near its ends (frame by frame, also while the pointer stands still there), and letting go runs `move-visit` once, one undo step; the gaps on either side of the slide leave it where it is (no step). Where it lands is worked out from the list as it is when it is let go, so another user's change during the drag does not shift it. Escape ends a drag without moving anything. A finger drags by the slide's number (its grip, `touch-action: none`); elsewhere a finger scrolls the list.
- **The cross** by the pointer (on hover or keyboard focus; always shown on a touch screen) takes the slide out of the path (`remove-visit`). The slide is not deleted, so the warning before deleting a slide that paths use ([0013](0013-routes-and-stops.md)) does not apply.
- **The keyboard.** The list is one stop in the Tab order (a roving tab index): ↑ and ↓, Home and End go between the slides, Enter chooses one, Alt+↑ and Alt+↓ move it, Delete and Backspace take it out of the path. Moving a slide keeps the keyboard on it, so it can be moved again, and Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y undo and redo from the list; Escape gives the canvas the keyboard. The other actions give the canvas the keyboard back, as in [0013](0013-routes-and-stops.md), so Ctrl+Z works at once.

**Since [0024](0024-one-at-a-time-overview-and-zoom.md)** the elements a slide shows one at a time are listed under it, indented, in order: a drag or Alt and an arrow moves one, the cross or Delete shows it with the slide again, and the arrow keys go through the slides and their lists. The notes of a presentation show their pictures with the same `Thumbnails`.

### The chosen slide in the properties column

The routes extension contributes a second panel, `galatsa.routes/slide`, with `side: "end"`: under the properties of the selection, the chosen slide's number and name, what it follows (a frame by name, or a fixed area), how many paths use it, "Go to slide", "Use the visible area", "Separate slide for this path" (when it is visited more than once), the speed into it ([0015](0015-presentation.md)), what it shows and hides on arrival for the selected elements, its notes, and "Delete slide" with the warning when paths use it ([0013](0013-routes-and-stops.md)). Nothing is shown while no slide is chosen. The element's fields come first, since showing and hiding acts on the selection.

### Thumbnails

`Thumbnails` (renderer) draws pictures of regions with `renderRegion`, for the path panel and later for the presenter's notes:

- **A renderer of its own** over the document as it is: a scene of the live resolver without the preview of a gesture, and a layer that reads a hidden element and everything inside it as gone, so a thumbnail shows what the slide shows in the presentation, with what is hidden there left out ([0001](0001-document-model-and-file-format.md) section 6.4). The editor's renderer and what is on screen are not touched.
- **Only what is shown.** A thumbnail is drawn while its box is in or within 200 pixels of the visible part of the panel's list (an `IntersectionObserver` whose root is the list), so the next ones are ready before they are scrolled in.
- **When the page is idle.** One picture per idle period (`requestIdleCallback`, or a short slice after a timer where there is none), and only when the idle time left is at least a running estimate of the drawing time; a picture that waited 0.7 s is drawn anyway, unless the owner says it is busy (`busy`: the notes of a presentation while the camera flies, [0024](0024-one-at-a-time-overview-and-zoom.md)), when it waits until it is not. After a change of the elements every picture is out of date; drawing starts 150 ms after the last change, so a run of changes (typing) is drawn once.
- **Only what changed.** A picture is drawn again when the elements changed or its request (region, hidden elements, size) is another, or when an image it lacked arrives (`renderRegion` tells whether every image was drawn, `lastRegionComplete`; a decoded image draws only those pictures again); each request is read again after every update of the document (a slide's frame moved, its path changed) and compared.
- **As a URL.** The picture is encoded as PNG and handed over as an object URL, which any page of the origin can show (the notes are another window); the URL is let go when the next comes.
- **Sizes.** The width in pixels is the box's width rounded up to 40 CSS pixels, times the device pixel ratio, at most 640, so dragging the panel wider draws the thumbnails again only now and then.

The editor offers it as `EditorServices.thumbnails` (`watch(read, deliver)`), made when the first picture is asked for; tests' services never deliver. The route line on the canvas is worked out once per change of the document or of the choice, not in every frame.

### The screen format

A setting of the document, `galatsa.routes.screenFormat`: `"16:9"` (the default, also for a value the program does not know), `"16:10"` or `"4:3"`, changed in the path panel with `set-screen-format`, one undo step (none for the format it has). The thumbnails have its shape and show what a screen of that shape shows of the slide: the region fitted in and centred, with the canvas around it where the shapes differ.

### Presenting

The toolbar ends with a **Present** button, larger and coloured, with a menu beside it. The commands in the toolbar group `present` are not buttons of their own: the first is what the button does, and all of them are its menu, with their shortcuts: "Present from the start" (`F5`), "Present from the chosen slide" (`Shift+F5`) and "Present with the notes window" (`present-with-notes`, the path shown from its first slide). The menu opens with a click or ↓, goes round with the arrows, and closes with Escape, Tab or a press outside it.

**With the notes window**, the request carries `notes: true` and the player opens the notes window first and asks for full screen after it, since a new window takes the browser out of full screen ([0015](0015-presentation.md)). Where the browser refuses full screen because opening the window used up the click's permission, the presentation fills the window and shows its button back to full screen (F).

### Changes outside the editor and the extension

- **`@galatsa/extension-api`**: `PanelDefinition.side`, `PresentationRequest.notes`, and the thumbnail service (`ThumbnailService`, `ThumbnailRequest`, `ThumbnailWatch`, `EditorServices.thumbnails`). All additive; the interface's minor version is raised when this is merged.
- **`@galatsa/renderer`**: `Thumbnails`, `browserThumbnailScheduler`, `CanvasRenderer.lastRegionComplete`.
- **The toolbar over the selection** ([0019](0019-around-the-selection.md)) works out what it holds (its colour and buttons, which ask the commands) apart from where it stands: a pan or a zoom only moves it. Whether to the front or to the back would change anything is answered in time linear in the selection (each container's slots read once). With 500 elements of the sample scene selected, a pan of 60 moves took 24 s in Chromium and 36 s in Firefox before, and about 3 s after.
- **The canvas's context menu** keeps within the canvas's right edge too. **"Open another presentation?"** is a modal `<dialog>`, as the settings are, and a file chooser or a reading that fails is told. **The properties panel** drops a colour being dragged when its field or the selection changes, the picker closes without a choice or it loses the focus (`ColorDrag`), and says when what is selected has no fields or more than 500 are selected.
- **The canvas's top** follows the toolbar's height with the next frame: the toolbar wraps on a narrow window, and moving the canvas while the browser reports sizes was a ResizeObserver loop.
- **`@galatsa/player`**: `PlayerOptions.notes`.

## User behaviour (Claude's choices)

These were decided by Claude, not by the users, and can be changed when the users have tried them:

1. The columns are 200 to 560 pixels wide and at most 40 % of the window, and leave the canvas at least 320 pixels or 30 % of the window; 280 and 272 at the start.
2. The path panel is open at the first start; `Shift+R` folds it to a narrow edge rather than hiding it.
3. The element's fields come before the chosen slide's in the properties column.
4. The cross takes a slide out of the path without asking; Delete on a slide in the list does the same.
5. Alt+↑ and Alt+↓ move a slide, and keep the keyboard on it. A finger drags a slide by its number. Unfolded with the keyboard, the path panel takes the keyboard (its first button); unfolded with a click, the canvas keeps it.
6. "+ Slides from selected frames" is shown only while frames are selected.
7. The slides not in the path are listed by name, without thumbnails, folded.
8. The screen format is chosen at the bottom of the path panel.
9. The Present button starts from the start (`F5`); the menu has the three ways. "With the notes window" starts from the start.
10. The thumbnails are drawn 150 ms after the last change at the earliest.

## Known limitations

- Thumbnails are drawn on the page's main thread; a picture of a slide that shows thousands of elements takes as long as drawing them (a few milliseconds in the sample scene), in idle time.
- Every change of an element makes every shown thumbnail out of date, also those that do not show it; they are drawn again one by one in idle time.
- The renderer of the thumbnails keeps its own scene tree and image cache beside the editor's.
- A thumbnail that is let go and shown again (scrolled away and back) is drawn again.
- In Chromium, opening the notes window uses the click's permission, so full screen is refused and the button back to full screen is shown; one more key press (F) or click is needed.
- The start column is at the left also for a right-to-left language.

## Tests

- `packages/renderer/src/thumbnails.test.ts`: the region drawn when idle and handed over as a URL; a hidden frame left out with what is inside it; nothing drawn while not shown; drawn again 150 ms after a change, not for the same request; idle time too short waits; a request of nothing told once, and the URL let go when disposed; one picture per idle period.
- `packages/extensions/routes/src/panel.test.ts`: slides numbered and named; slides not in the path, and adding one shares it; where a dragged slide lands, and the move as one undo step that undo takes back; thumbnail sizes; the thumbnail's request with what is hidden at its step; the screen format as one undo step, none for the same, and a format not offered refused; the three ways to present in the toolbar group, and the notes window asked for; where the two panels stand; `Shift+R` folding and unfolding.
- `packages/editor/src/ui/panels.test.ts`: the start column's panels open or folded; the end column's shown when visible, and one without a side while open; the folded panels applied and remembered.
- `packages/editor/src/ui/toolbar.test.ts`: the present group as the Present button and its menu, not as buttons of their own.
- `tests/e2e/routes.spec.ts`: see the file's heading, among others a thumbnail drawn again within a second of a change, a drag in the list as one undo step, the keyboard in the list, and the widths and the folded panel kept after a reload.
- `tests/e2e/shell.spec.ts` and `tests/e2e/presentation.spec.ts`: the Present button and its menu, with the notes window.
