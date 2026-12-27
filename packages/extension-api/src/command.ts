// SPDX-License-Identifier: GPL-3.0-or-later

// Commands and the command registry. Every change a user makes to a document
// goes through a command, and one command is one undo step. See
// docs/adr/0005-extension-interface.md, section 4.

import {
  roots,
  valueFromY,
  yLookupBefore,
  type DocumentUndoManager,
} from "@galatsa/core/ydoc";
import {
  Resolver,
  type DataValue,
  type ElementData,
  type ElementId,
  type Point,
} from "@galatsa/core";
import * as Y from "yjs";
import type { ElementCapabilities, RegisteredElementType } from "./element-editing.ts";
import type { ElementFacts } from "./host.ts";
import {
  availableIn,
  messageKey,
  normalizeShortcut,
  type ContributionId,
  type ExtensionId,
  type IconRef,
  type Label,
  type Mode,
  type Shortcut,
} from "./ids.ts";
import { extensionMessages } from "./messages/index.ts";
import { servicesFor, type EditorServices, type PreviewChanges } from "./services.ts";

/**
 * What a command runs against: one document, its undo manager, and the
 * editor's services. The editor builds one for each call; tests build their own.
 */
export interface CommandEnvironment {
  readonly doc: Y.Doc;
  /** The document's undo manager (createUndoManager in @galatsa/core/ydoc). */
  readonly undo: DocumentUndoManager;
  readonly services: EditorServices;
}

/** What commands, tools and panels may ask about the loaded extensions. */
export interface ExtensionLookup {
  /** Both parts of an element type id, if its extension is loaded. */
  elementType(type: string): RegisteredElementType | undefined;
  /** What the user may do to an element of this type and layout version. */
  capabilities(element: ElementFacts): ElementCapabilities;
}

/**
 * What an undo step is, as the editor names it ("Undo move"). Steps made by a
 * command carry the command's id and step label; other steps (typing through
 * an editor binding) carry neither.
 */
export interface HistoryStep {
  readonly command?: ContributionId;
  /** The command's `undoLabel`, or its `label` when it has none. */
  readonly label?: Label;
}

/** Undo and redo, as commands may use them. */
export interface History {
  /** False while a gesture or a command step is open on this document. */
  canUndo(): boolean;
  canRedo(): boolean;
  /** Undoes the last step; false if it cannot now. */
  undo(): boolean;
  redo(): boolean;
  /**
   * The step the next undo takes back, or null if there is none. Yjs skips a
   * step that would change nothing (everything it did was overwritten by
   * others), so the step undone may then be an earlier one.
   */
  undoStep(): HistoryStep | null;
  /** The step the next redo makes again, or null if there is none. */
  redoStep(): HistoryStep | null;
}

export interface CommandContext extends CommandEnvironment {
  readonly extensions: ExtensionLookup;
  /** The current mode (from the mode service). */
  readonly mode: Mode;
  readonly history: History;
  /**
   * Runs another command as part of this one: same undo step, and its failure
   * fails this command. Throws CommandError if it is unknown or disabled.
   */
  run<R = unknown>(command: ContributionId, args?: unknown): R;
}

/**
 * A command. `A` is its argument, `R` its result.
 *
 * `execute` is synchronous. Asynchronous work (reading a file, hashing an
 * asset, decoding an image) happens before the command runs, and its result is
 * the argument. `execute` changes the document only through the operations of
 * @galatsa/core/ydoc (and `edit()` for in-place edits and for batching writes
 * that create nothing into one transaction), never with `doc.transact`:
 * operations that create records refuse to run inside another transaction, and
 * a transaction with another origin would not be undoable.
 */
