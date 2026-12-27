# End-to-end tests

Tests that run the whole program in a browser: the web app's development page
(`apps/web`, served by Vite), the built web edition (`offline.spec.ts`), and
the benchmark harness (`bench/`, the `bench-*.spec.ts` files). They use
[Playwright](https://playwright.dev/) and are not part of `pnpm check`.

## Running them

Install the browsers once:

```sh
pnpm --filter @galatsa/e2e exec playwright install chromium firefox
```

Then, from the repository root:

```sh
# Everything that runs on this machine (Chromium and Firefox):
pnpm --filter @galatsa/e2e exec playwright test --project=chromium \
  --project=editor-firefox --project=storage-firefox
# One file:
pnpm --filter @galatsa/e2e exec playwright test main-flow.spec.ts \
  --project=chromium --project=editor-firefox
```

The config starts the Vite servers it needs, or uses servers already
listening on their ports. When several checkouts run tests at the same
time, each must use ports of its own, or it tests another checkout's code:
`E2E_WEB_PORT` (the development page, default 5198), `E2E_BENCH_PORT` (the
bench, 5199) and `E2E_OFFLINE_PORT` (the built web edition, 5197).

### Projects

| Project           | Browser          | What                                                                  |
| ----------------- | ---------------- | --------------------------------------------------------------------- |
| `chromium`        | Chromium         | every test but the bench                                              |
| `editor-firefox`  | Firefox          | the editor's tests (the list in `playwright.config.ts`)               |
| `storage-firefox` | Firefox          | `storage.spec.ts`                                                     |
| `editor-webkit`   | WebKit (Safari)  | most editor tests; only with `CI` or `E2E_WEBKIT=1` set               |
| `bench-*`         | Chromium/Firefox | the bench harness and the renderer's measurements (`bench-*.spec.ts`) |

### WebKit

Playwright's WebKit needs the libraries of the Ubuntu release it was built
for, so it runs in GitHub Actions (`.github/workflows/editor-e2e.yml`), not
on other Linux systems. On those, the checks in `webkitgtk/` run the same
steps in the system's WebKitGTK, the engine of the Linux desktop app, with
real mouse and keys through `xdotool`. They need python-gobject, WebKitGTK
6.0, xdotool and Xvfb, and run without a visible window:

```sh
env -u WAYLAND_DISPLAY GDK_BACKEND=x11 xvfb-run -a \
  python3 tests/e2e/webkitgtk/main_flow_check.py
```

Each prints `done: every step passed` and exits with 0, or says which step
failed. They take `E2E_WEB_PORT` (and `storage_check.py` `E2E_BENCH_PORT`).
Xvfb's screen is 640 x 480 unless told otherwise; the windows are larger, so
give it room when a check needs the whole window:
`xvfb-run -a -s "-screen 0 1600x1000x24"`.

### In GitHub

`.github/workflows/editor-e2e.yml` has two jobs:

- **editor** must pass: the main flow and the files that have been seen to
  pass in Chromium, Firefox and WebKit (the list in the workflow), and the
  built web edition without a network in Chromium and Firefox.
- **all** runs every editor test in all three browsers, without comparing
  stored pictures, and does not fail the workflow; the traces of failed
  tests are kept as an artifact. A file that is seen to pass there in all
  three can move to the **editor** job.

### Known faults

A fault of the program that a test meets only in one browser or on one
system is named in `known-bugs.ts` and the test is marked with
`test.fail(condition, …)` there, so the run stays green and the mark fails
as soon as the fault is fixed (then the mark is taken away). Now:

- `THUMBNAILS_STALL`: in WebKit, which has no `requestIdleCallback`,
  thumbnails stop being drawn once one has taken more than about 10 ms
  (`routes.spec.ts`, the presenter's notes in `presentation.spec.ts`).
- `PATH_PANEL_WIDE_FONT`: with a wide system font (DejaVu Sans, on GitHub's
  Ubuntu runners), the path panel's row of buttons wraps and the list at
  1280 x 720 no longer has room for three thumbnails (`routes.spec.ts`).

## The main flows and what covers them

The main flow, `main-flow.spec.ts`, goes through the program the way a
presentation is made and held: a text, a shape and an image from a file; a
path of three slides in the path panel; saved as a file and opened again;
presented with next, previous, a detour and back, and Escape. It must pass
in all three browsers.

The other flows, and the tests that cover each. Chromium runs every one of
them; "FF" is the `editor-firefox` (or `storage-firefox`) project, "WK" the
`editor-webkit` project (GitHub only), and "WebKitGTK" a check in
`webkitgtk/`.

| Flow                                                                                                                                                                                                                                             | Tests                                                                                       | FF  | WK                 | WebKitGTK                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- | --- | ------------------ | ------------------------------------------- |
| **Main flow**: text, shape, image, path, save, open, present                                                                                                                                                                                     | `main-flow.spec.ts`                                                                         | yes | yes (must pass)    | `main_flow_check.py`                        |
| Making and editing text, styles, lists, composing                                                                                                                                                                                                | `text-edit.spec.ts`, `text-edit-more.spec.ts`, `text-styles.spec.ts`, `text-visual.spec.ts` | yes | yes                | `text_check.py`                             |
| Links: Ctrl+K and the link panel while a text is edited, a click on a link in a presentation (and in the exported HTML file, `export-html.spec.ts`)                                                                                              | `links.spec.ts`                                                                             | yes | yes                | no                                          |
| Shapes, with the tools and the mouse                                                                                                                                                                                                             | `shape-tool.spec.ts`                                                                        | yes | yes (must pass)    | `shape_check.py`                            |
| Free shapes: the pen, the point tool, converting a shape (and the pictures, `shapes-visual.spec.ts`)                                                                                                                                             | `free-shapes.spec.ts`                                                                       | yes | yes                | `shape_check.py`                            |
| Drawing by hand: the pen with the mouse and with a pen's pressure, a finger moving the canvas, the panel, the eraser                                                                                                                             | `freehand.spec.ts`                                                                          | yes | yes                | `freehand_check.py`                         |
| Lines fastened to shapes: an arrow drawn from one shape to another follows them, one undo step; its end handles let go, fasten to another, not with Ctrl                                                                                         | `connectors.spec.ts`                                                                        | yes | yes                |                                             |
| Curved arrows and front lines: a curved arrow dragged and bent in quick mode, a front line drawn point by point, its teeth switched, a point moved, kept as a reusable                                                                           | `courses.spec.ts`                                                                           | yes | yes                |                                             |
| Videos and sounds: a video comes in with its still picture, plays and pauses on the canvas; the presentation starts it on arrival, a click and K play and pause it, it stops when the path leaves; a file the browser cannot play; a sound       | `media.spec.ts`                                                                             | yes | yes                | `media_check.py`                            |
| Images from files, pasting, cropping, large files                                                                                                                                                                                                | `images.spec.ts`                                                                            | yes | no                 | `image_check.py`                            |
| PDF files: 20 pages to frames and a path without a network, a password, cancelling                                                                                                                                                               | `import-pdf.spec.ts`                                                                        | yes | yes                | no (the app's `pdf` check)                  |
| SVG images converted to shapes: pictures compared with the image, one undo step, the import report                                                                                                                                               | `import-svg.spec.ts`                                                                        | yes | yes                | no                                          |
| PowerPoint files: ten slides to frames, texts, a cropped image, a table, a shape, a chart as a marked box, a path with notes, the report by slide, one undo step, an old .ppt                                                                    | `import-pptx.spec.ts`                                                                       | yes | yes                | no (the app's `pptx` check)                 |
| Maps: drawn from the data they carry, close up, deep in a frame, in the presentation, the slide's picture and the list of files; missing or damaged data; made from the program's own map data, or stopped; the same picture everywhere          | `map.spec.ts`, `map-visual.spec.ts`                                                         | yes | yes                | no                                          |
| Inserting a map: a name and Enter, a frame drawn, the world moved in it with the mouse, the wheel and the keys, the frame's sides, undo with the same picture, the projection in advanced mode, a map in words; and made without a network       | `map-insert.spec.ts`, `offline.spec.ts`                                                     | yes | yes                | no                                          |
| How a map looks: a colour set, layers, a scale, a source, a country coloured and a disputed area shown in another way with the mouse and the keyboard, in both languages, each one undo step and no new data; borders only if there is a choice. | `map-style.spec.ts`                                                                         | yes | yes                | no                                          |
| The names on a map: the same at the same places in every browser; one picked, dragged, rewritten, hidden and shown again, the language changed, in Norwegian and English, each one undo step                                                     | `map-names.spec.ts`                                                                         | yes | yes                | no                                          |
| Places on a map: towns looked up, a click and a name, the name and the symbol dragged, another area with all of it following, loosened and fastened, undone; ten of them shown one at a time in a presentation                                   | `map-places.spec.ts`                                                                        | yes | yes                | no                                          |
| Areas on a map: made of a country from the panel, the menu and the command search, drawn, named, and with another part of the world shown, undone; Russia and Antarctica cut by the world's edge; three shown one at a time                      | `map-areas.spec.ts`                                                                         | yes | yes                | no                                          |
| Following a map's lines: a territory along 300 km of a border in four clicks, coast, river, another way, a straight line, nothing to follow; a campaign with places, arrows, a front and a territory, shown step by step                         | `map-lines.spec.ts`                                                                         | yes | yes                | no                                          |
| Map files: one with years dropped on a map, asked about in Norwegian and English, and put in as one undo step, without areas that are others put together; a track from the menu on a map of its own; stopped, given up, and no map at all       | `map-files.spec.ts`                                                                         | yes | yes                | no                                          |
| The example that comes with the program: opened from the guide and the start page in both languages, presented from start to end, the user's own work kept; one that cannot be fetched; a panel at the bottom that opens its lists upwards       | `examples.spec.ts`                                                                          | yes | yes                | no                                          |
| Symbols of places: the same in every browser, found by a word in Norwegian and English; an image of the user's as one, in a reusable and the HTML file; a size kept on the screen, in a flight and in exported files                             | `map-symbols.spec.ts`                                                                       | yes | yes                | no                                          |
| The terrain of a map: relief, height colours and forest on and off, how strong, undo with the same picture, and the word of warning for small places                                                                                             | `map-terrain.spec.ts`                                                                       | yes | yes                | no                                          |
| Finer heights for a map: what is said before anything is fetched, one undo step, the same picture for others without a network; cancelled, no network, a busy service, a damaged tile; another view; kept, shown in the settings and removed     | `map-heights.spec.ts`                                                                       | yes | yes                | no                                          |
| Details for a map of a small area: fetched with the heights as one undo step, the same picture for others without a network; what goes wrong, and cancelled; another view; drawing along the map's own lines                                     | `map-details.spec.ts`                                                                       | yes | yes                | no                                          |
| Borders on a map with details: as chosen, others and without a network too; a disputed area picked, coloured and made into a shape; said where there are no good lines                                                                           | `map-borders.spec.ts`                                                                       | yes | yes                | no                                          |
| Image adjustments and masks: colours on the canvas and in the exports, quick mode, a slider over 12 megapixels                                                                                                                                   | `image-adjust.spec.ts`                                                                      | yes | yes                | `image_adjust_check.py`                     |
| Images with transparency: the right colours on the canvas, from the reduced versions and the original, as PNG and WebP                                                                                                                           | `image-transparency.spec.ts`                                                                | yes | yes                | no                                          |
| Fonts that come late: texts laid out again when the font is there, and standing where they do in it                                                                                                                                              | `late-fonts.spec.ts`                                                                        | yes | yes                | no                                          |
| Frames, stacking, frame styles                                                                                                                                                                                                                   | `frames.spec.ts`, `frame-styles.spec.ts`                                                    | yes | yes                | `frames_check.py`, `frame_styles_check.py`  |
| Selecting, moving, scaling, turning, grouping, copying                                                                                                                                                                                           | `selection.spec.ts`, `selection-bar.spec.ts`, `editor.spec.ts`                              | yes | yes                | `editor_check.py`, `selection_bar_check.py` |
| Guides and snapping                                                                                                                                                                                                                              | `guides.spec.ts`                                                                            | yes | yes                | no                                          |
| Rulers, guides dragged out of them, moved and removed, snapping to them, the grid; not in the presentation nor in a PNG or SVG                                                                                                                   | `rulers.spec.ts`                                                                            | yes | yes                | `rulers_check.py`                           |
| Undo and redo with the keyboard                                                                                                                                                                                                                  | `editor.spec.ts`, and each tool's test                                                      | yes | yes (must pass)    | `editor_check.py`                           |
| Camera: mouse, trackpad, touch, keyboard                                                                                                                                                                                                         | `camera.spec.ts`, `navigation.spec.ts`                                                      | yes | yes                | `camera_check.py`                           |
| Colours, gradients, the canvas's background                                                                                                                                                                                                      | `colors.spec.ts`                                                                            | yes | yes                | `colors_check.py`                           |
| Colours that follow the palette, patterns at three zooms and deep in a frame, dashed lines                                                                                                                                                       | `palette-patterns.spec.ts`                                                                  | yes | yes                | no                                          |
| Paths and slides: the path panel, editing on the canvas                                                                                                                                                                                          | `routes.spec.ts`, `path-editing.spec.ts`, `path-panel-frames.spec.ts`                       | yes | yes (not the last) | in `main_flow_check.py`                     |
| Saving as a file and opening                                                                                                                                                                                                                     | `main-flow.spec.ts`, `shell.spec.ts`, `offline.spec.ts`                                     | yes | yes (not offline)  | `main_flow_check.py`                        |
| Recovery after a tab or program that stopped                                                                                                                                                                                                     | `recovery.spec.ts`, `storage.spec.ts`, `offline.spec.ts`                                    | yes | yes (`recovery`)   | `storage_check.py`                          |
| Presenting: next and previous, jumps, detours and back, notes, full screen                                                                                                                                                                       | `presentation.spec.ts`, `main-flow.spec.ts`                                                 | yes | yes                | `presentation_check.py`                     |
| The standalone player: a page from disk, without a network                                                                                                                                                                                       | `standalone-player.spec.ts`                                                                 | yes | yes                | `standalone_check.py`                       |
| Exporting: the export menu, the dialog, a slide as PNG, cancelling, tiles                                                                                                                                                                        | `export.spec.ts`                                                                            | yes | yes (must pass)    | `export_check.py`                           |
| Exporting pictures: PNG/JPG of a slide, every slide of a path, the canvas as a poster                                                                                                                                                            | `export-images.spec.ts`                                                                     | yes | yes (must pass)    | –                                           |
| The presentation as one HTML file: exported, opened from disk without a network, a hostile text; a video in the file and beside it in a folder                                                                                                   | `export-html.spec.ts`                                                                       | yes | yes (must pass)    | –                                           |
| The path as PDF: overview, slides, a page between, notes, the text layer, links (qpdf, pdftotext)                                                                                                                                                | `export-pdf.spec.ts`                                                                        | yes | yes                | –                                           |
| File size: a copy to share at three qualities, the size before Save, the image files and tidying up                                                                                                                                              | `file-size.spec.ts`                                                                         | yes | no                 | –                                           |
| Measurement (by hand, `GALATSA_MEASURE=1`): 200 image files exported as HTML                                                                                                                                                                     | `export-html-measure.spec.ts`                                                               | –   | –                  | –                                           |
| Measurement (by hand, `GALATSA_MEASURE=1`): a page with a video opened from disk as the video grows                                                                                                                                              | `export-html-media-measure.spec.ts`                                                         | –   | –                  | –                                           |
| The start page: My presentations, rename, duplicate, delete, 200 listed                                                                                                                                                                          | `library.spec.ts`                                                                           | yes | yes                | –                                           |
| Settings and language                                                                                                                                                                                                                            | `language.spec.ts`, `navigation.spec.ts` (the Navigation setting), `shell.spec.ts`          | yes | yes                | no                                          |
| Quick and advanced mode: the switch, the toolbar's groups, Insert and More menus, folding, transparency                                                                                                                                          | `advanced-mode.spec.ts`                                                                     | yes | yes                | no                                          |
| The quick guide: offered on an empty canvas, F1, its parts in English and Norwegian with the keys of the keyboard map, the parts on the tools and maps, the contents                                                                             | `guide.spec.ts`                                                                             | yes | no                 | no                                          |
| Without a network; installing the web edition                                                                                                                                                                                                    | `offline.spec.ts` (the built page, served as GitHub Pages serves it)                        | yes | no                 | no                                          |
| Frame times while editing                                                                                                                                                                                                                        | `path-panel-frames.spec.ts`, `images.spec.ts` (a 12-megapixel image)                        | yes | no                 | no                                          |
| The renderer's measurements                                                                                                                                                                                                                      | `bench-*.spec.ts` (`bench-chromium`, `bench-firefox`)                                       | yes | no                 | no                                          |

## Pictures

Drawing and text are compared with stored pictures in the `*-visual.spec.ts`
files and in `images.spec.ts`:

| File                          | What                                                                                            |
| ----------------------------- | ----------------------------------------------------------------------------------------------- |
| `shapes-visual.spec.ts`       | every shape kind, from the shape gallery (`apps/web/shapes.html`)                               |
| `colors-visual.spec.ts`       | a straight and a round gradient                                                                 |
| `frame-styles-visual.spec.ts` | the four frame styles, while editing and in the presentation                                    |
| `drawn-text-visual.spec.ts`   | text: styles, families, formatting, lists, alignment, turned, in a frame, at zoom 1, 4 and 0.25 |
| `images.spec.ts`              | an image, a cropped image and the crop tool                                                     |

The pixels come from the canvas itself (`toDataURL`), not from a screenshot
of the page, so the compositor, scroll bars and the screen's pixel ratio
play no part, and the fonts are the program's own (Noto, from
`@fontsource`), not the system's. Rendering is the same from run to run in
one browser build on one machine. It is not the same across machines and
systems: anti-aliasing, the font rasteriser's settings and the browser's
build all show in the edges of letters and shapes.

So the pictures are stored per browser and platform
(`<name>-<project>-<platform>.png`), only for Chromium and Firefox on Linux,
made on the machine the tests are developed on, and compared there. GitHub's
runs do not compare them (`--ignore-snapshots`): they would fail on another
machine's rounding, not on a change of the program. The allowance is small
on purpose (a colour channel may differ by about 1 % in a few pixels), so a
changed line break, weight, colour or outline fails.

`text-visual.spec.ts` compares the canvas with the editing element in the
same run, and needs no stored pictures; it runs in every browser.

After a deliberate change to how something is drawn, or after a browser
update, make new pictures, look at them, and check them in:

```sh
rm tests/e2e/drawn-text-visual.spec.ts-snapshots/*
pnpm --filter @galatsa/e2e exec playwright test drawn-text-visual.spec.ts \
  --project=chromium --project=editor-firefox --update-snapshots=missing
```

A new shape kind needs its pictures before `pnpm check` passes
(`scripts/lib/shape-pictures.test.ts`).

## Writing a test

- Wait for states, not for time: `expect(...).toHaveAttribute`,
  `expect.poll`, `page.waitForFunction`. The machines that run the tests
  are often busy; a test that sleeps a fixed time fails there.
- The development page puts the running program on `window.galatsaDev`
  (`apps/web/src/main.ts`): `editor()` gives the open document's editor,
  `ready` the program. Tests read the document through it and act through
  the mouse, the keyboard and the user interface where a user would.
- Collect the page's errors (`pageerror`, and `console` errors) and expect
  none at the end.
- Name buttons and regions as the user sees them (`getByRole` with the
  English text, `?lang=en`).
- Add a new file to the Firefox project, and to the WebKit project when it
  can run there, in `playwright.config.ts`, and to the table above.
