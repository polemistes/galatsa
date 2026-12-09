# 0067 Saving and opening a file a piece at a time

- Status: proposed
- Date: 2026-12-09
- Code: in `packages/storage`: the file's targets and sources (`files.ts`: `OpenedFile`, `FileWriter`, `SavePart`, `Progress`, `openFileSource`, the errors), writing a plan and checking it (`stream.ts`: `writeFileParts`, `checkWritten`, `skeletonHash`, `fileSkeletonHash`), one way to save for a session and for an export (`save.ts`: `writeDocumentFile`), the session's save (`session.ts`), opening, copies and exports (`storage.ts`: `openFile`, `#newSlot`, `#markOpening`, `recoverable`, `exportFileTo`), an asset copied from a file into the store (`assets.ts`: `copyAssetFromFile`), the backend's optional `copyFromFile` and `copyKey` (`backend.ts`), `largeFileTold` (`layout.ts`), six notices; in `packages/format`: `Crc32` in pieces (`zip.ts`); in `packages/editor`: progress and Cancel for opening (`app.ts`, `EditorUi.svelte`) and saving (`document.ts`, `DocumentBar.svelte`), closing waits for a save, the check before discarding changes (`recovery.ts`), Blobs in an export (`export.ts`); in `packages/extension-api`: `ExportOutput.writeBlob`, interface **2.1**; in `packages/extensions/share-copy`: the copy planned, its originals written as handles; in the desktop app: the store's copy from a file and within the store (`apps/desktop/src-tauri/src/store.rs`), saving from a plan (`userfile.rs`), the commands (`lib.rs`), the page's side (`apps/desktop/src/platform.ts`), the check `large` (`check.ts`, `scripts/desktop-check.ts`); a measurement started by hand in `.github/workflows/desktop.yml` (`measure_files`).
- Tests: `packages/storage/src/streaming.test.ts`; `apps/desktop/src-tauri/src/store.rs` and `userfile.rs` (`cargo test`); `tests/e2e/large-file.spec.ts` (Chromium, Firefox); the measurements `tests/e2e/large-file-measure.spec.ts`, `bench/src/large-file.ts` with the app's check `large`.

## Context

Part 3 of F3-09c (large files; [0065](0065-assets-as-blobs.md) is part 1, [0066](0066-file-format-in-parts.md) part 2). After part 2 the format can plan a file without its assets' bytes and read one from a source of ranges, but saving still built the whole file in one buffer, and opening read the whole file into one. A presentation with a video of a few GB could not be saved or opened. This part makes saving and opening go a piece at a time, so that no asset is ever whole in memory, and the users can see how far it has come and stop it.

The package's rules (the plan, F3-09c) apply; the ones this part leans on: one place for an asset's bytes (1), no whole buffer (2), the order of writing in [0006](0006-storage.md) section 4.6 (3), handles from the store and not from the user's file (4), saving as a file is the way out (5), a file under 4 GiB is written byte for byte as before (6), and every asset checked against its id and CRC-32 when it is copied (8).

## Decision

### Saving

