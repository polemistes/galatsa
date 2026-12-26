// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// The player in a page: the stage, the keyboard, clickers, the mouse and
// touch, full screen, the laser pointer, the black screen, the list of stops
// and routes, the overview and the zoom to an element (detours from the
// route), and the presenter's notes, around a presentation
// (presentation.ts). The editor presents the open document with this, and a
// player of its own is the same code over a document read from a file. Plain
// DOM: no framework, and only the viewing parts of the extensions. See
// docs/adr/0015-presentation.md.

import {
  followableUrl,
  isBackgroundEnvelope,
  LINK_SLOT,
  readLink,
  type CameraView,
  type ElementId,
  type Link,
  type RouteId,
} from "@galatsa/core";
import { DEFAULT_BACKGROUND, type Fill, type ViewHost } from "@galatsa/extension-api";
import {
  watchSystemReducedMotion,
  type ComfortPreferences,
} from "@galatsa/extension-transitions";
import type { I18n } from "@galatsa/i18n";
import {
  MediaPlayers,
  Thumbnails,
  type MediaUrls,
  type ImageSource,
  type AssetBytesSource,
  type SceneAssets,
  type SceneSource,
} from "@galatsa/renderer";
import { Clicks } from "./clicks.ts";
import { slideTexts } from "./mirror.ts";
import { isReloadKey, keyAction, type KeyAction } from "./keys.ts";
import { playerMessages } from "./messages/index.ts";
import type { PresentationSource } from "./model.ts";
import { openNotes, positionText, stepName, type NotesView } from "./notes.ts";
import { Presentation } from "./presentation.ts";
import { Stage } from "./stage.ts";
import { wheelAction, type Navigation } from "./wheel.ts";

export interface PlayerOptions {
  /** The extensions: only their viewing parts are used (element types, transitions). */
  readonly host: ViewHost;
  readonly i18n: I18n;
  /** The routes and stops, and the resolved elements. */
  readonly source: PresentationSource;
  /** The resolved document as the renderer reads it. */
  readonly scene: SceneSource;
  readonly images?: ImageSource;
  /** The bytes of the presentation's own fonts (docs/adr/0058-own-fonts.md). */
  readonly assetBytes?: AssetBytesSource;
  readonly assets?: SceneAssets;
  /**
   * The files of videos and sounds (docs/adr/0064), shared with the editor
   * the presentation was started from. Without it, videos show their still
   * picture and nothing plays.
   */
  readonly media?: MediaUrls;
  /**
   * For a document that may change while it is presented: calls `changed`
   * after each change with the elements to read again (as the renderer's
   * `applyChanges` takes them; none when only stops or routes changed).
   * Returns how to stop.
   */
  readonly watch?: (changed: (ids: Iterable<ElementId>) => void) => () => void;
  /** The route to play (default the first) and the step to start at (default the first). */
  readonly route?: RouteId | null;
  readonly step?: number;
  /** What to show when there is no stop to start at. */
  readonly view?: CameraView;
  readonly preferences?: ComfortPreferences;
  /** What the wheel does (wheel.ts): "mouse" (default) zooms, "trackpad" moves the view. */
  readonly navigation?: Navigation;
  /** Ask for full screen at once. Only works from a key press or a click. */
  readonly fullscreen?: boolean;
  /**
   * Open the notes window at once, before full screen: a new window takes the
   * browser out of full screen. Where the browser then refuses full screen
   * (the window took the click's permission), the button back to full screen
   * is shown.
   */
  readonly notes?: boolean;
  /**
   * The canvas's background (docs/adr/0021): a colour or a gradient over the
   * whole screen, whatever the zoom; default white. A function is read again
   * after every change `watch` tells of, so the presentation follows the
   * document's setting.
   */
  readonly background?: Fill | null | (() => Fill | null);
  /** Called once, when the presentation has ended. */
  readonly onExit?: () => void;
  /**
   * Called when the presenter switches reduced motion on or off (the key M,
   * the button), with the choice, so that a player can remember it for the
   * next presentation.
   */
  readonly onMotionChoice?: (reduced: boolean) => void;
  /** Whether keys are named as on a Mac; default from the browser. */
  readonly mac?: boolean;
}

export interface MountedPlayer {
  readonly element: HTMLElement;
  readonly presentation: Presentation;
  readonly stage: Stage;
  /** The videos and sounds on the stage; null without `PlayerOptions.media`. */
  readonly media: MediaPlayers | null;
  /** Ends the presentation and removes it from the page. */
  exit(): void;
}

// i18n-ignore: a style sheet, not text
const STYLE = `
.galatsa-player{position:fixed;inset:0;z-index:2147483000;background:#000;color:#f9fafb;
font:14px/1.4 system-ui,sans-serif;outline:none;overflow:hidden;touch-action:none;
user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}
.gp-mirror{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);
white-space:pre-wrap;pointer-events:none}
.gp-stage.gp-link{cursor:pointer}
.galatsa-player.gp-idle,.galatsa-player.gp-idle .gp-stage,.galatsa-player.gp-pointing .gp-stage{cursor:none}
.gp-stage,.gp-blank{position:absolute;inset:0}
.gp-fade{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.gp-blank{background:#000}
.gp-laser{position:absolute;left:0;top:0;width:14px;height:14px;margin:-7px 0 0 -7px;
border-radius:50%;background:#ff2a2a;pointer-events:none;
box-shadow:0 0 6px 3px rgba(255,42,42,.7),0 0 18px 8px rgba(255,42,42,.35)}
.gp-status{position:absolute;left:max(16px,env(safe-area-inset-left));top:max(16px,env(safe-area-inset-top));max-width:60%;padding:6px 10px;border-radius:6px;
background:rgba(17,24,39,.85);pointer-events:none}
.gp-bar{position:absolute;left:max(8px,env(safe-area-inset-left));right:max(8px,env(safe-area-inset-right));
bottom:calc(16px + env(safe-area-inset-bottom,0px));margin:0 auto;width:fit-content;box-sizing:border-box;display:flex;gap:4px;
max-width:calc(100% - max(8px,env(safe-area-inset-left)) - max(8px,env(safe-area-inset-right)));flex-wrap:wrap;
justify-content:center;padding:6px;border-radius:10px;background:rgba(17,24,39,.9);transition:opacity .2s}
.gp-idle .gp-bar{opacity:0;pointer-events:none}
.gp-bar button,.gp-list button,.gp-list select{font:inherit;color:inherit;
background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.2);border-radius:6px;
padding:6px 10px;cursor:pointer}
.gp-bar button:disabled{opacity:.45;cursor:default}
.gp-bar button[aria-pressed=true]{background:#2563eb}
.gp-full-back{position:absolute;left:50%;top:max(16px,env(safe-area-inset-top));transform:translateX(-50%);font:inherit;
font-size:16px;color:#fff;background:#2563eb;border:0;border-radius:10px;padding:12px 18px;cursor:pointer;
box-shadow:0 4px 18px rgba(0,0,0,.5)}
.gp-list,.gp-notes{position:absolute;top:max(16px,env(safe-area-inset-top));
bottom:calc(72px + env(safe-area-inset-bottom,0px));overflow:auto;border-radius:10px;
background:rgba(17,24,39,.96)}
.gp-list{right:max(16px,env(safe-area-inset-right));width:min(320px,80%);padding:12px}
.gp-notes{left:max(16px,env(safe-area-inset-left));width:min(420px,80%)}
.gp-list select{width:100%;margin-top:4px}
.gp-list option{color:#111827}
.gp-list ol{list-style:none;margin:8px 0 0;padding:0;display:grid;gap:4px}
.gp-list li button{width:100%;text-align:left}
.gp-list li button[aria-current]{background:#2563eb}
@media (prefers-reduced-motion:reduce){.gp-bar{transition:none}}
`;

