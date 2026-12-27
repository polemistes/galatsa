# 0036 The desktop app: the shell and the files

- Status: proposed
- Date: 2026-12-02
- Code: `apps/desktop/src-tauri` (Tauri 2: `lib.rs`, the commands, the data folder, one running program, the window; `store.rs`, the store on the file system; `deny.toml`); `apps/desktop/src` (`@galatsa/desktop`: `platform.ts`, the page's side; `check.ts`, checks run in the app); the page's start in `apps/web/src/main.ts`; `useFilePickers` in `packages/storage/src/files.ts`; `scripts/desktop-check.ts`, `scripts/check-rust-release-age.ts`; `.github/workflows/desktop.yml`

## Context

The plan has a desktop app with Tauri 2 (T4, T12) and the same editor as the web edition. [0006](0006-storage.md) section 3 described the backend it needs: atomic `write`, atomic create-if-absent, durable once resolved, checked with `checkBackendContract`. F2-07a builds the shell and the files; the integration with the system (file associations, icons, menus, recent files) is F2-07b, and installers F2-12. D13: nothing older has to be read.

## Decision

### One page, two programs

Since [0081](0081-map-data-in-the-editions.md) the page is `apps/desktop/dist/page`, the web edition's build without the fine map data, which lies beside the program and is found by `maps.rs`.

The app shows the web edition's own build (`apps/web/dist`). The page sees that it runs in the app (`__TAURI_INTERNALS__`) and then loads `@galatsa/desktop`, which gives the program the store on the file system, the system's file dialogs, full screen through the window and the files given to the app, and starts no service worker. Everything else is the same code, tested in three browsers. In a browser, the module is never loaded.

### The store on the file system (`store.rs`)

One file per key under the library folder: `doc/abc/info` is `doc/abc/info.k` (the suffix keeps a key's file apart from a folder of the same name).

- `write`: a temporary file next to it, flushed (`sync_all`), renamed over the key's file, and the folder flushed (Unix; Windows cannot open a folder for it, and NTFS journals its metadata). On Windows a rename over a file that another handle has open fails; it is tried again for up to a second.
- `create`: a temporary file, flushed, then a hard link to the key's name, which fails if the name exists. On file systems without hard links (FAT, exFAT: USB sticks), `create_new`, atomic for the check but not for the bytes.
- Temporary files a stopped program left are removed at the next start (one program runs at a time, below).
- Keys are checked as the layer makes them (`[a-z0-9_.-]` segments), so no key can leave the folder.

The page calls the commands with the key in a header and the bytes as the raw body of Tauri's IPC, not as JSON.

### The user's files

The system's dialogs (`tauri-plugin-dialog`) through `useFilePickers`, so the toolbar, the start page, saving and exporting use them without knowing about the app. A file is saved as the store saves a key: a temporary file next to it, flushed, renamed over it. `stat` gives the file's time and size, so a second save sees a change made elsewhere (the dialog from F1). The page can read and write only the files the user chose: in a dialog, on the command line, or given to a second start. The Rust side keeps that list.

### One running program

A second start gives its files to the running program (`tauri-plugin-single-instance`) and ends. The running program opens them in place of the open presentation, which stays in the library. One window, as one browser tab: no lock is needed, since the store has one writer, and the store's own liveness (Web Locks, as between tabs) is enough. More windows can come later; they would be tabs in the same process.

### The library folder, movable

In order: `GALATSA_DATA_DIR`; a folder `galatsa-data` next to the program (the portable edition: copy the program and that folder to a USB stick); the system's app data folder. The library is its `library` folder. The web view's own data (the settings) is kept in its `webview` folder, so a portable copy takes them along.

### Full screen

The page's Fullscreen API is answered by the window: `requestFullscreen` makes the window full screen, `document.fullscreenElement` is the element that asked, and "fullscreenchange" fires, also when the window leaves full screen by itself. WebKitGTK leaves its own full screen by itself ([0015](0015-presentation.md)); the player needs no change.

### No network

The app has no update check and no usage measurement. Its content security policy allows only the app's own origin, its IPC, `blob:` and `data:`. Style sheets written by the page's own code are allowed (`style-src 'unsafe-inline'`): the player, the notes and the text editor each add one. Tauri would add a nonce to `style-src` for the style element in `index.html`, and a policy with a nonce ignores `'unsafe-inline'`, so those sheets were refused and the presentation ran unseen under the editor on every system (found by users on Windows, 2026-12-06). `dangerousDisableAssetCspModification: ["style-src"]` keeps the style policy as written; scripts keep Tauri's stricter policy, with `'wasm-unsafe-eval'` added so that the PDF importer's image and colour decoders (WebAssembly) can be compiled; without it the app refused them ([0054](0054-import-svg-and-pdf.md)). It allows WebAssembly, not `eval`. Every check in the app fails if the policy refuses anything, and the presentation checks require that the player covers the window.

### Dependencies

Rust crates: `tauri` 2.12.5, `tauri-build` 2.7.4, `tauri-plugin-dialog` 2.8.0, `tauri-plugin-single-instance` 2.5.5 (all Apache-2.0 OR MIT), `serde`, `serde_json`. npm: `@tauri-apps/api` and `@tauri-apps/cli` 2.12.4 (Apache-2.0 OR MIT). The crates' licences are checked with cargo-deny (`deny.toml`: licences that allow distribution under GPL-3.0-or-later; MPL-2.0 through its section 3.3). The two-week rule (L7) covers the crates too (`scripts/check-rust-release-age.ts`, publish times from the crates.io API, cached).

### Tests

- `cargo test` (three systems): keys, write, list, remove, create once (also by eight threads at once), temporaries removed and never listed, a file replaced keeps its old content when the write fails, and **a writer process killed in the middle of 4 MB writes** six times: the key always holds one write's whole bytes.
- `scripts/desktop-check.ts` runs checks inside the built app (three systems): `checkBackendContract` against the file system; the main flow (a presentation made, saved as a file named with æ and a space, changed, saved in place after the check for changes elsewhere, opened from the file: the same elements); a file given on the command line opens; and **a program killed in the middle of its work** (SIGKILL; TerminateProcess on Windows) offers that work at the next start.
- Not with tauri-driver: it supports Windows and Linux only ("only Windows and Linux are supported on desktop", [Tauri: WebDriver](https://v2.tauri.app/develop/tests/webdriver/)), and the editor's interface is the web edition's, tested in Chromium, Firefox and WebKit. The checks in the app cover what the app adds, the same way on all three systems.

## User behaviour (Claude's choices)

- One running program with one window. A file opened by a double click or a second start replaces the open presentation, which stays in "My presentations".
- The library is in the system's app data folder, or next to the program when a `galatsa-data` folder is there.
- Saving writes the file in place without asking, as in the web edition with the File System Access API; a file changed elsewhere since it was read is asked about first.

## Known limitations

- Not yet started by the users on their machines (Linux, Mac, Windows).
- One window. Two presentations side by side need two windows (later).
- On FAT and exFAT, `create` is atomic for the check, not for the bytes: a stop in the middle can leave a short journal entry, which the layer reads as damaged and skips (0006 section 4.5).
- Full screen chooses no screen; F2-08 adds that.
- The icon is a placeholder; F2-07b gives the app its own, and the file associations.
- Unsigned on Windows and macOS (B7, F2-12b): the systems warn before the first start.
