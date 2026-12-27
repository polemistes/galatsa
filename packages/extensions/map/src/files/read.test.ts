// SPDX-License-Identifier: GPL-3.0-or-later

// Reading map files (docs/adr/0086-importing-map-files.md): the same small world in each
// format, and files that are broken or made to do harm, which end in a problem that can
// be told and never in anything else.

import { writeZip } from "@galatsa/format";
import { describe, expect, it, vi } from "vitest";
import { MapFile } from "./file.ts";
import { FileError, type FileProblem } from "./json.ts";
import { readMapFile } from "./read.ts";
import type { Contents, Thing } from "./things.ts";

// Many files each, on machines that do other things too.
vi.setConfig({ testTimeout: 60_000 });

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const read = (file: unknown): Contents =>
  readMapFile(bytes(typeof file === "string" ? file : JSON.stringify(file)), () => {});
const problemOf = (work: () => unknown): FileProblem | string => {
  try {
    work();
  } catch (error) {
    return error instanceof FileError ? error.problem : `threw ${String(error)}`;
  }
  return "none";
};
/** What a thing has, in plain lists. */
const plain = ({ properties, polygons, lines, points }: Thing) => ({
  properties,
  polygons: polygons.map((rings) => rings.map((ring) => [...ring])),
  lines: lines.map((line) => [...line]),
  points,
});

const SQUARE = [
  [10, 50],
  [12, 50],
  [12, 52],
  [10, 52],
  [10, 50],
];
const HOLE = [
  [10.5, 50.5],
  [10.5, 51],
  [11, 51],
  [10.5, 50.5],
];
const feature = (geometry: unknown, properties: unknown = {}) => ({
  type: "Feature",
  properties,
  geometry,
});
const collection = (features: unknown[], more = {}) => ({
  type: "FeatureCollection",
  ...more,
  features,
});
const LAND = feature({ type: "Polygon", coordinates: [SQUARE, HOLE] }, { name: "Land" });
const ROAD = feature(
  { type: "LineString", coordinates: [[1, 2], [3, 4, 100]] }, // prettier-ignore
  { name: "Road" },
);
const TOWN = feature({ type: "Point", coordinates: [5.32, 60.39] }, { name: "Town" });
const WORLD = {
  polygons: [[SQUARE.flat(), HOLE.flat()]],
  line: [1, 2, 3, 4],
  point: [5.32, 60.39],
};

