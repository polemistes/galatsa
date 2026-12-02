# 0033 The start page and the library, part 1

- Status: proposed
- Date: 2026-12-02
- Code: `PresentationLibrary`, `DocumentStorage.thumbnail`, `rename`, `duplicate`, `tidy`, the faster `list()`, `isEmptyDoc`, the identical file opened again (`importFile`) in `packages/storage/src/storage.ts`; `SlotInfo.unsavedToFile`, `fileHash`, `empty` and the key `doc/<slot>/thumb` in `layout.ts`; `StorageSession.putThumbnail` in `session.ts`; `recent.ts` (`RecentFiles`, `indexedDbRecentFiles`); `FileSource.handle` in `files.ts`; `isStoragePersisted` in `indexeddb.ts`; tests in `library.test.ts`. In `packages/editor`: `library.ts`, `library-thumbnail.ts`, `ui/LibraryPage.svelte`, the phase `"library"` and `showLibrary`, `newPresentation`, `openRecent` in `app.ts`, the toolbar button, `DocumentOptions.onSavedTo`; the messages `editor:library.*`. `apps/web/src/main.ts` (where the page starts). `tests/e2e/library.spec.ts`.

## Context

The program could not show what the browser stores ([0027](0027-the-web-edition-offline-and-installable.md)); every start made a new, empty presentation, so the store filled with unused ones the user never saw. F2-09a asks for a start page, "My presentations", with a picture, the name, when each was last changed and whether it is saved as a file; open, new, rename, duplicate, delete after a question, search by name; recent files where the browser can keep them; the rule for removing old working copies ([0006](0006-storage.md), section 11 item 4) and the request to keep the store (item 3); and the library behind an interface, so that the desktop app (F2-07a) can keep it in a folder and a server can keep it in step (phase 4).

## Decision

### The library is the store, behind an interface

`PresentationLibrary` (`packages/storage`) is what the start page uses: `list`, `thumbnail`, `rename`, `duplicate`, `deleteDocument`, `tidy`. `DocumentStorage` implements it over any `StorageBackend`, so the desktop app gets the library in a folder by giving `DocumentStorage` a backend over that folder (0006, section 3; `checkBackendContract` is ready for it), with nothing else to build. A library kept in step with a server can implement the same interface. Opening and creating stay with `DocumentStorage`, which hands out sessions.

### Listing opens nothing

`list()` lists the keys once, then reads every description (`doc/<slot>/info`) and every session record at once, and asks the Web Locks API once for all sessions (before: one read after another, and one lock query per presentation). It never reads a checkpoint, a journal entry or an asset; the start page then reads the pictures. `library.test.ts` checks this with a backend that notes every key read: only `…/info` and `…/thumb`.

**Measured** with `tests/e2e/library.spec.ts` ("200 stored presentations…"): 200 presentations, each with a 400 × 250 JPEG picture, made through the storage layer in the page; then the page is loaded again and waits until 200 cards show, every picture decoded. In the same page, `library.list()` and then all 200 pictures, five times, median. Development server, headless, on the development machine, 2026-12-02:

| Browser  | `list()`, 200 | 200 pictures | Start page with every picture, from the page load |
| -------- | ------------- | ------------ | ------------------------------------------------- |
| Chromium | 13 ms         | 10 ms        | 0.5 s                                             |
| Firefox  | 10 ms         | 8 ms         | 0.9 s                                             |

The test fails above 5 seconds for the listing and the pictures together: a tripwire against a listing that starts opening presentations, not a measured limit.

### The picture

The editor draws it (`library-thumbnail.ts`) with its renderer's `renderRegion`, unchanged: all the content of the canvas with 4 % air, in a 400 × 250 JPEG (twice the size the card shows it at), and stores it with `StorageSession.putThumbnail` under `doc/<slot>/thumb`, beside the presentation, not in its checkpoints. It is drawn two seconds after the presentation opens and two seconds after editing pauses, and at once before the presentation is closed (to the start page, or for another one). An empty canvas stores an empty picture, and the card shows "No picture yet". A picture that cannot be drawn or stored is skipped: it is a convenience. `duplicate` copies it; deleting removes it with the rest.

