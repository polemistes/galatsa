// SPDX-License-Identifier: GPL-3.0-or-later

// What importers and the editor use around imports and exports: building a
// fragment from new elements, pasting an import as one command, and preparing
// the purged input every exporter gets, with the values of its options. See
// docs/adr/0005-extension-interface.md, section 6.

import {
  keysBetween,
  newId,
  purgeSnapshot,
  referencedAssets,
  setOwn,
  type AssetId,
  type AssetInfo,
  type Element,
  type ElementData,
  type ElementId,
  type DocumentSnapshot,
  type Fragment,
  type Json,
} from "@galatsa/core";
import { pasteFragment, toSnapshot, type PasteResult } from "@galatsa/core/ydoc";
import type * as Y from "yjs";
import type { CommandContext } from "./command.ts";
import type { AnyElementEditing } from "./element-editing.ts";
import type { AnyElementView } from "./element-type.ts";
import { availableIn, type Mode } from "./ids.ts";
import {
  EXPORT_SCOPE_KINDS,
  type AssetVersion,
  type ExportAssets,
  type ExporterDefinition,
  type ExportInput,
  type ExportOption,
  type ExportOptionValues,
  type ExportScope,
  type ExportScopeKind,
  type ImportResult,
  type ReducedQuality,
} from "./transfer.ts";

/** A new element for a fragment, positioned in the fragment's common space. */
export interface FragmentElement {
  /** The element type id and its parts, so the data is written in its current layout. */
  readonly type: string;
  readonly view: AnyElementView;
  readonly editing?: AnyElementEditing;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly rot?: number;
  readonly name?: string;
  readonly data: ElementData;
}

/**
 * Builds a fragment of new top-level elements, back to front, with the asset
 * descriptions they use. Importers return this; pasting gives the elements new
 * ids, so the ids here are only for the fragment.
 */
export function buildFragment(
  elements: readonly FragmentElement[],
  assets: { readonly [id: AssetId]: AssetInfo } = {},
): Fragment {
  const keys = keysBetween(null, null, elements.length);
  const fragment: Fragment = {
    elements: {},
    roots: [],
    stops: {},
    routes: {},
    fallbackViews: {},
    assets: {},
  };
  elements.forEach((init, i) => {
    const id = newId();
    const model = init.view.read(init.data, init.view.typeVersion, () => {});
    const element: Element = {
      type: init.type,
      typeVersion: init.view.typeVersion,
      parent: null,
      order: keys[i]!,
      pos: { x: init.x, y: init.y, space: null },
      rebase: null,
      size: { w: init.w, h: init.h },
      rot: init.rot ?? 0,
      name: init.name ?? "",
      locked: false,
      rev: {},
      deleted: {},
      dissolved: false,
      purged: false,
      refs: [...new Set(init.editing?.references?.(model) ?? [])].sort(),
      ext: {},
      data: init.data,
    };
    setOwn(fragment.elements, id, element);
    fragment.roots.push(id);
  });
  for (const [id, info] of Object.entries(assets)) setOwn(fragment.assets, id, info);
  return fragment;
}

/**
 * Pastes an import's fragment into the document. Meant to run inside a
 * command, so the whole import is one undo step. Roots go into `parent`
 * (default: the root), moved by the offset.
 */
export function pasteImport(
  ctx: CommandContext,
  result: ImportResult,
  target: {
    readonly parent?: ElementId | null;
    readonly dx?: number;
    readonly dy?: number;
  } = {},
): PasteResult {
  return pasteFragment(ctx.doc, result.fragment, target);
}

/**
 * The input for an exporter: the document purged for sharing, and an asset
 * reader that serves only what the purged document refers to. Without a
 * scope, the whole canvas; without options, none.
 */
export function prepareExport(
  doc: Y.Doc,
  assets: ExportAssets,
  options: {
    readonly scope?: ExportScope;
    readonly options?: ExportOptionValues;
  } = {},
): ExportInput {
  return prepareSnapshotExport(toSnapshot(doc), assets, options);
}