describe("a map file", () => {
  it("is read as GeoJSON, with its areas, lines and places", () => {
    const { things, nowhere, isCut } = read(collection([LAND, ROAD, TOWN]));
    expect(things.map(plain)).toEqual([
      {
        properties: { name: "Land" },
        polygons: WORLD.polygons,
        lines: [],
        points: [],
      },
      { properties: { name: "Road" }, polygons: [], lines: [WORLD.line], points: [] },
      { properties: { name: "Town" }, polygons: [], lines: [], points: [WORLD.point] },
    ]);
    expect([nowhere, isCut]).toEqual([0, false]);
  });

  it("is read with what it says of itself, wherever that stands", () => {
    const after = `{"features":[${JSON.stringify(TOWN)}],"name":"n","type":"FeatureCollection"}`;
    expect(Object.fromEntries(read(after).about)).toEqual({ name: "n" });
    expect(read(after).things).toHaveLength(1);
  });

  it("is one feature, one shape, a list, or a line for each", () => {
    for (const file of [
      TOWN,
      TOWN.geometry,
      [TOWN],
      JSON.stringify(TOWN) + "\n" + JSON.stringify(ROAD) + "\n",
      `\u001e${JSON.stringify(TOWN)}\n`,
      `\ufeff${JSON.stringify(TOWN)}`,
    ])
      expect(read(file).things[0]!.points).toEqual([[5.32, 60.39]]);
  });

  it("is read in the letters it was written in", () => {
    const text = JSON.stringify(collection([feature(TOWN.geometry, { name: "Tromsø" })]));
    const old = Uint8Array.from(text, (letter) => letter.charCodeAt(0));
    const wide = new Uint8Array([0xff, 0xfe, ...[...text].flatMap((c) => [c.charCodeAt(0), 0])]); // prettier-ignore
    for (const file of [bytes(text), old, wide])
      expect(readMapFile(file, () => {}).things[0]!.properties).toEqual({
        name: "Tromsø",
      });
  });

  it("has several shapes in one feature, also in collections", () => {
    const { things } = read(
      feature({
        type: "GeometryCollection",
        geometries: [
          { type: "MultiPolygon", coordinates: [[SQUARE], [SQUARE, HOLE]] },
          { type: "MultiLineString", coordinates: [WORLD.line, SQUARE] },
          { type: "GeometryCollection", geometries: [TOWN.geometry] },
          { type: "MultiPoint", coordinates: [[1, 2], [3, 4]] }, // prettier-ignore
        ],
      }),
    );
    const { polygons, lines, points } = plain(things[0]!);
    expect(polygons.map((rings) => rings.length)).toEqual([1, 2]);
    // The first of the two lines is no list of places.
    expect(lines).toEqual([SQUARE.flat()]);
    expect(points).toEqual([[5.32, 60.39], [1, 2], [3, 4]]); // prettier-ignore
  });

  it("is read as TopoJSON, of its largest layer", () => {
    // Two areas with the arc between them, once each way; packed in steps.
    const topology = {
      type: "Topology",
      transform: { scale: [0.5, 0.5], translate: [10, 50] },
      arcs: [
        [[2, 0], [0, 2]], // prettier-ignore
        [[2, 2], [-2, 0], [0, -2], [2, 0]], // prettier-ignore
        [[2, 0], [2, 0], [0, 2], [-2, 0]], // prettier-ignore
      ],
      objects: {
        all: { type: "Polygon", arcs: [[1, 2]] },
        lands: {
          type: "GeometryCollection",
          geometries: [
            { type: "Polygon", arcs: [[0, 1]], properties: { name: "West" } },
            { type: "MultiPolygon", arcs: [[[2, -1]]], properties: { name: "East" } },
            { type: "Point", coordinates: [1, 1] },
          ],
        },
      },
    };
    const { things, layer } = read(topology);
    expect(layer).toBe("lands");
    expect(things.map(plain)).toEqual([
      {
        properties: { name: "West" },
        polygons: [[[11, 50, 11, 51, 10, 51, 10, 50, 11, 50]]],
        lines: [],
        points: [],
      },
      {
        properties: { name: "East" },
        polygons: [[[11, 50, 12, 50, 12, 51, 11, 51, 11, 50]]],
        lines: [],
        points: [],
      },
      { properties: {}, polygons: [], lines: [], points: [[10.5, 50.5]] },
    ]);
  });

  it("is read as GPX", () => {
    const { things, about } = read(`<?xml version="1.0"?>
      <!-- a trip --><gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">
      <metadata><name>All of it</name><copyright author="The &lt;walkers&gt;"/></metadata>
      <wpt lat="60.39" lon='5.32'><ele>12</ele><name>Fl&#248;yen &amp; more</name></wpt>
      <trk><name><![CDATA[Day <1>]]></name><trkseg><trkpt lat="2" lon="1"/><trkpt lat="4" lon="3">
        <time>2026-01-01</time></trkpt></trkseg><trkseg><trkpt lat="5" lon="5"/><trkpt lat="6" lon="6"/></trkseg></trk>
      <rte><name>Back</name><rtept lat="4" lon="3"/><rtept lat="2" lon="1"/><rtept lat="x" lon="1"/></rte>
      </gpx>`);
    expect(things.map(plain)).toEqual([
      {
        properties: { ele: "12", name: "Fløyen & more" },
        polygons: [],
        lines: [],
        points: [[5.32, 60.39]],
      },
      {
        properties: { name: "Day <1>" },
        polygons: [],
        lines: [WORLD.line, [5, 5, 6, 6]],
        points: [],
      },
      { properties: { name: "Back" }, polygons: [], lines: [[3, 4, 1, 2]], points: [] },
    ]);
    expect(about.get("copyright")).toBe("The <walkers>");
  });

  const at = (places: number[][]): string =>
    places.map(([x, y]) => `${x},${y},0`).join("\n ");
  const KML = `<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Doc</name><Folder>
    <Placemark id="a"><name>Land</name><TimeSpan><begin>1914-08</begin><end>1918</end></TimeSpan>
      <ExtendedData><Data name="population"><value>12</value></Data>
        <SchemaData schemaUrl="#s"><SimpleData name="king">Olav</SimpleData></SchemaData></ExtendedData>
      <MultiGeometry><Polygon>
        <innerBoundaryIs><LinearRing><coordinates>${at(HOLE)}</coordinates></LinearRing></innerBoundaryIs>
        <outerBoundaryIs><LinearRing><coordinates> ${at(SQUARE)} </coordinates></LinearRing></outerBoundaryIs>
      </Polygon><Point><coordinates>5.32,60.39</coordinates></Point></MultiGeometry></Placemark>
    <Placemark><name>Road</name><LineString><coordinates>1, 2 ,9 3 ,4</coordinates></LineString></Placemark>
    <NetworkLink><Link><href>https://example.com/more.kml</href></Link></NetworkLink>
    </Folder></Document></kml>`;

  it("is read as KML, also packed", () => {
    const things = [
      {
        properties: {
          name: "Land",
          begin: "1914-08",
          end: "1918",
          population: "12",
          king: "Olav",
        },
        polygons: WORLD.polygons,
        lines: [],
        points: [WORLD.point],
      },
      { properties: { name: "Road" }, polygons: [], lines: [WORLD.line], points: [] },
    ];
    expect(read(KML).things.map(plain)).toEqual(things);
    const packed = writeZip([
      { name: "images/a.png", data: bytes("a picture"), compress: false },
      { name: "doc.kml", data: bytes(KML), compress: true },
    ]);
    const { things: unpacked, layer } = readMapFile(packed, () => {});
    expect(unpacked.map(plain)).toEqual(things);
    expect(layer).toBeUndefined();
  });

  it("says which of several maps in a zip file was read", () => {
    const zip = writeZip([
      { name: "__MACOSX/a.geojson", data: bytes("junk"), compress: true },
      { name: "maps/a.geojson", data: bytes(JSON.stringify(TOWN)), compress: true },
      { name: "maps/b.geojson", data: bytes(JSON.stringify(ROAD)), compress: true },
    ]);
    const { things, layer } = readMapFile(zip, () => {});
    expect(things).toHaveLength(1);
    expect(layer).toBe("a.geojson");
  });
});

