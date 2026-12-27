// SPDX-License-Identifier: GPL-3.0-or-later

// Map files that are dropped, pasted or picked (docs/adr/0086-importing-map-files.md):
// the importer reads the file in a worker of its own, and a command then asks the user
// what of it is to come (choice.ts). Nothing the file refers to is fetched.

import type { Fragment, Json } from "@galatsa/core";
import {
  defineCommand,
  throwIfCancelled,
  type ImporterDefinition,
  type ToolDefinition,
} from "@galatsa/extension-api/editing";
import { FILE_TOOL, MAP_COMMANDS } from "../commands.ts";
import { signalOf } from "../derive.ts";
import { mapLabel } from "../view.ts";
import { FileChooser, askAbout, dropFile, isKept, keepFile } from "./choice.ts";
import { openFile } from "./client.ts";
import { FileError } from "./json.ts";

const NOTHING: Fragment = {
  elements: {},
  roots: [],
  stops: {},
  routes: {},
  fallbackViews: {},
  assets: {},
};

/** Whether a file whose name says nothing begins as GeoJSON and its like do. */
function looksLikeMap(head: Uint8Array): boolean {
  const text = new TextDecoder().decode(head);
  return (
    /^\s*\{/.test(text) &&
    /"type"\s*:\s*"(FeatureCollection|Feature|Topology)"/.test(text)
  );
}

export const mapFileImporter: ImporterDefinition = {
  name: "files",
  label: mapLabel("file.name"),
  quick: true,
  fileTypes: [
    {
      label: mapLabel("file.name"),
      mediaTypes: [
        "application/geo+json",
        "application/vnd.geo+json",
        "application/gpx+xml",
        "application/vnd.google-earth.kml+xml",
        "application/vnd.google-earth.kmz",
      ],
      // Those that are not only for maps last: which one it is, the reader finds out.
      extensions: [
        "geojson",
        "geojsonl",
        "topojson",
        "gpx",
        "kml",
        "kmz",
        "shp",
        "json",
        "zip",
      ],
    },
  ],
  sniff: looksLikeMap,
  async read(source, { cancellation, progress, at }) {
    const { name } = source;
    try {
      const signal = signalOf(cancellation);
      const file = await openFile(source.blob(), progress, signal);
      throwIfCancelled(cancellation);
      const id = keepFile({ file, name, at: at ?? null });
      // Stopped while the next file is read, nobody asks about this one.
      cancellation.onCancel(() => dropFile(id));
      return {
        fragment: NOTHING,
        notices: [],
        additions: [{ command: MAP_COMMANDS.chooseFile, item: id }],
      };
    } catch (error) {
      throwIfCancelled(cancellation);
      if (!(error instanceof FileError)) throw error;
      const { problem, detail } = error;
      const message = mapLabel(
        problem === "coordinates" && detail !== ""
          ? "file.problem.system"
          : `file.problem.${problem}`,
      );
      return {
        fragment: NOTHING,
        notices: [{ message, values: { name, system: detail } }],
      };
    }
  },
};

const filesIn = (args: unknown): readonly Json[] => {
  const { items } = (args ?? {}) as { items?: unknown };
  return Array.isArray(items) ? (items as Json[]).filter(isKept) : [];
};

/** Asks about files that have been read. */
export const chooseFile = defineCommand<unknown, boolean>({
  name: "choose-from-file",
  label: mapLabel("file.name"),
  quick: true,
  internal: true,
  undoable: false,
  enabled: (_ctx, args) => filesIn(args).length > 0,
  execute({ doc, services: { tools } }, args) {
    askAbout(doc, filesIn(args) as number[]);
    // While one is asked about, the others wait for it.
    return tools.current() === FILE_TOOL || tools.pick(FILE_TOOL);
  },
});

/** The panel is this tool's: another tool, or Escape, gives the file up. */
export const fileTool: ToolDefinition = {
  name: "from-file",
  label: mapLabel("file.name"),
  quick: true,
  unlisted: true,
  cursor: "default",
  commands: [MAP_COMMANDS.insertFile],
  start(session) {
    const chooser = FileChooser.open(session);
    if (chooser === null) {
      session.done();
      return {};
    }
    let isDown = false;
    return {
      pointerDown(event) {
        isDown = event.button === 0;
      },
      // A click on a map says that it is the one.
      pointerUp(event) {
        if (isDown) chooser.pick(event);
        isDown = false;
      },
      pointerCancel() {
        isDown = false;
      },
      keyDown({ key }) {
        if (key === "Escape") chooser.cancel();
        else if (key !== "Enter") return false;
        else void chooser.insert();
        return true;
      },
      ownsPress: () => true,
      stop: () => chooser.close(),
    };
  },
};
