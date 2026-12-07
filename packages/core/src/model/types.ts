// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Plain (JSON) form of a Galatsa document. This is what `document.json` in a file
// holds, what viewers receive as a snapshot, and what the Yjs binding
// (`@galatsa/core/ydoc`) converts to and from. The rules behind every field are in
// docs/adr/0001-document-model-and-file-format.md; section numbers below refer to it.
//
// Nothing in this file depends on Yjs, so the player can use these types without
// loading the CRDT library.

/** Unique id of an element (frame, group or extension element). See section 3.1. */
export type ElementId = string;
/** Unique id of a camera stop. */
export type StopId = string;
/** Unique id of a route. */
export type RouteId = string;
/** Unique id of one entry (one visit to a stop) inside a route. */
export type RouteEntryId = string;
/** Content address of an asset: "sha256-" followed by 64 lowercase hex digits. */
export type AssetId = `sha256-${string}`;
/**
 * Fractional order key in the syntax of section 4.1. Siblings are sorted by
 * comparing keys as plain strings (UTF-16 code unit order), ties broken by id.
 */
export type OrderKey = string;
/**
 * Element type id: "<extension id>/<type name>", for example "core/frame" or
 * "galatsa.text/text". Section 3.2.
 */
export type ElementTypeId = string;
/**
 * Revision of a record (section 5.5): one counter per writer that has worked on
 * the record. It is opaque and only compared for equality: every unit of work
 * changes the writer's own entry, so two revisions are equal exactly when no work
 * happened between them.
 */
export type Revision = { [writer: string]: number };

/** A JSON value. Numbers must be finite (JSON has no NaN or Infinity). */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

// ---------------------------------------------------------------------------
// Type-specific data (section 3.4)
//
// An element's `data` (and every `ext` slot) is a map whose values are either
// plain JSON (replaced as a whole, last writer wins) or shared types that merge
// item by item. In the JSON form a shared type is an object with a "$y" tag. Only
// values in "value positions" (directly in a data or ext map, a shared map, a
// shared array, a text embed or an attribute) are read as tagged; a plain object
// in such a place that has a "$y" key of its own is escaped as
// { "$y": "json", "value": ... }. Anything nested inside plain JSON is plain.
// ---------------------------------------------------------------------------

/** One run of a rich text delta, as in Yjs `Y.Text.toDelta()`. */
export interface TextRun {
  /** Inserted string, or an embed: any value that is not a string. */
  insert: string | DataValue;
  /** Formatting attributes (Yjs stores these as JSON). */
  attributes?: JsonObject;
}

/** Attributes set on a shared text or XML node itself (`setAttribute`). */
export type NodeAttributes = { [key: string]: DataValue };

/** A shared text (`Y.Text`): rich text as a list of runs. */
export interface YTextValue {
  $y: "text";
  delta: TextRun[];
  attributes?: NodeAttributes;
}

/** A shared map (`Y.Map`): keys merge independently. */
export interface YMapValue {
  $y: "map";
  entries: { [key: string]: DataValue };
}

/** A shared array (`Y.Array`): concurrent inserts are all kept. */
export interface YArrayValue {
  $y: "array";
  items: DataValue[];
}

/** A shared XML fragment (`Y.XmlFragment`), for editors that use a tree model. */
export interface YXmlFragmentValue {
  $y: "xmlFragment";
  children: YXmlNode[];
}

/** An element inside an XML fragment (`Y.XmlElement`). */
export interface YXmlElementValue {
  $y: "xmlElement";
  name: string;
  attributes: NodeAttributes;
  children: YXmlNode[];
}

/** A text node inside an XML fragment (`Y.XmlText`). */
export interface YXmlTextValue {
  $y: "xmlText";
  delta: TextRun[];
  attributes?: NodeAttributes;
}

/** A hook inside an XML fragment (`Y.XmlHook`, a map with a hook name). */
export interface YXmlHookValue {
  $y: "xmlHook";
  hookName: string;
  entries: { [key: string]: DataValue };
}

export type YXmlNode = YXmlElementValue | YXmlTextValue | YXmlHookValue;

/** Escape for a plain JSON object that has a "$y" key of its own. */
export interface EscapedJsonValue {
  $y: "json";
  value: Json;
}

/**
 * A plain value that JSON cannot express (binary data, undefined, NaN, big
 * integers), as stored by Yjs. `value` is an AnyTree.
 */
export interface AnyValue {
  $y: "any";
  value: AnyTree;
}

/**
 * Lossless tree for non-JSON values. JSON primitives (finite numbers) stand for
 * themselves; every other node is an object with exactly one key:
 * {"a": [...]} array, {"o": {...}} object, {"u": 1} undefined,
 * {"b": "<base64>"} binary, {"n": "NaN" | "Infinity" | "-Infinity"}, {"i": "<digits>"} bigint.
 */