/** The bytes of numbers, each `[size, value]`: 4 and -4 whole, the least and the largest byte first; 8 with decimals. */
function packed(
  ...numbers: readonly (readonly [size: number, value: number])[]
): number[] {
  return numbers.flatMap(([size, value]) => {
    const view = new DataView(new ArrayBuffer(Math.abs(size)));
    if (size === 8) view.setFloat64(0, value, true);
    else view.setInt32(0, value, size > 0);
    return [...new Uint8Array(view.buffer)];
  });
}
const whole = (...values: number[]): number[] => packed(...values.map((v) => [4, v] as const)); // prettier-ignore
const reals = (...values: number[]): number[] => packed(...values.map((v) => [8, v] as const)); // prettier-ignore

/** A shape of several parts, as polygons and lines are written. */
const parted = (type: number, parts: readonly number[][][]): number[] => {
  const starts = parts.map((_, i) =>
    parts.slice(0, i).reduce((sum, { length }) => sum + length, 0),
  );
  const places = parts.flat(2);
  return [
    ...whole(type),
    ...reals(0, 0, 0, 0),
    ...whole(parts.length, places.length / 2, ...starts),
    ...reals(...places),
  ];
};
/** The file of the shapes. */
function shp(records: readonly number[][]): Uint8Array {
  const body = records.flatMap((record, i) => [
    ...packed([-4, i + 1], [-4, record.length / 2]),
    ...record,
  ]);
  const head = [...packed([-4, 9994]), ...new Array<number>(96).fill(0)];
  return Uint8Array.from([...head, ...body]);
}
/** The table: fields of twelve letters each. */
function dbf(fields: readonly string[], rows: readonly string[][]): Uint8Array {
  const text = (value: string, length: number): number[] => {
    const letters = [...bytes(value)].slice(0, length);
    return [...letters, ...new Array<number>(length - letters.length).fill(32)];
  };
  const first = 32 + 32 * fields.length + 1;
  const wide = 1 + 12 * fields.length;
  const head = new Uint8Array(32);
  const view = new DataView(head.buffer);
  view.setUint32(4, rows.length, true);
  view.setUint16(8, first, true);
  view.setUint16(10, wide, true);
  return Uint8Array.from([
    ...head,
    ...fields.flatMap((field) => {
      const [name = "", type = "C"] = field.split(":");
      const one = new Uint8Array(32);
      one.set(bytes(name));
      one[11] = type.charCodeAt(0);
      one[16] = 12;
      return [...one];
    }),
    0x0d,
    ...rows.flatMap((row) => [32, ...row.flatMap((value) => text(value, 12))]),
  ]);
}

