// SPDX-License-Identifier: GPL-3.0-or-later

// What the user is told where a map is made of coarser data than it should be,
// since the fine data is not to be had
// (docs/adr/0081-map-data-in-the-editions.md): in the panel while the map's view
// is chosen, and in a notice when the map has got its data.

import type { Label } from "@galatsa/extension-api";
import type { MessageValues } from "@galatsa/i18n";
import type { MissingData } from "./make/source.ts";
import { mapLabel } from "./view.ts";

let isInstalled = false;

/**
 * The program is installed on the machine, with its map data beside it: what is
 * not there has to be installed. Else it is a page, and what is not on the site
 * any more is with a newer version of it.
 */
export function mapDataIsInstalled(): void {
  isInstalled = true;
}

/**
 * What is said: that the map's lines, its mountains, or the map to come are
 * coarser, or that a map did not get better data.
 */
export type Coarser =
  | "coarser"
  | "terrain.coarser"
  | "panel.coarser"
  | "panel.coarser.any"
  | "update.coarser";

/** The message, with why and what can be done about it. */
export function coarserText(
  t: (key: Label) => string,
  what: Coarser | "language.absent" | "territory.coarser" | "follow.coarser",
  why: MissingData,
): { readonly message: Label; readonly values: MessageValues } {
  const reason =
    why === "offline"
      ? mapLabel("coarser.offline")
      : isInstalled
        ? mapLabel("coarser.not-installed")
        : mapLabel("coarser.old-page");
  return { message: mapLabel(what), values: { why: t(reason) } };
}

/** That an area was made of coarser data, and what can be done about it. */
export function areaText(
  t: (key: Label) => string,
  why: MissingData,
): { readonly message: Label; readonly values?: MessageValues } {
  // The area is no map: it does not get better data by itself, or by asking for it.
  if (why === "offline") return { message: mapLabel("territory.offline") };
  return coarserText(t, "territory.coarser", why);
}

/** That what is drawn follows coarser lines than there are, and what can be done about it. */
export function linesText(
  t: (key: Label) => string,
  why: MissingData,
): { readonly message: Label; readonly values?: MessageValues } {
  if (why === "offline") return { message: mapLabel("follow.offline") };
  return coarserText(t, "follow.coarser", why);
}

/** Why a map does not get its names in the language that was chosen: its lines would be coarser for it. */
export function languageText(
  t: (key: Label) => string,
  why: MissingData,
): { readonly message: Label; readonly values?: MessageValues } {
  // They come by themselves when there is a network again.
  if (why === "offline") return { message: mapLabel("language.offline") };
  return coarserText(t, "language.absent", why);
}
