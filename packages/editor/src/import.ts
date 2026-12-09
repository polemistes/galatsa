// SPDX-License-Identifier: GPL-3.0-or-later

// Importing files into the open document (docs/adr/0005 section 6.1, and
// docs/adr/0012-images-and-assets.md): files that are dropped on the canvas,
// pasted from the system clipboard, or picked. Each file goes to the importer
// whose file types take its media type or name extension, or, when none does,
// to the first whose `sniff` recognises its first bytes. Importers return
// fragments; all of one import are pasted with one command, so dropping ten
// images is one undo step. The asset store the importers put bytes into also
// makes the reduced versions of images (assets.ts).

import type { AssetId, Fragment, Json, Point } from "@galatsa/core";
import type {
  AssetStore,
  Cancellation,
  ContributionId,
  EditorHost,
  ImportAddition,
  ImportAdditionArgs,
  ImporterDefinition,
  ImportResult,
  ImportSource,
  Mode,
  Notice,
  Registered,
} from "@galatsa/extension-api/editing";
import { fragmentBounds } from "./clipboard.ts";

/**
 * A file to import, as the browser gives it: a `File`, or a Blob with a
 * name. Its media type (`type`) may be empty.
 */
export type ImportFile = Blob & { readonly name: string };

/** How many bytes `sniff` gets. */
export const SNIFF_BYTES = 4096;
/** The most files one import takes; more are left out with a notice. */
export const MAX_IMPORT_FILES = 100;
/** How many bytes `chunks()` gives at a time (4 MiB, as the store reads). */
export const IMPORT_CHUNK_BYTES = 4 * 1024 * 1024;
/** Files after the first are placed this many screen pixels down and right of the one before. */
export const IMPORT_CASCADE = 24;

/**
 * An import source over a file. Nothing is read until an importer asks: the
 * whole file at most once (`bytes()`), a piece at a time (`chunks()`), or
 * not at all (`blob()`, which an importer that only stores the file hands
 * on). There is no limit on a file's size (docs/adr/0006-storage.md, section
 * 4.4); reading one whole that does not fit in memory rejects with a
 * RangeError, which the import reports.
 */
export function importSource(file: ImportFile): ImportSource & {
  head(): Promise<Uint8Array>;
} {
  let bytes: Promise<Uint8Array> | null = null;
  const all = (): Promise<Uint8Array> =>
    (bytes ??= file.arrayBuffer().then((b) => new Uint8Array(b)));
  return {
    name: file.name,
    mediaType: file.type === "" ? undefined : file.type,
    size: file.size,
    bytes: all,
    async *chunks() {
      for (let at = 0; at < file.size; at += IMPORT_CHUNK_BYTES)
        yield new Uint8Array(
          await file
            .slice(at, Math.min(file.size, at + IMPORT_CHUNK_BYTES))
            .arrayBuffer(),
        );
    },
    blob: () => file,
    // The first bytes alone.
    head: async () =>
      bytes === null
        ? new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer())
        : (await all()).subarray(0, SNIFF_BYTES),
  };
}

/**
 * True for an error that says memory ran out: an allocation that failed
 * (`RangeError`, "Array buffer allocation failed"), or a browser that would
 * not read a file that large into memory ("NotReadableError" in Firefox and
 * Chromium for a Blob too large to read, from memory).
 */
export function isOutOfMemory(error: unknown): boolean {
  if (error instanceof RangeError) return true;
  const name = (error as { name?: unknown } | null)?.name;
  return name === "NotReadableError" && /memory|large|size/i.test(String(error));
}

/**
 * The importer for a file: the first whose file types take its media type or
 * name extension, else the first whose `sniff` recognises its first bytes.
 */
export async function chooseImporter(
  host: EditorHost,
  source: {
    readonly name: string;
    readonly mediaType?: string | undefined;
    head(): Promise<Uint8Array>;
  },
  mode: Mode,
): Promise<Registered<ImporterDefinition> | null> {
  const byType = host.importersFor(
    { name: source.name, mediaType: source.mediaType },
    mode,
  );
  if (byType.length > 0) return byType[0]!;
  const head = await source.head();
  for (const importer of host.importers(mode)) {
    try {
      if (importer.definition.sniff?.(head)) return importer;
    } catch {
      // A sniff that throws does not recognise the file.
    }
  }
  return null;
}

/** A fragment and where its roots go: moved by (dx, dy). */
export interface PlacedFragment {
  readonly fragment: Fragment;
  readonly dx: number;
  readonly dy: number;
}

/**
 * Where the fragments of one import go: each centred on `at` (root space),
 * the second and later ones moved down and right by `step` world units each.
 */
