// SPDX-License-Identifier: GPL-3.0-or-later

// Makes the example presentation with maps, "England 1066"
// (docs/adr/0091-an-example-with-maps.md), in both languages, with the program itself in
// headless Chromium: the maps, places, arrows, the area and the path are made by the
// program's own commands, and the file is the one its save button gives. Not a test: run
// it by hand after a change of what a map or a file is, look at the presentation, and
// check the files in:
//
//   pnpm --filter @galatsa/e2e exec node make-map-example.ts
//
// It starts a server of its own (port 5196, or E2E_EXAMPLE_PORT), or uses the one at
// E2E_EXAMPLE_URL. Only the map data that comes with the program is used.

import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Page } from "@playwright/test";

const OUT = join(import.meta.dirname, "..", "..", "apps", "web", "examples");
const PORT = Number(process.env["E2E_EXAMPLE_PORT"] ?? 5196);

/** Longitude and latitude. */
type Geo = readonly [number, number];

// ---------------------------------------------------------------------------
// What it says. The events, their dates and where they were are checked at the
// sources that the ADR lists.
// ---------------------------------------------------------------------------

/** What the interface calls things, asked of the program itself: by their messages' keys. */
const NAMES = {
  title: "web:example.england",
  map: "galatsa.map:tool",
  insert: "editor:toolbar.insert",
  layers: "galatsa.map:layers",
  names: "galatsa.map:names",
  addPlace: "galatsa.map:place.add",
  battle: "galatsa.map:symbol.battle",
  harbour: "galatsa.map:symbol.harbour",
  flag: "galatsa.map:symbol.flag",
  provinces: "galatsa.map:layer.provinces",
  sweep: "galatsa.shape:kind.sweep",
  oneAtATime: "galatsa.routes:show-one-at-a-time",
} as const;
type Names = Readonly<Record<keyof typeof NAMES, string>>;

