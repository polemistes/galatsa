// SPDX-License-Identifier: GPL-3.0-or-later

// What the renderer reads: the document's live resolver, with the preview of a
// gesture laid over it. The renderer never sees Yjs (docs/adr/0004); it reads
// this source, and is told which ids to read again, both when the document
// changes (the live resolver's report) and when a preview changes.
//
// A preview gives positions, sizes, rotations and data values for some
// elements, positions in each element's effective parent space
// (docs/adr/0005, section 4.7). The document is not changed: only this source
// answers differently. A previewed container moves what is inside it, because
// every offset through it is shifted by the same amount.
//
// Under the preview lies what the program made from an element's data and has
// not written (derived.ts): a map's data, shown from memory.

import {
  Problems,
  envelopeField,
  type ElementData,
  type ElementId,
  type Json,
  type LiveResolver,
  type Point,
} from "@galatsa/core";
import { roots } from "@galatsa/core/ydoc";
import {
  documentSettings,
  readData,
  type ElementPreview,
  type PreviewChanges,
} from "@galatsa/extension-api/editing";
import {
  paletteSetting,
  readsSetting,
  settingValue,
  typeSettings,
  type ViewHost,
} from "@galatsa/extension-api";
import type { SceneElement, SceneSource } from "@galatsa/renderer";
import * as Y from "yjs";

export class EditorScene implements SceneSource {
  readonly #doc: Y.Doc;
  readonly #live: LiveResolver;
  readonly #over: (id: ElementId) => ElementData | undefined;
  #preview: ReadonlyMap<ElementId, ElementPreview> = new Map();

  /** `over` gives data laid over an element's own (`DerivedAssets.over`). */
  constructor(
    doc: Y.Doc,
    live: LiveResolver,
    over: (id: ElementId) => ElementData | undefined = () => undefined,
  ) {
    this.#doc = doc;
    this.#live = live;
    this.#over = over;
  }

  /** The preview shown now (empty when there is none). */
  get preview(): ReadonlyMap<ElementId, ElementPreview> {
    return this.#preview;
  }

