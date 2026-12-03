# 0042 The presenter's screen: the notes as a window of the system's, the audience's screen, and a map

- Status: proposed
- Date: 2026-12-02
- Code: `packages/player/src/notes.ts` (the map, pictures that follow the window, `ScreenChoice`); `Presentation.map` and `Presentation.lookAt` in `packages/player/src/presentation.ts`; `packages/editor/src/present.ts` (the audience's screen at the start); `apps/desktop/src-tauri/src/lib.rs` (the notes' window, `screens`, `present_on`, back in place after); `installScreens` in `apps/desktop/src/platform.ts`; the check "notes" in `apps/desktop/src/check.ts` and `scripts/desktop-check.ts`

## Context

The notes ([0015](0015-presentation.md)) are a window the presentation's page opens with `window.open` and draws into itself; where a browser refuses the window, they show over the presentation. The desktop app ([0036](0036-desktop-shell.md)) refused every new window, so in the app the notes always showed over the presentation, and there was no way to put the presentation on a projector other than dragging the window there. The notes' pictures had a fixed width ([0024](0024-one-at-a-time-overview-and-zoom.md), known limitations). F2-08 asks for the notes as a window of the system's in the app, a choice of the audience's screen with full screen there in one press, a map of the canvas in the notes with a click to go there off the path, and pictures that follow the window; what does not need the app also in the browser.

## Decision

- **The notes' window in the app.** The main web view's `on_new_window` (Tauri 2) lets one kind of window through: `about:blank`, which is what the notes open. It becomes a window of the system's built with the request's `window_features`, so the web view is related to the page's and the page can draw into it, as in a browser. Every other new window is refused. The window takes its title from the page ("Presenter notes"). Closing it closes the notes, not the program: only the main window goes through the question about unsaved work.
- **The audience's screen.** The app counts the screens when it starts, every three seconds and when its window gets focus, so it is known at the moment a presentation starts: the notes' window must open from that key press or click, or the web view refuses it. With more than one screen, starting a presentation moves the main window to the first screen it is not on, in full screen there, and opens the notes; the notes' window opens on the presenter's screen, where the main window was (T22). When the presentation leaves full screen, the window goes back where it was, maximised again if it was. The notes have a list of the screens, with the audience's selected, and a button that moves the presentation there in full screen.
- **The map.** The notes show the canvas as the overview frames it, drawn by the same renderer as the pictures, with each slide's area in blue and what the audience sees now in red (`Presentation.map`, world coordinates through `regionToWorld`). A click flies there at the same zoom, as a detour of its own ("place", `Presentation.lookAt`): the presentation is paused off the path, and Back returns to the slide, as after roaming.
- **The pictures follow the window.** The pictures of the slide and of what comes next are half the room the window gives them, at its pixel density, from 160 to 1280 pixels; the map is the window's width, in the same range. They are drawn again when the window changes size. The range is Claude's: below 160 pixels nothing can be read, above 1280 the drawing costs more than a notes window shows.
- **The browser** has the map and the pictures that follow the window; the choice of screen needs the app (only Chromium can place a window on another screen, with a permission).

## User behaviour (Claude's choices)

- With two screens the presentation goes to the other one and the notes open by themselves (T22, the users' answer). With one screen nothing changes: S or the Present menu opens the notes.
- The audience's screen is the first screen the program's window is not on; with three screens, the list in the notes picks another.
- A click on the map keeps the zoom the screen has; the wheel zooms from there.
- Leaving the presentation puts the window back on the presenter's screen.

## Known limitations

- The move to another screen is not tested by a machine: neither Xvfb nor GitHub's machines have two screens. The users try it with a projector (the package's approval).
- The notes' window as a window of the system's is checked on Linux (WebKitGTK, under Xvfb, with a real key press from `xdotool`). On Windows and macOS Tauri gives the same related web view ([`on_new_window`](https://docs.rs/tauri/2.12.5/tauri/webview/struct.WebviewBuilder.html#method.on_new_window): every desktop system), and there the check runs "Present with notes window" as a command, without a key press (F3-19). Starting a presentation with one screen, from an ordinary and from a maximised window, is checked on all three systems.
- Where the web view refuses the window anyway, the notes show over the presentation, as before.
- A screen plugged in is seen within three seconds, or at once when the program's window gets focus.

## Tests

- `presentation.test.ts`: the map (canvas, areas, the view) and the flight to a point, as a detour that goes back; the click on the map is one of the inputs of the test with random input (1000 seeds run once by hand).
- `tests/e2e/presentation.spec.ts`: in Chromium and Firefox the notes' window shows the map with five areas and a picture, a click on it pauses off the path and Back returns, and the pictures are drawn again when the window grows.
- `scripts/desktop-check.ts` ("notes", where `xdotool` is: Linux): the presentation starts, a click and S open the notes as a window of the system's, and the page has drawn the notes into it.
