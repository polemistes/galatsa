// SPDX-License-Identifier: GPL-3.0-or-later

// The editor's export host (docs/adr/0031-export.md, and docs/adr/0005,
// section 6.2): what the export dialog offers and starts with, and running an
// exporter and saving its file.
//
// - What is offered is read from the extension host: every exporter of the
//   current mode, with the scopes it lists that the document has (a slide or
//   a path where there are paths with slides, the selection where something
//   is selected, the canvas always) and its options. An exporter added by an
//   extension appears without a change here.
// - The exporter gets the document purged for sharing (`prepareSnapshotExport`,
//   docs/adr/0001, section 5.8), as it is when the user presses Export, so
//   nothing deleted ever leaves the program, and a drawing of it by a
//   renderer of its own (export-render.ts).
// - What the exporter writes is kept in a blob until it is done; only a
//   finished export is saved. One that fails or is cancelled writes nothing
//   anywhere, so there is never a half file.
// - Then the file is saved through the storage layer's file targets: the
//   browser's save dialog where there is one, else a download. A browser may
//   ask for the save dialog only right after a click; when the export took
//   longer than that, the dialog waits with the finished file and its size
//   for a click on Save.

import {
  fitToAspect,
  liveRoutes,
  purgeSnapshot,
  regionToWorld,
  routeSteps,
  stopRegion,
  type AssetId,
  type DocumentSnapshot,
  type ElementId,
  type Json,
  type LiveResolver,
  type Rect,
  type RouteEntryId,
  type RouteId,
  type StopId,
} from "@galatsa/core";
import { roots, stopsAndRoutesOf, toSnapshot } from "@galatsa/core/ydoc";
import type { ContributionId, Label, Mode } from "@galatsa/extension-api";
import {
  CancelledError,
  EXPORT_SCOPE_KINDS,
  exportOptionValues,
  optionOffered,
  prepareSnapshotExport,
  type ExportAssets,
  type Cancellation,
  type EditorHost,
  type ExporterDefinition,
  type ExportOption,
  type ExportRequest,
  type ExportScope,
  type ExportScopeKind,
  type Notice,
  type ProgramFonts,
  type Registered,
} from "@galatsa/extension-api/editing";
import type { I18n, MessageValues } from "@galatsa/i18n";
import type { ImageSource } from "@galatsa/renderer";
import { pickFileToSave, type FileTarget, type SaveFileType } from "@galatsa/storage";
import type * as Y from "yjs";
import {
  FileSet,
  ZipTooLargeError,
  browserFolderPicker,
  writeToFolder,
  withCrc,
  zipFiles,
  type CollectedFile,
  type FolderPicker,
} from "./export-files.ts";
import { pageFonts } from "./export-fonts.ts";
import { exportRender, type ExportRenderOptions } from "./export-render.ts";

/** Where the dialog is. */
export type ExportPhase =
  /** No dialog. */
  | "closed"
  /** The user chooses what to export. */
  | "choosing"
  /** The exporter runs (progress, Cancel). */
  | "running"
  /** The file is ready and waits for a click on Save. */
  | "ready"
  /** The file is being saved (the browser's save dialog may be open). */
  | "saving";

/** A message of the editor's, with its values. */
export interface ExportMessage {
  readonly message: Label;
  readonly values?: MessageValues;
}

export interface ExportState {
  readonly phase: ExportPhase;
  /** What the dialog was opened with. */
  readonly request: ExportRequest;
  /** Of the running export: a fraction from 0 to 1, or undefined while unknown. */
  readonly progress: number | undefined;
  /** The finished file's size in bytes, while it waits to be saved. */
  readonly size: number | null;
  /** The finished file's name, while it waits to be saved. */
  readonly fileName: string | null;
  /**
   * How many files the finished export is, while it waits to be saved:
   * more than one for a set saved in a folder or a ZIP file, under the name
   * `fileName`.
   */
  readonly count: number;
  /** What the exporter told of the finished export. */
  readonly notices: readonly Notice[];
  /** Why the last export or save did not finish; null when it did, or was cancelled. */
  readonly problem: ExportMessage | null;
}

/** What the user chose in the dialog. */
export interface ExportChoice {
  readonly exporter: ContributionId;
  readonly scope: ExportScopeKind;
  /** The path, for a slide or a path. */
  readonly route: RouteId | null;
  /**
   * The slide, for a slide: its visit in the path (a route entry). Looked up
   * by id, not by place, so that the slide chosen is the one exported even
   * where purging the document changed the places.
   */
  readonly entry: RouteEntryId | null;
  /** The options' values, by key; missing ones are their defaults. */
  readonly options: { readonly [key: string]: Json };
  /** Without a folder; the file type's extension is added when it lacks one. */
  readonly fileName: string;
}

