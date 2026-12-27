// SPDX-License-Identifier: GPL-3.0-or-later

// The editor core: one document, with work tracking attached before the first
// edit and one undo manager; the document's live resolver feeding the
// renderer; the editor services and the command environment that extensions
// get; the current tool; and the keyboard map. See docs/adr/0007.
//
// Nothing here touches the DOM until `mount`: the core runs over an attached
// 2D context (`attach`) and takes input as plain values, so it is tested in
// Node. `dom.ts` turns DOM events into those values.

import {
  PRECISION_BUDGET,
  FRAME_TYPE,
  type AssetId,
  type CameraView,
  type DocumentSnapshot,
  type ElementData,
  type ElementId,
  type Fragment,
  type LiveResolver,
  type Point,
  type Rect,
} from "@galatsa/core";
import {
  createUndoManager,
  edit,
  detachLiveResolver,
  liveResolver,
  roots,
  trackWork,
  type DocumentUndoManager,
} from "@galatsa/core/ydoc";
import {
  FONT_SETTING_PREFIX,
  readDocumentFont,
  sameFill,
  type ContributionId,
  type Fill,
  type FillColor,
  type Label,
  type Mode,
  type Shortcut,
} from "@galatsa/extension-api";
import { documentSettings } from "@galatsa/extension-api/editing";
import type {
  AssetStore,
  Cancellation,
  ExportAssets,
  CanvasPlace,
  ImportResult,
  ImportWork,
  Notice,
  PastedContent,
  CommandEnvironment,
  CommandOutcome,
  Cursor,
  DrawContext,
  EditorHost,
  EditorServices,
  Modifiers,
  MotionPreference,
  PresentationRequest,
  RegisteredCommand,
  ToolKeyEvent,
  SpacePoint,
  ToolPointerEvent,
} from "@galatsa/extension-api/editing";
import {
  CancelledError,
  fitElementSize,
  isBackground,
  pickPart,
  pickableIn,
} from "@galatsa/extension-api/editing";
import {
  BASICS,
  frameAt,
  frameIds,
  openFrames,
  readFragment,
} from "@galatsa/extension-basics";
import {
  SELECT_TOOL,
  frameAtExactly,
  labelAt,
  partUnder,
  shownFrames,
} from "@galatsa/extension-select";
import type { I18n, MessageValues } from "@galatsa/i18n";
import {
  CanvasRenderer,
  MediaPlayers,
  MediaUrls,
  domTextEditing,
  spaceMap,
  type Canvas2D,
  type ImageSource,
  type AssetBytesSource,
  type MediaAddress,
  type SceneAssets,
  type ThumbnailScheduler,
  type Viewport,
} from "@galatsa/renderer";
import type * as Y from "yjs";
import {
  fragmentBounds,
  withinLimits,
  writeFragment,
  type ClipboardContent,
  type ClipboardFile,
  type ClipboardOrigin,
  type ClipboardProblem,
  type ClipboardTarget,
} from "./clipboard.ts";
import {
  ADD_BACKGROUND_IMAGE,
  documentBackground,
  documentPalette,
} from "./background.ts";
import { ContextMenu } from "./context-menu.ts";
import { pasteTarget, type PasteInput, type PasteTarget } from "./paste-target.ts";
import { CameraControl } from "./camera-control.ts";
import { screenToWorld, type ScreenSize } from "./camera.ts";
import { typed } from "./assets.ts";
import { assetMediaType, documentAssets } from "./images.ts";
import {
  detectPlatform,
  isClipboardKey,
  matchShortcut,
  platformShortcut,
  type KeyInput,
  type Platform,
} from "./keymap.ts";
import { DerivedAssets } from "./derived.ts";
import { projectedContext, type Projection } from "./overlay.ts";
import { RulerControl, type RulerModel } from "./ruler-control.ts";
import { EditorScene, elementsReading } from "./scene-source.ts";
import {
  createServices,
  topLevel,
  type EditorState,
  type StateChange,
} from "./services.ts";
import { TextEditController, type TextSessionFactory } from "./text-edit.ts";
import { ExportController, type ExportHost } from "./export.ts";
import { editorThumbnails, type EditorThumbnails } from "./thumbnails.ts";
import { ToolController } from "./tools.ts";
import { missingFonts, NO_MISSING_FONTS, type MissingFonts } from "./missing-fonts.ts";
import {
  GRID_SETTING,
  RULERS_SETTING,
  rawSetting,
  UserSettings,
} from "./user-settings.ts";
import {
  IMPORT_CASCADE,
  IMPORT_NOTICES,
  ImportRuns,
  mergeFragments,
  placeFragments,
  readFiles,
  additionRuns,
  type ImportFile,
  type ImportProgress,
  type ImportReport,
  type ImportRun,
  type PlacedFragment,
  type ReportLine,
} from "./import.ts";

/** Runs `frame` before the next repaint; returns how to cancel it. */
export type FrameScheduler = (frame: () => void) => () => void;

/**
 * The origin of what the editor fits after another user's change, or once
 * fonts have loaded (docs/adr/0023): work, but not an undo step.
 */
export const FIT_ORIGIN = "galatsa:fit";

/**
 * How long saving as a file waits for what the program is making (a map's
 * data, a second or two for a continent). The file is then written with what
 * there is, and the rest is made when it is opened.
 */
export const SAVE_WAIT_MS = 4000;

export interface EditorOptions {
  /** The document to edit. Work tracking is attached to it before anything else. */
  readonly doc: Y.Doc;
  /** The extensions, loaded (the basics extension among them, see `loadExtensions`). */
  readonly host: EditorHost;
  readonly i18n: I18n;
  /** Image bytes for the renderer; without it, images draw their stand-ins. */
  readonly images?: ImageSource;
  /** Natural pixel sizes of images; default the document's asset descriptions. */
  readonly assets?: SceneAssets;
  /**
   * Where importers put the bytes of files that are dropped, pasted or picked
   * (`importFiles`); without it, files are not imported.
   */
  readonly assetStore?: AssetStore &
    Pick<ExportAssets, "versions" | "version"> & {
      /** False for an asset the store has not taken (it is full): the import says so. */
      isStored?(id: AssetId): boolean;
      /** An address a video or a sound plays from (the app, docs/adr/0068). */
      playFrom?(id: AssetId, mediaType: string): Promise<MediaAddress | undefined>;
    };
  /**
   * Brings the bytes of assets a paste refers to into this document's store
   * (from another document of the program, which has them), and resolves to
   * the ones it could not find. Without it, pasted assets are not checked.
   */
  readonly adoptAssets?: (ids: readonly AssetId[]) => Promise<AssetId[]>;
  readonly mode?: Mode;
  /** The tool picked at start and after a tool is done (the first tool when absent). */
  readonly defaultTool?: ContributionId;
  readonly platform?: Platform;
  /** Default: requestAnimationFrame. */
  readonly schedule?: FrameScheduler;
  /** What is behind everything where the document sets no background; default white. */
  readonly background?: string;
  /** Starts in-place text editing; default the renderer's (tests give a stand-in). */
  readonly textSessions?: TextSessionFactory;
  /** The user's setting for motion (the program's user settings); default "system". */
  readonly motion?: () => MotionPreference;
  /**
   * The user's settings, for the extensions' own (the settings service);
   * default settings kept for as long as the editor.
   */
  readonly settings?: UserSettings;
  /** When thumbnails are drawn; default the browser's idle time. */
  readonly thumbnailSchedule?: ThumbnailScheduler;
  /**
   * The export host's options for tests (export.ts): where an export is
   * saved, and its renderer.
   */
  readonly exportOptions?: Pick<
    ExportHost,
    "pickTarget" | "pickFolder" | "renderOptions" | "noRenderer" | "fonts"
  >;
}

/** A pointer event as the editor takes it: a position in CSS pixels of the drawing area. */
export interface PointerInput {
  readonly x: number;
  readonly y: number;
  readonly pointerType: "mouse" | "pen" | "touch";
  readonly button: number;
  readonly pressure: number;
  /**
   * The positions the pointer passed since the last move, oldest first,
   * without this one (the browser's coalesced events), in CSS pixels of
   * the drawing area, as `x` and `y`.
   */
  readonly coalesced?: readonly {
    readonly x: number;
    readonly y: number;
    readonly pressure: number;
  }[];
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
}

export type EditorChange =
  | StateChange
  | "tool"
  | "cursor"
  | "notice"
  /** An import started, came further or ended, or its report changed (`importProgress`, `importReport`). */
  | "import"
  | "text"
  /** A presentation started or ended (what can be run changes with it). */
  | "presenting"
  /** A pointer went down on the canvas for the tool, or came up (`pointerActive`). */
  | "pointer"
  /** The drawing area changed size (`screen`): a window, a panel made wider. */
  | "screen"
  /** The presentation's own fonts that are missing changed (`missingFonts`). */
  | "fonts";

/**
 * Presents the editor's document: starts the player and returns how to end
 * it, or null if it could not start. Calls `ended` when the presentation is over.
 */
export type Presenter = (
  request: PresentationRequest,
  ended: () => void,
  /** An earlier version of the document to show instead (docs/adr/0043-version-history.md). */
  version?: DocumentSnapshot,
) => { exit(): void } | null;

/**
 * A message the interface shows: a message key (of the editor's bundle, or an
 * extension's label, as importers give them), with its values.
 */
export interface EditorNotice {
  readonly message: string;
  readonly values?: MessageValues;
}

/** The notice for each reason a paste is refused. */
const PASTE_PROBLEMS: { readonly [problem in ClipboardProblem]: string } = {
  "too-large": "editor:paste.tooLarge",
  "other-version": "editor:paste.otherVersion",
  damaged: "editor:paste.damaged",
};

/** What a key press did, for whoever wants to know (tests, a status line). */
export type KeyResult =
  | null
  /** The current tool used it. */
  | { readonly kind: "tool-key" }
  /** Space: the hand is out (a drag moves the canvas). */
  | { readonly kind: "hand" }
  /** Enter: editing of the selected text began. */
  | { readonly kind: "edit-text" }
  | ShortcutResult;

/** Where a paste's import puts asset bytes when the editor has no store: nowhere. */
const NO_ASSETS: AssetStore = {
  put: () => Promise.reject(new Error("No asset store")),
  get: () => Promise.resolve(undefined),
};

/** What a shortcut ran. */
export type ShortcutResult =
  | { readonly kind: "tool"; readonly tool: ContributionId }
  | {
      readonly kind: "command";
      readonly command: ContributionId;
      readonly outcome: CommandOutcome;
    };

const SELECTION_COLOR = "#2563eb";
/** The mark around text in a font that is missing (docs/adr/0058). */
const MISSING_FONT_COLOR = "#dc2626";
/** How long after a change the editor looks for missing fonts, in milliseconds. */
const FONT_CHECK_DELAY = 200;
/** What the editor says of fonts that are missing (namespace "editor"). */
const FONT_NOTICES = {
  missing: "editor:fonts.missing",
  missingNamed: "editor:fonts.missingNamed",
} as const;