export function placeFragments(
  fragments: readonly Fragment[],
  at: Point,
  step: number,
): PlacedFragment[] {
  return fragments.map((fragment, i) => {
    const b = fragmentBounds(fragment);
    const cx = b === null ? 0 : b.x + b.w / 2;
    const cy = b === null ? 0 : b.y + b.h / 2;
    return { fragment, dx: at.x - cx + i * step, dy: at.y - cy + i * step };
  });
}

/**
 * One fragment of several placed ones, so they paste as one undo step: their
 * roots moved by their offsets, in order. Only for fragments without stops,
 * routes or fallback views (whose rectangles would need moving too); null if
 * any has them.
 */
export function mergeFragments(placed: readonly PlacedFragment[]): Fragment | null {
  const out: Fragment = {
    elements: {},
    roots: [],
    stops: {},
    routes: {},
    fallbackViews: {},
    assets: {},
  };
  for (const { fragment, dx, dy } of placed) {
    if (
      Object.keys(fragment.stops).length > 0 ||
      Object.keys(fragment.routes).length > 0 ||
      Object.keys(fragment.fallbackViews).length > 0
    )
      return null;
    for (const [id, element] of Object.entries(fragment.elements)) {
      if (Object.hasOwn(out.elements, id)) return null;
      out.elements[id] = element;
    }
    for (const root of fragment.roots) {
      const element = out.elements[root];
      if (element === undefined) continue;
      out.elements[root] = {
        ...element,
        pos: { ...element.pos, x: element.pos.x + dx, y: element.pos.y + dy },
      };
      out.roots.push(root);
    }
    Object.assign(out.assets, fragment.assets);
  }
  return out;
}

/** What one import did. */
export interface ImportReport {
  /** Fragments with something in them, in the order the files came. */
  readonly results: ImportResult[];
  /** Notices of the importers, and for files no importer takes. */
  readonly notices: Notice[];
  /**
   * What the files add that is not content (since 1.34, a font), in the
   * order the files came: run after the fragments are pasted.
   */
  readonly additions: ImportAddition[];
}

/** Notice keys of the editor's own (namespace "editor"). */
export const IMPORT_NOTICES = {
  unsupported: "editor:import.unsupported",
  failed: "editor:import.failed",
  workFailed: "editor:import.workFailed",
  tooMany: "editor:import.tooMany",
  outOfMemory: "editor:import.outOfMemory",
  storeFull: "editor:import.storeFull",
} as const;

/**
 * Runs the importers over files, one after another. Never throws. With
 * `isStored`, a file whose content the store did not take (it is full) is
 * named in a notice: it is kept in memory until there is room.
 */
export async function readFiles(
  host: EditorHost,
  files: readonly ImportFile[],
  mode: Mode,
  context: Parameters<ImporterDefinition["read"]>[1],
  isStored?: (id: AssetId) => boolean,
): Promise<ImportReport> {
  const results: ImportResult[] = [];
  const notices: Notice[] = [];
  const additions: ImportAddition[] = [];
  const taken = Math.min(files.length, MAX_IMPORT_FILES);
  let index = 0;
  // Each file's progress is its share of the whole import.
  const fileContext = {
    ...context,
    progress: (fraction: number | undefined) =>
      context.progress(
        fraction === undefined && taken === 1
          ? undefined
          : (index + Math.min(1, Math.max(0, fraction ?? 0))) / taken,
      ),
  };
  if (files.length > MAX_IMPORT_FILES)
    notices.push({
      message: IMPORT_NOTICES.tooMany,
      values: { count: MAX_IMPORT_FILES },
    });
  for (const [i, file] of files.slice(0, MAX_IMPORT_FILES).entries()) {
    index = i;
    if (context.cancellation.cancelled) break;
    const source = importSource(file);
    // What this file put into the store, to tell whether the store took it.
    const put: AssetId[] = [];
    const assets: AssetStore = {
      put: async (content, facts) => {
        const result = await context.assets.put(content, facts);
        put.push(result.id);
        return result;
      },
      get: (id) => context.assets.get(id),
    };
    try {
      const importer = await chooseImporter(host, source, mode);
      if (importer === null) {
        notices.push({
          message: IMPORT_NOTICES.unsupported,
          values: { name: file.name },
        });
        continue;
      }
      const result = await importer.definition.read(source, { ...fileContext, assets });
      if (context.cancellation.cancelled) break;
      notices.push(...result.notices);
      if (isStored !== undefined && put.some((id) => !isStored(id)))
        notices.push({ message: IMPORT_NOTICES.storeFull, values: { name: file.name } });
      if (result.fragment.roots.length > 0) results.push(result);
      additions.push(...(result.additions ?? []));
    } catch (error) {
      if (context.cancellation.cancelled) break;
      console.error(error);
      notices.push({
        message: isOutOfMemory(error)
          ? IMPORT_NOTICES.outOfMemory
          : IMPORT_NOTICES.failed,
        values: { name: file.name },
      });
    }
  }
  return { results, notices, additions };
}

