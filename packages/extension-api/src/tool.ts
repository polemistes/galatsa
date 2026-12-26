// SPDX-License-Identifier: GPL-3.0-or-later

// Tools: pointer and keyboard interaction on the canvas. A tool turns input into
// commands; it never writes to the document itself. See
// docs/adr/0005-extension-interface.md, section 5.

import type { ElementId, Point } from "@galatsa/core";
import type {
  CommandEnvironment,
  CommandOutcome,
  ExtensionLookup,
  Gesture,
} from "./command.ts";
import type { DrawContext } from "./draw.ts";
import type { ContributionId, IconRef, Label, Shortcut } from "./ids.ts";

export interface Modifiers {
  readonly shift: boolean;
  readonly alt: boolean;
  readonly ctrl: boolean;
  readonly meta: boolean;
  /** Ctrl on Windows and Linux, Cmd on macOS. */
  readonly mod: boolean;
}

export interface ToolPointerEvent {
  /** Position in CSS pixels, relative to the canvas. */
  readonly screen: Point;
  /**
   * The same position on the canvas, in root space (world units). It is
   * exact to well under a pixel wherever |world| * zoom stays within the
   * precision budget (docs/adr/0001, section 7); deep in a frame far from the
   * root it is not, and tools that must be exact there use `local`.
   */
  readonly world: Point;
  /**
   * The same position in the camera's own space: the frame the camera is
   * anchored in, or the root. Exact at any zoom, because the camera keeps its
   * numbers small there. Convert it to another space with
   * `services.scene.offset`. The editor always gives it; it is optional so
   * that events built by hand (tests) need not.
   */
  readonly local?: SpacePoint;
  readonly pointerType: "mouse" | "pen" | "touch";
  /** 0 primary, 1 middle, 2 secondary, as in DOM pointer events. */
  readonly button: number;
  /** 0 to 1; 0.5 for devices without pressure. */
  readonly pressure: number;
  readonly modifiers: Modifiers;
  /**
   * Since 1.37. The positions the pointer passed since the last event the
   * tool was given, oldest first, without this one: a browser gives one
   * move event per frame and folds the others into it (coalesced events),
   * so a fast stroke of a pen has gaps without them (docs/adr/0062). A tool
   * that draws a line through every position reads them; others need not.
   * Absent or empty when there were none.
   */
  readonly samples?: readonly ToolPointerSample[];
}

/** Since 1.37. A position the pointer passed between two events (`ToolPointerEvent.samples`). */
export interface ToolPointerSample {
  readonly screen: Point;
  readonly world: Point;
  /** As `ToolPointerEvent.local`. */
  readonly local?: SpacePoint;
  readonly pressure: number;
}

/** A point in the local space of a container (or the root, `space` null). */
export interface SpacePoint {
  readonly space: ElementId | null;
  readonly x: number;
  readonly y: number;
}

export interface ToolKeyEvent {
  /** A `KeyboardEvent.key` value. */
  readonly key: string;
  readonly modifiers: Modifiers;
  readonly repeat: boolean;
}

/**
 * Since 2.5. A move of a view (`ToolHandler.moveView`): what was at `from` is
 * now at `to`, and everything is `factor` times as large (1 for a pan).
 */
export interface ToolViewMove {
  readonly from: ToolViewPoint;
  readonly to: ToolViewPoint;
  readonly factor: number;
}

/** Since 2.5. A place on the canvas, as in `ToolPointerEvent`. */
export interface ToolViewPoint {
  readonly screen: Point;
  readonly world: Point;
  readonly local: SpacePoint;
}

/** Cursor names, as in CSS. */
export type Cursor =
  | "default"
  | "crosshair"
  | "text"
  | "move"
  | "grab"
  | "grabbing"
  | "pointer"
  | "not-allowed"
  /** Resizing along a diagonal, an axis (since 1.2). */
  | "nwse-resize"
  | "nesw-resize"
  | "ns-resize"
  | "ew-resize";

/** What the editor gives a tool while it is the current tool. */
export interface ToolSession {
  /** The current editor state: the document, its undo manager, and the editor's services. */
  environment(): CommandEnvironment;
  /** Runs a command (one undo step), like a menu or a shortcut would. */
  run<R = unknown>(command: ContributionId, args?: unknown): CommandOutcome<R>;
  /**
   * Whether `run(command, args)` would be accepted now, as a menu greys out
   * an entry: a tool offers only what its commands would do (the selection
   * tool shows a handle only where its command is enabled). Since 1.2.
   */
  isEnabled(command: ContributionId, args?: unknown): boolean;
  /**
   * The loaded extensions: element types and what the user may do to an
   * element (`capabilitiesOf`, `planScale`), so that a preview shows what the
   * command it ends in will do. Since 1.2.
   */
  readonly extensions: ExtensionLookup;
  /**
   * Starts a gesture: a drag previews its result without changing the
   * document, and ends in one command (one undo step) or in nothing.
   */
  gesture(): Gesture;
  /** Device pixels per world unit at the current zoom. */
  scale(): number;
  /** Asks the renderer to draw the tool's overlay again. */
  requestOverlay(): void;
  /**
   * Starts in-place text editing of an element (the renderer's
   * beginTextEdit). Since 1.26, `part` names which of its texts
   * (`ElementTypeEditing.textEditing`), and `caret` where the caret goes.
   */
  editText(id: ElementId, part?: string, caret?: "start" | "end"): void;
  setCursor(cursor: Cursor): void;
  /** The tool is done; the editor switches back to the default tool. */
  done(): void;
}