describe("a Shapefile", () => {
  const back = (ring: number[][]): number[][] => [...ring].reverse();
  const HOLE_BACK = back(HOLE);
  const small = [[30, 0], [30, 1], [31, 1], [30, 0]]; // prettier-ignore
  const shapes = shp([
    // Outlines go with the clock, and holes against it, in any order.
    parted(5, [HOLE_BACK, small, back(SQUARE)]),
    parted(3, [[[1, 2], [3, 4]], [[5, 5], [6, 6]]]), // prettier-ignore
    [...whole(1), ...reals(5.32, 60.39)],
    whole(0),
    [...whole(8), ...reals(0, 0, 0, 0), ...whole(2), ...reals(1, 2, 3, 4)],
  ]);
  const table = dbf(
    ["NAME", "FROM:N"],
    [
      ["Land", "-500"],
      ["Veiå", "12.5"],
      ["Town", ""],
      ["Nothing", "1"],
      ["Two", "7"],
    ],
  );
  const zipped = (files: Record<string, Uint8Array>): Uint8Array =>
    writeZip(
      Object.entries(files).map(([name, data]) => ({ name, data, compress: true })),
    );

  it("is read with its table from a zip file", () => {
    const { things, nowhere, isCut } = readMapFile(
      zipped({ "a/lands.shp": shapes, "a/LANDS.DBF": table, "a/lands.shx": table }),
      () => {},
    );
    const [land, road, town, two] = things.map(plain);
    expect(land!.properties).toEqual({ NAME: "Land", FROM: -500 });
    expect(land!.polygons.map((rings) => rings.map((ring) => ring.slice(0, 2)))).toEqual([
      [[30, 0]],
      [
        [10, 50],
        [10.5, 50.5],
      ],
    ]);
    expect(road).toMatchObject({
      properties: { NAME: "Veiå", FROM: 12.5 },
      lines: [
        [1, 2, 3, 4],
        [5, 5, 6, 6],
      ],
    });
    expect(town).toMatchObject({
      properties: { NAME: "Town", FROM: "" },
      points: [[5.32, 60.39]],
    });
    expect(two!.points).toEqual([[1, 2], [3, 4]]); // prettier-ignore
    expect([nowhere, isCut]).toEqual([1, false]);
  });

  it("is read alone, without what the table says", () => {
    const { things } = readMapFile(shapes, () => {});
    expect(things).toHaveLength(4);
    expect(things[0]!.properties).toEqual({});
  });

  it("says in what coordinate system it is", () => {
    const prj = (text: string): FileProblem | string =>
      problemOf(() => {
        const files = { "a.shp": shapes, "a.dbf": table, "a.prj": bytes(text) };
        return new MapFile(zipped(files));
      });
    expect(prj('GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984"]]')).toBe("none");
    expect(prj('PROJCS["ETRS_1989_UTM_Zone_33N",GEOGCS["x"]]')).toBe("coordinates");
  });

  it("may be cut, or have any numbers in it", () => {
    for (let length = 4; length < shapes.length; length += 5) {
      const problem = problemOf(() => readMapFile(shapes.slice(0, length), () => {}));
      expect(["none", "damaged", "empty"], `${length} bytes`).toContain(problem);
    }
    let state = 11;
    const random = (n: number): number => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return Math.floor((state / 2 ** 32) * n);
    };
    for (let i = 0; i < 300; i++) {
      const [one, other] = [shapes.slice(), table.slice()];
      for (let k = 0; k < 6; k++) {
        one[100 + random(one.length - 100)] = random(256);
        other[random(other.length)] = random(256);
      }
      const problem = problemOf(() =>
        new MapFile(zipped({ "a.shp": one, "a.dbf": other })).facts("en"),
      );
      expect(problem.startsWith("threw"), `${i}: ${problem}`).toBe(false);
    }
  });
});

