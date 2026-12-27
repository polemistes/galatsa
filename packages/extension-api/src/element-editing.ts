// SPDX-License-Identifier: GPL-3.0-or-later

// Element types, editing part: what only the editor needs. It refers to the
// viewing part by name and shares its model type. See
// docs/adr/0005-extension-interface.md, section 3.

import type {
  AssetId,
  AssetInfo,
  DataValue,
  ElementData,
  ElementId,
  Json,
  Point,
  Rect,
  Size,
} from "@galatsa/core";
import type { CommandContext } from "./command.ts";
import type { ElementBox, ElementTypeView } from "./element-type.ts";
import type { DrawContext, TextStyle } from "./draw.ts";
import type { FieldDefinition } from "./fields.ts";
import type { ColorValue, Fill } from "./fill.ts";
import type { ContributionId, ExtensionId, Label } from "./ids.ts";
import type { ToolPointerEvent, ToolSession } from "./tool.ts";
import type { DecodedService, EditorServices } from "./services.ts";
import type { Cancellation, PastedContent } from "./transfer.ts";

/** What the user may do to an element besides moving, stacking, grouping and deleting it. */
export interface ElementCapabilities {
  /** Change the size of the box (also when a group or selection around it is scaled). */
  readonly resize: boolean;
  /** Change the rotation. */
  readonly rotate: boolean;
  /** Change the content (data), through the type's commands, fields and text editing. */
  readonly editContent: boolean;
}

/**
 * Where in-place text editing happens for a text-like element: the renderer's
 * beginTextEdit lays an editable browser element over `box`, styled with
 * `style`, bound to the shared text at data key `key`, using the same line
 * breaks as the drawn text.
 */
export interface TextEditTarget {
  /** Data key of the Y.Text being edited, or of the shared map that holds it (`path`). */
  readonly key: string;
  /**
   * Since 1.26. Where the Y.Text is inside the shared value at `key`: entry
   * names of nested shared maps (a table's cell: `["<row>:<col>"]`). Where
   * the last map has no Y.Text at that entry (two users added its row and
   * its column at the same time), editing makes an empty one. Text edited
   * through a path is never removed when it is left empty: the element is
   * more than this text.
   */
  readonly path?: readonly string[];
  /**
   * Since 1.26. Which of the element's texts this is, as the type names it
   * in `DrawContext.layoutText` (`TextLayoutOptions.part`): the canvas leaves
   * only that part out while it is edited.
   */
  readonly part?: string;
  readonly style: TextStyle;
  /** The text area, in the element's local box. */
  readonly box: Rect;
  /**
   * The box height follows the text: the editor resizes the element in the
   * same undo step as the typing that changed the height (section 3.5).
   */
  readonly autoHeight?: boolean;
  /**
   * Since 1.30. The editing element is at least as tall as `box`, where the
   * box is taller than its text (a text box drawn with a height): a press
   * anywhere in the box is a press in the text, and does not end the editing.
   */
  readonly fill?: boolean;
  /**
   * Since 2.8. The element is something without this text too (a place on a map
   * is a symbol, docs/adr/0082): it stays when the text is left empty, where a
   * text box is removed.
   */
  readonly optional?: boolean;
}

/**
 * Since 1.26. A move out of the text being edited: Tab ("next"), Shift+Tab
 * ("previous"), or an arrow key with the caret at that edge of the text.
 */
export type TextMove = "next" | "previous" | "up" | "down" | "left" | "right";

/** Since 1.26. Where a `TextMove` goes, and where the caret goes in that part. */
export type TextMoveResult =
  | { readonly part: string; readonly caret: "start" | "end" }
  | {
      readonly command: ContributionId;
      readonly args: unknown;
      readonly caret: "start" | "end";
    };

/**
 * The editing part of an element type. `name` is the name of the viewing part
 * it belongs to, in the same extension.
 */
export interface ElementTypeEditing<M> {
  readonly name: string;

  /**
   * The data writes that bring data written in layout `from` up to the current
   * layout, for keys whose meaning changed: keys to set, in their new values.
   * Optional: keys a newer layout added need no upgrade, because readers read
   * a missing key as its default, and that default MUST mean what older layouts
   * implied. Called only before a user's edit of the element, never on load;
   * the host writes the result and the new type version in a transaction of its
   * own that undo does not take back (section 3.8).
   */
  upgrade?(data: ElementData, from: number): ElementData;

