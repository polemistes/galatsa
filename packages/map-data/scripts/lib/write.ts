// SPDX-License-Identifier: GPL-3.0-or-later

// Writes a data file (src/format.ts).

import { deflateSync } from "fflate";
import {
  type BlockName,
  fold,
  type Header,
  type ItemKind,
  MAGIC,
} from "../../src/format.ts";
import type { Box } from "./boxes.ts";
import type { Points } from "./grid.ts";
import type { PolygonRefs, RingRefs } from "./topology.ts";

export interface Item {
  readonly id?: string;
  readonly class: string;
  /** The zoom of a web map from which it is shown: the lower, the more important. */
  readonly rank: number;
  readonly polygons?: readonly PolygonRefs[];
  readonly lines?: RingRefs;
  /** A point's number. */
  readonly at?: number;
  /** In steps: west, south, width, height. */
  readonly box?: Box;
  readonly between?: readonly [string | undefined, string | undefined];
  readonly in?: string;
  readonly population?: number;
  readonly tint?: number;
}

export interface LayerFile {
  readonly data: string;
  readonly layer: string;
  readonly level: string;
  readonly classes: readonly (readonly [string, ItemKind])[];
  readonly items: readonly Item[];
  readonly arcs: readonly (readonly number[])[];
  readonly points: Points;
  readonly refs?: readonly string[];
  readonly extra?: Readonly<Record<string, unknown>>;
}

/** Writes whole numbers as the blocks have them (src/format.ts). */
export class Numbers {
  readonly #bytes: number[] = [];

  get length(): number {
    return this.#bytes.length;
  }

  push(value: number): void {
    if (!Number.isSafeInteger(value) || value < 0)
      throw new Error(`Cannot write ${value}.`);
    let rest = value;
    while (rest >= 128) {
      this.#bytes.push((rest % 128) + 128);
      rest = Math.floor(rest / 128);
    }
    this.#bytes.push(rest);
  }

  bytes(): Uint8Array {
    return Uint8Array.from(this.#bytes);
  }
}

export function writeLayer(file: LayerFile): Uint8Array {
  const { points } = file;
  // Items with an id first, so the ids are a plain list.
  const items = [...file.items].sort(
    (a, b) => Number(a.id === undefined) - Number(b.id === undefined),
  );
  const ids = items.flatMap((item) => (item.id === undefined ? [] : [item.id]));
  const refs = file.refs ?? ids;
  const placeOf = new Map(refs.map((id, index) => [id, index + 1]));
  const reference = (id: string | undefined): number => {
    if (id === undefined) return 0;
    const place = placeOf.get(id);
    if (place === undefined)
      throw new Error(`${file.layer} points to ${id}, which it lacks.`);
    return place;
  };
  const kinds = new Map(file.classes);
  const classPlace = new Map(file.classes.map(([name], index) => [name, index]));

  const blocks = new Map<BlockName, Numbers>();
  const block = (name: BlockName): Numbers => {
    const known = blocks.get(name);
    if (known) return known;
    const made = new Numbers();
    blocks.set(name, made);
    return made;
  };

  // The arcs in the order the items use them, and none that no item uses.
  const place = new Map<number, number>();
  const order: number[] = [];
  const arcPlace = (index: number): number => {
    const known = place.get(index);
    if (known !== undefined) return known;
    place.set(index, order.length);
    order.push(index);
    return order.length - 1;
  };

  const hasIn = items.some((item) => item.in !== undefined);
  let west = 0;
  let south = 0;
  let x = 0;
  let y = 0;
  for (const item of items) {
    const kind = kinds.get(item.class);
    if (kind === undefined) throw new Error(`Unknown class ${item.class}.`);
    block("class").push(classPlace.get(item.class)!);
    block("rank").push(Math.round(item.rank * 10));
    if (hasIn) block("in").push(reference(item.in));
    if (item.population !== undefined) block("population").push(item.population);
    const shape = block("shape");
    if (kind === "point") {
      const nextX = points.xs[item.at!]!;
      const nextY = points.ys[item.at!]!;
      shape.push(fold(nextX - x));
      shape.push(fold(nextY - y));
      x = nextX;
      y = nextY;
      continue;
    }
    const box = item.box!;
    block("box").push(fold(box[0] - west));
    block("box").push(fold(box[1] - south));
    block("box").push(box[2]);
    block("box").push(box[3]);
    west = box[0];
    south = box[1];
    let previous = 0;
    const writeArcs = (refsOfRing: RingRefs): void => {
      shape.push(refsOfRing.length);
      for (const ref of refsOfRing) {
        const index = arcPlace(ref >= 0 ? ref : ~ref);
        shape.push(fold(index - previous) * 2 + (ref >= 0 ? 0 : 1));
        previous = index;
      }
    };
    if (kind === "line") {
      writeArcs(item.lines!);
      if (item.between) {
        block("between").push(reference(item.between[0]));
        block("between").push(reference(item.between[1]));
      }
    } else {
      shape.push(item.polygons!.length);
      for (const polygon of item.polygons!) {
        shape.push(polygon.length);
        for (const ring of polygon) writeArcs(ring);
      }
      if (item.tint !== undefined) block("tint").push(item.tint);
    }
  }
  if (order.length > 0) {
    const out = block("points");
    const lengths = block("lengths");
    for (const index of order) {
      const arc = file.arcs[index]!;
      const before = out.length;
      out.push(fold(points.xs[arc[0]!]!));
      out.push(fold(points.ys[arc[0]!]!));
      for (let i = 1; i < arc.length; i++) {
        out.push(fold(points.dx(arc[i - 1]!, arc[i]!)));
        out.push(fold(points.dy(arc[i - 1]!, arc[i]!)));
      }
      lengths.push(out.length - before);
    }
  }
  const header: Header = {
    v: 1,
    data: file.data,
    layer: file.layer,
    level: file.level,
    items: items.length,
    arcs: order.length,
    classes: file.classes,
    ids,
    ...(file.refs ? { refs: file.refs } : {}),
    blocks: [...blocks].map(([name, numbers]) => [name, numbers.length] as const),
    ...(file.extra ? { extra: file.extra } : {}),
  };
  return pack(
    header,
    [...blocks.values()].map((numbers) => numbers.bytes()),
  );
}

/** Packs a header and its blocks. */
export function pack(header: object, blocks: readonly Uint8Array[]): Uint8Array {
  const head = new TextEncoder().encode(JSON.stringify(header));
  const length = 4 + head.length + blocks.reduce((sum, bytes) => sum + bytes.length, 0);
  const plain = new Uint8Array(length);
  new DataView(plain.buffer).setUint32(0, head.length, true);
  plain.set(head, 4);
  let at = 4 + head.length;
  for (const bytes of blocks) {
    plain.set(bytes, at);
    at += bytes.length;
  }
  // A library with a fixed version, not Node's zlib: another version of Node could
  // give other bytes for the same data.
  const packed = deflateSync(plain, { level: 9, mem: 12 });
  const file = new Uint8Array(MAGIC.length + packed.length);
  file.set(new TextEncoder().encode(MAGIC));
  file.set(packed, MAGIC.length);
  return file;
}