**The plan.** `writeDocumentFile` (`save.ts`) gathers the assets the document refers to, each as its facts (size and CRC-32, kept beside it in the store since 0065), its key in the store, and a way to get a handle to it. It then plans the file with `planGalatsaFile` and writes the plan to the target (`writeFileParts`, `stream.ts`). The planning is synchronous, right after the assets are gathered, and the document's state at that moment is what the file holds: a change made while the file is written counts as not saved (`whole`, as `saveToFile` already told). Every update of the document counts, this session's own and those brought in from another tab (`#updates`, not only the session's own `#changes`): a file that lacks another tab's change is not marked as the stored document's equal (no `fileHash`, the slot still unsaved), so that tab closing first cannot leave the slot saying it matches the file. If the document changed while the assets were being gathered, they are gathered again (up to three rounds), so that an asset added meanwhile is in the file. The session's save and `exportFileTo` (a stored document, not open) go the same way.

**How a target writes it.** A target can do one of three things, tried in this order:

1. `writeParts(parts, control)`: the target writes, checks and puts the file in place itself. The app (below).
2. `writer()`: a writer that takes pieces and puts the file in place only on `close()`. The browser's File System Access API (`createWritable()`): the bytes the format made are written as they are; an asset is read from its handle in the store 4 MiB at a time (`CHUNK_BYTES`), its CRC-32 made on the way, and each piece written as bytes. After an asset's last piece its CRC-32 is compared with the one it was planned with; a copy that changed since it was checked (`AssetChangedError`) aborts the writer before `close()`, so the user's file is never replaced by one with a damaged asset in it, as in the app. Claude's choice: the page reads each piece once, for the CRC-32 and the write, rather than handing the browser a slice of the handle and reading it a second time. Nothing reaches the file before `close()`: the browser writes a temporary file and replaces the user's on close ([MDN, `createWritable`](https://developer.mozilla.org/en-US/docs/Web/API/FileSystemFileHandle/createWritable)), and `abort()` only releases the lock, so the file stays as it was (the standard's abort and close algorithms). On any error, or Cancel, the writer is aborted.
3. Otherwise (a download): one Blob of the bytes and the assets' handles, which the browser reads itself, given to `writeBlob`. A download cannot be read back (0006 section 6), so before it starts each asset's handle is read through once, a piece at a time, and its CRC-32 compared with the plan's (rule 8: checked when it is written to a file); a copy that changed is handled as below (removed if damaged, the file made again without it, and named). This costs one pass over the assets, without holding any of them whole.

**The check after writing.** A target that can be read is read back in one pass, a piece at a time (`checkWritten`): the bytes the format made are compared byte for byte; for each asset, the CRC-32 of what stands in the file is compared with the one kept since the asset came in. This finds a fault in the writing itself; a copy in the store that has been damaged since it was checked (a disk's fault) is found before the file is put in place, by the writer's own CRC-32 (above), the app's program, or the pass before a download (below). Such an asset (`AssetChangedError`) is then checked in the store against its id; a damaged copy is removed, and the file is written once more without it, with the notice that names it, as part 1 does for an asset found damaged before saving. A file that reads back differently in its own bytes is `save-verify-failed`.

**The app.** The bytes of an asset never pass through the page. `pathTarget.writeParts` (`platform.ts`) sends the bytes the format made to the program in pieces of 8 MiB (the size part 1 measured as fastest, 0065), and for each asset only its key, id, size and CRC-32, in calls of 64 MiB each (`DESKTOP_COPY_BYTES`; the program reads at most that in one call, and the size only sets how often the progress moves and how soon Cancel is seen). The program (`userfile.rs`) writes a temporary file next to the user's (a symbolic link is followed, the file's permissions are kept, as `replace_user_file` did), copies each asset from its file in the store while it makes its CRC-32, and refuses one whose copy is not the size and CRC-32 the plan says (`asset-changed`). Then it flushes the temporary file to the disk, reads it through and checks it as above (each run of bytes against the SHA-256 they had when they came; each asset against its CRC-32), in calls that read at most 64 MiB, and only then renames it over the user's file and flushes the folder. A save that fails, is stopped or finds a fault removes the temporary file; the user's file is as it was. An asset the store has not taken (it is only in the session) goes as bytes through the page, in pieces, with its CRC-32 made on the way and checked at the end. An export (`writeBlob`) goes the same way, a piece at a time, instead of as one buffer.

**Saving over the file it was opened from** (the package's trap): no part of the plan is a slice of the user's file. In the browser the assets are slices of the store's handles; in the app the program copies them from the store. Opening copies every asset into the store first (below), so the plan never needs the file it replaces.

**The time limit** (`storeWait`, 0006 section 6) applies to the store's small answers about each asset (its facts and its size, a handle), not to writing the file, and not to checking a copy against its id, both of which take as long as they take. An asset whose facts are not kept beside it (stored by a version before 0065, or its record damaged) is checked when it is first saved to a file: the whole copy is read, which for a large video takes longer than any time limit, so the check runs without one, reporting its progress (the bytes checked of the copy's size) and stopped by Cancel. Three answers are kept apart (`#assetForFile`, `session.ts`):

