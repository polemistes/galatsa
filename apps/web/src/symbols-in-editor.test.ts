// SPDX-License-Identifier: GPL-3.0-or-later

// The symbols of places in the editor with the program's extensions
// (docs/adr/0083-symbols.md): chosen, also from a file; kept at a size on the screen;
// what two users do at once, an undo, a copy, and a file saved and opened.

import type { AssetId, AssetInfo, ElementId } from "@galatsa/core";
import { dataMap, edit, forkDoc, roots, syncDocs, tidyUp } from "@galatsa/core/ydoc";
import type { Editor } from "@galatsa/editor";
import {
  MAP_COMMANDS,
  PIN_SLOT,
  PLACE_TOOL,
  readPlace,
  type PlaceModel,
  type SetSymbolArgs,
} from "@galatsa/extension-map";
import {
  elementsNow,
  equipForTests,
  nextSymbol,
  ownSymbols,
  setNextSymbol,
} from "@galatsa/extension-map/testing";
import { readGalatsaFile, writeGalatsaFile } from "@galatsa/format";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  closeEditors,
  insert,
  memoryAssets,
  open,
  press,
  run,
  type MadeMap,
} from "./test-editor.ts";

vi.setConfig({ testTimeout: 60_000 });
beforeEach(() => void equipForTests());
afterEach(closeEditors);

const SHIP = `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="20"/>`;
/** An image of 80 by 20 in the presentation's store. */
async function ship(
  assets = memoryAssets(),
): Promise<{ asset: AssetId; info: AssetInfo }> {
  const file = new Blob([SHIP], { type: "image/svg+xml" });
  const facts = { mediaType: "image/svg+xml", name: "ship.svg", width: 80, height: 20 };
  const { id, info } = await assets.put(file, facts);
  return { asset: id, info };
}

function put(editor: Editor, { frame }: MadeMap, more: object = {}): ElementId {
  const made = editor.run<ElementId>(MAP_COMMANDS.insertPlace, {
    parent: frame,
    x: 200,
    y: 100,
    name: "Slag",
    ...more,
  });
  if (!made.ok) throw new Error(`${made.reason} ${String(made.error)}`);
  return made.value;
}

const placeOf = (editor: Editor, id: ElementId): PlaceModel =>
  readPlace(elementsNow(editor).data(id), (path, problem) => {
    throw new Error(`${path}: ${problem}`);
  });
const sizeOf = (editor: Editor, id: ElementId): { w: number; h: number } => ({
  ...editor.live.get(id)!.size!,
});
const middleOf = (editor: Editor, id: ElementId): { x: number; y: number } => {
  const { x, y } = editor.live.localPosition(id);
  const { w, h } = sizeOf(editor, id);
  return { x: x + w / 2, y: y + h / 2 };
};
const pinOf = (editor: Editor, id: ElementId): unknown =>
  elementsNow(editor).ext(id, PIN_SLOT);
const steps = (editor: Editor): number => editor.undo.undoStack.length;
const setSymbol = (editor: Editor, args: SetSymbolArgs): void =>
  run(editor, MAP_COMMANDS.setSymbol, args);