### Saved as a file, exactly

The card says whether the presentation is in a file: "Only in the browser", "Saved to “name”", "Has changes not saved to “name”", or, for a download (which never counts as a save, 0006 section 6), "Downloaded as “name”". Before, a closed presentation's state was guessed from `changedAt > savedToFileAt`, and closing after a save writes a checkpoint, which made every saved presentation look unsaved. Now each session writes its exact state (`unsaved` of its record) into the description, `unsavedToFile`, at every checkpoint and save; opening uses it too. A description without the field (written by an earlier version) falls back to the old guess.

### Rename, duplicate, delete

- **Rename** opens the presentation, changes its title as an edit (`setTitle`), and closes it. The title is in the document, so a file saved later has it, and a tab that has the presentation open sees the new name at once, as any edit (0006, section 5). It costs an opening; for a large presentation that is about a second (0006, section 11 item 6).
- **Duplicate** reads the presentation (checkpoint and journal, so what another tab stored is in it) and makes `independentCopy` of it ([0001](0001-document-model-and-file-format.md), section 3.6): a new document id and a new merge identity (`lineage`, section 9.3), so the copy never merges with the original. It gets its own copy of every asset, every reduced version and the picture, and is not opened. The title is "Name (copy)". If the copy cannot be stored whole, nothing of it is left.
- **Delete** asks first, saying whether the presentation is in a file (the file is not touched) and that it cannot be undone. `deleteDocument` already refuses while a session runs anywhere, or while that cannot be told (0006, section 5); the card shows "Open in another tab" and its delete button is disabled. Whether another tab has it open is looked at again when the page comes into view and every five seconds.

### Removing old working copies (0006, section 11 item 4)

Two rules, and nothing is removed for its age:

1. **Unused new presentations go.** `tidy()` removes a stored presentation that has no title, no file (opened, saved or downloaded), no records of any kind (no element, slide, path or asset, also none removed since), and no session with it open or left behind. The description notes `empty` at every checkpoint (an O(1) count); for one written by an earlier version, only a presentation never changed since it was made is opened to look. The start page and the web page's start run it.
2. **A file opened again opens its stored copy.** When a file is opened whose name and bytes (SHA-256) are those the stored copy was last opened from or saved to, and that copy has not changed since (`unsavedToFile` false, no session), the stored copy opens rather than a second one. A file that reads with any warning is always opened as a new copy, so nothing a warning says (a damaged file) is lost to the reuse.

Why no age rule: with the start page, the stored presentations are the user's library, which the user sees and deletes. Removing ones that are old, closed and saved to a file (0006's sketch) would empty the library of work the user has not deleted, and the file may be gone. The two rules remove what grew without the user seeing it.

### Recent files

Where the browser has the File System Access API (Chromium), the handles of files opened or saved are kept in IndexedDB (`galatsa-recent-files`), ten at most, the same file once (`isSameEntry`). The start page lists them ("Recently opened files"); one opens from the disk as `openFile` does (the browser may ask for permission to read), so the presentation is the file as it is now; by rule 2 above, an unchanged stored copy opens. Elsewhere there is no list.

### Keeping the store (0006, section 11 item 3)

The editor still asks the browser once per run, when there is first work worth keeping (as before; Chromium decides without asking the user, Firefox may ask). The start page also says, while the browser has not promised to keep the store (`navigator.storage.persisted()`): "The browser may delete the presentations stored here if it runs short of space. Save the ones that matter as files, or ask the browser to keep them", with a button that asks (`persist()`), and then what the browser answered.

### Where the program starts