- **The store says it has no copy, or only a damaged one** (or fails with an error): the asset is left out and named (`save-assets-left-out`), as rule 5 says, unless the session holds a handle to it that is whole.
- **The store does not answer in time** about the asset, and the session holds no handle to it: the save fails with `save-store-no-answer`, which names the asset and says that the file you had is unchanged; nothing is written. A file is never written without an asset only because the store was busy (in IndexedDB everything is in one object store, so a read waits behind a large write). Claude's choice (A33): failing keeps the old file, which may hold the only other copy; the user can save again a moment later.
- **It answers**: the copy is written, a piece at a time.

**`fileHash`** (which tells a file opened again, 0006) is the SHA-256 of the file without its assets' content (`skeletonHash` of the plan's bytes; `fileSkeletonHash` of a file read from the disk, the assets' ranges left out). The directory names each asset by its content and holds its CRC-32, so two files with the same bytes outside the assets hold the same presentation. A slot made before has the hash of the whole file; its file is opened once more as a new slot, which is harmless. Since the hash leaves out the assets' content, it does not tell whether the stored copy still has them: before a file is sent to its stored copy, the store is asked for the size of each asset the file has (`#hasAssets`, `storage.ts`); if one is missing or of another size (a damaged copy removed since), the file is opened as a new slot from its own, whole copies.

### Opening

`openFile(source, control)` asks the source for a file it can read in ranges (`openFileSource`: the browser's `File`, with `slice`; the app's path, read through the program; for a source that can only give its bytes, those bytes). The format reads the directory and the small entries (`readGalatsaFileFrom`), and each asset is then copied into the store, before the slot's description and checkpoints are written (rule 3):

- **Browser:** the asset's slice of the `File` goes to the store as it is (`createBlob`), and the stored copy is then read through and checked against its id and the CRC-32 the file gives (`checkStored`).
- **App:** the program copies the asset from the user's file into the store (`copyFromFile`, `store_copy_from_file`), and makes its SHA-256 and CRC-32 in the same pass; the key is made only if the SHA-256 is the asset's id (`commit_checked`).

An asset that is not what its id says is left out, and the file opens with the notice `assets-damaged`, as before. Progress counts each asset twice (copied, checked). Cancel, or an error, removes everything of the new slot; the open document stays.

**A program stopped while opening.** Before the first asset is copied, the opening writes a session record for the new slot with a liveness hold and heartbeats (`#markOpening`), and removes it when the slot is done. At the next start, `recoverable()` first removes every slot that has no checkpoint and no running session (`#removeUnfinished`): what an opening left half done. A slot being opened by another tab at that moment has its running record and stays.

### Copies in the store

A copy of a presentation in the store (a version opened as a copy, a template, a duplicate) needs its own copy of each asset. In the browser it is made from the store's handle, as before. In the app the program copies the file within the store and checks it against the id as it passes (`copyKey`, `store_copy_key`), so the page never holds the asset; if that fails, the copy goes through a handle as before.

### Progress and Cancel, in the editor

- **Opening a file**: a card at the top of the canvas, "Opening "…"… 42%", with _Cancel opening_ (`app.state.reading`, `app.cancelOpen()`). The open document stays meanwhile and can be worked on. A second file chosen while one is read stops the first.
- **Saving**: the save status says "Saving as a file… 42%", with _Cancel saving_ beside it (`document.state.savePercent`, `cancelSave()`). The user can go on working while the file is written (D20).
- **Closing waits for a save** that is running (the save can still be cancelled meanwhile), and the browser asks before leaving the page while one runs.
- **FAT32**: after a file of 4 GiB or more is saved, the notice `save-large-file` says once per file (per slot and file name, `largeFileTold`) that a memory stick formatted as FAT32 does not take it. A write that fails where the file reaches 4 GiB less one byte, or with the system's "file too large" (EFBIG on Linux and macOS, [write(2)](https://man7.org/linux/man-pages/man2/write.2.html)), is `save-file-system-limit`, which says that the file system there does not take files that large, not that the disk is full.

