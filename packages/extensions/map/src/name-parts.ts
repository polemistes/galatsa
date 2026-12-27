// SPDX-License-Identifier: GPL-3.0-or-later

// The names on a map as parts of it that are picked, moved, hidden and rewritten
// (docs/adr/0080-names-on-a-map.md). A part is a text: an area's is its id
// ("c:NOR", areas.ts), and a name's the same with a word before it
// ("name/c:NOR"), so a click on "Norge" is for the name and one beside it for the
// country.

import type { Json } from "@galatsa/core";
import type { ElementBox } from "@galatsa/extension-api";
import type {
  DrawContext,
  PartMoving,
  PartPicking,
} from "@galatsa/extension-api/editing";
import { ACCENT, areaPicking, cutOfMap, devicePixel, drawPickedAreas } from "./areas.ts";
import { MAP_COMMANDS } from "./commands.ts";
import { cutDecoder, type MapCut } from "./cut.ts";
import { lineUnit } from "./draw.ts";
import { LEADING } from "./letters.ts";
import { DATA_ID_PATTERN, type MapModel, type NameChoice } from "./model.ts";
import { nameAt, namesOn } from "./names-on-map.ts";

const BEFORE = "name/";

/** The part a name is, by the id of what has it. */
export const namePart = (id: string): string => `${BEFORE}${id}`;

/** The id of what has the name a part is; null for a part that is an area. */
export function namedBy(part: string): string | null {
  const id = part.startsWith(BEFORE) ? part.slice(BEFORE.length) : "";
  return DATA_ID_PATTERN.test(id) ? id : null;
}

/** The ids of the names among some parts. */
export const namesIn = (parts: readonly string[]): string[] =>
  parts.flatMap((part) => namedBy(part) ?? []);

/** The areas among some parts. */
export const areasIn = (parts: readonly string[]): string[] =>
  parts.filter((part) => namedBy(part) === null);

/** The user's choices for names as a map's data has them (`names` in model.ts). */
export function entriesOf(
  choices: ReadonlyMap<string, NameChoice>,
): Record<string, Json> {
  return Object.fromEntries(
    [...choices].flatMap(([id, choice]) =>
      Object.entries(choice).map(([key, value]) => [`${id}/${key}`, value as Json]),
    ),
  );
}

/** Rounded, so that it is short in the file: a ten-thousandth of a letter. */
const short = (value: number): number => Math.round(value * 1e4) / 1e4;

/**
 * Where names are when they are moved by some way of the box's units: entries of
 * `names`, counted from where each is at home, so that it stays there whatever
 * else changes on the map. None for a name that is not on it.
 */
export function movedNames(
  model: MapModel,
  cut: MapCut,
  box: Pick<ElementBox, "w" | "h">,
  ids: readonly string[],
  [dx, dy]: readonly [number, number],
): Record<string, Json> {
  const unit = lineUnit(box);
  const { names, towns } = namesOn(model, cut, box);
  const isTown = new Set(towns.map(({ id }) => id));
  const entries: Record<string, Json> = {};
  for (const { id, box: at, lines, size, home } of names) {
    if (!ids.includes(id)) continue;
    // A town's name is held where it begins, any other in its middle.
    const x = isTown.has(id) ? at[0] : (at[0] + at[2]) / 2;
    const y = lines[0]!.y + ((lines.length - 1) * LEADING * size) / 2;
    entries[`${id}/move`] = [
      short((x + dx / unit - home[0]) / size),
      short((y + dy / unit - home[1]) / size),
    ];
  }
  return entries;
}

/** Draws a frame round names of a map, by their parts. */
function drawPickedNames(
  ctx: DrawContext,
  model: MapModel,
  box: ElementBox,
  ids: readonly string[],
): void {
  if (model.cut === null || ids.length === 0) return;
  const read = ctx.decoded(model.cut.asset, cutDecoder);
  if (read.state !== "ready") return;
  const unit = lineUnit(box);
  const pixel = devicePixel(ctx);
  const plan = namesOn(model, read.value, box);
  const boxes = [
    ...plan.names.map(({ id, box: at }) => ({ id, at })),
    // A town without its name.
    ...plan.towns.map(({ id, x, y, radius: r }) => ({
      id,
      at: [x - r, y - r, x + r, y + r] as const,
    })),
  ];
  for (const wanted of ids) {
    const found = boxes.find(({ id }) => id === wanted);
    if (found === undefined) continue;
    const [x0, y0, x1, y1] = found.at;
    const path = ctx.createPath();
    const air = 3 * pixel;
    path.roundRect(
      x0 * unit - air,
      y0 * unit - air,
      (x1 - x0) * unit + 2 * air,
      (y1 - y0) * unit + 2 * air,
      3 * pixel,
    );
    ctx.withOpacity(0.12, () => ctx.fill(path, ACCENT));
    ctx.stroke(path, { color: ACCENT, width: 1.5 * pixel });
  }
}

const moving: PartMoving<MapModel> = {
  can: (part) => namedBy(part) !== null,
  command: MAP_COMMANDS.moveNames,
  preview(model, box, parts, by, decoded) {
    const cut = cutOfMap(model, decoded);
    if (cut === null) return null;
    const entries = {
      ...entriesOf(model.names),
      ...movedNames(model, cut, box, namesIn(parts), by),
    };
    return { names: { $y: "map", entries } } as never;
  },
};

/** What a click on a selected map picks: the name that is there, or the area. */
export const mapPicking: PartPicking<MapModel> = {
  partAt(model, box, point, reach, decoded) {
    const cut = cutOfMap(model, decoded);
    if (cut === null) return null;
    const id = nameAt(namesOn(model, cut, box), box, point, reach);
    return id === null
      ? areaPicking.partAt(model, box, point, reach, decoded)
      : namePart(id);
  },
  draw(ctx, model, box, parts) {
    drawPickedAreas(ctx, model, box, areasIn(parts));
    drawPickedNames(ctx, model, box, namesIn(parts));
  },
  remove: MAP_COMMANDS.removeParts,
  move: moving,
};
