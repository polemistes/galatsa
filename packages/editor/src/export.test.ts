// SPDX-License-Identifier: GPL-3.0-or-later

import { FRAME_TYPE, routeSteps } from "@galatsa/core";
import {
  addElement,
  addRoute,
  addStop,
  deleteElements,
  insertRouteEntry,
  stopsAndRoutesOf,
} from "@galatsa/core/ydoc";
import {
  EXTENSION_API_VERSION,
  defineViewExtension,
  messageKey,
} from "@galatsa/extension-api";
import {
  CancelledError,
  defineEditExtension,
  type ExporterDefinition,
  type ExportInput,
} from "@galatsa/extension-api/editing";
import { defineMessages } from "@galatsa/i18n";
import { memoryFile, type FileTarget } from "@galatsa/storage";
import { afterEach, describe, expect, it } from "vitest";
import type { Editor } from "./editor.ts";
import {
  BlobCollector,
  EXPORT_MESSAGES,
  fileNameOf,
  sizeText,
  withExtension,
  type ExportTargetPicker,
} from "./export.ts";
import { planBands, tileCanvas, TILE_PIXELS, TILE_SIDE } from "./export-render.ts";
import { loadExtensions, registerEditorMessages } from "./extensions.ts";
import { SHELL } from "./shell-commands.ts";
import { runEntry, searchEntries } from "./ui/command-search.ts";
import { testEditor, testI18n } from "./test-support.ts";

// An extension with exporters, in this one file: the editor offers them in
// its export menu, its dialog and the command search without a change.
const messages = defineMessages("test.export", {
  nb: { dump: "Dump", slow: "Sakte", broken: "Ødelagt", width: "Bredde", file: "Fil" },
  en: { dump: "Dump", slow: "Slow", broken: "Broken", width: "Width", file: "File" },
});
const label = (key: "dump" | "slow" | "broken" | "width" | "file") =>
  messageKey(messages, key);
const fileType = {
  label: label("file"),
  mediaTypes: ["text/plain"],
  extensions: ["txt"],
};

/** The inputs the exporters got, newest last. */
const inputs: ExportInput[] = [];
/** Resolves the slow exporter's wait. */
let release: (() => void) | null = null;

const dump: ExporterDefinition = {
  name: "dump",
  label: label("dump"),
  quick: true,
  fileType,
  scopes: ["stop", "canvas", "selection"],
  options: [
    {
      key: "width",
      label: label("width"),
      quick: true,
      control: { kind: "number", min: 10, max: 100, step: 1 },
      default: 50,
    },
  ],
  async write(input, output) {
    inputs.push(input);
    const text = JSON.stringify({
      scope: input.scope,
      options: input.options,
      elements: Object.keys(input.snapshot.elements).sort(),
    });
    // In two chunks: the host joins them.
    const bytes = new TextEncoder().encode(text);
    await output.write(bytes.slice(0, 5));
    await output.write(bytes.slice(5));
    return { notices: [] };
  },
};

const slow: ExporterDefinition = {
  name: "slow",
  label: label("slow"),
  quick: true,
  fileType,
  scopes: ["canvas"],
  async write(_input, output, context) {
    await output.write(new TextEncoder().encode("half"));
    await new Promise<void>((resolve, reject) => {
      release = resolve;
      context.cancellation.onCancel(() => reject(new CancelledError()));
    });
    await output.write(new TextEncoder().encode(" and the rest"));
    return { notices: [] };
  },
};

const broken: ExporterDefinition = {
  name: "broken",
  label: label("broken"),
  fileType,
  scopes: ["canvas"],
  async write(_input, output) {
    await output.write(new TextEncoder().encode("half"));
    throw new Error("Broken on purpose");
  },
};

const testExport = defineEditExtension({
  view: defineViewExtension({
    id: "test.export",
    version: "0.1.0",
    api: EXTENSION_API_VERSION,
    messages: [messages],
  }),
  contributes: { exporters: [dump, slow, broken] },
});

