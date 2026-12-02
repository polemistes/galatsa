// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Notes for the one who presents: a picture of what the audience sees at the
// stop and of what the next press shows, the notes of the stop, the time and
// the time used, in a window of its own, so that it can
// stay on the presenter's screen while the presentation fills the audience's.
// The window is opened by this page and drawn by it (no second program and no
// messages between windows). Where the browser does not open one, the same
// view is shown over the presentation. See docs/adr/0015-presentation.md.

import type { I18n, Translate } from "@galatsa/i18n";
import type { BundleKey } from "@galatsa/i18n";
import type { ThumbnailRequest, ThumbnailWatch } from "@galatsa/renderer";
import type { playerMessages } from "./messages/index.ts";
import type { Step } from "./model.ts";
import type { Presentation, PresentationState } from "./presentation.ts";

type T = Translate<BundleKey<typeof playerMessages>>;

/** A step's name as shown: its own, or "Stop 3". */
export function stepName(t: T, step: Step, index: number): string {
  return step.name !== "" ? step.name : t("stop.numbered", { number: index + 1 });
}

/**
 * Where the presentation is in its route: "3 of 12"; a dash for the number
 * when none of the route's stops has been shown yet.
 */
export function positionText(t: T, position: number, count: number): string {
  if (count === 0) return t("position.none");
  return t("position", { number: position < 0 ? "–" : position + 1, count });
}

/** The width in pixels of the pictures in the notes. */
export const NOTES_PICTURE_WIDTH = 480;

/**
 * What the notes show pictures of: the step the presentation is at (the stop
 * shown, or the one the camera is on its way to) as the audience sees it at
 * rest, and what one press of "next" shows, each fitted to a picture in the
 * shape of the screen. Null where there is nothing to show: no step, a stop
 * that shows nothing, or nothing after the last step.
 */
export function notesPictures(
  presentation: Presentation,
  width: number = NOTES_PICTURE_WIDTH,
): { now: ThumbnailRequest | null; next: ThumbnailRequest | null } {
  const { position, built, upcoming } = presentation.state;
  const screen = presentation.screen;
  const height =
    screen.width > 0 && screen.height > 0
      ? Math.max(1, Math.round((width * screen.height) / screen.width))
      : 0;
  const picture = (index: number, count: number): ThumbnailRequest | null => {
    const shown = height > 0 ? presentation.shown(index, count) : null;
    return shown === null ? null : { ...shown, width, height };
  };
  return {
    now: picture(position, built),
    next: upcoming === null ? null : picture(upcoming.position, upcoming.built),
  };
}

/**
 * What comes with the next press, in words: the next stop's name, or which
 * of the stop's elements is shown next ("2 of 3"). "" when there is no stop.
 */
export function upcomingText(t: T, state: PresentationState): string {
  const { steps, position, built, upcoming } = state;
  const step = steps[position];
  if (upcoming === null) return step !== undefined ? t("notes.last") : "";
  const after = steps[upcoming.position];
  if (after === undefined) return "";
  if (upcoming.position === position && upcoming.built > built)
    return t("notes.next.build", {
      number: upcoming.built,
      count: after.builds.length,
    });
  return t("notes.next", { name: stepName(t, after, upcoming.position) });
}

/** Minutes and seconds (and hours, past the first), in digits. */
export function elapsedDigits(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const two = (n: number): string => String(n).padStart(2, "0");
  const h = Math.floor(seconds / 3600);
  const rest = `${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}`;
  return h > 0 ? `${h}:${rest}` : rest;
}

// i18n-ignore: a style sheet, not text
const STYLE = `
html,body{margin:0;height:100%;background:#111827}
.gn{box-sizing:border-box;height:100%;display:flex;flex-direction:column;gap:12px;padding:16px;
background:#111827;color:#f9fafb;font:16px/1.45 system-ui,sans-serif;user-select:text;-webkit-user-select:text}
.gn-top{display:flex;flex-wrap:wrap;gap:8px 24px;align-items:baseline;font-variant-numeric:tabular-nums}
.gn-time{font-size:28px;font-weight:600}
.gn-dim{color:#9ca3af;font-size:13px}
.gn-where{font-size:18px;font-weight:600}
.gn-paused{color:#fbbf24}
.gn-pictures{display:flex;gap:12px}
.gn-picture{flex:1;min-width:0;margin:0;display:flex;flex-direction:column;gap:4px}
.gn-frame{background:#000;border:1px solid #4b5563;border-radius:4px;overflow:hidden}
.gn-frame img{display:block;width:100%;height:100%;object-fit:contain}
.gn-text{flex:1;min-height:60px;overflow:auto;white-space:pre-wrap;font-size:20px;
padding:12px;border-radius:8px;background:#1f2937}
.gn-row{display:flex;flex-wrap:wrap;gap:8px}
.gn-map{margin:0;display:flex;flex-direction:column;gap:4px}
.gn-map-frame{position:relative;background:#000;border:1px solid #4b5563;border-radius:4px;overflow:hidden;cursor:crosshair}
.gn-map-frame img{display:block;width:100%;height:100%;object-fit:fill}
.gn-map-frame svg{position:absolute;inset:0;width:100%;height:100%}
.gn button{font:inherit;color:inherit;background:#374151;border:1px solid #4b5563;border-radius:6px;
padding:8px 14px;cursor:pointer}
.gn button:disabled{opacity:.45;cursor:default}
`;

