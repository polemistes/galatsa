// SPDX-License-Identifier: GPL-3.0-or-later

// The details of a small area in the editor (docs/adr/0089-details-for-a-map.md), with a
// maker of maps that runs here, and with no service at all: nothing is fetched before the
// user says so; details and heights are one undo step; whatever goes wrong leaves the map
// as it was; and a map keeps what it has wherever it is opened.

import type { ElementId } from "@galatsa/core";
import { forkDoc, toSnapshot } from "@galatsa/core/ydoc";
import type { Editor } from "@galatsa/editor";
import { MAP_COMMANDS } from "@galatsa/extension-map";
import {
  FETCHED_CELL,
  MapPanelActions,
  detailsState,
  equipForTests,
  heightsState,
  panelState,
  type DetailsState,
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
const context = (editor: Editor) => editor.host.commands.context(editor.environment());
const stateOf = (editor: Editor, id: ElementId): DetailsState =>
  detailsState(stored(editor, id));

/** 40 kilometres. */
const SMALL = 40 / 6371;
/** A map of a small area. */
async function smallMap(editor: Editor): Promise<MadeMap> {
  const made = insert(editor);
  run(editor, MAP_COMMANDS.setView, { id: made.map, view: viewOf([44, 42], SMALL) });
  await editor.settled();
  return made;
}

/** What the button "Get" of the panel does, until the map has what it wants. */
async function fetchAll(
  editor: Editor,
  { frame, map }: MadeMap,
  what = { details: true, heights: true },
): Promise<void> {
  editor.services.selection.set([frame]);
  expect(new MapPanelActions(() => context(editor)).fetchFiner(map, what)).toBe(true);
  await vi.waitFor(() => expect(editor.services.imports.running()).toBe(false));
  await editor.settled();
}

describe("details for a map", () => {
  it("are one undo step with the heights, and the map is at once as it was without them", async () => {
    const editor = open();
    const made = await smallMap(editor);
    const { map } = made;
    const before = stored(editor, map);
    expect([detailsState(before), heightsState(before)]).toEqual(["own", "own"]);
    const count = steps(editor);

    await fetchAll(editor, made);
    const now = stored(editor, map);
    expect(steps(editor)).toBe(count + 1);
    expect([detailsState(now), heightsState(now)]).toEqual(["fetched", "fetched"]);
    expect(now.detailsFrom).toMatchObject({ service: "openfreemap" });
    expect(now.cut).toMatchObject({ level: 11, fetch: now.detailsFrom!.id });
    expect(now.relief).toMatchObject({
      cell: FETCHED_CELL,
      fetch: `${now.heightsFrom!.id}_${now.detailsFrom!.id}`,
    });
    expect(now.view).toEqual(before.view);

    editor.undo.undo();
    await microtasks();
    expect(stored(editor, map)).toEqual(before);
    editor.undo.redo();
    await microtasks();
    expect(stored(editor, map)).toEqual(now);
    // Back to the data that comes with the program, but not to its heights.
    new MapPanelActions(() => context(editor)).useOwn(map, "detailsFrom");
    await editor.settled();
    expect(steps(editor)).toBe(count + 2);
    const own = stored(editor, map);
    expect([detailsState(own), heightsState(own)]).toEqual(["own", "fetched"]);
    expect(own.cut).toEqual(before.cut);
  });

  it("can be had without the heights", async () => {
    const editor = open();
    const made = await smallMap(editor);
    await fetchAll(editor, made, { details: true, heights: false });
    const now = stored(editor, made.map);
    expect([detailsState(now), heightsState(now)]).toEqual(["fetched", "own"]);
    expect(now.heightsFrom).toBeNull();
    // On the land of its own details, not to be made again for nothing.
    expect(now.relief!.fetch).toBe(`_${now.detailsFrom!.id}`);
  });

  it.each(["offline", "busy", "refused", "missing", "damaged", "too-much"] as const)(
    "that do not come leave the map as it was, and say why: %s",
    async (why) => {
      const editor = open();
      const made = await smallMap(editor);
      const before = toSnapshot(editor.doc);
      const count = steps(editor);
      maker.failure = { service: "openfreemap", why };
      await fetchAll(editor, made);
      expect(editor.notice).toMatchObject({
        message: `galatsa.map:finer.problem.${why}`,
        values: { name: "OpenFreeMap", host: "tiles.openfreemap.org" },
      });
      expect(toSnapshot(editor.doc)).toEqual(before);
      expect(steps(editor)).toBe(count);
    },
  );

  const valley = {
    id: "d:valley",
    kind: "area",
    class: "disputed",
    names: ["Den disputerte dalen", "", "The disputed valley"],
    placements: { un: "of:c:AAA", "c:BBB": "of:c:BBB" },
  } as const;

  it("say what is disputed in view, once, where they have no countries", async () => {
    const editor = open();
    const made = await smallMap(editor);
    maker.undrawn = { areas: [valley], hasCountries: false };
    await fetchAll(editor, made);
    expect(editor.notice).toMatchObject({
      message: "galatsa.map:details.disputed.notice",
      values: { areas: expect.stringContaining("isputed valley") as unknown },
    });
  });

  it("say what they have no lines for only where the map is to show it otherwise than the UN", async () => {
    const editor = open();
    const made = await smallMap(editor);
    maker.undrawn = { areas: [valley], hasCountries: true };
    await fetchAll(editor, made);
    expect(editor.notice).toBeNull();
    run(editor, MAP_COMMANDS.setRecognition, { ids: [made.map], recognition: "c:BBB" });
    await fetchAll(editor, made);
    expect(editor.notice).toMatchObject({
      message: "galatsa.map:details.unlined",
      values: { areas: expect.stringContaining("isputed valley") as unknown },
    });
  });

  it("are not made up for another view: it is said, nothing is fetched, and an undo has them back", async () => {
    const editor = open();
    const made = await smallMap(editor);
    const { map } = made;
    await fetchAll(editor, made);
    const fetched = stored(editor, map);
    run(editor, MAP_COMMANDS.setView, { id: map, view: viewOf([45, 42], SMALL) });
    await editor.settled();
    expect(stateOf(editor, map)).toBe("gone");
    // Of the two there is one thing to say.
    expect(editor.notice).toMatchObject({ message: "galatsa.map:details.gone.notice" });
    expect(stored(editor, map).cut!.level).toBeUndefined();
    // The user asks for them here as well, of the same service: made again.
    await fetchAll(editor, made);
    expect(stateOf(editor, map)).toBe("fetched");
    editor.undo.undo();
    editor.undo.undo();
    await microtasks();
    expect(stored(editor, map)).toEqual(fetched);
  });

  it("are not missed on a map that comes to show a country, and are there again when it does not", async () => {
    const editor = open();
    const made = await smallMap(editor);
    const { map } = made;
    await fetchAll(editor, made);
    const small = stored(editor, map);
    run(editor, MAP_COMMANDS.setView, { id: map, view: viewOf([44, 42], 0.3) });
    await editor.settled();
    expect(stateOf(editor, map)).toBe("off");
    expect(stored(editor, map).cut).not.toHaveProperty("level");
    run(editor, MAP_COMMANDS.setView, { id: map, view: small.view });
    await editor.settled();
    expect(stored(editor, map).cut).toEqual(small.cut);
  });

  it("are said to be few where they were fetched for a larger area", async () => {
    const editor = open();
    const made = await smallMap(editor);
    maker.detailLevel = 9;
    await fetchAll(editor, made);
    expect(stateOf(editor, made.map)).toBe("fewer");
    expect(editor.notice).toMatchObject({ message: "galatsa.map:details.fewer.notice" });
  });

  it("stay in the map where it is opened without them, in every language and after an undo", async () => {
    const assets = memoryAssets();
    const editor = open(undefined, assets);
    const made = await smallMap(editor);
    const { map } = made;
    await fetchAll(editor, made);
    const before = stored(editor, map);

    // Somebody else's machine, which has none, and no network.
    maker = equipForTests();
    const other = open(forkDoc(editor.doc), assets);
    await other.settled();
    expect(shown(other, map)).toEqual(before);
    run(other, MAP_COMMANDS.setLanguage, { ids: [map], language: "de" });
    run(other, MAP_COMMANDS.setTheme, { ids: [map], theme: "dark" });
    await other.settled();
    expect(maker.asked).toBe(0);
    expect(stored(other, map).cut).toEqual(before.cut);
    // They move the map by mistake: what it had is not lost.
    run(other, MAP_COMMANDS.setView, { id: map, view: viewOf([45, 42], SMALL) });
    await other.settled();
    expect(stateOf(other, map)).toBe("gone");
    other.undo.undo();
    await microtasks();
    expect(stored(other, map).cut).toEqual(before.cut);
    expect(stored(other, map).relief).toEqual(before.relief);
  });

  it("are not lost for newer or finer data of the program's own", async () => {
    const editor = open();
    const made = await smallMap(editor);
    // The fine heights were not to be had when it was made.
    maker.missing = "offline";
    maker.fetchedFor.details.add(stored(editor, made.map).view.id);
    await fetchAll(editor, made, { details: true, heights: false });
    expect(stored(editor, made.map).relief).toMatchObject({ coarse: true });
    expect(panelState(context(editor))!.outdated).toBeNull();
  });

  it("cannot be fetched for a locked map, nor without saying what, nor be written as what they are not", async () => {
    const editor = open();
    const made = await smallMap(editor);
    const { map } = made;
    expect(editor.run(MAP_COMMANDS.fetchFiner, { ids: [map] }).ok).toBe(false);
    for (const args of [{}, { detailsFrom: "openfreemap" }, { detailsFrom: { id: "x" } }])
      expect(editor.run(MAP_COMMANDS.useFiner, { id: map, ...args }).ok).toBe(false);
    run(editor, "galatsa.basics/lock", { ids: [made.frame] });
    expect(editor.run(MAP_COMMANDS.fetchFiner, { ids: [map], details: true }).ok).toBe(
      false,
    );
  });
});