/** Saves into memory files; `null` from `next` is a cancelled save dialog. */
function picker(next: () => FileTarget | null = () => memoryFile("x")) {
  const asked: { name: string; mediaType: string }[] = [];
  const pick: ExportTargetPicker = async (name, _label, type) => {
    asked.push({ name, mediaType: type.mediaType });
    const target = next();
    return target === null ? null : { ...target, name };
  };
  return { asked, pick };
}

const open: Editor[] = [];
afterEach(() => {
  for (const e of open.splice(0)) e.dispose();
  inputs.length = 0;
  release = null;
});

function setup(pick: ExportTargetPicker = picker().pick) {
  const i18n = testI18n();
  const loaded = loadExtensions(i18n, [testExport]);
  if (loaded.problems.length > 0)
    throw new Error(loaded.problems.map((p) => p.detail).join("; "));
  const { editor } = testEditor({
    i18n,
    host: loaded.host,
    exportOptions: { pickTarget: pick, noRenderer: true },
  });
  open.push(editor);
  return editor;
}

/** A frame with a slide that follows it, in a path; returns the ids. */
function slide(editor: Editor, x = 0, name = "") {
  const frame = addElement(editor.doc, {
    type: FRAME_TYPE,
    parent: null,
    x,
    y: 0,
    size: { w: 160, h: 90 },
    name,
    data: {},
  });
  const stop = addStop(editor.doc, {
    view: { kind: "element", element: frame, padding: 0 },
    name: "",
  });
  return { frame, stop };
}

function routeWith(editor: Editor, stops: readonly string[]) {
  const route = addRoute(editor.doc, { name: "Main" });
  for (const stop of stops) insertRouteEntry(editor.doc, route, stop);
  return route;
}

const decoded = async (target: FileTarget) =>
  JSON.parse(new TextDecoder().decode(await target.read())) as {
    scope: { kind: string; position?: number };
    options: Record<string, unknown>;
    elements: string[];
  };