export interface CommandDefinition<A = unknown, R = unknown> {
  /** Command name; the command id is "<extension id>/<name>". */
  readonly name: string;
  readonly label: Label;
  /**
   * The name of the undo step the command makes, for "Undo ..." and "Redo
   * ..." in menus: a noun phrase ("move" rather than "Move"), because
   * languages such as Norwegian word the two differently ("Flytt", "Angre
   * flytting"). Default: `label`.
   */
  readonly undoLabel?: Label;
  /** Longer text for tooltips and the command search. */
  readonly description?: Label;
  /** An icon of the program's icon set; the toolbar falls back to the command's name. */
  readonly icon?: IconRef;
  readonly shortcuts?: readonly Shortcut[];
  /**
   * Since 1.33. Shortcuts that hold only while a text of the command's own
   * extension's element type is edited in place (docs/adr/0057): there they
   * come before every other binding of the key, the program's too (Ctrl+K
   * makes a link while a text is edited, and is the command search
   * elsewhere). The command runs the way a shortcut runs it and finds the
   * text through the `text` service.
   */
  readonly textShortcuts?: readonly Shortcut[];
  /** Offered in quick mode too. Every command is offered in advanced mode. */
  readonly quick?: boolean;
  /**
   * The toolbar group the command has a button in (docs/adr/0016): commands
   * with the same group stand together, groups in the order their first
   * command was registered. The button runs the command the way a shortcut
   * does, with the selection as its elements, and is shown while the mode
   * offers the command and `visible` allows it. Without it, no button.
   */
  readonly toolbar?: string;
  /**
   * Offered where the canvas is empty (docs/adr/0019): in the context menu of
   * a right click on empty canvas and, with `doubleClick`, run by a double
   * click there. Without it, neither.
   */
  readonly canvas?: CanvasAction<A>;
  /**
   * A button in the small toolbar over the selection (docs/adr/0019). The
   * button runs the command the way a shortcut does, with the selection as
   * its elements (`{ ids }`), is shown while the mode offers the command and
   * `visible` allows it, and is greyed out when the command would be refused.
   * A command with `active` shows it as pressed while that holds (something
   * that is on for the selection). It needs an `icon` of the program's icon
   * set (or a name that is one).
   */
  readonly selectionToolbar?: SelectionToolbarButton;
  /**
   * Since 1.30. A button in the toolbar over a text while it is edited in
   * place (docs/adr/0052), for a command of the extension of the element
   * type whose text it is (bold, a list). The button runs the command the
   * way a shortcut does: the command finds the text and its selection
   * through the `text` service. It is shown while the mode offers the
   * command and `visible` allows it, greyed out when the command would be
   * refused, and with `active`, pressed while that holds (the selected
   * characters are bold). It needs an `icon` of the program's icon set (or
   * a name that is one).
   */
  readonly textToolbar?: TextToolbarButton;
  /**
   * An entry in the context menu of a selection (a right click on an
   * element or a frame), after the editor's own entries: "Use as background"
   * on an image (docs/adr/0021), "Add to the path" and "Zoom here"
   * (docs/adr/0020). It runs the command the way a shortcut does, with the
   * selection as its elements (`{ ids }`), and is shown only while the mode
   * offers the command, `visible` allows it and the command would be
   * accepted for the selection.
   */
  readonly selectionMenu?: SelectionMenuEntry;
  /**
   * Offered in the command search (docs/adr/0026), run the way a shortcut
   * runs it, with the selection as its elements (`{ ids }`). A command with
   * shortcuts, a toolbar button, a place on empty canvas, a button or entry
   * for the selection, or a button among its element type's `actions`, is
   * offered there anyway; this is for a command that runs that way and has
   * none of them ("New path"). Commands that need arguments of their own
   * (a move by an offset, a field's value) leave it out: the tool, panel or
   * field that gives them the arguments reaches them. Since 1.17.
   */
  readonly search?: boolean;
  /**
   * A building block that no part of the interface runs itself, for other
   * commands and tools to run with arguments of their own (moving elements
   * into a container without moving them on the canvas, inserting an image
   * whose bytes are stored already). The check that every command can be
   * reached with the mouse and the keyboard leaves it out (docs/adr/0026).
   * Since 1.17.
   */
  readonly internal?: boolean;
  /**
   * Makes this command a follow-up of another (docs/adr/0020): each time the
   * command with this id has run and succeeded, from anywhere, this one runs
   * right after it, in the same undo step, with `{ args, result }` of the
   * command it follows as its arguments, if `enabled` allows it then.
   */
  readonly follows?: ContributionId;
  /**
   * False for commands that do not change the document themselves (camera,
   * panels, mode, selection, undo and redo): they run without an undo step of
   * their own. Commands they run that do change the document are each one undo
   * step, taken back if they fail. Default true.
   */
  readonly undoable?: boolean;
  /** Whether the command can run now, with these arguments. Default: always. */
  enabled?(ctx: CommandContext, args: A | undefined): boolean;
  /** Whether menus and toolbars show it now. Default: always. */
  visible?(ctx: CommandContext): boolean;
  /**
   * For a command that switches something on and off (a panel, or something
   * for the selection): whether it is on now, so its button in the toolbar,
   * in the toolbar over the selection, or in the one over the text being
   * edited, shows as pressed (docs/adr/0016, docs/adr/0019, docs/adr/0052).
   */
  active?(ctx: CommandContext): boolean;
  execute(ctx: CommandContext, args: A): R;
}

/**
 * A place on empty canvas the user pointed at: a right click, a double
 * click (docs/adr/0019).
 */