export interface NotesOptions {
  readonly i18n: I18n;
  readonly t: T;
  readonly presentation: Presentation;
  /** When the time used started (milliseconds, the platform's clock). */
  started(): number;
  resetTime(): void;
  /** Keys pressed in the notes window go to the presentation. */
  onKey(event: KeyboardEvent): void;
  act(action: "next" | "previous" | "back"): void;
  /** Called when the notes are closed (the window was closed, or the view's button). */
  onClose(): void;
  /**
   * Keeps a picture of a region up to date and hands it over as a URL (the
   * renderer's `Thumbnails`, which draws as the stage does). Without it the
   * notes have no pictures.
   */
  readonly pictures?: {
    watch(
      read: () => ThumbnailRequest | null,
      deliver: (url: string | null) => void,
    ): ThumbnailWatch;
  };
}

/**
 * The screens a host can move the presentation to (the desktop app, which
 * sets `galatsaScreens`; docs/adr/0042-presenter-screen.md).
 */
export interface ScreenChoice {
  /** Whether the machine has more than one screen, known without waiting. */
  readonly several: boolean;
  /**
   * The screens. `audience` is the one the presentation is on, or would go
   * to: the first one the program's window is not on.
   */
  list(): Promise<
    { id: number; name: string; width: number; height: number; audience: boolean }[]
  >;
  /**
   * Moves the presentation to a screen, in full screen there: the given
   * one, or the first one the window is not on. False when there is none.
   */
  show(id?: number): Promise<boolean>;
  /** Out of full screen, and back where the window was before `show`. */
  back(): Promise<void>;
}

/** The host's screens, where it can move the presentation (the desktop app). */
export function screenChoice(): ScreenChoice | undefined {
  return (globalThis as { galatsaScreens?: ScreenChoice }).galatsaScreens;
}

export interface NotesView {
  /** The window, or null when the notes are shown over the presentation. */
  readonly window: Window | null;
  /** Shows the presentation's state as it is now, and the time. */
  update(): void;
  close(): void;
}