describe("the export host", () => {
  it("offers an extension's exporters in the dialog and the command search", () => {
    const editor = setup();
    expect(editor.host.exporters("quick").map((e) => e.id)).toEqual([
      "test.export/dump",
      "test.export/slow",
    ]);
    expect(editor.exports.exporters().map((e) => e.id)).toEqual([
      "test.export/dump",
      "test.export/slow",
    ]);
    const entries = searchEntries(editor).filter((e) => e.kind === "exporter");
    expect(entries.map((e) => e.id)).toEqual(["test.export/dump", "test.export/slow"]);
    expect(runEntry(editor, entries[0]!)).toBe(true);
    expect(editor.exports.isOpen).toBe(true);
    expect(editor.exports.state.request).toEqual({ exporter: "test.export/dump" });
    // The shell's command is searchable too, and opens nothing a second time.
    expect(searchEntries(editor).some((e) => e.id === SHELL.export)).toBe(true);
    expect(editor.isEnabled(SHELL.export)).toBe(false);
  });

  it("offers the scopes the document has, and starts at the slide in view", () => {
    const editor = setup();
    editor.exports.open({});
    expect(editor.exports.scopes("test.export/dump")).toEqual(["canvas"]);
    const a = slide(editor, 0);
    const b = slide(editor, 1000);
    const route = routeWith(editor, [a.stop, b.stop]);
    expect(editor.exports.scopes("test.export/dump")).toEqual(["stop", "canvas"]);
    editor.services.selection.set([a.frame]);
    expect(editor.exports.scopes("test.export/dump")).toEqual([
      "stop",
      "selection",
      "canvas",
    ]);
    // The view shows the second slide.
    editor.services.camera.fit({ x: 1000, y: 0, w: 160, h: 90 }, null);
    const choice = editor.exports.initialChoice()!;
    expect(choice).toMatchObject({
      exporter: "test.export/dump",
      scope: "stop",
      route,
      entry: editor.exports.routes()[0]!.slides[1]!.entry,
      options: { width: 50 },
    });
    expect(choice.fileName).toBe("Untitled presentation – slide 2.txt");
  });

  it("exports the document purged for sharing, and saves the file whole", async () => {
    const { asked, pick } = picker();
    const editor = setup(pick);
    const a = slide(editor, 0);
    const secret = addElement(editor.doc, {
      type: FRAME_TYPE,
      parent: null,
      x: 10,
      y: 10,
      size: { w: 10, h: 10 },
      data: {},
    });
    deleteElements(editor.doc, [secret]);
    routeWith(editor, [a.stop]);
    editor.exports.open();
    const choice = editor.exports.initialChoice()!;
    const result = await editor.exports.start({
      ...choice,
      options: { width: 1000 },
      fileName: "Mine",
    });
    expect(result).toBe(true);
    expect(asked).toEqual([{ name: "Mine.txt", mediaType: "text/plain" }]);
    // The deleted frame never reached the exporter.
    const input = inputs.at(-1)!;
    expect(Object.keys(input.snapshot.elements)).toEqual([a.frame]);
    expect(input.scope).toMatchObject({ kind: "stop", stop: a.stop, position: 0 });
    // The width is held to its control's limits.
    expect(input.options).toEqual({ width: 100 });
    expect(editor.exports.isOpen).toBe(false);
    expect(editor.notice).toEqual({
      message: EXPORT_MESSAGES.saved,
      values: { name: "Mine.txt" },
    });
  });

  it("writes the joined chunks to the file", async () => {
    const files: ReturnType<typeof memoryFile>[] = [];
    const { pick } = picker(() => {
      const file = memoryFile("x");
      files.push(file);
      return file;
    });
    const editor = setup(pick);
    editor.exports.open({ exporter: "test.export/dump" });
    await editor.exports.start(editor.exports.initialChoice()!);
    const content = await decoded(files[0]!);
    expect(content.scope.kind).toBe("canvas");
  });

  it("writes nothing when an export is cancelled, and goes back to the choice", async () => {
    const files: FileTarget[] = [];
    const { pick, asked } = picker(() => {
      const file = memoryFile("x");
      files.push(file);
      return file;
    });
    const editor = setup(pick);
    editor.exports.open({ exporter: "test.export/slow" });
    const running = editor.exports.start(editor.exports.initialChoice()!);
    await Promise.resolve();
    expect(editor.exports.state.phase).toBe("running");
    editor.exports.cancel();
    expect(await running).toBe(false);
    expect(editor.exports.state.phase).toBe("choosing");
    expect(editor.exports.state.problem).toBeNull();
    expect(asked).toEqual([]);
    expect(files).toEqual([]);
  });

  it("writes nothing when the dialog is closed during an export", async () => {
    const { pick, asked } = picker();
    const editor = setup(pick);
    editor.exports.open({ exporter: "test.export/slow" });
    const running = editor.exports.start(editor.exports.initialChoice()!);
    await Promise.resolve();
    editor.exports.close();
    // Even if the exporter ignored the cancellation and finished.
    release?.();
    expect(await running).toBe(false);
    expect(asked).toEqual([]);
    expect(editor.exports.isOpen).toBe(false);
  });

  it("writes nothing when the exporter fails, and says so", async () => {
    const { pick, asked } = picker();
    const i18n = testI18n();
    const loaded = loadExtensions(i18n, [testExport]);
    const { editor } = testEditor({
      i18n,
      host: loaded.host,
      mode: "advanced",
      exportOptions: { pickTarget: pick, noRenderer: true },
    });
    open.push(editor);
    editor.exports.open({ exporter: "test.export/broken" });
    const errors: unknown[] = [];
    const original = console.error;
    console.error = (error: unknown) => errors.push(error);
    try {
      expect(await editor.exports.start(editor.exports.initialChoice()!)).toBe(false);
    } finally {
      console.error = original;
    }
    expect(errors).toHaveLength(1);
    expect(asked).toEqual([]);
    expect(editor.exports.state).toMatchObject({
      phase: "choosing",
      problem: { message: EXPORT_MESSAGES.failed },
    });
  });

  it("keeps the finished file when the save dialog is cancelled, and saves it on Save", async () => {
    let answer: FileTarget | null = null;
    const { pick, asked } = picker(() => answer);
    const editor = setup(pick);
    editor.exports.open({ exporter: "test.export/dump" });
    expect(await editor.exports.start(editor.exports.initialChoice()!)).toBe(false);
    expect(editor.exports.state.phase).toBe("ready");
    expect(editor.exports.state.size).toBeGreaterThan(0);
    const file = memoryFile("x");
    answer = file;
    expect(await editor.exports.save()).toBe(true);
    expect(asked).toHaveLength(2);
    expect((await decoded(file)).scope.kind).toBe("canvas");
  });

  it("waits for a click when the browser refuses the save dialog", async () => {
    const editor = setup(async () => {
      throw Object.assign(new Error("No user activation"), { name: "NotAllowedError" });
    });
    editor.exports.open({ exporter: "test.export/dump" });
    expect(await editor.exports.start(editor.exports.initialChoice()!)).toBe(false);
    expect(editor.exports.state.phase).toBe("ready");
    expect(editor.exports.state.problem).toBeNull();
  });

  it("shows nothing deleted: no name of a deleted element in the list or the file name", () => {
    const editor = setup();
    const secret = slide(editor, 0, "Hemmelig plan");
    const kept = slide(editor, 1000, "Intro");
    routeWith(editor, [secret.stop, kept.stop]);
    // While the frame is there, its slide is named after it.
    editor.services.camera.fit({ x: 0, y: 0, w: 160, h: 90 }, null);
    editor.exports.open();
    expect(editor.exports.initialChoice()!.fileName).toBe(
      "Untitled presentation – 1 Hemmelig plan.txt",
    );
    editor.exports.close();
    deleteElements(editor.doc, [secret.frame]);
    editor.exports.open();
    const choice = editor.exports.initialChoice()!;
    const shown = JSON.stringify({ routes: editor.exports.routes(), choice });
    expect(shown).not.toContain("Hemmelig");
    expect(shown).toContain("Intro");
    expect(
      editor.exports.suggestedName({ ...choice, entry: choice.entry }),
    ).not.toContain("Hemmelig");
    for (const route of editor.exports.routes())
      for (const s of route.slides)
        expect(
          editor.exports.suggestedName({ ...choice, route: route.id, entry: s.entry }),
        ).not.toContain("Hemmelig");
  });

  it("exports the slide chosen by its visit, also where purging moved the places", async () => {
    const { pick } = picker();
    const editor = setup(pick);
    // The first slide follows an element that is not there at all (made by
    // a newer version, or lost): purging leaves the slide out.
    const missing = {
      stop: addStop(editor.doc, {
        view: { kind: "element", element: "nowhere", padding: 0 },
        name: "",
      }),
    };
    const a = slide(editor, 1000);
    const b = slide(editor, 2000);
    const route = routeWith(editor, [missing.stop, a.stop, b.stop]);
    const live = stopsAndRoutesOf(editor.doc);
    const entryOf = (stop: string) =>
      Object.entries(live.routes[route]!.entries).find(([, e]) => e.stop === stop)![0];
    editor.exports.open({ exporter: "test.export/dump" });
    const choice = editor.exports.initialChoice()!;
    const listed = editor.exports.routes()[0]!.slides;
    // Three in the live path, two in the purged one: the places differ.
    expect(routeSteps(stopsAndRoutesOf(editor.doc), route)).toHaveLength(3);
    expect(listed).toHaveLength(2);
    const b2 = listed.find((s) => s.entry === entryOf(b.stop))!;
    expect(
      await editor.exports.start({ ...choice, scope: "stop", entry: b2.entry }),
    ).toBe(true);
    const scope = inputs.at(-1)!.scope;
    expect(scope).toMatchObject({ kind: "stop", stop: b.stop, entry: entryOf(b.stop) });
    // Its place is the one in the purged document's path.
    const steps = routeSteps(inputs.at(-1)!.snapshot, route);
    expect(scope.kind === "stop" && steps[scope.position]!.stop).toBe(b.stop);
  });

  it("refuses a slide that is gone since the dialog was opened", async () => {
    const { pick, asked } = picker();
    const editor = setup(pick);
    const a = slide(editor);
    routeWith(editor, [a.stop]);
    editor.exports.open();
    const choice = editor.exports.initialChoice()!;
    expect(await editor.exports.start({ ...choice, entry: "gone" })).toBe(false);
    expect(editor.exports.state.problem).toEqual({ message: EXPORT_MESSAGES.gone });
    expect(asked).toEqual([]);
  });
});

