// SPDX-License-Identifier: GPL-3.0-or-later

// Editor services: the editor state and queries that commands, tools and panels
// use, so that selection, snapping, guides and text formatting can be written
// as extensions. The editor implements them. See
// docs/adr/0005-extension-interface.md, section 4.8.

import type {
  AssetId,
  CameraView,
  ElementData,
  ElementId,
  Json,
  Point,
  Rect,
  RouteEntryId,
  RouteId,
} from "@galatsa/core";
import type { MessageValues } from "@galatsa/i18n";
import type {
  AssetDecoder,
  DecodedAsset,
  MediaState,
  TextContent,
  TextStyle,
} from "./draw.ts";
import type { ContributionId, ExtensionId, Label, Mode } from "./ids.ts";
import type { ExportScopeKind, ImportContext, Notice } from "./transfer.ts";
import type { MotionPreference } from "./transition.ts";

export interface SelectionService {
  /** Selected elements, in selection order. */
  get(): readonly ElementId[];
  /** Replaces the selection. Not an undo step (the selection is not document content). */
  set(ids: readonly ElementId[]): void;
}

export interface CameraService {
  get(): CameraView;
  /** The part of the canvas the user sees, in root space. */
  viewport(): Rect;
  set(view: CameraView): void;
  /** Moves the camera so that `rect` (in the space of `space`) fills the view. */
  fit(rect: Rect, space: ElementId | null): void;
}

export interface ModeService {
  get(): Mode;
  set(mode: Mode): void;
}

export interface PanelService {
  isOpen(panel: ContributionId): boolean;
  open(panel: ContributionId): void;
  close(panel: ContributionId): void;
}

/** Where an element is, as the user sees it now. */
export interface ElementPlacement {
  /** The container the element is in, as resolved (null for the root). */
  readonly parent: ElementId | null;
  /** Top-left corner of the unrotated box, in the parent's space. */
  readonly x: number;
  readonly y: number;
  /** The same corner in root space. */
  readonly worldX: number;
  readonly worldY: number;
  /** Size of the box; 0 for groups. */
  readonly w: number;
  readonly h: number;
  /** Rotation in radians about the box centre. */
  readonly rot: number;
}

/** Questions about the canvas, answered from the resolved document as the user sees it. */
export interface SceneQuery {
  /**
   * Topmost selectable element at a point in root space, within `tolerance`
   * world units. Locked elements are passed over, as clicks pass over them,
   * unless `options.locked` is true (docs/adr/0019).
   */
  elementAt(
    point: Point,
    tolerance: number,
    options?: {
      readonly locked?: boolean;
      /**
       * Since 1.38. Elements passed over as if they were not there, with
       * what is in them: the line whose end is dragged (docs/adr/0063).
       */
      readonly except?: readonly ElementId[];
    },
  ): ElementId | null;
  /**
   * Selectable elements in a rectangle in root space (a rubber band): wholly
   * inside it, or touching it.
   */
  elementsIn(rect: Rect, how: "inside" | "touching"): ElementId[];
  /**
   * Bounding box in root space (rotation included), or null if the element is
   * gone; a group's (and a gone container's) is the union of its members'
   * that are seen.
   */
  bounds(id: ElementId): Rect | null;
  /**
   * Bounding box in the local space of `space` (a container, or null for the
   * root), rotation included, exact far from the root as `offset` is. As
   * `bounds`: a group's (and a deleted or dissolved container's) is the union
   * of its members' that are seen, null when it has none; null for any other
   * element that is gone, and for an id the document does not have. Since
   * 1.16.
   */
  boundsIn(id: ElementId, space: ElementId | null): Rect | null;
  /**
   * The elements in a container (null: the canvas) as the user sees them: a
   * group is one element, a dissolved group's members are the container's.
   * Since 1.16.
   */
  children(space: ElementId | null): readonly ElementId[];
  placement(id: ElementId): ElementPlacement | null;
  /** Elements drawn in the current view, back to front: candidates for snapping and guides. */
  visible(): readonly ElementId[];
  /**
   * Offset from the origin of space `to` to the origin of space `from` (each a
   * container, or null for the root), as the user sees them now: a point at p
   * in `from` is at p + offset in `to`. Computed through the two spaces'
   * lowest common ancestor, so it stays exact far from the root
   * (docs/adr/0001, section 7.3). With `ToolPointerEvent.local`, it places
   * points precisely in any container.
   */
  offset(from: ElementId | null, to: ElementId | null): Point;
  /**
   * Since 2.6. An element's data as it is drawn now: with the preview of a
   * gesture, and with what the program has made from it and not written yet
   * (`ElementTypeEditing.derived`). Null for an id the document does not have.
   */
  shown(id: ElementId): ElementData | null;
}

