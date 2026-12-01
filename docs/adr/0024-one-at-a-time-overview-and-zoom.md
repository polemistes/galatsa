# 0024 Presenting: elements one at a time, the overview and zoom, and pictures in the notes

- Status: proposed
- Date: 2026-11-30
- Code: `Stop.builds`, `BuildStep`, `stopBuilds`, `buildsAt` and `hiddenAt` with the number of builds shown in `packages/core/src/model` (`types.ts`, `route.ts`, `grammar.ts`, `purge.ts`), `setBuild` and `removeBuild` in `packages/core/src/ydoc/ops.ts`, and the builds in paste and tidy up (`document-ops.ts`); `Playback.fadeTo`, `Leg.then` and `BUILD_FADE` in `packages/player/src/playback.ts`; `Presentation.overview`, `zoomTo`, `shown` and `screen`, `PresentationState.built`, `detour` and `upcoming`, and `Step.builds` in `packages/player/src/presentation.ts` and `model.ts`; `Clicks`, `DOUBLE_CLICK_MS` and `DOUBLE_CLICK_SLOP` in `packages/player/src/clicks.ts`; the key O, the Overview button and the notes' pictures in `packages/player/src/player.ts`, `keys.ts` and `notes.ts` (`notesPictures`, `upcomingText`); the commands `show-one-at-a-time`, `move-build` and `remove-build`, `slideHolding`, `listedBuilds`, `buildsOf` and the slide's list in `RoutesPanel.svelte`, in `packages/extensions/routes`; `ThumbnailOptions.busy` in `packages/renderer/src/thumbnails.ts`; `SelectionButton.pressed`, `ContextMenu.svelte` and the icon `one-at-a-time` in `packages/editor/src/ui`, and `MenuEntry.checked` in `packages/editor/src/context-menu.ts`; `scripts/lib/viewer-bundle.test.ts`; `tests/e2e/presentation.spec.ts`, `tests/e2e/routes.spec.ts`, `tests/e2e/webkitgtk/presentation_check.py`

## Context

After trying the program, the users asked for four things in a presentation:

- **One element at a time.** "Select elements in a slide and 'Show one at a time'. Each press of 'next' fades in the next element before the path goes on. The order is the one they were clicked in. It is shown as indented points under the slide in the strip and can be dragged."
- **Buttons on the screen.** Previous and next at the bottom, and "Overview", which shows all the content as a detour from the path; Backspace goes back to the slide.
- **Zoom to an element.** A double click on a frame or an element zooms there as a detour from the path. A single click still means "next".
- **The notes window** shows a picture of the current and the next slide, not only the name of the next.

A double click and a single click that both mean something need a rule, since the first click reaches the program before anybody knows whether a second follows. The users decided: the program has its own, sensible limit for a double click, and a single click of the mouse becomes "next" when the limit has passed, so that a double click never goes on in the path. The number, 0.3 seconds, is Claude's and is to be tried.

Presentation mode ([0015](0015-presentation.md)) had one state per stop, and its criterion stands: no input, at any time, may make the picture jump or lock the presentation.

## Decision

### Builds: what a slide shows one at a time (the document model)

A stop gets `builds`: a map from element id to `{order, ext?}`, the elements it shows by itself, played in the order of their keys ([0001](0001-document-model-and-file-format.md), sections 6.1 and 6.4). The name in the code is _build_ (a stop is built up); "step" already means a visit of a route. In the interface they have no noun: the command is "Show one at a time", and the list is "Shown one at a time".