const TEXT = {
  nb: {
    path: "England 1066",
    maps: {
      overview: "Tre menn og én krone",
      north: "Slagene i nord",
      south: "Slaget ved Hastings",
      how: "Slik er kartene laget",
    },
    year: "England 1066",
    lead: "Kong Edvard døde barnløs i januar. Harald Godwinson ble konge, men to andre mente at kronen var deres.",
    kings: {
      norway: "Harald Hardråde, konge av Norge",
      england: "Harald Godwinson, konge av England",
      normandy: "Vilhelm, hertug av Normandie",
    },
    england: "England",
    normandy: "Normandie",
    places: {
      orkney: "Orknøyene",
      london: "London",
      york: "York",
      tadcaster: "Tadcaster",
      riccall: "Riccall\nden norske flåten",
      fulford: "Fulford\n20. september",
      bridge: "Stamford Bridge\n25. september",
      valery: "Saint-Valery",
      pevensey: "Pevensey\n28. september",
      hastings: "Hastings\n14. oktober",
      crowned: "Westminster\nkronet 25. desember",
    },
    elements: {
      fleet: "Den norske flåten",
      up: "Flåten opp elva",
      norwegians: "Nordmennene mot York",
      english: "Harald Godwinsons hær",
      crossing: "Vilhelms flåte",
      south: "Harald Godwinsons hær",
    },
    notes: {
      overview:
        "Trykk «neste» for hvert steg.\n\n1. Harald Hardråde samler flåten i Norge og på Orknøyene. Han seiler sørover langs kysten og opp elva Humber.\n2. Hertugdømmet Normandie, omtrent slik det var. Området er laget av fem franske departementer fra vår tid.\n3. Vilhelm venter på vind. Natt til 28. september seiler han over Den engelske kanal.",
      north:
        "1. Den norske flåten seiler opp elvene Humber og Ouse, og ankrer ved Riccall.\n2. Derfra går nordmennene mot York.\n3. 20. september: Hærene fra Nord-England taper ved Fulford, rett sør for York.\n4. Harald Godwinson har samlet folk på veien nordover fra London. Han kommer til Tadcaster, og går gjennom York.\n5. 25. september: Han overrasker nordmennene ved Stamford Bridge. Harald Hardråde faller.",
      south:
        "1.–2. Vilhelm seiler fra Saint-Valery og går i land ved Pevensey 28. september, tre dager etter slaget ved Stamford Bridge.\n3.–4. Harald Godwinson skynder seg sørover. De møtes 14. oktober, og Harald faller.\n5. Vilhelm blir kronet i Westminster Abbey 1. juledag.",
      how: "Hendelsene er slått opp hos English Heritage, Store norske leksikon og Wikipedia.",
    },
    how: (called: Names) => [
      `Klikk på et av kartene, og se i panelet til høyre. Alt kan endres og angres.`,
      `Kartene er satt inn med «${called.map}» i menyen «${called.insert}».`,
      `Dagens grenser, byer og veier er slått av under «${called.layers}» og «${called.names}». «Storbritannia» er skrevet om til «England».`,
      `Stedene er satt inn med «${called.addPlace}», med symboler som «${called.battle}», «${called.harbour}» og «${called.flag}».`,
      `Pilene er tegnet med «${called.sweep}», fra sted til sted. Flytter du et sted, følger pila med.`,
      `Normandie er fem provinser i Frankrike, valgt på kartet mens laget «${called.provinces}» var på, og gjort om til ett område med «Lag område av …».`,
      `Stegene er laget med «${called.oneAtATime}». De står under bildet i stipanelet.`,
    ],
    sources:
      "Hendelsene: English Heritage, Store norske leksikon og Wikipedia. Kartdata: Natural Earth og de andre kildene i «Om Galatsa».",
  },
  en: {
    path: "England 1066",
    maps: {
      overview: "Three men and one crown",
      north: "The battles in the north",
      south: "The Battle of Hastings",
      how: "How the maps are made",
    },
    year: "England 1066",
    lead: "King Edward died childless in January. Harold Godwinson became king, but two others held that the crown was theirs.",
    kings: {
      norway: "Harald Hardrada, King of Norway",
      england: "Harold Godwinson, King of England",
      normandy: "William, Duke of Normandy",
    },
    england: "England",
    normandy: "Normandy",
    places: {
      orkney: "Orkney",
      london: "London",
      york: "York",
      tadcaster: "Tadcaster",
      riccall: "Riccall\nthe Norwegian fleet",
      fulford: "Fulford\n20 September",
      bridge: "Stamford Bridge\n25 September",
      valery: "Saint-Valery",
      pevensey: "Pevensey\n28 September",
      hastings: "Hastings\n14 October",
      crowned: "Westminster\ncrowned 25 December",
    },
    elements: {
      fleet: "The Norwegian fleet",
      up: "The fleet up the river",
      norwegians: "The Norwegians towards York",
      english: "Harold Godwinson’s army",
      crossing: "William’s fleet",
      south: "Harold Godwinson’s army",
    },
    notes: {
      overview:
        "Press “next” for each step.\n\n1. Harald Hardrada gathers his fleet in Norway and on Orkney. He sails south along the coast and up the river Humber.\n2. The Duchy of Normandy, roughly as it was. The territory is made of five French departments of today.\n3. William waits for the wind. In the night before 28 September he sails across the English Channel.",
      north:
        "1. The Norwegian fleet sails up the rivers Humber and Ouse, and anchors at Riccall.\n2. From there the Norwegians go towards York.\n3. 20 September: The armies of the north of England lose at Fulford, just south of York.\n4. Harold Godwinson has gathered men on his way north from London. He comes to Tadcaster, and goes through York.\n5. 25 September: He surprises the Norwegians at Stamford Bridge. Harald Hardrada falls.",
      south:
        "1–2. William sails from Saint-Valery and lands at Pevensey on 28 September, three days after the battle at Stamford Bridge.\n3–4. Harold Godwinson hurries south. They meet on 14 October, and Harold falls.\n5. William is crowned in Westminster Abbey on Christmas Day.",
      how: "The events were looked up at English Heritage, Store norske leksikon and Wikipedia.",
    },
    how: (called: Names) => [
      `Click one of the maps, and look in the panel at the right. Everything can be changed and undone.`,
      `The maps were inserted with “${called.map}” in the menu “${called.insert}”.`,
      `Today’s borders, towns and roads are turned off under “${called.layers}” and “${called.names}”. “United Kingdom” has been written as “England”.`,
      `The places were inserted with “${called.addPlace}”, with symbols such as “${called.battle}”, “${called.harbour}” and “${called.flag}”.`,
      `The arrows were drawn with “${called.sweep}”, from place to place. Move a place, and the arrow goes with it.`,
      `Normandy is five provinces in France, chosen on the map while the layer “${called.provinces}” was on, and made into one with “Make a shape of …”.`,
      `The steps were made with “${called.oneAtATime}”. They are under the slide in the path panel.`,
    ],
    sources:
      "The events: English Heritage, Store norske leksikon and Wikipedia. Map data: Natural Earth and the other sources in “About Galatsa”.",
  },
} as const;