/** The text being edited in place, and its selection. */
export interface TextEditingState {
  readonly id: ElementId;
  /** Data key of the Y.Text being edited (or of the shared map that holds it). */
  readonly key: string;
  /** Since 1.26. Which of the element's texts (TextEditTarget.part), where it has several. */
  readonly part?: string;
  /** Start of the selection (the caret when `length` is 0), in characters. */
  readonly index: number;
  readonly length: number;
  /**
   * Since 2.3. Character attributes the next characters typed at the caret
   * get (`TextEditingService.pend`), where the caret has not moved since
   * they were given: a size chosen with only a caret
   * (docs/adr/0070-character-sizes.md).
   */
  readonly pending?: { readonly [attribute: string]: Json };
}

export interface TextEditingService {
  /** The text being edited, or null when no text is being edited. */
  current(): TextEditingState | null;
  /** Moves the caret or the selection in the text being edited. */
  select(index: number, length: number): void;
  /**
   * Since 2.10. Starts editing an element's text in place, as Enter does with it
   * selected: for a command that asks for a name. False where it has none to edit.
   */
  edit(id: ElementId): boolean;
  /**
   * Since 2.3. Gives the next characters typed at the caret of the text
   * being edited these character attributes, over those they take from the
   * character before them (null takes one off), writing nothing now. They
   * are dropped when the caret moves, characters are selected, or editing
   * ends; after typing, the typed characters carry them, and characters
   * typed after those take them from there. Null drops them. Nothing where
   * no text is edited or characters are selected.
   */
  pend(attributes: { readonly [attribute: string]: Json } | null): void;
  /**
   * How tall text is when laid out in `style` at `width` (world units), as
   * the renderer lays it out (docs/adr/0011): what a command that changes
   * how text looks without editing it uses to fit the box's height to the
   * text (docs/adr/0023). With the element's id: where the fonts are not
   * loaded yet, the height is a guess, and the element is fitted again (not
   * as an undo step) once they are.
   */
  height(content: TextContent, style: TextStyle, width: number, id?: ElementId): number;
  /**
   * Since 1.20. Lays text out as `height` does, and gives the line
   * breaking to store with the text (docs/adr/0032-same-text-everywhere.md):
   * a JSON value an element keeps in its data and hands back to
   * `DrawContext.layoutText` (`options.stored`), so that every browser
   * engine draws the lines where this one broke them. `stored` is null
   * where the height is a guess (fonts not loaded yet: with the element's
   * id, it is fitted again once they are). Since 1.26, `options` (below).
   */
  layout(
    content: TextContent,
    style: TextStyle,
    width: number,
    id?: ElementId,
    options?: TextLayoutRequest,
  ): TextLayoutResult;
}

/** Since 1.26. More for `TextEditingService.layout`. */
export interface TextLayoutRequest {
  /** Which of the element's texts it is (`TextLayoutOptions.part`). */
  readonly part?: string;
  /**
   * The line breaking stored with the text now. Where it is for this
   * content, style and width, it is given back as it is, and nothing is laid
   * out: an element with many texts (a table's cells) lays out again only
   * the ones that changed. Otherwise the text is laid out anew.
   */
  readonly stored?: unknown;
}

/** What `TextEditingService.layout` gives. Since 1.20. */
export interface TextLayoutResult {
  readonly height: number;
  readonly stored: Json | null;
}

/**
 * Since 1.27. Parts of one element picked together, from the part the
 * picking started at (`anchor`) to the one it reached (`focus`): a range of a
 * table's cells. What lies between is the element type's to say.
 */
export interface PartSelection {
  readonly id: ElementId;
  readonly anchor: string;
  readonly focus: string;
  /**
   * Since 2.6. The parts, where they are picked one by one and are no range:
   * countries of a map (`ElementTypeEditing.picking`), in the order they were
   * picked. `anchor` is then the first and `focus` the last.
   */
  readonly parts?: readonly string[];
  /**
   * Since 2.6. The element that is selected meanwhile, where that is not the
   * one the parts are of: the frame it fills (`ElementTypeEditing.fillsFrame`).
   */
  readonly frame?: ElementId;
}

