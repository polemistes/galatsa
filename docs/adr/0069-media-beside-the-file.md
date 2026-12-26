# 0069 Media beside the presentation file

- Status: proposed
- Date: 2026-12-09
- Code: the format's side in `packages/format/src/media-folder.ts` (names, the manifest's `external`, `readExternal`) and [0001](0001-document-model-and-file-format.md), section 8.4; in `packages/storage`: `media-folder.ts` (`MediaFolder`, `memoryFolder`, `directoryMediaFolder`, `copyMediaToStore`), `SlotInfo.media` (`layout.ts`), the session's `saveToFile({ media, mediaFolder, withoutMissing })`, `packToFile`, `useMediaFolder`, `refreshMedia`, `checkMedia`, `goesBeside` and `SessionStatus.media` (`session.ts`), `FileSource.mediaFolder`, `pickMediaFolder` and `canPickMediaFolder` (`files.ts`), the notices `save-media-folder-unavailable`, `save-media-in-file`, `save-media-missing`, `media-checked`, `media-check-failed`; in the app: `apps/desktop/src-tauri/src/media_folder.rs`, the `media_folder_*` and `store_copy_from_media` commands (`lib.rs`), `appMediaFolder` and `pathTarget(...).mediaFolder` (`apps/desktop/src/platform.ts`); in the editor: `EditorDocument.keepMedia`, `packToFile`, `pointOutMediaFolder`, `checkMedia`, the offer after a long save (`document.ts`), the status card (`ui/DocumentBar.svelte`), the choice in "Files in the presentation" (`ui/AssetsDialog.svelte`).
- Tests: `packages/format/src/media-folder.test.ts` (the four fixed tests of the format); `packages/storage/src/beside.test.ts` (29 tests: turning on, no rewrite, a stop at every piece, a damaged write, never written over, opening without reading, folder missing, renamed, wrong size and content, both places, a folder newer and older than the file, a crash, turning off, Pack, Save as, two files sharing a folder); `packages/editor/src/document.test.ts` ("media beside the file"); `cargo test` in `media_folder.rs` (10 tests); `tests/e2e/media-beside.spec.ts` (Chromium and Firefox); the app's check `beside` (`check.ts`, `scripts/desktop-check.ts`).

## Context

Every save writes the whole file again, and every opening copies every asset into the store ([0067](0067-saving-and-opening-in-pieces.md)): a presentation with 4 GB of video took 12 to 15 seconds to save on an SSD, more on a slow disk. F3-09b asks for the choice, per presentation, to keep the media in a folder beside the file, under fourteen rules from the plan (one file is the default; the file and the folder are the whole presentation together; nothing is ever written over or deleted in the folder; a missing folder costs no reference and is said; and so on).

## Decision

### The form in the file (locked from the first release)

