// SPDX-License-Identifier: GPL-3.0-or-later

// Editor services for tests, over a real document. Part of the entry
// "@galatsa/extension-api/testing"; not part of the program.

import {
  Resolver,
  type CameraView,
  type ElementId,
  type Json,
  type Rect,
} from "@galatsa/core";
import { yLookup } from "@galatsa/core/ydoc";
import type * as Y from "yjs";
import type { TextContent, TextStyle } from "./draw.ts";
import { readData } from "./element-ops.ts";
import type { Mode } from "./ids.ts";
import type {
  PartSelection,
  EditorServices,
  ExportRequest,
  ImportWork,
  PresentationRequest,
  PreviewChanges,
  TextEditingState,
} from "./services.ts";

/** Editor services for tests, with their state open for inspection. */
export interface TestServices extends EditorServices {
  readonly state: {
    selection: readonly ElementId[];
    mode: Mode;
    camera: CameraView;
    viewport: Rect;
    openPanels: Set<string>;
    text: TextEditingState | null;
    preview: PreviewChanges | null;
    /** How many times a preview was shown. */
    previews: number;
    /** How many times overlays asked to be drawn again. */
    overlayRequests: number;
    /** Messages shown to the user, oldest first. */
    notices: { message: string; values?: unknown }[];
    /** Presentations that were started, oldest first. */
    presentations: PresentationRequest[];
    /** The current tool (tests pick tools through the editor). */
    tool: string | null;
    /** The user's settings, by key. */
    settings: Map<string, Json>;
    /** Whether guides are on (the program's setting); default true. */
    guides: boolean;
    /** Export dialogs that were opened, oldest first. */
    exports: ExportRequest[];
    /** The parts picked (since 1.27). */
    parts: PartSelection | null;
    /** Work started through the imports service (since 1.32), oldest first. */
    imports: ImportWork[];
    /** File pickers opened (since 1.34), with what each accepted. */
    chosen: (readonly string[])[];
  };
}

/** An estimate: one line per paragraph, as the fake drawing context lays out. */
function fakeHeight(content: TextContent, style: TextStyle): number {
  // One line per paragraph, each as tall as its style's (docs/adr/0057).
  const heights: number[] = [];
  const lineOf = (s: TextStyle) => s.fontSize * (s.lineHeight ?? 1.2);
  const delta =
    typeof content === "string"
      ? [{ insert: content }]
      : (content.delta as readonly {
          insert: unknown;
          attributes?: { readonly [key: string]: unknown };
        }[]);
  let open = false;
  for (const op of delta) {
    const text = typeof op.insert === "string" ? op.insert : " ";
    const name = op.attributes?.["style"];
    const own = typeof name === "string" ? style.paragraphs?.[name] : undefined;
    for (const c of text) {
      if (c === "\n") {
        heights.push(lineOf(own ?? style));
        open = false;
      } else open = true;
    }
  }
  if (open || heights.length === 0) heights.push(lineOf(style));
  return heights.reduce((a, b) => a + b, 0);
}

function intersects(a: Rect, b: Rect): boolean {
  return a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
}

function contains(outer: Rect, inner: Rect): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.w <= outer.x + outer.w &&
    inner.y + inner.h <= outer.y + outer.h
  );
}

/**
 * Editor services for tests. Scene queries are answered from the document by
 * resolution, with bounding boxes (no type-specific hit testing); the
 * selectable elements are the visible top-level ones, as in an editor that has
 * not entered a container.
 */