describe("the symbol of a place", () => {
  it("is chosen for several at once, in one step, and only one there is", () => {
    const editor = open();
    const map = insert(editor);
    const ids = [put(editor, map), put(editor, map, { symbol: "church" })];
    expect(ids.map((id) => placeOf(editor, id).symbol)).toEqual(["dot", "church"]);
    const before = steps(editor);
    setSymbol(editor, { ids, symbol: "battle" });
    expect(ids.map((id) => placeOf(editor, id).symbol)).toEqual(["battle", "battle"]);
    expect(steps(editor)).toBe(before + 1);
    editor.undo.undo();
    expect(ids.map((id) => placeOf(editor, id).symbol)).toEqual(["dot", "church"]);
    for (const args of [
      { ids, symbol: "castle" },
      { ids },
      { ids: [], symbol: "star" },
      { ids: [map.frame], symbol: "star" },
      { ids, image: { asset: "ship.svg", info: {} } },
      { ids, image: { asset: `sha256-${"a".repeat(64)}`, info: {} } },
    ])
      expect(editor.run(MAP_COMMANDS.setSymbol, args).ok, JSON.stringify(args)).toBe(
        false,
      );
    expect(editor.run(MAP_COMMANDS.insertPlace, { x: 0, y: 0, symbol: "x" }).ok).toBe(
      false,
    );
  });

  it("is an image of the user's, in its own shape, about the same point of the Earth", async () => {
    const editor = open();
    const map = insert(editor);
    const id = put(editor, map, { symbol: "harbour" });
    const [size, middle, pin] = [
      sizeOf(editor, id),
      middleOf(editor, id),
      pinOf(editor, id),
    ];
    const image = await ship();
    setSymbol(editor, { ids: [id], image });
    expect(placeOf(editor, id)).toMatchObject({ image: image.asset, symbol: "harbour" });
    const { w, h } = sizeOf(editor, id);
    expect(w / h).toBeCloseTo(4, 9);
    expect(w * h).toBeCloseTo(size.w * size.h, 9);
    const at = middleOf(editor, id);
    expect(at.x).toBeCloseTo(middle.x, 9);
    expect(at.y).toBeCloseTo(middle.y, 9);
    expect(pinOf(editor, id)).toEqual(pin);
    expect(roots(editor.doc).assets.get(image.asset)).toEqual(image.info);
    expect(ownSymbols(editor.doc)).toEqual([image]);
    // Its sides follow each other, also when one is given by a number.
    run(editor, "galatsa.basics/resize", { id, w: 2 * w, h });
    expect(sizeOf(editor, id).h).toBeCloseTo(2 * h, 9);
    // One of the program's again: square, as large.
    setSymbol(editor, { ids: [id], symbol: "star" });
    expect(placeOf(editor, id)).toMatchObject({ image: null, symbol: "star" });
    expect(sizeOf(editor, id).w).toBeCloseTo(2 * size.w, 9);
    expect(sizeOf(editor, id).h).toBeCloseTo(2 * size.h, 9);
    expect(pinOf(editor, id)).toEqual(pin);
    for (let i = 0; i < 3; i++) editor.undo.undo();
    expect(sizeOf(editor, id)).toEqual(size);
    expect(placeOf(editor, id)).toMatchObject({ image: null, symbol: "harbour" });
  });

  it("is what was chosen for the next, in this presentation, until another is", async () => {
    const editor = open();
    insert(editor);
    const image = await ship();
    const click = (x: number, y: number): PlaceModel => {
      editor.services.selection.set([]);
      editor.tools.select(PLACE_TOOL);
      editor.pointerDown(press(x, y));
      editor.pointerUp(press(x, y));
      const made = editor.textEdit.id!;
      editor.textEdit.end();
      return placeOf(editor, made);
    };
    expect(click(300, 200).symbol).toBe("dot");
    setNextSymbol(editor.doc, { symbol: "mine" });
    expect(click(320, 220).symbol).toBe("mine");
    setNextSymbol(editor.doc, { image });
    expect(click(340, 240).image).toBe(image.asset);
    expect(click(360, 260).image).toBe(image.asset);
    expect(nextSymbol(open().doc)).toEqual({ symbol: "dot" });
  });

  it("goes with a copy to another presentation, and is kept when files are tidied up", async () => {
    const assets = memoryAssets();
    const editor = open(undefined, assets);
    const map = insert(editor);
    const image = await ship(assets);
    const id = put(editor, map, { image });
    const copied = editor.run<{ assets: Record<string, AssetInfo> }>(
      "galatsa.basics/copy",
      {
        ids: [id],
      },
    );
    if (!copied.ok) throw new Error(copied.reason);
    expect(copied.value.assets).toEqual({ [image.asset]: image.info });
    const other = open();
    run(other, "galatsa.basics/paste", { fragment: copied.value });
    const [pasted] = other.selection;
    expect(placeOf(other, pasted!).image).toBe(image.asset);
    expect(roots(other.doc).assets.get(image.asset)).toEqual(image.info);
    tidyUp(editor.doc);
    expect(roots(editor.doc).assets.has(image.asset)).toBe(true);
    // Used by nothing, it goes.
    setSymbol(editor, { ids: [id], symbol: "dot" });
    tidyUp(editor.doc);
    expect(roots(editor.doc).assets.has(image.asset)).toBe(false);
  });
});

