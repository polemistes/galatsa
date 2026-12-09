# 0065 Assets as Blobs: one copy, in the store

- Status: proposed
- Date: 2026-12-09
- Code: in `packages/storage`: the backend's operations for content of any size (`backend.ts`; `memory.ts`, `indexeddb.ts`), the id and CRC-32 in one pass (`digest.ts`), storing and checking an asset and the facts kept beside it (`assets.ts`, `layout.ts`, `frame.ts`), the session's handles (`session.ts`), new documents, copies, exports and reusables (`storage.ts`, `reusables.ts`), two notices; in `packages/extension-api`: `AssetStore`, `ImportSource` and `ExportAssets` with `Blob` (`transfer.ts`), interface **2.0**; in `packages/editor`: the session's asset store (`assets.ts`, `images.ts`), the import without a size limit (`import.ts`), the players' source (`editor.ts`); in `packages/extensions/media`: the headers read from a `Blob` (`readMediaFacts`, `facts.ts`); in the desktop app: the store's commands in pieces (`apps/desktop/src-tauri/src/store.rs`, `lib.rs`) and the backend (`apps/desktop/src/platform.ts`).
- Tests: `packages/storage/src/blobs.test.ts` (the digest against Web Crypto and the zip CRC-32 for many lengths and cuts; facts kept, missing or damaged; documents stored as bytes; two tabs; a full store; a write torn at every piece and a program stopped between pieces; a damaged copy replaced; a handle the store no longer backs); `checkBackendContract` with the Blob operations (memory in Node, IndexedDB in Chromium, Firefox and WebKit, the app's store on three systems); `packages/extensions/media/src/media.test.ts` (an MP4 with its index behind 40 MB, read by its headers); `packages/editor/src/import.test.ts` (a file read only at its start; out of memory; a full store); `tests/e2e/storage.spec.ts` (a Blob stored and read back after a new start; a document stored as bytes opens with its assets; the digest's speed); the measurements in `tests/e2e/storage-measure.spec.ts` and `tests/e2e/media-measure.spec.ts`; the check `pieces` in `apps/desktop/src/check.ts`; `cargo test` in `store.rs`.

## Context

A video was in memory at least twice ([0064](0064-video-and-sound.md)): the session kept every asset's bytes ([0006](0006-storage.md), section 4.4), and playing needed them again as a `Blob`. A file of 250 MB took about 1.1 GB more, and files over 256 MiB could not be imported. The users said this is not to be (D15), and approved F3-09c on 2026-12-09. This is its first part: the store and the session. The file format (part 2) is untouched.

The eight rules of the package: (1) one place for an asset's bytes; (2) no whole buffer, and a failed allocation gives a message; (3) the write order of 0006 section 4.6; (4) handles come from the store, not from the user's file; (5) saving as a file is the way out for everything the session holds handles to, and an asset the store has lost is left out of the file with a message naming it; (6) old slots with bytes in IndexedDB, and the app's files, open without conversion; (7) the storage tests stay green with the same assertions, and new ones are added; (8) the check against the id runs on the store's copy, in pieces, when an asset comes in and when a file is written, not when a handle is given out; a copy that fails is removed and reported as damaged.

## Measurements

All on Linux unless named; "PSS" is the memory of the browser's processes with shared pages counted once (`tests/e2e/process-memory.ts`), headless, after 5 s of rest (and a garbage collection in Chromium). Local machine: Arch Linux, a desktop processor, 2026-12-09.

**(a) A file of 1 GB in the store.** A video of 1 GB (VP8, 1080p, 200 s; the FFmpeg line is in `media-measure.spec.ts`) chosen as a file on the disk, imported into a stored presentation, the page loaded again, the presentation opened from the store and presented for 10 s:

| Chromium 1 GB  | Chromium 250 MB | Firefox 1 GB |                           |
| -------------- | --------------- | ------------ | ------------------------- |
| +154 MB (17 s) | +153 MB (5 s)   | +3 MB (17 s) | after the import          |
| +170 MB        | +169 MB         | +190 MB      | after a new start, opened |
| +799 MB        | +803 MB         | +205 MB      | playing                   |