describe("file names and sizes", () => {
  it("leaves out what file systems refuse", () => {
    expect(fileNameOf('a/b:c*d?"e<f>g|h', "x")).toBe("a b c d e f g h");
    expect(fileNameOf("  .hidden. ", "x")).toBe("hidden");
    expect(fileNameOf("...", "x")).toBe("x");
    expect([...fileNameOf("å".repeat(200), "x")]).toHaveLength(120);
  });

  it("adds the extension unless the name has it", () => {
    expect(withExtension("Slide", ["png"])).toBe("Slide.png");
    expect(withExtension("Slide.PNG", ["png"])).toBe("Slide.PNG");
    expect(withExtension("a.b", ["png"])).toBe("a.b.png");
  });

  it("says a size in bytes, kB or MB", () => {
    const i18n = testI18n();
    registerEditorMessages(i18n);
    expect(sizeText(999, i18n)).toBe("999 bytes");
    expect(sizeText(1500, i18n)).toBe("1.5 kB");
    expect(sizeText(2_345_678, i18n)).toBe("2.3 MB");
  });

  it("joins chunks into one blob", async () => {
    const collector = new BlobCollector("text/plain");
    collector.add(new TextEncoder().encode("ab"));
    collector.add(new Uint8Array(0));
    collector.add(new TextEncoder().encode("c"));
    expect(collector.size).toBe(3);
    expect(await collector.blob().text()).toBe("abc");
    expect(collector.blob().type).toBe("text/plain");
  });
});