The manifest names one folder: `"external": { "folder": "<name>" }` ([0001](0001-document-model-and-file-format.md), section 8.4). The asset's description in the document says nothing of where its bytes are: moving media between the file and the folder changes the file, not the document, so it never makes a merge or an undo step. The folder's name is a valid file name on Windows, macOS and Linux (checked against [Microsoft's naming rules](https://learn.microsoft.com/en-us/windows/win32/fileio/naming-a-file)), at most 255 bytes (ext4's limit). A media file's name is `<id>.<extension>`, the id the asset's (`sha256-<hex>`), the extension from its media type (`bin` for one the table does not know). A file without `external` is byte for byte what it was (`same-bytes.test.ts` unchanged).

The default name is `<the file's name without .galatsa> media` ("Talk media" beside "Talk.galatsa"); "Save as" a file of another name gives it a folder of its own.

### What goes beside

Every asset the document describes: image files, videos, sounds and fonts, as D20 (the users' decision) says. Their reduced versions (the images' and the videos' still pictures, [0012](0012-images-and-assets.md)) stay in the file, so a file without its folder shows every picture, smaller where only a reduced version is there, and the still picture where a video is missing; the presentation's own fonts fall back to the program's. An asset the document does not describe has no media type to name its file by, and stays in the file. So does the data a map is drawn from (since [0073](0073-the-map-element.md)): it is the program's own, there is no smaller version of it to show without the folder, and it is no larger than a photograph.

The first build of this package kept image files and fonts in the file, against D20; found in the package's own review of the plan and changed before it was merged. With it the save was found to leave out the reduced versions of what went into the folder, so a file opened without its folder had no still pictures; now they are written (`beside.test.ts`, "puts image files beside too, and keeps their reduced versions in the file", and `media-beside.spec.ts` checks `previews/` in the file).

### Writing to the folder (the program, never the page, in the app)

A media file is written under a temporary name (`.<name>.galatsa-tmp-<n>`), flushed, read back from the disk and checked against its id, and only then given its name, and only if the name is free (a hard link, which fails where the name is taken; on a file system without hard links, FAT and exFAT, a rename after a look that the name is free). Nothing in the folder is ever written over or removed but the program's own temporary files. A file of the wrong size or content is given another name (`<name>.damaged`, `.damaged-2`, …), never removed, and the whole copy written beside it. What cannot be written to the folder goes into the file (rule 1).

The app's program knows a folder only when the user picked it in the system's folder dialog, or when it is beside a file the user chose, under a name the format allows; the page names it by a number. A file's name comes from the page as an id and an extension, checked; a symbolic link in the folder is not followed. The media server ([0068](0068-playing-from-the-disk.md)) serves a folder's file only once it is registered, by a random key, never by a path in the address.

### Opening

Only the folder's list of files and their sizes is looked at. A video plays from the folder through the server (in Chromium, from the folder's handle); an image file's original or a font is read from the folder when it is needed (a picture larger than its reduced versions, text in an own font); nothing is copied into the store. "Check the media" reads every file through and checks it against its id, with progress and a way to stop it.

### Saving

A save with the choice on writes to the folder what it lacks (checked), then the file without them. When the folder is missing, the file is saved with every reference and the folder's name kept; what the session has goes into the file, and the folder is not made again. Turning the choice off ("All in one file") brings every media file into the store first, checked, then writes one file; one that is missing stops it, named, with "Go on without them". "Pack into one file …" writes a new file the user chooses with everything in it, and changes neither the presentation's file nor its folder.

### Browsers

Chromium can pick a folder ([`showDirectoryPicker`](https://developer.mozilla.org/en-US/docs/Web/API/Window/showDirectoryPicker): limited availability, needs a user's click; `startIn` takes a handle, so "Give access to the folder" starts beside the file). A browser has no way from a file to its neighbours, so after opening, the user gives access to the folder; Save as in a browser writes one file. Firefox and Safari save one file only, and "Files in the presentation" says so.

### The offer, and its number

After a save that took 10 seconds or more, of a presentation with media files, the program offers once per document to keep them beside the file (Claude's choice). Ten seconds is, by the measurements in 0067, about 3 GB on an SSD (4 GiB took 12 to 15 s) and much less on a memory stick: a wait the user notices at every save. A save that long is the assets' bytes in practice; the document itself is small next to them.

### Interface

Nothing here is seen by an extension. The interface is 2.2 in the same package because of the background sound (`MediaDrawRequest.across`, [0064](0064-video-and-sound.md)).

## Choices about the users' behaviour (Claude's, A33)

- The store keeps its copies of the media after they are written to the folder (the plan says "at the earliest"): the safest for the users' work; duplicates, templates, versions and the last good copy stay whole. A file opened from a file and a folder is not copied in; that is the gain.
- The choice is in "Files in the presentation", two named options with a sentence each; the offer after a long save has "Keep them in a folder" and "No thanks".
- When the user points out a folder with another name (they renamed it), the next save states the new name.
- No "Tidy" removes anything in the folder: two presentation files may share one.
- A folder is made only when the user turns the choice on or saves as a new file with it on; never in place of one that is missing.

## Known limitations

- A presentation reopened from the library, not from its file, does not find its folder by itself; the status says so and "Point out the folder" finds it.
- Rule 6 only in part: a duplicate or a template made in the library from a presentation opened from a file and its folder does not copy the media files into the store, nor refuse; its media are found only where the folder is pointed out, and its still pictures show meanwhile (not checked in a test). A presentation whose media came in here keeps them in the store (above).
- The folder beside the file is followed if it is itself a symbolic link (it may be the user's own link to another disk); links inside it are not.
- In a browser the folder must be given access again after each opening (the handle is not kept between runs).
- Chromium: renaming a file in a folder of the user's (`FileSystemFileHandle.move`) is checked only in the origin private file system (the test); whether it works on the disk in every Chromium version is not checked here. Where it does not, the write fails and the media go into the file (rule 1).
- In a browser without a file yet, the save dialog comes first, then the folder dialog; the browser may refuse the second as not following a click (not checked in a real browser: the tests replace the dialogs).
- On FAT and exFAT, between the look that a name is free and the rename, another program could make that name; the content would then be another's copy under our name, which "Check the media" finds.
- The program's temporary files in the folder are removed at the next save to it, also those of another program running Galatsa on the same folder at the same time.
- The message after saving with the folder missing says new media were put in the file also when there were none.