export type AnyTree =
  | null
  | boolean
  | number
  | string
  | { a: AnyTree[] }
  | { o: { [key: string]: AnyTree } }
  | { u: 1 }
  | { b: string }
  | { n: string }
  | { i: string };

/**
 * A value this version cannot represent: a shared type it does not know, a value
 * nested too deep, or a tagged value from a newer version. Kept so that reading
 * and saving never fail. `raw` holds the original JSON when there is one, so a
 * version that understands it can restore it (section 3.4).
 */
export interface UnsupportedValue {
  $y: "unsupported";
  note: string;
  raw?: Json;
}

/** A shared-type (or escaped) value in the JSON form. */
export type YValue =
  | YTextValue
  | YMapValue
  | YArrayValue
  | YXmlFragmentValue
  | YXmlElementValue
  | YXmlTextValue
  | YXmlHookValue
  | EscapedJsonValue
  | AnyValue
  | UnsupportedValue;

/** A value in a value position: plain JSON or a tagged value. */
export type DataValue = Json | YValue;

/** An element's type-specific data, or an `ext` slot map. */
export type ElementData = { [key: string]: DataValue };

/**
 * Open slot for additive envelope-level features ("<owner>.<name>" -> value), so
 * they need no new format version. Readers keep keys they do not know (section 9.4).
 */
export type ExtSlots = { [key: string]: DataValue };

// ---------------------------------------------------------------------------
// Geometry (section 7)
// ---------------------------------------------------------------------------

/**
 * A position in a container's local coordinate space, tagged with that container.
 * `space` is the element's effective parent when the position was written. Only
 * moving an element writes its position (section 5.3).
 */
export interface Position {
  x: number;
  y: number;
  /** Container whose local space x and y are in; null for the canvas root. */
  space: ElementId | null;
}

/** A translation from positions written in `from` into the rebase's `to` space. */
export interface Shift {
  from: ElementId | null;
  dx: number;
  dy: number;
}

/**
 * Recorded when an element changes container (section 5.3). It leads to `to`.
 * - `shifts`: a position written in space `from` (not `to`) is moved by (dx, dy).
 *   It lists every space the element was in since its position was last written,
 *   so a concurrent move written in any of them is placed correctly.
 * - `base`: the stored position at the time of the reparent, if it was already in
 *   `to`'s space; that exact position is moved by (dx, dy). A later move writes a
 *   different position, to which `base` no longer applies.
 */
export interface Rebase {
  to: ElementId | null;
  base: { x: number; y: number; dx: number; dy: number } | null;
  shifts: Shift[];
}

/** Width and height in world units. Never negative. */
export interface Size {
  w: number;
  h: number;
}

/** Axis-aligned rectangle: top-left corner and size. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

// ---------------------------------------------------------------------------
// Elements (section 3)
// ---------------------------------------------------------------------------

/**
 * The digest of a revision (`model/digest.ts`): empty for the empty revision,
 * otherwise 16 URL-safe base64 characters. Equal revisions have equal digests.
 */
export type RevisionDigest = string;

/**
 * One delete (section 5.5), stored on the record the user deleted. `seen` lists
 * what the deleting user saw: the record itself and, for an element, everything
 * inside it, each with the digest of its revision at that moment. The delete
 * hides a record only while the record, and every container between it and the
 * deleted element, still has exactly the revision listed.
 *
 * `creation` is true on the mark a record is created with (section 10): the
 * one that an undo of its creation puts back. Such a mark lists the records
 * that were created with it and no others, whatever is in them by then.
 */
export interface DeleteMark {
  seen: { [id: string]: RevisionDigest };
  creation?: true;
}

/** The deletes of one record, keyed by a random action id. Empty: not deleted. */
export type DeleteMarks = { [action: string]: DeleteMark };

/** Open slot of a plain JSON value (asset, route entry, stop view, visibility). */
export type JsonExt = { [key: string]: Json };