export interface CanvasPlace {
  /** The point in root space. */
  readonly world: Point;
  /**
   * The frame the point is in: the one on top there that the user can put
   * elements into (seen and not locked), or null for the canvas.
   */
  readonly frame: ElementId | null;
  /** The same point in the space of `frame` (the root's when it is null). */
  readonly local: Point;
  /** CSS pixels per root unit, the camera's zoom. */
  readonly zoom: number;
}

/** How a command is offered on empty canvas (`CommandDefinition.canvas`). */
export interface CanvasAction<A = unknown> {
  /**
   * Entries with the same group stand together in the menu, groups in the
   * order their first command was registered. Default: a group of its own.
   */
  readonly group?: string;
  /** The menu entry's text; default: the command's `label`. */
  readonly label?: Label;
  /** The command's arguments for this place. Without it, it runs without arguments. */
  args?(place: CanvasPlace): A;
  /**
   * The command makes an element with text and returns its id: editing of
   * the text in place begins at once, as with the text tool.
   */
  readonly editsText?: boolean;
  /**
   * A double click on empty canvas with the selection tool runs it (on a
   * frame's background, in the frame). Where several commands say so, the
   * one registered first is used.
   */
  readonly doubleClick?: boolean;
}

/** A command's button over the selection (`CommandDefinition.selectionToolbar`). */
export interface SelectionToolbarButton {
  /** The button's tooltip; default: the command's `description` or `label`. */
  readonly label?: Label;
}

/** A command's button over the text being edited (`CommandDefinition.textToolbar`). Since 1.30. */
export interface TextToolbarButton {
  /** The button's tooltip; default: the command's `description` or `label`. */
  readonly label?: Label;
}

/** A command's entry in the context menu of a selection (`CommandDefinition.selectionMenu`). */
export interface SelectionMenuEntry {
  /**
   * Entries with the same group stand together, after the editor's own,
   * groups in the order their first command was registered. Default: a
   * group of its own.
   */
  readonly group?: string;
  /** The entry's text; default: the command's `label`. */
  readonly label?: Label;
  /**
   * Since 2.10. The entry's text where it is to say what it is for now, in the
   * user's language ("Make a shape of Norway"); undefined: `label`.
   */
  text?(ctx: CommandContext): string | undefined;
}

/** What a follow-up command (`CommandDefinition.follows`) gets as its arguments. */
export interface FollowUpArgs<A = unknown, R = unknown> {
  /** The arguments the command it follows ran with. */
  readonly args: A | undefined;
  /** What that command returned. */
  readonly result: R;
}

/**
 * Since 1.38. Work that ends every command, inside its undo step
 * (docs/adr/0063): a line whose end is fastened to an element is put back on
 * it after a command moved the element, so that one undo takes back both.
 * It runs once after each outermost command that is an undo step (after the
 * command's follow-ups), with the ids of the elements that command moved:
 * whose position, size or rotation it changed, that it put in another
 * container, created, deleted or restored. Since 2.5 also with those whose
 * data or `ext` it changed (`edited`; a created element is in `moved`),
 * and so also after a command that moved none (`moved` is then empty). Not
 * after one that did neither. It
 * writes through the operations a command uses. If it throws, the command is
 * done again without it, as when a follow-up fails (`FollowUpError`).
 *
 * Since 2.8 (docs/adr/0082) they run in stages, and each is given what those
 * before it moved and changed as well: a place on a map that shows another part
 * of the world is moved first, and then the end of a line that is fastened to
 * it. What one writes is not given to it again, nor to those before it.
 */
export interface AfterCommand {
  /** Its name; its id is "<extension id>/<name>". */
  readonly name: string;
  /**
   * Since 2.8. "first": decides where elements are. "last": writes down where
   * they came to be. Without it, between the two: follows what was moved.
   * Within a stage, in the order they were registered.
   */
  readonly stage?: "first" | "last";
  run(
    ctx: CommandContext,
    moved: ReadonlySet<ElementId>,
    edited: ReadonlySet<ElementId>,
    command: CommandDone,
  ): void;
}

/** Since 2.8. What `AfterCommand` may ask about the command it ends. */
export interface CommandDone {
  /** What the command itself moved and changed, without what was done after it. */
  readonly moved: ReadonlySet<ElementId>;
  readonly edited: ReadonlySet<ElementId>;
  /** The document's elements as they were before the command. */
  readonly before: ElementsThen;
}