**Interface 2.1.** `ExportOutput.writeBlob(blob)` is new and optional: an exporter may write an asset's handle, and the host passes it on to the file without reading it. The share copy uses it for its originals (and writes the Blob's bytes in pieces of 4 MiB where a host has no `writeBlob`). Nothing else in the interface changed; extensions written for 2.0 work unchanged.

### Numbers and their reasons

- 0xFFFFFFFF, the largest file FAT32 takes: Microsoft's table of file systems gives 4 GiB as FAT32's largest file ([File system functionality comparison](https://learn.microsoft.com/en-us/windows/win32/fileio/filesystem-functionality-comparison)); that the exact limit is 4 GiB less one byte, since a file's size is a 32-bit field, is from memory of the FAT specification.
- 4 MiB pieces in the page (`CHUNK_BYTES`, from 0065), 8 MiB per call of bytes to the program (measured fastest in 0065), 64 MiB per call the program copies or checks (`MAX_RANGE` of the store's reads, 0065; above it only the progress and Cancel get coarser), 1 MiB buffers in the program (enough for the disk to be the limit, small enough not to matter).

## Choices about the users' behaviour (Claude's)

The users were away and said not to stop and ask (A33); these were chosen without them, and are theirs to change.

- **A store that cannot take a file's assets refuses the opening.** The file is not opened (`open-storage-full`, `open-storage-failed`); the open document stays, nothing is kept. 0006 section 7 says a full store never keeps a document from opening, but a slot without its assets would break rule 3, and keeping gigabytes in memory would break rule 2. Rule 3 wins: the file is safe on the disk, the user is told to make room.
- **Cancel for saving too**, not only for opening: a save of several GB should not hold the user. A cancelled save leaves the file as it was (`save-cancelled`), and the work stays in the store.
- **A second file chosen while one is being read stops the first**: the user chose another; the stopped one leaves nothing.
- **A save running counts as work that would be lost** when the page closes: the browser asks first. Nothing would be lost from the store, but the file the user expects would stay as it was.
- **The FAT32 notice is told once per file**, kept per slot and file name, not after every save.
- **The progress counts writing and checking** (twice the file's size), so the bar does not stand at 100% while the file is read back.

## Deviations from the order

- **Copies in the store in the app** (`copyKey`) and **exports written in pieces in the app** (`writeBlob`) were not named in "Leverer"; they are what "exportFile, the share copy and the versions go the same way" needs where the page would otherwise hold the asset.
- **The share copy in the app** still gets the originals as the store's handles in the page, which in the app are made in the page's memory a piece at a time (0065); it no longer reads them into one buffer, but its memory still grows with a large video there (known limitations).
- **`packages/format`** changed only in moving the CRC-32 that goes a piece at a time there (`Crc32`), from storage; the file form did not change.

## Measurements

Opening a file with one asset, saving it over itself, and opening it again; the memory is of the whole program (the browser's processes, or the app's process and its web view's), sampled every quarter of a second, base before opening and the highest seen during each.

**App, Linux** (local machine, Arch Linux, WebKitGTK, under Xvfb, a debug build with the hashes optimised as in the checks; the files on an SSD with the operating system's file cache warm; `GALATSA_LARGE_GIB=1,4 scripts/desktop-check.ts`, check `large`):

| Asset | File bytes    | Open   | Save over itself | Open again | Memory: base → highest                        |
| ----- | ------------- | ------ | ---------------- | ---------- | --------------------------------------------- |
| 1 GiB | 1 073 743 509 | 1.4 s  | 2.1 s            | 2.7 s      | 315 MiB → 319 (open), 325 (save), 329 (again) |
| 4 GiB | 4 294 969 097 | 11.4 s | 14.9 s           | 13.7 s     | 288 MiB → 298 (open), 309 (save), 326 (again) |

The file over 4 GiB was saved and opened, its asset read back outside the app and checked against its id and CRC-32 (`bench/src/large-file.ts check`), and the FAT32 notice was given.

**Browsers** (the same machine, headless, a profile on the disk; `large-file-measure.spec.ts` with `LARGE_MEASURE_GIB=1`; memory is PSS of the browser's processes, shared pages counted once). Chromium saves to a file of the origin private file system, written a piece at a time and read back; Firefox has no File System Access API and saves by download, which is not read back.

| 1 GiB asset | Open   | Save  | Memory: base → highest during open, save → after save |
| ----------- | ------ | ----- | ----------------------------------------------------- |
| Chromium    | 10.5 s | 3.1 s | 324 MB → 488, 446 → 341                               |
| Firefox     | 8.6 s  | 1.7 s | 692 MB → 1251, 652 → 640                              |

The memory comes back to where it was after each step, so nothing of the asset is kept; the highest point during opening is not "a few pieces" in either browser: +164 MB in Chromium and +559 MB in Firefox. The likeliest reason (not proven) is that each 4 MiB piece read for the check is a new `ArrayBuffer`, freed only when the garbage collector runs, which Firefox does later; the save, whose download is not read back, rises by nothing in Firefox, and Chromium's save, which is read back, by +122 MB. A file of 1 GiB held whole would add at least 1 GB.

**The app on GitHub's Linux machine** (job `measure_files` of `desktop.yml`, run 48323567216, debug build, Xvfb):

| Size  | Open   | Save   | Open again | Memory (base → peak) | Notice            |
| ----- | ------ | ------ | ---------- | -------------------- | ----------------- |
| 1 GiB | 4.8 s  | 3.6 s  | 3.5 s      | 441 → 534 MiB        | none              |
| 4 GiB | 13.7 s | 12.1 s | 11.8 s     | 450 → 515 MiB        | `save-large-file` |

Both files were checked outside the app afterwards; the 4 GiB file is 4 294 969 096 bytes, over 4 GiB.

**The app on macOS and Windows**: not measured yet. The run above was cancelled on both before their checks ended, when the full test set was started on the same branch (the workflow lets only one run per branch go on). The job is started again with `gh workflow run desktop.yml --ref <branch> -f measure_files=true` when no other run of `desktop.yml` goes on for the branch.

What this means for the users: every save writes the whole file again, as before, and every opening copies every asset into the store. A presentation with 4 GB of video takes about 15 seconds to save and as long to open on a fast disk, and more on a slow one or a memory stick. That is why media next to the file (F3-09b) is still useful.

## Known limitations

- **No progress while IndexedDB stores a slice** of the user's file (`createBlob` is one step to the page); the bar moves per asset there, and in its check.
- **Cancel is seen between pieces**: within 4 MiB in the page, 64 MiB in the program.
- **The reduced versions and the thumbnail are bytes the format makes**, read into memory to be written (they are small: pictures).
- **The share copy in the app** holds the originals as Blobs in the page's memory (0065's handles in the app), not as one buffer. Playing from the disk ([0068](0068-playing-from-the-disk.md)) gives the players an address, not a Blob, so it does not change this; letting the program copy the originals from the store, as saving does, is a later step.
- **A temporary file next to the user's** stays if the app is killed in the middle of a save (`Talk.galatsa.tmp-<process>-<n>`); the user's file is whole. The program cannot find it again at the next start, since it does not keep where the user saved.
- **The check before discarding changes** reads the file's document, and the discard opens the file again; a file changed in between is the one opened, and its assets are checked as always.
- **Disk space**: saving needs room for a second copy of the file next to it until it is renamed, and opening a copy of every asset in the store.

## Alternatives considered

- **Checking with SHA-256 after writing**: the id is a SHA-256 of the asset, but the CRC-32 kept since it came in catches the same faults of a copy and is several times faster; the plan says CRC-32 (Leverer 2).
- **Writing the file in place in the app**, without a temporary file: faster by one copy's worth of space, but a stop in the middle would leave the user's file cut.
- **Letting the page stream the assets to the program in the app**: the bytes would pass through the web view, which the plan forbids, and would be slower.
- **A wider `ExportOutput.write(Uint8Array | Blob)`** instead of `writeBlob`: hosts and tests written for 2.0 that keep chunks as bytes would break.
