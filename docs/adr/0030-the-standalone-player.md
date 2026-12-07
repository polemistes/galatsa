# 0030 The standalone player: a presentation in a page, from disk

- Status: proposed
- Date: 2026-12-01
- Code: `packages/player/src/standalone/` (`data.ts`, `embed.ts`, `resources.ts`, `app.ts`, `main.ts`, and the test documents in `samples.ts`), `packages/player/vite.config.ts`, `packages/player/scripts/sample-pages.ts`, `@galatsa/player/embed`; the text of the slide for screen readers in `packages/player/src/mirror.ts` and `ElementTypeView.text` (`packages/extension-api/src/element-type.ts`, the text extension's `view.ts`); Safari's pinch, `PlayerOptions.onMotionChoice` and the full screen button in `packages/player/src/player.ts`; `scripts/lib/viewer-bundle.test.ts`; `tests/e2e/standalone-player.spec.ts`, `tests/e2e/webkitgtk/standalone_check.py`

## Context

The player ([0015](0015-presentation.md), [0024](0024-one-at-a-time-overview-and-zoom.md)) has been the editor's presentation mode, started over the editor's live document. F2-03 will export a presentation as one HTML file that can be sent to someone and opened from disk on a machine without Galatsa and without a network. That file needs a player that stands alone: no editor, no storage of documents, no service worker, no requests, and one script that can be put in the page.

The users' fixed frames that matter here: the program works fully without a network and without an account; free presentations come first; no hard-coded text, Norwegian and English from the start; no AI functions. From the plan (F2-02): a start screen with the title, "Start" and a choice of path; the language after the browser; Safari's trackpad pinch (a known limitation in 0015); touch on tablets and phones (T7); the notes window working from a file; reduced motion remembered where the browser allows; the text of the slide as hidden text for screen readers (the mirror [0004](0004-rendering-engine.md) promised); the size measured minified, with a tripwire at that plus 15 % (E29: a number without a reason is no limit).

## Decision

### One entry, one script

`packages/player/src/standalone/main.ts` is the entry. It reads the presentation the page carries and shows the start screen (`runStandalone` in `app.ts`); the presentation itself is `mountPlayer`, the same code the editor presents with. The element types are the program's own viewing parts (`@galatsa/extension-shape/view`, `-text/view`, `-image/view`) and the built-in transitions; nothing else is loaded.

`packages/player/vite.config.ts` builds it into one minified script, `dist/player/galatsa-player.js` (a folder of its own, since Vite empties it and tsc writes `dist/standalone/embed.*`): an IIFE with no imports and no chunks (a page from disk can load nothing beside it), target ES2023 as the web app. `pnpm --filter @galatsa/player build` makes it after the library build (tsc).

### Data in the page

The page carries the presentation as data, in script elements that browsers neither run nor show:

```html
<script type="application/json" id="galatsa-presentation">
  {…}
</script>
<script type="application/octet-stream" id="galatsa-part-0">
  base64…
</script>
```

The JSON (`PlayerDataJson`, version 1) holds `document`, the document for sharing in its JSON form ([0001](0001-document-model-and-file-format.md) sections 5.8 and 9.3: purged, no merge identity), `images` (per asset, the versions in the page, each a part with its media type and size) and `fonts` (per face, a part with family, weight, style and `unicode-range`). The bytes are parts, one script element each, so that an image is read from the page only when the renderer asks for it, not decoded all at once at the start.

- **Reading** (`readPlayerData`): the document goes through the format's grammar (`readSnapshot`), as a file's `document.json` does, so anything in it that does not fit is read as a default or left out. A page with no data, data that is not JSON or not a Galatsa presentation, or a document that cannot be read is refused with a message; a newer version of the data or of the document likewise (D13: nothing older needs to be read, so there is no migration). Images of unknown media types and fonts whose names, weights, styles or ranges do not fit a strict pattern are left out and counted.
- **The image versions** are given to the renderer as an `ImageSource` (`embeddedImages`): smallest first, the last standing for the original, which may itself be a reduced version (the renderer scales by the asset's natural size, which the document's description gives). F2-03 chooses which versions go in.
- **The fonts** are added to the page's font set with `new FontFace(family, bytes, descriptors)` (`addEmbeddedFonts`), so the renderer's font waiter finds them as it finds the program's own (0004, "Bundled fonts"); nothing is fetched. A face the browser does not take falls back.
- **Nothing in a document becomes markup or script** (`embed.ts`, for F2-03 and the test pages). Inside a script element only `</script` (and `<!--`, which changes how the end is found) can end it early, so the JSON is written with every `<`, `>` and `&` as a `\u` escape, which JSON reads as the same character: no `<` is left in the element at all (U+2028 and U+2029 likewise). Parts are base64. The title is written as text with character references. The player's own script is refused if it contains `</script` or `<!--`, and the bundle test checks the built script for both.
- **The page forbids itself every request** (`pagePolicy`, a content security policy in a `<meta>` element): `default-src 'none'`, the one script by its hash, the player's style sheets (`style-src 'unsafe-inline'`), images and fonts from `blob:` and `data:`, a worker from `blob:` (the renderer decodes images in one where the browser has no `ImageDecoder`, and on the main thread when that is refused), `connect-src 'none'`, `base-uri 'none'`, `form-action 'none'`. The test pages are made with it, and the tests fail on any breach.

### The text of the slide, for screen readers

A canvas is invisible to screen readers. The player keeps the text of the slide shown in the page, out of sight (`.gp-mirror`, clipped to nothing), as a live region (`aria-live="polite"`), so a screen reader reads it when the slide changes: a heading with the position and the slide's name, then one paragraph per text in reading order (`slideTexts` in `mirror.ts`). It is the editor's presentation's too, since it is the same player.

- **Which texts:** every element whose type says what text it shows, that is not gone and not hidden at the slide (with what is inside a hidden container), and whose middle is inside the slide's region. Elements shown one at a time count once shown.
- **Element types say what they show** through a new optional `text(model)` on `ElementTypeView` (interface 1.18): plain text, paragraphs separated by line breaks. The player knows no element type; the text extension implements it, shapes and images show no text.
- **Reading order:** from the top; texts whose tops are closer than 4 % of the slide's height are one line and read from left to right (`READING_ROW`).

### Safari's pinch, and touch

- **A pinch on a trackpad in Safari** comes as WebKit's own gesture events (`gesturestart`, `gesturechange`, `gestureend`, with `scale` since the start of the gesture and `clientX`, `clientY`; [MDN](https://developer.mozilla.org/en-US/docs/Web/API/GestureEvent), and the [compatibility data](https://github.com/mdn/browser-compat-data/blob/main/api/GestureEvent.json): Safari only). The player zooms by how much `scale` changed since the last event, about the place of the pinch (where the mouse was, or the middle, when the event gives none), and keeps the page from zooming (`preventDefault`). WebKit also makes a wheel event with Ctrl of a pinch ([WebKit bug 225788](https://bugs.webkit.org/show_bug.cgi?id=225788), committed in 2021, release not named there), which the player already zooms with; so that the pinch is not taken twice, a wheel with Ctrl is ignored while gesture events come (until 500 ms after the last, `PINCH_QUIET_MS`, so a pinch whose end never came blocks no wheel for long). On a touch screen Safari sends the gesture events beside the fingers' pointer events, which zoom already; there they are ignored.
- **Touch (T7)** works as in 0015: a tap goes on, a tap in the left quarter goes back, a tap along the lower edge shows the controls, one finger moves, two zoom. The page sets the viewport (`width=device-width`, `viewport-fit=cover`), the start screen keeps clear of the safe areas, and a long press does not open the system's callout (`-webkit-touch-callout: none`).
- **Full screen where there is none:** element full screen is only on iPad in Safari on iOS, not on iPhone ([compatibility data](https://github.com/mdn/browser-compat-data/blob/main/api/Element.json), `requestFullscreen`). Where the page cannot have full screen (`document.fullscreenEnabled` false, or no `requestFullscreen`), the bar does not show the full screen button; the presentation fills the page.

### Reduced motion remembered

The presenter's choice (the check box on the start screen, or M while presenting, through the new `PlayerOptions.onMotionChoice`) is kept in the page's `localStorage` under `galatsa.player.motion` (`reduce` or `allow`), and the next presentation starts with it as the user's preference; without a choice the system's setting rules, as in 0015. Where the browser keeps nothing for a page from disk, refuses (`SecurityError`, a private window) or is full, the choice lasts as long as the page. For `file:` URLs the requirements on `localStorage` are undefined and vary between browsers ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Window/localStorage)). Measured here (2026-12-01, Playwright headless, a fresh browser context each): Chromium and Firefox keep it over a reload, and both share it between two files in the same folder, unlike what MDN says ("each `file:` URL seems to have its own unique local-storage area"); the system's WebKitGTK 2.54.3 (under Xvfb) kept it within the session. Not measured: across a restart of the browser, and Safari.

### The notes window from a file

The notes window is opened with `window.open("")` (0015), an `about:blank` window that the page draws. It works from a file, under the page's policy, in Chromium and Firefox (tested: the notes, and keys from the notes window that drive the presentation; Playwright's WebKit in GitHub). WebKitGTK opens no other window and shows the notes over the presentation (0015). The pictures in it are `blob:` URLs, which the policy allows.