/** Fields every element has, whatever its type. */
export interface ElementBase {
  type: ElementTypeId;
  /** Version of `data`'s layout, owned by the extension. Integer >= 1. */
  typeVersion: number;
  /** Container (frame or group) this element is in; null for the canvas root. */
  parent: ElementId | null;
  /** Stacking order among siblings; higher keys are drawn in front. */
  order: OrderKey;
  pos: Position;
  /** Set when the element changed container; see Rebase. */
  rebase: Rebase | null;
  /** User-visible name; empty string when unnamed. */
  name: string;
  /** Locked elements cannot be selected or changed in the editor. Inherited. */
  locked: boolean;
  /** Changed by every unit of work on the element (section 5.5). */
  rev: Revision;
  /** Deletes of this element; see DeleteMark. */
  deleted: DeleteMarks;
  /** Containers only: dissolved (ungrouped, or removed with "keep contents"). */
  dissolved: boolean;
  /**
   * Containers only: a place marker. Tidy up emptied this removed container and
   * kept only where it was; it is gone for good (section 5.8).
   */
  purged: boolean;
  /**
   * Ids of elements and stops that `data` or `ext` refer to (section 3.5): a
   * set, written sorted.
   */
  refs: string[];
  /** Additive envelope-level features (section 9.4). */
  ext: ExtSlots;
  data: ElementData;
}

export const FRAME_TYPE = "core/frame";

/**
 * The element `ext` slot that marks an element as a background (an image
 * used as a background): the editor's pointer passes over it as over empty
 * canvas, and the overview leaves it out.
 */
export const BACKGROUND_SLOT = "core.background";
export const GROUP_TYPE = "core/group";

/** A frame: a named, visible rectangle that contains elements and can be a stop. */
export interface FrameElement extends ElementBase {
  type: typeof FRAME_TYPE;
  size: Size;
}

/**
 * A fill (docs/adr/0021, 0059): a colour "#rrggbb" or "#rrggbbaa" or a colour
 * of the palette "palette:<n>", a gradient between two such colours,
 * straight (angle in degrees, 0 up, clockwise) or round, or a pattern. The
 * extension interface reads and checks it (`readFill`, `Fill`).
 */
export type FillValue =
  | string
  | {
      readonly kind: "linear";
      readonly from: string;
      readonly to: string;
      readonly angle: number;
    }
  | { readonly kind: "radial"; readonly from: string; readonly to: string }
  | {
      readonly kind: "pattern";
      readonly pattern: "stripes" | "dots" | "grid" | "hatch";
      readonly color: string;
      readonly background: string | null;
      readonly scale: number;
      readonly angle: number;
    };

/**
 * How a frame looks on the canvas and in the presentation: not at all
 * ("none", the default), as a rectangle, as the ellipse inside its box, or as
 * marks at its four corners ("brackets").
 */
export type FrameStyle = "none" | "rect" | "ellipse" | "brackets";

/** Every frame style, in the order they are offered. */
export const FRAME_STYLES: readonly FrameStyle[] = [
  "none",
  "rect",
  "ellipse",
  "brackets",
];

/**
 * Keys of a frame's `data` defined by core. Others may be added later. A
 * frame draws its fill and its outline only in a visible style, always
 * inside its box; `clip` holds in every style.
 */
export interface FrameData {
  /** How the frame is drawn; absent: "none". */
  style?: FrameStyle;
  /** Clip children to the frame's shape: the ellipse for "ellipse", else its rectangle. */
  clip?: boolean;
  /** The background: a fill, or null for none. */
  fill?: FillValue | null;
  /** Colour of the outline ("#rrggbb", "#rrggbbaa" or "palette:<n>"), or null for none. */
  stroke?: string | null;
  /** Width of the outline in the frame's units, 0 or more; it lies inside the box. */
  strokeWidth?: number;
  /** Solid, dashed or dotted outline; absent: "solid". */
  strokeDash?: "solid" | "dash" | "dot";
}

/** A group: an invisible container whose bounds are the union of its children. */
export interface GroupElement extends ElementBase {
  type: typeof GROUP_TYPE;
}

/** An element whose type comes from an extension (known or not). */
export interface ExtensionElement extends ElementBase {
  size: Size;
  /** Rotation in radians about the centre, clockwise on screen (y points down). */
  rot: number;
}

export type Element = FrameElement | GroupElement | ExtensionElement;
export type ContainerElement = FrameElement | GroupElement;

// ---------------------------------------------------------------------------
// Stops and routes (section 6)
// ---------------------------------------------------------------------------

/**
 * A stop that follows an element: a frame, a group (the outline of its
 * members) or any element with a size (its upright bounding box, rotation
 * included). It follows the element when it moves, turns or changes size.
 */
export interface ElementView {
  kind: "element";
  element: ElementId;
  /** Margin around the element, as a fraction of its larger side. */
  padding: number;
  ext?: JsonExt;
}

/** A stop that shows a free rectangle, in the local space of a container. */
export interface RectView {
  kind: "rect";
  /** Container whose local space the rectangle is in; null for the root. */
  space: ElementId | null;
  x: number;
  y: number;
  w: number;
  h: number;
  ext?: JsonExt;
}

/**
 * A stop that shows all the content of the canvas, worked out each time it
 * is shown, so that it also shows what was added after it was made.
 */