/** Builds the notes into `container`; returns how to update them, and how to let their pictures go. */
function build(
  container: HTMLElement,
  options: NotesOptions,
  inWindow: boolean,
): { update: () => void; dispose: () => void } {
  const { t, i18n, presentation } = options;
  const doc = container.ownerDocument;
  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className: string,
    parent: HTMLElement,
  ): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    node.className = className;
    parent.append(node);
    return node;
  };
  const style = el("style", "", container);
  style.textContent = STYLE;
  const root = el("div", "gn", container);
  if (!inWindow) el("div", "gn-dim gn-blocked", root).textContent = t("notes.blocked");
  const top = el("div", "gn-top", root);
  const clock = el("div", "", top);
  el("div", "gn-dim", clock).textContent = t("notes.clock");
  const time = el("div", "gn-time gn-clock", clock);
  const used = el("div", "", top);
  el("div", "gn-dim", used).textContent = t("notes.elapsed");
  const elapsed = el("div", "gn-time gn-elapsed", used);
  const button = (
    label: string,
    className: string,
    parent: HTMLElement,
    run: () => void,
  ) => {
    const b = el("button", className, parent);
    b.type = "button";
    b.textContent = label;
    b.addEventListener("click", () => {
      run();
      b.blur();
    });
    return b;
  };
  button(t("notes.reset"), "gn-reset", top, () => {
    options.resetTime();
    update();
  });
  const where = el("div", "gn-where", root);
  const paused = el("div", "gn-paused", root);
  paused.textContent = t("notes.paused");
  // What the audience sees at the stop, and what the next press shows.
  const pictures = el("div", "gn-pictures", root);
  const figure = (
    className: string,
  ): { frame: HTMLElement; image: HTMLImageElement; caption: HTMLElement } => {
    const box = el("figure", `gn-picture ${className}`, pictures);
    const frame = el("div", "gn-frame", box);
    const image = el("img", "", frame);
    image.alt = "";
    image.hidden = true;
    return { frame, image, caption: el("figcaption", "gn-dim", box) };
  };
  const nowPicture = figure("gn-now");
  const nextPicture = figure("gn-upcoming");
  const next = nextPicture.caption;
  next.classList.add("gn-next");
  /**
   * The pictures' width in pixels: half of what the window gives them, at
   * its pixel density (the 0024 limitation: they followed no window), from
   * 160 to 1280 pixels; NOTES_PICTURE_WIDTH before the window has a size.
   */
  const pictureWidth = (): number => {
    const room = pictures.clientWidth;
    if (!(room > 0)) return NOTES_PICTURE_WIDTH;
    const ratio = doc.defaultView?.devicePixelRatio ?? 1;
    return Math.round(Math.min(1280, Math.max(160, ((room - 12) / 2) * ratio)));
  };
  /** The pictures asked for now; read by the watches when they draw. */
  let asked = notesPictures(presentation, pictureWidth());
  let askedKey = "";
  const watches = [nowPicture, nextPicture].map((part, i) =>
    options.pictures?.watch(
      () => (i === 0 ? asked.now : asked.next),
      (url) => {
        part.image.hidden = url === null;
        if (url !== null) part.image.src = url;
        else part.image.removeAttribute("src");
      },
    ),
  );
  if (options.pictures === undefined) pictures.hidden = true;
  // The map: the canvas as the overview shows it, each slide's region and
  // what the screen shows now; a click flies there, off the path
  // (docs/adr/0042-presenter-screen.md).
  const mapBox = el("figure", "gn-map", root);
  const mapFrame = el("div", "gn-map-frame", mapBox);
  const mapImage = el("img", "", mapFrame);
  mapImage.alt = "";
  mapImage.hidden = true;
  const SVG = "http://www.w3.org/2000/svg";
  const mapLayer = doc.createElementNS(SVG, "svg");
  mapLayer.setAttribute("preserveAspectRatio", "none");
  mapFrame.append(mapLayer);
  el("figcaption", "gn-dim", mapBox).textContent = t("notes.map");
  let map = presentation.map();
  let mapAsk: ThumbnailRequest | null = null;
  const mapWatch = options.pictures?.watch(
    () => mapAsk,
    (url) => {
      mapImage.hidden = url === null;
      if (url !== null) mapImage.src = url;
      else mapImage.removeAttribute("src");
    },
  );
  let mapKey = "";
  mapFrame.addEventListener("click", (event) => {
    const canvas = map.canvas;
    if (canvas === null) return;
    const box = mapFrame.getBoundingClientRect();
    if (!(box.width > 0) || !(box.height > 0)) return;
    presentation.lookAt({
      x: canvas.x + ((event.clientX - box.left) / box.width) * canvas.w,
      y: canvas.y + ((event.clientY - box.top) / box.height) * canvas.h,
    });
  });
  const drawMap = (): void => {
    map = presentation.map();
    const canvas = map.canvas;
    mapBox.hidden = canvas === null;
    if (canvas === null) return;
    mapFrame.style.aspectRatio = `${canvas.w} / ${canvas.h}`;
    mapLayer.setAttribute("viewBox", `${canvas.x} ${canvas.y} ${canvas.w} ${canvas.h}`);
    const stroke = canvas.w / 250;
    const rect = (
      r: { x: number; y: number; w: number; h: number },
      colour: string,
      width: number,
    ) => {
      const node = doc.createElementNS(SVG, "rect");
      for (const [k, v] of Object.entries({ x: r.x, y: r.y, width: r.w, height: r.h }))
        node.setAttribute(k, String(v));
      node.setAttribute("fill", "none");
      node.setAttribute("stroke", colour);
      node.setAttribute("stroke-width", String(width));
      return node;
    };
    const shapes = map.steps.flatMap((r) =>
      r === null ? [] : [rect(r, "#60a5fa", stroke)],
    );
    if (map.view !== null) shapes.push(rect(map.view, "#f87171", stroke * 2));
    mapLayer.replaceChildren(...shapes);
    const ratio = doc.defaultView?.devicePixelRatio ?? 1;
    const width = Math.round(
      Math.min(1280, Math.max(160, (mapFrame.clientWidth || 320) * ratio)),
    );
    const height = Math.max(1, Math.round((width * canvas.h) / canvas.w));
    const key = `${canvas.x}/${canvas.y}/${canvas.w}/${canvas.h}/${width}`;
    if (key !== mapKey) {
      mapKey = key;
      mapAsk = { region: { space: null, rect: canvas }, width, height };
      mapWatch?.refresh();
    }
  };
  if (options.pictures === undefined) mapImage.hidden = true;
  // The audience's screen, where the program can move the presentation
  // (the desktop app gives `galatsaScreens`; docs/adr/0042-presenter-screen.md).
  const screens = screenChoice();
  if (screens !== undefined) {
    const row = el("div", "gn-row gn-screens", root);
    const label = el("label", "gn-dim", row);
    label.textContent = t("notes.screen");
    const select = el("select", "", label);
    void screens.list().then((list) => {
      for (const screen of list) {
        const option = el(
          "option",
          "",
          select as unknown as HTMLElement,
        ) as HTMLOptionElement;
        option.value = String(screen.id);
        option.textContent = `${screen.name} (${screen.width} × ${screen.height})`;
        option.selected = screen.audience;
      }
    });
    button(t("notes.screen.show"), "gn-screen-show", row, () => {
      void screens.show(Number(select.value));
    });
  }
  const text = el("div", "gn-text", root);
  const row = el("div", "gn-row", root);
  const previousButton = button(t("previous"), "gn-previous", row, () =>
    options.act("previous"),
  );
  const backButton = button(t("back"), "gn-back", row, () => options.act("back"));
  const nextButton = button(t("next"), "gn-go", row, () => options.act("next"));
  if (!inWindow) button(t("close"), "gn-close", row, () => options.onClose());

  const update = (): void => {
    const state = presentation.state;
    const { steps, position, built, upcoming } = state;
    const step = steps[position];
    time.textContent = i18n.formatDate(Date.now(), {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    elapsed.textContent = elapsedDigits(performance.now() - options.started());
    where.textContent =
      step === undefined
        ? positionText(t, position, steps.length)
        : `${positionText(t, position, steps.length)} · ${stepName(t, step, position)}`;
    // The stop's elements that are shown one at a time: how many are shown.
    nowPicture.caption.textContent =
      step !== undefined && step.builds.length > 0
        ? t("notes.builds", { number: built, count: step.builds.length })
        : t("notes.now");
    const screen = presentation.screen;
    const shape = `${Math.max(1, screen.width)} / ${Math.max(1, screen.height)}`;
    nowPicture.frame.style.aspectRatio = shape;
    nextPicture.frame.style.aspectRatio = shape;
    // The pictures are asked for again only when what they show is another.
    const key = [
      state.route,
      step?.entry,
      built,
      upcoming?.position,
      upcoming?.built,
      screen.width,
      screen.height,
    ].join("/");
    const width = pictureWidth();
    asked = notesPictures(presentation, width);
    if (`${key}/${width}` !== askedKey) {
      askedKey = `${key}/${width}`;
      for (const watch of watches) watch?.refresh();
    }
    paused.hidden = state.phase !== "roaming" || step === undefined;
    const notes = step?.notes ?? "";
    text.textContent = notes !== "" ? notes : t("notes.none");
    text.classList.toggle("gn-dim", notes === "");
    next.textContent = upcomingText(t, state);
    const roaming = state.phase === "roaming";
    previousButton.disabled = !roaming && position <= 0 && built <= 0;
    nextButton.disabled = roaming ? position < 0 : upcoming === null;
    backButton.disabled = !roaming || position < 0;
    drawMap();
  };
  update();
  // The pictures and the map follow the window's size.
  const view = doc.defaultView;
  view?.addEventListener("resize", update);
  return {
    update,
    dispose: () => {
      view?.removeEventListener("resize", update);
      for (const watch of watches) watch?.dispose();
      mapWatch?.dispose();
    },
  };
}

/**
 * Opens the notes: in a window of their own, or, where the browser does not
 * open one (a pop-up blocker), in `fallback`, an element over the
 * presentation. Must be called from a key press or a click.
 */
export function openNotes(
  fallback: HTMLElement,
  options: NotesOptions,
  open: () => Window | null,
): NotesView {
  let other: Window | null;
  try {
    other = open();
  } catch {
    other = null;
  }
  if (other === null) {
    fallback.replaceChildren();
    fallback.hidden = false;
    const view = build(fallback, options, false);
    return {
      window: null,
      update: view.update,
      close() {
        view.dispose();
        fallback.hidden = true;
        fallback.replaceChildren();
      },
    };
  }
  const win = other;
  const doc = win.document;
  doc.title = options.t("notes.title");
  doc.documentElement.lang = options.i18n.locale;
  doc.body.replaceChildren();
  const view = build(doc.body, options, true);
  const onKey = (event: KeyboardEvent): void => options.onKey(event);
  doc.addEventListener("keydown", onKey);
  // The presenter closed the window.
  const onHide = (): void => options.onClose();
  win.addEventListener("pagehide", onHide);
  return {
    window: win,
    update: view.update,
    close() {
      view.dispose();
      win.removeEventListener("pagehide", onHide);
      doc.removeEventListener("keydown", onKey);
      win.close();
    },
  };
}