/**
 * The commands additions are run by, each once with `{ items }`: the items
 * given for it, in order (`ImportResult.additions`).
 */
export function additionRuns(
  additions: readonly ImportAddition[],
): { readonly command: ContributionId; readonly args: ImportAdditionArgs }[] {
  const items = new Map<ContributionId, Json[]>();
  for (const addition of additions) {
    let list = items.get(addition.command);
    if (list === undefined) items.set(addition.command, (list = []));
    list.push(addition.item);
  }
  return [...items].map(([command, list]) => ({ command, args: { items: list } }));
}

/** One line of an import's report: a notice, and how many times it was given. */
export interface ReportLine {
  readonly message: string;
  readonly values?: Notice["values"];
  readonly count: number;
}

/**
 * The lines of an import's report: the notices in the order they came, each
 * given once, with how many times it was given (the same thing left out of
 * fifty shapes is one line).
 */
export function reportLines(notices: readonly Notice[]): ReportLine[] {
  const lines = new Map<string, { notice: Notice; count: number }>();
  for (const notice of notices) {
    const key = JSON.stringify([notice.message, notice.values ?? null]);
    const line = lines.get(key);
    if (line !== undefined) line.count++;
    else lines.set(key, { notice, count: 1 });
  }
  return [...lines.values()].map(({ notice, count }) => ({
    message: notice.message,
    ...(notice.values !== undefined ? { values: notice.values } : {}),
    count,
  }));
}

/** An import that runs: its cancellation and progress for the importers. */
export interface ImportRun {
  readonly cancellation: Cancellation;
  progress(fraction: number | undefined): void;
  /** Called once when it has ended, however it ended. */
  finish(): void;
}

/** How far the import that was started last has come: a fraction, or undefined when unknown. */
export interface ImportProgress {
  readonly fraction: number | undefined;
}

/**
 * The imports that run, and the report of the last one
 * (docs/adr/0054-import-svg-and-pdf.md): the editor shows the progress of
 * the one started last and a way to cancel them, and the report when one
 * gave more than one notice. `changed` is called when either changes; it is
 * not called for progress smaller than a percent.
 */
export class ImportRuns {
  readonly #changed: () => void;
  readonly #runs: { fraction: number | undefined; cancel: () => void }[] = [];
  #report: readonly ReportLine[] | null = null;

  constructor(changed: () => void) {
    this.#changed = changed;
  }

  get running(): boolean {
    return this.#runs.length > 0;
  }

  get progress(): ImportProgress | null {
    const last = this.#runs[this.#runs.length - 1];
    return last === undefined ? null : { fraction: last.fraction };
  }

  begin(): ImportRun {
    const listeners = new Set<() => void>();
    let cancelled = false;
    const state = {
      fraction: undefined as number | undefined,
      cancel: () => {
        if (cancelled) return;
        cancelled = true;
        for (const listener of [...listeners]) {
          try {
            listener();
          } catch (error) {
            console.error(error);
          }
        }
        listeners.clear();
      },
    };
    this.#runs.push(state);
    this.#changed();
    let finished = false;
    return {
      cancellation: {
        get cancelled() {
          return cancelled;
        },
        onCancel(listener) {
          if (cancelled) {
            listener();
            return () => {};
          }
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
      progress: (fraction) => {
        const next =
          fraction === undefined || !Number.isFinite(fraction)
            ? undefined
            : Math.min(1, Math.max(0, fraction));
        const before = state.fraction;
        state.fraction = next;
        if (
          (before === undefined) !== (next === undefined) ||
          (before !== undefined && next !== undefined && Math.abs(next - before) >= 0.01)
        )
          this.#changed();
        else state.fraction = before;
      },
      finish: () => {
        if (finished) return;
        finished = true;
        listeners.clear();
        const at = this.#runs.indexOf(state);
        if (at >= 0) this.#runs.splice(at, 1);
        this.#changed();
      },
    };
  }

  /** Cancels every import that runs. */
  cancel(): void {
    for (const run of [...this.#runs]) run.cancel();
  }

  /** The report of the last import that gave more than one notice, until dismissed. */
  get report(): readonly ReportLine[] | null {
    return this.#report;
  }

  showReport(notices: readonly Notice[]): void {
    this.#report = reportLines(notices);
    this.#changed();
  }

  dismissReport(): void {
    if (this.#report === null) return;
    this.#report = null;
    this.#changed();
  }
}