The rise does not follow the file's size: in Chromium the same for 250 MB and 1 GB. What playing adds is the player's and the decoder's (Chromium without a graphics card here draws in software). Before, 250 MB took +1103 MB after the import and +1535 MB playing in Chromium ([0064](0064-video-and-sound.md); resident memory, so not quite the same measure).

The store alone (`storage-measure.spec.ts`, 1 GB of any bytes chosen as a file, stored, the page loaded again, the handle taken from the store and read through a piece at a time):

|                                                              | Chromium              | Firefox               | WebKit, Linux (GitHub)                       | WebKit, macOS (GitHub)   |
| ------------------------------------------------------------ | --------------------- | --------------------- | -------------------------------------------- | ------------------------ |
| stored as a Blob                                             | yes                   | yes                   | yes                                          | yes                      |
| time to store                                                | 14.5 s                | 13.1 s                | 13.2 s, 18.3 s                               | 30.5 s, 35.5 s           |
| PSS: before, stored, new start with the handle, read through | 271, 284, 242, 386 MB | 554, 460, 488, 651 MB | 425, 426, 427, 423 MB; 422, 433, 435, 449 MB | (not measured off Linux) |
| reading 1 GB through the handle                              | 7.4 s                 | 6.3 s                 | 6.0 s, 9.0 s                                 | 12.2 s, 16.7 s           |
| without a profile on the disk (as a private window)          | a Blob                | a Blob                | bytes: a Blob is refused                     | bytes: a Blob is refused |

WebKit is Playwright's build, in GitHub (runs 48301190543 and 48303694374 of `editor-e2e` with `measure`; memory is read on Linux only). Without a profile on the disk, storing a `Blob` of 100 kB in IndexedDB failed (the request's error; the transaction had none), while one of 10 bytes put alone, without the durability hint, was taken; which of the two differences matters was not found out. The backend then stores the content as bytes, and the store's contract passes there too.

**(b) The id and CRC-32 in one pass**, of 128 MiB in pieces, in MB a second; "held" is the longest the page's thread was kept from a timer of 4 ms:

|          | page, 1 MiB | held  | page, 4 MiB | held  | worker, 1 MiB | worker, 4 MiB | Web Crypto, whole |
| -------- | ----------- | ----- | ----------- | ----- | ------------- | ------------- | ----------------- |
| Chromium | 118         | 22 ms | 147         | 31 ms | 123           | 109           | 1804              |
| Firefox  | 187         | 8 ms  | 204         | 23 ms | 188           | 203           | 1316              |

Node 24 gave 155 MB/s for the SHA-256 and 1169 MB/s for the CRC-32 alone.

**(c) The app's calls**, 64 MiB in calls of 1, 4 and 8 MiB each way, and as JSON numbers (16 MiB), in MB a second (the `pieces` check, desktop run 48301184751 in GitHub):

|         | write 1 / 4 / 8 MiB | read 1 / 4 / 8 MiB | JSON numbers 1 / 4 / 8 MiB | `createBlob` / `readBlob` (4 MiB) |
| ------- | ------------------- | ------------------ | -------------------------- | --------------------------------- |
| Linux   | 100 / 83 / 155      | 247 / 249 / 262    | 27 / 31 / 28               | 130 / 237                         |
| Windows | 36 / 42 / 44        | 62 / 75 / 79       | 9 / 9 / 8                  | 39 / 73                           |
| macOS   | 101 / 357 / 402     | 245 / 599 / 790    | 15 / 20 / 16               | 344 / 433                         |

8 MiB was the fastest each way on all three, so the app uses it (`DESKTOP_PIECE_BYTES`). JSON numbers stand for Tauri's postMessage fallback, which carries a body that way ([lib.rs](../../apps/desktop/src-tauri/src/lib.rs), `body`): the writing side measured through the app's protocol with a JSON body; the reading side in the fallback was not measured.

**A presentation of test release 28** (the build of 7cede77, with an image file and a video, stored in a browser profile on the disk) opened from the store in this build, in Chromium and Firefox, with both assets as Blobs, right by their ids (a test run once by hand, not kept: it needs the old build).