- **A map with order keys**, as the visits of a route are, not a list: two users who each add an element both keep theirs, and two who move the same one get it once. `setBuild(doc, stop, element, { index })` adds an element at a place among the others, or moves one that is there; `removeBuild` takes one out.
- **A build is an entrance.** Along a route it counts as a change "show" after the stop's changes on arrival: an element whose first mention in the route is a build is hidden from the start of the route, as one that a stop shows on arrival is, and stays shown after it has been shown. So the slides before it do not show it either, and the thumbnails in the path panel, which show what the presentation shows, show a slide with all its own builds and without those of later slides.
- **An element is played once**: where the route first shows it (`buildsAt` gives the builds whose elements are still hidden when the route arrives). A stop visited twice plays its builds the first time; an element in the lists of two stops is played at the first.
- **An element that is deleted falls out**: its build is not played and not listed, and is kept until tidy up deletes the element for good, so an undo of the deletion brings it back at its place.
- `hiddenAt(doc, route, position, built)` gives what is hidden with the first `built` builds of the position shown; without `built`, all of them. That default is what a jump shows, what the route leaves a stop with, and what every earlier caller meant.

Showing and hiding on arrival stays as it is; builds come in addition.

### The state of a presentation: a stop and a number

The presentation is at a step of the route **with a number of its builds shown** (`PresentationState.built`, of `steps[position].builds`). The table of [0015](0015-presentation.md) becomes:

| Input         | At a stop, or moving                                                                                                      | Roaming                                                                                        |
| ------------- | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| next          | The next build of the stop; when all are shown, the next stop, with none of its builds. After the last: nothing.          | On from the stop shown last: its next build (the camera goes back there), else the stop after. |
| previous      | The build shown last is taken away; when none is shown, the stop before, with all its builds. At the very start: nothing. | Back to the stop shown last, as it was left.                                                   |
| go to step N  | That stop with all its builds. The stop shown, or headed for: what is left of its builds.                                 | The same.                                                                                      |
| another route | At a stop both visit: that stop with all its builds. Otherwise the new route's first stop, with none.                     | The same.                                                                                      |
| the overview  | The camera flies out to all the content: a detour (below).                                                                | The same; while the overview is shown: back to the stop.                                       |
| zoom to       | The camera flies to the element: a detour.                                                                                | The same.                                                                                      |