/** Since 2.8. The elements of a document at some moment. */
export interface ElementsThen {
  /**
   * Which there were, where, and what they were in. Before a command, what it
   * deleted is as after it: the delete marks are read as they are now.
   */
  readonly resolver: Resolver;
  /**
   * An element's data. Before a command, a shared text or map that it changed
   * inside is as after it; a value put in whole is the one from before.
   */
  data(id: ElementId): ElementData;
  /** A value of an element's `ext`, or null. */
  ext(id: ElementId, slot: string): DataValue;
}

/** A follow-up that cannot work as written (`CommandRegistry.followProblems`). */
export interface FollowProblem {
  readonly command: ContributionId;
  readonly follows: ContributionId;
  /** "unknown": no such command is registered; "ring": the follow-ups come back to it. */
  readonly problem: "unknown" | "ring";
}

/** A follow-up command failed; the command it followed is taken back with it. */
export class FollowUpError extends Error {
  readonly follower: ContributionId;

  constructor(follower: ContributionId, cause: unknown) {
    super(`The follow-up ${follower} failed`, { cause });
    this.name = "FollowUpError";
    this.follower = follower;
  }
}

/** Identity function that infers a command's argument and result types. */
export function defineCommand<A = undefined, R = void>(
  definition: CommandDefinition<A, R>,
): CommandDefinition<A, R> {
  return definition;
}

/** A command as the registry holds it. */
export interface RegisteredCommand {
  readonly id: ContributionId;
  readonly extension: ExtensionId;
  readonly definition: CommandDefinition;
}

export type CommandOutcome<R = unknown> =
  | { readonly ok: true; readonly value: R }
  | {
      readonly ok: false;
      readonly reason: "unknown" | "disabled" | "failed";
      readonly error?: unknown;
    };

/** Thrown by CommandContext.run when the nested command cannot run. */
export class CommandError extends Error {
  readonly command: ContributionId;
  readonly reason: "unknown" | "disabled";

  constructor(command: ContributionId, reason: "unknown" | "disabled") {
    super(
      `Command ${command} is ${reason === "unknown" ? "not registered" : "disabled"}`,
    );
    this.name = "CommandError";
    this.command = command;
    this.reason = reason;
  }
}

/**
 * A drag, or a continuous control (a slider, a colour being dragged), that
 * ends in one command. While it runs, the editor draws a preview and the
 * document is not changed; `commit` runs the command once, as one undo step;
 * `cancel` changes nothing. Other commands may run meanwhile, each as its own
 * step; undo and redo wait until the gesture ends.
 */
export interface Gesture {
  /** True until commit or cancel. */
  readonly active: boolean;
  /** Replaces the preview (positions, sizes, rotations, data values). */
  preview(changes: PreviewChanges): void;
  /** Ends the gesture by running `command` once, as one undo step. */
  commit<R = unknown>(command: ContributionId, args?: unknown): CommandOutcome<R>;
  /** Ends the gesture without changing anything. */
  cancel(): void;
}

/** A shortcut that two commands claim; the first registered keeps it. */
export interface ShortcutConflict {
  readonly shortcut: Shortcut;
  readonly kept: ContributionId;
  readonly ignored: ContributionId;
}

/**
 * The keys of an element record that say where it is, or whether it is
 * there: a command that writes one of them moved the element (`AfterCommand`).
 */
const PLACE_KEYS: ReadonlySet<string> = new Set([
  "parent",
  "pos",
  "rebase",
  "size",
  "rot",
  "dissolved",
  "purged",
]);

/** The keys that hold what an element is made of, and what extensions keep on it. */
const CONTENT_KEYS: ReadonlySet<string> = new Set(["data", "ext"]);

const STAGES = ["first", undefined, "last"] as const;

/** The elements that changed while a command ran, and what they were before. */
class ElementsNoted {
  #moved = new Set<ElementId>();
  #edited = new Set<ElementId>();
  /** The first value of each key that changed; null for elements that were not there. */
  readonly #own = new Map<ElementId, Map<string, unknown> | null>();
  readonly #content = new Map<string, Map<string, unknown>>();
  readonly #doc: Y.Doc;
  #before: ElementsThen | null = null;

  constructor(doc: Y.Doc) {
    this.#doc = doc;
  }

