// SPDX-License-Identifier: GPL-3.0-or-later

// Finer heights for a map in the editor (docs/adr/0088-finer-heights.md), with a maker of
// maps that runs here, and with no service at all: nothing is fetched before the user says
// so; it is one undo step, both ways at once; whatever goes wrong leaves the map as it was;
// and a map keeps what it has wherever it is opened.

import type { ElementId } from "@galatsa/core";
import { forkDoc, toSnapshot } from "@galatsa/core/ydoc";
import type { Editor } from "@galatsa/editor";
import { MAP_COMMANDS } from "@galatsa/extension-map";
import {
  FETCHED_CELL,
  FETCHED_SOURCE,
  MapPanelActions,
  equipForTests,
  heightsState,
  layerValue,
  panelState,
  type HeightsState,
  type TestMaker,
} from "@galatsa/extension-map/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  closeEditors,
  insert,
  memoryAssets,
  microtasks,
  open,
  run,
  shown,
  stored,
  viewOf,
  type MadeMap,
} from "./test-editor.ts";

vi.setConfig({ testTimeout: 60_000 });

let maker: TestMaker;
beforeEach(() => {
  maker = equipForTests();
  vi.stubGlobal("fetch", () => {
    throw new Error("Nothing is fetched in these tests");
  });
});
afterEach(() => {
  closeEditors();
  vi.unstubAllGlobals();
});

const steps = (editor: Editor): number => editor.undo.undoStack.length;
const stateOf = (editor: Editor, id: ElementId): HeightsState =>
  heightsState(stored(editor, id));
const context = (editor: Editor) => editor.host.commands.context(editor.environment());

/** What the button "Get" of the panel does, until the map has what it wants. */
async function fetchHeights(editor: Editor, { frame, map }: MadeMap): Promise<void> {
  editor.services.selection.set([frame]);
  const what = { details: false, heights: true };
  expect(new MapPanelActions(() => context(editor)).fetchFiner(map, what)).toBe(true);
  await vi.waitFor(() => expect(editor.services.imports.running()).toBe(false));
  await editor.settled();
}
const showHeightColours = (editor: Editor, id: ElementId, on = true): void =>
  run(editor, MAP_COMMANDS.setLayer, { ids: [id], layer: "heights", values: { on } });