/**
 * Since 1.27. The parts picked in an element. Picking parts of one element
 * leaves it the only element selected; the editor forgets the parts when the
 * selection or the tool changes.
 */
/**
 * Since 1.28. The language the user chose for the program, for what a
 * command writes into the document in it: the first names of a new chart's
 * categories, the number format a new chart gets (docs/adr/0050).
 */
export interface LanguageService {
  /** The language's tag ("nb", "en"). */
  locale(): string;
  /** A message in the language. */
  t(label: Label, values?: MessageValues): string;
}

export interface PartSelectionService {
  get(): PartSelection | null;
  set(selection: PartSelection | null): void;
}

/**
 * Since 2.6. What decoders make of the bytes of assets (`DrawContext.decoded`),
 * for tools and panels: which countries a map has is in its data. The same
 * values the drawing has, read once.
 */
export interface DecodedService {
  get<T>(asset: AssetId, decoder: AssetDecoder<T>): DecodedAsset<T>;
  /** Resolves when nothing is being read; always does, within a time limit. */
  settled(): Promise<void>;
}

/** How an element is drawn during a gesture, instead of what the document says. */
export interface ElementPreview {
  /** Position in the element's parent space. */
  readonly x?: number;
  readonly y?: number;
  readonly w?: number;
  readonly h?: number;
  readonly rot?: number;
  /** Data keys drawn with these values (merged over the element's data). */
  readonly data?: ElementData;
}

export type PreviewChanges = { readonly [id: ElementId]: ElementPreview };

export interface PreviewService {
  /** Draws these elements as described until `clear`, without changing the document. */
  show(changes: PreviewChanges): void;
  clear(): void;
}

/** A message for the user from the editor (docs/adr/0013). */
export interface NoticeService {
  /**
   * Shows a message (a command that could not be done, say) until the user
   * dismisses it or another replaces it.
   */
  show(message: Label, values?: MessageValues): void;
}

/** The overlays of extensions (docs/adr/0013). */
export interface OverlayService {
  /**
   * Something an overlay shows changed outside the document: draw again
   * before the next repaint. Changes to the document redraw by themselves.
   */
  invalidate(): void;
}

/** What to present (docs/adr/0015-presentation.md). */
export interface PresentationRequest {
  /** The route to play; without it, the first route. */
  readonly route?: string | null;
  /** The step of the route to start at (0 is the first); without it, the first. */
  readonly step?: number;
  /**
   * Open the notes window first, then go to full screen: a new window takes
   * the browser out of full screen, so the window comes first.
   */
  readonly notes?: boolean;
}

/** Presenting the open document (docs/adr/0015-presentation.md). */
export interface PresentationService {
  /**
   * Starts presenting the document: the editor hands it to the player, which
   * takes the screen until the presenter ends it. Full screen is only given
   * to a call made from a key press or a click. Returns false when it did not
   * start (the editor has nowhere to present, or is presenting already).
   */
  start(request?: PresentationRequest): boolean;
  /** Whether a presentation is running. */
  active(): boolean;
}

/**
 * The user's setting for motion. It belongs to the user, not to the
 * document; what moves the camera (a jump to a slide while editing) reads it
 * together with the system's setting.
 */
export interface MotionService {
  preference(): MotionPreference;
}

/** What a thumbnail shows (docs/adr/0018). */
export interface ThumbnailRequest {
  /** The region of the canvas, fitted into the picture and centred, as a camera would show it. */
  readonly region: { readonly space: ElementId | null; readonly rect: Rect };
  /** Elements left out, with everything inside them (what a slide hides). */
  readonly hidden?: ReadonlySet<ElementId>;
  /** The picture's size in pixels (whole numbers). */
  readonly width: number;
  readonly height: number;
}

/** A thumbnail being kept up to date. */
export interface ThumbnailWatch {
  /** Whether the picture is on screen now; only those are drawn. Default true. */
  shown(visible: boolean): void;
  /** What the request reads may have changed: it is read again, and drawn if it did. */
  refresh(): void;
  /** Stops; the last picture's URL is let go. */
  dispose(): void;
}

