# 0029 The quick guide

- Status: proposed
- Date: 2026-12-01
- Code: `ui/guide.ts`, `ui/GuideDialog.svelte` (with its contents, F3-20), the offer in `ui/EditorUi.svelte`, the icon `help` and the Mac key symbols of `shortcutText` in `ui/toolbar.ts`, the command `editor.shell/guide` in `shell-commands.ts`, `GUIDE_OFFER_SETTING` in `user-settings.ts`, and the override of F1 in `shortcut-check.ts`, all in `packages/editor`; F1 kept from the browser in `packages/player/src/player.ts`; the `guide.*` and new `key.*` messages of the editor; `packages/editor/src/ui/guide.test.ts`, `tests/e2e/guide.spec.ts`

## Context

F1-19 asks for a short guide in Norwegian and English to the canvas, paths and presenting, in the words of the interface (E15), available in the program without a network. It is read in a few minutes. Two things make a guide written once go wrong later: the keys it names, which change when a command's shortcut changes, and what moves the canvas, which depends on the user's setting "Navigation" (Mouse or Trackpad, E25). macOS marks the keys differently.

## Decision

**What it is.** A modal dialog, as the settings are ([0017](0017-navigation-and-user-settings.md)): a short introduction and three parts, "The canvas", "Paths" and "Presenting", each a list of short lines. It is opened by a command of the editor shell, "Quick guide" (`editor.shell/guide`): with F1, with a button next to the command search in the toolbar, and from the command search. Escape or "Close" closes it, and the keyboard goes back to where it was when the guide opened: the text being edited, a panel's button, the canvas. When that is gone (the offer's button, which goes away as the guide opens), the canvas gets it. A toolbar button gives the canvas the keyboard after a press anyway (0016), so the guide opened from its button gives it back to the canvas. All text is in the editor's message files (`guide.*`).

**The keys are read, not written.** A line's message has placeholders for keys (`{undo}`), and `guideModel` fills them in where the program reads its keys:

- commands and tools: the keyboard map of the current mode, the first shortcut each kept, as the toolbar's tooltips show them ([0016](0016-toolbar-and-properties.md));
- presenting: the player's key table (`keyAction`); for each action the guide lists the keys it names (next: the right arrow, Page Down, Space), and shows each only if the player gives it that action;
- the few keys that are no command: Space held (the editor's own key, `EDITOR_KEYS`), Shift or Ctrl (⌘) with the mouse, and the path panel's Alt with an arrow. These are named in `guide.ts`, next to why.

Every key goes through `shortcutText`, so it is marked as on the platform: "Ctrl+Shift+Z" on Windows and Linux, "⇧⌘Z" on macOS. On macOS the arrows, the two delete keys and Return are now symbols too ("⌥↑", "⌫"), as in the system's menus; this also changes the toolbar's tooltips and the command search there. A line whose command or tool is not there (its extension is not loaded) is left out rather than naming a key that does nothing. The dialog draws each key as a `<kbd>` in the place the message puts it (`guideParts`: the message is formatted with markers from the private use area, then cut at them), so a translation can put the keys where its sentence needs them.

**It follows the navigation setting.** The first lines of "The canvas" say which setting is chosen, how to change it, and how to move and zoom with it: with Mouse, drag an empty place or hold Space, the wheel zooms, Shift and the wheel move sideways; with Trackpad, two fingers move, a pinch or Ctrl (⌘) and two fingers zoom. A change of the setting while the guide is open changes the lines.

**Offered on an empty canvas.** While the presentation is empty, a small card at the top of the canvas, in the middle, says "New to Galatsa? Read a quick guide …", with "Read the guide" and "Don't show again". Once the guide has been opened in any way, or the offer is turned down, it is not made again (`GUIDE_OFFER_SETTING`, in the user's settings). It goes away while the canvas has content and comes back on an empty one until then. The top of the canvas was chosen because the document's bar is at the lower left and the zoom controls at the lower right. It stays within the canvas (its width is the canvas's, between the side columns, not the window's), and it gives way while the editor's notice is shown, which takes the same place.

**F1** is the browsers' help key on Windows and Linux; the program takes it over on purpose (`OVERRIDES` in `shortcut-check.ts`), as help in most programs. The keyboard map has it only where the canvas has the keyboard, so `EditorUi.svelte` also listens on the window, before anything else: F1 is kept from the browser wherever the keyboard is in the editor, and opens the guide in a panel and in a text being edited too; in the guide it keeps it open; another dialog (the settings, the command search) keeps the keyboard. In a presentation the player keeps F1 from the browser and does nothing with it, also in the notes window, which sends its keys to the player. So the browser's help page never opens over the program. On a Mac keyboard F1 is often a brightness key (from memory, not checked); the button and the command search reach the guide there.

**Moving a slide with the keyboard.** Alt and an arrow move a slide only while the keyboard is on it in the path panel; a click on a slide gives the keyboard to the canvas (0018). The guide therefore says to go to the slide with Tab and the arrow keys first, rather than to choose it.

## Consequences

- A guide that cannot drift from the keys, and a guide that is right for the user's input device.
- The guide's text names a few buttons and menu entries by their text («Sett inn bildefil», «Lag ramme rundt»). Those are in the same message files, but a change of one of them must be followed in the guide by hand. The names of the Present button, the settings and the navigation choices are filled in from their own messages.
- The guide is not a full manual. What it leaves out (styles, colours, shown one at a time, the notes in detail) is found in the program itself, through the command search and the tooltips.
- `packages/extension-api` is unchanged.

## Tests

- `packages/editor/src/ui/guide.test.ts` (Node): the keys of the keyboard map in Norwegian; on a Mac ("⌘K", "⌥↑", "⌫"); the lines for Mouse and for Trackpad; a line left out when the routes are not loaded; the player's keys from its key table; a line cut into text and keys.
- `packages/editor/src/ui/toolbar.test.ts`: the Mac symbols, Page Down, and Alt with an arrow on Windows and Linux.
- `tests/e2e/guide.spec.ts` (Chromium): in English, the offer on an empty canvas opening the guide, the three parts, the keys, Escape giving the canvas the keyboard, the offer not made again after a reload, F1 and "Close"; in Norwegian, "Don't show again", the toolbar button with F1 in its tooltip, the keys, Trackpad chosen at the canvas's corner and the guide found with the command search saying what Trackpad does; after the review, at 800 × 600: the offer between the side columns, hidden while the editor's notice is shown; F1 in the path panel opening the guide, F1 in the guide keeping it open, Escape giving the keyboard back to the panel's button; F1 in a text being edited opening the guide, and the text still edited after "Close"; F1 in a presentation opening nothing; every F1 kept from the browser.

## Taking it along, the library and the app (F2-19)

Three parts were added after phase 2's packages: "Taking it along and sharing it" (the HTML file, the other exports, the copy to share, saving as a file), "My presentations" (the start page, templates, the version history, the reusables) and "The app" (the desktop app, two screens, the portable edition). They name buttons and choices by the messages the interface uses, so a renamed button is renamed in the guide too; they name no keys. All Norwegian texts were read again for the words of E15 (sti, bilde, bildefil, stipanel) and the a-endings of E31; one word was changed ("mappa" for the downloads folder).

## The tools of phase 3 (F3-20)

Eight parts were added after "Presenting", one for each kind of tool phase 3 brought: "Quick and advanced mode", "Tables and charts", "Images, shapes and drawing", "Text, fonts and colours", "Rulers and text sizes", "Video and sound", "From other programs" and "From Prezi". The line on PowerPoint and PDF moved from "The canvas" to "From other programs" (`guide.import.slides`). The guide is now longer than a few minutes' reading, so the introduction says that the first three parts are the basics and the rest can be read when needed, and a list of contents at the top goes to each part: a button per part, which scrolls its heading into view and gives it the keyboard.

- **Names, not written text.** The new lines name buttons, menus and fields by the messages the interface shows (`toolbar.insert`, `galatsa.table:merge`, `galatsa.routes:text-sizes` and so on), so a renamed button is renamed in the guide too. The names of other extensions are looked up only when the line is made.
- **A part needs its extension.** A line whose commands or tools are not loaded, in either mode, is left out (`when`), and a part without lines is left out. So a program without the table extension has no part on tables.
- **The keys of advanced mode in quick mode.** The tools of advanced mode (the shape pen, the point tool, the right-angle line) are not in quick mode's keyboard map. The guide tells what advanced mode has, so it takes their keys from the keyboard map of advanced mode, made as the editor makes it (`advancedShortcutsOf`). Two keys are no command of the map and are named in `guide.ts` beside why: Tab in a table, and Ctrl+K (⌘K) for a link in a text being edited.
- **Tab** is marked "Tab" (⇥ on a Mac) by `shortcutText`; it was marked "TAB" before.
- **Video beside the file.** The guide says that one who copies only the presentation file misses the media when they lie in the folder beside it, and names "Pack into one file" ([0069](0069-media-beside-the-file.md)).
- **Prezi.** Prezi's help pages say that a presentation can be exported as a PDF on the Plus plan or higher ([Exporting a presentation to PDF](https://support.prezi.com/hc/en-us/articles/360003499053-Exporting-a-presentation-to-PDF)) and downloaded as a PowerPoint file ("Download PPTX", [How do I download my Prezi presentation as PowerPoint slides?](https://support.prezi.com/hc/en-us/articles/36014448143767-How-do-I-download-my-Prezi-presentation-as-PowerPoint-slides)); the second does not say which plan it needs. On 2026-12-09 both pages sent a reader without an account to Prezi's login, so they were read through a search engine's summary of them, not directly. The guide therefore says "with a paid plan (PDF needs Plus or higher)", and advises trying the PowerPoint file first.

All Norwegian texts of the interface were read again for the words of E15 and the a-endings of E31. Norwegian nouns follow the rule of docs/terminology.md: the a-ending where no reader stops at it ("ramma", "utklippstavla", "tida"), the en-ending for "formen", "skriften" and the nouns in -ing ("tegningen", "lagringen", "meldingen"), and `scripts/lib/terminology.test.ts` checks it. The PowerPoint report no longer calls a video's still picture or an object's image "bilde", the word for a slide. The pen of free shapes is now "Formpenn" ("Shape pen"), so that it is not taken for the freehand "Penn".

Tests: `guide.test.ts` (the sections with text and shapes loaded; the keys of advanced mode's tools in quick mode; the link and underline keys; the names of buttons); `guide.spec.ts`, now in Firefox too: every part in both languages, in order in the contents, each line of the new parts filled in (no missing message, no unfilled placeholder), the keys of the shape pen, the freehand tools and playing a video, the warning about copying only the file, Prezi, and a part of the contents reached with the keyboard.

## Maps

Four parts were added after "Images, shapes and drawing", since maps are drawn on with those tools: "Maps" (inserting one, what it shows, colours and layers, disputed borders, names), "Places and territories on the map" (with drawing along borders, coasts and rivers), "A campaign on the map, step by step", and "Map files, details and sources". Four short parts rather than one long: the contents go to each, and one who looks for old borders need not read of symbols.

- **A campaign is told as steps**, in the order they are done, which the other parts are not. It ends in an example that can be opened: a picture, a line of what it is, and a button ([0091](0091-an-example-with-maps.md)). An example says which part it belongs to (`Example.part`).
- **Links.** A line can have links to pages of others (`GuideLine.links`): Cliopatria and historical-basemaps, where old borders are found ([0086](0086-importing-map-files.md)), and Natural Earth. They open beside the program, when the user presses them. The addresses answered on 2026-12-27, and what is said of the two collections is from their own pages, looked up the same day. Their names are not translated.
- **What the services get to see** is said here as it is where details and finer heights are fetched ([0088](0088-finer-heights.md), [0089](0089-details-for-a-map.md)), and that nothing is fetched before the press. The button has one name on maps under about 290 km and another on larger ones, so there is a line for each. That borders are chosen and countries coloured on a map with details as on others has a line of its own, with the day its borders are of ([0090](0090-fine-borders.md)).
- **How old the data is**: "the spring of 2022", from Natural Earth's last version ([0071](0071-map-data-and-the-map-element.md)). To be changed with the data.
- **Files are picked in the Insert menu**, as "From a file …". Two older lines called that by the name of a button that is only there on some occasions, and now say what the menu says.

What the lines tell the user to do was done with the mouse and the keyboard in Chromium, in Norwegian and in English, on 2026-12-27. Details and heights were fetched as tiles made for the tests, not from OpenFreeMap and Mapterhorn. Keeping all map data on the machine was not tried, since only a built page has it; `offline.spec.ts` does that. That the larger roads are followed on a map with details was not tried by hand; `lines-of-details.test.ts` does that. Cliopatria's file was tried in Norwegian only.

Tests: `guide.test.ts` (a link in its place); `guide.spec.ts` (the four parts in both languages, their lines filled in, the links); `examples.spec.ts`.