  /**
   * The ids of elements and stops the data refers to. The host keeps the
   * envelope's `refs` equal to this whenever a command writes data through it,
   * so copy and paste remap the references (docs/adr/0001, section 3.5).
   */
  references?(model: M): readonly string[];

  /**
   * For text-like types: where in-place editing happens, or null if not now.
   * Since 1.26, with `part`, which of the element's texts (`textPartAt`,
   * `textMove`); without it, the one editing starts in. `services` measures
   * text where the place of a part depends on how the others are laid out.
   */
  textEditing?(
    model: M,
    box: ElementBox,
    part?: string,
    services?: EditorServices,
  ): TextEditTarget | null;
  /**
   * Since 1.26. Which of the element's texts is at a point of its local box
   * (a double click there edits that one), or null for the one `textEditing`
   * gives without a part.
   */
  textPartAt?(
    model: M,
    box: ElementBox,
    point: Point,
    services: EditorServices,
  ): string | null;
  /**
   * Since 1.26. Where Tab, Shift+Tab, or an arrow key at the edge of the text
   * being edited goes (`TextMove`): another part, a command to run first (one
   * undo step) whose value is the part to go on in, or null to stay.
   */
  textMove?(
    model: M,
    box: ElementBox,
    part: string,
    move: TextMove,
  ): TextMoveResult | null;
  /**
   * Since 1.27. What a paste from another program does at a part: in the
   * text being edited there, or with parts picked (`PartSelectionService`,
   * where `part` is the anchor; `picked` true). A command to run (one undo
   * step), or null for the usual paste: plain text into the text being
   * edited, and with parts picked, nothing.
   */
  partPaste?(
    model: M,
    box: ElementBox,
    part: string,
    paste: PastedContent,
    picked: boolean,
  ): { readonly command: ContributionId; readonly args: unknown } | null;

  /**
   * Since 1.31. The tool a double click on the element with the selection
   * tool picks, with the element selected, where none of its text is edited
   * there: the point tool for a free shape (docs/adr/0053). Null, or a tool
   * the mode does not offer: the double click does nothing of its own.
   */
  openTool?(model: M): ContributionId | null;

  /**
   * Since 1.38. Handles of the element's own, which the selection tool shows
   * when it is the only element selected (docs/adr/0063): the two ends of a
   * line. Null or absent: none. Asked each time the selection tool draws.
   */
  handles?(model: M, box: ElementBox): ElementHandles | null;

  /**
   * Since 2.4. What one of the assets the element shows is called in the list
   * of the presentation's files, where the program made it and it has no file
   * name (a map's data, docs/adr/0073-the-map-element.md): a message that may
   * take `{name}`, the name of the element. Undefined: the asset's own name.
   */
  assetLabel?(model: M, asset: AssetId): Label | undefined;

  /**
   * Since 2.5. Assets the program makes from the element's own data, in the
   * background, and keeps with it: a map's piece of the map data for the
   * view it shows (docs/adr/0074-inserting-a-map.md). The editor asks for
   * them and writes them; no command does.
   */
  readonly derived?: readonly DerivedAsset<M>[];

  /**
   * Since 2.5. For a type that may be what a frame shows: an element marked
   * as a background (`core.background`) in a frame that always fills it, as
   * a map does (docs/adr/0074-inserting-a-map.md). Its properties are shown
   * with those of the frame when the frame is selected, and the list of
   * backgrounds leaves it out.
   */
  readonly fillsFrame?: FrameFilling<M>;

  /**
   * Since 2.6. Parts of the element that are picked with a click when it is
   * the one element selected (docs/adr/0078-layers-colours-and-disputed-areas.md):
   * the countries of a map. For what fills a frame, when the frame is.
   */
  readonly picking?: PartPicking<M>;

  /**
   * Since 2.8. For a type whose elements are drawn through points that each have
   * a place of their own: the two ends of a line, the points of a free shape
   * (docs/adr/0082). What lies on a map follows the world point by point where
   * its type says so, and as one thing where it does not.
   */
  readonly points?: ElementPoints<M>;

  /**
   * Since 2.10. For a type that may be what a frame shows (`fillsFrame`) and that
   * areas are drawn on, as on a map (docs/adr/0084): how a new one looks, so that
   * what is under it is seen through it and it can be told from those beside it.
   * `box`, `area` and `others`, the areas that are there, are in the frame's space.
   */
  areaLook?(model: M, box: Rect, area: Rect, others: readonly AreaThere[]): AreaLook;

