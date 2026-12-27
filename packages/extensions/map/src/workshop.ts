// SPDX-License-Identifier: GPL-3.0-or-later

// What makes maps, kept for the page (docs/adr/0074-inserting-a-map.md): the
// worker that makes cuts and finds places (make/client.ts), and what draws
// drafts and moves about in the world in the page itself (make/page.ts),
// loaded when a map is first made or changed.
//
// Cuts are kept on a shelf while they are made and for a while after: the tool
// that chooses a view has one made as soon as the user stops at it, and when
// they are done the document's own (derive.ts) is taken from there.

import { readCut } from "./cut.ts";
import { draftOf, keepDraft } from "./drafts.ts";
import { CutMaker, type MadeCut } from "./make/client.ts";
import type { CutRequest } from "./make/cut.ts";
import type { Drafter } from "./make/draft.ts";
import type { MapView } from "./model.ts";

export type PageKit = typeof import("./make/page.ts") & { readonly drafter: Drafter };
export type Maker = Pick<
  CutMaker,
  | "make"
  | "relief"
  | "bands"
  | "search"
  | "area"
  | "planFiner"
  | "fetchFiner"
  | "forgetFetched"
  | "lines"
>;

let maker: Maker | null = null;
let loading: Promise<PageKit> | null = null;
let loaded: PageKit | null = null;
let read: ((file: URL) => Promise<Uint8Array>) | null = null;

/** The worker, started with the first map. */
export function mapMaker(): Maker {
  maker ??= new CutMaker();
  return maker;
}

/** What the page needs to draw and move maps; asked for again where it could not be loaded. */
export function pageKit(): Promise<PageKit> {
  loading ??= import("./make/page.ts").then(async (kit) => {
    const drafter = await kit.Drafter.load(read ?? kit.readFile);
    loaded = { ...kit, drafter };
    return loaded;
  });
  const asked = loading;
  asked.catch(() => {
    if (loading === asked) loading = null;
  });
  return asked;
}

/** The same where it is loaded already; null, and it is loaded, where it is not. */
export function readyKit(): PageKit | null {
  if (loaded === null) pageKit().catch(() => {});
  return loaded;
}

/** For tests: another maker, and another way to read the data files. */
export function equip(tools: {
  readonly maker?: Maker | null;
  readonly read?: (file: URL) => Promise<Uint8Array>;
}): void {
  if (tools.maker !== undefined) maker = tools.maker;
  if (tools.read !== undefined) read = tools.read;
  shelf.clear();
}

/**
 * Sees to it that there is a draft of a view, unless there is one. At once
 * where the kit is loaded, else when it is, and `drawAgain` is called.
 */
export function ensureDraft(
  view: MapView,
  aspect: number,
  options: { readonly beside: boolean; drawAgain?(): void },
): void {
  if (draftOf(view.id) !== undefined) return;
  const draft = ({ drafter }: PageKit): void => {
    const cut = drafter.draft(view, aspect);
    if (cut !== null) keepDraft(view.id, { cut, beside: options.beside });
  };
  const kit = readyKit();
  if (kit !== null) draft(kit);
  else if (options.drawAgain !== undefined)
    pageKit().then(
      (late) => {
        draft(late);
        options.drawAgain?.();
      },
      () => {
        // Without it the map is a sea until its data is there.
      },
    );
}

/** Views up to this many radii wide are made of finer data than 1:50m (make/world.ts). */
export const FINEST_WIDTH = 1;

/**
 * Makes a draft of 1:50m in the worker, for a view whose own data takes longer:
 * a second or two for a continent, or the first time any is read. True where
 * there is one, and the map should be drawn again.
 */
export async function betterDraft(
  request: CutRequest & { readonly view: MapView },
  signal: AbortSignal,
): Promise<boolean> {
  const { view } = request;
  if (view.width > FINEST_WIDTH || isShelved(request)) return false;
  const { bytes } = await mapMaker().make({ ...request, level: "50m" }, signal);
  const cut = await readCut(bytes);
  if (signal.aborted || cut === null) return false;
  keepDraft(view.id, { cut, beside: draftOf(view.id)?.beside ?? false });
  return true;
}

// ---------------------------------------------------------------------------
// The shelf
// ---------------------------------------------------------------------------

interface Shelved {
  readonly cut: Promise<MadeCut>;
  readonly stop: AbortController;
}

/** How many cuts are kept: a few megabytes each at the most. */
const SHELVED = 4;
const shelf = new Map<string, Shelved>();

function nameOf({
  view,
  aspect,
  languages,
  level,
  fetching,
}: CutRequest & { view: MapView }) {
  const how = [level ?? "", fetching ?? ""];
  return [view.id, aspect.toPrecision(6), ...how, ...languages].join(" ");
}

/** Whether a view's cut is made, or being made. */
export function isShelved(request: CutRequest & { readonly view: MapView }): boolean {
  return shelf.get(nameOf(request))?.stop.signal.aborted === false;
}

/**
 * A view's cut: the one that is made already or being made, or a new one. When
 * `signal` says stop it is given up, whoever asked for it first.
 */
export function shelvedCut(
  request: CutRequest & { readonly view: MapView },
  signal: AbortSignal,
): Promise<MadeCut> {
  const name = nameOf(request);
  let shelved = shelf.get(name);
  if (shelved === undefined || shelved.stop.signal.aborted) {
    const stop = new AbortController();
    const made: Shelved = { cut: mapMaker().make(request, stop.signal), stop };
    shelved = made;
    made.cut.catch(() => {
      if (shelf.get(name) === made) shelf.delete(name);
    });
  }
  // The last asked for is let go of last.
  shelf.delete(name);
  shelf.set(name, shelved);
  for (const oldest of shelf.keys()) {
    if (shelf.size <= SHELVED) break;
    shelf.delete(oldest);
  }
  const { stop, cut } = shelved;
  if (signal.aborted) stop.abort();
  else signal.addEventListener("abort", () => stop.abort(), { once: true });
  return cut;
}
