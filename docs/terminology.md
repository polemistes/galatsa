# Terminology

The words the program shows its users are not always the names the code uses. The interface changed its words after the code was written, and the code kept its names: `path` already means a file path, an SVG path and a drawing order in the code, and renaming `route` to `path` there would confuse more than it would help. This page links the two.

What stays as it is in the code:

- names of types, functions, variables and files (`RouteId`, `addStop`, `routes.ts`);
- command ids (`galatsa.routes/add-stop-from-view`) and the extension id `galatsa.routes`;
- field names in the file format (`stops`, `routes`, `view`);
- the keys in the message files (`"stop.untitled"`): only their text follows the interface.

## Words

| In the interface (English)     | In the interface (Norwegian) | In the code                                                        | What it is                                                                                                                             |
| ------------------------------ | ---------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| path                           | sti                          | `route`, `RouteId`, `routes`                                       | An ordered list of slides the presentation goes through. A document can have several.                                                  |
| slide                          | bilde                        | `stop`, `StopId`, `stops`                                          | A place the camera stops: a frame it follows, or a rectangle of the canvas. A slide can be in several paths.                           |
| path panel                     | stipanel                     | the panel of the extension `galatsa.routes` (`RoutesPanel.svelte`) | The panel at the left of the canvas where paths and their slides are made, ordered and changed, with a thumbnail of each slide.        |
| area, visible area             | utsnitt                      | `view`, `RectView`, `CameraView`                                   | A rectangle of the canvas: the one a slide shows, or the one on screen now ("visible area").                                           |
| image                          | bildefil                     | the element type of `galatsa.image`                                | A picture inserted from a file. In Norwegian "bilde" always means a slide; "bakgrunnsbilde" is an image used as a background.          |
| overview                       | oversikt                     | `OverviewView` (`kind: "overview"`)                                | A slide that shows all the content of the canvas, worked out each time it is shown.                                                    |
| edit path                      | rediger sti                  | the tool `galatsa.routes/edit-path` (`path-tool.ts`)               | Making and changing the path shown on the canvas: slides as numbered rectangles in the screen format, joined by a line.                |
| frame                          | ramme                        | `core/frame`                                                       | A container on the canvas that groups its contents. A slide can follow it, as any element (`ElementView`, `kind: "element"`).          |
| shown one at a time            | vises ett om gangen          | `builds`, `BuildStep`, `stopBuilds` (`show-one-at-a-time`)         | The elements a slide shows by itself, one for each press of "next" in a presentation, before the path goes on.                         |
| reduced motion                 | bevegelsesfri modus          | `reducedMotion`, `ComfortSettings`                                 | The camera does not move: transitions cut or cross-fade. It follows the system's setting unless the user or the presenter chooses.     |
| slide of a PowerPoint file     | lysbilde                     | `slide` in `packages/extensions/pptx`                              | A slide of an imported `.pptx` file. It becomes a frame, and a slide of the path follows it; only the file's own are "lysbilder".      |
| still picture                  | stillbilde                   | `poster`, the reduced version of a video                           | The picture a video or sound shows while it does not play, in thumbnails and in exports.                                               |
| map                            | kart                         | the element type of `galatsa.map`                                  | A map of a part of the world, drawn from the data it carries.                                                                          |
| map data for (a map)           | kartdata for (et kart)       | `cut`, `MapCut`                                                    | The map's own piece of the map data, a file in the presentation.                                                                       |
| fine, coarse map data          | fine, grove kartdata         | `isFine`, `coarse` on a map; "level"                               | The finest data, which may have to be fetched or installed, and the data that is always with the program.                              |
| area (of a map)                | utsnitt                      | `view`, `MapView`; `Look` while it is chosen                       | The part of the world a map shows.                                                                                                     |
| shaded relief                  | skyggerelieff                | `relief`                                                           | Mountains on a map as light and shade.                                                                                                 |
| height colours                 | høydefarger                  | `heights`, "bands"                                                 | The land of a map coloured by how high it lies.                                                                                        |
| finer heights                  | finere høyder                | `heightsFrom`, `FetchedHeights`; "tiles"                           | Heights fetched for one map from a service of others, when the user asks for it.                                                       |
| details (on a map)             | detaljer                     | `detailsFrom`, `FetchedDetails`; "tiles"                           | Roads, water, woods, towns and names of a small area, fetched for one map from OpenStreetMap when the user asks for it.                |
| territory (of a map)           | område                       | `area`, `CutItem`; `d:` ids for disputed ones                      | A country, a disputed area or a province that can be picked and coloured. Not "area" in English, which is the part of the world shown. |
| territory (of one's own)       | område                       | a closed free shape; `isArea`, `areas.ts` in `shape` and `map`     | A shape on a map, drawn, or made of what is picked there: "Make a shape of …", "Lag område av …".                                      |
| name (on a map)                | navn (på kartet)             | `names`, `MapName`; `name/<id>` as a part that is picked           | What is written on a map: of a country, a sea, a town, mountains. A town is named together with its symbol.                            |
| place                          | sted                         | the element type `galatsa.map/place`                               | A symbol with a name that the user puts on a map. The map's own are towns, countries and so on.                                        |
| symbol                         | symbol                       | `symbol`, `SYMBOLS`; `image` for one of the user's own             | What a place is drawn as: one of the program's, by its name, or an image file.                                                         |
| source (on a map)              | kilde                        | `credit`, `sources`; `notes.ts`                                    | What is written in a corner of a map about where its data comes from.                                                                  |
| scale (of a map)               | målestokk                    | `scale`; `notes.ts`                                                | The line on a map that is a round number of kilometres long.                                                                           |
| line (on a map), follow        | linje (i kartet), følge      | `linesOn`, `LineSpot`, `LineWay`, `LineNet`; `following`           | A border, coast, shore or river that what is drawn goes along: "Follow the lines on the map".                                          |
| map file                       | kartfil                      | `MapFile`, `files/` in the map extension                           | A file of borders, roads or places from elsewhere (GeoJSON and others) that is put on a map.                                           |
| example                        | eksempel                     | `Example`, `EXAMPLES`                                              | A finished presentation that comes with the program, to look at and change.                                                            |
| fasten to, loosen from the map | feste til, løsne fra kartet  | `pin`, the slot `galatsa.map.pin`; `fasten`, `loosen`              | Whether what lies on a map follows its place on Earth when the map shows another area.                                                 |

## Where the words are kept

- Every user-visible text is in the message files, `src/messages/nb.ts` and `src/messages/en.ts` of each package ([0003](adr/0003-translations.md)).
- The English word "area" is written once in each English message file that uses it, as a constant (`AREA`), so that it can be changed in one place per file.
- `scripts/lib/terminology.test.ts` checks every message file for the older words: "rute" and "stopp" in Norwegian, "route", "stop" and "view" in English, and "bilde" in Norwegian where the English text says "image". It also checks the endings of Norwegian nouns, by the rule below.
- The notes in `docs/adr/` were written before the change and use the older words (route, stop, view) as the code does.

## The endings of Norwegian nouns

Feminine nouns take the a-ending where no reader stops at it, and the en-ending where the a-ending reads as unusual in bokmål. Nouns on neither list are not checked.

- With the a-ending, also at the end of a compound: fila (bildefila, presentasjonsfila, mediefila, skriftfila), mappa, lista, klokka, ramma, linja (verktøylinja, hjelpelinja), tida, pila, maskina, lenka, cella, utklippstavla, grensa (landegrensa), jorda, elva.
- With the en-ending: formen, skriften, and every noun in -ing (lagringen, meldingen, tegningen, åpningen, innsettingen, avspillingen, endringen).
