// SPDX-License-Identifier: GPL-3.0-or-later

// For tests of maps in the editor with the program's extensions, in Node: an
// editor with no page round it, and maps in it.

import type { ElementId } from "@galatsa/core";
import { initDocument, trackWork } from "@galatsa/core/ydoc";
import { Editor, loadExtensions } from "@galatsa/editor";
import type { AssetStore } from "@galatsa/extension-api/editing";
import {
  MAP_COMMANDS,
  readMap,
  type MapModel,
  type MapView,
} from "@galatsa/extension-map";
import { createI18n, memoryLocaleStorage } from "@galatsa/i18n";
import type { Canvas2D } from "@galatsa/renderer";
import { expect } from "vitest";
import * as Y from "yjs";
import { PROGRAM_EXTENSIONS } from "./extensions.ts";

/** A 2D context that accepts every call and draws nothing. */
function nullContext(): Canvas2D {
  const state: Record<string | symbol, unknown> = {};
  return new Proxy(state, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === "measureText") return (text: string) => ({ width: text.length * 8 });
      return () => {};
    },
    set(target, key, value) {
      target[key] = value;
      return true;
    },
  }) as unknown as Canvas2D;
}

/** Keeps the assets in memory; an asset's id is made of its bytes. */
export function memoryAssets(): AssetStore {
  const kept = new Map<string, Blob>();
  return {
    async put(content, info) {
      const digest = await crypto.subtle.digest("SHA-256", await content.arrayBuffer());
      const id = `sha256-${[...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
      kept.set(id, content);
      return { id: id as never, info: { ...info, byteLength: content.size } };
    },
    get: async (id) => kept.get(id),
  };
}

const editors: Editor[] = [];
/** Ends all the editors a test opened. */
export function closeEditors(): void {
  for (const editor of editors.splice(0)) editor.dispose();
}

/** The editor with the program's extensions, on a canvas of 1000 by 800 with its corner at 0, 0. */
export function open(doc?: Y.Doc, assetStore = memoryAssets()): Editor {
  if (doc === undefined) initDocument((doc = new Y.Doc()));
  trackWork(doc);
  const i18n = createI18n({ locale: "en", dev: false, storage: memoryLocaleStorage() });
  const { host, problems } = loadExtensions(i18n, PROGRAM_EXTENSIONS);
  expect(problems).toEqual([]);
  const editor = new Editor({
    doc,
    host,
    i18n,
    platform: { mac: false },
    mode: "advanced",
    schedule: () => () => {},
    defaultTool: "galatsa.select/select",
    assetStore,
    // Nothing is typed here: the browser's part has tests of its own.
    textSessions: (id) => ({
      id,
      element: { focus() {} } as unknown as HTMLElement,
      composing: false,
      setContent() {},
      setTarget() {},
      selection: () => null,
      select() {},
      contentHeight: () => 0,
      end() {},
    }),
  });
  editor.attach(nullContext(), { width: 1000, height: 800, devicePixelRatio: 1 });
  editor.services.camera.set({ space: null, cx: 500, cy: 400, zoom: 1 });
  editors.push(editor);
  return editor;
}

let views = 0;
/** A view of the small world of the tests. */
export const viewOf = (center: readonly [number, number], width = 0.15): MapView => ({
  id: `view-${views++}`,
  projection: "equal-area",
  auto: true,
  center,
  turn: 0,
  parallels: null,
  width,
  offset: [0, 0],
});

export interface MadeMap {
  readonly frame: ElementId;
  readonly map: ElementId;
}

export function insert(
  editor: Editor,
  view = viewOf([44, 42]),
  rect = { x: 100, y: 100, w: 640, h: 360 },
): MadeMap {
  const outcome = editor.run<MadeMap>(MAP_COMMANDS.new, { view, rect });
  if (!outcome.ok) throw new Error(outcome.reason);
  return outcome.value;
}

export const stored = (editor: Editor, id: ElementId): MapModel =>
  readMap(editor.scene.stored(id)!.data, () => {});
export const shown = (editor: Editor, id: ElementId): MapModel =>
  readMap(editor.scene.element(id)!.data, () => {});
export const run = (editor: Editor, command: string, args?: unknown): void =>
  expect(editor.run(command, args).ok, `${command} ${JSON.stringify(args)}`).toBe(true);
export const microtasks = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

/** Numbers from 0 to 1, the same every time. */
export function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** A press of the mouse at a point of the canvas. */
export const press = (x: number, y: number) =>
  ({
    x,
    y,
    pointerType: "mouse",
    button: 0,
    pressure: 0.5,
    shiftKey: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
  }) as const;