/** `prepareExport` of a snapshot of the document (since 1.19). */
export function prepareSnapshotExport(
  live: DocumentSnapshot,
  assets: ExportAssets,
  options: {
    readonly scope?: ExportScope;
    readonly options?: ExportOptionValues;
  } = {},
): ExportInput {
  const snapshot = purgeSnapshot(live);
  const allowed = referencedAssets(snapshot);
  return {
    snapshot,
    scope: options.scope ?? { kind: "canvas" },
    options: options.options ?? {},
    assets: {
      get: (id) => (allowed.has(id) ? assets.get(id) : Promise.resolve(undefined)),
      // Called as methods: a host's reader may use its own object.
      ...(assets.versions !== undefined
        ? {
            versions: (id: AssetId) =>
              allowed.has(id) ? assets.versions!(id) : Promise.resolve([]),
          }
        : {}),
      ...(assets.version !== undefined
        ? {
            version: (id: AssetId, version: AssetVersion) =>
              allowed.has(id) ? assets.version!(id, version) : Promise.resolve(undefined),
          }
        : {}),
      ...(assets.reduced !== undefined
        ? {
            reduced: (
              id: AssetId,
              info: { mediaType: string; width: number; height: number },
              level: ReducedQuality,
            ) =>
              allowed.has(id)
                ? assets.reduced!(id, info, level)
                : Promise.resolve(undefined),
          }
        : {}),
    },
  };
}

/** Whether an export option is offered: in the mode, and for the scope. */
export function optionOffered(
  option: ExportOption,
  mode: Mode,
  scope: ExportScopeKind,
): boolean {
  if (!availableIn(option.quick, mode)) return false;
  try {
    return option.applies?.(scope) ?? true;
  } catch {
    return false;
  }
}

/**
 * A value for an option as its control allows it, or undefined when it is
 * none: a finite number within its limits, on its steps from `min`; a
 * boolean for a toggle; a string for a text; one of the values of a select.
 */
export function optionValue(
  option: ExportOption,
  value: Json | undefined,
): Json | undefined {
  const control = option.control;
  switch (control.kind) {
    case "number": {
      if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
      let n = Math.min(
        control.max ?? Infinity,
        Math.max(control.min ?? -Infinity, value),
      );
      const step = control.step;
      if (step !== undefined && step > 0) {
        const base = control.min ?? 0;
        n = base + Math.round((n - base) / step) * step;
        if (control.max !== undefined && n > control.max) n -= step;
      }
      return n;
    }
    case "toggle":
      return typeof value === "boolean" ? value : undefined;
    case "text":
      return typeof value === "string" ? value : undefined;
    case "select": {
      const found = control.options.find(
        (o) => JSON.stringify(o.value) === JSON.stringify(value),
      );
      return found === undefined ? undefined : found.value;
    }
  }
}

/**
 * The options' values an exporter gets: for each option, the chosen value if
 * it is offered (`optionOffered`) and fits its control (`optionValue`), else
 * its default.
 */
export function exportOptionValues(
  exporter: Pick<ExporterDefinition, "options">,
  chosen: { readonly [key: string]: Json | undefined },
  mode: Mode,
  scope: ExportScopeKind,
): ExportOptionValues {
  const out: { [key: string]: Json } = {};
  for (const option of exporter.options ?? []) {
    const value = optionOffered(option, mode, scope)
      ? optionValue(
          option,
          Object.hasOwn(chosen, option.key) ? chosen[option.key] : undefined,
        )
      : undefined;
    setOwn(out, option.key, value ?? option.default);
  }
  return out;
}

/**
 * What is wrong with an exporter's declaration, for the host's check at
 * load time; undefined when nothing is. At least one scope, each known and
 * once; option keys unique; every default fits its control.
 */
export function exporterProblem(exporter: ExporterDefinition): string | undefined {
  const scopes = exporter.scopes as readonly unknown[] | undefined;
  if (!Array.isArray(scopes) || scopes.length === 0) return "it lists no scope";
  const seen = new Set<unknown>();
  for (const scope of scopes) {
    if (!EXPORT_SCOPE_KINDS.includes(scope as ExportScopeKind))
      return `it lists the unknown scope ${String(scope)}`;
    if (seen.has(scope)) return `it lists the scope ${String(scope)} twice`;
    seen.add(scope);
  }
  const output = exporter.output as unknown;
  if (output !== undefined && output !== "file" && output !== "files")
    return `its output ${String(output)} is neither "file" nor "files"`;
  const keys = new Set<string>();
  for (const option of exporter.options ?? []) {
    if (keys.has(option.key)) return `two options have key ${option.key}`;
    keys.add(option.key);
    const fitted = optionValue(option, option.default);
    if (fitted === undefined || JSON.stringify(fitted) !== JSON.stringify(option.default))
      return `the default of option ${option.key} does not fit its control`;
  }
  return undefined;
}