### The size

Measured minified, 2026-12-01 (`scripts/lib/viewer-bundle.test.ts`):

| Bundle                                                                                                               | Minified                          | Tripwire (+15 %) |
| -------------------------------------------------------------------------------------------------------------------- | --------------------------------- | ---------------- |
| The viewing host and the extensions' viewing parts (the example extensions' included)                                | 53 512 bytes                      | 62 000           |
| The same with the player's core                                                                                      | 101 107                           | 117 000          |
| The same with the whole player, the renderer and the translations                                                    | 238 048                           | 274 000          |
| **The standalone player** (the program's element types instead of the examples', the start screen, reading the page) | **205 467** (71 490 with gzip -9) | 237 000          |

The 100 kB limit (unminified, a number without a reason, E29) and the unminified ceilings of 0015 (185 kB and 400 kB) are gone. A tripwire is not a budget: it fails the test when the player grows by more than 15 % without anyone noticing, and is then raised with a note of why, or the growth is taken out. What guards the quality is the marks: each bundle is built unminified too, where the names of classes are still there, and fails if it carries Yjs, the document's operations, editing code, Svelte or the editor. The standalone player is built as it is shipped (with `vite.config.ts`) and must also be one chunk, start as an IIFE, and contain no `import`, `fetch`, `XMLHttpRequest`, service worker, `importScripts`, `</script` or `<!--`. What the stored line breaks of F2-14 save, if the player then no longer lays text out, is measured there.

