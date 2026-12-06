// SPDX-License-Identifier: GPL-3.0-or-later

// The parts of a PowerPoint file (docs/adr/0055-import-powerpoint.md): a zip
// archive of XML parts tied together by relationship parts (Open Packaging
// Conventions, ECMA-376 part 2). The archive is read with the format's reader
// for archives other programs wrote, with the same limits against hostile
// archives as Galatsa files; the XML with the SVG importer's reader, so that
// a file reads the same in every engine and in the tests.

import { openForeignZip, type ForeignZip } from "@galatsa/format";
import { parseXml, type XmlElement, type XmlNode } from "@galatsa/extension-svg/xml";

/** A relationship of a part: what kind (the last segment of its type) and the part it names. */
export interface Relationship {
  /** The last segment of the relationship type ("slide", "image", "notesSlide"). */
  readonly kind: string;
  /** The part it names, as a name in the archive; null for an external target. */
  readonly target: string | null;
}

const decoder = new TextDecoder("utf-8");

/** The XML part names have no leading "/"; a target is resolved against its source's folder. */
export function resolveTarget(source: string, target: string): string {
  const parts = target.startsWith("/") ? [] : source.split("/").slice(0, -1);
  for (const segment of target.replace(/^\/+/, "").split("/")) {
    if (segment === "..") parts.pop();
    else if (segment !== "." && segment !== "") parts.push(segment);
  }
  return parts.map((p) => decodeURIComponentSafe(p)).join("/");
}

function decodeURIComponentSafe(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** The relationship part of a part: "ppt/slides/slide1.xml" has "ppt/slides/_rels/slide1.xml.rels". */
export function relationshipPart(source: string): string {
  const slash = source.lastIndexOf("/");
  return `${source.slice(0, slash + 1)}_rels/${source.slice(slash + 1)}.rels`;
}

/** An open PowerPoint file. */
export class PowerPointPackage {
  readonly #zip: ForeignZip;
  readonly #xml = new Map<string, XmlElement | null>();
  readonly #rels = new Map<string, ReadonlyMap<string, Relationship>>();

  constructor(bytes: Uint8Array) {
    this.#zip = openForeignZip(bytes);
  }

  has(name: string): boolean {
    return this.#zip.names.includes(name);
  }

  bytes(name: string): Uint8Array | null {
    return this.#zip.read(name);
  }

  /** A part read as XML; null if it is missing, damaged or not XML. */
  xml(name: string): XmlElement | null {
    if (this.#xml.has(name)) return this.#xml.get(name)!;
    const bytes = this.#zip.read(name);
    const root = bytes === null ? null : parseXml(decoder.decode(bytes)).root;
    this.#xml.set(name, root);
    return root;
  }

  /** The relationships of a part, by id. */
  rels(source: string): ReadonlyMap<string, Relationship> {
    const known = this.#rels.get(source);
    if (known !== undefined) return known;
    const map = new Map<string, Relationship>();
    const root = this.xml(relationshipPart(source));
    for (const rel of root === null ? [] : children(root, "Relationship")) {
      const id = rel.attributes.get("Id");
      const type = rel.attributes.get("Type") ?? "";
      const target = rel.attributes.get("Target");
      if (id === undefined || target === undefined) continue;
      const external = rel.attributes.get("TargetMode") === "External";
      map.set(id, {
        kind: type.slice(type.lastIndexOf("/") + 1),
        target: external ? null : resolveTarget(source, target),
      });
    }
    this.#rels.set(source, map);
    return map;
  }

  /** The first part a part relates to with this kind. */
  related(source: string, kind: string): string | null {
    for (const rel of this.rels(source).values())
      if (rel.kind === kind && rel.target !== null) return rel.target;
    return null;
  }
}

// ---------------------------------------------------------------------------
// Reading the XML tree
// ---------------------------------------------------------------------------

/** An element's name without its prefix. */
export function local(element: XmlElement): string {
  const colon = element.name.indexOf(":");
  return colon < 0 ? element.name : element.name.slice(colon + 1);
}

function isElement(node: XmlNode): node is XmlElement {
  return typeof node !== "string";
}

/** The child elements with this local name (all of them without one). */
export function children(element: XmlElement, name?: string): XmlElement[] {
  return element.children.filter(
    (node): node is XmlElement =>
      isElement(node) && (name === undefined || local(node) === name),
  );
}

/** The first child element with this local name. */
export function child(
  element: XmlElement | null | undefined,
  name: string,
): XmlElement | null {
  if (element == null) return null;
  for (const node of element.children)
    if (isElement(node) && local(node) === name) return node;
  return null;
}

/** The element at the end of a path of local names. */
export function path(
  element: XmlElement | null | undefined,
  ...names: string[]
): XmlElement | null {
  let at: XmlElement | null = element ?? null;
  for (const name of names) at = child(at, name);
  return at;
}

/** An attribute by its local name ("r:embed" is "embed"). */
export function attr(
  element: XmlElement | null | undefined,
  name: string,
): string | undefined {
  if (element == null) return undefined;
  const direct = element.attributes.get(name);
  if (direct !== undefined) return direct;
  for (const [key, value] of element.attributes) {
    const colon = key.indexOf(":");
    if (colon >= 0 && key.slice(colon + 1) === name && key.slice(0, colon) !== "xmlns")
      return value;
  }
  return undefined;
}

/** A relationship id attribute ("r:id", "r:embed"): the prefixed one, never a plain "id". */
export function relAttr(
  element: XmlElement | null | undefined,
  name: string,
): string | undefined {
  if (element == null) return undefined;
  for (const [key, value] of element.attributes) {
    const colon = key.indexOf(":");
    if (colon >= 0 && key.slice(colon + 1) === name && key.slice(0, colon) !== "xmlns")
      return value;
  }
  return undefined;
}

/** A whole-number attribute, or undefined where it is missing or not a number. */
export function intAttr(
  element: XmlElement | null | undefined,
  name: string,
): number | undefined {
  const value = attr(element, name);
  if (value === undefined || !/^\s*-?\d+\s*$/.test(value)) return undefined;
  return parseInt(value, 10);
}

/** A boolean attribute ("1", "true"; "0", "false"). */
export function boolAttr(
  element: XmlElement | null | undefined,
  name: string,
): boolean | undefined {
  const value = attr(element, name);
  if (value === "1" || value === "true") return true;
  if (value === "0" || value === "false") return false;
  return undefined;
}

/**
 * The children of a shape tree, with markup-compatibility choices resolved
 * (ECMA-376 part 3): of an mc:AlternateContent, the fallback is taken, which
 * holds what a reader of the base standard reads.
 */
export function contentChildren(element: XmlElement): XmlElement[] {
  const out: XmlElement[] = [];
  for (const node of children(element)) {
    if (local(node) === "AlternateContent") {
      const fallback = child(node, "Fallback");
      if (fallback !== null) out.push(...contentChildren(fallback));
    } else out.push(node);
  }
  return out;
}
