// SPDX-License-Identifier: GPL-3.0-or-later

// The editor services of docs/adr/0005, section 4.8, over the editor's state:
// the selection, the camera, the mode, open panels, questions about the
// canvas as the user sees it, the text being edited, and previews.
//
// Scene questions answer from the document as it is (the live resolver),
// except `elementAt`, which asks the renderer, so that a click hits what each
// element type says is its outline (an ellipse is not hit in its corners), and
// `visible`, which asks the renderer's spatial index. What a click inside a
// group selects is the editor's choice: the outermost group it is in, up to
// the nearest frame. Locked elements are passed over by clicks, unless the
// caller asks for them; background images always are, as empty canvas
// (docs/adr/0021), and bands leave them out.

import {
  GROUP_TYPE,
  type CameraView,
  type ElementId,
  type Json,
  type LiveResolver,
  type Point,
  type Rect,
} from "@galatsa/core";
import type { ContributionId, Mode } from "@galatsa/extension-api";
import type {
  EditorServices,
  ElementPlacement,
  ExportService,
  GuideService,
  ImportService,
  LanguageService,
  MediaService,
  MotionPreference,
  PartSelection,
  PresentationRequest,
  PreviewChanges,
  TextEditingService,
  ThumbnailService,
  ToolService,
  UserSettingsService,
} from "@galatsa/extension-api/editing";
import type { MessageValues } from "@galatsa/i18n";
import { partOwner, type CanvasRenderer } from "@galatsa/renderer";
import { fitCamera, visibleWorld, type ScreenSize } from "./camera.ts";
import type { EditorScene } from "./scene-source.ts";
import { GUIDES_SETTING } from "./user-settings.ts";

/** What the services need from the editor. */
export interface ServiceHost {
  readonly live: LiveResolver;
  readonly scene: EditorScene;
  readonly renderer: CanvasRenderer;
  screen(): ScreenSize;
  /** Something visible changed: draw again. */
  invalidate(): void;
  /** The editor's state changed (selection, camera, mode, panels): tell listeners. */
  changed(what: StateChange): void;
  /** The camera as it is set: anchored and within the zoom limits (docs/adr/0009). */
  placeCamera(view: CameraView): CameraView;
  /** The preview of a gesture changed (the camera follows its anchor). */
  previewChanged(): void;
  /** A point of root space on screen (exact for the pointer's own position). */
  toScreen(point: Point): Point;
  /** Shows a message to the user. */
  notify(message: string, values?: MessageValues): void;
  /** Starts presenting the document (docs/adr/0015); false if it did not start. */
  present(request: PresentationRequest): boolean;
  /** Whether a presentation is running. */
  presenting(): boolean;
  /** The user's setting for motion. */
  motionPreference(): MotionPreference;
  /** Pictures of regions of the document (thumbnails.ts). */
  readonly thumbnails: ThumbnailService;
  /** The export dialog (export.ts). */
  readonly exports: ExportService;
  /** Imports the editor runs (import.ts, since 1.32). */
  readonly imports: ImportService;
  /**
   * Whether an element is used as a background (docs/adr/0021): clicks and
   * bands pass over it, as over empty canvas.
   */
  isBackground?(id: ElementId): boolean;
  /**
   * An element whose text was measured before its fonts had loaded: to be
   * fitted again when they have (docs/adr/0023).
   */
  measureAgain?(id: ElementId): void;
  /** The text being edited in place (text-edit.ts). */
  readonly text?: Pick<TextEditingService, "current" | "select" | "pend" | "edit">;
  /** The tools: the current one, and picking another (tools.ts). */
  readonly tools: ToolService;
  /** The user's settings, for the extensions' own (user-settings.ts). */
  readonly settings: UserSettingsService;
  /** The program's language (since 1.28). */
  readonly language: LanguageService;
  /** The videos and sounds of the canvas (since 1.39, docs/adr/0064). */
  readonly media: MediaService;
  /** The user's own guides and the grid that elements snap to (docs/adr/0060). */
  readonly rulers?: Pick<GuideService, "lines" | "grid">;
}

export type StateChange = "selection" | "camera" | "mode" | "panels" | "parts";

