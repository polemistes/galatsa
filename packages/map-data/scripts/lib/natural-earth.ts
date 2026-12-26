// SPDX-License-Identifier: GPL-3.0-or-later

// Reads Natural Earth's GeoJSON files. Their property names are in capitals in some
// files and not in others; here they are all small letters.

import { POLE, STEPS, toSteps } from "./grid.ts";
import type { SourcePolygon } from "./overlay.ts";

export type Properties = Readonly<Record<string, unknown>>;
type Position = readonly number[];

export interface Feature {
  readonly properties: Properties;
  readonly type: string;
  readonly coordinates: unknown;
}

export function readFeatures(text: string): Feature[] {
  const file = JSON.parse(text) as {
    features: {
      properties: object;
      geometry: { type: string; coordinates: unknown } | null;
    }[];
  };
  return file.features
    .filter((feature) => feature.geometry !== null)
    .map((feature) => ({
      properties: Object.fromEntries(
        Object.entries(feature.properties).map(([key, value]) => [
          key.toLowerCase(),
          value,
        ]),
      ),
      type: feature.geometry!.type,
      coordinates: feature.geometry!.coordinates,
    }));
}

/** A property as text, without spaces round it; empty when it is missing. */
export function text(feature: Feature, key: string): string {
  const value = feature.properties[key];
  if (value === null || value === undefined || value === -99 || value === "-99")
    return "";
  // Some names have an invisible byte order mark in front.
  return String(value).replaceAll("\uFEFF", "").trim();
}

export function number(feature: Feature, key: string): number | undefined {
  const value = feature.properties[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/**
 * A line without leaps: a segment that goes a third of the way round the globe or more
 * (the Southern Ocean's edge at 60° south is one segment from 180° west to 180° east)
 * is divided, since on the globe its two ends can be the same place.
 */
function withoutLeaps(
  line: readonly (readonly [number, number])[],
): (readonly [number, number])[] {
  const result = [line[0]!];
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = line[i - 1]!;
    const [bx, by] = line[i]!;
    const parts = Math.abs(bx - ax) < STEPS / 3 ? 1 : 36;
    for (let part = 1; part < parts; part++) {
      const t = part / parts;
      result.push([ax + (bx - ax) * t, ay + (by - ay) * t]);
    }
    result.push([bx, by]);
  }
  return result;
}

/** Some edges at the date line are a few metres short of it, */
const DATE_LINE = STEPS / 2 - 5;
/** and some at the pole a few kilometres. */
const NEARLY_POLE = POLE - 3000;

function steps(position: Position): readonly [number, number] {
  const x = toSteps(position[0]!);
  const y = toSteps(position[1]!);
  return [
    Math.abs(x) >= DATE_LINE ? (Math.sign(x) * STEPS) / 2 : x,
    Math.abs(y) >= NEARLY_POLE ? Math.sign(y) * POLE : y,
  ];
}

/** The polygons of an area, in steps. */
export function polygons(feature: Feature): SourcePolygon[] {
  if (feature.type !== "Polygon" && feature.type !== "MultiPolygon") return [];
  const list = (
    feature.type === "Polygon" ? [feature.coordinates] : feature.coordinates
  ) as Position[][][];
  return list.map((polygon) => polygon.map((ring) => withoutLeaps(ring.map(steps))));
}

/** The lines of a line feature, in steps. */
export function lines(feature: Feature): (readonly [number, number])[][] {
  if (feature.type !== "LineString" && feature.type !== "MultiLineString") return [];
  const list = (
    feature.type === "LineString" ? [feature.coordinates] : feature.coordinates
  ) as Position[][];
  return list.map((line) => line.map(steps));
}