/** A pointer may move this far (CSS pixels) and still be a tap or a click. */
const TAP_SLOP = 6;
/** The controls go away after this long without the mouse moving. */
const IDLE_MS = 2500;
/** How long a message stays. */
const STATUS_MS = 2500;
/** A stop's number typed on the keyboard is forgotten after this long. */
const DIGITS_MS = 3000;
const KEY_ZOOM = 1.5;
/**
 * A wheel with Ctrl this soon after a gesture event of Safari's is the same
 * pinch again (see the wheel below). Claude's choice: gesture events come at
 * the screen's rate, so half a second without one means the pinch is over.
 */
const PINCH_QUIET_MS = 500;

/** Whether the browser runs on a Mac (or an iPhone or iPad), where keys have other names. */
function onMac(): boolean {
  const nav = (globalThis as { navigator?: { platform?: string; userAgent?: string } })
    .navigator;
  return /Mac|iPhone|iPad|iPod/i.test(nav?.platform ?? nav?.userAgent ?? "");
}

/**
 * Starts a presentation in `parent`, over everything else in it. Everything
 * else in `parent` is inert while it runs, so the keyboard stays with the
 * presentation. If it cannot start, nothing of it stays in the page and the
 * error is thrown.
 */
export function mountPlayer(parent: HTMLElement, options: PlayerOptions): MountedPlayer {
  const doc = parent.ownerDocument;
  const root = doc.createElement("div");
  root.className = "galatsa-player";
  parent.append(root);
  // What has to be undone when the presentation ends, or fails to start.
  const undo: Array<() => void> = [];
  try {
    return start(parent, root, options, undo);
  } catch (error) {
    for (const step of undo.splice(0).reverse()) {
      try {
        step();
      } catch {
        // The rest is still undone.
      }
    }
    root.remove();
    throw error;
  }
}