  readonly note = (events: Y.YEvent<Y.AbstractType<unknown>>[]): void => {
    const { elements } = roots(this.#doc);
    for (const event of events) {
      const [id, key] = event.path;
      if (event.target === elements) {
        for (const [made, { action }] of event.keys) {
          this.#moved.add(made);
          if (action === "add" && !this.#own.has(made)) this.#own.set(made, null);
        }
      } else if (typeof id !== "string") continue;
      else if (key === undefined) {
        // The element's own keys: those of where it is, and its content
        // put in whole.
        for (const [k, { oldValue }] of event.keys) {
          if (PLACE_KEYS.has(k)) this.#moved.add(id);
          else if (CONTENT_KEYS.has(k)) this.#edited.add(id);
          if (this.#own.get(id) === null) continue;
          remember(this.#own as Map<string, Map<string, unknown>>, id, k, oldValue);
        }
      } else if (key === "deleted") this.#moved.add(id);
      else if (typeof key === "string" && CONTENT_KEYS.has(key)) {
        this.#edited.add(id);
        if (event.path.length > 2) continue;
        for (const [k, { oldValue }] of event.keys)
          remember(this.#content, `${key} ${id}`, k, oldValue);
      }
    }
  };

  /** What was moved and edited since the last time it was asked. */
  take(): { readonly moved: Set<ElementId>; readonly edited: Set<ElementId> } {
    const taken = { moved: this.#moved, edited: this.#edited };
    this.#moved = new Set();
    this.#edited = new Set();
    return taken;
  }

  /** The elements as they were before the first change; to be asked once the command is done. */
  get before(): ElementsThen {
    if (this.#before !== null) return this.#before;
    const doc = this.#doc;
    // What is written from now on is after the command too, and is noted: the
    // lookup reads the notes when it is asked.
    const own = this.#own;
    const content = this.#content;
    const map = (id: ElementId, key: "data" | "ext"): Y.Map<unknown> | undefined => {
      const old = own.get(id);
      const value =
        old?.has(key) === true ? old.get(key) : roots(doc).elements.get(id)?.get(key);
      return old !== null && value instanceof Y.Map ? value : undefined;
    };
    let resolver: Resolver | null = null;
    this.#before = {
      get resolver() {
        return (resolver ??= new Resolver(yLookupBefore(doc, own)));
      },
      data(id) {
        const out: ElementData = {};
        const old = content.get(`data ${id}`);
        const put = (key: string, value: unknown): void => {
          Object.defineProperty(out, key, {
            value: valueFromY(value),
            enumerable: true,
            writable: true,
            configurable: true,
          });
        };
        for (const [key, value] of map(id, "data")?.entries() ?? [])
          if (old?.has(key) !== true) put(key, value);
        for (const [key, value] of old ?? []) if (value !== undefined) put(key, value);
        return out;
      },
      ext(id, slot) {
        const old = content.get(`ext ${id}`);
        const value = old?.has(slot) === true ? old.get(slot) : map(id, "ext")?.get(slot);
        return value === undefined ? null : valueFromY(value);
      },
    };
    return this.#before;
  }
}

/** Keeps the first value noted for a key. */
function remember(
  all: Map<string, Map<string, unknown>>,
  id: string,
  key: string,
  value: unknown,
): void {
  let known = all.get(id);
  if (known === undefined) all.set(id, (known = new Map<string, unknown>()));
  if (!known.has(key)) known.set(key, value);
}

/** Key of a step's command and label in the meta map of a Yjs stack item. */
const STEP_META = "galatsa:step";

type StackItem = DocumentUndoManager["undoStack"][number];

function stepOf(item: StackItem | undefined): HistoryStep | null {
  if (item === undefined) return null;
  return (item.meta.get(STEP_META) as HistoryStep | undefined) ?? {};
}

/** Undo managers whose steps keep their meta when they move between the stacks. */
const carrying = new WeakSet<DocumentUndoManager>();

/**
 * Yjs makes a new stack item when a step is undone (on the redo stack) or
 * redone (on the undo stack), with empty meta. This copies the meta of the step
 * being undone or redone to the new item, so that a step keeps its name.
 */
function carryMeta(undo: DocumentUndoManager): void {
  if (carrying.has(undo)) return;
  carrying.add(undo);
  undo.on("stack-item-added", (event: { stackItem: StackItem }) => {
    const from = undo.currStackItem;
    if ((!undo.undoing && !undo.redoing) || from === null || from === event.stackItem)
      return;
    for (const [key, value] of from.meta) event.stackItem.meta.set(key, value);
  });
}

/** Restores the redo stack after a failed command was taken back. */
function takeBack(
  undo: DocumentUndoManager,
  redo: DocumentUndoManager["redoStack"],
): void {
  undo.undo();
  undo.redoStack = redo;
}

/**
 * The command registry. The extension host fills it from the extensions'
 * contributions; the editor builds menus, toolbars, the command search and the
 * keyboard map from it, and runs every user action through `execute`.
 */
export class CommandRegistry {
  readonly #commands = new Map<ContributionId, RegisteredCommand>();
  readonly #lookup: ExtensionLookup;
  /** Undo managers whose document has a command step open (inside group()). */
  readonly #open = new Set<DocumentUndoManager>();
  /** The commands whose follow-ups are running now, outermost first. */
  readonly #following: ContributionId[] = [];
  /** Documents where a command runs again without its follow-ups, after one failed. */
  readonly #followUpsOff = new Set<DocumentUndoManager>();
  /** The running gesture of each undo manager (each document). */
  readonly #gestures = new WeakMap<DocumentUndoManager, Gesture>();
  /** What ends every command (`AfterCommand`), in registration order. */
  readonly #after = new Map<
    ContributionId,
    { extension: ExtensionId; definition: AfterCommand }
  >();

  constructor(lookup: ExtensionLookup) {
    this.#lookup = lookup;
  }

  /** Adds a command; throws if its id is taken. Returns a function that removes it. */
  register(extension: ExtensionId, definition: CommandDefinition): () => void {
    const id = `${extension}/${definition.name}`;
    if (this.#commands.has(id)) throw new Error(`Command ${id} is registered already`);
    const entry: RegisteredCommand = { id, extension, definition };
    this.#commands.set(id, entry);
    return () => {
      if (this.#commands.get(id) === entry) this.#commands.delete(id);
    };
  }

  /** Adds work that ends every command (`AfterCommand`). Returns a function that removes it. */
  registerAfter(extension: ExtensionId, definition: AfterCommand): () => void {
    const id = `${extension}/${definition.name}`;
    if (this.#after.has(id)) throw new Error(`${id} is registered already`);
    const entry = { extension, definition };
    this.#after.set(id, entry);
    return () => {
      if (this.#after.get(id) === entry) this.#after.delete(id);
    };
  }

  get(id: ContributionId): RegisteredCommand | undefined {
    return this.#commands.get(id);
  }

  /** Commands in registration order; with a mode, only those offered in it. */
  list(mode?: Mode): RegisteredCommand[] {
    const all = [...this.#commands.values()];
    return mode === undefined
      ? all
      : all.filter((c) => availableIn(c.definition.quick, mode));
  }

  /**
   * The keyboard map for a mode: shortcut to command, and the conflicts found.
   * Commands not offered in the mode have no shortcut there.
   */
  shortcuts(mode: Mode): {
    map: Map<Shortcut, ContributionId>;
    conflicts: ShortcutConflict[];
  } {
    const map = new Map<Shortcut, ContributionId>();
    const conflicts: ShortcutConflict[] = [];
    for (const command of this.list(mode)) {
      for (const raw of command.definition.shortcuts ?? []) {
        const shortcut = normalizeShortcut(raw);
        if (shortcut === undefined) continue;
        const kept = map.get(shortcut);
        if (kept === undefined) map.set(shortcut, command.id);
        else if (kept !== command.id)
          conflicts.push({ shortcut, kept, ignored: command.id });
      }
    }
    return { map, conflicts };
  }

  /** True while a gesture runs on the environment's document. */
  gestureActive(env: CommandEnvironment): boolean {
    return this.#gestures.get(env.undo)?.active === true;
  }

  #historyFree(undo: DocumentUndoManager): boolean {
    return !this.#open.has(undo) && this.#gestures.get(undo)?.active !== true;
  }

  /** Undo and redo for a document, refused while a gesture or a command step is open. */
  history(env: CommandEnvironment): History {
    const undo = env.undo;
    return {
      canUndo: () => this.#historyFree(undo) && undo.canUndo(),
      canRedo: () => this.#historyFree(undo) && undo.canRedo(),
      undo: () => this.#historyFree(undo) && undo.undo() !== null,
      redo: () => this.#historyFree(undo) && undo.redo() !== null,
      undoStep: () => stepOf(undo.undoStack[undo.undoStack.length - 1]),
      redoStep: () => stepOf(undo.redoStack[undo.redoStack.length - 1]),
    };
  }

  /**
   * The context a command sees. With `extension`, the context of a command
   * of that extension: its settings service reaches only the extension's own
   * settings (`servicesFor`).
   */
  context(env: CommandEnvironment, extension?: ExtensionId): CommandContext {
    return {
      ...env,
      ...(extension !== undefined
        ? { services: servicesFor(env.services, extension) }
        : {}),
      extensions: this.#lookup,
      mode: env.services.mode.get(),
      history: this.history(env),
      run: <R>(command: ContributionId, args?: unknown): R => {
        const entry = this.#commands.get(command);
        if (!entry) throw new CommandError(command, "unknown");
        if (!this.#allowed(entry, this.context(env, entry.extension), args))
          throw new CommandError(command, "disabled");
        return this.#invoke<R>(entry, env, args);
      },
    };
  }

  #allowed(entry: RegisteredCommand, ctx: CommandContext, args: unknown): boolean {
    if (!availableIn(entry.definition.quick, ctx.mode)) return false;
    try {
      return entry.definition.enabled?.(ctx, args) ?? true;
    } catch {
      return false;
    }
  }

  /** True if the command exists, is offered in the mode and is enabled. */
  isEnabled(id: ContributionId, env: CommandEnvironment, args?: unknown): boolean {
    const entry = this.#commands.get(id);
    return (
      entry !== undefined &&
      this.#allowed(entry, this.context(env, entry.extension), args)
    );
  }

  /** True if menus and toolbars should show the command now. */
  isVisible(id: ContributionId, env: CommandEnvironment): boolean {
    const entry = this.#commands.get(id);
    if (!entry || !availableIn(entry.definition.quick, env.services.mode.get()))
      return false;
    try {
      return entry.definition.visible?.(this.context(env, entry.extension)) ?? true;
    } catch {
      return false;
    }
  }

  /** True if a command that switches something on and off says it is on (docs/adr/0016). */
  isActive(id: ContributionId, env: CommandEnvironment): boolean {
    const entry = this.#commands.get(id);
    if (!entry?.definition.active) return false;
    try {
      return entry.definition.active(this.context(env, entry.extension));
    } catch {
      return false;
    }
  }

  /**
   * The commands with a toolbar button in a mode, by group: groups in the
   * order their first command was registered, commands in registration order
   * within a group (docs/adr/0016). `visible` is not asked here; it can
   * change with the selection, and the toolbar asks it when it draws.
   */
  toolbar(
    mode: Mode,
  ): { readonly group: string; readonly commands: RegisteredCommand[] }[] {
    const groups = new Map<string, RegisteredCommand[]>();
    for (const entry of this.#commands.values()) {
      const group = entry.definition.toolbar;
      if (group === undefined || !availableIn(entry.definition.quick, mode)) continue;
      const list = groups.get(group);
      if (list === undefined) groups.set(group, [entry]);
      else list.push(entry);
    }
    return [...groups].map(([group, commands]) => ({ group, commands }));
  }

  /**
   * Runs a command. Throws what the command throws. An undoable command opens
   * an undo step unless one is open on its document already (it is then part
   * of the command that runs it); if it throws, what it changed is taken back
   * and the redo stack is left as it was before.
   */
  #invoke<R>(entry: RegisteredCommand, env: CommandEnvironment, args: unknown): R {
    const execute = (): R => {
      const result = entry.definition.execute(
        this.context(env, entry.extension),
        args,
      ) as R;
      this.#followUp(entry, env, { args, result });
      return result;
    };
    const undo = env.undo;
    if (entry.definition.undoable === false || this.#open.has(undo)) return execute();
    carryMeta(undo);
    const before = undo.undoStack.length;
    const top = undo.undoStack[before - 1];
    const redo = undo.redoStack.slice();
    this.#open.add(undo);
    try {
      const result = undo.group(() => this.#settled(env, execute));
      // group() starts a new step, so a new top item is this command's step. A
      // command that changed nothing tracked made none.
      const made = undo.undoStack[undo.undoStack.length - 1];
      if (made !== undefined && made !== top) {
        const step: HistoryStep = {
          command: entry.id,
          label: entry.definition.undoLabel ?? entry.definition.label,
        };
        made.meta.set(STEP_META, step);
      }
      return result;
    } catch (error) {
      // group() closed the step; take back what the command did before it failed.
      if (undo.undoStack.length > before) takeBack(undo, redo);
      throw error;
    } finally {
      this.#open.delete(undo);
    }
  }

  /**
   * Runs an outermost command, noting the elements it moves and those whose
   * content it changes, then what ends every command (`AfterCommand`) with
   * them, in the same undo step.
   */
  #settled<R>(env: CommandEnvironment, execute: () => R): R {
    if (this.#after.size === 0 || this.#followUpsOff.has(env.undo)) return execute();
    const { elements } = roots(env.doc);
    const noted = new ElementsNoted(env.doc);
    elements.observeDeep(noted.note);
    try {
      const result = execute();
      const own = noted.take();
      let { moved, edited } = own;
      if (moved.size === 0 && edited.size === 0) return result;
      const command: CommandDone = { ...own, before: noted.before };
      for (const stage of STAGES)
        for (const [id, { extension, definition }] of this.#after) {
          if (definition.stage !== stage) continue;
          try {
            definition.run(this.context(env, extension), moved, edited, command);
          } catch (error) {
            throw new FollowUpError(id, error);
          }
          const more = noted.take();
          moved = new Set([...moved, ...more.moved]);
          edited = new Set([...edited, ...more.edited]);
        }
      return result;
    } finally {
      elements.unobserveDeep(noted.note);
    }
  }

  /**
   * Runs the follow-ups of a command that has just run (`follows`), in
   * registration order, each where its `enabled` allows it, as part of the
   * command's undo step.
   */
  #followUp(entry: RegisteredCommand, env: CommandEnvironment, args: FollowUpArgs): void {
    if (this.#followUpsOff.has(env.undo)) return;
    // The commands running as follow-ups now, and the one they follow: a
    // follow-up never runs inside itself, so two that follow each other stop.
    this.#following.push(entry.id);
    try {
      for (const follower of this.#commands.values()) {
        if (follower.definition.follows !== entry.id) continue;
        if (this.#following.includes(follower.id)) continue;
        if (!this.#allowed(follower, this.context(env, follower.extension), args))
          continue;
        try {
          this.#invoke(follower, env, args);
        } catch (error) {
          throw error instanceof FollowUpError
            ? error
            : new FollowUpError(follower.id, error);
        }
      }
    } finally {
      this.#following.pop();
    }
  }

  /**
   * Follow-ups that name a command that is not registered, or that follow
   * each other in a ring (which stops when it comes round: each runs once).
   * The host reports them when extensions are loaded.
   */
  followProblems(): FollowProblem[] {
    const out: FollowProblem[] = [];
    for (const entry of this.#commands.values()) {
      const follows = entry.definition.follows;
      if (follows === undefined) continue;
      if (!this.#commands.has(follows)) {
        out.push({ command: entry.id, follows, problem: "unknown" });
        continue;
      }
      const seen = new Set<ContributionId>([entry.id]);
      for (
        let at: ContributionId | undefined = follows;
        at !== undefined;
        at = this.#commands.get(at)?.definition.follows
      ) {
        if (at === entry.id) {
          out.push({ command: entry.id, follows, problem: "ring" });
          break;
        }
        if (seen.has(at)) break;
        seen.add(at);
      }
    }
    return out;
  }

  /**
   * Runs a command as one undo step (none for commands that are not undoable;
   * those that run inside another command join its step). A disabled or
   * unknown command does nothing. A command that throws leaves no trace: what
   * it changed before it failed is undone, and the redo stack is kept.
   */
  execute<R = unknown>(
    id: ContributionId,
    env: CommandEnvironment,
    args?: unknown,
  ): CommandOutcome<R> {
    const entry = this.#commands.get(id);
    if (!entry) return { ok: false, reason: "unknown" };
    if (!this.#allowed(entry, this.context(env), args))
      return { ok: false, reason: "disabled" };
    if (this.#open.has(env.undo))
      return { ok: true, value: this.#invoke<R>(entry, env, args) };
    try {
      return { ok: true, value: this.#invoke<R>(entry, env, args) };
    } catch (error) {
      // A follow-up failed: the command and what ran with it were taken back
      // whole. A command that is one undo step runs again without its
      // follow-ups, so that what the user asked for is done; a message says
      // that something was left out (docs/adr/0020).
      if (
        error instanceof FollowUpError &&
        entry.definition.undoable !== false &&
        !this.#followUpsOff.has(env.undo)
      ) {
        this.#followUpsOff.add(env.undo);
        try {
          const value = this.#invoke<R>(entry, env, args);
          env.services.notices.show(messageKey(extensionMessages, "follow-up.failed"));
          return { ok: true, value };
        } catch (again) {
          return { ok: false, reason: "failed", error: again };
        } finally {
          this.#followUpsOff.delete(env.undo);
        }
      }
      return { ok: false, reason: "failed", error };
    }
  }

  /**
   * Starts a gesture on the environment's document (see Gesture). One gesture
   * runs per document; starting another cancels the first.
   */
  beginGesture(env: CommandEnvironment): Gesture {
    const undo = env.undo;
    this.#gestures.get(undo)?.cancel();
    let active = true;
    const end = (): void => {
      if (!active) return;
      active = false;
      env.services.preview.clear();
      if (this.#gestures.get(undo) === gesture) this.#gestures.delete(undo);
    };
    const gesture: Gesture = {
      get active() {
        return active;
      },
      preview: (changes) => {
        if (active) env.services.preview.show(changes);
      },
      commit: <R>(command: ContributionId, args?: unknown): CommandOutcome<R> => {
        if (!active) return { ok: false, reason: "disabled" };
        end();
        return this.execute<R>(command, env, args);
      },
      cancel: end,
    };
    this.#gestures.set(undo, gesture);
    return gesture;
  }
}