The web page starts as before with recovered work offered, then a presentation noted before an update (0027). Otherwise, without a `scene` parameter: if the store has presentations (after `tidy`), the start page; if not, a new presentation, so a first visit starts drawing at once. With any `scene` parameter (the tests use `scene=empty`) it starts in a new presentation, as it always did. The toolbar's first button, "My presentations", closes the presentation as closing does anywhere (the offer to save as a file first if not everything is stored, 0006 section 7.1) and shows the start page.

## Valg om brukeratferd (Claude's choices)

All are Claude's choices, made to be simple and easy to change once the users have tried them:

- **First start:** a new presentation when nothing is stored; the start page whenever something is.
- **After "Not now" in the recovery offer:** the start page, where the offered presentation is listed (before: a new presentation).
- **From an open presentation:** a button at the start of the toolbar, "My presentations" (a grid icon). It closes the presentation; there is no start page beside an open presentation.
- **New presentation** opens at once, untitled. An untitled presentation nothing was added to is removed when the start page shows (rule 1).
- **Name shown:** the title, else the file's name, else "Untitled presentation".
- **Picture:** all the content of the canvas (not the first slide), redrawn after a pause of two seconds.
- **Order:** most recently changed first. **Search:** every word typed must be part of the name or the file name, ignoring case.
- **Duplicate** is named "Name (copy)" and is not opened.
- **Delete** asks once (the recovery offer's delete asks twice, because that presentation may be the only copy of unsaved work).
- **Removing old copies:** only rules 1 and 2 above; nothing by age.
- **Keeping the store:** a notice on the start page while the browser has not promised, with a button to ask; the automatic request when work starts stays.
- **Recent files:** ten, Chromium only.

## Known limitations

- **Rename opens the presentation**, which takes about a second for a large one.
- **Several tabs:** the description is written by whichever session checkpoints last, so with the same presentation open in two tabs, "saved to the file" on the card follows the last one; exact once they close.
- **The picture** is the canvas, not what the first slide shows; elements a slide hides one at a time are in it. A presentation never opened since this version has no picture until it is opened.
- **Recent files** are Chromium's only; in Firefox and Safari the start page has no such list (every opened file is in the library anyway).
- **Rule 2 needs the same name and the same bytes**: a file renamed or saved by another program opens as a new copy.
- **The open status** of other tabs is looked at every five seconds; a delete in between is still refused by `deleteDocument`.
- **No mapper, labels, templates** (F2-09b).

## What changes for stored presentations (D13)

Nothing stored becomes unreadable: the description gets three new fields (`unsavedToFile`, `fileHash`, `empty`) and a presentation a picture key; descriptions without them read as before. What the users will notice: presentations stored by the trial versions are all listed on the start page (also the unused, empty ones every start used to make; rule 1 removes those that are empty and untitled), and none has a picture until it has been opened once.

## Tests

- `packages/storage/src/library.test.ts`: 20 presentations listed reading only descriptions and pictures; exact saved state after save and close, and after a change; rename, also reaching an open session; duplicate: new id, new lineage, `canMerge` false and `syncDocs` refused, its own assets and picture, changes on either side do not reach the other, the original deleted and the copy intact; delete refused while another program has it open; `tidy` removes only the untitled, empty, unopened, file-less one, and looks into an old description only when never changed; a file opened again reuses the unchanged copy, and not a changed or open one, nor one with other bytes; recent files once each, newest first, ten.
- `tests/e2e/library.spec.ts` (Chromium and Firefox locally; WebKit in GitHub): from a presentation to the start page with its picture and file state; a new unused presentation tidied away; rename; duplicate with a new document id; search; open the copy and change it; delete after a question (cancel first); the start page at the next start; the original unchanged. A presentation open in another tab: "Open in another tab", delete disabled and refused by the library; allowed once that tab closes. 200 presentations with the time (above).
- `tests/e2e/recovery.spec.ts`: "Not now" now leads to the start page.