export interface OverviewView {
  kind: "overview";
  /** Margin around the content, as a fraction of its larger side. */
  padding: number;
  ext?: JsonExt;
}

/** What a stop shows: a region, not a camera pose. The player fits it to the screen. */
export type StopView = ElementView | RectView | OverviewView;

/** What happens to an element when the presentation arrives at a stop. */
export interface VisibilityChange {
  action: "show" | "hide";
  /** Additive hints (for example an effect); readers keep what they do not know. */
  ext?: JsonExt;
}

/**
 * An element a stop shows by itself: one press of "next" at the stop shows
 * it. `order` is its place among the stop's builds.
 */
export interface BuildStep {
  order: OrderKey;
  /** Additive hints (for example an effect); readers keep what they do not know. */
  ext?: JsonExt;
}

export interface Stop {
  name: string;
  view: StopView;
  /** Speaker notes. */
  notes: YTextValue;
  /** Elements shown or hidden on arrival, keyed by element id. */
  visibility: { [element: ElementId]: VisibilityChange };
  /**
   * Elements shown one at a time at the stop, keyed by element id, in the
   * order of their keys (section 6.4).
   */
  builds: { [element: ElementId]: BuildStep };
  /** Transition into this stop, defined by the transition extension; null = default. */
  transition: Json;
  rev: Revision;
  /** Removals of this stop; `seen` lists only the stop itself. */
  deleted: DeleteMarks;
  ext: ExtSlots;
}

/** One visit to a stop. The same stop may appear in many routes, and more than once. */
export interface RouteEntry {
  stop: StopId;
  order: OrderKey;
  ext?: JsonExt;
}

export interface Route {
  name: string;
  /** Order of the route in the list of routes. */
  order: OrderKey;
  entries: { [entry: RouteEntryId]: RouteEntry };
  rev: Revision;
  deleted: DeleteMarks;
  ext: ExtSlots;
}

// ---------------------------------------------------------------------------
// Assets (section 8)
// ---------------------------------------------------------------------------

/** Description of an asset. The bytes are stored outside the document. */
export interface AssetInfo {
  /** IANA media type, for example "image/png". */
  mediaType: string;
  byteLength: number;
  /** Original file name, for display only. */
  name?: string;
  /** Pixel size of images and video, if known. */
  width?: number;
  height?: number;
  /**
   * For very large media kept outside the file: the file name, relative to the
   * presentation file's folder. The bytes are then not in the archive (section 8.4).
   */
  external?: { path: string };
  ext?: JsonExt;
}

// ---------------------------------------------------------------------------
// The document (section 2)
// ---------------------------------------------------------------------------

/** The format and schema version this code writes and reads (section 9.4). */
export const SCHEMA_VERSION = 1;
/** The oldest reader version that can read what this code writes. */
export const MIN_READER_VERSION = 1;
/** The id a document reads as when it has none (a replica that has not synced yet). */
export const UNKNOWN_DOCUMENT_ID = "unknown";

export interface DocumentSnapshot {
  /** Format version of the content (the highest version that wrote it). */
  schemaVersion: number;
  /** Readers older than this must refuse the document. */
  minReaderVersion: number;
  /** Id of the document; copies of one presentation share it. */
  id: string;
  title: string;
  /** Document-wide settings, keyed "<owner>.<name>". Plain JSON. */
  settings: JsonObject;
  elements: { [id: ElementId]: Element };
  stops: { [id: StopId]: Stop };
  routes: { [id: RouteId]: Route };
  assets: { [id: AssetId]: AssetInfo };
}

/** True for frames and groups, the only elements that can contain others. */
export function isContainer(element: Element): element is ContainerElement {
  return element.type === FRAME_TYPE || element.type === GROUP_TYPE;
}

export function isFrame(element: Element): element is FrameElement {
  return element.type === FRAME_TYPE;
}

export function isGroup(element: Element): element is GroupElement {
  return element.type === GROUP_TYPE;
}

/** Sets an own property, also for keys like "__proto__" (section 3.1). */
export function setOwn<T>(target: { [key: string]: T }, key: string, value: T): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

/** Reads an own property only (never the prototype chain). */
export function getOwn<T>(
  target: { readonly [key: string]: T },
  key: string,
): T | undefined {
  return Object.hasOwn(target, key) ? target[key] : undefined;
}

/** True if two revisions are equal: the same writers with the same counters. */
export function sameRevision(a: Revision | undefined, b: Revision | undefined): boolean {
  if (a === undefined || b === undefined) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const key of keys) {
    if (!Object.hasOwn(b, key) || a[key] !== b[key]) return false;
  }
  return true;
}