describe("a size that is kept on the screen", () => {
  const holds = (editor: Editor, ids: ElementId[], value: boolean): void =>
    run(editor, MAP_COMMANDS.setPlace, { ids, key: "holds", value });

  it("is the one it has where all of the map is seen, wherever the camera is now", () => {
    const editor = open();
    const map = insert(editor);
    const id = put(editor, map);
    const { h } = sizeOf(editor, id);
    editor.services.camera.set({ space: null, cx: 300, cy: 200, zoom: 40 });
    holds(editor, [id], true);
    // The map is 640 by 360, as a screen is.
    expect(placeOf(editor, id).hold).toBeCloseTo(h / 360, 4);
    const { hold } = placeOf(editor, id);
    holds(editor, [id], true);
    expect(placeOf(editor, id).hold).toBe(hold);
    run(editor, MAP_COMMANDS.setPlace, { ids: [id], key: "held", value: 2.5 });
    expect(placeOf(editor, id).hold).toBe(0.025);
    for (const value of [0, -1, "2", null, Number.NaN])
      expect(
        editor.run(MAP_COMMANDS.setPlace, { ids: [id], key: "held", value }).ok,
      ).toBe(false);
    holds(editor, [id], false);
    expect(placeOf(editor, id).hold).toBeNull();
  });

  it("is changed as the place is made larger, and is the same with a map seen from farther away", async () => {
    const editor = open();
    const map = insert(editor);
    const id = put(editor, map);
    holds(editor, [id], true);
    const hold = placeOf(editor, id).hold!;
    const { w, h } = sizeOf(editor, id);
    run(editor, "galatsa.basics/resize", { id, w: 2 * w, h: 2 * h });
    expect(placeOf(editor, id).hold).toBeCloseTo(2 * hold, 4);
    editor.services.selection.set([id]);
    const anchor = { x: 0, y: 0 };
    run(editor, "galatsa.basics/scale", { ids: [id], anchor, factor: 2 });
    expect(placeOf(editor, id).hold).toBeCloseTo(4 * hold, 3);
    // Another shape of symbol is as high for its box as before.
    const high = sizeOf(editor, id).h;
    setSymbol(editor, { ids: [id], image: await ship() });
    expect(placeOf(editor, id).hold! / sizeOf(editor, id).h).toBeCloseTo(
      (4 * hold) / high,
      5,
    );
    const now = placeOf(editor, id).hold;
    editor.services.selection.set([map.frame]);
    run(editor, "galatsa.basics/scale", { ids: [map.frame], anchor, factor: 3 });
    expect(placeOf(editor, id).hold).toBe(now);
  });

  it("is that of the handles and of the name while it is written, whatever the zoom", () => {
    const editor = open();
    const map = insert(editor);
    const id = put(editor, map);
    run(editor, MAP_COMMANDS.setPlace, { ids: [id], key: "held", value: 2.5 });
    const { w } = sizeOf(editor, id);
    const { fontSize } = placeOf(editor, id).look;
    // 20 pixels of the 800 of the canvas, at any zoom from where its box is larger.
    const zoom = 100;
    const at = { x: 100 + 200, y: 100 + 100 };
    editor.services.camera.set({ space: null, cx: at.x, cy: at.y, zoom });
    const letters = (fontSize / w) * 20;
    // The handle under the symbol, half of it and the size of its letters down.
    const from = 400 + 10 + letters;
    editor.services.selection.set([id]);
    editor.pointerDown(press(500, from));
    editor.pointerMove(press(500, 400 + 1.2 * (from - 400)));
    editor.pointerMove(press(500, 400 + 1.5 * (from - 400)));
    editor.pointerUp(press(500, 400 + 1.5 * (from - 400)));
    expect(placeOf(editor, id).hold).toBeCloseTo(0.0375, 5);
    expect(sizeOf(editor, id).w).toBeCloseTo(1.5 * w, 6);
    // Its name.
    const target = editor.textEdit.targetOf(id)!.target;
    expect(target.style.fontSize * zoom).toBeCloseTo((fontSize / (1.5 * w)) * 30, 1);
  });
});

describe("symbols and several users", () => {
  it("keep what each does to a place at the same time, and what another version put there", async () => {
    const first = open();
    const map = insert(first);
    const id = put(first, map);
    edit(first.doc, () => dataMap(first.doc, id).set("smoke", { from: "later" }));
    const second = open(forkDoc(first.doc));
    const image = await ship();
    setSymbol(first, { ids: [id], image });
    run(first, MAP_COMMANDS.setPlace, { ids: [id], key: "holds", value: true });
    run(second, MAP_COMMANDS.setPlace, { ids: [id], key: "color", value: "#b91c1c" });
    run(second, MAP_COMMANDS.putName, { id, side: "s", move: [0, 0] });
    syncDocs(first.doc, second.doc);
    for (const editor of [first, second]) {
      const place = placeOf(editor, id);
      expect(place).toMatchObject({ image: image.asset, color: "#b91c1c", side: "s" });
      expect(place.hold).toBeGreaterThan(0);
      expect(elementsNow(editor).data(id)).toMatchObject({ smoke: { from: "later" } });
      expect(roots(editor.doc).assets.get(image.asset)).toEqual(image.info);
    }
    // Both choose a symbol: one of the two it is, for both, and in a box that fits it.
    setSymbol(first, { ids: [id], symbol: "church" });
    setSymbol(second, { ids: [id], symbol: "mine" });
    syncDocs(first.doc, second.doc);
    const [one, other] = [placeOf(first, id), placeOf(second, id)];
    expect(one.symbol).toBe(other.symbol);
    expect(["church", "mine"]).toContain(one.symbol);
    expect(sizeOf(first, id)).toEqual(sizeOf(second, id));
    expect(sizeOf(first, id).w).toBeCloseTo(sizeOf(first, id).h, 9);
    // An undo of the one is not an undo of the other's.
    first.undo.undo();
    expect(placeOf(first, id)).toMatchObject({ color: "#b91c1c", side: "s" });
  });

  it("are the same in a file that is saved and opened", async () => {
    const assets = memoryAssets();
    const editor = open(undefined, assets);
    const map = insert(editor);
    const image = await ship(assets);
    const id = put(editor, map, { image });
    const other = put(editor, map, { symbol: "monastery" });
    run(editor, MAP_COMMANDS.setPlace, { ids: [id, other], key: "holds", value: true });
    const bytes = new TextEncoder().encode(SHIP);
    const { bytes: file } = writeGalatsaFile(editor.doc, (asset) =>
      asset === image.asset ? bytes : undefined,
    );
    const read = await readGalatsaFile(file);
    for (const one of [id, other])
      expect(read.snapshot.elements[one]!.data).toEqual(elementsNow(editor).data(one));
    expect(read.snapshot.assets[image.asset]).toEqual(image.info);
  });
});