## Decision

### The store

`StorageBackend` gets operations for content of any size: `createBlob(key, blob)` (create if absent; the content is read a piece at a time), `readBlob(key)` (a handle to what is stored), `size(key)`, `readRange(key, start, end)`, and `blobHandles` (true where a handle is the store's own and the session may keep it). IndexedDB puts the `Blob` itself with `add` after `count`, in one transaction, so a stop stores nothing of it, and the browser keeps it in a file of its own: the page's memory does not rise by the file (a). The memory store reads in pieces (`chunkBytes`), and can tear a write at any piece or stop between pieces. The app writes the pieces to a temporary file, flushes it, and links it to its name (a hard link, which fails if the name exists; a copy where the file system has no links), as `create` does (`store_begin`, `store_append`, `store_commit`, `store_abort`; `store_size`, `store_read_range`).

Values stored as bytes (every asset stored before this, and the app's `.k` files) are read by the same operations: `readBlob` makes a `Blob` of them, `readRange` slices them (rule 6).

### The id, the CRC-32 and the facts

An asset's id (SHA-256) and its CRC-32 are worked out in one pass, a piece of 4 MiB at a time (`digestBlob`). Web Crypto cannot do it: `digest` takes the whole content at once ([Web Crypto API, `digest`](https://w3c.github.io/webcrypto/#SubtleCrypto-method-digest)). It runs on the page's thread, which it holds for at most about 30 ms at a time (b); a worker is no faster.

When an asset comes in (`putAsset`, a new document from a file, a reusable, a copy between documents): its id from the content given, `createBlob`, then the store's copy is read back a piece at a time and checked against the id (rule 8). Only then are its size and CRC-32 written beside it, at `doc/<slot>/af/<id>` (a frame of kind 3 with the JSON `{size, crc32}` and no payload). The facts are a cache: a copy whose facts are missing, unreadable or of another size is checked again the next time it is needed (when it is copied to another document), and a copy that fails is removed with its facts. Two tabs storing the same asset: the one that loses gets `false` from `createBlob`, and the copy there is checked and taken. A torn copy (a store that is not atomic) is found by the check, removed, and stored again once; then the asset waits in the session.

### The session

The session keeps only what the store has not taken (a full or failing store), as the `Blob` it was given, and stores it later; and, where `blobHandles` is true, the handles it has given out, so that saving as a file works while the store does not answer (rule 5). `getAsset` gives the store's handle without reading it; it is the handle, not the `Blob` given, that the players and everything else get, since the given one may be a part of the user's file (rule 4). `isStored(id)` says whether an asset is still waiting. `hasAsset` asks for the size only.

Saving as a file reads each asset the document refers to, checks it against its id, and writes it. An asset the session cannot get, or whose copy fails the check, is left out of the file, named in the notice `save-assets-left-out`, and a failing copy is removed from the store. A handle the store no longer backs (WebKit lets go of a stored `Blob`'s data once its key is removed) is dropped, and the store is read once more. An asset too large for the memory gives `save-out-of-memory`, and the file is not written.

### The extension interface, 2.0

`AssetStore.put` takes a `Blob` and `get` gives one; `ImportSource.blob()` gives the file as it is, beside `bytes()` and `chunks()`; `ExportAssets.get` gives a `Blob`. This breaks extensions written for 1.x (allowed, D13). The interface names no environment, so `transfer.ts` declares the part of `Blob` it uses, which merges with the browser's or Node's; tests make one with `blobOf` from `@galatsa/extension-api/testing`. The media importer hands the file on unread, after reading its headers (`readMediaFacts`: the start of the file, and for MP4 and QuickTime the box headers on the way to the index and the index itself, so an index at the end costs a few reads). The editor's asset store no longer makes `Blob`s of bytes; previews stay bytes.

### No limit on a file's size

`MAX_IMPORT_BYTES` (256 MiB) is gone. An importer that reads a whole file (an image, a PDF, a PowerPoint file, a font) can fail to get the memory: the file is named in `import.outOfMemory`, and nothing of it is inserted. The limit of 100 files per import stays.

### The app

The app's store does not give its own handles (`blobHandles` is false): `readBlob` builds a `Blob` in the page's memory, a piece of 8 MiB at a time. The players share one per asset (`MediaUrls`) and let it go when the last player lets go of its element, 10 s after it was last drawn ([0064](0064-video-and-sound.md)). So a video is in the page once while it plays, and not at all otherwise.

## Choices about the users' behaviour (Claude's)

- **A file the store has no room for is still inserted** and kept in the session; the user is told, with the file's name (`import.storeFull`: save the presentation as a file, and free some space). Saving as a file includes it, and it is stored when there is room.
- **A file too large for the memory where it has to be read whole** is not inserted, and is named (`import.outOfMemory`). A video or sound is never read whole, so this does not happen to them.
- **A damaged copy found when saving** is left out of the file and named, and removed from the store, so that inserting the file again stores a good copy. The file is written anyway: the rest of the work is not held back by one asset.
- **The page's thread works out the id** of a file coming in; importing 1 GB takes 13–18 s on Linux (two passes and the store's copy). A worker was no faster (b).
- **Without a profile on the disk** (a private window in WebKit), a `Blob` the browser will not store goes in as bytes, so the work is kept as well as the browser allows there; that costs the memory of the file.

## Deviations from the order

The users said on 2026-12-09 not to stop and ask (A33); these were chosen without them.

- **Changes to `packages/storage` beyond the text:** `digestBlob` is exported for the measuring page; the IndexedDB backend now reports a failed request's own error (before, the transaction's, which WebKit had not set at that moment, so the cause was lost); and a `Blob` the browser will not store is tried as bytes on any failure but a full store, not only on the errors known by name.
- **The contract's handle after removal:** Chromium and Firefox still read a handle whose key was removed; WebKit gives `NotFoundError`. The contract now asks that such a handle gives the content or fails, never other bytes.
- **Saving as a file reads each asset whole**, because the file writer takes bytes and the format is part 2's. Rule 2 holds everywhere else. (Solved by [0067](0067-saving-and-opening-in-pieces.md): saving and opening go a piece at a time.)
- **The test of fifty versions' room** (`versions.test.ts`) got a time limit of 30 s: alone it takes 1.4 s (1.2 s before), but more than 5 s when every test file runs at once. It measures room, not time.

## Known limitations

- **Saving as a file needs the memory of the largest asset** (above). Part 2 writes a file a piece at a time.
- **Two passes over a file coming in** (the content given, then the store's copy): 13–18 s for 1 GB in the browsers on Linux, 30–36 s on the macOS runner.
- **In the app, a video is in the page's memory once while it plays, and while it comes in** (the `Blob` built in pieces, for the try at playing it and its still picture), and reading it in costs time: 1 GB at 73–433 MB a second, by system (c). Solved by [0068](0068-playing-from-the-disk.md): the app plays a video or a sound from the disk through a server on 127.0.0.1, and tries it from there when it comes in.
- **The postMessage fallback** carries pieces as JSON numbers, at 8–31 MB a second (c). It is used only when Tauri's own protocol has failed in that session.
- **WebKit lets go of a stored `Blob`'s data when its key is removed**, so the handles the session keeps do not outlast the store there: if the store loses an asset, saving as a file leaves it out (rule 5), as it does in the app.
- **Chromium's player** took about 630 MB more while playing a 1080p video in these headless runs, whatever the file's size; with a graphics card it may be less (not measured).

## Alternatives considered

- **Keeping the bytes in the session** as before: the memory of every asset, twice for a video (D15).
- **Pieces as keys of their own in IndexedDB**: more keys and an atomicity of our own; `add` of a `Blob` is one transaction, and the browser keeps it in a file.
- **Working out the id in a worker**: the same speed (b), more parts; the page is held at most about 30 ms at a time, under the 50 ms the browsers count as a long task (the [Long Tasks API](https://w3c.github.io/longtasks/), from memory). It can move later.
- **Web Crypto's SHA-256**: ten times faster, but only of the whole content at once.
- **Pieces of 4 MiB in the app**: slower than 8 on all three systems (c).
