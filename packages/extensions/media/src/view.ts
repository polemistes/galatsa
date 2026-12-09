// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// @galatsa/extension-media/view: the viewing part of the media extension, what
// the renderer and the player need to draw and play videos and sounds. A
// video or a sound element refers to an asset (its file); where the screen
// plays media (`DrawContext.drawMedia`), the video's picture of the moment is
// drawn in the box, otherwise its still picture: the reduced versions made
// when the file was added, drawn as an image's. A sound is a speaker in its
// box. Nothing reachable from here imports editing code, Yjs or the
// document's operations. See docs/adr/0064-video-and-sound.md.

import { ASSET_ID_PATTERN, type AssetId, type ElementData } from "@galatsa/core";
import {
  EXTENSION_API_VERSION,
  defineElementView,
  defineViewExtension,
  messageKey,
  type DataReport,
  type DrawContext,
  type ElementBox,
  type Label,
  type MediaDrawRequest,
  type MediaState,
} from "@galatsa/extension-api";
import type { BundleKey } from "@galatsa/i18n";
import { mediaMessages } from "./messages/index.ts";

export { mediaMessages } from "./messages/index.ts";

export const MEDIA_EXTENSION = "galatsa.media";
export const VIDEO_TYPE = `${MEDIA_EXTENSION}/video`;
export const AUDIO_TYPE = `${MEDIA_EXTENSION}/audio`;

export function mediaLabel(key: BundleKey<typeof mediaMessages>): Label {
  return messageKey(mediaMessages, key);
}

/** When a presentation starts a video or a sound. */
export const PLAY_MODES = ["arrival", "click"] as const;
export type PlayMode = (typeof PLAY_MODES)[number];

/** The part of the file played, in seconds; `end` null for the end of the file. */
export interface Trim {
  readonly start: number;
  readonly end: number | null;
}

/**
 * A video's or a sound's data, layout version 1 (part of the file format;
 * every key is optional when read, and a missing key means its default
 * forever). The same for both types:
 *
 * - `asset`: the asset id of the file; none (drawn as "missing") if absent.
 * - `trim`: `{start, end}`, the part of the file played, in seconds;
 *   `start` >= 0, `end` > `start` or null for the end of the file. Default
 *   `{start: 0, end: null}`. A trim that reaches past the file's end is kept
 *   and played to the end.
 * - `play`: "arrival" (a presentation starts it when its slide shows it) or
 *   "click" (when it is clicked, or the play key pressed). Default "arrival".
 * - `loop`: whether it starts again at the end. Default false.
 * - `across`: a background sound: once a presentation has started it, it
 *   plays on when the path goes on to slides that do not show it, until it
 *   ends, another one that plays across starts, it is paused, or the
 *   presentation ends. Default false (it stops when its slide is left).
 * - `volume`: 0 to 1. Default 1.
 * - `poster`: the moment of the file shown while it does not play, in
 *   seconds. Default 0.
 */
export interface MediaModel {
  readonly asset: AssetId | null;
  readonly trim: Trim;
  /** A mode of a later version is read as "arrival". */
  readonly play: PlayMode;
  readonly loop: boolean;
  readonly across: boolean;
  readonly volume: number;
  readonly poster: number;
}

export const DEFAULT_TRIM: Trim = Object.freeze({ start: 0, end: null });
export const DEFAULT_PLAY: PlayMode = "arrival";
export const DEFAULT_VOLUME = 1;

function own(data: ElementData, key: string): unknown {
  return Object.hasOwn(data, key) ? data[key] : undefined;
}

const isTime = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= 0;

/** A trim as it is written: a start and an end after it, or null. */
export function isTrim(value: unknown): value is Trim {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const { start, end } = value as Record<string, unknown>;
  return isTime(start) && (end === null || (isTime(end) && end > start));
}

/**
 * Reads a video's or a sound's data. Total: a value of the wrong form is
 * read as its default and reported; a volume outside 0 to 1 is drawn as the
 * nearest value in range (lenient for growth, docs/adr/0005 section 3.2).
 */