/** One colour for each of the three, told apart by those who are colour-blind too. */
const COLOURS = { norway: "#c2410c", england: "#111827", normandy: "#1d4ed8" } as const;

/** Where things are on Earth, in degrees. */
const AT = {
  solund: [4.6, 61.05],
  shetland: [-0.6, 60.2],
  orkney: [-2.96, 58.98],
  fairIsle: [-1.5, 59.2],
  tyne: [-1.0, 55.1],
  humber: [0.25, 53.6],
  sea: [0.4, 53.5],
  humberMouth: [0.07, 53.585],
  humber1: [-0.17, 53.655],
  humber2: [-0.45, 53.707],
  humber3: [-0.68, 53.69],
  ouse: [-0.87, 53.705],
  york: [-1.08, 53.958],
  tadcaster: [-1.262, 53.884],
  riccall: [-1.06, 53.832],
  fulford: [-1.07, 53.93],
  bridge: [-0.914, 53.989],
  london: [-0.11, 51.51],
  westminster: [-0.127, 51.499],
  valery: [1.63, 50.18],
  pevensey: [0.34, 50.81],
  hastings: [0.487, 50.915],
} as const satisfies Record<string, Geo>;

/** The departments of today that Normandy is made of, by their ids in the map data. */
const NORMANDY = ["1159316747", "1159313547", "1159316749", "1159313563", "1159316745"];

/** The name of the sea where the title stands. */
const NORTH_ATLANTIC = "m:1159115057";

const MAP = { w: 1600, h: 900 };
/** The three maps: where they lie on the canvas, their middle on Earth, and their width in radians. */
const VIEWS = {
  overview: { x: 0, y: 0, center: [-4.5, 55.05], width: 0.42 },
  north: { x: 1800, y: 0, center: [-0.62, 53.83], width: 0.0168 },
  south: { x: 1800, y: 1100, center: [0.4, 50.5], width: 0.078 },
} as const;
type MapName = keyof typeof VIEWS;
const HOW = { x: 0, y: 1100, ...MAP };

/** Where a place is on a map: J. H. Lambert's azimuthal equal-area projection. */
function onMap(name: MapName, [longitude, latitude]: Geo): [number, number] {
  const { center, width } = VIEWS[name];
  const [p0, p, turn] = [center[1], latitude, longitude - center[0]].map(
    (degrees) => (degrees * Math.PI) / 180,
  ) as [number, number, number];
  const cos = Math.sin(p0) * Math.sin(p) + Math.cos(p0) * Math.cos(p) * Math.cos(turn);
  const k = (Math.sqrt(2 / (1 + cos)) * MAP.w) / width;
  const y = Math.cos(p0) * Math.sin(p) - Math.sin(p0) * Math.cos(p) * Math.cos(turn);
  return [MAP.w / 2 + k * Math.cos(p) * Math.sin(turn), MAP.h / 2 - k * y];
}