describe("finer heights for a map", () => {
  it("are one undo step for the relief and the height colours, and name their source", async () => {
    const editor = open();
    const made = insert(editor);
    const { map } = made;
    showHeightColours(editor, map);
    await editor.settled();
    const before = stored(editor, map);
    expect(heightsState(before)).toBe("own");
    const count = steps(editor);

    await fetchHeights(editor, made);
    expect(steps(editor)).toBe(count + 1);
    const now = stored(editor, map);
    expect(heightsState(now)).toBe("fetched");
    expect(now.heightsFrom).toMatchObject({ service: "mapterhorn" });
    for (const layer of [now.relief, now.heights])
      expect(layer).toMatchObject({
        for: before.view.id,
        cell: FETCHED_CELL,
        fetch: now.heightsFrom!.id,
        sources: [FETCHED_SOURCE],
      });
    // Its lines are the same, and so is all else.
    expect(now.cut).toEqual(before.cut);
    expect(now.view).toEqual(before.view);
    expect(maker.asked).toBe(2);
    // The source asks to be named, so it is, while the heights are shown.
    editor.services.selection.set([made.frame]);
    const credit = () => layerValue(panelState(context(editor))!, "credit", "on").value;
    expect(credit()).toBe(true);

    editor.undo.undo();
    await microtasks();
    expect(stored(editor, map)).toEqual(before);
    expect(credit()).toBe(false);
    editor.undo.redo();
    await microtasks();
    expect(stored(editor, map)).toEqual(now);

    // Back to the program's own: one step too, and at once.
    run(editor, MAP_COMMANDS.useFiner, { id: map, heightsFrom: null });
    await microtasks();
    expect(steps(editor)).toBe(count + 2);
    expect(stored(editor, map)).toEqual(before);
  });

  it.each(["offline", "busy", "refused", "damaged", "too-much"] as const)(
    "that do not come leave the map as it was, and say why: %s",
    async (problem) => {
      const editor = open();
      const made = insert(editor);
      await editor.settled();
      const before = toSnapshot(editor.doc);
      const count = steps(editor);
      maker.failure = { service: "mapterhorn", why: problem };
      await fetchHeights(editor, made);
      expect(editor.notice).toMatchObject({
        message: `galatsa.map:finer.problem.${problem}`,
      });
      expect(toSnapshot(editor.doc)).toEqual(before);
      expect(steps(editor)).toBe(count);
      // And the next try can be another one.
      maker.failure = null;
      await fetchHeights(editor, made);
      expect(stateOf(editor, made.map)).toBe("fetched");
    },
  );

  it("that are cancelled leave the map as it was, without a word", async () => {
    const editor = open();
    const made = insert(editor);
    await editor.settled();
    const before = toSnapshot(editor.doc);
    maker.isHung = true;
    editor.services.selection.set([made.frame]);
    const what = { details: false, heights: true };
    new MapPanelActions(() => context(editor)).fetchFiner(made.map, what);
    expect(editor.services.imports.running()).toBe(true);
    // One at a time.
    expect(editor.run(MAP_COMMANDS.fetchFiner, { ids: [made.map], ...what }).ok).toBe(
      false,
    );
    editor.cancelImport();
    await vi.waitFor(() => expect(editor.services.imports.running()).toBe(false));
    maker.isHung = false;
    await editor.settled();
    expect(toSnapshot(editor.doc)).toEqual(before);
    expect(editor.notice).toBeNull();
  });

  it("are not made up for a view they were not fetched for: it is said, and nothing is fetched", async () => {
    const editor = open();
    const made = insert(editor);
    const { map } = made;
    await editor.settled();
    await fetchHeights(editor, made);
    const fetched = stored(editor, map);
    const count = steps(editor);
    run(editor, MAP_COMMANDS.setView, { id: map, view: viewOf([45, 42]) });
    await editor.settled();
    expect(steps(editor)).toBe(count + 1);
    expect(stateOf(editor, map)).toBe("gone");
    expect(editor.notice).toMatchObject({
      message: "galatsa.map:heights.gone.notice",
    });
    // The program's own, which ask for no name on the map.
    const { relief } = stored(editor, map);
    expect(relief!.cell).toBeUndefined();
    expect(relief!.sources).toMatchObject([{ name: "Hills" }]);
    // The user asks for them for this view as well: the relief is made again.
    await fetchHeights(editor, made);
    expect(stateOf(editor, map)).toBe("fetched");
    expect(stored(editor, map).relief).toMatchObject({ cell: FETCHED_CELL });
    // All the way back, at once.
    editor.undo.undo();
    editor.undo.undo();
    await microtasks();
    expect(stored(editor, map)).toEqual(fetched);
  });

  it("are not missed on a map that shows so much that they would not be seen", async () => {
    const editor = open();
    const made = insert(editor);
    await editor.settled();
    await fetchHeights(editor, made);
    const view = viewOf([45, 42], 0.8);
    run(editor, MAP_COMMANDS.setView, { id: made.map, view });
    await editor.settled();
    expect(editor.notice).toBeNull();
    expect(stateOf(editor, made.map)).toBe("own");
  });

  it("stay in the map where it is opened without them, whatever is changed but the view", async () => {
    const assets = memoryAssets();
    const editor = open(undefined, assets);
    const made = insert(editor);
    await editor.settled();
    await fetchHeights(editor, made);
    const before = stored(editor, made.map);

    // Somebody else's machine, which has none.
    maker = equipForTests();
    const other = open(forkDoc(editor.doc), assets);
    await other.settled();
    expect(maker.reliefs).toBe(0);
    expect(shown(other, made.map)).toEqual(before);
    run(other, MAP_COMMANDS.setTheme, { ids: [made.map], theme: "dark" });
    run(other, MAP_COMMANDS.setLayer, {
      ids: [made.map],
      layer: "relief",
      values: { strength: 0.9 },
    });
    await other.settled();
    expect(maker.reliefs).toBe(0);
    expect(stored(other, made.map).relief).toEqual(before.relief);
    expect(stateOf(other, made.map)).toBe("fetched");
  });

  it("are not offered for a map that shows no heights", async () => {
    const editor = open();
    const { map } = insert(editor);
    await editor.settled();
    run(editor, MAP_COMMANDS.setLayer, {
      ids: [map],
      layer: "relief",
      values: { on: false },
    });
    expect(stateOf(editor, map)).toBe("off");
    showHeightColours(editor, map);
    expect(stateOf(editor, map)).toBe("own");
  });

  it("cannot be fetched for a locked map, nor be written as what they are not", async () => {
    const editor = open();
    const made = insert(editor);
    await editor.settled();
    for (const heightsFrom of ["mapterhorn", { service: "x" }, undefined, 3])
      expect(editor.run(MAP_COMMANDS.useFiner, { id: made.map, heightsFrom }).ok).toBe(
        false,
      );
    run(editor, "galatsa.basics/lock", { ids: [made.frame] });
    expect(
      editor.run(MAP_COMMANDS.fetchFiner, { ids: [made.map], heights: true }).ok,
    ).toBe(false);
  });
});