/** A slide of a path, as the dialog lists it. */
export interface ExportSlide {
  /** Its visit in the path (a route entry). */
  readonly entry: RouteEntryId;
  /** Its place in the path as exported (0 is the first). */
  readonly position: number;
  /** Its name, or the name of the element it follows; "" for none. */
  readonly name: string;
}

/** A path with slides, as the dialog lists it. */
export interface ExportRoute {
  readonly id: RouteId;
  /** Its name; "" for none. */
  readonly name: string;
  /** Its place in the list of paths (1 for the first), for an unnamed path. */
  readonly number: number;
  readonly slides: readonly ExportSlide[];
}

/** Message keys of the editor's own (namespace "editor"). */
export const EXPORT_MESSAGES = {
  saved: "editor:export.saved",
  failed: "editor:export.failed",
  gone: "editor:export.gone",
  saveFailed: "editor:export.saveFailed",
  empty: "editor:export.empty",
  savedFolder: "editor:export.savedFolder",
  zipTooLarge: "editor:export.zipTooLarge",
} as const satisfies Record<string, Label>;

/** Where an export is saved: default the storage layer's save dialog, or a download. */
export type ExportTargetPicker = (
  suggestedName: string,
  typeLabel: string,
  type: SaveFileType,
) => Promise<FileTarget | null>;

/** What the export host needs of the editor. */
export interface ExportHost {
  readonly doc: Y.Doc;
  readonly host: EditorHost;
  readonly i18n: I18n;
  readonly live: LiveResolver;
  readonly images?: ImageSource;
  /** Where the document's asset bytes are; null without a store (nothing to read). */
  assets(): ExportAssets | null;
  mode(): Mode;
  selection(): readonly ElementId[];
  /** The part of the canvas the user sees, in root space. */
  viewport(): Rect;
  /** Shows a message to the user, as the editor's notice. */
  notify(message: string, values?: MessageValues): void;
  /**
   * Resolves when what the program makes in the background is done (a map's
   * data, docs/adr/0074-inserting-a-map.md); an export waits for it for as
   * long as it takes, or until it is cancelled. Default: at once.
   */
  settled?(cancellation: Cancellation): Promise<void>;
  /** The document as it is shown, with what was made and is not written. */
  shown?(snapshot: DocumentSnapshot): DocumentSnapshot;
  /** Default `pickFileToSave`. */
  readonly pickTarget?: ExportTargetPicker;
  /**
   * Where a set of several files is saved: default the browser's folder
   * dialog where there is one (`browserFolderPicker`); null for none, so
   * that a set is saved as one ZIP file through `pickTarget`.
   */
  readonly pickFolder?: FolderPicker | null;
  /** The program's font files; default the page's (`pageFonts`), none without a page. */
  readonly fonts?: ProgramFonts;
  /** For tests: the export renderer's options. */
  readonly renderOptions?: Partial<
    Pick<ExportRenderOptions, "tilePixels" | "tileSide" | "minTilePixels" | "limits">
  >;
  /** For tests: no renderer at all (Node has no canvas). */
  readonly noRenderer?: boolean;
}

const CLOSED: ExportState = {
  phase: "closed",
  request: {},
  progress: undefined,
  size: null,
  fileName: null,
  notices: [],
  problem: null,
  count: 1,
};

/**
 * Collects what an exporter writes into one blob without holding it twice:
 * small chunks are gathered and joined into the blob a few MiB at a time, so
 * the blob is not rebuilt for every chunk, and the browser keeps the bytes
 * (on disk, for a large blob, where it does that).
 */
export class BlobCollector {
  /** How many bytes of chunks are gathered before they join the blob. */
  static readonly FLUSH_BYTES = 4 * 1024 * 1024;
  readonly #type: string;
  #blob: Blob;
  #parts: (Uint8Array<ArrayBuffer> | Blob)[] = [];
  #pending = 0;
  #size = 0;

  constructor(type: string) {
    this.#type = type;
    this.#blob = new Blob([], { type });
  }