  /**
   * Since 2.11. For a type that may be what a frame shows (`fillsFrame`) and that
   * has lines and places of its own, as a map has borders, coasts and towns
   * (docs/adr/0085): what a tool that draws on it can go to and go along. Asked for
   * once for each drawing, with `box` in the space of the frame. Null: it has none.
   */
  linesOn?(model: M, box: Rect, use: LinesUse): LinesOn | null;

  /** Limits on what the user may do; the default allows resizing and rotating. */
  readonly capabilities?: Partial<Pick<ElementCapabilities, "resize" | "rotate">>;

  /**
   * The element's adjustable properties, for the editor's properties panel. A
   * field marked `quick` is shown in quick mode too.
   */
  readonly properties?: readonly FieldDefinition<M>[];
  /**
   * Commands the properties panel shows as buttons under the type's fields
   * (docs/adr/0023), run with `{ ids }`, the elements the fields are shown
   * for. A button is shown where the command is offered in the mode, labelled
   * with the command's label, and greyed out where the command would not be
   * accepted for those elements.
   */
  readonly actions?: readonly ContributionId[];
  /**
   * The size an element takes for how it looks now, where that can change
   * without its data being edited (docs/adr/0023): it was pasted into a
   * document whose settings it reads, or those settings changed. A text's
   * height follows its lines. Undefined keeps the size. `services` measures
   * text (`services.text.height` or `services.text.layout`, with the
   * element's id). Since 1.20, it is also called after the element is
   * resized (the resize and scale commands) and after each edit of text in
   * place, and the result may carry `data`: keys derived from how the
   * element is laid out (a text's stored line breaking,
   * docs/adr/0032-same-text-everywhere.md), written with the size. Since
   * 1.30, `cause` says when the user set the size (`FitCause`): `box` is
   * then the size they gave, and the type may keep it (a text box keeps the
   * height it was dragged to as its least height). Without a cause the
   * element only follows how it looks now.
   */
  fitSize?(
    model: M,
    box: ElementBox,
    services: EditorServices,
    cause?: FitCause,
  ): FittedSize | undefined;
}

/**
 * Since 1.30. Why an element is fitted, where the user changed its size:
 * the resize command set it (`from` is the size before), or it was scaled
 * with what is selected (its width and height times `factor`).
 */
export type FitCause =
  | { readonly kind: "resize"; readonly from: Size }
  | { readonly kind: "scale"; readonly factor: number };

/**
 * The size an element takes, and data keys that go with it (since 1.20):
 * written by `fitElementSize` in the same transaction, where they differ.
 */
export interface FittedSize extends Size {
  readonly data?: ElementData;
  /**
   * Since 1.26. Entries of shared maps in the data, derived from how the
   * element is laid out (a table's stored line breaking per cell), by data
   * key and entry name; null removes an entry. Only entries that differ
   * from what is stored are written, so a fit that changes one cell writes
   * one entry. A key that does not hold a shared map, and an entry that
   * holds a shared type, are left alone.
   */
  readonly entries?: {
    readonly [key: string]: { readonly [entry: string]: Json | null };
  };
}

/**
 * Since 2.5. An asset made from an element's own data
 * (docs/adr/0074-inserting-a-map.md). The editor makes it after a command, an
 * undo or a redo here changed the element so that what is stored is not what
 * is wanted, and writes it outside undo, if it still is what is wanted by
 * then. What was made is kept for as long as the document is open, so an undo
 * has it back at once. An element that came in so (a file opened, another
 * user's change) gets it made and shown too, but nothing is written until
 * the user changes something here.
 */
export interface DerivedAsset<M> {
  /** The data key it is stored under. */
  readonly key: string;
  /**
   * What is wanted now, in a word: the same word means that what would be
   * made is the same (a map's view and shape). Null: nothing.
   */
  wanted(model: M, box: ElementBox): string | null;
  /** Whether what is stored is what is wanted. */
  isCurrent(model: M, box: ElementBox): boolean;
  /**
   * Makes it. Rejects with CancelledError when it was stopped, and with
   * another error when it cannot be made; it is then tried again after the
   * next change, and when the network comes back.
   */
  make(model: M, box: ElementBox, work: DerivedWork): Promise<DerivedMade>;
}

/** Since 2.5. What `DerivedAsset.make` is given. */
export interface DerivedWork {
  /** Stopped when the element was changed again, or is gone. */
  readonly cancellation: Cancellation;
  readonly services: EditorServices;
}