/**
 * The live part of a tool, created when the user picks it. Handlers that
 * return a boolean return true if they used the event.
 */
export interface ToolHandler {
  pointerDown?(event: ToolPointerEvent): void;
  pointerMove?(event: ToolPointerEvent): void;
  pointerUp?(event: ToolPointerEvent): void;
  /** The gesture was interrupted (another app took the pointer, Escape). */
  pointerCancel?(): void;
  keyDown?(event: ToolKeyEvent): boolean;
  keyUp?(event: ToolKeyEvent): boolean;
  /**
   * Draws previews (a rubber band, the outline of a shape being drawn) in root
   * space, above the document. Called by the renderer after requestOverlay.
   * `inSpace` gives a context that draws in the local space of a container
   * (null: the root) instead, exact at any zoom where root space is not (deep
   * in a frame far from the root, docs/adr/0009): guides drawn where they
   * were computed (since 1.16). Optional so that calls made by hand (tests)
   * need not give it; the editor always does.
   */
  drawOverlay?(
    ctx: DrawContext,
    inSpace?: (space: ElementId | null) => DrawContext,
  ): void;
  /**
   * Since 2.5. The user moves the view of the canvas with the wheel, a
   * trackpad or two fingers. A tool that shows a view of its own (what a map
   * shows, docs/adr/0074-inserting-a-map.md) may take it: true, and the
   * canvas stays where it is.
   */
  moveView?(move: ToolViewMove): boolean;
  /**
   * Since 2.5. The presentation is about to be saved, shown, exported or
   * closed: a tool that holds back a change until the user is done writes it
   * now. The tool may stay the current one.
   */
  settle?(): void;
  /** The user picked another tool; drop any preview. */
  stop?(): void;
  /**
   * Whether a press of the primary button here would take something of the
   * tool's own (a handle, a padlock, the box of the selection that a drag
   * moves), not the canvas under it. The editor asks before it gives the
   * press to the tool: a double click on such a place is not one on empty
   * canvas (docs/adr/0019). Without it, nothing is the tool's own.
   */
  ownsPress?(event: ToolPointerEvent): boolean;
  /**
   * Something else took the user's attention (a context menu opened): hide
   * what is shown only until the next press, such as a padlock (docs/adr/0019).
   */
  dismiss?(): void;
}

export interface ToolDefinition {
  /** Tool name; the tool id is "<extension id>/<name>". */
  readonly name: string;
  readonly label: Label;
  /** Longer text for its tooltip, as a command's `description`. */
  readonly description?: Label;
  readonly icon?: IconRef;
  /** Picks the tool. */
  readonly shortcuts?: readonly Shortcut[];
  /** Offered in quick mode too. Every tool is offered in advanced mode. */
  readonly quick?: boolean;
  /**
   * Where in the toolbar it goes: tools with the same group stand together.
   * In advanced mode, a group of several tools is one button that shows the
   * last one used, with a menu of them all (docs/adr/0047).
   */
  readonly group?: string;
  /**
   * Since 1.37. The tool's group is one button with a menu in quick mode
   * too, as every group of several tools is in advanced mode: for tools
   * picked one after another while working, such as the pen, the
   * highlighter and the eraser (docs/adr/0062). One tool of the group that
   * asks for it is enough.
   */
  readonly folded?: boolean;
  /**
   * Offered in the toolbar's Insert menu instead of as a button of its own:
   * for what is inserted less often, such as a table or a chart (since 1.25,
   * docs/adr/0047).
   */
  readonly insert?: boolean;
  /**
   * Since 2.5. In no menu, toolbar or search: a command picks it for what is
   * selected (choosing what a map shows, docs/adr/0074-inserting-a-map.md).
   */
  readonly unlisted?: boolean;
  readonly cursor?: Cursor;
  /**
   * The commands the tool runs (with arguments of its own, from a drag or a
   * click), so that the check that every command can be reached with the
   * mouse and the keyboard knows where they are reached (docs/adr/0026).
   * Since 1.17.
   */
  readonly commands?: readonly ContributionId[];
  start(session: ToolSession): ToolHandler;
}