**The tripwires are gone** (2026-12-07, after [0058](0058-own-fonts.md)): the size has no limit, and the test checks only the marks. The player is kept as small as is reasonable, but what it does comes first.

## Behaviour for the users (Claude's choices)

To be put to the users:

1. **The start screen** shows the presentation's title (or "Untitled presentation" / "Presentasjon uten tittel"), the paths to choose from as a list with each path's number of slides when there are more than one, "Start" and "Start with the notes window", a check box for reduced motion with a line on what it does, and a line on the keys (on a touch screen: on taps). Paths without slides are not offered. The keyboard is on Start.
2. **A presentation without a path** says so on the start screen ("You can look around the canvas freely") and starts with all the content in sight (as the overview shows it), the camera free.
3. **Start asks for full screen**; where the browser refuses or has none, the presentation fills the page.
4. **The end** (Escape in a window, or the bar's End) brings the start screen back, with the choice of path kept and the keyboard on Start; the reduced motion check box shows the choice made in the presentation.
5. **The language** is the browser's first language that the program has (Norwegian or English), English otherwise; there is no choice of language in the page.
6. **Reduced motion** is remembered on the machine for every presentation opened from disk in the same browser (where the browser shares the storage), not per presentation.
7. **The page's title** is the presentation's.
8. **The text for screen readers** is read when the slide changes and when an element shown one at a time appears: the position and the slide's name, then the texts from the top, a line left to right.
9. **A page that holds no presentation**, or one that cannot be read, says so in one line ("This file holds no presentation." / "The presentation in this file cannot be read." / that it needs a newer version of Galatsa).
10. **The full screen button** is not shown where the page cannot have full screen (an iPhone).
11. **A pinch on a trackpad in Safari** zooms about the place of the pinch, as Ctrl with the wheel does in the other browsers.

## Known limitations

- **Not tried in Safari.** The gesture events are tested with events made by hand in Chromium, Firefox and (in GitHub) Playwright's WebKit, and the WebKit check runs the system's WebKitGTK; Safari on a Mac, an iPad and an iPhone is tried by the users after F2-03. Whether Safari also sends the wheel with Ctrl when the gesture events are prevented is not known here; the player handles both.
- **What is remembered from a file** depends on the browser (see "Reduced motion remembered"); Safari not measured.
- **The fonts are whole subsets** in the test pages (Latin, Latin Extended, Greek of every face, about a megabyte). An exported file has only the faces and scripts its text uses, not only its characters: see [0035](0035-html-export.md).
- **One version of an image per size**, as the page holds it; a picture zoomed in past the largest version is drawn from it.
- **The text for screen readers** is plain text: no lists, no emphasis, nothing of shapes or images (they have no text, and an image has no description in the document yet). The editor's canvas has no mirror.
- **Reading order** is a rule of thumb (top to bottom, a line left to right); a layout in columns is read across.
- **No choice of language** in the page, and no way to give one from the file.
- **The start screen has no picture** of the first slide.
- **The data is read once**: a page that is edited while open is not read again.

## Changes outside the package

- `packages/extension-api/src/element-type.ts`: `ElementTypeView.text?` (1.18), and its line in [0005](0005-extension-interface.md).
- `packages/extensions/text/src/view.ts`: `text` on the text view (the characters of the text, without the last line break).
- `scripts/lib/viewer-bundle.test.ts`: the sizes minified, the standalone player.
- `tests/e2e/playwright.config.ts`: the new test in the Firefox and WebKit projects; `.github/workflows/editor-e2e.yml`: in the job that must pass; `tests/e2e/README.md`.
- [0004](0004-rendering-engine.md) ("Accessibility") and [0015](0015-presentation.md) (two known limitations): a line each.

## Tests

- `packages/player/src/standalone/standalone.test.ts`: the sample documents read by the grammar without a problem; the data read with its images (smallest first) and fonts; refused without data, as not JSON, not Galatsa, of version 0, of a newer version, with no document, and with a document for a newer reader; a document's odd values read as defaults and counted; images and fonts that do not fit left out and counted; parts' base64 with white space, and not base64; the JSON with no `<`, `>`, `&`, U+2028 or U+2029 left in it and read back the same, for the hostile sample; parts as base64, large ones in pieces; a page with the policy and the hash, its title as text, three script elements, and the refusal of a script with `</script` or `<!--`; the image source's versions, an SVG as scalable, a version that is not there; fonts added and loaded, one that the browser refuses and one that fails to load; the choice of reduced motion kept, read back, a value that does not fit, storage that refuses or is full.
- `packages/player/src/mirror.test.ts`: the texts of a slide from the top, another slide's, none from shapes; hidden texts and the content of a hidden frame left out; one line left to right; a text whose middle is outside the slide left out.
- `scripts/lib/viewer-bundle.test.ts`: see "The size".
- `tests/e2e/standalone-player.spec.ts` (Chromium, Firefox; Playwright's WebKit in GitHub), from `file://`, each failing on any request but `file:`, `data:`, `blob:` and `about:` (recorded and blocked), on a breach of the page's policy, and on an error in the page: (1) the main sample: the start screen with the title and the fonts loaded, Start, the text for screen readers, PageDown through the path with two elements one at a time, ArrowLeft taking one back, the box the third slide hides, the image file drawn, a drag that roams and Backspace back, the overview and back, End and nothing after it, the end back to the start screen with the keyboard on Start; (2) the paths to choose, the short one started; reduced motion from the start screen, kept over a reload where the browser keeps it, in the presentation, and M turning it off shown on the start screen after; the notes window from a file with the slide's notes, its keys driving the presentation, closed with it; (3) every sample: without a path (free, with all the content in sight), empty (a title of its own), hostile (the title and the text as text, no script of its own run, only the player as a script that runs, no image elements made), and the pages without a readable presentation; (4) on a touch screen with Norwegian as the browser's language: the texts in Norwegian, taps on and back, and Safari's gesture events zooming (roaming).
- `tests/e2e/webkitgtk/standalone_check.py` (the system's WebKitGTK, real keys and mouse through xdotool, under Xvfb): the main sample from disk, Start, PageDown through the path with the elements one at a time and the hidden box, a drag and Backspace, the overview, Escape back to the start screen, and the hostile sample; no request, no breach of the policy, no error; prints what the page kept of reduced motion.

## Alternatives considered

- **The `.galatsa` file itself in the page** (as base64, read with `readGalatsaSnapshot`): one format, but the zip reader and inflate in the player, a third more bytes for everything, and SHA-256 through Web Crypto, which needs a secure context; and F2-03 puts reduced images and font subsets in the page, which a `.galatsa` file does not hold.
- **The data as one JSON with the images in it as base64 strings**: everything parsed and held at once at the start; parts are read when they are drawn.
- **Data in attributes, or an HTML-escaped text**: more ways to get the escaping wrong than one rule for one element type.
- **The text for screen readers in the canvas's fallback content**, or an `aria-label` on the stage: no structure (a heading, paragraphs), and the stage is in an `application` region whose label is the presentation's.
- **A type switch in the player for text** (reading the text extension's data): the player would know an element type, against "every tool is an extension to the same interface".
- **sessionStorage, or a cookie, for the choice of reduced motion**: lost when the page is closed, or not there for `file:`.
- **Keeping the unminified ceilings**: they measured the comments and names as much as the code, and the 100 kB had no reason (E29).

## New dependencies

None from outside the workspace. `@galatsa/player` now depends on `@galatsa/extension-image`, `@galatsa/extension-shape` and `@galatsa/extension-text` (their viewing parts, for the standalone player), and has `vite` (the build), `@types/node` and the three `@fontsource` font packages (OFL-1.1, already the renderer's, for the test pages) as development dependencies.