/** Since 2.5. What `DerivedAsset.make` gives. */
export interface DerivedMade {
  readonly content: Blob;
  readonly info: Omit<AssetInfo, "byteLength" | "external">;
  /** What is stored under the key, with the asset's id. */
  value(asset: AssetId): DataValue;
}

/** Since 2.5. An element that fills the frame it is the background of (`fillsFrame`). */
export interface FrameFilling<M> {
  /**
   * The data keys that change when an element whose box is `box`, in the
   * frame's space, is given all of a frame of size `frame`, so that what it
   * shows stays where it is and there is more or less of it.
   */
  fill(model: M, box: Rect, frame: Size): ElementData;
}

/**
 * Since 2.6. Parts picked one by one (`ElementTypeEditing.picking`). The
 * selection tool picks with a click, and with Shift another beside those there
 * are; what is picked is in the `parts` service, by the names the type gives.
 */
export interface PartPicking<M> {
  /**
   * The part at a point of the element's local box, or null. `reach` is how
   * far from a small part a press still takes it, in the box's units.
   */
  partAt(
    model: M,
    box: ElementBox,
    point: Point,
    reach: number,
    decoded: DecodedService,
  ): string | null;
  /** Shows over the canvas which parts are picked, in the element's local box. */
  draw(ctx: DrawContext, model: M, box: ElementBox, parts: readonly string[]): void;
  /**
   * The command Delete runs while parts are picked, with `{ id, parts }`, in
   * place of deleting the element. Without it, Delete does nothing then.
   */
  readonly remove?: ContributionId;
  /**
   * Since 2.7. Parts that are moved by themselves: the names on a map. A drag
   * of one that is picked moves those that are, and so do the arrow keys; a
   * drag of any other moves the element.
   */
  readonly move?: PartMoving<M>;
}

/** Since 2.7. How picked parts are moved (`PartPicking.move`). */
export interface PartMoving<M> {
  /** Whether this part can be moved; the others that are picked stay where they are. */
  can(part: string): boolean;
  /** The command that moves them: `{ id, parts, by: [dx, dy] }`, in the box's units. */
  readonly command: ContributionId;
  /** What the element is drawn with while they are dragged, over its data; null where they cannot be. */
  preview(
    model: M,
    box: ElementBox,
    parts: readonly string[],
    by: readonly [dx: number, dy: number],
    decoded: DecodedService,
  ): ElementData | null;
}

/** Since 2.10. How a new area looks on what it is drawn on (`ElementTypeEditing.areaLook`). */
export interface AreaLook {
  readonly fill: Fill;
  readonly outline: ColorValue;
  /** How wide the outline is, and how large a name in the area, in the frame's units. */
  readonly outlineWidth: number;
  readonly textSize: number;
  readonly textColor: ColorValue;
  /** The line round the letters, which parts them from what is under them. */
  readonly textOutline: ColorValue;
}

/** Since 2.10. An area that lies beside a new one, or under it. */
export interface AreaThere {
  readonly box: Rect;
  readonly fill: Fill | null;
}

/** Since 2.11. Who asks for the lines something has (`ElementTypeEditing.linesOn`). */
export interface LinesUse {
  readonly ctx: Pick<CommandContext, "doc" | "services" | "extensions">;
  /** The frame that shows it: the space of all points here. */
  readonly frame: ElementId;
  /** There are more lines now than when they were last asked for, or other ones. */
  changed(): void;
}

/**
 * Since 2.11. The lines and places of something that is drawn on
 * (`ElementTypeEditing.linesOn`). Every answer is given at once, so that a tool can
 * ask with each move of the pointer; before the lines have been read there are none.
 */
export interface LinesOn {
  /**
   * The lines and places within `reach` of a point, one spot on each, the nearest
   * first. Asked for with a reach of 0 where a point goes to nothing.
   */
  near(at: Point, reach: number): readonly LineSpot[];
  /**
   * The way along the lines from one of some spots to one of some others: the nearest
   * that a way leads between. Of several ways the shortest; `turn` asks for another:
   * 1 for the next and so on, then none, and then the first again. Null where nothing
   * is followed: what is nearest is on no line, or the user does not want it.
   *
   * `drawn` is given for the side that closes a shape: the ways (`LineWay.points`) that
   * are in it already, which it does not go back over.
   */
  way(
    from: readonly LineSpot[],
    to: readonly LineSpot[],
    turn: number,
    drawn?: readonly (readonly Point[])[],
  ): LineWay | null;
  /** The tool is done with them. */
  close(): void;
}