/**
 * Pictures of regions of the document (docs/adr/0018): the thumbnails of the
 * path panel. They are drawn with the renderer while the editor is idle, one
 * at a time, only while shown, and again after the document changes, so that
 * editing does not stutter.
 */
export interface ThumbnailService {
  /**
   * Keeps a picture of what `read()` asks for. `deliver` gets a URL an image
   * element can show (valid until the next is delivered or the watch is
   * disposed), or null when `read()` gives null.
   */
  watch(
    read: () => ThumbnailRequest | null,
    deliver: (url: string | null) => void,
  ): ThumbnailWatch;
}

/**
 * The tools (docs/adr/0020): which is the current one, and picking another,
 * as the toolbar does, so that a panel's button or a command can start a
 * tool (editing a path on the canvas) and end it.
 */
export interface ToolService {
  /** The id of the current tool, or null when there is none. */
  current(): ContributionId | null;
  /** Picks a tool offered in the current mode; false (and no change) if there is none such. */
  pick(id: ContributionId): boolean;
  /** Back to the default tool, as when a tool is done. */
  pickDefault(): void;
}

/**
 * The user's own settings (docs/adr/0020): choices that belong to the person
 * using the program, not to the presentation, remembered by the program
 * across sessions ([0017](../../docs/adr/0017-navigation-and-user-settings.md)).
 * An extension names its settings "<extension id>.<name>". They are not
 * document content: setting one is not an undo step.
 */
export interface UserSettingsService {
  /** The stored value, or undefined when none is stored. */
  get(key: string): Json | undefined;
  /** Stores a value. */
  set(key: string, value: Json): void;
}

/**
 * Guides and snapping while dragging (docs/adr/0025): whether they are on.
 * That is a setting of the program, which the user switches with the
 * editor's own command; every tool that moves, resizes or draws elements
 * follows it, and none can change it. Holding Mod (Ctrl, Cmd on macOS)
 * during a drag turns them off for that moment. Since 1.16.
 */
export interface GuideService {
  enabled(): boolean;
  /**
   * Since 1.36. The user's own guides (docs/adr/0060) that elements in the
   * container `space` (null for the root) snap to, in its local units: the
   * guides of the frame it is in, or of the canvas. `x` lists the places
   * of vertical guides along x, `y` of horizontal ones along y. Empty while
   * they are not shown (quick mode, or the rulers turned off), and while
   * guides are off (`enabled`).
   */
  lines?(space: ElementId | null): GuideLines;
  /**
   * Since 1.36. The grid (docs/adr/0060) in the local units of `space`:
   * lines at `x + k × step` and `y + k × step` for every integer k. Its
   * step follows the zoom. Null while the grid is not shown.
   */
  grid?(space: ElementId | null): GuideGrid | null;
}

/** Since 1.36. The places of the user's own guides in a container's space. */
export interface GuideLines {
  readonly x: readonly number[];
  readonly y: readonly number[];
}

/** Since 1.36. The grid in a container's space. */
export interface GuideGrid {
  readonly step: number;
  readonly x: number;
  readonly y: number;
}

/**
 * What the export dialog starts with (since 1.19): the exporter, the kind
 * of scope, and for a slide or a path which one. What is left out, or not
 * there, the dialog chooses as it would without the request.
 */
export interface ExportRequest {
  readonly exporter?: ContributionId;
  readonly scope?: ExportScopeKind;
  readonly route?: RouteId;
  /** The slide's visit in the route (a route entry); wins over `position`. */
  readonly entry?: RouteEntryId;
  /** The step of the route (0 is the first), for a slide. */
  readonly position?: number;
}

/**
 * Exporting the open document (since 1.19, docs/adr/0031-export.md): the
 * editor's export dialog, where the user chooses what to export and how, and
 * which runs the exporter and saves its file.
 */
export interface ExportService {
  /** Opens the export dialog; while one is open or an export runs, does nothing. */
  open(request?: ExportRequest): void;
  /** Whether the dialog is open (an export may be running in it). */
  isOpen(): boolean;
}

/**
 * Since 1.32. What work that reads like an import gives back
 * (`ImportService.start`): the command to run with its arguments, as one
 * undo step, and the notices for the import's report. Null `command` runs
 * nothing (the work found nothing to do; its notices say why).
 */