/** A curved arrow through places of a map, smoothly, as the shape's box and points. */
function arrow(name: MapName, through: readonly Geo[], bow = 0): object {
  const at = through.map((geo) => onMap(name, geo));
  // Two places alone have a bow between them, to the left of the way.
  if (at.length === 2) {
    const [[ax, ay], [bx, by]] = at as [[number, number], [number, number]];
    at.splice(1, 0, [(ax + bx) / 2 + bow * (by - ay), (ay + by) / 2 - bow * (bx - ax)]);
  }
  const tangent = (i: number): [number, number] => {
    const [a, b] = [at[Math.max(0, i - 1)]!, at[Math.min(at.length - 1, i + 1)]!];
    return [(b[0] - a[0]) / 6, (b[1] - a[1]) / 6];
  };
  const [xs, ys] = [at.map(([x]) => x), at.map(([, y]) => y)];
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  const [w, h] = [Math.max(...xs) - x, Math.max(...ys) - y];
  const point = ([px, py]: readonly [number, number]) => ({
    x: (px - x) / w,
    y: (py - y) / h,
  });
  const points = at.map((here, i) => {
    const [dx, dy] = tangent(i);
    return {
      ...point(here),
      ...(i > 0 ? { in: point([here[0] - dx, here[1] - dy]) } : {}),
      ...(i < at.length - 1 ? { out: point([here[0] + dx, here[1] + dy]) } : {}),
    };
  });
  return { x, y, w, h, nodes: [{ closed: false, points }] };
}

// ---------------------------------------------------------------------------
// The program in the page
// ---------------------------------------------------------------------------

interface Program {
  readonly state: {
    readonly document: {
      readonly session: { readonly slot: string; flush(): Promise<boolean> };
    } | null;
  };
  readonly library: {
    rename(slot: string, title: string): Promise<boolean>;
    thumbnail(slot: string): Promise<Uint8Array | null>;
  };
  readonly i18n: { t(key: string): string };
  showLibrary(): Promise<boolean>;
}
interface Editor {
  run(command: string, args?: unknown): { ok: boolean; reason?: string; value?: unknown };
  fitAll(): void;
  readonly derived: { readonly running: number };
  readonly services: {
    readonly imports: { running(): boolean };
    readonly selection: { set(ids: readonly string[]): void; get(): readonly string[] };
    readonly parts: { set(value: { id: string; parts: readonly string[] } | null): void };
  };
}
interface Dev {
  galatsaDev?: { editor(): Editor | null; app(): Program | null };
}

/** Runs a command of the program, as its buttons do; what it gives back. */
async function run<T>(page: Page, command: string, args?: unknown): Promise<T> {
  return page.evaluate(
    ([command, args]) => {
      const done = (window as unknown as Dev).galatsaDev!.editor()!.run(command, args);
      if (!done.ok)
        throw new Error(
          `${command} ${JSON.stringify(args)}: ${done.reason ?? "refused"}`,
        );
      return done.value;
    },
    [command, args] as const,
  ) as Promise<T>;
}

/** Waits until the maps have their data and no import is on its way. */
const settled = (page: Page) =>
  page.waitForFunction(
    () => {
      const editor = (window as unknown as Dev).galatsaDev!.editor()!;
      return editor.derived.running === 0 && !editor.services.imports.running();
    },
    null,
    { timeout: 120_000 },
  );

interface MadeMap {
  readonly frame: string;
  readonly map: string;
}