/** Since 2.11. A point on a line, or a place, that what is drawn goes to. */
export interface LineSpot {
  readonly at: Point;
  readonly kind: "line" | "place";
}

/** Since 2.11. A way along lines (`LinesOn.way`). */
export interface LineWay {
  readonly from: LineSpot;
  readonly to: LineSpot;
  /** What lies between the two; null: both are on lines, and none leads from one to the other. */
  readonly points: readonly Point[] | null;
}

/** Since 2.8. An element's box in some space: top-left corner of the unturned box, size, rotation. */
export interface PlacedElement extends Rect {
  readonly rot: number;
}

/** Since 2.8. A point an element is drawn through, with the handles of the curves into and out of it. */
export interface DrawnPoint extends Point {
  readonly in?: Point;
  readonly out?: Point;
}

/** Since 2.8. The points an element is drawn through (`ElementTypeEditing.points`). */
export interface DrawnPoints {
  /**
   * "ends": two points, one run, and what is between them is the type's own.
   * "runs": every point the element has.
   */
  readonly form: "ends" | "runs";
  readonly runs: readonly (readonly DrawnPoint[])[];
  /**
   * What the first point of the first run and the last of the last are fastened
   * to, and so follow (docs/adr/0063); null where they are free.
   */
  readonly fastenedTo?: readonly [first: ElementId | null, last: ElementId | null];
  /**
   * Since 2.10. Every run is closed: the element is one or more areas, with or
   * without holes (docs/adr/0084). A map that cuts the world open where one lies
   * then draws it in other runs than it was made with.
   */
  readonly isArea?: boolean;
}

/** Since 2.8. How the points of an element are read and moved. */
export interface ElementPoints<M> {
  /**
   * The points, in the space `place` is in. Null: this element is moved as one
   * thing, as one is whose `data` has points a later version wrote that would be
   * lost if they were written again.
   */
  at(model: M, place: PlacedElement, data: ElementData): DrawnPoints | null;
  /**
   * The element with its points elsewhere, in the same space: as many as `at`
   * gave, in the same order. Since 2.10, for an area (`DrawnPoints.isArea`), any
   * number of closed runs of any length. Null where it cannot be drawn so.
   */
  moveTo(
    model: M,
    place: PlacedElement,
    runs: DrawnPoints["runs"],
  ): { readonly place: PlacedElement; readonly data: ElementData } | null;
}

export type AnyElementEditing = ElementTypeEditing<unknown>;

/** Builds the editing part for a view, with the view's model type. */
export function defineElementEditing<M>(
  view: ElementTypeView<M>,
  editing: Omit<ElementTypeEditing<M>, "name">,
): ElementTypeEditing<M> {
  return { name: view.name, ...editing };
}

/** Both parts of a loaded element type. */
export interface RegisteredElementType {
  readonly id: ContributionId;
  readonly extension: ExtensionId;
  readonly view: ElementTypeView<unknown>;
  readonly editing: AnyElementEditing | undefined;
}

/** Since 1.38. Handles of an element's own (`ElementTypeEditing.handles`). */
export interface ElementHandles {
  /** Where they stand, in the element's local box (unturned, origin at its top-left corner). */
  readonly points: readonly Point[];
  /**
   * The selection box's handles (corners, sides, the rotation handle) are
   * shown too. Default false: these are the element's only handles.
   */
  readonly box?: boolean;
  /**
   * A press on handle `index`: the drag is the type's from here to the
   * release. It previews through a gesture of `session` and ends in a
   * command, as a tool does. `id` is the element.
   */
  drag(
    session: ToolSession,
    id: ElementId,
    index: number,
    event: ToolPointerEvent,
  ): HandleDrag;
}

/** Since 1.38. A drag of an element's own handle (`ElementHandles.drag`). */
export interface HandleDrag {
  move(event: ToolPointerEvent): void;
  /** The handle was let go; `event` is where. */
  end(event: ToolPointerEvent): void;
  /** Escape, or the pointer was taken: nothing changes. */
  cancel(): void;
  /** Draws over the canvas while the drag lasts, as a tool's overlay. */
  drawOverlay?(
    ctx: DrawContext,
    inSpace?: (space: ElementId | null) => DrawContext,
  ): void;
}
