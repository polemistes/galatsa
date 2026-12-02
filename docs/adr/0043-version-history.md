# 0043 Version history

- Status: proposed
- Date: 2026-12-02
- Code: `restoreVersion` in `packages/core/src/ydoc/restore.ts`, `replaceText` in `encode.ts`; `packages/storage/src/versions.ts`, the versions of `StorageSession` (`versions`, `versionPicture`, `readVersion`, `saveVersion`, `restoreVersion`, the version taken after a checkpoint and when the session closes) in `session.ts`, `DocumentStorage.copyVersion` in `storage.ts`, the notices `version-unreadable` and `version-not-saved`; in `packages/editor`: `versions.ts`, `ui/VersionsDialog.svelte`, the toolbar's button, the command `editor.shell/versions`, `EditorApp.openVersionCopy`, showing a version in the player (`Editor.present(request, version)`, `presentVersion` in `present.ts`), the messages `editor:versions.*`; `tests/e2e/versions.spec.ts`

## Context

The program kept the last good copy of a presentation ([0006](0006-storage.md)), never an older one. F2-10 asks for earlier versions: taken by the program by a rule, and named ones when the user asks; a list with the time and a picture; a version can be looked at, opened as a copy, or restored, and restoring keeps the presentation as it is first. Images are stored once across versions. A limit on room, with old versions the program took thinned out; named ones are never removed by the program. The versions live in the store and in the library folder, not in the `.galatsa` file, so the file that is shared does not grow (R10, T16). How restoring meets merging ([0001](0001-document-model-and-file-format.md) section 9.3) is decided here. D13: nothing older has to be read.

## Decision

### Restoring is ordinary changes

`restoreVersion(doc, version)` makes the document show what the version shows by changes written on top of it, record by record, so the document keeps its merge identity and copies of it elsewhere still merge (section 9.3):

- every element's, slide's and path's content (all but its revision and its delete marks) is set to the version's, key by key, and only what differs is written; a shared text keeps its identity (`replaceText`), so what is bound to it follows; an element's place (parent, rebase, position) is written whole when any of it changes, because undo judges a change of container against the positions the step wrote (section 10);
- what the version shows and the document hides comes back: the record's own delete marks are taken away, as a restore does, and those of the containers above it that the version has not deleted (it shows them, or has dissolved them: a group the version had ungrouped and that was grouped again by an undo and deleted since gives its members back; found by the review);
- what the version hides, or does not have, is removed with delete marks as a user's delete writes them;
- records the version has and the document lacks (a tidy up removed them) are made again under their ids, in a transaction of their own and removed, as every new record is (section 10), and the local step brings back those the version shows;
- the title, the settings and the asset descriptions the version has are set too; the document's id and lineage stay.

The work tracker records it as work like any edit (section 5.5), so a restore beats an older delete from a copy that was offline. The editor runs it in its undo manager's `group()`: one undo takes it back.

**Measured** with the core's random scenario (three users, random operations, undo, partial syncs, tidy up; versions taken during the run): restoring version _k_ on a fork of the result gives exactly what the version showed (compared as `purgeSnapshot`: what a user sees, without revisions and marks) in 994 of 1000 seeds, run once by hand; the six others are the limitation below. One undo then gives back exactly what was there before, except where records were made again (below). The test runs 40 seeds in `pnpm test`.

### Where versions are kept

Beside the document in the store (0006, section 4), under keys of their own:

```
doc/<slot>/v/<id>    what a version is (JSON): when, kind, name, title, size, state vector
doc/<slot>/vd/<id>   the version: a framed Galatsa file without assets (a checkpoint's frame)
doc/<slot>/vt/<id>   the document's picture (0033) when the version was taken
```

The id starts with the time, so ids sort by time. The content is written first, then the picture, then the description with `create`; removing goes the other way. A version exists once its description does, so a write cut short leaves nothing that counts; content without a description that is more than ten minutes old goes when the versions are listed. The desktop app keeps its library as files through the same keys (0036), so its versions are in the library folder.

Assets are stored once per document (0006, section 4.4) and never removed while it exists, so every version finds its images there without a copy. **Measured** (`versions.test.ts`): a presentation with 200 image files of 20 kB takes 4.3 MB in the store; fifty named versions of it take 3.4 MB more, under the document's own room, so under twice it in all (the package's criterion). Photos are larger than 20 kB, so the share of the versions is usually far smaller.