async function make(page: Page, language: "nb" | "en"): Promise<Names> {
  const text = TEXT[language];
  const called = (await page.evaluate((keys) => {
    const { i18n } = (window as unknown as Dev).galatsaDev!.app()!;
    return Object.fromEntries(
      Object.entries(keys).map(([name, key]) => [name, i18n.t(key)]),
    );
  }, NAMES)) as Names;
  const maps = {} as Record<MapName, MadeMap>;
  for (const name of ["overview", "north", "south"] as const) {
    const { x, y, center, width } = VIEWS[name];
    maps[name] = await run<MadeMap>(page, "galatsa.map/new", {
      view: {
        id: name,
        projection: "equal-area",
        auto: true,
        turn: 0,
        parallels: null,
        offset: [0, 0],
        center,
        width,
      },
      rect: { x, y, ...MAP },
      place: text.maps[name],
    });
    const off = ["borders", "places", "roads", "urban", "regionNames"];
    // The small maps are of England and France alone; close to, there are no mountains.
    if (name !== "overview") off.push("countryNames");
    if (name === "north") off.push("relief");
    for (const layer of off)
      await run(page, "galatsa.map/set-layer", {
        ids: [maps[name].map],
        layer,
        values: { on: false },
      });
    await settled(page);
  }

  // England instead of the United Kingdom; no names in the sea where the title is, nor of
  // countries that were not there.
  const names = { id: maps.overview.map };
  await run(page, "galatsa.map/rename", {
    ...names,
    part: "name/c:GBR",
    text: text.england,
  });
  const countries = ["BEL", "NLD", "DEU", "LUX", "CZE", "AUT", "CHE", "POL", "FRO"];
  await run(page, "galatsa.map/hide-names", {
    ...names,
    parts: [NORTH_ATLANTIC, ...countries.map((id) => `c:${id}`)].map(
      (id) => `name/${id}`,
    ),
  });

  // France beside Normandy, not over it.
  await run(page, "galatsa.map/move-names", {
    ...names,
    parts: ["name/c:FRA"],
    by: [90, -10],
  });

  /** A place, by its symbol; its side and colour. */
  const place = async (
    name: MapName,
    at: Geo,
    label: string,
    symbol: string,
    {
      side = "e",
      colour,
      size = 30,
    }: { side?: string; colour?: string; size?: number } = {},
  ): Promise<string> => {
    const [x, y] = onMap(name, at);
    const id = await run<string>(page, "galatsa.map/insert-place", {
      parent: maps[name].frame,
      x,
      y,
      name: label,
      symbol,
    });
    await run(page, "galatsa.basics/resize", {
      ...{ id, w: size, h: size },
      ...{ x: x - size / 2, y: y - size / 2 },
    });
    const set = (key: string, value: unknown) =>
      run(page, "galatsa.map/set-place", { ids: [id], key, value });
    await set("size", 26);
    if (side !== "e") await set("side", side);
    if (colour !== undefined) {
      await set("color", colour);
      await set("textColor", colour);
    }
    return id;
  };
  /** An arrow under the places, fastened to those it goes between where they are given. */
  const sweep = async (
    name: MapName,
    through: readonly Geo[],
    called: string,
    colour: string,
    { from, to, bow = 0.12, width = 15 }: Ends = {},
  ): Promise<string> => {
    const { nodes, ...box } = arrow(name, through, bow) as { nodes: unknown };
    const middle = [0.5, 0.5];
    const id = await run<string>(page, "galatsa.shape/insert", {
      kind: "sweep",
      parent: maps[name].frame,
      ...box,
      style: { stroke: colour, strokeWidth: width },
      params: {
        nodes,
        ...(from === undefined ? {} : { fromEl: from, fromAt: middle }),
        ...(to === undefined ? {} : { toEl: to, toAt: middle }),
      },
    });
    await run(page, "galatsa.basics/rename", { id, name: called });
    await run(page, "galatsa.basics/send-to-back", { ids: [id] });
    return id;
  };
  /** Normandy, of the departments that a map shows. */
  const normandy = async (name: MapName, size: number): Promise<string> => {
    const { map, frame } = maps[name];
    const provinces = (on: boolean) =>
      run(page, "galatsa.map/set-layer", {
        ids: [map],
        layer: "provinces",
        values: { on },
      });
    await provinces(true);
    await page.evaluate(
      ([map, frame, parts]) => {
        const { services } = (window as unknown as Dev).galatsaDev!.editor()!;
        services.selection.set([frame]);
        services.parts.set({ id: map, parts });
      },
      [map, frame, NORMANDY.map((id) => `s:${id}`)] as const,
    );
    await run(page, "galatsa.map/make-area", { ids: [frame] });
    await settled(page);
    const [area] = await page.evaluate(() =>
      (window as unknown as Dev).galatsaDev!.editor()!.services.selection.get(),
    );
    if (area === undefined || area === frame) throw new Error("No territory was made");
    await provinces(false);
    const set = (key: string, value: unknown) =>
      run(page, "galatsa.shape/set-style", { ids: [area], key, value });
    await set("fill", `${COLOURS.normandy}40`);
    await set("stroke", COLOURS.normandy);
    await run(page, "galatsa.basics/rename", { id: area, name: text.normandy });
    await run(page, "galatsa.shape/write-name", { ids: [area] });
    await page.keyboard.type(text.normandy);
    await page.keyboard.press("Escape");
    for (const [key, value] of Object.entries({ size, textColor: COLOURS.normandy }))
      await run(page, "galatsa.shape/set-name", { ids: [area], key, value });
    return area;
  };
  const write = (
    parent: string,
    [x, y, w]: readonly [number, number, number],
    words: string,
    look: object = {},
  ): Promise<string> =>
    run<string>(page, "galatsa.text/insert", {
      ...{ parent, x, y, w, text: words, scale: 1 },
      ...look,
    });

  // The slides come first, so that what is shown one at a time has one to be shown in.
  const stops: Record<string, string> = {};
  await run(page, "galatsa.routes/add-route", { name: text.path });

  // --- All of it ---
  const { places, elements } = text;
  const all = maps.overview.frame;
  await write(all, [70, 60, 560], text.year, { style: "title" });
  await write(all, [70, 160, 560], text.lead, { fontSize: 27 });
  for (const [i, who] of (["norway", "england", "normandy"] as const).entries())
    await write(all, [70, 320 + 46 * i, 600], text.kings[who], {
      ...{ fontSize: 27, bold: true, color: COLOURS[who] },
    });
  const dot = { size: 16 };
  await place("overview", AT.orkney, places.orkney, "dot", { ...dot, side: "w" });
  await place("overview", AT.london, places.london, "dot", { ...dot, side: "w" });
  await place("overview", AT.york, places.york, "dot", { ...dot, side: "w" });
  const fleet = await sweep(
    "overview",
    [AT.solund, AT.shetland, AT.fairIsle, AT.tyne, AT.humber],
    ...([elements.fleet, COLOURS.norway, { width: 18 }] as const),
  );
  const duchy = await normandy("overview", 26);
  const crossing = await sweep(
    "overview",
    [AT.valery, AT.pevensey],
    ...([elements.crossing, COLOURS.normandy, { width: 14 }] as const),
  );

  // --- The north ---
  await place("north", AT.york, places.york, "town", { side: "nw" });
  const tadcaster = await place("north", AT.tadcaster, places.tadcaster, "dot", {
    ...{ ...dot, side: "w" },
  });
  const riccall = await place("north", AT.riccall, places.riccall, "harbour", {
    ...{ colour: COLOURS.norway, side: "w" },
  });
  const fulford = await place("north", AT.fulford, places.fulford, "battle");
  const bridge = await place("north", AT.bridge, places.bridge, "battle");
  const up = await sweep(
    "north",
    [
      ...[AT.sea, AT.humberMouth, AT.humber1, AT.humber2, AT.humber3],
      ...[AT.ouse, AT.riccall],
    ],
    ...([elements.up, COLOURS.norway, { to: riccall }] as const),
  );
  const toFulford = await sweep(
    "north",
    [AT.riccall, AT.fulford],
    elements.norwegians,
    COLOURS.norway,
    { from: riccall, to: fulford },
  );
  const toBridge = await sweep(
    "north",
    [AT.tadcaster, AT.york, AT.bridge],
    elements.english,
    COLOURS.england,
    { from: tadcaster, to: bridge },
  );

  // --- The south ---
  await normandy("south", 40);
  const london = await place("south", AT.london, places.london, "dot", {
    ...{ ...dot, side: "ne" },
  });
  const valery = await place("south", AT.valery, places.valery, "harbour");
  const pevensey = await place("south", AT.pevensey, places.pevensey, "flag", {
    ...{ side: "sw", colour: COLOURS.normandy },
  });
  const hastings = await place("south", AT.hastings, places.hastings, "battle");
  const crowned = await place("south", AT.westminster, places.crowned, "capital", {
    ...{ side: "w", colour: COLOURS.normandy },
  });
  const landing = await sweep(
    "south",
    [AT.valery, AT.pevensey],
    elements.crossing,
    COLOURS.normandy,
    { from: valery, to: pevensey },
  );
  const south = await sweep(
    "south",
    [AT.london, AT.hastings],
    elements.south,
    COLOURS.england,
    { from: london, to: hastings },
  );

  // --- How it is made ---
  const how = await run<string>(page, "galatsa.basics/frame", {
    rect: HOW,
    parent: null,
  });
  await run(page, "galatsa.basics/rename", { id: how, name: text.maps.how });
  await write(how, [110, 70, 1380], text.maps.how, { style: "title" });
  const list = await write(how, [110, 190, 1380], text.how(called).join("\n"), {
    fontSize: 31,
  });
  await run(page, "galatsa.text/bullets", { ids: [list] });
  await write(how, [110, 800, 1380], text.sources, { fontSize: 24 });

  // --- The path ---
  const steps = {
    overview: [fleet, duchy, crossing],
    north: [up, toFulford, fulford, toBridge, bridge],
    south: [landing, pevensey, south, hastings, crowned],
    how: [],
  };
  for (const name of ["overview", "north", "south", "how"] as const) {
    const frame = name === "how" ? how : maps[name].frame;
    await run(page, "galatsa.routes/add-stops-from-elements", { ids: [frame] });
    const stop = await page.evaluate(() => {
      const editor = (window as unknown as Dev).galatsaDev!.editor() as unknown as {
        doc: { getMap(name: string): { toJSON(): object } };
      };
      return Object.keys(editor.doc.getMap("stops").toJSON());
    });
    const made = stop.find((id) => !Object.values(stops).includes(id))!;
    stops[name] = made;
    await run(page, "galatsa.routes/set-stop-notes", {
      stop: made,
      text: text.notes[name],
    });
    if (steps[name].length > 0)
      await run(page, "galatsa.routes/show-one-at-a-time", {
        stop: made,
        ids: steps[name],
        on: true,
      });
  }
  return called;
}