/** The services, with the state behind them. */
export interface EditorState {
  selection: readonly ElementId[];
  camera: CameraView;
  mode: Mode;
  readonly openPanels: Set<ContributionId>;
  /** The parts picked in the one selected element (since 1.27), or null. */
  parts: PartSelection | null;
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

/** The element a click on `id` selects: the outermost group it is in, up to the nearest frame. */
export function selectableFor(live: LiveResolver, id: ElementId): ElementId {
  let chosen = id;
  for (let at = live.parentOf(id); at !== null; at = live.parentOf(at)) {
    if (live.get(at)?.type !== GROUP_TYPE || live.isGone(at)) break;
    chosen = at;
  }
  return chosen;
}

/**
 * The elements the user sees at the top level of the canvas, back to front:
 * the root's children that are not gone, and in place of a gone container
 * (a dissolved group) its members.
 */
export function topLevel(live: LiveResolver): ElementId[] {
  const out: ElementId[] = [];
  const collect = (parent: ElementId | null): void => {
    for (const id of live.children(parent)) {
      if (!live.isGone(id)) out.push(id);
      else if (live.isContainer(id)) collect(id);
    }
  };
  collect(null);
  return out;
}

export function createServices(host: ServiceHost, state: EditorState): EditorServices {
  const { live, scene, renderer } = host;
  const background = (id: ElementId): boolean => host.isBackground?.(id) ?? false;
  const offsets = (from: ElementId | null, to: ElementId | null): Point =>
    scene.offset(from, to);
  const setPreview = (changes: PreviewChanges | null): void => {
    const ids = scene.setPreview(changes);
    if (ids.size === 0) return;
    renderer.applyChanges(ids);
    host.previewChanged();
    host.invalidate();
  };
  const selection: EditorServices["selection"] = {
    get: () => state.selection,
    set(ids) {
      // A background is never selected, whatever asks for it (a band in a
      // frame, removing a frame, undo): docs/adr/0021.
      const next = [...new Set(ids)].filter((id) => !background(id));
      if (
        next.length === state.selection.length &&
        next.every((id, i) => id === state.selection[i])
      )
        return;
      state.selection = next;
      host.changed("selection");
      // Parts are picked in the one selected element, or in what fills it.
      const { parts } = state;
      const isTheirs = next.length === 1 && next[0] === (parts?.frame ?? parts?.id);
      if (parts !== null && !isTheirs) {
        state.parts = null;
        host.changed("parts");
      }
      host.invalidate();
    },
  };
  return {
    selection,
    parts: {
      get: () => state.parts,
      set(parts) {
        const now = state.parts;
        if (
          parts === now ||
          (parts !== null &&
            now !== null &&
            JSON.stringify([parts.id, parts.anchor, parts.focus, parts.parts]) ===
              JSON.stringify([now.id, now.anchor, now.focus, now.parts]))
        )
          return;
        if (parts !== null) selection.set([parts.frame ?? parts.id]);
        state.parts = parts === null ? null : { ...parts };
        host.changed("parts");
        host.invalidate();
      },
    },
    camera: {
      get: () => state.camera,
      viewport: () => visibleWorld(state.camera, host.screen(), offsets),
      set(view) {
        if (
          !Number.isFinite(view.cx) ||
          !Number.isFinite(view.cy) ||
          !(view.zoom > 0) ||
          !Number.isFinite(view.zoom)
        )
          return;
        state.camera = host.placeCamera({
          space: view.space,
          cx: view.cx,
          cy: view.cy,
          zoom: view.zoom,
        });
        renderer.setCamera(state.camera);
        host.changed("camera");
        host.invalidate();
      },
      fit(rect, space) {
        this.set(fitCamera(rect, space, host.screen(), undefined, state.camera.zoom));
      },
    },
    mode: {
      get: () => state.mode,
      set(mode) {
        if (mode === state.mode) return;
        state.mode = mode;
        host.changed("mode");
      },
    },
    panels: {
      isOpen: (id) => state.openPanels.has(id),
      open(id) {
        if (state.openPanels.has(id)) return;
        state.openPanels.add(id);
        host.changed("panels");
      },
      close(id) {
        if (state.openPanels.delete(id)) host.changed("panels");
      },
    },
    scene: {
      elementAt(point, tolerance, options) {
        const screen = host.toScreen(point);
        const locked = options?.locked === true;
        const except = options?.except ?? [];
        const hit = renderer.hitTest(screen.x, screen.y, {
          tolerance: tolerance * state.camera.zoom,
          accept: (id) =>
            (locked || !live.isLocked(id)) &&
            !background(id) &&
            !except.some((other) => id === other || live.isWithin(id, other)),
        });
        return hit === null ? null : selectableFor(live, hit);
      },
      elementsIn(rect, how) {
        return topLevel(live).filter((id) => {
          if (background(id)) return false;
          const b = live.bounds(id);
          return (
            b !== null && (how === "inside" ? contains(rect, b) : intersects(rect, b))
          );
        });
      },
      bounds: (id) => (live.get(id) === undefined ? null : live.bounds(id)),
      boundsIn: (id, space) =>
        live.get(id) === undefined ? null : live.boundsIn(id, space),
      children: (space) => live.logicalChildren(space),
      offset: (from, to) => scene.offset(from, to),
      placement(id): ElementPlacement | null {
        const e = live.get(id);
        if (!e || live.isGone(id)) return null;
        const local = live.localPosition(id);
        const world = live.worldOrigin(id);
        return {
          parent: live.parentOf(id),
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
        const size = host.screen();
        return renderer.elementsInRect({ x: 0, y: 0, w: size.width, h: size.height });
      },
      shown: (id) => scene.element(id)?.data ?? null,
    },
    decoded: {
      get: (asset, decoder) => renderer.decoded(asset, decoder),
      settled: () => renderer.decodedSettled(),
    },
    text: {
      current: () => host.text?.current() ?? null,
      select: (index, length) => host.text?.select(index, length),
      pend: (attributes) => host.text?.pend(attributes),
      edit: (id) => host.text?.edit(id) ?? false,
      height: (content, style, width, id) => {
        const measured = renderer.textHeight(content, style, width, id);
        if (measured.provisional && id !== undefined) host.measureAgain?.(id);
        return measured.height;
      },
      // The line breaking to store with the text (docs/adr/0032-same-text-everywhere.md).
      layout: (content, style, width, id, options) => {
        // What is stored for this very text is kept as it is (a table's cells
        // that did not change), and nothing is laid out.
        if (options?.stored !== undefined) {
          const height = renderer.storedHeight(options.stored, content, style, width);
          if (height !== null) return { height, stored: options.stored as Json };
        }
        // A part's layouts are kept apart from the element's other texts (a table's cells).
        const part = options?.part;
        const owner = id === undefined || part === undefined ? id : partOwner(id, part);
        const measured = renderer.textLayout(content, style, width, owner);
        if (measured.provisional && id !== undefined) host.measureAgain?.(id);
        return {
          height: measured.height,
          stored: measured.stored as unknown as Json | null,
        };
      },
    },
    preview: {
      show: (changes) => setPreview(changes),
      clear: () => setPreview(null),
    },
    overlays: {
      invalidate: () => host.invalidate(),
    },
    notices: {
      show: (message, values) => host.notify(message, values),
    },
    presentation: {
      start: (request) => host.present(request ?? {}),
      active: () => host.presenting(),
    },
    motion: { preference: () => host.motionPreference() },
    thumbnails: host.thumbnails,
    exports: host.exports,
    imports: host.imports,
    tools: host.tools,
    settings: host.settings,
    language: host.language,
    media: host.media,
    // The program's setting (user-settings.ts), switched by the command of
    // the editor's canvas extension (background.ts), read by every tool.
    guides: {
      enabled: () =>
        GUIDES_SETTING.read(host.settings.get(GUIDES_SETTING.key)) ??
        GUIDES_SETTING.fallback,
      lines: (space) => host.rulers?.lines?.(space) ?? { x: [], y: [] },
      grid: (space) => host.rulers?.grid?.(space) ?? null,
    },
  };
}