  /**
   * Adds bytes, or a Blob (an asset's handle, since 2.1), which joins the
   * file as it is: its content is not read here.
   */
  add(chunk: Uint8Array | Blob): void {
    if (chunk instanceof Blob) {
      if (chunk.size === 0) return;
      this.#parts.push(chunk);
      this.#size += chunk.size;
      this.#flush();
      return;
    }
    if (!(chunk instanceof Uint8Array)) throw new TypeError("An export writes bytes");
    if (chunk.length === 0) return;
    this.#parts.push(chunk as Uint8Array<ArrayBuffer>);
    this.#pending += chunk.length;
    this.#size += chunk.length;
    if (this.#pending >= BlobCollector.FLUSH_BYTES) this.#flush();
  }

  get size(): number {
    return this.#size;
  }

  blob(): Blob {
    this.#flush();
    return this.#blob;
  }

  #flush(): void {
    if (this.#parts.length === 0) return;
    this.#blob = new Blob([this.#blob, ...this.#parts], { type: this.#type });
    this.#parts = [];
    this.#pending = 0;
  }
}

/** A cancellation over an abort signal (docs/adr/0005, section 6). */
export function signalCancellation(signal: AbortSignal): Cancellation {
  return {
    get cancelled() {
      return signal.aborted;
    },
    onCancel(listener) {
      if (signal.aborted) {
        queueMicrotask(listener);
        return () => {};
      }
      const once = (): void => listener();
      signal.addEventListener("abort", once, { once: true });
      return () => signal.removeEventListener("abort", once);
    },
  };
}

/** Characters no file name may hold on one of the systems the program runs on. */
const NOT_IN_NAMES = /[\\/:*?"<>|\p{Cc}]/gu;

/**
 * A file name from a text: without characters a file system refuses,
 * without dots and spaces at the ends (Windows drops them), at most 120
 * characters, and `fallback` when nothing is left.
 */
export function fileNameOf(text: string, fallback: string): string {
  const clean = text
    .replace(NOT_IN_NAMES, " ")
    .replace(/\s+/gu, " ")
    .replace(/^[\s.]+|[\s.]+$/gu, "");
  const cut = [...clean].slice(0, 120).join("").trim();
  return cut === "" ? fallback : cut;
}

/** The name with the file type's first extension, unless it ends in one of them already. */
export function withExtension(name: string, extensions: readonly string[]): string {
  const lower = name.toLowerCase();
  if (extensions.some((e) => lower.endsWith(`.${e}`))) return name;
  const first = extensions[0];
  return first === undefined ? name : `${name}.${first}`;
}

/** The name without one of the file type's extensions at its end. */
export function withoutExtension(name: string, extensions: readonly string[]): string {
  const lower = name.toLowerCase();
  const found = extensions.find((e) => lower.endsWith(`.${e}`));
  return found === undefined ? name : name.slice(0, name.length - found.length - 1);
}

/** A finished export waiting to be saved. */
interface FinishedExport {
  /** The one file; null for a set. */
  readonly blob: Blob | null;
  /** The files of a set of several, saved together under `name`. */
  readonly set?: readonly CollectedFile[];
  /** The file's name, or the set's, without an extension. */
  readonly name: string;
  readonly exporter: Registered<ExporterDefinition>;
}

/**
 * A slide's name in a document purged for sharing: its own, else the name of
 * the element it follows while that is there; "" for none.
 */
function slideName(
  sr: Pick<DocumentSnapshot, "stops" | "elements">,
  stop: StopId,
): string {
  const record = Object.hasOwn(sr.stops, stop) ? sr.stops[stop] : undefined;
  if (record === undefined) return "";
  if (record.name.trim() !== "") return record.name.trim();
  if (record.view.kind === "element") {
    const id = record.view.element;
    const element = Object.hasOwn(sr.elements, id) ? sr.elements[id] : undefined;
    return element?.name.trim() ?? "";
  }
  return "";
}

/** The overlap of two rectangles over their union (0 when apart, 1 when the same). */
function overlap(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (!(w > 0 && h > 0)) return 0;
  const both = w * h;
  const union = a.w * a.h + b.w * b.h - both;
  return union > 0 ? both / union : 0;
}

/**
 * How much of the view a slide must share with it to be the one the user is
 * at: more than half of what the two cover together. Then the camera shows
 * mostly that slide, as after a jump to it from the path panel.
 */
export const AT_SLIDE_OVERLAP = 0.5;

export class ExportController {
  readonly #host: ExportHost;
  #state: ExportState = CLOSED;
  readonly #listeners = new Set<(state: ExportState) => void>();
  #abort: AbortController | null = null;
  /**
   * The finished file and its type, while it waits to be saved; for a set
   * of several files, the files (`set`) and the name of the set, without
   * an extension, in place of the one file.
   */
  #file: FinishedExport | null = null;
  #lastProgress = -1;
  #renderOptions: ExportHost["renderOptions"];
  /**
   * The document purged for sharing, as the dialog shows it, until the next
   * change: everything the dialog shows of the document (the paths, the
   * slides, their names) comes from it, never from the live document, so
   * nothing deleted appears in the dialog or in a file name.
   */
  #purged: DocumentSnapshot | null = null;
  readonly #forget = (): void => {
    this.#purged = null;
  };

  constructor(host: ExportHost) {
    this.#host = host;
    this.#renderOptions = host.renderOptions;
    host.doc.on("update", this.#forget);
  }

  /** The document purged for sharing, as it is now. */
  #shared(): DocumentSnapshot {
    const purged = this.#purged ?? purgeSnapshot(toSnapshot(this.#host.doc));
    this.#purged = purged;
    return purged;
  }

  /**
   * For tests of the whole program: smaller tiles and limits, so that a
   * small picture is drawn in bands of several tiles. Not for the program.
   */
  useRenderOptions(options: ExportHost["renderOptions"]): void {
    this.#renderOptions = options;
  }

  get state(): ExportState {
    return this.#state;
  }

  get isOpen(): boolean {
    return this.#state.phase !== "closed";
  }

  subscribe(listener: (state: ExportState) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #set(patch: Partial<ExportState>): void {
    this.#state = { ...this.#state, ...patch };
    for (const listener of [...this.#listeners]) {
      try {
        listener(this.#state);
      } catch (error) {
        console.error(error);
      }
    }
  }

  /** Opens the dialog; while one is open, does nothing. */
  open(request: ExportRequest = {}): void {
    if (this.isOpen) return;
    this.#set({ ...CLOSED, phase: "choosing", request });
  }

  /** Closes the dialog; a running export is cancelled, a finished one let go. */
  close(): void {
    this.#abort?.abort();
    this.#abort = null;
    this.#file = null;
    if (this.isOpen) this.#set(CLOSED);
  }

  /** Cancels the running export: back to choosing, nothing written. */
  cancel(): void {
    this.#abort?.abort();
  }

  /** Goes back from a finished file to choosing (the file is let go). */
  back(): void {
    if (this.#state.phase !== "ready") return;
    this.#file = null;
    this.#set({ phase: "choosing", size: null, fileName: null, count: 1 });
  }

  // -------------------------------------------------------------------------
  // What the dialog offers
  // -------------------------------------------------------------------------

  /** The exporters of the current mode, in activation order. */
  exporters(): Registered<ExporterDefinition>[] {
    return this.#host.host.exporters(this.#host.mode());
  }

  #exporter(id: ContributionId): Registered<ExporterDefinition> | undefined {
    const found = this.#host.host.exporter(id);
    return found !== undefined && this.exporters().some((e) => e.id === id)
      ? found
      : undefined;
  }

  /**
   * The paths that have slides, in list order, with their slides, as the
   * document purged for sharing has them.
   */
  routes(): ExportRoute[] {
    const sr = this.#shared();
    const out: ExportRoute[] = [];
    liveRoutes(sr).forEach((id, index) => {
      const steps = routeSteps(sr, id);
      if (steps.length === 0) return;
      out.push({
        id,
        name: sr.routes[id]?.name ?? "",
        number: index + 1,
        slides: steps.map((step, position) => ({
          entry: step.entry,
          position,
          name: slideName(sr, step.stop),
        })),
      });
    });
    return out;
  }

  /** The scopes an exporter offers that the document has now, in the dialog's order. */
  scopes(exporter: ContributionId): ExportScopeKind[] {
    const found = this.#exporter(exporter);
    if (found === undefined) return [];
    const routes = this.routes().length > 0;
    const selected = this.#selected().length > 0;
    return EXPORT_SCOPE_KINDS.filter((kind) => {
      if (!found.definition.scopes.includes(kind)) return false;
      if (kind === "stop" || kind === "route") return routes;
      if (kind === "selection") return selected;
      return true;
    });
  }

  /** The options the dialog shows for an exporter and a scope, in the mode. */
  options(exporter: ContributionId, scope: ExportScopeKind): ExportOption[] {
    const found = this.#exporter(exporter);
    if (found === undefined) return [];
    const mode = this.#host.mode();
    return (found.definition.options ?? []).filter((o) => optionOffered(o, mode, scope));
  }

  /** The selected elements that are there to export. */
  #selected(): ElementId[] {
    const live = this.#host.live;
    return this.#host
      .selection()
      .filter((id) => live.get(id) !== undefined && !live.isGone(id));
  }

  /**
   * The slide the user is at: the one the view shows most of, if it shares
   * more than `AT_SLIDE_OVERLAP` with the view; null when none does.
   */
  slideInView(): { route: RouteId; entry: RouteEntryId } | null {
    const sr = stopsAndRoutesOf(this.#host.doc);
    const view = this.#host.viewport();
    const resolver = this.#host.live;
    let best: { route: RouteId; entry: RouteEntryId; score: number } | null = null;
    for (const route of liveRoutes(sr))
      for (const step of routeSteps(sr, route)) {
        const region = stopRegion(sr, resolver, step.stop);
        if (region === null) continue;
        // As a screen of the view's shape shows it.
        const world = fitToAspect(regionToWorld(resolver, region), view.w / view.h);
        const score = overlap(world, view);
        if (score > AT_SLIDE_OVERLAP && (best === null || score > best.score))
          best = { route, entry: step.entry, score };
      }
    const found = best as { route: RouteId; entry: RouteEntryId } | null;
    return found === null ? null : { route: found.route, entry: found.entry };
  }

  /**
   * What the dialog starts with: the request where it can be had, else the
   * first exporter, its first scope the document has, the slide in view (or
   * the first path's first slide), the options' defaults, and a file name.
   */
  initialChoice(): ExportChoice | null {
    const request = this.#state.request;
    const exporters = this.exporters();
    const exporter =
      (request.exporter !== undefined ? this.#exporter(request.exporter) : undefined) ??
      exporters[0];
    if (exporter === undefined) return null;
    const scopes = this.scopes(exporter.id);
    const scope =
      request.scope !== undefined && scopes.includes(request.scope)
        ? request.scope
        : scopes[0];
    if (scope === undefined) return null;
    const routes = this.routes();
    const asked =
      request.route !== undefined
        ? routes.find((r) => r.id === request.route)
        : undefined;
    const inView = asked === undefined ? this.slideInView() : null;
    const route =
      asked ?? routes.find((r) => r.id === inView?.route) ?? routes[0] ?? null;
    let entry: RouteEntryId | null = route?.slides[0]?.entry ?? null;
    if (route !== null) {
      const wanted =
        asked !== undefined
          ? (route.slides.find((s) => s.entry === request.entry) ??
            route.slides.find((s) => s.position === request.position))
          : inView?.route === route.id
            ? route.slides.find((s) => s.entry === inView.entry)
            : undefined;
      if (wanted !== undefined) entry = wanted.entry;
    }
    const options: { [key: string]: Json } = {};
    for (const option of exporter.definition.options ?? [])
      options[option.key] = option.default;
    const choice = {
      exporter: exporter.id,
      scope,
      route: route?.id ?? null,
      entry,
      options,
      fileName: "",
    };
    return { ...choice, fileName: this.suggestedName(choice) };
  }

  /** The document's title, or "Untitled presentation". */
  #title(): string {
    const title = roots(this.#host.doc).meta.get("title");
    return typeof title === "string" && title.trim() !== ""
      ? title.trim()
      : this.#host.i18n.t("editor:document.untitled");
  }

  /**
   * A file name for a choice: the presentation's title, for a slide with its
   * number and name, for a path with its name, with the exporter's extension.
   */
  suggestedName(choice: Omit<ExportChoice, "fileName">): string {
    const t = (key: Label, values?: MessageValues): string =>
      this.#host.i18n.t(key, values);
    const title = this.#title();
    const route = this.routes().find((r) => r.id === choice.route);
    let base = title;
    if (choice.scope === "stop" && route !== undefined) {
      const slide = route.slides.find((s) => s.entry === choice.entry);
      const number = (slide?.position ?? 0) + 1;
      base =
        slide === undefined || slide.name === ""
          ? t("editor:export.name.slide", { title, number })
          : t("editor:export.name.slideNamed", { title, number, name: slide.name });
    } else if (
      choice.scope === "route" &&
      route !== undefined &&
      route.name.trim() !== ""
    )
      base = t("editor:export.name.route", { title, name: route.name.trim() });
    const exporter = this.#exporter(choice.exporter);
    const name = fileNameOf(base, fileNameOf(t("editor:document.untitled"), "export"));
    return withExtension(name, exporter?.definition.fileType.extensions ?? []);
  }

  // -------------------------------------------------------------------------
  // Running and saving
  // -------------------------------------------------------------------------

  /** The scope of a choice, in the purged snapshot; null when it is not there. */
  #scope(choice: ExportChoice, snapshot: DocumentSnapshot): ExportScope | null {
    switch (choice.scope) {
      case "canvas":
        return { kind: "canvas" };
      case "selection": {
        const ids = this.#selected().filter((id) => Object.hasOwn(snapshot.elements, id));
        return ids.length > 0 ? { kind: "selection", elements: ids } : null;
      }
      case "route":
        return choice.route !== null && routeSteps(snapshot, choice.route).length > 0
          ? { kind: "route", route: choice.route }
          : null;
      case "stop": {
        if (choice.route === null || choice.entry === null) return null;
        // By the visit's id: its place is the one in the purged document.
        const steps = routeSteps(snapshot, choice.route);
        const position = steps.findIndex((step) => step.entry === choice.entry);
        const step = steps[position];
        return step === undefined
          ? null
          : {
              kind: "stop",
              route: choice.route,
              position,
              entry: step.entry,
              stop: step.stop,
            };
      }
    }
  }

  /**
   * Runs the exporter of a choice over the document as it is now, purged
   * for sharing, and then saves the file. Resolves to whether the file was
   * saved. Cancelled (`cancel`, `close`): back to choosing, nothing written.
   */
  async start(choice: ExportChoice): Promise<boolean> {
    if (this.#state.phase !== "choosing") return false;
    const exporter = this.#exporter(choice.exporter);
    if (exporter === undefined || !this.scopes(exporter.id).includes(choice.scope)) {
      this.#set({ problem: { message: EXPORT_MESSAGES.gone } });
      return false;
    }
    const definition = exporter.definition;
    const abort = new AbortController();
    this.#abort = abort;
    const cancellation = signalCancellation(abort.signal);
    this.#lastProgress = -1;
    this.#set({ phase: "running", progress: undefined, problem: null, notices: [] });
    try {
      await this.#host.settled?.(cancellation);
      if (abort.signal.aborted) throw new CancelledError();
    } catch {
      // Cancelled while waiting: nothing was written.
      if (this.#abort === abort) this.#abort = null;
      if (this.isOpen) this.#set({ phase: "choosing", progress: undefined });
      return false;
    }
    const now = toSnapshot(this.#host.doc);
    const input = prepareSnapshotExport(
      this.#host.shown?.(now) ?? now,
      this.#host.assets() ?? { get: () => Promise.resolve(undefined) },
      {},
    );
    const scope = this.#scope(choice, input.snapshot);
    if (scope === null) {
      this.#abort = null;
      this.#set({ phase: "choosing", problem: { message: EXPORT_MESSAGES.gone } });
      return false;
    }
    const mediaType = definition.fileType.mediaTypes[0] ?? "application/octet-stream";
    const collector = new BlobCollector(mediaType);
    // An exporter of several files writes each through `file`.
    const files =
      definition.output === "files"
        ? new FileSet(
            () => mediaType,
            (type) => new BlobCollector(type),
          )
        : null;
    const extensions = definition.fileType.extensions;
    const setName = withoutExtension(
      fileNameOf(choice.fileName, this.suggestedName(choice)),
      extensions,
    );
    const fonts =
      this.#host.fonts ??
      (typeof document !== "undefined" ? pageFonts(document) : undefined);
    const render = this.#host.noRenderer
      ? null
      : exportRender({
          snapshot: input.snapshot,
          host: this.#host.host,
          ...(this.#host.images ? { images: this.#host.images } : {}),
          ...(fonts !== undefined ? { fonts } : {}),
          // The presentation's own fonts, from what the export may read (docs/adr/0058).
          assetBytes: async (asset) => {
            const content = await input.assets.get(asset as AssetId);
            return content === undefined
              ? undefined
              : new Uint8Array(await content.arrayBuffer());
          },
          t: (label, values) => this.#host.i18n.t(label, values),
          cancellation,
          ...this.#renderOptions,
        });
    let notices: readonly Notice[];
    try {
      const result = await definition.write(
        {
          ...input,
          scope,
          options: exportOptionValues(
            definition,
            choice.options,
            this.#host.mode(),
            choice.scope,
          ),
          name: setName,
        },
        {
          write: async (chunk) => {
            if (abort.signal.aborted) throw new CancelledError();
            if (files !== null)
              throw new Error("An export of several files writes each through file()");
            collector.add(chunk);
          },
          writeBlob: async (blob) => {
            if (abort.signal.aborted) throw new CancelledError();
            if (files !== null)
              throw new Error("An export of several files writes each through file()");
            if (!(blob instanceof Blob)) throw new TypeError("writeBlob takes a Blob");
            collector.add(blob);
          },
          ...(files !== null
            ? {
                file: (name: string) => {
                  if (abort.signal.aborted) throw new CancelledError();
                  const file = files.add(name);
                  return {
                    write: async (chunk: Uint8Array) => {
                      if (abort.signal.aborted) throw new CancelledError();
                      file.write(chunk);
                    },
                    writeBlob: async (blob: Blob) => {
                      if (abort.signal.aborted) throw new CancelledError();
                      if (!(blob instanceof Blob))
                        throw new TypeError("writeBlob takes a Blob");
                      file.writeBlob(blob);
                    },
                  };
                },
              }
            : {}),
        },
        {
          cancellation,
          progress: (fraction) => this.#progress(fraction),
          ...(fonts !== undefined ? { fonts } : {}),
          ...(render !== null
            ? {
                render: render.render,
                renderBands: render.renderBands,
                limits: render.limits,
                renderSvg: render.renderSvg,
              }
            : {}),
        },
      );
      if (abort.signal.aborted) throw new CancelledError();
      notices = Array.isArray(result?.notices) ? result.notices : [];
    } catch (error) {
      render?.dispose();
      if (this.#abort === abort) this.#abort = null;
      if (abort.signal.aborted || error instanceof CancelledError) {
        // Cancelled: nothing was saved; back to the choice (unless closed).
        if (this.isOpen) this.#set({ phase: "choosing", progress: undefined });
        return false;
      }
      console.error(error);
      if (this.isOpen)
        this.#set({
          phase: "choosing",
          progress: undefined,
          problem: { message: EXPORT_MESSAGES.failed },
        });
      return false;
    }
    render?.dispose();
    if (this.#abort === abort) this.#abort = null;
    if (!this.isOpen) return false;
    const set = files?.files().filter((file) => file.size > 0) ?? [];
    if (set.length > 1) {
      this.#file = { blob: null, set, name: setName, exporter };
      this.#set({
        phase: "ready",
        progress: 1,
        size: set.reduce((sum, file) => sum + file.size, 0),
        fileName: setName,
        count: set.length,
        notices,
      });
      if (definition.sizeBeforeSave === true) return false;
      return this.save();
    }
    const only = set[0];
    if (only !== undefined) {
      // One file of a set: saved as that file, under its own name.
      this.#file = { blob: only.blob, name: only.name, exporter };
      this.#set({
        phase: "ready",
        progress: 1,
        size: only.size,
        fileName: only.name,
        count: 1,
        notices,
      });
      if (definition.sizeBeforeSave === true) return false;
      return this.save();
    }
    if (collector.size === 0) {
      // The exporter's own word on why, where it gave one.
      const why = notices[0];
      this.#set({
        phase: "choosing",
        problem:
          why !== undefined
            ? { message: why.message, ...(why.values ? { values: why.values } : {}) }
            : { message: EXPORT_MESSAGES.empty },
      });
      return false;
    }
    const name = withExtension(
      fileNameOf(choice.fileName, this.suggestedName(choice)),
      definition.fileType.extensions,
    );
    this.#file = { blob: collector.blob(), name, exporter };
    this.#set({
      phase: "ready",
      progress: 1,
      size: collector.size,
      fileName: name,
      count: 1,
      notices,
    });
    // Its size first, where the format asks for that: the file waits for Save.
    if (definition.sizeBeforeSave === true) return false;
    return this.save();
  }

  #progress(fraction: number | undefined): void {
    if (this.#state.phase !== "running") return;
    const value =
      fraction === undefined || !Number.isFinite(fraction)
        ? undefined
        : Math.min(1, Math.max(0, fraction));
    // A change of a hundredth or more, or between known and unknown.
    const key = value === undefined ? -2 : Math.floor(value * 100);
    if (key === this.#lastProgress) return;
    this.#lastProgress = key;
    this.#set({ progress: value });
  }

  /**
   * Saves the finished file: asks where (the browser's save dialog, or a
   * download), then writes it whole. Resolves to whether it was written.
   * Not chosen (the user cancelled the save dialog, or the browser allows it
   * only right after a click): the file waits for Save.
   */
  async save(): Promise<boolean> {
    const file = this.#file;
    if (file === null || this.#state.phase !== "ready") return false;
    const definition = file.exporter.definition;
    const pick: ExportTargetPicker = this.#host.pickTarget ?? pickFileToSave;
    // A set of several files: into a new folder where the browser has a
    // folder dialog, else as one ZIP file.
    let blob = file.blob;
    let saveAs = file.name;
    let typeLabel = this.#host.i18n.t(definition.fileType.label);
    let type: SaveFileType = {
      mediaType: definition.fileType.mediaTypes[0] ?? "application/octet-stream",
      extensions: definition.fileType.extensions,
    };
    if (file.set !== undefined) {
      const folders =
        this.#host.pickFolder === undefined
          ? browserFolderPicker()
          : (this.#host.pickFolder ?? undefined);
      if (folders !== undefined) return this.#saveToFolder(file, file.set, folders);
      try {
        blob = zipFiles(await withCrc(file.set));
      } catch (error) {
        if (!(error instanceof ZipTooLargeError)) console.error(error);
        this.#set({
          problem: {
            message:
              error instanceof ZipTooLargeError
                ? EXPORT_MESSAGES.zipTooLarge
                : EXPORT_MESSAGES.failed,
          },
        });
        return false;
      }
      saveAs = `${file.name}.zip`;
      typeLabel = this.#host.i18n.t("editor:export.fileType.zip");
      type = { mediaType: "application/zip", extensions: ["zip"] };
    }
    if (blob === null) return false;
    this.#set({ phase: "saving", problem: null });
    let target: FileTarget | null;
    try {
      target = await pick(saveAs, typeLabel, type);
    } catch (error) {
      // Most often: the browser allows its save dialog only right after a
      // click, and the export took longer. The click on Save asks again.
      const name = (error as { name?: unknown } | null)?.name;
      if (name !== "NotAllowedError" && name !== "SecurityError") console.error(error);
      if (this.#file === file) this.#set({ phase: "ready" });
      return false;
    }
    if (this.#file !== file) return false;
    if (target === null) {
      this.#set({ phase: "ready" });
      return false;
    }
    try {
      if (target.requestWrite !== undefined && !(await target.requestWrite()))
        throw new Error("Permission to write the file was refused");
      if (target.writeBlob !== undefined) await target.writeBlob(blob);
      else await target.write(new Uint8Array(await blob.arrayBuffer()));
    } catch (error) {
      console.error(error);
      if (this.#file === file)
        this.#set({
          phase: "ready",
          problem: { message: EXPORT_MESSAGES.saveFailed, values: { name: target.name } },
        });
      return false;
    }
    const notices = this.#state.notices;
    this.#file = null;
    this.#set(CLOSED);
    const first = notices[0];
    if (first !== undefined) this.#host.notify(first.message, first.values);
    else this.#host.notify(EXPORT_MESSAGES.saved, { name: target.name });
    return true;
  }

  /** Saves a set of files into a new folder in the one the user chooses. */
  async #saveToFolder(
    file: FinishedExport,
    set: readonly CollectedFile[],
    pick: FolderPicker,
  ): Promise<boolean> {
    this.#set({ phase: "saving", problem: null });
    let folder;
    try {
      folder = await pick();
    } catch (error) {
      // As for the save dialog: the click on Save asks again.
      const name = (error as { name?: unknown } | null)?.name;
      if (name !== "NotAllowedError" && name !== "SecurityError") console.error(error);
      if (this.#file === file) this.#set({ phase: "ready" });
      return false;
    }
    if (this.#file !== file) return false;
    if (folder === null) {
      this.#set({ phase: "ready" });
      return false;
    }
    let made: string;
    try {
      made = await writeToFolder(folder, file.name, set);
    } catch (error) {
      console.error(error);
      if (this.#file === file)
        this.#set({
          phase: "ready",
          problem: { message: EXPORT_MESSAGES.saveFailed, values: { name: file.name } },
        });
      return false;
    }
    const notices = this.#state.notices;
    this.#file = null;
    this.#set(CLOSED);
    const first = notices[0];
    if (first !== undefined) this.#host.notify(first.message, first.values);
    else
      this.#host.notify(EXPORT_MESSAGES.savedFolder, { count: set.length, name: made });
    return true;
  }

  dispose(): void {
    this.close();
    this.#host.doc.off("update", this.#forget);
    this.#listeners.clear();
  }
}

/**
 * A file size in words: bytes below 1 kB, else kB below 1 MB, else MB (the
 * decimal units, 1 kB = 1000 bytes), with at most one decimal.
 */
export function sizeText(bytes: number, i18n: Pick<I18n, "t" | "formatNumber">): string {
  const one = { maximumFractionDigits: 1 };
  if (bytes < 1000)
    return i18n.t("editor:export.size.bytes", { size: i18n.formatNumber(bytes) });
  if (bytes < 1_000_000)
    return i18n.t("editor:export.size.kb", {
      size: i18n.formatNumber(bytes / 1000, one),
    });
  return i18n.t("editor:export.size.mb", {
    size: i18n.formatNumber(bytes / 1_000_000, one),
  });
}