interface Ends {
  readonly from?: string;
  readonly to?: string;
  readonly bow?: number;
  readonly width?: number;
}

/** A server for the web edition, unless there is one to use; and how to end it. */
async function serve(): Promise<{ url: string; end(): void }> {
  const given = process.env["E2E_EXAMPLE_URL"];
  if (given !== undefined) return { url: given, end() {} };
  const url = `http://localhost:${PORT}/`;
  const server = spawn(
    "pnpm",
    ["--filter", "@galatsa/web", "exec", "vite", "--port", String(PORT), "--strictPort"],
    { stdio: "ignore", detached: true },
  );
  const end = (): void => void process.kill(-server.pid!);
  for (let i = 0; i < 120; i++) {
    if (await fetch(url).catch(() => null)) return { url, end };
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  end();
  throw new Error("The server did not start");
}

const { url, end } = await serve();
/** Written when all is made: the page is loaded again when a file it has changes. */
const made = new Map<string, Uint8Array>();
const browser = await chromium.launch({ headless: true });
try {
  for (const language of ["nb", "en"] as const) {
    const context = await browser.newContext({ viewport: { width: 1500, height: 900 } });
    // The save button downloads where a page cannot ask where to save.
    await context.addInitScript(() => {
      delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
    });
    const page = await context.newPage();
    await page.goto(`${url}?scene=empty&lang=${language}&mode=advanced`);
    await page.waitForFunction(
      () => Boolean((window as unknown as Dev).galatsaDev?.editor()),
      null,
      { timeout: 120_000 },
    );
    const { title } = await make(page, language);
    await settled(page);
    await page.evaluate(async (title) => {
      const app = (window as unknown as Dev).galatsaDev!.app()!;
      const editor = (window as unknown as Dev).galatsaDev!.editor()!;
      editor.services.selection.set([]);
      editor.fitAll();
      const { session } = app.state.document!;
      await session.flush();
      if (!(await app.library.rename(session.slot, title))) throw new Error("No title");
    }, title);
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.locator('[data-id="editor/save-file"]').click(),
    ]);
    made.set(`england-1066.${language}.galatsa`, readFileSync(await download.path()));
    // Its picture is the one the start page has of it.
    const picture = await page.evaluate(async () => {
      const app = (window as unknown as Dev).galatsaDev!.app()!;
      const { slot } = app.state.document!.session;
      await app.showLibrary();
      return [...((await app.library.thumbnail(slot)) ?? [])];
    });
    if (picture.length === 0) throw new Error("No picture was made");
    made.set(`england-1066.${language}.jpg`, Uint8Array.from(picture));
    await context.close();
  }
} finally {
  await browser.close();
  end();
}
for (const [name, content] of made) {
  writeFileSync(join(OUT, name), content);
  console.log(`${name}: ${content.length} bytes`);
}