describe("a file that is no good", () => {
  it("says what is the matter", () => {
    const said: [FileProblem, unknown][] = [
      ["not-map", ""],
      ["not-map", "Hello"],
      ["not-map", { name: "a package", version: "1.0.0" }],
      ["not-map", [1, 2, 3].toString()],
      ["not-map", "<html><body>404</body></html>"],
      ["empty", collection([])],
      ["empty", collection([feature(null)])],
      ["empty", { type: "Topology", arcs: [], objects: {} }],
      ["empty", "<gpx></gpx>"],
      ["damaged", '{"type":"FeatureCollection","features":['],
      ["damaged", '{"type" "FeatureCollection"}'],
      ["damaged", '{"type":"FeatureCollection";}'],
    ];
    for (const [problem, file] of said)
      expect(
        problemOf(() => read(file)),
        JSON.stringify(file).slice(0, 60),
      ).toBe(problem);
    expect(problemOf(() => readMapFile(bytes("PK\u0003\u0004 and no more"), () => {}))).toBe("damaged"); // prettier-ignore
    const other = writeZip([{ name: "a.txt", data: bytes("a"), compress: true }]);
    expect(problemOf(() => readMapFile(other, () => {}))).toBe("not-map");
  });

  it("gives what came before the place it was cut at", () => {
    const text = JSON.stringify(collection([LAND, ROAD, TOWN]));
    for (let length = 0; length < text.length; length += 3) {
      const problem = problemOf(() => {
        const { things, isCut } = read(text.slice(0, length));
        expect(isCut).toBe(true);
        expect(things.length).toBeLessThanOrEqual(3);
      });
      expect(["none", "damaged", "not-map"], `${length} bytes`).toContain(problem);
    }
    const cut = read(text.slice(0, text.length - 30));
    expect([cut.isCut, cut.things.length]).toEqual([true, 2]);
  });

  it("gives the features that can be read", () => {
    const text = `{"type":"FeatureCollection","features":[
      ${JSON.stringify(TOWN)}, {"type":"Feature","geometry":{"type":"Point","coordinates":[1,,2]}},
      {"type":"Feature","geometry":{"type":"Point","coordinates":[NaN,2]}}, null, 7, "x", [],
      ${JSON.stringify(ROAD)}]}`;
    const { things, nowhere } = read(text);
    expect([things.length, nowhere]).toEqual([2, 6]);
  });

  it("has anything where a place should be", () => {
    const odd = [
      null,
      7,
      "x",
      {},
      [],
      [[]],
      [[[]]],
      [1],
      ["1", "2"],
      [null, null],
      [[1, 2], "x", [3], [true, 4]],
      { length: 1e9 },
      [Number.MAX_VALUE, 0],
      [1e308, 1e308],
      [-0, "0"],
      Array.from({ length: 20 }, () => [[[[1]]]]),
    ];
    const types = ["Point", "MultiPoint", "LineString", "MultiLineString", "Polygon"];
    for (const type of [...types, "MultiPolygon", "GeometryCollection", "Circle", 3])
      for (const coordinates of odd) {
        const geometry = { type, coordinates, geometries: coordinates };
        const file = JSON.stringify(collection([feature(geometry, coordinates), TOWN]));
        expect(
          problemOf(() => {
            const map = new MapFile(bytes(file.replaceAll("null", "1e999")));
            map.facts("en");
            map.make({
              year: null,
              name: "name",
              window: null,
              wholes: true,
              without: [],
              language: "en",
            });
          }),
          file.slice(0, 120),
        ).toBe("none");
      }
  });

  it("goes too deep", () => {
    const deep = (n: number): string => "[".repeat(n) + "]".repeat(n);
    expect(problemOf(() => read(`{"type":"Feature","geometry":${deep(1e6)}}`))).toBe(
      "damaged",
    );
    expect(problemOf(() => read("[".repeat(1e6)))).toBe("damaged");
    expect(problemOf(() => read("<a>".repeat(1e5)))).toBe("damaged");
    expect(problemOf(() => read('{"a":'.repeat(1e5)))).toBe("damaged");
  });

  it("takes no longer than it should to say so", () => {
    const start = performance.now();
    const long = 2e6;
    for (const text of [
      `{"type":"${"\\".repeat(long)}`,
      `"${"a".repeat(long)}`,
      `<a ${'b="'.repeat(long / 3)}`,
      `<!--${"<!--".repeat(long / 4)}`,
      `<a>${"<![CDATA[".repeat(long / 9)}`,
      `<gpx>${"</b>".repeat(long / 4)}`,
      `<${"a".repeat(long)}<`,
      `<${"a".repeat(long)}`,
      `<gpx><wpt ${"a".repeat(long)}></wpt></gpx>`,
      `<gpx><wpt ${"a ".repeat(long / 2)}></wpt></gpx>`,
      `<gpx>${"<!>".repeat(long / 3)}</gpx>`,
      `<gpx>${"<?>".repeat(long / 3)}</gpx>`,
      `<kml><Placemark><coordinates>${"1".repeat(long)}</coordinates></Placemark></kml>`,
      `<kml><Placemark><coordinates>1${" ".repeat(long)}</coordinates></Placemark></kml>`,
      `<gpx>${"<".repeat(long)}`,
      `<gpx>&${"&a".repeat(long / 2)};</gpx>`,
      `<kml><Placemark><coordinates>${"1,".repeat(long / 2)}</coordinates></Placemark></kml>`,
    ])
      problemOf(() => read(text));
    expect(performance.now() - start).toBeLessThan(20_000);
  });

  it("puts the same arc in too many shapes", () => {
    const arcs = [Array.from({ length: 1000 }, (_, i) => [i / 100, i / 100])];
    const rings = [Array.from({ length: 1000 }, () => 0)];
    const geometries = Array.from({ length: 1000 }, () => ({ type: "Polygon", arcs: rings })); // prettier-ignore
    const objects = { a: { type: "GeometryCollection", geometries } };
    expect(problemOf(() => read({ type: "Topology", arcs, objects }))).toBe("damaged");
  });

  it("is random bytes, or a map with some of its bytes changed", () => {
    let state = 7;
    const random = (n: number): number => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return Math.floor((state / 2 ** 32) * n);
    };
    const good = bytes(JSON.stringify(collection([LAND, ROAD, TOWN])));
    for (let i = 0; i < 2000; i++) {
      const file = i % 4 === 0 ? Uint8Array.from({ length: random(200) }, () => random(256)) : good.slice(); // prettier-ignore
      if (i % 4 !== 0)
        for (let k = 0; k < 4; k++) file[random(file.length)] = random(256);
      const problem = problemOf(() => new MapFile(file).facts("en"));
      expect(problem.startsWith("threw"), `${i}: ${problem}`).toBe(false);
    }
  });
});