export interface ImportWorkResult {
  readonly command: ContributionId | null;
  readonly args?: unknown;
  readonly notices: readonly Notice[];
}

/**
 * Since 1.32. Work that reads files the way an import does, for a command
 * that must read before it writes (an image made into shapes reads the
 * image's file, docs/adr/0054-import-svg-and-pdf.md). It gets the import's
 * context: the asset store (which also reads stored files), its progress and
 * its cancellation. Rejects with CancelledError when cancelled.
 */
export interface ImportWork {
  read(context: ImportContext): Promise<ImportWorkResult>;
}

/**
 * Since 1.32. Imports the editor runs: files dropped, pasted or picked, and
 * work a command starts. One runs at a time, with its progress shown and a
 * way to cancel it; when it ends, its notices are shown in the import's
 * report (docs/adr/0054-import-svg-and-pdf.md).
 */
export interface ImportService {
  /** Whether an import is running. */
  running(): boolean;
  /**
   * Starts work, and runs the command it gives (unless it was cancelled, or
   * the document is closed by then). False, and nothing starts, while
   * another import runs or where the editor cannot import.
   */
  start(work: ImportWork): boolean;
  /**
   * Since 1.34. Opens the system's file picker and imports the files picked,
   * as files dropped in the middle of the view are. Call it while handling
   * the user's click or key: a browser opens no picker otherwise. `accept`
   * narrows what the picker offers (".ttf", "font/ttf"); without it, what
   * the importers read. False, and nothing opens, where the editor cannot
   * import or another import runs.
   */
  chooseFiles?(options?: { readonly accept?: readonly string[] }): boolean;
}

/**
 * Since 1.39. The videos and sounds on the editor's canvas
 * (docs/adr/0064-video-and-sound.md). They play only when the user asks: a
 * click on the play button, or the command. Nothing here writes to the
 * document.
 */
export interface MediaService {
  /** Where an element's media stands; undefined until it has been drawn. */
  state(id: ElementId): MediaState | undefined;
  /** Plays it if it does not play, pauses it if it does. */
  toggle(id: ElementId): void;
  /** Stops it and shows its still picture. */
  stop(id: ElementId): void;
  /** Called when the state of one changes. Returns how to stop. */
  subscribe(listener: () => void): () => void;
}

/**
 * The editor's services. An open interface: the editor may add more by
 * declaration merging,
 *
 *   declare module "@galatsa/extension-api/editing" {
 *     interface EditorServices { rulers: RulerService }
 *   }
 *
 * and extensions that need them depend on the editor's extension.
 */
export interface EditorServices {
  readonly selection: SelectionService;
  readonly camera: CameraService;
  readonly mode: ModeService;
  readonly panels: PanelService;
  readonly scene: SceneQuery;
  readonly text: TextEditingService;
  readonly preview: PreviewService;
  readonly overlays: OverlayService;
  readonly notices: NoticeService;
  readonly presentation: PresentationService;
  readonly motion: MotionService;
  readonly thumbnails: ThumbnailService;
  readonly tools: ToolService;
  readonly settings: UserSettingsService;
  readonly guides: GuideService;
  /** Since 1.19. */
  readonly exports: ExportService;
  /** Since 1.27. */
  readonly parts: PartSelectionService;
  /** Since 1.28. */
  readonly language: LanguageService;
  /** Since 1.32. */
  readonly imports: ImportService;
  /** Since 1.39. */
  readonly media: MediaService;
  /** Since 2.6. */
  readonly decoded: DecodedService;
}

/**
 * The settings service as an extension sees it: only keys of its own,
 * "<extension id>.<name>". Reading or writing another key throws, so that no
 * extension changes the program's settings or another extension's.
 */
export function settingsFor(
  settings: UserSettingsService,
  extension: ExtensionId,
): UserSettingsService {
  const own = (key: string): void => {
    if (!key.startsWith(`${extension}.`))
      throw new Error(`The setting ${key} is not one of the extension ${extension}`);
  };
  return {
    get: (key) => {
      own(key);
      return settings.get(key);
    },
    set: (key, value) => {
      own(key);
      settings.set(key, value);
    },
  };
}

/** The editor's services as an extension sees them (`settingsFor`). */
export function servicesFor(
  services: EditorServices,
  extension: ExtensionId,
): EditorServices {
  return { ...services, settings: settingsFor(services.settings, extension) };
}
