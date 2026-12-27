# 0091 An example with maps, "England 1066"

- Status: proposed
- Date: 2026-12-27
- Code: `apps/web/examples` (the presentations, and a picture of each); `tests/e2e/make-map-example.ts`, which makes them; `apps/web/src/examples.ts`; in `packages/editor`: `Example` (`examples.ts`), `EditorApp.openExample` (`app.ts`), the start page (`ui/LibraryPage.svelte`) and the quick guide (`ui/GuideDialog.svelte`, [0029](0029-the-quick-guide.md)); `exampleFiles` in `apps/web/offline/precache.ts`; the messages `editor:examples.*` and `web:example.*`.
- Tests: `apps/web/examples/examples.test.ts`; "leaves the examples to be kept when they are opened" in `apps/web/offline/precache.test.ts`; `tests/e2e/examples.spec.ts`.

## Context

A campaign on a map is made in several small steps: places, arrows, a territory, the map as a slide, and what is shown one at a time. The guide tells them ([0029](0029-the-quick-guide.md)). What they come to is easier to see than to read, and a finished presentation can be taken apart: click an arrow, and the panel says what it is.

The program had no examples before. A template is a presentation the user has kept ([0044](0044-library-part-2.md)).

Everything below is Claude's choice, unless it says otherwise. That the program works without a network is the users'.

## Decision

### What it is

Three maps, and a fourth slide that says how they are made. The first shows the North Sea and who wanted the crown of England in 1066, with the way of the Norwegian fleet, Normandy, and William's crossing. The second is Yorkshire with the battles at Fulford and Stamford Bridge, the third the south coast with Pevensey, Hastings and London. Thirteen steps, a colour for each of the three men, and notes with the story.

It uses what the guide tells of: today's borders, towns and roads turned off; "United Kingdom" written as "England"; a territory made of five provinces; places with symbols; curved arrows, most of them fastened to the places they go between; one at a time; notes. There is no front line in it.

**The subject** is far off in time, is part of the history of both languages, and has three battles in one autumn. Only map data that comes with the program is in it, nothing from OpenStreetMap, Mapterhorn or the collections of old borders, which have terms of their own ([0077](0077-finer-map-data.md), [0086](0086-importing-map-files.md)).

### Where the facts are from

Looked up 2026-12-27, through summaries of these pages rather than by reading them in full; for the two marked with a star, only through a search engine's excerpts.

| What                                                                                                                                                     | Where                                                                                                                                                     |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The fleet at Orkney, south along the coast, up the Humber and the Ouse; Fulford 20 September; Harold by Tadcaster and York; Stamford Bridge 25 September | English Heritage, [The Northern Battles of 1066](https://www.english-heritage.org.uk/learn/histories/1066-and-the-norman-conquest/northern-battles-1066/) |
| William waiting at Saint-Valery, across in the night after 27 September, landing at Pevensey on the 28th                                                 | English Heritage, [From Normandy to Hastings](https://www.english-heritage.org.uk/visit/places/pevensey-castle/history/norman-invasion/) \*               |
| Edward died childless; the fleet at Riccall; the dates of the three battles; "Stamford Bridge" as the name in Norwegian                                  | Store norske leksikon, [slaget ved Stamford Bridge](https://snl.no/slaget_ved_Stamford_Bridge)                                                            |
| William crowned in Westminster Abbey on Christmas Day                                                                                                    | Store norske leksikon, [Vilhelm 1. Erobreren](https://snl.no/Vilhelm_1._Erobreren)                                                                        |
| The fleet from Solund, by Shetland and Orkney, to the mouth of the Tyne                                                                                  | Wikipedia, [Harald Hardrada](https://en.wikipedia.org/wiki/Harald_Hardrada)                                                                               |
| Harold's march from London; Hastings; the landing and the crowning once more                                                                             | Wikipedia, [Norman Conquest](https://en.wikipedia.org/wiki/Norman_Conquest)                                                                               |
| Normandy as about the departments Manche, Calvados, Orne, Eure and Seine-Maritime of today                                                               | Encyclopædia Britannica of 1911, [Normandy](https://en.wikisource.org/wiki/1911_Encyclop%C3%A6dia_Britannica/Normandy) \*                                 |

The arrows show from where and to where, not the very way. The notes say that Normandy is "roughly as it was". No other country is drawn as it was then.

### A file, made by the program

`make-map-example.ts` runs the program in a browser without a window, in each language, and has it make the presentation with its own commands. The file is the one the save button gives, and the picture the one the start page has of it. The names of buttons in the text are asked of the program. So after a change of what a map or a file is, the script is run again and the result looked at. `examples.test.ts` fails when the map element has another version, when there is other map data, or when a file does not open without a word.

**Not made when it is opened**, which would need no file and never be out of date: its maps take some seconds to make, and without a network the web edition would make them of coarse map data and say so.

**A file for each language.** Their maps have the same data, 2.5 of the 2.7 MB. Taking the texts apart from the maps would save that once, and would be a format of its own beside the presentation file.

### Opening it

From the quick guide, under the part on campaigns, and from "Examples" at the end of the start page. It becomes a presentation of the user's own, to change as they like.

1. Its file is fetched first. If that fails, a message says so, and nothing is closed.
2. The open presentation is stored and closed as on the way to the start page, where it is found again. If it cannot be stored, the offer to save it as a file comes, and the example is not opened.
3. An example that was opened before and not changed since is opened again, rather than one more of the same. It is found by its name and by never having changed.

It is stored without a file name, so the program does not speak of a file the user has never seen.

**Without a network:** in the desktop app the files are in the program. The web edition keeps one from the first time it is opened: 5 MB more in every first visit, for something most will open once or never, would be a poor trade. Like the fine map data it is kept through new versions as long as its name is the same, and the name has a checksum of the content ([0081](0081-map-data-in-the-editions.md)). The pictures come with the first visit.

### Lists that open upwards

A panel that belongs to a tool stands at the bottom of the canvas where a map has the top ([0074](0074-inserting-a-map.md)). Its lists, of symbols and of what a search finds, dropped down off the screen there. They open upwards now: `FloatingPanels.svelte` says which way in two CSS properties, `--galatsa-drop-top` and `--galatsa-drop-bottom`.

## Known limitations

- Changing the program's language does not change an example that is open: it is a presentation like others.
- A copy the user has made of the example under the same name, and never changed, can be opened in its place.
- The repository grows by 5 MB each time the files are made again and checked in.
- The offer to save, where the open presentation cannot be stored, has not been tried together with an example.