describe("bands and tiles", () => {
  it("draws a picture that fits as one band of one tile", () => {
    expect(planBands(1920, 1080)).toEqual([
      { y: 0, height: 1080, tiles: [{ x: 0, width: 1920 }] },
    ]);
  });

  it("cuts a tall picture into bands of whole rows within the tile size", () => {
    const bands = planBands(10, 25, 100, 50);
    expect(bands.map((b) => [b.y, b.height])).toEqual([
      [0, 10],
      [10, 10],
      [20, 5],
    ]);
  });

  it("cuts a wide band into tiles side by side, and keeps every tile within the limits", () => {
    const width = 40_000;
    const height = 3000;
    const bands = planBands(width, height);
    let rows = 0;
    for (const band of bands) {
      expect(band.y).toBe(rows);
      rows += band.height;
      let x = 0;
      for (const tile of band.tiles) {
        expect(tile.x).toBe(x);
        x += tile.width;
        expect(tile.width).toBeLessThanOrEqual(TILE_SIDE);
        expect(tile.width * band.height).toBeLessThanOrEqual(TILE_PIXELS);
      }
      expect(x).toBe(width);
    }
    expect(rows).toBe(height);
  });

  it("draws a small tile as a larger part of the picture around it", () => {
    // Large enough: as it is.
    expect(tileCanvas({ x: 0, y: 0, width: 400, height: 200 }, 400, 300, 1000)).toEqual({
      x: 0,
      y: 0,
      width: 400,
      height: 200,
      dx: 0,
      dy: 0,
    });
    // The last band of 5 rows: grown upwards within the picture.
    expect(tileCanvas({ x: 0, y: 295, width: 100, height: 5 }, 100, 300, 1000)).toEqual({
      x: 0,
      y: 290,
      width: 100,
      height: 10,
      dx: 0,
      dy: 5,
    });
    // A narrow tile in a band of one row: taller, then wider.
    expect(tileCanvas({ x: 95, y: 0, width: 5, height: 1 }, 100, 10, 200)).toEqual({
      x: 80,
      y: 0,
      width: 20,
      height: 10,
      dx: 15,
      dy: 0,
    });
    // A picture smaller than the least: all of it.
    expect(tileCanvas({ x: 2, y: 1, width: 3, height: 2 }, 5, 4, 1000)).toEqual({
      x: 0,
      y: 0,
      width: 5,
      height: 4,
      dx: 2,
      dy: 1,
    });
  });

  it("draws a row at a time when one row is more than a tile holds", () => {
    const bands = planBands(100, 3, 50, 40);
    expect(bands).toHaveLength(3);
    expect(bands[0]!.tiles.map((t) => t.width)).toEqual([34, 34, 32]);
  });
});
