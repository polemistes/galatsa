# 0044 The library, part 2: templates, folders and tags, reusables, taking from another presentation

- Status: proposed
- Date: 2026-12-02
- Code: in `packages/storage`: `LibraryInfo`, `decodeLibraryInfo`, `libraryName`, `libraryTags` and the key `doc/<slot>/lib` in `layout.ts`; `setLibraryInfo`, `saveAsTemplate`, `newFromTemplate`, `readDocument`, the reusables' methods and `findAsset` in `storage.ts`; `reusables.ts`; the folder, tags and template of `StoredDocument`. In `packages/editor`: `library.ts` (folders, tags, filters), `ui/LibraryPage.svelte` (templates, filters, folder and tags), `reusables.ts`, `ui/ReusablesPanel.svelte`, `ui/TakeFromDialog.svelte`, the commands `editor.shell/reusables` and `editor.shell/take-from`, the toolbar's button, fragments dropped on the canvas (`dom.ts`), `EditorApp.newFromTemplate` and `saveAsTemplate`, the messages `editor:library.*`, `editor:reusables.*`, `editor:takeFrom.*`. The app's check "library" (`apps/desktop/src/check.ts`). `tests/e2e/library-part-2.spec.ts`

## Context

[0033](0033-library.md) built the start page. F2-09b asks for folders and tags, "Save as template" and "New from template", a collection of reusables (elements and frames the user uses often, dragged in from a panel), and copying frames and elements from another presentation without opening it. The users chose all four (T21). Approved when: a template gives a new, independent presentation; a reusable put into two presentations stores its image files once in each; tested in three browsers and in the app. D13: nothing older has to be read.

## Decision

### Folders, tags and templates are the library's own record

Each presentation may have a record `doc/<slot>/lib` (JSON: folder, tags, template), written only by the library, never by a session. The description that sessions rewrite at every checkpoint (`doc/<slot>/info`) stays theirs, so a presentation open in another tab cannot write over a folder given meanwhile. Listing reads the record where it exists, beside the description, and still opens nothing.

- **A folder** is a name on the presentation, not a thing of its own: a folder exists while a presentation is in it. One folder per presentation; no folders inside folders.
- **Tags** are names, each once (ignoring case), typed separated by commas.
- **A template** is a stored presentation marked as one. "Save as template" makes a copy of a presentation (as duplicate does, 0033: a new document id and a new merge identity) and marks the copy. "New presentation from it" makes a copy of the template, not marked, named as the template, and opens it: a new, independent presentation that never merges with the template. A template is opened and changed as any presentation ("Edit").
- Tidying up (0033, rule 1) never removes a template, or a presentation in a folder or with tags, however empty.

### Reusables are kept in the library, with their images

```
lib/r/<id>/info          name and time (JSON); the reusable exists once this does
lib/r/<id>/fragment      what was copied: the clipboard's fragment (JSON)
lib/r/<id>/picture       a small picture of it (JPEG)
lib/r/<id>/a/<asset id>  the bytes of its images, by content address
```

"Keep the selection" copies the selection as copy does (`galatsa.basics/copy`, the fragment the clipboard carries), with the bytes of every image it uses and a picture of it, under the name given. They are kept apart from any presentation, so a reusable works after the presentation it came from is gone. The fragment, images and picture are written first and the description last (`create`); removing goes the other way.

A reusable goes into a presentation as a paste: "Insert" puts it where a paste goes, and dragging its picture onto the canvas drops it there (the canvas now takes the clipboard's fragment type in a drop, as it takes files). Being a paste, it is one undo step, and its images are brought into the presentation's store by the paste's own step (`findAsset` now looks in the reusables too), by content address: once per presentation, however often it goes in.

### Taking from another presentation

"Take from another presentation …" (in the reusables' panel and the command search) lists the other stored presentations; one is read without being opened (`DocumentStorage.readDocument`: its checkpoint and journal, no session, nothing written), and the frames and elements at its top are listed by name (or kind). Those chosen, with everything in them, go in as a paste of `copyFragment` of that presentation; their images come from its store, as a paste between presentations always did.

### Where they are

The toolbar has a button with stacked cards for the reusables' panel. The panel stands beside the canvas and is not modal, so its pictures can be dragged onto the canvas. The start page shows the templates first, under "Templates"; then a choice of folder and a row of tags to filter by, where there are any; each presentation's card shows its folder and tags, and has "Folder and tags …" and "Save as a template". The search also finds folders and tags.

## User behaviour (Claude's choices)

- One folder per presentation, no folders in folders; a folder exists while something is in it.
- Tags typed as text separated by commas; one tag chosen at a time to filter by.
- "Save as a template" is on the start page's cards, not in the editor. A new presentation from a template has the template's name.
- Templates are listed apart, first, and not in the folders.
- Reusables are one collection for the whole library (in the app: the library folder), not per folder.
- A reusable's name is given when it is kept (else "Untitled"); it can be renamed and deleted in the panel. Deleting asks nothing (a reusable is a copy; the presentations it went into keep theirs).
- Taking from another presentation offers what is at its top (frames with everything in them, and the elements outside frames), not elements inside frames one by one, and not its slides.

## Known limitations

- Reusables and templates stay on the machine: there is no way yet to move them to another machine but as presentations (a template can be saved as a file and opened there).
- A reusable keeps the elements' look as it was kept; a text style or colour of the presentation it came from goes as the values the elements have, as with any paste.
- Dragging a reusable is tested in Chromium; the browsers' own drag and drop is not driven by the tests in Firefox and WebKit, where "Insert" is tested.
- The panel lists every reusable with its picture; a very large collection would want a search.

## Tests

- `packages/storage/src/library-part-2.test.ts`: folder and tags kept, listed, and not touched by a session; a template and a new, independent presentation from it (other id and lineage; a change to the new one leaves the template); tidying keeps templates and filed presentations; reusables kept, listed, read, renamed and deleted, and their images found by a paste; an image of a reusable stored once in each of two presentations; another presentation read without a session and without a write.
- `tests/e2e/library-part-2.spec.ts` (Chromium, Firefox, WebKit): keep and insert a reusable (and drag it, Chromium), take from another presentation, a template and a new presentation from it, a folder and tags and the filters.
- `scripts/desktop-check.ts` "library" (Linux, Windows, macOS): a template and a new presentation from it, a folder and tags, and a reusable, in the app's library folder.