export function createTestServices(
  doc: Y.Doc,
  initial: {
    readonly mode?: Mode;
    readonly viewport?: Rect;
    readonly locale?: string;
  } = {},
): TestServices {
  const state: TestServices["state"] = {
    selection: [],
    mode: initial.mode ?? "advanced",
    camera: { space: null, cx: 500, cy: 400, zoom: 1 },
    viewport: initial.viewport ?? { x: 0, y: 0, w: 1000, h: 800 },
    openPanels: new Set(),
    text: null,
    preview: null,
    previews: 0,
    overlayRequests: 0,
    notices: [],
    presentations: [],
    tool: null,
    settings: new Map(),
    guides: true,
    exports: [],
    imports: [],
    chosen: [],
    parts: null,
  };
  const resolver = (): Resolver => new Resolver(yLookup(doc));
  const selectable = (r: Resolver): ElementId[] =>
    r.drawOrder().filter((id) => !r.isGone(id) && r.parentOf(id) === null);
  return {
    state,
    selection: {
      get: () => state.selection,
      set: (ids) => {
        state.selection = [...ids];
      },
    },
    camera: {
      get: () => state.camera,
      viewport: () => state.viewport,
      set: (view) => {
        state.camera = view;
      },
      fit: (rect) => {
        state.viewport = rect;
      },
    },
    mode: {
      get: () => state.mode,
      set: (mode) => {
        state.mode = mode;
      },
    },
    panels: {
      isOpen: (id) => state.openPanels.has(id),
      open: (id) => {
        state.openPanels.add(id);
      },
      close: (id) => {
        state.openPanels.delete(id);
      },
    },
    scene: {
      elementAt(point, tolerance, options) {
        const r = resolver();
        const except = options?.except ?? [];
        const probe = {
          x: point.x - tolerance,
          y: point.y - tolerance,
          w: 2 * tolerance,
          h: 2 * tolerance,
        };
        const hits = selectable(r).filter((id) => {
          if (except.includes(id)) return false;
          const b = r.bounds(id);
          return b !== null && intersects(b, probe);
        });
        return hits[hits.length - 1] ?? null;
      },
      elementsIn(rect, how) {
        const r = resolver();
        return selectable(r).filter((id) => {
          const b = r.bounds(id);
          return (
            b !== null && (how === "inside" ? contains(rect, b) : intersects(rect, b))
          );
        });
      },
      bounds: (id) => resolver().bounds(id),
      boundsIn: (id, space) => resolver().boundsIn(id, space),
      children: (space) => resolver().logicalChildren(space),
      offset: (from, to) => resolver().offset(from, to),
      placement(id) {
        const r = resolver();
        const e = r.get(id);
        if (!e || r.isGone(id)) return null;
        const local = r.localPosition(id);
        const world = r.worldOrigin(id);
        return {
          parent: r.parentOf(id),
          x: local.x,
          y: local.y,
          worldX: world.x,
          worldY: world.y,
          w: e.size?.w ?? 0,
          h: e.size?.h ?? 0,
          rot: e.rot ?? 0,
        };
      },
      visible() {
        const r = resolver();
        return r.drawOrder().filter((id) => {
          const b = r.bounds(id);
          return !r.isGone(id) && b !== null && intersects(b, state.viewport);
        });
      },
      shown: (id) => (resolver().get(id) === undefined ? null : readData({ doc }, id)),
    },
    // No assets in tests of commands.
    decoded: { get: () => ({ state: "missing" }), settled: async () => {} },
    text: {
      current: () => state.text,
      select: (index, length) => {
        if (state.text) {
          const { pending: _dropped, ...rest } = state.text;
          state.text = { ...rest, index, length };
        }
      },
      // Nothing is typed in a fake host.
      edit: () => false,
      pend: (attributes) => {
        if (state.text === null || state.text.length > 0) return;
        const { pending: _dropped, ...rest } = state.text;
        state.text = attributes === null ? rest : { ...rest, pending: attributes };
      },
      height: (content, style) => fakeHeight(content, style),
      // No line breaking to store: a fake host has no renderer.
      layout: (content, style) => ({ height: fakeHeight(content, style), stored: null }),
    },
    preview: {
      show: (changes) => {
        state.preview = changes;
        state.previews += 1;
      },
      clear: () => {
        state.preview = null;
      },
    },
    overlays: {
      invalidate: () => {
        state.overlayRequests += 1;
      },
    },
    notices: {
      show: (message, values) => {
        state.notices.push(values === undefined ? { message } : { message, values });
      },
    },
    presentation: {
      start: (request) => {
        state.presentations.push(request ?? {});
        return true;
      },
      active: () => false,
    },
    motion: { preference: () => "system" },
    // Nothing is drawn in tests: a watch never delivers a picture.
    thumbnails: {
      watch: () => ({ shown() {}, refresh() {}, dispose() {} }),
    },
    tools: {
      current: () => state.tool,
      pick: (id) => {
        state.tool = id;
        return true;
      },
      pickDefault: () => {
        state.tool = null;
      },
    },
    settings: {
      get: (key) => state.settings.get(key),
      set: (key, value) => {
        state.settings.set(key, value);
      },
    },
    guides: { enabled: () => state.guides },
    exports: {
      open: (request) => {
        state.exports.push(request ?? {});
      },
      isOpen: () => false,
    },
    // Work is kept, not run: a test runs it with the context it wants.
    imports: {
      running: () => false,
      start: (work) => {
        state.imports.push(work);
        return true;
      },
      chooseFiles: (options) => {
        state.chosen.push(options?.accept ?? []);
        return true;
      },
    },
    // Nothing plays in tests of commands.
    media: {
      state: () => undefined,
      toggle: () => {},
      stop: () => {},
      subscribe: () => () => {},
    },
    // The message's key, with its values, as the test messages are read.
    language: {
      locale: () => initial.locale ?? "en",
      t: (label, values) =>
        values === undefined
          ? String(label)
          : `${String(label)} ${JSON.stringify(values)}`,
    },
    parts: {
      get: () => state.parts,
      set: (selection) => {
        state.parts = selection;
        if (selection !== null) state.selection = [selection.frame ?? selection.id];
      },
    },
  };
}