function start(
  parent: HTMLElement,
  root: HTMLElement,
  options: PlayerOptions,
  undo: Array<() => void>,
): MountedPlayer {
  const doc = parent.ownerDocument;
  const win = doc.defaultView ?? window;
  const { i18n } = options;
  const t = i18n.translator(playerMessages);
  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className: string,
    into: HTMLElement,
  ): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    node.className = className;
    into.append(node);
    return node;
  };
  const listen = <T extends EventTarget>(
    target: T,
    type: string,
    listener: (event: never) => void,
    opts?: AddEventListenerOptions,
  ): void => {
    target.addEventListener(type, listener as EventListener, opts);
    undo.push(() => target.removeEventListener(type, listener as EventListener, opts));
  };

  root.tabIndex = 0;
  root.setAttribute("role", "application");
  root.setAttribute("aria-label", t("label"));
  el("style", "", root).textContent = STYLE;

  // Whatever else is in the page (the editor) is inert while presenting: it
  // takes no keys, no focus and no clicks, so nothing can be changed there
  // unseen, and Tab cannot take the keyboard away from the presentation.
  for (const other of [...parent.children]) {
    if (other === root || !(other instanceof HTMLElement) || other.inert) continue;
    other.inert = true;
    undo.push(() => {
      other.inert = false;
    });
  }

  let disposed = false;
  let frame = 0;
  /** The background now: the option's, or what its function reads; white where none. */
  function backgroundNow(): Fill {
    const given = options.background;
    const read = typeof given === "function" ? given() : given;
    return read ?? DEFAULT_BACKGROUND;
  }
  const kick = (): void => {
    if (!disposed && frame === 0) frame = win.requestAnimationFrame(tick);
  };

  // Videos and sounds play on the stage (docs/adr/0064): a new picture of a
  // video draws the stage again.
  let stageRef: Stage | null = null;
  const media =
    options.media === undefined
      ? null
      : new MediaPlayers({
          urls: options.media,
          document: doc,
          onChange: () => {
            stageRef?.invalidate();
            kick();
          },
        });
  if (media !== null) undo.push(() => media.dispose());
  const stage = new Stage(root, {
    host: options.host,
    scene: options.scene,
    ...(media !== null ? { media } : {}),
    ...(options.images ? { images: options.images } : {}),
    ...(options.assetBytes ? { assetBytes: options.assetBytes } : {}),
    ...(options.assets ? { assets: options.assets } : {}),
    t: (label, values) => i18n.t(label, values),
    background: backgroundNow(),
    onInvalidate: () => kick(),
  });
  undo.push(() => stage.dispose());
  stageRef = stage;
  const surface = stage.element;

  const motion = watchSystemReducedMotion(
    typeof win.matchMedia === "function" ? (query) => win.matchMedia(query) : undefined,
    (reduced) => {
      presentation.setSystemReducedMotion(reduced);
      if (reduced) sayReducedBySystem();
    },
  );
  undo.push(() => motion.dispose());
  const presentation = new Presentation({
    source: options.source,
    screen: stage.screen,
    transitions: (id) => options.host.transition(id),
    systemReducedMotion: motion.reduced(),
    ...(options.preferences ? { preferences: options.preferences } : {}),
    ...(options.route !== undefined ? { route: options.route } : {}),
    ...(options.step !== undefined ? { step: options.step } : {}),
    ...(options.view ? { view: options.view } : {}),
  });

  function tick(): void {
    frame = 0;
    if (disposed) return;
    presentation.resize(stage.screen);
    // Asked before the picture is taken: a motion that ends between the two
    // still gets the frame that shows where it ended (and tells that it did).
    const moving = presentation.moving;
    stage.draw(presentation.picture());
    if (!moving) settleMedia();
    if (moving) kick();
  }

  /**
   * The videos and sounds the stop shows (docs/adr/0064): those drawn on the
   * screen once the camera is there. One that comes into view starts if it
   * plays on arrival; one that left it stops and shows its still picture
   * again. One that stays on screen from one stop to the next plays on.
   * Nothing starts or stops while the presenter roams. A background sound
   * (`across`) plays on when its slide is left, until it ends, is paused,
   * or another background sound starts; back on screen it is not started
   * again.
   */
  const onScreen = new Set<ElementId>();
  /** Background sounds playing on after the path left their slide. */
  const across = new Set<ElementId>();
  /** Starts one; a background sound stops the one playing before it. */
  function startMedia(id: ElementId): void {
    if (media === null) return;
    if (media.request(id)?.across === true)
      for (const other of [...across])
        if (other !== id) {
          across.delete(other);
          media.stop(other);
        }
    media.play(id);
  }
  function settleMedia(): void {
    if (media === null || presentation.state.phase !== "stop") return;
    const drawn = media.drawn;
    for (const id of [...across]) if (media.state(id) !== "playing") across.delete(id);
    for (const id of drawn) {
      if (onScreen.has(id)) continue;
      onScreen.add(id);
      if (across.delete(id)) continue;
      if (media.request(id)?.play === "arrival") startMedia(id);
    }
    for (const id of [...onScreen])
      if (!drawn.has(id)) {
        onScreen.delete(id);
        if (media.request(id)?.across === true && media.state(id) === "playing")
          across.add(id);
        else media.stop(id);
      }
  }

  /** The video or sound at a point of the stage, if it is on top there. */
  const mediaAt = (at: { x: number; y: number }): ElementId | null => {
    if (media === null) return null;
    const hit = stage.renderer.hitTest(at.x, at.y, { accept: notBackground });
    return hit !== null && media.drawn.has(hit) ? hit : null;
  };

  /** The play key: plays what is on screen, or pauses it if something plays. */
  const toggleMedia = (): void => {
    if (media === null || media.drawn.size + across.size === 0) {
      say(t("status.media.none"));
      return;
    }
    // A background sound off screen is paused with the key too.
    const shown = [...media.drawn, ...across];
    if (shown.some((id) => media.state(id) === "playing"))
      for (const id of shown) media.pause(id);
    else for (const id of media.drawn) startMedia(id);
  };

  // ---------------------------------------------------------------------------
  // What lies over the stage
  // ---------------------------------------------------------------------------

  const blank = el("div", "gp-blank", root);
  blank.hidden = true;
  // A click or a tap lifts the black screen, and does nothing else: a second
  // click in the limit of a double click does nothing either (it would go on).
  /** The mouse button that lifted the black screen, until it is released. */
  let lifted: { id: number; at: { x: number; y: number } } | null = null;
  blank.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    blank.hidden = true;
    root.focus({ preventScroll: true });
    if (e.pointerType !== "mouse") {
      clicks.flush();
      return;
    }
    lifted = { id: e.pointerId, at: point(e) };
    clicks.spend(lifted.at);
  });
  // The limit counts from the release, as it does between two clicks.
  listen(
    doc,
    "pointerup",
    (e: PointerEvent) => {
      if (lifted === null || e.pointerId !== lifted.id) return;
      clicks.spend(lifted.at);
      lifted = null;
    },
    { capture: true },
  );
  const dot = el("div", "gp-laser", root);
  dot.hidden = true;
  const status = el("div", "gp-status", root);
  status.setAttribute("role", "status");
  status.hidden = true;
  // The text of the slide shown, for screen readers (mirror.ts): read out
  // when the slide changes, out of sight.
  const mirror = el("div", "gp-mirror", root);
  mirror.setAttribute("aria-live", "polite");
  mirror.setAttribute("aria-atomic", "true");
  /** What the mirror shows: the route, the step, its builds and the document's version. */
  let mirrored = "";
  let documentVersion = 0;
  const renderMirror = (): void => {
    const { route, position, built, steps } = presentation.state;
    const key = `${route ?? ""}|${position}|${built}|${documentVersion}`;
    if (key === mirrored) return;
    mirrored = key;
    const step = steps[position];
    const shown = step === undefined ? null : presentation.shown(position, built);
    const parts: HTMLElement[] = [];
    if (step !== undefined) {
      const heading = doc.createElement("h2");
      heading.textContent = t("mirror.heading", {
        position: positionText(t, position, steps.length),
        name: stepName(t, step, position),
      });
      parts.push(heading);
    }
    if (shown !== null) {
      /** What an element's words are in is still being read (a map's data). */
      let isReading = false;
      const texts = slideTexts(
        {
          resolver: options.source.resolver,
          element: (id) => options.scene.element(id),
          settings: (key) => options.scene.setting?.(key),
          nameOf: (id) => options.source.nameOf?.(id) ?? "",
          about: {
            decoded: (asset, decoder) => {
              const read = stage.renderer.decoded(asset, decoder);
              if (read.state === "loading") isReading = true;
              return read;
            },
            t: (label, values) => i18n.t(label, values),
          },
        },
        options.host,
        shown.region,
        shown.hidden,
      );
      for (const text of texts) {
        const paragraph = doc.createElement("p");
        paragraph.textContent = text;
        parts.push(paragraph);
      }
      if (isReading)
        void stage.renderer.decodedSettled().then(() => {
          // Unless another slide is shown by now, or the presentation is over.
          if (mirrored !== key || !root.isConnected) return;
          mirrored = "";
          renderMirror();
        });
    }
    mirror.replaceChildren(...parts);
  };
  const notesPanel = el("div", "gp-notes", root);
  notesPanel.hidden = true;
  const list = el("div", "gp-list", root);
  list.setAttribute("role", "dialog");
  list.setAttribute("aria-label", t("stops"));
  list.hidden = true;
  const bar = el("div", "gp-bar", root);
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", t("label"));

  let statusTimer = 0;
  const say = (message: string, stay = false, ms = STATUS_MS): void => {
    win.clearTimeout(statusTimer);
    status.textContent = message;
    status.hidden = false;
    if (!stay)
      statusTimer = win.setTimeout(() => {
        status.hidden = true;
      }, ms);
  };
  /**
   * Says that reduced motion is on because the system asks for it, at the
   * start and when the system switches it on: a cross-fade where the camera
   * would have flown is never left unexplained.
   */
  const sayReducedBySystem = (): void => {
    if (presentation.reducedBySystem)
      say(t("status.motion.system", { key: "M" }), false, 2 * STATUS_MS);
  };

  const withKey = (label: string, key: string): string => t("with-key", { label, key });
  const backKey = t((options.mac ?? onMac()) ? "key.backspace.mac" : "key.backspace");
  const button = (
    className: string,
    face: string,
    hint: string,
    action: KeyAction,
  ): HTMLButtonElement => {
    const b = el("button", className, bar);
    b.type = "button";
    b.textContent = face;
    b.title = hint;
    b.setAttribute("aria-label", hint);
    b.addEventListener("click", () => {
      act(action);
      // The keys stay the presentation's after a click on a control.
      if (list.hidden) root.focus({ preventScroll: true });
    });
    return b;
  };
  const previousButton = button(
    "gp-previous",
    "‹",
    withKey(t("previous"), "←"),
    "previous",
  );
  const positionButton = button("gp-position", "", withKey(t("stops"), "G"), "list");
  const nextButton = button("gp-next", "›", withKey(t("next"), "→"), "next");
  const backButton = button("gp-back", t("back"), withKey(t("back"), backKey), "back");
  const overviewButton = button(
    "gp-overview",
    t("overview"),
    withKey(t("overview"), "O"),
    "overview",
  );
  const laserButton = button(
    "gp-laser-toggle",
    t("laser"),
    withKey(t("laser"), "L"),
    "laser",
  );
  const motionButton = button(
    "gp-motion",
    t("motion"),
    withKey(t("motion"), "M"),
    "motion",
  );
  const notesButton = button(
    "gp-notes-toggle",
    t("notes"),
    withKey(t("notes"), "S"),
    "notes",
  );
  const fullButton = button(
    "gp-fullscreen",
    t("fullscreen"),
    withKey(t("fullscreen"), "F"),
    "fullscreen",
  );
  button("gp-exit", t("exit"), withKey(t("exit"), t("key.escape")), "exit");
  // Where the page cannot have full screen (an iPhone, a frame that does not
  // allow it), the button would do nothing: the presentation fills the page.
  fullButton.hidden =
    doc.fullscreenEnabled !== true || typeof root.requestFullscreen !== "function";

  // Shown when the browser left full screen without the presenter asking the
  // presentation to (a cable, a change of screens, Escape): the presentation
  // goes on in the window, and this takes it back.
  const fullBack = el("button", "gp-full-back", root);
  fullBack.type = "button";
  fullBack.textContent = withKey(t("fullscreen.back"), "F");
  fullBack.hidden = true;
  fullBack.addEventListener("click", () => {
    enterFullscreen();
    root.focus({ preventScroll: true });
  });

  // The controls show while the mouse moves, and go away when it rests.
  let idleTimer = 0;
  const wake = (): void => {
    root.classList.remove("gp-idle");
    win.clearTimeout(idleTimer);
    idleTimer = win.setTimeout(() => {
      if (!list.hidden || bar.matches(":hover") || bar.contains(doc.activeElement))
        return;
      root.classList.add("gp-idle");
    }, IDLE_MS);
  };

  // ---------------------------------------------------------------------------
  // State on screen
  // ---------------------------------------------------------------------------

  let laser = false;
  let notes: NotesView | null = null;
  /** Draws the pictures of the notes, while they are open: as the stage draws. */
  let pictures: Thumbnails | null = null;
  let started = win.performance.now();
  let wasRoaming = presentation.state.phase === "roaming";

  // The list keeps its parts while it is open, so the control that has the
  // keyboard stays: the routes are drawn again only when they change, and a
  // stop that had the keyboard has it again after the stops are drawn.
  const routesBox = el("label", "", list);
  const stepsBox = el("ol", "", list);
  let routesDrawn = "";
  const renderList = (): void => {
    const state = presentation.state;
    const routes = JSON.stringify(state.routes);
    if (routes !== routesDrawn) {
      routesDrawn = routes;
      routesBox.replaceChildren();
      routesBox.hidden = state.routes.length < 2;
      routesBox.append(t("route"));
      const select = el("select", "gp-routes", routesBox);
      state.routes.forEach((route, i) => {
        const option = el("option", "", select);
        option.value = route.id;
        option.textContent =
          route.name !== "" ? route.name : t("route.numbered", { number: i + 1 });
      });
      select.addEventListener("change", () => {
        presentation.setRoute(select.value);
        kick();
      });
    }
    const select = routesBox.querySelector("select");
    if (select !== null && state.route !== null) select.value = state.route;
    // The stop that had the keyboard keeps it, wherever it is in the list now.
    const active = doc.activeElement;
    const focused =
      active instanceof HTMLElement && stepsBox.contains(active)
        ? (active.dataset["entry"] ?? null)
        : null;
    stepsBox.replaceChildren();
    state.steps.forEach((step, i) => {
      const b = el("button", "gp-step", el("li", "", stepsBox));
      b.type = "button";
      b.dataset["entry"] = step.entry;
      b.textContent = `${i + 1}. ${stepName(t, step, i)}`;
      if (i === state.position) b.setAttribute("aria-current", "step");
      b.addEventListener("click", () => {
        presentation.goTo(i);
        closeList();
        kick();
      });
    });
    if (focused !== null)
      (
        [...stepsBox.querySelectorAll<HTMLElement>(".gp-step")].find(
          (b) => b.dataset["entry"] === focused,
        ) ??
        stepsBox.querySelector<HTMLElement>("[aria-current]") ??
        root
      ).focus({ preventScroll: true });
  };
  const openList = (): void => {
    list.hidden = false;
    renderList();
    wake();
    (
      list.querySelector<HTMLElement>("[aria-current]") ??
      list.querySelector<HTMLElement>("button, select")
    )?.focus({ preventScroll: true });
  };
  const closeList = (): void => {
    list.hidden = true;
    root.focus({ preventScroll: true });
  };

  const update = (): void => {
    const state = presentation.state;
    const { steps, position, phase, built } = state;
    const roaming = phase === "roaming";
    root.dataset["phase"] = phase;
    root.dataset["position"] = String(position);
    root.dataset["built"] = String(built);
    root.dataset["detour"] = state.detour ?? "";
    root.dataset["route"] = state.route ?? "";
    // The position counts stops, not the elements a stop shows one at a time.
    positionButton.textContent = positionText(t, position, steps.length);
    previousButton.disabled = !roaming && position <= 0 && built <= 0;
    nextButton.disabled = roaming ? position < 0 : state.upcoming === null;
    backButton.disabled = !roaming || position < 0;
    overviewButton.setAttribute("aria-pressed", String(state.detour === "overview"));
    motionButton.setAttribute("aria-pressed", String(state.reducedMotion));
    laserButton.setAttribute("aria-pressed", String(laser));
    notesButton.setAttribute("aria-pressed", String(notes !== null));
    const full = doc.fullscreenElement === root;
    fullButton.setAttribute("aria-pressed", String(full));
    if (full) fullBack.hidden = true;
    if (roaming && !wasRoaming && position >= 0)
      say(t("status.paused", { key: backKey }));
    wasRoaming = roaming;
    if (!list.hidden) renderList();
    renderMirror();
    notes?.update();
  };

  // ---------------------------------------------------------------------------
  // Full screen, the notes, the end
  // ---------------------------------------------------------------------------

  /**
   * Leaving full screen does not end the presentation: it goes on in the
   * window. When the presentation did not ask for it (the F key, or a notes
   * window that the browser leaves full screen for), a button to go back to
   * full screen is shown. Escape in full screen only leaves full screen;
   * Escape in a window ends the presentation.
   */
  let wasFull = false;
  /** Until when leaving full screen is the presentation's own doing. */
  let leaving = -Infinity;
  const enterFullscreen = (refused?: () => void): void => {
    try {
      const request = root.requestFullscreen?.();
      if (request === undefined) refused?.();
      else void request.catch(() => refused?.());
    } catch {
      // Full screen is refused: the presentation fills the page instead.
      refused?.();
    }
  };
  const expectLeaving = (): void => {
    leaving = win.performance.now() + 1500;
  };
  const toggleFullscreen = (): void => {
    if (doc.fullscreenElement === root) {
      expectLeaving();
      void doc.exitFullscreen?.().catch(() => {});
    } else enterFullscreen();
  };
  const onFullscreen = (): void => {
    const full = doc.fullscreenElement === root;
    const left = wasFull && !full;
    wasFull = full;
    if (full) {
      // Hidden in full screen; from now on it takes the presentation back.
      fullBack.hidden = true;
      fullBack.textContent = withKey(t("fullscreen.back"), "F");
    }
    if (left && win.performance.now() > leaving) {
      fullBack.hidden = false;
    }
    if (left && win.performance.now() <= leaving) {
      // The leaving that was expected; a later one is not.
      leaving = -Infinity;
      fullBack.hidden = true;
    }
    update();
    kick();
  };
  listen(doc, "fullscreenchange", onFullscreen);

  const closeNotes = (): void => {
    notes?.close();
    notes = null;
    pictures?.dispose();
    pictures = null;
    update();
  };
  const toggleNotes = (): void => {
    if (notes !== null) {
      closeNotes();
      return;
    }
    // A new window takes the browser out of full screen; that is not the end.
    expectLeaving();
    // The notes' pictures are drawn as the path panel's thumbnails are, with
    // a renderer of their own: what a stop shows, with what it hides left out.
    let drawer: Thumbnails | null = null;
    try {
      drawer = new Thumbnails({
        host: options.host,
        scene: options.scene,
        ...(options.images ? { images: options.images } : {}),
        ...(options.assetBytes ? { assetBytes: options.assetBytes } : {}),
        ...(options.assets ? { assets: options.assets } : {}),
        t: (label, values) => i18n.t(label, values),
        background: backgroundNow(),
        // Not while the camera flies or an element fades in: the audience's
        // picture comes first, and the notes' pictures follow when it rests.
        busy: () => presentation.moving,
      });
    } catch (error) {
      // Without pictures the notes are still notes.
      console.error(error);
    }
    pictures = drawer;
    notes = openNotes(
      notesPanel,
      {
        i18n,
        t,
        presentation,
        started: () => started,
        resetTime: () => {
          started = win.performance.now();
        },
        onKey,
        act,
        onClose: () => {
          if (notes !== null) closeNotes();
        },
        ...(drawer !== null ? { pictures: drawer } : {}),
      },
      () => win.open("", "galatsa-notes", "popup,width=560,height=680"),
    );
    update();
  };
  const clock = win.setInterval(() => notes?.update(), 500);
  undo.push(() => win.clearInterval(clock));
  // The notes window goes when the page that draws it goes (reloaded, closed).
  listen(win, "pagehide", () => {
    notes?.close();
    notes = null;
    pictures?.dispose();
    pictures = null;
  });

  // The screen stays on while presenting, where the browser can keep it on.
  type Lock = { release(): Promise<void> };
  let lock: Lock | null = null;
  const keepAwake = (): void => {
    const wakeLock = (
      win.navigator as { wakeLock?: { request(type: "screen"): Promise<Lock> } }
    ).wakeLock;
    if (disposed || doc.visibilityState !== "visible" || !wakeLock) return;
    wakeLock.request("screen").then(
      (taken) => {
        if (disposed) void taken.release().catch(() => {});
        else lock = taken;
      },
      () => {},
    );
  };
  listen(doc, "visibilitychange", keepAwake);
  undo.push(() => void lock?.release().catch(() => {}));
  keepAwake();

  undo.push(() => {
    disposed = true;
    win.cancelAnimationFrame(frame);
    win.clearTimeout(idleTimer);
    win.clearTimeout(statusTimer);
    win.clearTimeout(digitsTimer);
    clicks.dispose();
    notes?.close();
    notes = null;
    pictures?.dispose();
    pictures = null;
    if (doc.fullscreenElement === root) void doc.exitFullscreen?.().catch(() => {});
  });

  function exit(): void {
    if (disposed) return;
    disposed = true;
    for (const step of undo.splice(0).reverse()) {
      try {
        step();
      } catch (error) {
        console.error(error);
      }
    }
    root.remove();
    options.onExit?.();
  }

  // ---------------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------------

  let digits = "";
  let digitsTimer = 0;
  /**
   * The clicks of the mouse on the stage: a single click goes on when the
   * limit for a double click is out, a double click zooms and never goes on.
   */
  const clicks = new Clicks(
    {
      now: () => win.performance.now(),
      later: (ms, work) => win.setTimeout(work, ms),
      cancel: (handle) => win.clearTimeout(handle as number),
    },
    {
      next: () => {
        if (!disposed) act("next");
      },
      zoom: (at) => zoomTo(at),
    },
  );
  const forgetDigits = (): void => {
    win.clearTimeout(digitsTimer);
    if (digits !== "") status.hidden = true;
    digits = "";
  };

  function act(action: KeyAction): void {
    // A click still waiting for a second one goes on first: inputs are
    // carried out in the order they came.
    clicks.flush();
    if (typeof action === "object") {
      digits = (digits + String(action.digit)).slice(-4);
      win.clearTimeout(digitsTimer);
      digitsTimer = win.setTimeout(forgetDigits, DIGITS_MS);
      say(t("status.goto", { number: Number(digits) }), true);
      return;
    }
    forgetDigits();
    // A black screen is lifted by the key that made it, or by any key that
    // would move on; nothing moves behind it. (A stop's number and Enter
    // lifts it and goes there.)
    if (
      !blank.hidden &&
      action !== "exit" &&
      action !== "fullscreen" &&
      action !== "notes"
    ) {
      blank.hidden = true;
      return;
    }
    switch (action) {
      case "next":
        presentation.next();
        break;
      case "previous":
        presentation.previous();
        break;
      case "back":
        presentation.back();
        break;
      case "first":
        presentation.goTo(0);
        break;
      case "last":
        presentation.goTo(presentation.state.steps.length - 1);
        break;
      case "blank":
        blank.hidden = false;
        break;
      case "list":
        if (list.hidden) openList();
        else closeList();
        break;
      case "overview":
        presentation.overview();
        break;
      case "laser":
        laser = !laser;
        root.classList.toggle("gp-pointing", laser);
        if (!laser) dot.hidden = true;
        say(t(laser ? "status.laser.on" : "status.laser.off"));
        update();
        break;
      case "motion": {
        const on = !presentation.state.reducedMotion;
        presentation.setReducedMotion(on);
        say(t(on ? "status.motion.on" : "status.motion.off"));
        options.onMotionChoice?.(on);
        break;
      }
      case "notes":
        toggleNotes();
        break;
      case "fullscreen":
        toggleFullscreen();
        break;
      case "media":
        toggleMedia();
        break;
      case "zoom-in":
      case "zoom-out": {
        const { width, height } = stage.screen;
        presentation.zoomAt(
          { x: width / 2, y: height / 2 },
          action === "zoom-in" ? KEY_ZOOM : 1 / KEY_ZOOM,
        );
        break;
      }
      case "exit":
        // Escape in full screen leaves full screen (the browser does that
        // whatever the page does); only in a window does it end. (Chromium
        // tells the page about that Escape while still in full screen;
        // Firefox and WebKitGTK do not tell it at all.)
        if (doc.fullscreenElement === root) {
          void doc.exitFullscreen?.().catch(() => {});
          return;
        }
        exit();
        return;
    }
    kick();
  }

  /** The clicker's keys: always the presentation's, whatever has the keyboard. */
  const CLICKER = new Set([
    "PageDown",
    "PageUp",
    "ArrowRight",
    "ArrowLeft",
    "ArrowDown",
    "ArrowUp",
    " ",
    "Home",
    "End",
  ]);

  /** Tab and Shift+Tab go round the presentation's own controls. */
  const moveFocus = (back: boolean): void => {
    const order = [
      root,
      ...root.querySelectorAll<HTMLElement>("button, select, [tabindex]"),
    ].filter(
      (node) =>
        !(node as HTMLButtonElement).disabled &&
        (node === root || node.getClientRects().length > 0),
    );
    const at = order.indexOf(doc.activeElement as HTMLElement);
    const next =
      at < 0 ? 0 : (at + (back ? order.length - 1 : 1)) % Math.max(order.length, 1);
    order[next]?.focus({ preventScroll: true });
  };

  function onKey(event: KeyboardEvent): void {
    if (disposed || event.isComposing) return;
    // Nothing reloads the page in the middle of a presentation: not F5 out of
    // habit, nor a clicker whose start button sends it.
    if (isReloadKey(event)) {
      event.preventDefault();
      return;
    }
    // Nor does F1 open the browser's help over it (the editor's quick guide
    // has F1, docs/adr/0029); in the notes window too, which sends its keys here.
    if (event.key === "F1") {
      event.preventDefault();
      return;
    }
    const target = event.target as Element | null;
    if (
      event.key === "Tab" &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey &&
      (target === null || target.ownerDocument === doc)
    ) {
      event.preventDefault();
      moveFocus(event.shiftKey);
      return;
    }
    const action = keyAction(event);
    if (action === null) return;
    // The presentation has the page: its own keys, and keys that nothing has
    // (the keyboard is on the page itself). Not keys of another view.
    if (
      target !== null &&
      target.ownerDocument === doc &&
      !root.contains(target) &&
      target !== doc.body &&
      target !== doc.documentElement
    )
      return;
    // A stop's number and Enter go to that stop, and lift a black screen.
    if (event.key === "Enter" && digits !== "") {
      event.preventDefault();
      clicks.flush();
      const index = Number(digits) - 1;
      forgetDigits();
      blank.hidden = true;
      presentation.goTo(index);
      kick();
      return;
    }
    // A button that has the keyboard keeps Enter, which presses it. Every
    // other key is the presentation's: the clicker's keys (the arrows, the
    // page keys, Space) never press a button, move in the list of stops or
    // change the route, so a clicker goes on working wherever the keyboard
    // is. Escape ends the presentation (in full screen it first leaves full
    // screen, see `act`).
    const control = target?.closest?.("button, select, input, textarea") ?? null;
    if (control !== null && action !== "exit" && !CLICKER.has(event.key)) {
      const own =
        control.localName === "button"
          ? event.key === "Enter"
          : control.localName !== "select";
      if (own) return;
    }
    event.preventDefault();
    act(action);
  }
  listen(doc, "keydown", onKey);
  // The keyboard stays in the presentation: focus that lands outside it (on
  // something the page put there later) comes back.
  listen(doc, "focusin", (event: FocusEvent) => {
    const target = event.target;
    if (target instanceof Node && !root.contains(target))
      root.focus({ preventScroll: true });
  });

  // ---------------------------------------------------------------------------
  // The mouse, touch and the wheel
  // ---------------------------------------------------------------------------

  const point = (e: { clientX: number; clientY: number }): { x: number; y: number } => {
    const box = surface.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  };
  const pointers = new Map<number, { x: number; y: number }>();
  /** The fingers on the screen, which zoom by themselves (two fingers below). */
  const touches = new Set<number>();
  /** Where the mouse was last over the stage, for a pinch that says no place. */
  let hover: { x: number; y: number } | null = null;
  /** The press that may still be a tap: where it began, and whether it moved or became a pinch. */
  let press: { x: number; y: number; moved: boolean } | null = null;
  /** Elements a click can be on: not a background (as the zoom to one). */
  const notBackground = (id: ElementId): boolean => {
    const element = options.source.resolver.get(id);
    return element !== undefined && !isBackgroundEnvelope(element);
  };
  /**
   * Zooms to the frame or the element at a point of the stage, as a detour
   * from the route. Nothing on empty canvas, or on a background.
   */
  const zoomTo = (at: { x: number; y: number }): void => {
    const hit = stage.renderer.hitTest(at.x, at.y, { accept: notBackground });
    if (hit !== null && presentation.zoomTo(hit)) kick();
  };

  /**
   * The link at a point of the stage (docs/adr/0057): of the characters
   * there, else of the element there as a whole; null where none. A link
   * to a stop that is gone, or to an address that is not http, https or
   * mailto, is none.
   */
  const linkAt = (at: { x: number; y: number }): Link | null => {
    const found = stage.renderer.linkAt(at.x, at.y, { accept: notBackground });
    if (found === null) return null;
    const source = options.source;
    const link =
      found.link ??
      (source.linkOf !== undefined
        ? source.linkOf(found.element)
        : readLink(source.resolver.get(found.element)?.ext?.[LINK_SLOT]));
    if (link === null) return null;
    if ("url" in link) return followableUrl(link) === null ? null : link;
    const stops = source.stopsAndRoutes().stops;
    return Object.hasOwn(stops, link.stop) ? link : null;
  };
  /**
   * Follows a link: an address opens in a new window of the browser (the
   * app's own opens the system's browser), with no way back to this page;
   * a stop is gone to.
   */
  const follow = (link: Link): void => {
    if ("url" in link) {
      const url = followableUrl(link);
      if (url !== null) win.open(url, "_blank", "noopener,noreferrer");
      return;
    }
    if (presentation.goToStop(link.stop)) kick();
  };

  const showDot = (e: PointerEvent): void => {
    if (!laser) return;
    const box = root.getBoundingClientRect();
    dot.style.transform = `translate(${e.clientX - box.left}px,${e.clientY - box.top}px)`;
    dot.hidden = false;
  };

  surface.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    root.focus({ preventScroll: true });
    try {
      surface.setPointerCapture(e.pointerId);
    } catch {
      // A pointer that is already gone cannot be captured.
    }
    const at = point(e);
    pointers.set(e.pointerId, at);
    if (e.pointerType === "touch") touches.add(e.pointerId);
    // A press outside the open list only closes it.
    press = pointers.size === 1 && list.hidden ? { ...at, moved: false } : null;
    list.hidden = true;
    showDot(e);
  });
  surface.addEventListener("pointermove", (e) => {
    if (e.pointerType === "mouse") {
      wake();
      hover = point(e);
      // A hand over a link: a click there goes to it.
      if (pointers.size === 0)
        surface.classList.toggle(
          "gp-link",
          !laser && (linkAt(hover) !== null || mediaAt(hover) !== null),
        );
    }
    showDot(e);
    const last = pointers.get(e.pointerId);
    if (last === undefined) return;
    const at = point(e);
    if (pointers.size === 1) {
      if (press !== null && !press.moved) {
        // Not a drag yet: the pointer stays where the press began.
        if (Math.hypot(at.x - press.x, at.y - press.y) <= TAP_SLOP) return;
        press.moved = true;
      }
      // A drag: a click still waiting goes on first, so it never takes the
      // camera back from where the drag leaves it.
      clicks.flush();
      // With the laser pointer out, a drag points; it does not move the canvas.
      if (!laser) presentation.pan(at.x - last.x, at.y - last.y);
    } else if (pointers.size === 2) {
      clicks.flush();
      // Two fingers: the point between them stays between them.
      const [a, b] = [...pointers.entries()];
      const other = a![0] === e.pointerId ? b![1] : a![1];
      const spread = Math.hypot(last.x - other.x, last.y - other.y);
      const spreadNow = Math.hypot(at.x - other.x, at.y - other.y);
      presentation.pinch(
        { x: (last.x + other.x) / 2, y: (last.y + other.y) / 2 },
        { x: (at.x + other.x) / 2, y: (at.y + other.y) / 2 },
        spread > 0 && spreadNow > 0 ? spreadNow / spread : 1,
      );
    }
    pointers.set(e.pointerId, at);
    kick();
  });
  const lift = (e: PointerEvent, tap: boolean): void => {
    touches.delete(e.pointerId);
    if (!pointers.delete(e.pointerId)) return;
    if (e.pointerType !== "mouse") dot.hidden = true;
    const pressed = press;
    if (pointers.size === 0) press = null;
    if (!tap || pressed === null || pressed.moved || pointers.size > 0) return;
    const { width, height } = stage.screen;
    // A click or tap on a link goes there, not on in the route, and a second
    // click in the limit of a double click does nothing (docs/adr/0057).
    // Not with the laser pointer out, nor behind a black screen.
    const link = laser || !blank.hidden ? null : linkAt(pressed);
    if (link !== null) {
      clicks.spend(pressed);
      follow(link);
      return;
    }
    // A click on a video or a sound plays or pauses it, and does not go on
    // (docs/adr/0064). Not with the laser pointer out.
    const played = laser || !blank.hidden ? null : mediaAt(pressed);
    if (played !== null) {
      clicks.spend(pressed);
      if (media?.state(played) === "playing") media.toggle(played);
      else startMedia(played);
      return;
    }
    if (e.pointerType === "touch") {
      // The lower edge brings the controls; the left quarter goes back.
      if (pressed.y > height * 0.85) wake();
      else act(pressed.x < width * 0.25 ? "previous" : "next");
    } else if (blank.hidden) clicks.click(pressed);
    else act("next");
  };
  surface.addEventListener("pointerup", (e) => lift(e, true));
  surface.addEventListener("pointercancel", (e) => lift(e, false));
  surface.addEventListener("pointerleave", (e) => {
    if (e.pointerType === "mouse" && pointers.size === 0) dot.hidden = true;
  });
  surface.addEventListener("contextmenu", (e) => e.preventDefault());
  surface.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      // A pinch that Safari sends as gesture events is not taken twice:
      // WebKit also makes a wheel event with Ctrl of it (since 2021, WebKit
      // bug 225788). Only while gesture events come, so that a pinch whose
      // end never came (the window lost focus) blocks no wheel for long.
      if (
        e.ctrlKey &&
        pinchScale !== null &&
        win.performance.now() - pinchAt < PINCH_QUIET_MS
      )
        return;
      clicks.flush();
      const { width, height } = stage.screen;
      const action = wheelAction(e, options.navigation ?? "mouse", width, height);
      if (action.kind === "zoom") presentation.zoomAt(point(e), action.factor);
      else if (action.kind === "pan") presentation.pan(action.dx, action.dy);
      kick();
    },
    { passive: false },
  );
  // Safari on a Mac sends a pinch on the trackpad as gesture events of its
  // own (gesturestart, gesturechange, gestureend, with the scale since the
  // start), where the other browsers send the wheel with Ctrl. The camera
  // zooms by what the scale changed, about the place of the pinch. On a touch
  // screen Safari sends them too, beside the fingers' pointer events, which
  // zoom already (two fingers above): there they only keep the page from
  // zooming.
  /** The scale of the pinch at the last gesture event; null when none goes on. */
  let pinchScale: number | null = null;
  /** When the last gesture event came. */
  let pinchAt = -Infinity;
  const onGesture = (event: Event): void => {
    event.preventDefault();
    pinchAt = win.performance.now();
    const gesture = event as Event & {
      readonly scale?: number;
      readonly clientX?: number;
      readonly clientY?: number;
    };
    const scale = gesture.scale;
    if (event.type === "gestureend" || touches.size > 0) {
      pinchScale = null;
      return;
    }
    if (typeof scale !== "number" || !(scale > 0) || !Number.isFinite(scale)) return;
    if (event.type === "gesturestart" || pinchScale === null) {
      clicks.flush();
      pinchScale = scale;
      return;
    }
    const factor = scale / pinchScale;
    pinchScale = scale;
    const { width, height } = stage.screen;
    const at =
      typeof gesture.clientX === "number" &&
      typeof gesture.clientY === "number" &&
      Number.isFinite(gesture.clientX) &&
      Number.isFinite(gesture.clientY)
        ? point({ clientX: gesture.clientX, clientY: gesture.clientY })
        : (hover ?? { x: width / 2, y: height / 2 });
    presentation.zoomAt(at, factor);
    kick();
  };
  for (const type of ["gesturestart", "gesturechange", "gestureend"])
    listen(root, type, onGesture);
  bar.addEventListener("pointermove", wake);
  bar.addEventListener("focusin", wake);

  // ---------------------------------------------------------------------------
  // Start
  // ---------------------------------------------------------------------------

  undo.push(
    presentation.subscribe(() => {
      update();
      kick();
    }),
  );
  const stopWatching = options.watch?.((ids) => {
    if (disposed) return;
    const changed = [...ids];
    documentVersion += 1;
    stage.setBackground(backgroundNow());
    stage.changed(changed);
    presentation.documentChanged();
    // The notes' pictures: the elements are read again, or only what the
    // pictures show (stops and routes changed).
    pictures?.setBackground(backgroundNow());
    if (changed.length > 0) pictures?.changed(changed);
    else pictures?.refreshAll();
    kick();
  });
  if (stopWatching) undo.push(stopWatching);
  if (options.notes) toggleNotes();
  if (options.fullscreen)
    enterFullscreen(
      options.notes
        ? () => {
            if (disposed || doc.fullscreenElement === root) return;
            // Never in full screen yet: the button offers it, not a way back.
            fullBack.textContent = withKey(t("fullscreen"), "F");
            fullBack.hidden = false;
          }
        : undefined,
    );
  update();
  sayReducedBySystem();
  wake();
  root.focus({ preventScroll: true });
  kick();

  return { element: root, presentation, stage, media, exit };
}