export function readMedia(data: ElementData, report: DataReport): MediaModel {
  const asset = own(data, "asset");
  const isAsset = typeof asset === "string" && ASSET_ID_PATTERN.test(asset);
  if (asset !== undefined && !isAsset)
    report("asset", "must be an asset id, read as none");
  const trim = own(data, "trim");
  if (trim !== undefined && !isTrim(trim))
    report(
      "trim",
      "must be {start, end} with end after start or null, read as all of it",
    );
  const play = own(data, "play");
  if (play !== undefined && typeof play !== "string")
    report("play", "must be a play mode, read as arrival");
  const loop = own(data, "loop");
  if (loop !== undefined && typeof loop !== "boolean")
    report("loop", "must be true or false, read as false");
  const across = own(data, "across");
  if (across !== undefined && typeof across !== "boolean")
    report("across", "must be true or false, read as false");
  const volume = own(data, "volume");
  let level = DEFAULT_VOLUME;
  if (typeof volume === "number" && Number.isFinite(volume))
    level = Math.min(1, Math.max(0, volume));
  else if (volume !== undefined) report("volume", "must be a number, read as 1");
  const poster = own(data, "poster");
  if (poster !== undefined && !isTime(poster))
    report("poster", "must be a time in seconds, read as 0");
  return {
    asset: isAsset ? (asset as AssetId) : null,
    trim: isTrim(trim) ? { start: trim.start, end: trim.end } : DEFAULT_TRIM,
    // A later version's mode is played as on arrival, without a report.
    play: (PLAY_MODES as readonly unknown[]).includes(play)
      ? (play as PlayMode)
      : DEFAULT_PLAY,
    loop: loop === true,
    across: across === true,
    volume: level,
    poster: isTime(poster) ? poster : 0,
  };
}

/** What the screen is asked to play for an element. */
export function mediaRequest(
  kind: "video" | "audio",
  model: MediaModel & { readonly asset: AssetId },
): MediaDrawRequest {
  return {
    kind,
    asset: model.asset,
    start: model.trim.start,
    end: model.trim.end,
    loop: model.loop,
    across: model.across,
    volume: model.volume,
    poster: model.poster,
    play: model.play,
  };
}

// --- Drawing ----------------------------------------------------------------

const DARK = "rgb(30 41 59)";
const LIGHT = "rgb(241 245 249)";
const FAINT = "rgb(148 163 184)";

/** The play button: a disc with a triangle, in the middle of the box. */
function drawPlayButton(ctx: DrawContext, box: ElementBox): void {
  const side = Math.min(box.w, box.h);
  // A fifth of the box, but at least 24 and at most 72 pixels on screen.
  const r = Math.min(Math.max(side * 0.1, 12 / ctx.scale), 36 / ctx.scale, side / 2);
  const cx = box.w / 2;
  const cy = box.h / 2;
  const disc = ctx.createPath();
  disc.arc(cx, cy, r, 0, 2 * Math.PI);
  ctx.fill(disc, "rgba(15 23 42 / 0.6)");
  ctx.stroke(disc, {
    color: "rgba(255 255 255 / 0.9)",
    width: Math.max(r * 0.08, 1 / ctx.scale),
  });
  const t = ctx.createPath();
  t.moveTo(cx - r * 0.35, cy - r * 0.5);
  t.lineTo(cx + r * 0.55, cy);
  t.lineTo(cx - r * 0.35, cy + r * 0.5);
  t.closePath();
  ctx.fill(t, "rgba(255 255 255 / 0.95)");
}

/** A line of text across the bottom of the box (a state that needs saying). */
function drawNote(ctx: DrawContext, box: ElementBox, text: string, dark: boolean): void {
  if (ctx.detail !== "full") return;
  const fontSize = Math.min(14 / ctx.scale, box.h / 5);
  const layout = ctx.layoutText(
    text,
    { fontFamily: "sans", fontSize, color: dark ? LIGHT : DARK, align: "center" },
    box.w,
  );
  const y = box.h - layout.height - fontSize * 0.5;
  const band = ctx.createPath();
  band.rect(0, y - fontSize * 0.25, box.w, layout.height + fontSize * 0.5);
  ctx.fill(band, dark ? "rgba(15 23 42 / 0.75)" : "rgba(241 245 249 / 0.85)");
  ctx.drawText(layout, 0, y);
}

const NOTES: Partial<Record<MediaState | "none", BundleKey<typeof mediaMessages>>> = {
  unsupported: "state.unsupported",
  missing: "state.missing",
};

/** A film strip's holes along the top and bottom: what stands for a video without a picture. */
function drawFilm(ctx: DrawContext, box: ElementBox): void {
  const back = ctx.createPath();
  back.rect(0, 0, box.w, box.h);
  ctx.fill(back, DARK);
  if (ctx.detail === "box") return;
  const band = Math.min(box.h / 8, box.w / 8);
  const holes = ctx.createPath();
  const step = band * 1.6;
  for (let x = band * 0.4; x + band * 0.8 <= box.w; x += step) {
    holes.rect(x, band * 0.2, band * 0.8, band * 0.6);
    holes.rect(x, box.h - band * 0.8, band * 0.8, band * 0.6);
  }
  ctx.fill(holes, "rgb(71 85 105)");
}

