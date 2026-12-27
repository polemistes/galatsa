// SPDX-License-Identifier: GPL-3.0-or-later

// What commands use to create and change elements, with the extensions' rules
// applied: data checked by the type's own reader, references kept in `refs`,
// layouts upgraded before an edit, content edits refused for placeholders, and
// scaling that keeps proportions and does not resize what may not be resized.
// See docs/adr/0005-extension-interface.md, sections 3 and 3.7.

import {
  FRAME_TYPE,
  InvalidDocumentError,
  LINK_SLOT,
  Problems,
  Resolver,
  envelopeField,
  keysBetween,
  newId,
  readElement,
  readLink,
  type DataValue,
  type Element,
  type ElementData,
  type ElementId,
  type Json,
  type Link,
  type Point,
  type Rect,
  type Size,
} from "@galatsa/core";
import {
  ORIGIN,
  addElement,
  dataMap,
  edit,
  moveElement,
  pasteFragment,
  resizeElement,
  roots,
  setData,
  setExt,
  setRefs,
  setTypeVersion,
  valueFromY,
  yLookup,
  type NewElement,
  type OpOptions,
} from "@galatsa/core/ydoc";
import * as Y from "yjs";
import type { CommandContext } from "./command.ts";
import {
  settingValue,
  typeSettings,
  type AnyElementView,
  type DocumentSettings,
  type ElementBox,
} from "./element-type.ts";
import type {
  ElementCapabilities,
  ElementHandles,
  FitCause,
  FittedSize,
  LinesOn,
  LinesUse,
  PartPicking,
  RegisteredElementType,
} from "./element-editing.ts";
import { BACKGROUND_SLOT } from "./fill.ts";
import type { ElementFacts } from "./host.ts";
import type { ElementPreview } from "./services.ts";

/** Problems the type's reader reports for `data`, as "path: problem" lines. */
export function dataProblems(
  view: AnyElementView,
  data: ElementData,
  typeVersion: number = view.typeVersion,
): string[] {
  const problems: string[] = [];
  try {
    view.read(data, typeVersion, (path, problem) => problems.push(`${path}: ${problem}`));
  } catch (error) {
    problems.push(`read threw: ${String(error)}`);
  }
  return problems;
}

function referencesOf(
  type: RegisteredElementType,
  data: ElementData,
): string[] | undefined {
  const references = type.editing?.references;
  if (references === undefined) return undefined;
  return [
    ...references.call(
      type.editing,
      type.view.read(data, type.view.typeVersion, () => {}),
    ),
  ];
}

/** An element's type and data layout version, read from the document. */
export function elementFacts(
  ctx: Pick<CommandContext, "doc">,
  id: ElementId,
): ElementFacts {
  const map = roots(ctx.doc).elements.get(id);
  if (!(map instanceof Y.Map)) throw new Error(`No element ${id}`);
  const type = envelopeField.type(map.get("type"));
  if (type === null) throw new Error(`Element ${id} has no valid type`);
  return {
    type,
    typeVersion: envelopeField.typeVersion(map.get("typeVersion"), new Problems(0)),
  };
}

/**
 * Whether an element is used as a background (docs/adr/0021): its `ext` slot
 * `core.background` is true. The editor's pointer passes over it, as over
 * empty canvas: it cannot be selected with a click or a band.
 */
export function isBackground(ctx: Pick<CommandContext, "doc">, id: ElementId): boolean {
  const map = roots(ctx.doc).elements.get(id);
  if (!(map instanceof Y.Map)) return false;
  const ext: unknown = map.get("ext");
  const value =
    ext instanceof Y.Map
      ? (ext.get(BACKGROUND_SLOT) as unknown)
      : ext !== null && typeof ext === "object"
        ? (ext as Record<string, unknown>)[BACKGROUND_SLOT]
        : undefined;
  return value === true;
}

/**
 * The link of a whole element (docs/adr/0057): its `ext` slot `core.link`,
 * read as core reads links; null where it has none, or none that is a link.
 */
