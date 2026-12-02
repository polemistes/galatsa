# 0039 The desktop app as an ordinary program

- Status: proposed
- Date: 2026-12-02
- Code: `apps/desktop/src-tauri` (`lib.rs`: the title, closing, recent files, the window's place, files from the Finder, the measurement's commands; `remembered.rs`; `memory.rs`, from the phase 0 measurement shell; the file association and the icons in `tauri.conf.json` and `icons/`); `apps/desktop/src` (`integration.ts`, `measure.ts`); the icon's source `apps/desktop/icon/galatsa.svg`; `recentSource` in `packages/editor/src/app.ts`; `imageBudgetFor` in `packages/renderer/src/images.ts`; the `web:desktop.*` messages

## Context

[0036](0036-desktop-shell.md) built the shell and the files. F2-07b makes it an ordinary program: a double click on a `.galatsa` file opens it, an icon, the file's name in the title with a mark for unsaved work, a question before closing with unsaved work, recent files, a window that remembers its size and place, a menu bar on macOS where the system needs one, the keys a browser keeps (new, open, close, full screen), the system's language; and a memory measurement the users run themselves, with the renderer's image budget set from the screen's size (E29). D13: nothing older has to be read.

## Decision

- **Double click.** The bundle declares `.galatsa` (`application/vnd.galatsa.presentation+zip`) as a type the app edits (`bundle.fileAssociations`); the installers (F2-12) register it. Linux and Windows start the program with the file as an argument (or give it to the running one, 0036); macOS sends it as an event (`RunEvent::Opened`), which goes the same way.
- **The title**: "name – Galatsa", with "•" in front while the work is not saved to its file; "Galatsa" on the start page.
- **Closing** goes through the page. With unsaved work, the system's dialog asks: Save, Don't save, Cancel. Then the document closes as anywhere in the program, so the last changes are stored (this also closes [0036](0036-desktop-shell.md)'s gap: the last second of work was not stored before the window closed). If the store could not take everything, the document's own offer to save as a file shows and the window stays. A second request to close while the page is asking closes anyway, so a page that does not answer cannot keep the window open.
- **Recent files**: kept by the Rust side in `recent.json` (ten, newest first, once each). Only paths the user chose are put in, so opening one again needs no new choice, and the page cannot add a path to read. They show on the start page as in Chromium.
- **The window** remembers its size, place and whether it was maximised (`window.json`).
- **The menu bar on macOS**: Tauri's default menu (the app's menu, Edit with copy and paste, Window), which macOS needs for the usual keys in text fields; elsewhere, the program's own menus as in the web edition.
- **Keys**: Ctrl+N (⌘N) new presentation, Ctrl+O open, Ctrl+W the start page, F11 full screen; not while typing in a field or a text.
- **Language**: the web view's, which follows the system's; the user's choice in the settings wins, as in the web edition.
- **Icon**: a camera's viewfinder over a path of three slides (`icon/galatsa.svg`, Claude's design), in the sizes the systems want, made with `tauri icon`.

### The image budget (E29)

The renderer keeps decoded pixels up to a budget, which now follows the screen: sixteen screens' worth of pixels at four bytes each, at least 256 MiB and at most 1 GiB (`imageBudgetFor`): a full-HD screen gets 256 MiB, a 4K screen 530 MB, a 4K screen at double density the ceiling. Without a screen to go by (tests), the budget before the rule, 384 MiB. The numbers are a starting point, not measured; the users' measurements are to confirm or move them.

### The memory measurement

`galatsa --measure` (on macOS: `open -a Galatsa --args --measure`) makes a presentation of 40 photo-like images of 3000 × 2000 pixels in a library of its own in the temporary folder (never the user's), visits each image twice with the camera, and samples the memory of the whole program four times a second: this process and the web view's processes (PSS on Linux, physical footprint on macOS, working sets on Windows; `memory.rs`, from the phase 0 shell). It saves the figures as JSON in Documents/Galatsa-maaling and says where, and the largest figure. Galatsa must be closed first (a second start goes to the running program).

### Dependencies

Rust: `sysinfo` 0.40.3 on macOS and Windows (MIT; processes and their memory) and `libc` 0.2 (MIT OR Apache-2.0), both from the phase 0 shell.

### Tests

- `cargo test`: recent files (newest first, once, ten), the window's place (kept, refused when it makes no sense).
- `scripts/desktop-check.ts` on three systems: the main flow now also checks the title and the recent files; "measure" runs the measurement quietly with ten images and checks that it measured.
- `images.test.ts`: the budget rule.

## User behaviour (Claude's choices)

- "Don't save" closes: the work stays in My presentations (0033), so nothing is lost.
- Ctrl+W goes to the start page rather than closing the window: one window, as 0036.
- The title shows the file's name without ".galatsa".

## Known limitations

- The memory figures from three machines are the users' to measure; the budget rule waits for them.
- The Norwegian Mac keyboard is to be tried on a real machine.
- The file association takes effect when an installer registers it (F2-12); a program run from a folder is not associated.
- Closing asks once per window: with the dialog open, a second click on close closes without saving to the file (the work is in the library).