function drawVideo(model: MediaModel, ctx: DrawContext, box: ElementBox): void {
  const dest = { x: 0, y: 0, w: box.w, h: box.h };
  if (model.asset === null) {
    drawFilm(ctx, box);
    drawNote(ctx, box, ctx.t(mediaLabel("state.missing")), true);
    return;
  }
  const played = ctx.drawMedia?.(
    mediaRequest("video", { ...model, asset: model.asset }),
    dest,
  );
  if (played?.picture !== true) {
    // The still picture, from the versions made when the file was added.
    const still = ctx.drawImage(model.asset, dest);
    if (still !== "drawn") drawFilm(ctx, box);
  }
  if (played === undefined) return;
  const note = NOTES[played.state];
  if (note !== undefined) drawNote(ctx, box, ctx.t(mediaLabel(note)), true);
  else if (played.state === "paused" || played.state === "blocked")
    drawPlayButton(ctx, box);
}

/** A speaker with sound waves, in the middle of the box. */
function drawSpeaker(ctx: DrawContext, box: ElementBox, color: string): void {
  const s = Math.min(box.w, box.h) * 0.5;
  const x = box.w / 2 - s * 0.45;
  const y = box.h / 2;
  const body = ctx.createPath();
  body.moveTo(x - s * 0.3, y - s * 0.15);
  body.lineTo(x - s * 0.1, y - s * 0.15);
  body.lineTo(x + s * 0.2, y - s * 0.4);
  body.lineTo(x + s * 0.2, y + s * 0.4);
  body.lineTo(x - s * 0.1, y + s * 0.15);
  body.lineTo(x - s * 0.3, y + s * 0.15);
  body.closePath();
  ctx.fill(body, color);
  if (ctx.detail === "box") return;
  const waves = ctx.createPath();
  for (const r of [0.35, 0.6]) {
    waves.moveTo(x + s * 0.2 + s * r * Math.cos(-0.7), y + s * r * Math.sin(-0.7));
    waves.arc(x + s * 0.2, y, s * r, -0.7, 0.7);
  }
  ctx.stroke(waves, { color, width: s * 0.08 });
}

function drawAudio(model: MediaModel, ctx: DrawContext, box: ElementBox): void {
  const r = Math.min(box.w, box.h) * 0.15;
  const back = ctx.createPath();
  back.roundRect(0, 0, box.w, box.h, r);
  ctx.fill(back, LIGHT);
  ctx.stroke(back, { color: FAINT, width: 1 / ctx.scale });
  if (model.asset === null) {
    drawSpeaker(ctx, box, FAINT);
    drawNote(ctx, box, ctx.t(mediaLabel("state.missing")), false);
    return;
  }
  const played = ctx.drawMedia?.(
    mediaRequest("audio", { ...model, asset: model.asset }),
    { x: 0, y: 0, w: box.w, h: box.h },
  );
  const playing = played?.state === "playing";
  drawSpeaker(ctx, box, playing ? "rgb(37 99 235)" : DARK);
  if (played === undefined) return;
  const note = NOTES[played.state];
  if (note !== undefined) drawNote(ctx, box, ctx.t(mediaLabel(note)), false);
}

/** The box hits wherever it is. */
function inBox(
  point: { readonly x: number; readonly y: number },
  box: { readonly w: number; readonly h: number },
  tolerance: number,
): boolean {
  return (
    point.x >= -tolerance &&
    point.y >= -tolerance &&
    point.x <= box.w + tolerance &&
    point.y <= box.h + tolerance
  );
}

export const videoView = defineElementView<MediaModel>({
  name: "video",
  label: mediaLabel("video"),
  typeVersion: 1,
  read: (data, _typeVersion, report) => readMedia(data, report),
  assets: (model) => (model.asset === null ? [] : [model.asset]),
  hitTest: (_model, point, box, tolerance) => inBox(point, box, tolerance),
  draw: drawVideo,
});

export const audioView = defineElementView<MediaModel>({
  name: "audio",
  label: mediaLabel("audio"),
  typeVersion: 1,
  read: (data, _typeVersion, report) => readMedia(data, report),
  assets: (model) => (model.asset === null ? [] : [model.asset]),
  hitTest: (_model, point, box, tolerance) => inBox(point, box, tolerance),
  draw: drawAudio,
});

/** True for the element types of this extension. */
export function isMediaType(type: string): boolean {
  return type === VIDEO_TYPE || type === AUDIO_TYPE;
}

export const mediaViewExtension = defineViewExtension({
  id: MEDIA_EXTENSION,
  version: "0.1.0",
  api: EXTENSION_API_VERSION,
  messages: [mediaMessages],
  elementTypes: [videoView, audioView],
});