export function elementLink(
  ctx: Pick<CommandContext, "doc">,
  id: ElementId,
): Link | null {
  const map = roots(ctx.doc).elements.get(id);
  if (!(map instanceof Y.Map)) return null;
  const ext: unknown = map.get("ext");
  if (!(ext instanceof Y.Map)) return null;
  const value: unknown = ext.get(LINK_SLOT);
  return readLink(value instanceof Y.AbstractType ? null : value);
}

/** The stops an element's own link (`core.link`) refers to, for its `refs`. */
function linkRefs(ctx: Pick<CommandContext, "doc">, id: ElementId): string[] {
  const link = elementLink(ctx, id);
  return link !== null && "stop" in link ? [link.stop] : [];
}

/**
 * Makes a whole element a link (docs/adr/0057), or no link with null: its
 * `ext` slot `core.link`, with the stop it goes to in `refs` beside what
 * the type's data refers to, so a copy that takes the stop along links to
 * the copy of it. Refused for an element of a type that is not loaded, as a
 * content edit is, and for a frame or a group.
 */
export function setElementLink(
  ctx: CommandContext,
  id: ElementId,
  link: Link | null,
): void {
  const facts = elementFacts(ctx, id);
  const type = ctx.extensions.elementType(facts.type);
  if (type === undefined) throw new Error(`Element ${id} has no loaded type`);
  const value: Link | null =
    link === null ? null : "url" in link ? { url: link.url } : { stop: link.stop };
  if (value !== null && readLink(value) === null) throw new Error("Not a link");
  const own = referencesOf(type, readData(ctx, id));
  const before = linkRefs(ctx, id);
  edit(ctx.doc, () => {
    setExt(ctx.doc, id, LINK_SLOT, value);
    const refs = new Set(own ?? currentRefs(ctx, id));
    if (own === undefined) for (const ref of before) refs.delete(ref);
    if (value !== null && "stop" in value) refs.add(value.stop);
    setRefs(ctx.doc, id, [...refs]);
  });
}

/** The ids in an element's `refs` now. */
function currentRefs(ctx: Pick<CommandContext, "doc">, id: ElementId): string[] {
  const refs: unknown = roots(ctx.doc).elements.get(id)?.get("refs");
  return refs instanceof Y.Map ? [...(refs as Y.Map<unknown>).keys()] : [];
}

/** What the user may do to an element of the document. */
export function capabilitiesOf(
  ctx: Pick<CommandContext, "doc" | "extensions">,
  id: ElementId,
): ElementCapabilities {
  return ctx.extensions.capabilities(elementFacts(ctx, id));
}

/**
 * Since 1.38. The handles of an element's own (`ElementTypeEditing.handles`,
 * docs/adr/0063), for a box of size `box`, or null: none, its type is not
 * loaded or older than it, or its content may not be edited. Since 2.9 with how
 * high what the camera shows is (`ElementBox.viewHeight`).
 */
export function elementHandles(
  env: Pick<CommandContext, "doc" | "extensions">,
  id: ElementId,
  box: Omit<ElementBox, "id">,
): ElementHandles | null {
  try {
    const facts = elementFacts(env, id);
    const type = env.extensions.elementType(facts.type);
    const handles = type?.editing?.handles;
    if (type === undefined || handles === undefined) return null;
    if (facts.typeVersion > type.view.typeVersion) return null;
    if (!env.extensions.capabilities(facts).editContent) return null;
    const model = type.view.read(
      readData(env, id),
      facts.typeVersion,
      () => {},
      typeSettings(type.view, documentSettings(env)),
    );
    const { w, h, viewHeight } = box;
    return handles.call(type.editing, model, {
      id,
      w,
      h,
      ...(viewHeight === undefined ? {} : { viewHeight }),
    });
  } catch {
    return null;
  }
}