  /**
   * Replaces the preview (null clears it) and returns the ids the renderer must
   * read again: those previewed before or now, and everything inside them.
   */
  setPreview(changes: PreviewChanges | null): Set<ElementId> {
    const next = new Map<ElementId, ElementPreview>();
    if (changes !== null) {
      for (const id of Object.keys(changes)) {
        const preview = changes[id];
        if (preview !== undefined && this.#live.get(id) !== undefined)
          next.set(id, preview);
      }
    }
    const touched = new Set<ElementId>();
    for (const id of [...this.#preview.keys(), ...next.keys()]) {
      if (touched.has(id)) continue;
      touched.add(id);
      if (this.#live.get(id) !== undefined && this.#live.isContainer(id))
        for (const inner of this.#live.descendants(id)) touched.add(inner);
    }
    this.#preview = next;
    return touched;
  }

  children(parent: ElementId | null): readonly ElementId[] {
    return this.#live.children(parent);
  }

  parentOf(id: ElementId): ElementId | null {
    return this.#live.parentOf(id);
  }

  isGone(id: ElementId): boolean {
    return this.#live.isGone(id);
  }

  isContainer(id: ElementId | null): boolean {
    return this.#live.isContainer(id);
  }

  localPosition(id: ElementId): Point {
    const at = this.#live.localPosition(id);
    const preview = this.#preview.get(id);
    if (preview === undefined) return at;
    return { x: preview.x ?? at.x, y: preview.y ?? at.y };
  }

  /** How far the preview moves the origin of a space, in root units. */
  #shift(space: ElementId | null): Point {
    let x = 0;
    let y = 0;
    if (this.#preview.size === 0) return { x, y };
    for (let at = space; at !== null; at = this.#live.parentOf(at)) {
      const preview = this.#preview.get(at);
      if (preview === undefined) continue;
      const real = this.#live.localPosition(at);
      x += (preview.x ?? real.x) - real.x;
      y += (preview.y ?? real.y) - real.y;
    }
    return { x, y };
  }

  offset(from: ElementId | null, to: ElementId | null): Point {
    const base = this.#live.offset(from, to);
    if (this.#preview.size === 0) return base;
    // Containers only translate, so a shift of an ancestor shifts the space by
    // the same amount; ancestors the two share cancel out.
    const a = this.#shift(from);
    const b = this.#shift(to);
    return { x: base.x + a.x - b.x, y: base.y + a.y - b.y };
  }

  /** An element as the document has it: without a preview, or anything laid over it. */
  stored(id: ElementId): SceneElement | undefined {
    const envelope = this.#live.get(id);
    if (envelope === undefined) return undefined;
    const map = roots(this.#doc).elements.get(id);
    if (!(map instanceof Y.Map)) return undefined;
    let data: ElementData;
    try {
      data = readData({ doc: this.#doc }, id);
    } catch {
      data = {};
    }
    return {
      type: envelope.type,
      typeVersion: envelopeField.typeVersion(map.get("typeVersion"), new Problems(0)),
      data,
      size: envelope.size,
      rot: envelope.rot,
    };
  }

  element(id: ElementId): SceneElement | undefined {
    const stored = this.stored(id);
    if (stored === undefined) return undefined;
    const over = this.#over(id);
    const data = over === undefined ? stored.data : { ...stored.data, ...over };
    const record: SceneElement = over === undefined ? stored : { ...stored, data };
    const preview = this.#preview.get(id);
    if (preview === undefined) return record;
    return {
      ...record,
      data: preview.data !== undefined ? { ...data, ...preview.data } : data,
      size:
        record.size !== undefined && (preview.w !== undefined || preview.h !== undefined)
          ? { w: preview.w ?? record.size.w, h: preview.h ?? record.size.h }
          : record.size,
      rot:
        record.rot !== undefined && preview.rot !== undefined ? preview.rot : record.rot,
    };
  }

  /** A document setting (docs/adr/0023), as plain JSON. */
  setting(key: string): Json | undefined {
    return settingValue(roots(this.#doc).settings.get(key));
  }
}

/** The document settings of the palette's colours, "core.palette.0" to "core.palette.7". */
const PALETTE_SETTING_PREFIX = paletteSetting(0).slice(0, -1);

/**
 * The elements that read any of these document settings, as their types say
 * (`ElementTypeView.settings`, and `settingsOf` for each element, docs/adr/0023):
 * what is drawn again when the settings change. Gone elements are left out,
 * unless `gone` says to keep the deleted ones (not purged): they may come
 * back with an undo.
 */
export function elementsReading(
  doc: Y.Doc,
  live: LiveResolver,
  host: ViewHost,
  keys: Iterable<string>,
  options: { readonly gone?: boolean } = {},
): ElementId[] {
  const changed = [...keys];
  // A colour of the palette (docs/adr/0059) may be in any element, a frame's
  // fill and outline too, and is looked up as it is drawn: all of them are
  // drawn again.
  if (changed.some((key) => key.startsWith(PALETTE_SETTING_PREFIX))) {
    const out: ElementId[] = [];
    for (const [id, map] of roots(doc).elements.entries()) {
      if (!(map instanceof Y.Map)) continue;
      if (live.get(id) === undefined || map.get("purged") === true) continue;
      if (live.isGone(id) && options.gone !== true) continue;
      out.push(id);
    }
    return out;
  }
  const types = new Set<string>();
  for (const registered of host.elementViews()) {
    const reads = registered.definition.settings;
    if (reads !== undefined && changed.some((key) => readsSetting(reads, key)))
      types.add(registered.id);
  }
  if (types.size === 0) return [];
  const settings = documentSettings({ doc });
  const out: ElementId[] = [];
  for (const [id, map] of roots(doc).elements.entries()) {
    if (!(map instanceof Y.Map)) continue;
    const type: unknown = map.get("type");
    if (typeof type !== "string" || !types.has(type)) continue;
    if (live.get(id) === undefined || map.get("purged") === true) continue;
    if (live.isGone(id) && options.gone !== true) continue;
    const view = host.elementView(type);
    if (view?.settingsOf !== undefined) {
      try {
        const facts = {
          type,
          typeVersion: envelopeField.typeVersion(map.get("typeVersion"), new Problems(0)),
        };
        const read = host.read(
          { ...facts, data: readData({ doc }, id) },
          typeSettings(view, settings),
        );
        if (read === undefined) continue;
        const reads = view.settingsOf(read.model);
        if (!changed.some((key) => readsSetting(reads, key))) continue;
      } catch {
        // An element that cannot be read is drawn again, to be safe.
      }
    }
    out.push(id);
  }
  return out;
}