A version that the program takes reuses the bytes of the checkpoint it follows, so it costs a write, not the encoding of the file.

### When the program takes one (T23)

- **While the user works:** after a checkpoint, when the newest version the program took is at least ten minutes old and the document has changed since the newest version. Changed is told by a fingerprint of the Yjs state: the state vector (what was added) and a checksum of the delete set (what was taken away, which the state vector does not count; the review found that a session with only deletions got no version).
- **When the presentation is closed:** the state of the last checkpoint, if it has changed since the newest version. If the newest version the program took is younger than ten minutes, the new one takes its place, so the end of every session is kept and there is still at most one per ten minutes. It is written after the closing has made sure everything is stored, with a time limit of its own, so a store that is slow with it never makes the closing report work as not stored.
- **Before a restore:** the presentation as it is, kind "restore", with the version restored noted. If it cannot be kept, nothing is restored.

### Which are kept (T23)

Of the versions the program took: all from the last 24 hours; the newest of each day for 30 days; the newest of each week before that. Then, while they take more than 100 MB in all (the content, not the images), the oldest go, never the newest two. Named versions are never removed by the program; they go with the presentation.

### The dialog

"Version history …" (a toolbar button with a clock, and the command search) lists the versions, newest first, each with its time, its name or how it came about, and its picture, and:

- **Show** plays the version in the player, over its snapshot, read only (`presentVersion`): nothing reaches the document.
- **Open as a copy** stores a new presentation with the version's content and a new identity (`DocumentStorage.copyVersion`, as `duplicate` makes one, 0033), named "Title (version of <time>)", and opens it in place of the open one.
- **Restore …** asks first, then keeps the presentation as it is and restores (above); the version kept is then first in the list.
- A name and **Keep this version** keep the presentation as it is now.

## User behaviour (Claude's choices)

- When versions are taken and kept: T23, as the users chose; the version taken when a presentation closes, in place of one younger than ten minutes, is Claude's addition so that the end of every session is kept.
- 100 MB for the versions the program took, per presentation, and the newest two always kept.
- "Show" plays the version in the player rather than opening it in the editor: it cannot be changed by mistake, and the player can show the whole canvas (the overview) and every slide.
- A copy is named "Title (version of <time>)" and opened at once.
- Restoring asks once. Undo takes it back; the version kept before is the way back after the undo history is gone.
- The dialog is reached from the toolbar (beside saving) and the command search.

## Known limitations

- **An element that survived a delete of its container.** When the version shows an element inside a container the version has deleted (it survived the delete through another user's work on it, 0001 section 5.5), and the container has to be deleted again, a delete written now hides everything in the container, so that element is hidden too. This comes only from two users working at once (6 of 1000 random seeds).
- **Undo after records were made again.** Records that a restore made again (a tidy up had removed them) stay in the document, removed, after an undo. A slide that followed such an element has its area again, where the player had nothing to show before. Nothing is lost.
- "Show" is the player: it cannot show what is not on a path but the overview and moving around show the whole canvas.
- A version taken while another tab works on the same presentation may be taken twice in the same ten minutes.
- The time of a version is the clock of the machine that took it.
- Versions of the kind "restore" are thinned like the automatic ones: after a day, the way back from a restore may be gone (the undo history is gone by then too).
- Discarding changes (opening the file again in place of the stored copy, 0006) removes the stored copy and its versions with it.
- Versions cannot be removed by hand; named ones stay until the presentation is deleted.

## Tests

- `packages/core/src/ydoc/restore.test.ts`: moving, renaming, deleting, typing, adding, a removed path, the title, a setting, and a tidy up restored, as one undo step, with undo and redo; a restore of the document as it is changes nothing; another copy merges with a restored one; the random scenario (above).
- `packages/storage/src/versions.test.ts`: which versions are kept (days, weeks, room, named ones); one per ten minutes while working and the end of a session; none when nothing changed; a named version and a restore that keeps today's first, and opened again after; a damaged version changes nothing; the program stopped before every write of a restore gives the state before or after; fifty versions of a presentation with 200 image files.
- `tests/e2e/versions.spec.ts` (Chromium, Firefox, WebKit): keep a named version, change, restore (asked first, today's version listed), one undo, show in the player, open as a copy.