- **Forwards a stop begins with none of its builds; from behind or by a jump it has all** (Claude's choice): going back from the next slide shows the slide as it was left, and "previous" then takes the builds away one at a time. A presentation started at a stop begins as the route arrives there: with none.
- **A jump gives the same picture as walking there** and through the stop: the picture at rest is a function of the route, the step and the number of builds shown, whatever came before. A test walks, jumps, leaves and returns at random and compares.
- **The position counts stops, not builds**: "3 of 12" does not change while a stop's elements come.
- **The document changing under it**: the presentation stays at the same visit; a stop with all its builds shown keeps all (also new ones), otherwise no more than there now are.

### How a build appears: a fade at rest

At a stop, a build fades in over `BUILD_FADE`, 300 ms (times the viewer's `durationScale`), and out again the same way. With reduced motion it is shown at once.

The picture during the fade is a cross-fade of **one view with two states of what is hidden**: `{kind: "blend", from: {view, hidden: before}, to: {view, hidden: after}, mix}`. The stage draws it as it draws every cross-fade ([0015](0015-presentation.md)): a still picture of one over the canvas with the other, so the fade costs two drawings and then only an opacity. It lives in `Playback` beside the motion (`fadeTo`), not as a transition, because a transition is told apart by its two views and these are the same view.

No input makes the picture jump:

- **Asked for again before it has ended**, the fade turns back from where it is when the new state is the one it came from (the mix moves at a constant rate, so the two pictures only change places), and otherwise goes on to the new state when it has ended. Many quick presses give at most the fade that runs and one more, with everything that was asked for.
- **A transition asked for while a fade runs starts when it has ended** (at most 0.3 s later, at the moment it ends, not when it is noticed). The press counts at once: the state, the position shown and the notes follow it. This is what a cross-fade that is broken off already does: it settles before the next transition starts. If the presenter takes the camera meanwhile, the transition is not started and the route is paused where it was.
- **The presenter's hand does not wait**: a pan or a zoom during a fade moves both pictures at once.
- **A build asked for on the way to a stop** leaves the motion and what it arrives at alone, and fades in when the camera is there (`Leg.then`). So two quick presses at the end of a slide fly to the next and then show its first element, and a press on the way cannot change a picture that is already half on screen in a cross-fade.
- **After roaming**, "next" flies back to the stop as it was left, and the next build fades in there.
- **A document that changes elsewhere, or a screen that changes size, during a fade** leaves it running (the stop is shown again where it now is, with the same fade). What the change shows or hides differently elsewhere is changed at once in both pictures of the fade, as a change at rest is; only a change of an element that is fading (taken out of the list while it fades out, say) shows that element as it now is at once (Claude's choice).

Three things found by the test with random input, all older than the builds but reachable only now, were corrected in `Playback`: a view on screen keeps what it shows when a goal with the same view is chosen (a detour to a stop's own frame, then a jump to that stop: the stop's state comes when the camera has arrived, not at the press); a detour that is on its way when the route changes arrives with what the new route hides, not with what the old one hid; and where a cross-fade that was broken off comes to rest and the camera flies on (a detour asked for near the end of a stop's cross-fade, and at once the way back), the view it came to rest at goes on with what it showed in the cross-fade, not with what the stop shown last hides (the flight's first view is computed and only a hair from it, so it was not known as that view).

### Detours: the overview and the zoom

A detour takes the camera off the route to show something else, with a flight (a cross-fade with reduced motion). It is **roaming with a flight to begin it** (`PresentationState.detour` tells which, until the presenter moves the camera): the route is paused at the stop shown last, what that stop shows and hides stays, Backspace (or "previous") goes back to the stop as it was left, and "next" goes on from it. In the middle of a transition it is taken as every other input is: the motion is broken off and the flight follows from where it comes to rest. A screen that changes size while the camera is on its way fits the detour to the new size.

- **The overview** (`Presentation.overview`; the key O and a button "Overview" in the bar): all the content of the canvas with 5 % around it, as an overview slide shows it ([0020](0020-editing-the-path-on-the-canvas.md)). Asked for again while it is shown, it goes back to the stop (Claude's choice: O is then one key out and back; Backspace works too). On an empty canvas nothing happens.
- **The zoom** (`Presentation.zoomTo(element)`): the element as a slide that follows it shows it, a frame without a margin and another element with 10 % around it. The player finds the element under a double click with the renderer's hit test: the topmost element there, or the frame whose background it is; what a stop hides is not there to be hit, an image used as a background is passed over, and on empty canvas nothing happens.

### A click, and a double click that never goes on

Two clicks of the mouse no more than `DOUBLE_CLICK_MS` (300 ms) apart, measured from one release to the next, and no more than `DOUBLE_CLICK_SLOP` (8 CSS pixels) apart, are a double click: it zooms, and neither of the two clicks goes on in the route. A single click goes on when that time has passed without a second one. The limit is the program's own because a page cannot read the system's, which is often half a second and long to wait.

Keys, clickers and touch do not wait: a key or a tap goes on at once (so a double tap is two taps; touch zooms with two fingers). A second click that comes too late, or elsewhere, is a new single click, and the first goes on.

So that a double click never goes on, whatever comes around it (`Clicks`, Claude's choices):

- **A click in the limit after a double click belongs to it**, and does nothing: a triple click zooms once and does not go on. The limit counts from the last of them, so quick clicks at one place go on only once they stop for 0.3 s.
- **A click that lifts the black screen does only that**, and a second click in the limit (a double click on the black screen) does nothing: it neither goes on nor zooms. The audience has seen nothing yet, and the presenter cannot see what a zoom would go to.
- **Any other input carries out a waiting click first**: a key, a button in the bar or in the notes, the wheel, a drag or two fingers. The click goes on at once and the other input follows, so the inputs are carried out in the order they were given, none is lost (a click and a quick PageDown go on twice, as two keys do), and a click never takes the camera back after a drag or lifts a black screen made after it. Dropping the waiting click instead would lose a press the presenter made.

### The bar

The bar keeps previous and next, and gets **Overview** after "Back to the slide"; it shows as pressed while the overview is shown. Previous is greyed out only at the very start (the first stop with none of its builds), and next only at the end. The bar may use the whole width of the screen, so that it stays one row.

### The notes: pictures of now and next

The notes show two pictures in the shape of the audience's screen: **the stop the presentation is at** (or is on its way to), with the builds that are shown, and **what the next press shows**: the same stop with one more element, or the next stop as it begins (Claude's choice, see below). Under them: "Shown now: 1 of 3 elements" where the stop has builds, and "Next: element 2 of 3 on this slide" or "Next: (name)".

They are drawn by the renderer's `Thumbnails` ([0018](0018-path-panel-and-side-panels.md)), the same drawing as the path panel's thumbnails: the player makes one while the notes are open, over the scene it presents, tells it of the document's changes, and asks for the two regions with what is hidden there (`notesPictures`, 480 pixels wide). The pictures are asked for again only when what they show is another, are drawn when the page is idle and never while the camera flies or an element fades in (`ThumbnailOptions.busy`: they wait, also past the longest wait for idle time, until the picture on the audience's screen rests), and are handed over as URLs the notes window can show. Measured in Chromium on the sample scene of 2,000 elements, a picture took 2 to 14 ms to draw, and before this every one was drawn in the middle of the flight that the press started; now none is. So a player of a file has them too, and the editor is not involved.

### In the editor: "Show one at a time"

- **The command** `galatsa.routes/show-one-at-a-time` (`{ stop?, ids?, on? }`), in the toolbar over the selection and in the selection's context menu ([0019](0019-around-the-selection.md)): the selected elements are put last in the list of the slide they are in, in the order they were selected. Run on elements that all are in the list already, it takes them out; the button shows as pressed then. One undo step, and none when nothing changes.
- **Which slide** (`slideHolding`): of the path shown, the slide that shows the least of the canvas (its area in the screen format) among those that hold all the elements, failing that among those that touch all of them; where several show as much, the chosen slide, else the first in the path. A slide that follows one of the elements is not it (a frame is not shown by itself on its own slide, but on a slide around it, an overview say). Without such a slide the command is refused. Elements that a slide of the path all has in its list already are that slide's, so the button is pressed for them and takes them out where they are. The slide becomes the chosen one, so the path panel shows where the elements went.
- **The list** in the path panel: under the slide, indented and numbered, each element by its name, else the beginning of its text, else what kind of element it is. A drag moves an element within the list (`move-build`, one undo step, none where it stays; Escape ends the drag); the cross shows it with the slide again (`remove-build`); a click chooses the slide and selects the element on the canvas.
- **The keyboard**: the arrows go through the slides and their lists in the order they are shown; in a list, Alt and an arrow moves the element and keeps the keyboard on it, Delete takes it out and gives the canvas the keyboard (so Ctrl+Z brings it back), Ctrl+Z and Ctrl+Y work from the list, Escape gives the canvas the keyboard.
- A copy of a slide for one path ([0013](0013-routes-and-stops.md)) keeps its list.

The toolbar over the selection shows a button as pressed when its command has `active` and that holds (`SelectionButton.pressed`), and the selection's context menu shows such an entry with a check mark (`MenuEntry.checked`, a menu item checkbox); nothing is added to the extension interface for this.

## User behaviour (Claude's choices)

These were decided by Claude, not by the users, and can be changed when the users have tried them:

1. A stop come to from behind or by a jump shows all its elements; "previous" then takes them away one at a time. Home, End, a number and Enter, and the list are jumps.
2. A presentation that starts at a slide ("Present from the chosen slide" too) starts it with none of its elements shown.
3. An element shown one at a time is hidden from the start of the path until its slide shows it, also on earlier slides that have it in sight, and stays shown afterwards. It is played once: at the first slide of the path that has it in its list.
4. The fade is 0.3 s, at a constant rate, in and out.
5. A second press during a fade is shown when the fade has ended, and "next" to the next slide waits for the fade (at most 0.3 s).
6. Presses on the way to a slide fade its elements in when the camera is there, together if several.
7. From roaming, "next" goes back to the slide to show its next element.
8. O again while the overview is shown goes back to the slide. The overview's area is all the content; what the slide shown last hides stays hidden out there.
9. A double click zooms to the topmost element under the pointer, or to the frame whose background it is on; nothing on empty canvas. Two clicks are a double click within 0.3 s and 8 pixels. Touch has no double tap. A third click in the limit belongs to the double click; a double click on the black screen only lifts it; other input carries out a waiting click first.
10. The notes' second picture is what the next press shows (the next element on the same slide), not always the next slide.
11. "Show one at a time" is for the slide that shows the least around the elements, not for the chosen slide when another shows less; pressed again for elements that all are in the list, it takes them out.
12. New elements come last in the slide's list; the list names an unnamed element by its text or its kind.
13. In the bar, "Overview" stands after "Back to the slide".

## Known limitations

- **No way to choose the slide in the interface** when a smaller slide holds the elements: the command takes `stop`, but no control gives it.
- **An element in the lists of two slides** is listed under both and played at the first; the list does not say so.
- **The list shows a slide's own elements**, also where the path does not play them at that visit (shown by an earlier slide).
- **Elements asked for on the way appear together** when the camera arrives, not one after another.
- **The fade's rate is constant**, so it starts and ends without easing; turning back is exact because of it.
- **A transition waits for a fade**, at most 0.3 s; the camera does not leave while an element is still coming.
- **The double click's limit is fixed** (a constant of the player), not a setting.
- **The notes' pictures have a renderer of their own**, with its own image cache, beside the stage's (and the editor's, when it presents).
- **The pictures in the notes are 480 pixels wide** whatever the size of the notes window.
- **The overview's area counts what the route hides**: an element that is hidden still makes the overview wider, and its place is empty.
- **The player's bundles grew** (see `scripts/lib/viewer-bundle.test.ts`): the core from 175 kB to 190 kB, the whole player from 363 kB to 394 kB, and the bundle without the player, which carries the path panel's texts, to 99.8 kB of its 100 kB limit.

## Tests

- `packages/core/src/ydoc/builds.test.ts`: the order kept through adding, moving and taking out; hints kept on a move; two users' changes merged; one undo step each; the same after writing and reading; a missing key and a wrong entry; a copy that keeps the builds of copied elements; tidy up; along a route: hidden until shown, one at a time, once; with showing and hiding on arrival.
- `packages/player/src/presentation.test.ts`: "elements shown one at a time" (none at first and one for each press, in the list's order; previous, and all from behind; a jump the same as walking; presses on the way, with the flight frame by frame as without them; a fade turned back and one asked for during another; the next stop after the fade, and the camera taken meanwhile; reduced motion; after roaming; an element that is gone or shown already; the document changing; a fade through a change elsewhere and a new screen size, also one that changes what is hidden elsewhere, and a change of the fading element itself; another route) and "detours" (the overview and back; again, and after the presenter moved the camera; the zoom to a frame, an element and one deep in a far frame; in the middle of a transition; a new screen size on the way; without stops and on an empty canvas).
- **Random input in the middle of transitions** (same file, [0015](0015-presentation.md)) now runs on a document whose stops have builds, with the overview and the zoom among the inputs: no picture may differ from the one before by more than a transition (or a fade) can change it in 5 ms, and no input but the presenter's hand may change the picture at the moment it is pressed. Between presses nothing appears or disappears without a fade, at rest or in mid-flight, except where a transition arrives or a broken-off one comes to rest at a view it was going to; where a cross-fade ends and the camera goes on, the view goes on with what it showed. At a press what is hidden may change at once in three cases only: another route that visits the stop shown (at it, or roaming from it), a build with reduced motion at the stop (only elements that stop shows one at a time), and a stop the camera is at already. What is hidden is compared element by element as well as by the light it moves, so a small element counts. A third of the waits are shorter than a fade, so presses come during one. Run once with 1000 seeds (and earlier, with the looser checks, 6000); 60 are kept (`GALATSA_PLAYER_SEEDS` runs more). A test of its own: a cross-fade broken off near its end by the overview and the way back. And "shows the same picture at a stop however it got there": 30 seeds of 40 inputs (next, previous, another route, a detour or the hand and back, jumps), comparing the picture at rest with the model's.
- `packages/renderer/src/thumbnails.test.ts`: no picture drawn while busy, also after idle periods that waited too long, and drawn when no longer busy.
- `packages/player/src/notes.test.ts`: what the two pictures show at the start, after next (also on the way), previous, a jump, and while roaming; their shape; none without stops; the text for what comes next.
- `packages/player/src/keys.test.ts`: O.
- `packages/player/src/clicks.test.ts`: a single click after the limit and not before; a double click that zooms and does not go on; a second click too late or elsewhere; a triple click (and more); a double click on the black screen; other input carrying out a waiting click first and not making a double click; random clicks with other input between, where no double click goes on.
- `packages/extensions/routes/src/builds.test.ts`: the context menu's check mark, on only when all the selected are in the list; the command as one undo step, in the order selected, after those that are there; taking out, and by name; which slide; refused without elements or a slide; an element deleted and brought back; the list's names; moving as one undo step and none where it stays, counted among the elements listed; taking out; the thumbnails' hidden elements; a copy of a slide.
- `tests/e2e/presentation.spec.ts` (Chromium and Firefox), a seventh test: a slide with two frames shown one at a time, read from the colour in the middle of the canvas (PageDown, a click, the left arrow, on to the next slide, back from behind, Home after End); the position text unchanged; the overview with O and with the button, fitted to all the content, and back with Backspace and with the button; a double click on a frame in the overview, on empty canvas and at a slide, each followed by 0.7 s in which the position does not change; a single click that goes on; the notes' two pictures, read from the colour in their middle, after next, previous (a slide and an element), a number and Enter, End and Home, with the texts under them.
- `tests/e2e/routes.spec.ts`, a ninth test: the toolbar's button for two selected texts, in the order selected, one undo step, pressed afterwards; the list indented under the slide; undo and redo; the context menu's entry, with its check mark off and then on; a drag in the list, and Escape during one; the arrows into the list, Alt and an arrow, Delete and undo; the cross; a click on a row selecting the element; a deleted element falling out and coming back.
- `tests/e2e/presentation.spec.ts` (Chromium and Firefox), an eighth test: a triple click that zooms once and does not go on; a double click on the black screen that only lifts it; a click and at once a drag, after which nothing takes the camera back; a click and at once PageDown, which go on twice.
- `tests/e2e/webkitgtk/presentation_check.py`: the last slide shows a frame by itself at the next press and gives it back; O and the overview's fit; a double click that zooms to a frame and does not go on; the notes' two pictures drawn.

## Alternatives considered

- **Builds as consecutive stops with the same view** ([0001](0001-document-model-and-file-format.md) said so before): the position would count them, a jump to "slide 3" would land in the middle of a slide, and the user would make and order stops to show three bullets.
- **Builds as `visibility` changes with an order in `ext`**: older readers would show them on arrival, all at once, and the list would have to be dug out of a map that means something else.
- **A list (`Y.Array`) of element ids**: two users moving one element would double it.
- **The fade as a transition between two views**: breaking off, steering and the marks that say what each view shows all tell views apart by where they are, and these two are the same view.
- **Fading each element by itself, with an opacity per element in the renderer**: several elements at different opacities at once would need the renderer to draw elements translucent, where overlapping parts show through each other, and a change to the drawing that everything else shares.
- **Finishing a running fade at once when the next press comes**: the element pops from half shown to shown; small, but a jump.
- **Showing a build asked for on the way at the arrival, without a fade**: in a cross-fade the stop's picture is already half on screen, so the element would pop into it.
- **The system's double click (the `dblclick` event) with the first click going on at once**: a double click would then go one slide on and zoom from there.
- **Waiting for a double click on touch and keys too**: every "next" from a clicker would be 0.3 s late.
- **The editor's thumbnail service handed to the player**: a player of a file has no editor; the renderer's thumbnails are the same drawing.
- **The chosen slide first for "Show one at a time"**: the chosen slide is whatever was made or clicked last, often an overview, which holds everything; elements meant for their frame's slide then went to the overview and disappeared from every slide before it.