function defaultScheduler(): FrameScheduler {
  const raf = (globalThis as { requestAnimationFrame?: (cb: () => void) => number })
    .requestAnimationFrame;
  const caf = (globalThis as { cancelAnimationFrame?: (id: number) => void })
    .cancelAnimationFrame;
  if (typeof raf === "function") {
    return (frame) => {
      const id = raf(frame);
      return () => caf?.(id);
    };
  }
  return (frame) => {
    const id = setTimeout(frame, 16);
    return () => clearTimeout(id);
  };
}

export class Editor {
  readonly doc: Y.Doc;
  readonly host: EditorHost;
  readonly i18n: I18n;
  /** The document's one undo manager. */
  readonly undo: DocumentUndoManager;
  readonly live: LiveResolver;
  readonly scene: EditorScene;
  /** Assets the program makes from the elements' data (derived.ts, docs/adr/0074). */
  readonly derived: DerivedAssets;
  readonly renderer: CanvasRenderer;
  /** What a second view of the document (the player, when presenting) draws images from. */
  readonly viewing: {
    readonly images?: ImageSource;
    readonly assets: SceneAssets;
    /** The bytes of the presentation's own fonts (docs/adr/0058-own-fonts.md). */
    readonly assetBytes?: AssetBytesSource;
    /**
     * The files of videos and sounds, as URLs shared with the presentations
     * started from here (docs/adr/0064), so a file is opened once.
     */
    readonly mediaUrls?: MediaUrls;
  };
  /** The videos and sounds on the canvas (docs/adr/0064). */
  readonly media: MediaPlayers;
  readonly services: EditorServices;
  /** The pictures of the path panel's slides (thumbnails.ts, docs/adr/0018). */
  readonly thumbnails: EditorThumbnails;
  /** Exporting the document: the export dialog's host (export.ts). */
  readonly exports: ExportController;
  readonly tools: ToolController;
  /** The user's settings (user-settings.ts), for the extensions' settings service. */
  readonly settings: UserSettings;
  /** In-place text editing (text-edit.ts, docs/adr/0011). */
  readonly textEdit: TextEditController;
  /** The rulers, the user's own guides and the grid (ruler-control.ts, docs/adr/0060). */
  readonly rulers: RulerControl;
  readonly platform: Platform;
  readonly #state: EditorState;
  readonly #schedule: FrameScheduler;
  readonly #listeners = new Set<(change: EditorChange) => void>();
  readonly #cleanup: Array<() => void> = [];
  #cancelFrame: (() => void) | null = null;
  #cursor: Cursor = "default";
  #keymap: { mode: Mode; map: Map<Shortcut, ShortcutTarget> } | null = null;
  /** The fragment pasted last (its roots) and what that paste made: copies, not targets. */
  #lastPaste: { readonly roots: string; readonly ids: readonly ElementId[] } | null =
    null;
  #clipboard: { readonly fragment: Fragment; readonly origin: ClipboardOrigin } | null =
    null;
  #notice: EditorNotice | null = null;
  #focusCanvas: (() => void) | null = null;
  #presenter: Presenter | null = null;
  #presenting: { exit(): void } | null = null;
  readonly #assetStore: NonNullable<EditorOptions["assetStore"]> | null;
  readonly #adoptAssets: ((ids: readonly AssetId[]) => Promise<AssetId[]>) | null;
  /** Imports still running (`importFiles`, `importBackground`, the imports service). */
  readonly #imports = new ImportRuns(() => this.#emit("import"));
  /** Told when the state of a video or a sound changes (`services.media`). */
  readonly #mediaListeners = new Set<() => void>();
  /** The presentation's own fonts that are missing (missing-fonts.ts). */
  #missingFonts: MissingFonts = NO_MISSING_FONTS;
  #fontCheck: ReturnType<typeof setTimeout> | null = null;
  /** The page's file picker (`setFilePicker`). */
  #filePicker: ((accept?: readonly string[]) => void) | null = null;
  /** The context menu (right click), drawn by the interface. */
  readonly contextMenu = new ContextMenu();
  /**
   * Opens the menu of a text being edited at a point of the page (client
   * pixels), as the page sets it (dom.ts): true where it opened.
   */
  textMenu: ((at: { readonly x: number; readonly y: number }) => boolean) | null = null;
  #disposed = false;
  /** Elements to fit again when the fonts have loaded (`fontsLoaded`). */
  readonly #measureAgain = new Set<ElementId>();
  #version = 0;
  #inputEnabled = true;
  /** The camera controls (anchoring, zoom, pan, the hand). */
  readonly #view: CameraControl;
  /** A pointer is down and belongs to the tool. */
  #toolPointer = false;
  /** The tool is handling the release of a press (see pointerUp). */
  #lifting = false;
  /** What the tool's press may take back (`pointerWithdraw`): the state before it. */
  #press: {
    readonly selection: readonly ElementId[];
    readonly tool: ContributionId | null;
    /** The undo steps before the press, and the last of them. */
    readonly steps: number;
    readonly top: unknown;
  } | null = null;
  /** The last press of the tool's pointer, for double clicks. */
  #lastPress: {
    readonly t: number;
    readonly x: number;
    readonly y: number;
    /** What the press was on (unlocked), for a double click on empty canvas. */
    readonly hit: ElementId | null;
    /** The press was on something of the tool's own (a handle, the padlock). */
    readonly owned: boolean;
  } | null = null;
  /** A press that started text editing: its moves and release are not the tool's. */
  #swallow = false;
  /** What is behind everything where the document sets no background. */
  #defaultBackground: Fill = "#ffffff";
  /** The background shown while one is chosen in a picker (undefined: none). */
  #backgroundPreview: Fill | null | undefined = undefined;
  /** The document's background, as last read. */
  #background: Fill | null = null;

  constructor(options: EditorOptions) {
    const doc = options.doc;
    // Before anything can write to the document: an edit made without the work
    // tracker is not recorded as work and loses against a concurrent delete
    // (docs/adr/0001, section 12, assumption 7). Attaching twice does nothing.
    trackWork(doc);
    this.doc = doc;
    this.host = options.host;
    this.i18n = options.i18n;
    this.platform = options.platform ?? detectPlatform();
    this.#schedule = options.schedule ?? defaultScheduler();
    this.#assetStore = options.assetStore ?? null;
    this.#adoptAssets = options.adoptAssets ?? null;
    this.undo = createUndoManager(doc);
    this.live = liveResolver(doc);
    const over = (id: ElementId): ElementData | undefined => this.derived?.over(id);
    this.scene = new EditorScene(doc, this.live, over);
    this.#view = new CameraControl({
      live: this.live,
      scene: this.scene,
      screen: () => this.screen,
      camera: () => this.#state.camera,
      setCamera: (view) => this.services.camera.set(view),
      cursorChanged: () => this.#emit("cursor"),
    });
    this.#state = {
      selection: [],
      camera: { space: null, cx: 0, cy: 0, zoom: 1 },
      mode: options.mode ?? "quick",
      openPanels: new Set(),
      parts: null,
    };
    // A video's or a sound's file is asked for when it is first drawn: the
    // store's handle, given its media type without a copy (docs/adr/0064,
    // docs/adr/0006 section 4.4). In the app, an address it plays from
    // straight from the disk, with the media type of the asset's
    // description (docs/adr/0068).
    const mediaUrls = new MediaUrls(async (asset, { address: fromAddress }) => {
      const mediaType = assetMediaType(doc, asset);
      const address = fromAddress
        ? await this.#assetStore?.playFrom?.(asset as AssetId, mediaType)
        : undefined;
      if (address !== undefined) return address;
      const content = await this.#assetStore?.get(asset as AssetId);
      if (content === undefined) return undefined;
      return typed(content, mediaType);
    });
    this.viewing = {
      ...(options.images ? { images: options.images } : {}),
      assets: options.assets ?? documentAssets(doc),
      // A font is read whole: it is parsed and handed to the browser.
      assetBytes: (asset) => this.assetBytes(asset),
      mediaUrls,
    };
    const mediaListeners = this.#mediaListeners;
    this.media = new MediaPlayers({
      urls: mediaUrls,
      onChange: () => this.invalidate(),
      onState: () => {
        for (const listener of [...mediaListeners]) listener();
      },
    });
    this.#cleanup.push(() => {
      this.media.dispose();
      mediaUrls.dispose();
    });
    const { mediaUrls: _urls, ...drawing } = this.viewing;
    this.renderer = new CanvasRenderer({
      host: options.host,
      ...drawing,
      media: this.media,
      t: (label: Label, values?: MessageValues) => this.i18n.t(label, values),
      background: options.background ?? "#ffffff",
      onInvalidate: () => {
        // A mounted canvas that followed its container: told with the next
        // frame, not from inside the browser's resize observer, where a
        // change of the interface would be another resize to deliver.
        this.#screenChanged(true);
        this.invalidate();
      },
      textEditing: domTextEditing,
      onFontsLoaded: () => this.fontsLoaded(),
    });
    this.renderer.setScene(this.scene);
    this.renderer.setCamera(this.#state.camera);
    this.settings = options.settings ?? new UserSettings();
    this.thumbnails = editorThumbnails({
      doc,
      live: this.live,
      over,
      host: options.host,
      viewing: this.viewing,
      t: (label: Label, values?: MessageValues) => this.i18n.t(label, values),
      background: options.background ?? "#ffffff",
      ...(options.thumbnailSchedule ? { schedule: options.thumbnailSchedule } : {}),
    });
    this.#cleanup.push(() => this.thumbnails.dispose());
    this.exports = new ExportController({
      doc,
      host: options.host,
      i18n: options.i18n,
      live: this.live,
      ...(options.images ? { images: options.images } : {}),
      assets: () => this.#assetStore,
      mode: () => this.#state.mode,
      selection: () => this.#state.selection,
      viewport: () => this.services.camera.viewport(),
      notify: (message, values) => this.#notify(message, values),
      settled: (cancellation) => this.settled(cancellation),
      shown: (snapshot) => this.derived.shown(snapshot),
      ...options.exportOptions,
    });
    this.#cleanup.push(() => this.exports.dispose());
    this.#defaultBackground = options.background ?? "#ffffff";
    this.#syncBackground();
    this.#scheduleFontCheck();
    this.renderer.setOverlay((ctx) => this.#drawOverlay(ctx));
    this.#cleanup.push(
      this.live.subscribe((changes) => {
        const ids = [...changes.added, ...changes.changed, ...changes.removed];
        this.renderer.applyChanges(ids);
        this.textEdit?.documentChanged(ids);
        this.#pruneSelection();
        this.#view.documentChanged();
        this.invalidate();
        this.#scheduleFontCheck();
      }),
    );
    // Elements whose look the document's settings define (the text styles,
    // docs/adr/0023) are read and drawn again when those settings change, as
    // if their own data had.
    const settingsMap = roots(doc).settings;
    const settingsChanged = (event: Y.YMapEvent<unknown>): void => {
      const ids = elementsReading(doc, this.live, options.host, event.keysChanged);
      if (ids.length > 0) {
        this.renderer.applyChanges(ids);
        this.textEdit?.documentChanged(ids);
        this.invalidate();
      }
      // The presentation's own fonts (docs/adr/0058): text in one is drawn
      // with its files as they are now, and one that went is told.
      if ([...event.keysChanged].some((key) => key.startsWith(FONT_SETTING_PREFIX))) {
        this.invalidate();
        this.#scheduleFontCheck();
      }
      // A change from another user: the elements here that it reaches are
      // fitted to how they look now (a text made or moved to a style here
      // while the style was changed there), deleted ones too, as they may
      // come back with an undo. Not an undo step of this user's.
      if (!event.transaction.local) {
        const keys = [...event.keysChanged];
        queueMicrotask(() => this.#fitAfterRemote(keys));
      }
    };
    settingsMap.observe(settingsChanged);
    this.#cleanup.push(() => settingsMap.unobserve(settingsChanged));
    // Overlays show what the live resolver does not report (stops, routes):
    // any change to the document draws them again (docs/adr/0013).
    const documentChanged = (): void => {
      this.#overlaysChanged();
      this.#syncBackground();
    };
    doc.on("update", documentChanged);
    this.#cleanup.push(() => doc.off("update", documentChanged));
    this.services = createServices(
      {
        live: this.live,
        scene: this.scene,
        renderer: this.renderer,
        screen: () => this.screen,
        invalidate: () => this.invalidate(),
        changed: (what) => {
          if (what === "mode") {
            this.#keymap = null;
            // A tool not offered in the new mode is put away.
            const current = this.tools.current;
            if (current !== null && !this.tools.available().some((t) => t.id === current))
              this.tools.selectDefault();
          }
          // An overlay may be shown only while a panel is open, or per mode.
          if (what === "mode" || what === "panels") this.#overlaysChanged();
          // The rulers, the guides and the grid are only in advanced mode.
          if (what === "mode") this.invalidate();
          // Picking parts (a table's cells) ends the text being edited.
          if (what === "parts" && this.services.parts.get() !== null) this.textEdit.end();
          this.#emit(what);
        },
        placeCamera: (view) => this.#view.place(view),
        previewChanged: () => this.#view.follow(),
        toScreen: (point) => this.#view.toScreen(point),
        notify: (message, values) => this.#notify(message, values),
        present: (request) => this.present(request),
        presenting: () => this.#presenting !== null,
        motionPreference: () => options.motion?.() ?? "system",
        language: {
          locale: () => this.i18n.locale,
          t: (label: Label, values?: MessageValues) => this.i18n.t(label, values),
        },
        media: {
          state: (id) => this.media.state(id),
          toggle: (id) => this.media.toggle(id),
          stop: (id) => this.media.stop(id),
          subscribe: (listener) => {
            this.#mediaListeners.add(listener);
            return () => this.#mediaListeners.delete(listener);
          },
        },
        thumbnails: this.thumbnails.service,
        exports: {
          open: (request) => this.exports.open(request),
          isOpen: () => this.exports.isOpen,
        },
        imports: {
          running: () => this.#imports.running,
          start: (work) => this.#startImportWork(work),
          chooseFiles: (options) => {
            const pick = this.#filePicker;
            if (pick === null || this.#assetStore === null || this.#imports.running)
              return false;
            pick(options?.accept);
            return true;
          },
        },
        tools: {
          current: () => this.tools.current,
          pick: (id) => this.tools.select(id),
          pickDefault: () => this.tools.selectDefault(),
        },
        settings: {
          get: (key) => this.settings.get(rawSetting(key)),
          set: (key, value) => this.settings.set(rawSetting(key), value),
        },
        isBackground: (id) => isBackground({ doc: this.doc }, id),
        measureAgain: (id) => this.#measureAgain.add(id),
        text: {
          current: () => this.textEdit.current(),
          select: (index, length) => this.textEdit.select(index, length),
          pend: (attributes) => this.textEdit.pend(attributes),
          edit: (id) => this.editText(id),
        },
        rulers: {
          lines: (space) => this.rulers.lines(space),
          grid: (space) => this.rulers.grid(space),
        },
      },
      this.#state,
    );
    this.rulers = new RulerControl({
      doc,
      live: this.live,
      rulersShown: () =>
        this.#state.mode === "advanced" && this.settings.get(RULERS_SETTING),
      gridShown: () => this.#state.mode === "advanced" && this.settings.get(GRID_SETTING),
      snapping: () => this.services.guides.enabled(),
      camera: () => this.#state.camera,
      screen: () => this.screen,
      offset: (from, to) => this.scene.offset(from, to),
      pointAt: (screen) => this.#view.pointAt(screen),
      boundsIn: (id, space) => this.services.scene.boundsIn(id, space),
      selection: () => this.#state.selection,
      selecting: () => this.tools.current === SELECT_TOOL,
      run: (command, args) => this.run(command, args),
      invalidate: () => this.invalidate(),
      cursorChanged: () => this.#emit("cursor"),
      locale: () => this.i18n.locale,
    });
    this.#cleanup.push(() => this.rulers.dispose());
    // The rulers, the guides and the grid follow the user's settings.
    this.#cleanup.push(this.settings.subscribe(() => this.invalidate()));
    this.tools = new ToolController(
      {
        host: this.host,
        environment: () => this.environment(),
        run: <R>(command: ContributionId, args?: unknown) => this.run<R>(command, args),
        isEnabled: (command, args) => this.isEnabled(command, args),
        mode: () => this.#state.mode,
        scale: () => this.#state.camera.zoom * this.renderer.viewport.devicePixelRatio,
        invalidate: () => this.invalidate(),
        setCursor: (cursor) => {
          this.#cursor = cursor;
          this.#emit("cursor");
        },
        editText: (id, part, caret) => this.editText(id, undefined, { part, caret }),
        toolChanged: () => {
          // Parts picked with one tool are not the next tool's.
          this.services.parts.set(null);
          this.#emit("tool");
        },
      },
      options.defaultTool ?? null,
    );
    this.textEdit = new TextEditController(
      {
        doc,
        host: this.host,
        undo: this.undo,
        scene: this.scene,
        live: this.live,
        platform: this.platform,
        keymap: () => this.keymap(),
        runFromShortcut: (command) => this.runFromShortcut(command),
        run: (command, args) => this.run(command, args),
        services: () => this.services,
        changed: () => this.#emit("text"),
        ended: (id) => this.services.selection.set([id]),
        contextMenu: (at) => this.textMenu?.(at) ?? false,
        invalidate: () => this.invalidate(),
        // The height and the stored line breaking follow each edit
        // (docs/adr/0032-same-text-everywhere.md).
        fit: (id, origin) =>
          fitElementSize({ ...this.environment(), extensions: this.host }, id, {
            origin,
          }),
      },
      options.textSessions ?? ((id, opts) => this.renderer.beginTextEdit(id, opts)),
    );
    this.derived = new DerivedAssets({
      doc,
      live: this.live,
      host: this.host,
      undo: this.undo,
      element: (id) => this.scene.stored(id),
      services: () => this.services,
      store: () => this.#assetStore,
      changed: (ids) => {
        this.renderer.applyChanges(ids);
        this.thumbnails.overChanged(ids);
        for (const listener of [...this.#overListeners]) listener(ids);
        this.invalidate();
      },
    });
    this.#cleanup.push(() => this.derived.dispose());
    this.tools.selectDefault();
  }

  /** Told when what is laid over elements changed (`onOverChanged`). */
  readonly #overListeners = new Set<(ids: readonly ElementId[]) => void>();

  /**
   * Calls `listener` when what the program made from elements' data, and shows
   * from memory, changed: another view of the document draws them again.
   */
  onOverChanged(listener: (ids: readonly ElementId[]) => void): () => void {
    this.#overListeners.add(listener);
    return () => this.#overListeners.delete(listener);
  }

  /**
   * What the current tool holds back is written (`ToolHandler.settle`), and
   * what the program makes in the background is done. For an export.
   */
  settled(cancellation?: Cancellation): Promise<void> {
    this.tools.settle();
    return this.derived.settled(cancellation);
  }

  /**
   * As `settled`, before the presentation is saved as a file: for a few
   * seconds at the most, since saving waits for nothing longer
   * (docs/adr/0074-inserting-a-map.md).
   */
  async settleForSave(): Promise<void> {
    this.tools.settle();
    await this.derived.settledWithin(SAVE_WAIT_MS);
  }

  /**
   * Starts editing an element's text in place, with the caret at a point of
   * the drawing area or at the end. False if it cannot be edited in place
   * (not a text-like type, locked, or no mounted canvas). When a press of
   * the tool made the element (the text tool), an empty box is taken back as
   * if never made when editing ends. While the text is edited the element is
   * outlined, not selected; it is selected when editing ends.
   */
  editText(
    id: ElementId,
    caretAt?: Point,
    at: {
      readonly part?: string | undefined;
      readonly caret?: "start" | "end" | undefined;
    } = {},
  ): boolean {
    const press = this.#press;
    const stack = this.undo.undoStack;
    const fresh =
      (this.#toolPointer || this.#lifting) && press !== null && stack.length > press.steps
        ? { steps: press.steps, top: press.top }
        : null;
    // An element with several texts (a table's cells): the one at the point.
    const part =
      at.part ?? (caretAt !== undefined ? this.#partAt(id, caretAt) : undefined);
    // Editing a text leaves no parts picked.
    this.services.parts.set(null);
    return this.#beginText(id, caretAt, fresh, part, at.caret);
  }

  /** Which of an element's texts is at a point on screen, where it has several. */
  #partAt(id: ElementId, screen: Point): string | undefined {
    const placement = this.services.scene.placement(id);
    if (placement === null) return undefined;
    const world = this.screenToWorld(screen);
    const cx = placement.worldX + placement.w / 2;
    const cy = placement.worldY + placement.h / 2;
    const cos = Math.cos(-placement.rot);
    const sin = Math.sin(-placement.rot);
    const dx = world.x - cx;
    const dy = world.y - cy;
    return this.textEdit.partAt(id, {
      x: dx * cos - dy * sin + placement.w / 2,
      y: dx * sin + dy * cos + placement.h / 2,
    });
  }

  /**
   * Begins editing in place; `fresh`, the undo steps before the element was
   * made, when an empty box is to be taken back as if never made.
   */
  #beginText(
    id: ElementId,
    caretAt: Point | undefined,
    fresh: { readonly steps: number; readonly top: unknown } | null,
    part?: string,
    caret?: "start" | "end",
  ): boolean {
    let begun: boolean;
    try {
      begun = this.textEdit.begin(id, {
        fresh,
        ...(caretAt ? { caretAt } : {}),
        ...(part !== undefined ? { part } : {}),
        ...(caret !== undefined ? { caret } : {}),
      });
    } catch (error) {
      console.error(error);
      return false;
    }
    // While its text is edited, the element is outlined but not selected
    // (the selection tool's handles would stand on the text); it is selected
    // when editing ends.
    if (begun) this.services.selection.set([]);
    return begun;
  }

  /** The editor state behind the services. */
  get selection(): readonly ElementId[] {
    return this.#state.selection;
  }

  get camera(): CameraView {
    return this.#state.camera;
  }

  get mode(): Mode {
    return this.#state.mode;
  }

  get cursor(): Cursor {
    return this.#view.handCursor ?? this.rulers.cursor ?? this.#cursor;
  }

  /**
   * The fragment the last copy in this editor gave. The system clipboard
   * carries it too; this copy is for a paste from the context menu where the
   * browser does not let the page read the clipboard.
   */
  get clipboard(): Fragment | null {
    return this.#clipboard?.fragment ?? null;
  }

  /** What commands run against: this document, its undo manager and the services. */
  environment(): CommandEnvironment {
    return { doc: this.doc, undo: this.undo, services: this.services };
  }

  /**
   * Runs a command as one undo step, as a menu or a shortcut would. While a
   * gesture (a drag) is open on the document, commands that change the
   * document are refused ("disabled"): the drag ends in a command of its own,
   * and one run in the middle of it would leave the drag to commit over what
   * it changed (a move of an element just deleted, as an extra undo step).
   * Commands that do not change the document (undoable: false) still run;
   * undo and redo refuse by themselves until the gesture ends.
   */
  run<R = unknown>(command: ContributionId, args?: unknown): CommandOutcome<R> {
    const env = this.environment();
    if (this.host.commands.gestureActive(env)) {
      const entry = this.host.commands.get(command);
      if (entry !== undefined && entry.definition.undoable !== false)
        return { ok: false, reason: "disabled" };
    }
    return this.host.commands.execute<R>(command, env, args);
  }

  /** Whether `run` would accept the command now, with these arguments (a menu's check). */
  isEnabled(command: ContributionId, args?: unknown): boolean {
    const env = this.environment();
    if (this.host.commands.gestureActive(env)) {
      const entry = this.host.commands.get(command);
      if (entry !== undefined && entry.definition.undoable !== false) return false;
    }
    return this.host.commands.isEnabled(command, env, args);
  }

  /** Calls `listener` when the selection, camera, mode, panels, tool or cursor change. */
  subscribe(listener: (change: EditorChange) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Rises with every change listeners are told of (for the interface's reactive stores). */
  get version(): number {
    return this.#version;
  }

  #emit(change: EditorChange): void {
    this.#version++;
    for (const listener of [...this.#listeners]) {
      try {
        listener(change);
      } catch (error) {
        console.error(error);
      }
    }
  }

  /** Drops selected elements that are gone (after an undo of their creation, say). */
  #pruneSelection(): void {
    const selection = this.#state.selection;
    if (selection.length === 0) return;
    // Gone, or made a background since (undo of a detach): not selected.
    const kept = selection.filter(
      (id) =>
        this.live.get(id) !== undefined &&
        !this.live.isGone(id) &&
        !isBackground(this, id),
    );
    if (kept.length !== selection.length) this.services.selection.set(kept);
  }

  // -------------------------------------------------------------------------
  // Drawing
  // -------------------------------------------------------------------------

  /** Draws the canvas into a 2D context of one's own (tests, an offscreen canvas). */
  attach(ctx: Canvas2D, viewport: Viewport): void {
    this.renderer.attach(ctx, viewport);
    this.#screenChanged();
    this.invalidate();
  }

  /**
   * Adds the renderer's canvas to `container`; it follows the container's size
   * and the device pixel ratio. Input is the caller's (see `bindInput`).
   */
  mountCanvas(container: HTMLElement): void {
    this.renderer.mount(container);
    this.invalidate();
  }

  /** The size of the drawing area changed (with `attach`; a mounted canvas follows by itself). */
  setViewport(viewport: Viewport): void {
    this.renderer.setViewport(viewport);
    this.#screenChanged();
    this.invalidate();
  }

  /** The size last told of (`"screen"`), to tell of a change once. */
  #lastScreen: ScreenSize | null = null;

  /** Tells listeners when the drawing area's size changed (a mounted canvas follows its container). */
  #screenChanged(later = false): void {
    const { width, height } = this.renderer.viewport;
    const last = this.#lastScreen;
    if (last !== null && last.width === width && last.height === height) return;
    this.#lastScreen = { width, height };
    if (last === null) return;
    if (later) this.#screenPending = true;
    else this.#emit("screen");
  }

  /** A change of size to tell of with the next frame. */
  #screenPending = false;

  /** The size of the drawing area, in CSS pixels. */
  get screen(): ScreenSize {
    const { width, height } = this.renderer.viewport;
    return { width, height };
  }

  /** Something visible changed: draw again before the next repaint. */
  invalidate(): void {
    if (this.#disposed || this.#cancelFrame !== null) return;
    this.#cancelFrame = this.#schedule(() => {
      this.#cancelFrame = null;
      this.renderNow();
    });
  }

  /** Draws one frame now. */
  renderNow(): void {
    if (this.#disposed) return;
    if (this.#screenPending) {
      this.#screenPending = false;
      this.#emit("screen");
    }
    this.textEdit.follow();
    this.renderer.render();
  }

  /**
   * Draws again if any extension draws an overlay, or the current tool does
   * (it may show what the document holds, as editing the path does).
   */
  #overlaysChanged(): void {
    if (this.host.overlays(this.#state.mode).length > 0 || this.tools.drawsOverlay())
      this.invalidate();
  }

  /**
   * The overlay, in screen space (CSS pixels): the extensions' overlays, which
   * draw in root space through a projection (docs/adr/0013), the selection
   * outline from the renderer's screen rectangles, then the tool's preview,
   * also in root space.
   */
  #drawOverlay(ctx: DrawContext): void {
    // The grid under everything else of the overlay, then the user's guides (docs/adr/0060).
    this.rulers.drawGrid(ctx);
    this.rulers.drawGuides(ctx);
    const overlays = this.host.overlays(this.#state.mode);
    if (overlays.length > 0) {
      const context = this.host.commands.context(this.environment());
      const projected = projectedContext(ctx, this.projection(null));
      for (const overlay of overlays) {
        try {
          if (overlay.definition.visible?.(context) === false) continue;
          overlay.definition.draw(projected, context);
        } catch (error) {
          console.error(error);
        }
      }
    }
    const px = 1 / ctx.scale;
    // Text in a font that is missing (docs/adr/0058).
    for (const id of this.#missingFonts.elements) {
      const rect = this.renderer.screenBounds(id);
      if (rect === null) continue;
      const path = ctx.createPath();
      rect.corners.forEach((corner, i) => {
        if (i === 0) path.moveTo(corner.x, corner.y);
        else path.lineTo(corner.x, corner.y);
      });
      path.closePath();
      ctx.stroke(path, {
        color: MISSING_FONT_COLOR,
        width: 2 * px,
        dash: [6 * px, 4 * px],
      });
    }
    const edited = this.textEdit?.id ?? null;
    const outline = edited === null ? null : this.renderer.screenBounds(edited);
    if (outline !== null) {
      const path = ctx.createPath();
      outline.corners.forEach((corner, i) => {
        if (i === 0) path.moveTo(corner.x, corner.y);
        else path.lineTo(corner.x, corner.y);
      });
      path.closePath();
      ctx.stroke(path, { color: SELECTION_COLOR, width: px, dash: [4 * px, 3 * px] });
    }
    for (const id of this.#state.selection) {
      const rect = this.renderer.screenBounds(id);
      if (rect === null) continue;
      const path = ctx.createPath();
      rect.corners.forEach((corner, i) => {
        if (i === 0) path.moveTo(corner.x, corner.y);
        else path.lineTo(corner.x, corner.y);
      });
      path.closePath();
      ctx.stroke(path, { color: SELECTION_COLOR, width: 2 * px });
    }
    this.tools.drawOverlay(projectedContext(ctx, this.projection(null)), (space) =>
      projectedContext(ctx, this.projection(space)),
    );
    // The rulers follow every frame the canvas draws.
    this.#paintRulers?.(this.rulers.model());
  }

  #paintRulers: ((model: RulerModel | null) => void) | null = null;

  /**
   * Who paints the rulers (ruler-view.ts): called with their model each
   * time the canvas is drawn, null while they are hidden.
   */
  setRulerPainter(paint: ((model: RulerModel | null) => void) | null): void {
    this.#paintRulers = paint;
    this.invalidate();
  }

  /**
   * How a space of the document (a container's, or the root's) lies on the
   * screen now: screen = point * scale + (ox, oy), in CSS pixels. Computed
   * from the offset between that space and the camera's, so it stays exact
   * wherever the camera is anchored.
   */
  projection(space: ElementId | null): Projection {
    const viewport = this.renderer.viewport;
    const camera = this.#state.camera;
    const map = spaceMap(camera, viewport, this.scene.offset(space, camera.space));
    const ratio = viewport.devicePixelRatio;
    return { space, scale: map.scale / ratio, ox: map.ox / ratio, oy: map.oy / ratio };
  }

  // -------------------------------------------------------------------------
  // The camera (camera-control.ts, docs/adr/0009)
  // -------------------------------------------------------------------------

  screenToWorld(point: Point): Point {
    return screenToWorld(
      this.#state.camera,
      this.screen,
      (a, b) => this.scene.offset(a, b),
      point,
    );
  }

  /** Shows `rect` (root space by default) filling the view. */
  fit(rect: Rect, space: ElementId | null = null): void {
    this.services.camera.fit(rect, space);
  }

  /** Shows everything the document has at the top level. */
  fitAll(): void {
    let all: Rect | null = null;
    for (const id of topLevel(this.live)) {
      const b = this.live.bounds(id);
      if (b === null) continue;
      if (all === null) all = b;
      else {
        const x = Math.min(all.x, b.x);
        const y = Math.min(all.y, b.y);
        all = {
          x,
          y,
          w: Math.max(all.x + all.w, b.x + b.w) - x,
          h: Math.max(all.y + all.h, b.y + b.h) - y,
        };
      }
    }
    if (all !== null && this.screen.width > 0 && this.screen.height > 0) this.fit(all);
  }

  /** Zooms by `factor` about a point on screen, which stays where it is. */
  zoomAt(point: Point, factor: number): void {
    if (!this.#inputEnabled || this.#toolTakes(point, point, factor)) return;
    this.#view.zoomAt(point, factor);
  }

  /**
   * Moves the canvas by a distance in screen pixels; `at` is where the pointer
   * is, for a pan with the wheel or a trackpad.
   */
  pan(dx: number, dy: number, at?: Point): void {
    if (!this.#inputEnabled) return;
    if (at !== undefined && this.#toolTakes(at, { x: at.x + dx, y: at.y + dy }, 1))
      return;
    this.#view.pan(dx, dy);
  }

  /** Whether the current tool takes a move of the view for one of its own. */
  #toolTakes(from: Point, to: Point, factor: number): boolean {
    if (!this.tools.movesView()) return false;
    const place = (screen: Point) => ({
      screen,
      world: this.screenToWorld(screen),
      local: this.#view.pointAt(screen),
    });
    return this.tools.moveView({ from: place(from), to: place(to), factor });
  }

  /**
   * Two fingers moved (or a pinch on a trackpad): the point that was between
   * them at `from` (on screen) is now at `to`, and the view is scaled by `factor`.
   */
  pinch(from: Point, to: Point, factor: number): void {
    if (!this.#inputEnabled || this.#toolTakes(from, to, factor)) return;
    this.#view.pinch(from, to, factor);
  }

  /** A point in root space on screen (CSS pixels of the canvas). */
  worldToScreen(point: Point): Point {
    return this.#view.toScreen(point);
  }

  /** A point on screen in the camera's own space, exact at any zoom. */
  pointerAt(screen: Point): SpacePoint {
    return this.#view.pointAt(screen);
  }

  // -------------------------------------------------------------------------
  // Input
  // -------------------------------------------------------------------------

  #modifiers(e: {
    shiftKey: boolean;
    altKey: boolean;
    ctrlKey: boolean;
    metaKey: boolean;
  }): Modifiers {
    return {
      shift: e.shiftKey,
      alt: e.altKey,
      ctrl: e.ctrlKey,
      meta: e.metaKey,
      mod: this.platform.mac ? e.metaKey : e.ctrlKey,
    };
  }

  #toolEvent(e: PointerInput): ToolPointerEvent {
    const screen = { x: e.x, y: e.y };
    const world = this.screenToWorld(screen);
    this.#view.notePointer(screen, world);
    const samples =
      e.coalesced !== undefined && e.coalesced.length > 0
        ? e.coalesced.map((c) => {
            const at = { x: c.x, y: c.y };
            return {
              screen: at,
              world: this.screenToWorld(at),
              local: this.#view.pointAt(at),
              pressure: c.pressure,
            };
          })
        : undefined;
    return {
      screen,
      world,
      local: this.#view.pointAt(screen),
      pointerType: e.pointerType,
      button: e.button,
      pressure: e.pressure,
      modifiers: this.#modifiers(e),
      ...(samples !== undefined ? { samples } : {}),
    };
  }

  /**
   * Whether the canvas takes input (pointer, keys, wheel). The program turns
   * it off while a document closes or offers to be saved as a file; a drag in
   * progress is then cancelled.
   */
  setInputEnabled(enabled: boolean): void {
    if (enabled === this.#inputEnabled) return;
    this.#inputEnabled = enabled;
    if (!enabled) {
      this.tools.settle();
      this.textEdit.end();
      this.#setToolPointer(false);
      this.tools.pointerCancel();
      this.#view.handUp(null);
      this.#view.releaseHand();
    }
  }

  get inputEnabled(): boolean {
    return this.#inputEnabled;
  }

  /** A pointer is down on the canvas and belongs to the tool (a click or a drag). */
  get pointerActive(): boolean {
    return this.#toolPointer;
  }

  #setToolPointer(down: boolean): void {
    if (down === this.#toolPointer) return;
    this.#toolPointer = down;
    this.#emit("pointer");
  }

  pointerDown(e: PointerInput): void {
    if (!this.#inputEnabled) return;
    if (this.#view.handDown({ x: e.x, y: e.y })) return;
    // A press on the canvas ends text editing (presses inside the editing
    // element never reach the canvas).
    this.textEdit.end();
    // A press on a ruler, or on a guide with the selection tool (docs/adr/0060).
    if (this.rulers.down({ x: e.x, y: e.y }, e.button)) {
      this.#lastPress = null;
      return;
    }
    if (this.#doubleClickEdit(e)) return;
    this.#setToolPointer(true);
    const stack = this.undo.undoStack;
    this.#press = {
      selection: this.#state.selection,
      tool: this.tools.current,
      steps: stack.length,
      top: stack[stack.length - 1],
    };
    this.tools.pointerDown(this.#toolEvent(e));
  }

  pointerMove(e: PointerInput): void {
    if (!this.#inputEnabled) return;
    if (this.#view.handMove({ x: e.x, y: e.y })) return;
    if (this.rulers.move({ x: e.x, y: e.y }, this.#modifiers(e))) return;
    if (this.#swallow) return;
    if (!this.#toolPointer) this.rulers.hover({ x: e.x, y: e.y });
    this.tools.pointerMove(this.#toolEvent(e));
  }

  pointerUp(e: PointerInput): void {
    if (!this.#inputEnabled) return;
    if (this.#view.handUp({ x: e.x, y: e.y })) return;
    if (this.rulers.up({ x: e.x, y: e.y }, this.#modifiers(e))) return;
    if (this.#swallow) {
      this.#swallow = false;
      return;
    }
    this.#setToolPointer(false);
    // What the tool makes as the button is let go (a text box drawn with a
    // drag) is still made by this press: left empty, it is taken back.
    this.#lifting = true;
    try {
      this.tools.pointerUp(this.#toolEvent(e));
    } finally {
      this.#lifting = false;
    }
  }

  pointerCancel(): void {
    if (this.#view.handUp(null)) return;
    if (this.rulers.cancel()) return;
    this.#swallow = false;
    this.#setToolPointer(false);
    this.tools.pointerCancel();
  }

  /**
   * The press turned out to be the first finger of a pinch: everything it did
   * is taken back. The hand lets go of it, or the tool's drag is cancelled,
   * then every undo step made since the press is undone and dropped from the
   * redo stack (a tool may run a command as soon as the finger goes down, as
   * the text sketch does), and the selection and the tool are put back as
   * they were before the press. Steps are only taken back while the stack
   * still holds the step that was last before the press, so nothing older is
   * ever undone.
   */
  pointerWithdraw(): void {
    if (this.#view.handUp(null)) return;
    if (this.rulers.cancel()) return;
    const press = this.#press;
    if (!this.#toolPointer || press === null) return;
    this.pointerCancel();
    this.#press = null;
    const undo = this.undo;
    if (undo.undoStack[press.steps - 1] === press.top) {
      let taken = 0;
      while (undo.undoStack.length > press.steps) {
        const length = undo.undoStack.length;
        undo.undo();
        if (undo.undoStack.length >= length) break;
        taken++;
      }
      undo.redoStack.splice(Math.max(0, undo.redoStack.length - taken), taken);
    }
    if (press.tool !== null && this.tools.current !== press.tool)
      this.tools.select(press.tool);
    this.services.selection.set(press.selection);
  }

  /**
   * A second press of the primary button close in time and place to the
   * first, on an element whose text can be edited in place: editing begins,
   * with the caret where the pointer is, and the press is not the tool's.
   * With the selection tool, on empty canvas or a frame's background (not
   * its name), the canvas's double-click action runs there instead (a new
   * text, docs/adr/0019); a locked element counts as empty canvas, the
   * tool's own places (handles, the padlock, the box of the selection
   * between its elements) do not.
   */
  #doubleClickEdit(e: PointerInput): boolean {
    if (e.button !== 0) return false;
    const now = typeof performance === "object" ? performance.now() : Date.now();
    const last = this.#lastPress;
    // A locked element and a background image count as empty canvas.
    const hit = this.renderer.hitTest(e.x, e.y, {
      accept: (id) => !this.live.isLocked(id) && !isBackground(this, id),
    });
    const owned = this.tools.ownsPress(this.#toolEvent(e));
    this.#lastPress = { t: now, x: e.x, y: e.y, hit, owned };
    if (last === null || now - last.t > DOUBLE_CLICK_MS) return false;
    if (Math.hypot(e.x - last.x, e.y - last.y) > DOUBLE_CLICK_PX) return false;
    const point = { x: e.x, y: e.y };
    if (hit === null || !this.textEdit.canEdit(hit)) {
      // Both presses on an element whose type opens a tool for it (a free
      // shape's points, since 1.31): that tool, with the element selected.
      if (
        hit !== null &&
        last.hit === hit &&
        !last.owned &&
        !owned &&
        this.#openTool(hit)
      ) {
        this.#lastPress = null;
        this.#swallow = true;
        return true;
      }
      // Both presses on empty canvas (or the same frame's background): not
      // a click on an element that was locked in between, say, nor on a
      // handle, the padlock or between the selection's elements, which are
      // the tool's.
      if (last.hit !== hit || last.owned || owned) return false;
      if (!this.#emptyForDoubleClick(point, hit)) return false;
      // On what a frame is filled with, one of its parts (a country of a map,
      // since 2.6): the first click selected the map, the second picks in it.
      if (hit !== null && this.#pickPartAt(hit, e)) {
        this.#lastPress = null;
        this.#swallow = true;
        return true;
      }
      const action = this.canvasActions().find((c) => c.definition.canvas?.doubleClick);
      if (action === undefined) return false;
      this.#lastPress = null;
      if (!this.runCanvasAction(action.id, this.canvasPlace(point)).ok) return false;
      this.#swallow = true;
      return true;
    }
    // A press the tool takes as its own (a handle over a text, anything
    // while the path is edited on the canvas) does not edit the text.
    if (last.owned || owned) return false;
    // A type with a tool of its own for this (a free shape's points) has its text
    // edited on the letters only, where the mode has the tool (since 2.10).
    if (
      last.hit === hit &&
      this.#partAt(hit, point) === undefined &&
      this.#openTool(hit)
    ) {
      this.#lastPress = null;
      this.#swallow = true;
      return true;
    }
    this.#lastPress = null;
    if (!this.editText(hit, point)) return false;
    this.#swallow = true;
    return true;
  }

  /**
   * Picks the tool an element's type opens for it on a double click
   * (`ElementTypeEditing.openTool`, since 1.31), with the element selected:
   * only with the selection tool, on an element the user may change, and
   * where the mode offers the tool.
   */
  #openTool(id: ElementId): boolean {
    if (this.tools.current !== SELECT_TOOL) return false;
    if (this.live.isGone(id) || this.live.isLocked(id)) return false;
    const record = this.scene.element(id);
    if (record === undefined || !this.host.capabilities(record).editContent) return false;
    const editing = this.host.elementType(record.type)?.editing;
    if (!editing?.openTool) return false;
    const read = this.host.read(record, documentSettings({ doc: this.doc }));
    if (read === undefined) return false;
    let tool: string | null;
    try {
      tool = editing.openTool(read.model);
    } catch (error) {
      console.error(error);
      return false;
    }
    if (tool === null || !this.tools.available().some((t) => t.id === tool)) return false;
    this.services.selection.set([id]);
    return this.tools.select(tool);
  }

  /**
   * A right click at a point on screen of the one element that is selected: the part
   * there is picked, unless it is among those that are, so that the menu is for it
   * (a country of a map, since 2.10).
   */
  pickForMenu({ x, y }: Point): void {
    const [id, ...more] = this.selection;
    if (id === undefined || more.length > 0) return;
    const press: PointerInput = {
      ...{ x, y, pointerType: "mouse", button: 2, pressure: 0 },
      ...{ shiftKey: false, altKey: false, ctrlKey: false, metaKey: false },
    };
    this.#pickPartAt(id, press, true);
  }

  /**
   * Picks the part of an element, or of what fills it, that is at a point on screen.
   * With `keep`, what is picked stays where the point is on one of those.
   */
  #pickPartAt(id: ElementId, e: PointerInput, keep = false): boolean {
    const env = { ...this.environment(), extensions: this.host };
    const element = pickableIn(env, id);
    if (element === null) return false;
    const session = { environment: () => env, extensions: this.host };
    const part = partUnder(session, element, this.#toolEvent(e));
    if (part === null) return false;
    const now = this.services.parts.get();
    if (keep && now?.id === element.id && now.parts?.includes(part)) return true;
    pickPart(env, element, part);
    return true;
  }

  /**
   * Whether a double click at a point on screen is on empty canvas for the
   * selection tool: nothing there (or only a locked element), or a frame's
   * background, but not the name above a frame.
   */
  #emptyForDoubleClick(point: Point, hit: ElementId | null): boolean {
    if (this.tools.current !== SELECT_TOOL) return false;
    if (hit !== null && this.live.get(hit)?.type !== FRAME_TYPE) return false;
    const name = labelAt(
      this.doc,
      shownFrames(this.services, this.doc),
      this.screenToWorld(point),
      this.#state.camera.zoom,
    );
    return name === null;
  }

  // -------------------------------------------------------------------------
  // Empty canvas (docs/adr/0019)
  // -------------------------------------------------------------------------

  /**
   * A place on empty canvas at a point on screen (CSS pixels): where it is
   * in root space, the frame there that elements can be put into, and where
   * it is in that frame.
   */
  canvasPlace(point: Point): CanvasPlace {
    const world = this.screenToWorld(point);
    // Through the camera's own space, which is exact at any zoom.
    const at = this.#view.pointAt(point);
    // Root space cannot tell frames apart deep in a frame far from the root
    // (docs/adr/0025): there each frame is asked in its own space.
    const zoom = this.#state.camera.zoom;
    const frame =
      Math.max(Math.abs(world.x), Math.abs(world.y)) * zoom > PRECISION_BUDGET
        ? frameAtExactly(this.doc, this.services.scene, at)
        : frameAt(this.doc, world);
    const shift = this.services.scene.offset(at.space, frame);
    return {
      world,
      frame,
      local: { x: at.x + shift.x, y: at.y + shift.y },
      zoom: this.#state.camera.zoom,
    };
  }

  /**
   * The commands offered on empty canvas in the current mode (their
   * `canvas`) that are shown now (`visible`), in registration order.
   */
  canvasActions(): RegisteredCommand[] {
    const env = this.environment();
    return this.host.commands
      .list(this.#state.mode)
      .filter(
        (c) =>
          c.definition.canvas !== undefined && this.host.commands.isVisible(c.id, env),
      );
  }

  /** A canvas action's arguments at a place; undefined when it has none or they fail. */
  canvasArgs(command: ContributionId, place: CanvasPlace): unknown {
    const action = this.host.commands.get(command)?.definition.canvas;
    try {
      return action?.args?.(place);
    } catch (error) {
      console.error(error);
      return undefined;
    }
  }

  /**
   * Runs a command offered on empty canvas at a place, as one undo step.
   * When it makes a text (`editsText`), editing it in place begins, and a
   * box left empty is taken back as if never made.
   */
  runCanvasAction(command: ContributionId, place: CanvasPlace): CommandOutcome {
    const action = this.host.commands.get(command)?.definition.canvas;
    if (action === undefined) return { ok: false, reason: "unknown" };
    const stack = this.undo.undoStack;
    const before = { steps: stack.length, top: stack[stack.length - 1] };
    const outcome = this.run(command, this.canvasArgs(command, place));
    if (outcome.ok && action.editsText === true && typeof outcome.value === "string")
      this.#beginText(outcome.value, undefined, before);
    return outcome;
  }

  /** The canvas lost focus: keys held down (Space) are let go. */
  focusLost(): void {
    this.#view.releaseHand();
  }

  /**
   * A key was pressed on the canvas. The current tool gets it first (Escape
   * cancels its drag); then the keyboard map: commands, then tools. Returns
   * null if nothing used it; otherwise the caller prevents the browser's
   * default (also when the command was disabled, so that Ctrl+D with nothing
   * selected does not open the browser's bookmark dialog).
   *
   * Copy, cut and paste (Mod+C, Mod+X, Mod+V) are left to the browser, which
   * then sends its copy, cut and paste events; the page passes those to
   * `clipboardCopy`, `clipboardCut` and `clipboardPaste`, with the system
   * clipboard's data.
   */
  keyDown(input: KeyInput & { readonly repeat?: boolean }): KeyResult {
    const toolEvent: ToolKeyEvent = {
      key: input.key,
      modifiers: this.#modifiers(input),
      repeat: input.repeat ?? false,
    };
    if (!this.#inputEnabled) return null;
    if (this.tools.keyDown(toolEvent)) return { kind: "tool-key" };
    if (isEnterKey(input) && !input.repeat) {
      const selection = this.#state.selection;
      if (selection.length === 1 && this.textEdit.canEdit(selection[0]!)) {
        if (this.editText(selection[0]!)) return { kind: "edit-text" };
      }
      // With a tool other than the default one, Enter does what a click in
      // the middle of the visible area does (docs/adr/0026), so that what a
      // tool makes with a click (a shape, a text, a frame) is reached from
      // the keyboard too.
      if (this.#clickWithTool()) return { kind: "tool-key" };
    }
    if (isHandKey(input) && this.#view.holdHand(this.#toolPointer))
      return { kind: "hand" };
    if (isClipboardKey(input, this.platform)) return null;
    const match = matchShortcut(input, this.platform, this.#keymapFor().map);
    if (match === undefined) return null;
    const target = match.value;
    if (target.kind === "tool") {
      if (!input.repeat) this.tools.select(target.id);
      return { kind: "tool", tool: target.id };
    }
    return {
      kind: "command",
      command: target.id,
      outcome: this.runFromShortcut(target.id),
    };
  }

  /** A click of the current tool in the middle of the visible area, unless it is the default tool. */
  #clickWithTool(): boolean {
    const current = this.tools.current;
    if (current === null || current === this.tools.defaultTool) return false;
    const { width, height } = this.screen;
    if (!(width > 0 && height > 0)) return false;
    const press: PointerInput = {
      x: width / 2,
      y: height / 2,
      pointerType: "mouse",
      button: 0,
      pressure: 0.5,
      shiftKey: false,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
    };
    this.pointerDown(press);
    this.pointerUp(press);
    return true;
  }

  keyUp(input: KeyInput): boolean {
    if (!this.#inputEnabled) return false;
    // Space let go with a modifier held still puts the hand away.
    if (input.key === " " && this.#view.releaseHand()) return true;
    return this.tools.keyUp({
      key: input.key,
      modifiers: this.#modifiers(input),
      repeat: false,
    });
  }

  /** Whether a copy in this editor left something to paste (what Paste in the command search pastes). */
  get hasClipboard(): boolean {
    return this.#clipboard !== null;
  }

  /**
   * The browser's copy event: copies the selection, onto `target` (the
   * event's clipboard data) and into the editor's memory, with where it was
   * copied from. True if something was copied.
   */
  clipboardCopy(target?: ClipboardTarget): boolean {
    if (!this.#inputEnabled || this.#state.selection.length === 0) return false;
    const outcome = this.runFromShortcut(BASICS.copy);
    if (!outcome.ok || this.#clipboard === null) return false;
    if (target !== undefined)
      writeFragment(target, this.#clipboard.fragment, this.#clipboard.origin);
    return true;
  }

  /** The browser's cut event: copies the selection, then deletes it. */
  clipboardCut(target?: ClipboardTarget): boolean {
    if (!this.clipboardCopy(target)) return false;
    return this.runFromShortcut(BASICS.delete).ok;
  }

  /**
   * The browser's paste event, with what the clipboard holds (`readClipboard`
   * of its data): pastes a fragment of the program. Text and files from other
   * programs are not pasted yet (false, so the browser's default goes on).
   * What the program does not paste (too large, another version, damaged) is
   * told in a notice. Without `content`, pastes what the last copy in this
   * editor gave. True if something was pasted.
   */
  clipboardPaste(content?: ClipboardContent, at?: Point): boolean {
    if (!this.#inputEnabled) return false;
    // The point in the space of the frame there: exact at any zoom.
    const place = at === undefined ? undefined : this.canvasPlace(at);
    const world =
      place === undefined
        ? undefined
        : { space: place.frame, x: place.local.x, y: place.local.y };
    if (content === undefined) {
      if (this.#clipboard === null) return false;
      return this.#paste(this.#clipboard.fragment, this.#clipboard.origin, world).ok;
    }
    if (content.problem !== null) {
      this.#notify(PASTE_PROBLEMS[content.problem]);
      return false;
    }
    if (content.fragment === undefined) {
      // From another program: cells picked in an element take it first (a
      // table copied in a spreadsheet, pasted into a table's cells), then an
      // importer that reads it (a new table), and only then the files on the
      // clipboard (a spreadsheet puts a picture of the cells there too).
      const paste = { text: content.text, html: content.html ?? null };
      if (paste.text !== null || paste.html !== null) {
        if (this.#pasteIntoParts(paste)) return true;
        if (this.#pasteAsImport(paste, at)) return true;
      }
      // Files (an image copied in another program, files copied in a file
      // manager) go to the importers; the paste is told as done when the
      // import starts, so the browser does nothing else with them.
      const files = content.files.filter(isImportFile);
      if (files.length === 0 || !this.canImport) return false;
      void this.importFiles(files, at);
      return true;
    }
    return this.#paste(content.fragment, content.origin, world).ok;
  }

  /**
   * A paste from another program into the parts picked in an element (since
   * 1.27): the command its type gives for the anchor part, as one undo step.
   * False where nothing is picked in a type that takes pastes.
   */
  #pasteIntoParts(paste: PastedContent): boolean {
    const picked = this.services.parts.get();
    if (picked === null) return false;
    const record = this.scene.element(picked.id);
    if (record === undefined) return false;
    const editing = this.host.elementType(record.type)?.editing;
    if (!editing?.partPaste) return false;
    const read = this.host.read(record, documentSettings({ doc: this.doc }));
    if (read === undefined) return false;
    let found: { readonly command: string; readonly args: unknown } | null;
    try {
      const size = record.size ?? { w: 0, h: 0 };
      found = editing.partPaste(
        read.model,
        { id: picked.id, w: size.w, h: size.h },
        picked.anchor,
        paste,
        true,
      );
    } catch (error) {
      console.error(error);
      return true;
    }
    // With parts picked, a paste the type does not take is not put elsewhere.
    if (found !== null) this.run(found.command, found.args);
    return true;
  }

  /**
   * A paste from another program that an importer reads (since 1.27, a table
   * copied in a spreadsheet): pasted as an import, where the menu was opened
   * or in the middle of the view. False where no importer takes it.
   */
  #pasteAsImport(paste: PastedContent, at: Point | undefined): boolean {
    const view = this.services.camera.viewport();
    const context = {
      assets: this.#assetStore ?? NO_ASSETS,
      view,
      zoom: this.#state.camera.zoom,
      cancellation: { cancelled: false, onCancel: () => () => {} },
      progress: () => {},
    };
    for (const importer of this.host.importers(this.#state.mode)) {
      const read = importer.definition.readPaste;
      if (read === undefined) continue;
      let result: ImportResult | null;
      try {
        result = read(paste, context);
      } catch (error) {
        console.error(error);
        continue;
      }
      if (result === null) continue;
      const target =
        at !== undefined && this.screen.width > 0
          ? this.screenToWorld(at)
          : { x: view.x + view.w / 2, y: view.y + view.h / 2 };
      const [placed] = placeFragments([result.fragment], target, 0);
      const outcome =
        placed === undefined || result.fragment.roots.length === 0
          ? null
          : this.run(BASICS.paste, {
              fragment: placed.fragment,
              parent: null,
              dx: placed.dx,
              dy: placed.dy,
            });
      this.#tellImport(result.notices, outcome?.ok === true);
      if (outcome?.ok === true) {
        const made = (outcome.value as { readonly ids?: readonly ElementId[] }).ids ?? [];
        if (made.length > 0) this.services.selection.set(made);
        this.invalidate();
      }
      return true;
    }
    return false;
  }

  /** Pastes a fragment (still unchecked) where it was copied from, within the limits. */
  #paste(
    fragment: unknown,
    origin: ClipboardOrigin | null,
    at?: PasteInput["at"],
  ): CommandOutcome {
    if (!withinLimits(fragment)) {
      this.#notify(PASTE_PROBLEMS["too-large"]);
      return { ok: false, reason: "disabled" };
    }
    const outcome = this.run(BASICS.paste, {
      fragment,
      ...this.#pasteTarget(fragment, origin, at),
    });
    if (outcome.ok) {
      this.dismissNotice();
      const roots = readFragment(fragment).fragment?.roots ?? [];
      const made = (outcome.value as { readonly ids?: readonly ElementId[] }).ids ?? [];
      const last = this.#lastPaste;
      const key = roots.join(" ");
      this.#lastPaste = {
        roots: key,
        ids: [...(last?.roots === key ? last.ids : []), ...made],
      };
      const assets = (outcome.value as { readonly assets?: readonly AssetId[] }).assets;
      if (assets !== undefined && assets.length > 0) void this.#adopt(assets);
    } else if (!this.host.commands.gestureActive(this.environment()))
      this.#notify(PASTE_PROBLEMS.damaged);
    return outcome;
  }

  /**
   * After a paste: the bytes of its assets are brought into this document's
   * store where the program has them; what it does not have (copied from
   * another program or browser) is told in a notice, so that a save that
   * would lack those images is never silent.
   */
  async #adopt(assets: readonly AssetId[]): Promise<void> {
    const adopt = this.#adoptAssets;
    if (adopt === null) return;
    let missing: AssetId[];
    try {
      missing = await adopt(assets);
    } catch {
      missing = [...assets];
    }
    if (this.#disposed) return;
    const found = assets.filter((id) => !missing.includes(id));
    if (found.length > 0) this.imagesChanged(found);
    if (missing.length > 0)
      this.#notify("editor:paste.assetsMissing", { count: missing.length });
  }

  /** Where a paste lands: the rule of paste-target.ts (docs/adr/0014). */
  #pasteTarget(
    raw: unknown,
    origin: ClipboardOrigin | null,
    at?: PasteInput["at"],
  ): PasteTarget {
    const { fragment } = readFragment(raw);
    const roots = fragment?.roots ?? [];
    const last = this.#lastPaste;
    const copies = last !== null && last.roots === roots.join(" ") ? last.ids : [];
    return pasteTarget({
      scene: this.live,
      frameType: FRAME_TYPE,
      frames: openFrames(this.doc, this.live, frameIds(this.doc), [...roots, ...copies]),
      roots,
      copies,
      bounds: fragment === null ? null : fragmentBounds(fragment),
      origin,
      selection: this.selection,
      view: this.screen.width === 0 ? null : this.services.camera.viewport(),
      ...(at !== undefined ? { at } : {}),
    });
  }

  /** Where a fragment copied now comes from: its roots' container, and that container's origin. */
  #originOf(fragment: Fragment): ClipboardOrigin {
    const first = fragment.roots[0];
    const container =
      first === undefined || this.live.get(first) === undefined
        ? null
        : this.live.logicalParentOf(first);
    return { container, at: this.live.offset(container, null) };
  }

  /** A message for the user (a paste refused, say), until dismissed or replaced. */
  get notice(): EditorNotice | null {
    return this.#notice;
  }

  dismissNotice(): void {
    if (this.#notice === null) return;
    this.#notice = null;
    this.#emit("notice");
  }

  #notify(message: string, values?: MessageValues): void {
    this.#notice = values === undefined ? { message } : { message, values };
    this.#emit("notice");
  }

  // -------------------------------------------------------------------------
  // Importing files (import.ts, docs/adr/0012)
  // -------------------------------------------------------------------------

  // -------------------------------------------------------------------------
  // The canvas's background and the palette (background.ts, docs/adr/0021)
  // -------------------------------------------------------------------------

  /** The canvas's background the document sets, or null for none (white). */
  get background(): Fill | null {
    return this.#background;
  }

  /** The document's palette: the colours offered first in every colour picker. */
  get palette(): FillColor[] {
    return documentPalette(this.doc);
  }

  /**
   * Shows a background on the canvas while one is being chosen (a colour
   * dragged in a picker), without changing the document; undefined goes
   * back to the document's. The thumbnails keep the document's.
   */
  previewBackground(fill: Fill | null | undefined): void {
    this.#backgroundPreview = fill;
    this.#syncBackground();
  }

  /**
   * Fits the elements that read these settings to how they look now
   * (`fitElementSize`, docs/adr/0023), with an origin the undo manager does
   * not track: what another user's change of a setting made of them here.
   * The deleted ones too: an undo may bring them back.
   */
  #fitAfterRemote(keys: readonly string[]): void {
    if (this.#disposed) return;
    const ids = elementsReading(this.doc, this.live, this.host, keys, { gone: true });
    if (ids.length === 0) return;
    const env = { ...this.environment(), extensions: this.host };
    edit(
      this.doc,
      () => {
        for (const id of ids) fitElementSize(env, id, { origin: FIT_ORIGIN });
      },
      { origin: FIT_ORIGIN },
    );
  }

  /**
   * The presentation's own fonts that text uses and that are missing, and
   * the elements whose text is in one (docs/adr/0058-own-fonts.md): marked
   * on the canvas, and told once when a font goes missing.
   */
  get missingFonts(): MissingFonts {
    return this.#missingFonts;
  }

  /** Looks for missing fonts soon: after a change, once the change has settled. */
  #scheduleFontCheck(): void {
    if (this.#disposed || this.#fontCheck !== null) return;
    this.#fontCheck = setTimeout(() => {
      this.#fontCheck = null;
      this.#checkFonts();
    }, FONT_CHECK_DELAY);
  }

  #checkFonts(): void {
    if (this.#disposed) return;
    const before = this.#missingFonts;
    const now = missingFonts({
      doc: this.doc,
      live: this.live,
      host: this.host,
      element: (id) => this.scene.element(id),
      state: (font) => this.renderer.documentFontState(font),
    });
    if (
      now.fonts.join() === before.fonts.join() &&
      now.elements.size === before.elements.size &&
      [...now.elements].every((id) => before.elements.has(id))
    )
      return;
    this.#missingFonts = now;
    const added = now.fonts.filter((id) => !before.fonts.includes(id));
    if (added.length > 0) {
      const settings = documentSettings({ doc: this.doc });
      const name = added.map((id) => readDocumentFont(settings, id)?.name).find((n) => n);
      if (name !== undefined && name !== null)
        this.#notify(FONT_NOTICES.missingNamed, { name });
      else this.#notify(FONT_NOTICES.missing);
    }
    this.#emit("fonts");
    this.invalidate();
  }

  /**
   * The renderer's fonts have loaded: the elements whose text was measured
   * before they had (a fit of a text in a font not loaded yet) are fitted
   * again with them, not as an undo step (docs/adr/0023).
   */
  fontsLoaded(): void {
    this.#scheduleFontCheck();
    if (this.#disposed || this.#measureAgain.size === 0) return;
    const ids = [...this.#measureAgain];
    this.#measureAgain.clear();
    const env = { ...this.environment(), extensions: this.host };
    edit(
      this.doc,
      () => {
        for (const id of ids)
          if (this.live.get(id) !== undefined)
            fitElementSize(env, id, { origin: FIT_ORIGIN });
      },
      { origin: FIT_ORIGIN },
    );
  }

  /**
   * Image assets arrived or changed (their bytes, or their reduced versions):
   * the canvas and the slides' pictures draw them again.
   */
  imagesChanged(assets: readonly string[]): void {
    if (this.#disposed) return;
    this.renderer.imagesChanged(assets);
    this.thumbnails.imagesChanged(assets);
  }

  /** Gives the renderer and the thumbnails the background now. */
  #syncBackground(): void {
    const stored = documentBackground(this.doc);
    const changed = !sameFill(stored, this.#background);
    this.#background = stored;
    const preview = this.#backgroundPreview;
    const shown = (preview === undefined ? stored : preview) ?? this.#defaultBackground;
    if (!sameFill(shown, this.renderer.background)) {
      this.renderer.setBackground(shown);
      this.invalidate();
    }
    if (changed) this.thumbnails.setBackground(stored ?? this.#defaultBackground);
  }

  /**
   * The bytes of an asset, from the asset store; undefined where there are
   * none or they cannot be read (for content that must be parsed whole).
   */
  async assetBytes(id: string): Promise<Uint8Array | undefined> {
    const content = await this.#assetStore?.get(id as AssetId);
    if (content === undefined) return undefined;
    try {
      return new Uint8Array(await content.arrayBuffer());
    } catch {
      return undefined;
    }
  }

  /** Whether files can be imported (an asset store was given). */
  get canImport(): boolean {
    return this.#assetStore !== null;
  }

  /** True while an import runs. */
  get importing(): boolean {
    return this.#imports.running;
  }

  /** How far the import started last has come, or null when none runs. */
  get importProgress(): ImportProgress | null {
    return this.#imports.progress;
  }

  /** Cancels the imports that run: nothing of them is pasted. */
  cancelImport(): void {
    this.#imports.cancel();
  }

  /**
   * The report of the last import that gave more than one notice: what was
   * left out or approximated, until dismissed. One notice is shown as a
   * notice.
   */
  get importReport(): readonly ReportLine[] | null {
    return this.#imports.report;
  }

  dismissImportReport(): void {
    this.#imports.dismissReport();
  }

  /** The context importers get, for an import that runs; `at` is where the user dropped what is imported. */
  #importContext(store: AssetStore, run: ImportRun, at?: Point) {
    return {
      ...(at === undefined ? {} : { at }),
      assets: store,
      view: this.services.camera.viewport(),
      zoom: this.#state.camera.zoom,
      cancellation: run.cancellation,
      progress: (fraction: number | undefined) => run.progress(fraction),
    };
  }

  /**
   * Tells what an import gave: one notice as a notice, more in the import's
   * report; none takes away a notice from before where something was done.
   */
  #tellImport(notices: readonly Notice[], done: boolean): void {
    if (notices.length > 1) {
      this.dismissNotice();
      this.#imports.showReport(notices);
    } else if (notices.length === 1)
      this.#notify(notices[0]!.message, notices[0]!.values);
    else if (done) this.dismissNotice();
  }

  /** The imports service's `start` (docs/adr/0054-import-svg-and-pdf.md). */
  #startImportWork(work: ImportWork): boolean {
    const store = this.#assetStore;
    if (store === null || !this.#inputEnabled || this.#disposed || this.#imports.running)
      return false;
    const run = this.#imports.begin();
    let reading: Promise<Awaited<ReturnType<ImportWork["read"]>>>;
    try {
      reading = work.read(this.#importContext(store, run));
    } catch (error) {
      reading = Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    reading.then(
      (result) => {
        run.finish();
        if (this.#disposed || run.cancellation.cancelled) return;
        const notices = [...result.notices];
        if (result.command !== null) {
          // A notice from before goes; one the command shows stays.
          this.dismissNotice();
          const outcome = this.run(result.command, result.args);
          if (!outcome.ok) notices.unshift({ message: IMPORT_NOTICES.workFailed });
          else this.invalidate();
        }
        this.#tellImport(notices, false);
      },
      (error: unknown) => {
        run.finish();
        if (this.#disposed || run.cancellation.cancelled) return;
        if (!(error instanceof CancelledError)) console.error(error);
        this.#notify(IMPORT_NOTICES.workFailed);
      },
    );
    return true;
  }

  /**
   * Imports files (dropped, pasted or picked) through the importers, and
   * pastes what they make as one undo step, centred on `at` (a point on
   * screen, CSS pixels) or the middle of the view; several files are placed
   * a little apart. What was pasted is selected. Notices of the importers,
   * and files no importer takes, are told in a notice. Resolves to whether
   * something was pasted.
   */
  async importFiles(files: readonly ImportFile[], at?: Point): Promise<boolean> {
    const store = this.#assetStore;
    if (store === null || !this.#inputEnabled || files.length === 0) return false;
    const view = this.services.camera.viewport();
    const target =
      at !== undefined && this.screen.width > 0
        ? this.screenToWorld(at)
        : { x: view.x + view.w / 2, y: view.y + view.h / 2 };
    const zoom = this.#state.camera.zoom;
    const step = IMPORT_CASCADE / (Number.isFinite(zoom) && zoom > 0 ? zoom : 1);
    const run = this.#imports.begin();
    let report: ImportReport;
    try {
      report = await readFiles(
        this.host,
        files,
        this.#state.mode,
        this.#importContext(store, run, at === undefined ? undefined : target),
        store.isStored?.bind(store),
      );
    } finally {
      run.finish();
    }
    // Cancelled: nothing of it is pasted, and nothing told.
    if (this.#disposed || run.cancellation.cancelled) return false;
    let pasted = false;
    const placed = placeFragments(
      report.results.map((r) => r.fragment),
      target,
      step,
    );
    const merged = placed.length > 1 ? mergeFragments(placed) : null;
    const batches: PlacedFragment[] =
      merged !== null ? [{ fragment: merged, dx: 0, dy: 0 }] : placed;
    for (const { fragment, dx, dy } of batches) {
      const outcome = this.run(BASICS.paste, { fragment, parent: null, dx, dy });
      if (outcome.ok) pasted = true;
    }
    // What the files add that is not content (a font, docs/adr/0058).
    for (const { command, args } of additionRuns(report.additions)) {
      const outcome = this.run(command, args);
      if (outcome.ok) pasted = true;
    }
    this.#tellImport(report.notices, pasted);
    if (pasted) this.invalidate();
    return pasted;
  }

  /**
   * Imports an image file as a background of the canvas (docs/adr/0021): it
   * fills what is seen of the canvas, at the back, and cannot be selected.
   * One undo step. A file no importer reads, or that is not an image, is
   * told in a notice. Resolves to whether one was added.
   */
  async importBackground(file: ImportFile): Promise<boolean> {
    const store = this.#assetStore;
    if (store === null || !this.#inputEnabled) return false;
    const run = this.#imports.begin();
    let report: ImportReport;
    try {
      report = await readFiles(
        this.host,
        [file],
        this.#state.mode,
        this.#importContext(store, run),
        store.isStored?.bind(store),
      );
    } finally {
      run.finish();
    }
    if (this.#disposed || run.cancellation.cancelled) return false;
    const result = report.results[0];
    if (result === undefined) {
      const first = report.notices[0];
      if (first !== undefined) this.#notify(first.message, first.values);
      return false;
    }
    const outcome = this.run(ADD_BACKGROUND_IMAGE, {
      fragment: result.fragment,
      rect: this.services.camera.viewport(),
    });
    if (!outcome.ok) {
      this.#notify("editor:background.add.notImage", { name: file.name });
      return false;
    }
    this.dismissNotice();
    this.invalidate();
    return true;
  }

  /**
   * Gives the canvas the keyboard focus, so its keys (undo, the tools'
   * shortcuts) work again after the user acted in a panel or a dialog. Does
   * nothing until the canvas is mounted in a page.
   */
  focusCanvas(): void {
    this.#focusCanvas?.();
  }

  /**
   * How to open the file picker and import what is picked, with what it
   * accepts (the importers' file types where undefined); set by the page
   * that mounts the canvas (`mountEditor`).
   */
  setFilePicker(pick: ((accept?: readonly string[]) => void) | null): void {
    this.#filePicker = pick;
  }

  /** How to focus the canvas; set by the page that mounts it (`mountEditor`). */
  setCanvasFocus(focus: (() => void) | null): void {
    this.#focusCanvas = focus;
  }

  // -------------------------------------------------------------------------
  // Presenting (present.ts, docs/adr/0015)
  // -------------------------------------------------------------------------

  /**
   * How the document is presented: set by the page that mounts the canvas
   * (`mountEditor`), since presenting needs the page. Null: nowhere to present.
   */
  setPresenter(presenter: Presenter | null): void {
    this.#presenter = presenter;
  }

  /** The presentation that is running (what the presenter returned), or null. */
  get presenting(): { exit(): void } | null {
    return this.#presenting;
  }

  /**
   * Starts presenting the document, or an earlier version of it (read only);
   * false if it did not start.
   */
  present(request: PresentationRequest = {}, version?: DocumentSnapshot): boolean {
    if (this.#disposed || this.#presenter === null || this.#presenting !== null)
      return false;
    // A gesture left open would be drawn in the presentation and committed
    // after it; text edited in place is committed and its editing element
    // taken away.
    this.pointerCancel();
    this.tools.settle();
    this.textEdit.end();
    // What plays on the canvas stops: the presentation plays its own (docs/adr/0064).
    this.media.stopAll();
    // Told once that it is over, also if that happens before the presenter returns.
    let over = false;
    let running: { exit(): void } | null;
    try {
      running = this.#presenter(
        request,
        () => {
          if (over) return;
          over = true;
          this.#presenting = null;
          this.focusCanvas();
          this.#emit("presenting");
        },
        version,
      );
    } catch (error) {
      // The player could not start (it leaves nothing in the page): say so.
      console.error(error);
      this.#notify("editor:present.failed");
      return false;
    }
    this.#presenting = over ? null : running;
    if (this.#presenting !== null) this.#emit("presenting");
    return this.#presenting !== null;
  }

  /**
   * Runs a command the way a shortcut or a menu does: with the selection as
   * its elements (`{ ids }`); paste takes what the last copy gave, and copy
   * keeps what it gave for that.
   */
  runFromShortcut(command: ContributionId): CommandOutcome {
    const ids = this.#state.selection;
    if (command === BASICS.paste) {
      if (this.#clipboard === null) return { ok: false, reason: "disabled" };
      return this.#paste(this.#clipboard.fragment, this.#clipboard.origin);
    }
    const outcome = this.run(command, ids.length > 0 ? { ids: [...ids] } : undefined);
    if (command === BASICS.copy && outcome.ok) {
      const fragment = outcome.value as Fragment;
      this.#clipboard = { fragment, origin: this.#originOf(fragment) };
    }
    return outcome;
  }

  /** The keyboard map of the current mode: commands first, then the tools' shortcuts. */
  #keymapFor(): { mode: Mode; map: Map<Shortcut, ShortcutTarget> } {
    const mode = this.#state.mode;
    if (this.#keymap?.mode === mode) return this.#keymap;
    const map = new Map<Shortcut, ShortcutTarget>();
    for (const [shortcut, id] of this.host.commands.shortcuts(mode).map) {
      const key = platformShortcut(shortcut, this.platform);
      if (key !== undefined && !map.has(key)) map.set(key, { kind: "command", id });
    }
    for (const tool of this.host.tools(mode)) {
      for (const raw of tool.definition.shortcuts ?? []) {
        const key = platformShortcut(raw, this.platform);
        if (key !== undefined && !map.has(key))
          map.set(key, { kind: "tool", id: tool.id });
      }
    }
    this.#keymap = { mode, map };
    return this.#keymap;
  }

  /** The keyboard map of the current mode, shortcut to command or tool. */
  keymap(): ReadonlyMap<Shortcut, ShortcutTarget> {
    return this.#keymapFor().map;
  }

  /** The extensions changed (loaded or unloaded): rebuild what depends on them. */
  extensionsChanged(): void {
    this.#keymap = null;
    this.renderer.setScene(this.scene);
    const current = this.tools.current;
    if (current === null || !this.tools.available().some((t) => t.id === current))
      this.tools.selectDefault();
    this.invalidate();
  }

  dispose(): void {
    if (this.#disposed) return;
    if (this.#fontCheck !== null) clearTimeout(this.#fontCheck);
    this.#fontCheck = null;
    this.textEdit.end();
    this.#presenting?.exit();
    this.tools.dispose();
    this.#disposed = true;
    this.#cancelFrame?.();
    this.#cancelFrame = null;
    for (const stop of this.#cleanup.splice(0)) stop();
    this.renderer.dispose();
    this.undo.destroy();
    detachLiveResolver(this.doc);
    this.#listeners.clear();
  }
}

/** A clipboard file whose bytes can be read. */
function isImportFile(file: ClipboardFile): file is ClipboardFile & ImportFile {
  return file instanceof Blob;
}

/** Two presses this close in time (ms) and place (CSS px) are a double click. */
const DOUBLE_CLICK_MS = 500;
const DOUBLE_CLICK_PX = 5;

/** Enter alone (no modifiers): edit the selected text. */
function isEnterKey(input: KeyInput): boolean {
  return (
    input.key === "Enter" &&
    !input.ctrlKey &&
    !input.altKey &&
    !input.metaKey &&
    !input.shiftKey
  );
}

/** Space alone (no modifiers): the hand. */
function isHandKey(input: KeyInput): boolean {
  return (
    input.key === " " &&
    !input.ctrlKey &&
    !input.altKey &&
    !input.metaKey &&
    !input.shiftKey
  );
}

export type ShortcutTarget =
  | { readonly kind: "command"; readonly id: ContributionId }
  | { readonly kind: "tool"; readonly id: ContributionId };