/** An element's data in its JSON form. */
export function readData(ctx: Pick<CommandContext, "doc">, id: ElementId): ElementData {
  const out: ElementData = {};
  for (const [key, value] of dataMap(ctx.doc, id).entries()) {
    Object.defineProperty(out, key, {
      value: valueFromY(value),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out;
}

/**
 * The document's settings as an element type's `read` takes them
 * (docs/adr/0023): read live, so a reader always sees the document now.
 */
export function documentSettings(ctx: Pick<CommandContext, "doc">): DocumentSettings {
  const settings = roots(ctx.doc).settings;
  return (key) => settingValue(settings.get(key));
}

/**
 * Fits an element to how it looks now, with its type's `fitSize`
 * (docs/adr/0023): after a paste into a document whose settings it reads, or
 * a change of those settings; since 1.20 also after a resize, and with the
 * data keys the fit derives (a text's stored line breaking,
 * docs/adr/0032-same-text-everywhere.md). True if its size or data changed.
 * Elements of types without `fitSize`, groups and placeholders keep their
 * size.
 */
export function fitElementSize(
  env: Pick<CommandContext, "doc" | "extensions" | "services">,
  id: ElementId,
  options?: OpOptions & {
    /** Since 1.30: the user set the size (the resize and scale commands). */
    readonly cause?: FitCause;
  },
): boolean {
  let facts: ElementFacts;
  try {
    facts = elementFacts(env, id);
  } catch {
    return false;
  }
  const type = env.extensions.elementType(facts.type);
  const fit = type?.editing?.fitSize;
  if (type === undefined || fit === undefined) return false;
  if (facts.typeVersion > type.view.typeVersion) return false;
  const size = roots(env.doc).elements.get(id)?.get("size") as
    { w: number; h: number } | undefined;
  if (size === undefined || !(size.w >= 0) || !(size.h >= 0)) return false;
  let next: FittedSize | undefined;
  try {
    const model = type.view.read(
      readData(env, id),
      facts.typeVersion,
      () => {},
      typeSettings(type.view, documentSettings(env)),
    );
    next = fit.call(
      type.editing,
      model,
      { id, w: size.w, h: size.h },
      env.services,
      options?.cause,
    );
  } catch {
    return false;
  }
  if (next === undefined || !(next.w >= 0) || !(next.h >= 0)) return false;
  if (!Number.isFinite(next.w) || !Number.isFinite(next.h)) return false;
  const close = (a: number, b: number): boolean =>
    Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) * 1e-9;
  const resize = !close(next.w, size.w) || !close(next.h, size.h);
  // Derived keys that differ from what is stored (compared as JSON).
  const data = roots(env.doc).elements.get(id)?.get("data");
  const writes: [string, DataValue][] = [];
  if (next.data !== undefined && data instanceof Y.Map)
    for (const [key, value] of Object.entries(next.data)) {
      const now = data.get(key);
      const was = now instanceof Y.AbstractType ? undefined : JSON.stringify(now ?? null);
      if (was !== JSON.stringify(value)) writes.push([key, value]);
    }
  // Entries of shared maps that differ from what is stored (since 1.26).
  const entryWrites: [Y.Map<unknown>, string, Json | null][] = [];
  if (next.entries !== undefined && data instanceof Y.Map)
    for (const [key, entries] of Object.entries(next.entries)) {
      const map = data.get(key);
      if (!(map instanceof Y.Map)) continue;
      for (const [entry, value] of Object.entries(entries)) {
        const now = map.get(entry);
        // Derived values only: a shared type there is someone's content,
        // never replaced or removed by a fit.
        if (now instanceof Y.AbstractType) continue;
        if (
          value === null
            ? !map.has(entry)
            : JSON.stringify(now ?? null) === JSON.stringify(value)
        )
          continue;
        entryWrites.push([map, entry, value]);
      }
    }
  if (!resize && writes.length === 0 && entryWrites.length === 0) return false;
  edit(
    env.doc,
    () => {
      if (resize) resizeElement(env.doc, id, next.w, next.h);
      for (const [key, value] of writes) setData(env.doc, id, key, value);
      for (const [map, entry, value] of entryWrites)
        if (value === null) map.delete(entry);
        else map.set(entry, value);
    },
    options,
  );
  return true;
}

// ---------------------------------------------------------------------------
// Elements that fill their frame (docs/adr/0074-inserting-a-map.md)
// ---------------------------------------------------------------------------

/** Since 2.5. An element that fills the frame it is in (`ElementTypeEditing.fillsFrame`). */
export interface FrameFiller {
  readonly id: ElementId;
  readonly type: RegisteredElementType;
  readonly model: unknown;
  /** Its box in the frame's space as it is now. */
  readonly box: Rect;
}

/**
 * Since 2.5. The elements that fill a frame: those in it that are marked as a
 * background and whose type says so. Not deleted ones, nor those of a later
 * version of their type.
 */
export function frameFillers(
  env: Pick<CommandContext, "doc" | "extensions">,
  frame: ElementId,
  r: Resolver = new Resolver(yLookup(env.doc)),
): FrameFiller[] {
  if (r.get(frame)?.type !== FRAME_TYPE || r.isGone(frame)) return [];
  const out: FrameFiller[] = [];
  for (const id of r.children(frame)) {
    if (r.isGone(id)) continue;
    const filler = fillerOf(env, id, r);
    if (filler !== null) out.push(filler);
  }
  return out;
}

function fillerOf(
  env: Pick<CommandContext, "doc" | "extensions">,
  id: ElementId,
  r: Resolver,
): FrameFiller | null {
  const e = r.get(id);
  if (e?.size === undefined) return null;
  const type = env.extensions.elementType(e.type);
  if (type?.editing?.fillsFrame === undefined || !isBackground(env, id)) return null;
  const facts = elementFacts(env, id);
  if (!env.extensions.capabilities(facts).editContent) return null;
  const at = r.localPosition(id);
  return {
    id,
    type,
    model: type.view.read(
      readData(env, id),
      facts.typeVersion,
      () => {},
      typeSettings(type.view, documentSettings(env)),
    ),
    box: { x: at.x, y: at.y, w: e.size.w, h: e.size.h },
  };
}

/**
 * Since 2.10. What areas are drawn on in a container: what the nearest frame round
 * it shows, where its type says how they look (`ElementTypeEditing.areaLook`).
 */
export function areaGround(
  env: Pick<CommandContext, "doc" | "extensions">,
  container: ElementId | null,
  r: Resolver = new Resolver(yLookup(env.doc)),
): { readonly frame: ElementId; readonly filler: FrameFiller } | null {
  for (let at = container; at !== null; at = r.parentOf(at)) {
    const filler = frameFillers(env, at, r).find(
      ({ type }) => type.editing?.areaLook !== undefined,
    );
    if (filler !== undefined) return { frame: at, filler };
  }
  return null;
}

/**
 * Since 2.11. The lines of what is drawn on in a container: of what the nearest frame
 * round it shows, where its type has any (`ElementTypeEditing.linesOn`).
 */
export function linesUnder(
  ctx: LinesUse["ctx"],
  container: ElementId | null,
  changed: () => void,
): { readonly frame: ElementId; readonly box: Rect; readonly lines: LinesOn } | null {
  const r = new Resolver(yLookup(ctx.doc));
  for (let at = container; at !== null; at = r.parentOf(at))
    for (const { type, model, box } of frameFillers(ctx, at, r)) {
      const lines = type.editing?.linesOn?.(model, box, { ctx, frame: at, changed });
      if (lines != null) return { frame: at, box, lines };
    }
  return null;
}

/** Whether a box is all of a frame, but for what is lost in the numbers. */
function fills(box: Rect, frame: Size): boolean {
  const close = (a: number, b: number, size: number): boolean =>
    Math.abs(a - b) <= 1e-9 * size;
  return (
    close(box.x, 0, frame.w) &&
    close(box.y, 0, frame.h) &&
    close(box.w, frame.w, frame.w) &&
    close(box.h, frame.h, frame.h)
  );
}

/**
 * Since 2.5. How what fills a frame is drawn while the frame is being given
 * another size: `corner` is how far its top left corner has moved.
 */
export function fillPreview(
  env: Pick<CommandContext, "doc" | "extensions">,
  frame: ElementId,
  size: Size,
  corner: Point,
): { [id: ElementId]: ElementPreview } {
  const out: { [id: ElementId]: ElementPreview } = {};
  if (!(size.w > 0 && size.h > 0)) return out;
  for (const { id, type, model, box } of frameFillers(env, frame)) {
    const now = { ...box, x: box.x - corner.x, y: box.y - corner.y };
    if (fills(now, size)) continue;
    const data = type.editing!.fillsFrame!.fill(model, now, size);
    out[id] = { x: 0, y: 0, w: size.w, h: size.h, data };
  }
  return out;
}

/**
 * Since 2.5. Gives an element that fills its frame all of it, where it does
 * not have it: what an extension does after a command moved either
 * (`AfterCommand`). True where it changed something.
 */
export function fillFrame(
  ctx: CommandContext,
  id: ElementId,
  r: Resolver = new Resolver(yLookup(ctx.doc)),
): boolean {
  const frame = r.parentOf(id);
  const size = frame === null ? undefined : r.get(frame)?.size;
  if (size === undefined || !(size.w > 0 && size.h > 0)) return false;
  const filler = fillerOf(ctx, id, r);
  if (filler === null || fills(filler.box, size)) return false;
  const data = filler.type.editing!.fillsFrame!.fill(filler.model, filler.box, size);
  edit(ctx.doc, () => {
    moveElement(ctx.doc, id, 0, 0);
    resizeElement(ctx.doc, id, size.w, size.h);
    if (Object.keys(data).length > 0) updateElementData(ctx, id, data);
  });
  return true;
}

// ---------------------------------------------------------------------------
// Parts picked one by one (docs/adr/0078-layers-colours-and-disputed-areas.md)
// ---------------------------------------------------------------------------

/** Since 2.6. An element with parts to pick (`ElementTypeEditing.picking`), as it is drawn now. */
export interface PickableElement {
  readonly id: ElementId;
  /** The frame it fills, which is what is selected; null when it is selected itself. */
  readonly frame: ElementId | null;
  readonly picking: PartPicking<unknown>;
  readonly model: unknown;
  /** Its box, and where that is in the space it is in. */
  readonly box: ElementBox;
  readonly space: ElementId | null;
  readonly x: number;
  readonly y: number;
}

/**
 * Since 2.6. The element whose parts are picked when `id` is selected: itself,
 * or what fills it. Null where it has none, and for one that is turned or
 * that the user may not change.
 */
export function pickableIn(
  env: Pick<CommandContext, "doc" | "services" | "extensions">,
  id: ElementId,
): PickableElement | null {
  const r = new Resolver(yLookup(env.doc));
  if (r.get(id) === undefined || r.isGone(id) || r.isLocked(id)) return null;
  const isFrame = r.get(id)!.type === FRAME_TYPE;
  const own = isFrame
    ? frameFillers(env, id, r).find(({ type }) => type.editing?.picking !== undefined)?.id
    : id;
  if (own === undefined) return null;
  const facts = elementFacts(env, own);
  const type = env.extensions.elementType(facts.type);
  const picking = type?.editing?.picking;
  if (type === undefined || picking === undefined) return null;
  if (!env.extensions.capabilities(facts).editContent) return null;
  const at = env.services.scene.placement(own);
  const data = env.services.scene.shown(own);
  if (at === null || data === null || at.rot !== 0 || !(at.w > 0 && at.h > 0))
    return null;
  return {
    id: own,
    frame: isFrame ? id : null,
    picking,
    model: type.view.read(
      data,
      facts.typeVersion,
      () => {},
      typeSettings(type.view, documentSettings(env)),
    ),
    box: { id: own, w: at.w, h: at.h },
    space: at.parent,
    x: at.x,
    y: at.y,
  };
}

/** Since 2.6. The part of an element at a point of the space it is in, or null. */
export function partOf(
  env: Pick<CommandContext, "services">,
  { picking, model, box, x, y }: PickableElement,
  point: Point,
  reach: number,
): string | null {
  const at = { x: point.x - x, y: point.y - y };
  const isInside = at.x >= 0 && at.y >= 0 && at.x <= box.w && at.y <= box.h;
  return isInside ? picking.partAt(model, box, at, reach, env.services.decoded) : null;
}

/**
 * Since 2.6. Picks a part, or none (null). `add` puts it to those picked in the
 * element, or takes it away where it is one of them.
 */
export function pickPart(
  env: Pick<CommandContext, "services">,
  { id, frame }: PickableElement,
  part: string | null,
  add = false,
): void {
  const { parts } = env.services;
  const now = parts.get();
  const before = add && now?.id === id ? (now.parts ?? []) : [];
  if (part === null) {
    if (!add) parts.set(null);
    return;
  }
  const next = before.includes(part)
    ? before.filter((other) => other !== part)
    : [...before, part];
  if (next.length === 0) parts.set(null);
  else
    parts.set({
      id,
      anchor: next[0]!,
      focus: next.at(-1)!,
      parts: next,
      ...(frame === null ? {} : { frame }),
    });
}

/** Since 2.6. The parts picked one by one in the element that is selected, and that element. */
export function pickedParts(
  env: Pick<CommandContext, "doc" | "services" | "extensions">,
): { readonly element: PickableElement; readonly parts: readonly string[] } | null {
  const picked = env.services.parts.get();
  if (picked?.parts === undefined) return null;
  const element = pickableIn(env, picked.frame ?? picked.id);
  return element?.id === picked.id ? { element, parts: picked.parts } : null;
}

export type NewTypedElement = Omit<
  NewElement,
  "type" | "typeVersion" | "refs" | "data"
> & {
  /** The element type id, "<extension id>/<name>". */
  readonly type: string;
  readonly data: ElementData;
};

/**
 * Creates an element of a loaded type, in the type's current layout, after
 * checking its data with the type's reader; `refs` is set from the type's
 * `references`. Throws InvalidDocumentError if the data does not read cleanly.
 */
export function insertElement(ctx: CommandContext, init: NewTypedElement): ElementId {
  const type = ctx.extensions.elementType(init.type);
  if (!type) throw new Error(`Element type ${init.type} is not loaded`);
  const problems = dataProblems(type.view, init.data);
  if (problems.length > 0) throw new InvalidDocumentError("data", problems);
  const refs = referencesOf(type, init.data) ?? [];
  return addElement(ctx.doc, { ...init, typeVersion: type.view.typeVersion, refs });
}

/**
 * Since 2.12. Creates many elements in one container, back to front, each as
 * `insertElement` does: in front of what is there, or at `index` among it. Written all
 * at once, since each `insertElement` is told to all that follow the document: two
 * thousand of them took fifteen seconds one by one. Their own `parent` and `index` are
 * not looked at. Throws InvalidDocumentError, and writes nothing, if the data of one
 * does not read cleanly.
 */
export function insertElements(
  ctx: CommandContext,
  inits: readonly NewTypedElement[],
  at: { readonly parent: ElementId | null; readonly index?: number },
): ElementId[] {
  const orders = keysBetween(null, null, inits.length);
  const elements: { [id: ElementId]: Element } = {};
  const roots = inits.map((init, i): ElementId => {
    const type = ctx.extensions.elementType(init.type);
    if (!type) throw new Error(`Element type ${init.type} is not loaded`);
    const problems = dataProblems(type.view, init.data);
    if (problems.length > 0) throw new InvalidDocumentError("data", problems);
    const id = newId();
    const found = new Problems();
    const element = readElement(
      {
        type: init.type,
        typeVersion: type.view.typeVersion,
        parent: null,
        order: orders[i]!,
        pos: { x: init.x, y: init.y, space: null },
        rebase: null,
        ...(init.size === undefined ? {} : { size: init.size }),
        rot: init.rot ?? 0,
        name: init.name ?? "",
        locked: init.locked ?? false,
        rev: {},
        deleted: {},
        dissolved: false,
        purged: false,
        refs: [...(referencesOf(type, init.data) ?? [])].sort(),
        ext: init.ext ?? {},
        data: init.data,
      },
      found,
    );
    if (element === null || found.count > 0)
      throw new InvalidDocumentError("element", found.list);
    elements[id] = element;
    return id;
  });
  const fragment = {
    elements,
    roots,
    stops: {},
    routes: {},
    fallbackViews: {},
    assets: {},
  };
  const { parent, index } = at;
  const { ids } = pasteFragment(ctx.doc, fragment, {
    parent,
    ...(index === undefined ? {} : { index }),
  });
  return roots.map((id) => ids.get(id)!);
}

/**
 * Changes keys of an element's data, the way every content edit must: refused
 * if the element's type is not loaded or is older than the element; the result
 * is checked with the type's reader before anything is written; `refs` follows
 * the type's `references`; the writes are one transaction. `writes` gets the
 * current data and returns the keys to set.
 *
 * Data in an older layout is first brought up to date, in a transaction of its
 * own (origin ORIGIN.upgrade) that undo does not take back: an upgrade keeps
 * the meaning of the data, so there is nothing to undo, and an undo of the edit
 * must not move the element back to a layout that a concurrent edit by someone
 * else may already rely on.
 */
export function updateElementData(
  ctx: CommandContext,
  id: ElementId,
  writes: ElementData | ((data: ElementData) => ElementData),
): void {
  const facts = elementFacts(ctx, id);
  if (!ctx.extensions.capabilities(facts).editContent)
    throw new Error(`The content of element ${id} cannot be edited here`);
  const type = ctx.extensions.elementType(facts.type)!;
  const current = readData(ctx, id);
  const latest = type.view.typeVersion;
  const upgrades =
    facts.typeVersion < latest
      ? (type.editing?.upgrade?.call(type.editing, current, facts.typeVersion) ?? {})
      : {};
  const upgraded = { ...current, ...upgrades };
  const changes = typeof writes === "function" ? writes(upgraded) : writes;
  const next = { ...upgraded, ...changes };
  const problems = dataProblems(type.view, next);
  if (problems.length > 0) throw new InvalidDocumentError("data", problems);
  const refs = referencesOf(type, next);
  if (facts.typeVersion < latest) {
    edit(
      ctx.doc,
      () => {
        for (const [key, value] of Object.entries(upgrades))
          setData(ctx.doc, id, key, value);
        setTypeVersion(ctx.doc, id, latest);
      },
      { origin: ORIGIN.upgrade },
    );
  }
  edit(ctx.doc, () => {
    for (const [key, value] of Object.entries(changes)) setData(ctx.doc, id, key, value);
    // The element's own link keeps its stop among the references (docs/adr/0057).
    if (refs !== undefined) setRefs(ctx.doc, id, [...refs, ...linkRefs(ctx, id)]);
  });
}

/** One change of a scaling plan: a new position in the parent's space, and a new size. */
export interface ScaleStep {
  readonly id: ElementId;
  readonly x: number;
  readonly y: number;
  /** Absent for groups (no size) and for elements that may not be resized. */
  readonly w?: number;
  readonly h?: number;
}

/** Thrown when a change would reach a locked element (docs/adr/0001, section 5.6). */
export class LockedError extends Error {
  readonly id: ElementId;

  constructor(id: ElementId) {
    super(`Element ${id} is locked`);
    this.name = "LockedError";
    this.id = id;
  }
}

/**
 * How scaling elements by `factor` about `anchor` (in root space, or in the
 * space of the container `space`, since 1.17) changes them,
 * keeping proportions: every element inside a scaled group or frame is scaled
 * with it, also what is still shown inside a dissolved group or a deleted frame
 * in it. An element whose size may not change (a placeholder) keeps its size
 * and moves so that its centre lands where a scaled centre would. Throws
 * LockedError if any element it would change is locked, or inside a locked
 * container.
 */
export function planScale(
  ctx: Pick<CommandContext, "doc" | "extensions">,
  ids: readonly ElementId[],
  anchor: Point,
  factor: number,
  space?: ElementId | null,
): ScaleStep[] {
  if (!Number.isFinite(factor) || factor <= 0) throw new Error("factor must be positive");
  const r = new Resolver(yLookup(ctx.doc));
  const chosen = new Set(ids.filter((id) => r.get(id) !== undefined && !r.isGone(id)));
  const inside = (id: ElementId): boolean => {
    for (let at = r.parentOf(id); at !== null; at = r.parentOf(at))
      if (chosen.has(at)) return true;
    return false;
  };
  const steps: ScaleStep[] = [];
  // `a` is the anchor in the element's parent space.
  const visit = (id: ElementId, a: Point): void => {
    const envelope = r.get(id)!;
    const local = r.localPosition(id);
    if (r.isGone(id)) {
      // A gone container (a dissolved group, a deleted frame) is not changed,
      // but what is still shown inside it scales with the rest, about the
      // anchor as seen in the container's space.
      if (r.isContainer(id))
        for (const child of r.children(id))
          visit(child, { x: a.x - local.x, y: a.y - local.y });
      return;
    }
    if (r.isLocked(id)) throw new LockedError(id);
    const size = envelope.size;
    const resizable = ctx.extensions.capabilities(elementFacts(ctx, id)).resize;
    if (size === undefined) {
      // A group: its origin scales, and so does everything in it.
      steps.push({
        id,
        x: a.x + (local.x - a.x) * factor,
        y: a.y + (local.y - a.y) * factor,
      });
    } else if (resizable) {
      steps.push({
        id,
        x: a.x + (local.x - a.x) * factor,
        y: a.y + (local.y - a.y) * factor,
        w: size.w * factor,
        h: size.h * factor,
      });
    } else {
      const cx = local.x + size.w / 2;
      const cy = local.y + size.h / 2;
      steps.push({
        id,
        x: a.x + (cx - a.x) * factor - size.w / 2,
        y: a.y + (cy - a.y) * factor - size.h / 2,
      });
      return;
    }
    // Containers have translation-only spaces: inside a scaled container the
    // anchor is its own origin.
    if (r.isContainer(id))
      for (const child of r.children(id)) visit(child, { x: 0, y: 0 });
  };
  for (const id of chosen) {
    if (inside(id)) continue;
    if (space === undefined) {
      const origin = r.spaceOrigin(r.parentOf(id));
      visit(id, { x: anchor.x - origin.x, y: anchor.y - origin.y });
    } else {
      // From the anchor's space to the element's parent's, through their
      // nearest common container: exact deep in a frame (docs/adr/0026).
      const d = r.offset(space, r.parentOf(id));
      visit(id, { x: anchor.x + d.x, y: anchor.y + d.y });
    }
  }
  return steps;
}

/**
 * Applies a scaling plan in one transaction. Each resized element is fitted
 * to its new size (`fitElementSize`, since 1.20): a text's height follows
 * its lines at the new width.
 */
export function applyScale(ctx: CommandContext, steps: readonly ScaleStep[]): void {
  edit(ctx.doc, () => {
    for (const step of steps) {
      moveElement(ctx.doc, step.id, step.x, step.y);
      if (step.w !== undefined && step.h !== undefined) {
        const was = roots(ctx.doc).elements.get(step.id)?.get("size") as
          { w: number; h: number } | undefined;
        resizeElement(ctx.doc, step.id, step.w, step.h);
        // The factor as it was applied to this element.
        const factor = was !== undefined && was.h > 0 ? step.h / was.h : undefined;
        fitElementSize(
          ctx,
          step.id,
          factor !== undefined && Number.isFinite(factor) && factor > 0
            ? { cause: { kind: "scale", factor } }
            : undefined,
        );
      }
    }
  });
}
