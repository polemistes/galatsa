// SPDX-License-Identifier: GPL-3.0-or-later

// The media extension (docs/adr/0064-video-and-sound.md): video and sound
// elements, the import of their files, and the commands that change how they
// play. Playing itself is the screen's: the editor plays a video or a sound
// when the user asks (`services.media`), a presentation when its slide is
// reached or it is clicked. Nothing here writes to the document but the
// commands.

import {
  ASSET_ID_PATTERN,
  Resolver,
  type AssetId,
  type AssetInfo,
  type ElementId,
  type Json,
  type Rect,
  type Size,
} from "@galatsa/core";
import { addAsset, yLookup } from "@galatsa/core/ydoc";
import {
  buildFragment,
  capabilitiesOf,
  defineCommand,
  defineEditExtension,
  defineElementEditing,
  elementFacts,
  insertElement,
  readData,
  throwIfCancelled,
  updateElementData,
  type CommandContext,
  type EditExtension,
  type FieldChange,
  type ImporterDefinition,
  type Notice,
} from "@galatsa/extension-api/editing";
import { readMediaFacts, sniffMedia, type MediaFacts } from "./facts.ts";
import {
  AUDIO_TYPE,
  MEDIA_EXTENSION,
  PLAY_MODES,
  VIDEO_TYPE,
  audioView,
  isTrim,
  mediaLabel,
  mediaViewExtension,
  readMedia,
  videoView,
  type MediaModel,
  type Trim,
} from "./view.ts";

export * from "./view.ts";
export { mediaFacts, readMediaFacts, sniffMedia, type MediaFacts } from "./facts.ts";

export const MEDIA_INSERT = `${MEDIA_EXTENSION}/insert`;
export const MEDIA_SET = `${MEDIA_EXTENSION}/set`;
export const MEDIA_TOGGLE = `${MEDIA_EXTENSION}/toggle-play`;
export const MEDIA_STOP = `${MEDIA_EXTENSION}/stop`;
export const MEDIA_IMPORTER = `${MEDIA_EXTENSION}/files`;

/** A video fills at most this part of the view's width or height when it comes in (as an image). */
export const FIT_FRACTION = 0.5;
/** A sound's box is this part of the view's shorter side. */
export const AUDIO_FRACTION = 0.12;
/** The proportions of a video whose header gives no size. */
const UNKNOWN_RATIO = 16 / 9;

function resolve(ctx: Pick<CommandContext, "doc">): Resolver {
  return new Resolver(yLookup(ctx.doc));
}

/** True if `id` is a video or a sound the user may change. */
function editableMedia(ctx: CommandContext, r: Resolver, id: ElementId): boolean {
  const type = r.get(id)?.type;
  if (type !== VIDEO_TYPE && type !== AUDIO_TYPE) return false;
  if (r.isGone(id)) return false;
  const facts = elementFacts(ctx, id);
  if (facts.typeVersion > 1) return false;
  return capabilitiesOf(ctx, id).editContent;
}

/** True if `id` is a video or a sound that is there (to play it: locked ones too). */
function playableMedia(ctx: Pick<CommandContext, "doc">, id: ElementId): boolean {
  const r = resolve(ctx);
  const type = r.get(id)?.type;
  return (type === VIDEO_TYPE || type === AUDIO_TYPE) && !r.isGone(id);
}

function modelOf(ctx: Pick<CommandContext, "doc">, id: ElementId): MediaModel {
  return readMedia(readData(ctx, id), () => {});
}

// --- Properties ------------------------------------------------------------------

const playing = mediaLabel("section.playing");
const SECONDS = { kind: "number", min: 0, step: 0.1, unit: mediaLabel("unit") } as const;

function mediaProperties() {
  return [
    {
      key: "play",
      label: mediaLabel("play"),
      quick: true,
      control: {
        kind: "select",
        options: PLAY_MODES.map((mode) => ({
          value: mode,
          label: mediaLabel(`play.${mode}`),
        })),
      },
      get: (m: MediaModel) => m.play,
      command: MEDIA_SET,
    },
    {
      key: "loop",
      label: mediaLabel("loop"),
      section: playing,
      control: { kind: "toggle" },
      get: (m: MediaModel) => m.loop,
      command: MEDIA_SET,
    },
    {
      key: "across",
      label: mediaLabel("across"),
      section: playing,
      control: { kind: "toggle" },
      get: (m: MediaModel) => m.across,
      command: MEDIA_SET,
    },
    {
      key: "volume",
      label: mediaLabel("volume"),
      section: playing,
      control: { kind: "range", min: 0, max: 1, step: 0.05, percent: true },
      get: (m: MediaModel) => m.volume,
      command: MEDIA_SET,
    },
    {
      key: "trimStart",
      label: mediaLabel("trim-start"),
      section: playing,
      control: SECONDS,
      get: (m: MediaModel) => m.trim.start,
      command: MEDIA_SET,
    },
    {
      key: "trimEnd",
      label: mediaLabel("trim-end"),
      section: playing,
      control: SECONDS,
      get: (m: MediaModel) => m.trim.end ?? 0,
      command: MEDIA_SET,
    },
  ] as const;
}

export const videoEditing = defineElementEditing(videoView, {
  properties: [
    ...mediaProperties(),
    {
      key: "poster",
      label: mediaLabel("poster"),
      section: playing,
      control: SECONDS,
      get: (m) => m.poster,
      command: MEDIA_SET,
    },
  ],
  actions: [MEDIA_TOGGLE, MEDIA_STOP],
});

export const audioEditing = defineElementEditing(audioView, {
  properties: [...mediaProperties()],
  actions: [MEDIA_TOGGLE, MEDIA_STOP],
});

// --- Commands ----------------------------------------------------------------------

export interface InsertMediaArgs {
  readonly kind: "video" | "audio";
  readonly asset: AssetId;
  readonly info: AssetInfo;
  readonly x?: number;
  readonly y?: number;
  readonly w?: number;
  readonly h?: number;
  readonly parent?: ElementId | null;
}

/** The box a video or a sound comes in with, in a view. */
export function mediaSize(
  kind: "video" | "audio",
  info: { readonly width?: number; readonly height?: number },
  view: Rect | undefined,
): Size {
  const side = view === undefined ? 600 : Math.min(view.w, view.h);
  if (kind === "audio") {
    const s = view === undefined ? 96 : side * AUDIO_FRACTION;
    return { w: s, h: s };
  }
  const ratio =
    info.width !== undefined &&
    info.height !== undefined &&
    info.width > 0 &&
    info.height > 0
      ? info.width / info.height
      : UNKNOWN_RATIO;
  if (view === undefined) {
    const w = info.width ?? 640;
    return { w, h: w / ratio };
  }
  const w = Math.min(view.w * FIT_FRACTION, view.h * FIT_FRACTION * ratio);
  return { w, h: w / ratio };
}

const insertMedia = defineCommand<InsertMediaArgs, ElementId>({
  name: "insert",
  label: mediaLabel("insert"),
  undoLabel: mediaLabel("insert.step"),
  quick: true,
  // Files come in through the importer, as a fragment that is pasted; this
  // is for other extensions' commands.
  internal: true,
  enabled: (_ctx, args) =>
    args !== undefined &&
    (args.kind === "video" || args.kind === "audio") &&
    typeof args.asset === "string" &&
    ASSET_ID_PATTERN.test(args.asset) &&
    typeof args.info === "object" &&
    args.info !== null,
  execute(ctx, args) {
    // The asset reference and its description are written by the same command.
    addAsset(ctx.doc, args.asset, args.info);
    const view = ctx.services.camera.viewport();
    const size =
      args.w !== undefined && args.h !== undefined
        ? { w: args.w, h: args.h }
        : mediaSize(args.kind, args.info, view);
    return insertElement(ctx, {
      type: args.kind === "video" ? VIDEO_TYPE : AUDIO_TYPE,
      parent: args.parent ?? null,
      x: args.x ?? view.x + view.w / 2 - size.w / 2,
      y: args.y ?? view.y + view.h / 2 - size.h / 2,
      size,
      name: args.info.name ?? "",
      data: { asset: args.asset },
    });
  },
});

function readFieldChange(args: unknown): FieldChange | undefined {
  if (args === null || typeof args !== "object") return undefined;
  const { ids, key, value } = args as Partial<FieldChange>;
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) return undefined;
  if (typeof key !== "string" || value === undefined) return undefined;
  return { ids, key, value: value as Json };
}

const isTime = (v: Json): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= 0;

/**
 * The data a field change writes for one element, or undefined when the
 * value cannot be written there (an end before the start), or null when it
 * is so already.
 */
function writesFor(
  model: MediaModel,
  key: string,
  value: Json,
): Readonly<Record<string, Json>> | null | undefined {
  const trim = (next: Trim): Readonly<Record<string, Json>> | null | undefined => {
    if (!isTrim(next)) return undefined;
    if (next.start === model.trim.start && next.end === model.trim.end) return null;
    return { trim: { start: next.start, end: next.end } };
  };
  switch (key) {
    case "play":
      if (!(PLAY_MODES as readonly Json[]).includes(value)) return undefined;
      return model.play === value ? null : { play: value };
    case "loop":
      if (typeof value !== "boolean") return undefined;
      return model.loop === value ? null : { loop: value };
    case "across":
      if (typeof value !== "boolean") return undefined;
      return model.across === value ? null : { across: value };
    case "volume":
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1)
        return undefined;
      return model.volume === value ? null : { volume: value };
    case "poster":
      if (!isTime(value)) return undefined;
      return model.poster === value ? null : { poster: value };
    case "trimStart":
      if (!isTime(value)) return undefined;
      return trim({ start: value, end: model.trim.end });
    case "trimEnd":
      if (!isTime(value)) return undefined;
      // 0 is the end of the file.
      return trim({ start: model.trim.start, end: value === 0 ? null : value });
    default:
      return undefined;
  }
}

/**
 * Sets how the videos and sounds play (`FieldChange`): when a presentation
 * starts them, repeating, the volume, the trim, the still picture. One undo
 * step. Refused when the value cannot be written to every one of them.
 */
const setMedia = defineCommand<unknown, void>({
  name: "set",
  label: mediaLabel("set"),
  undoLabel: mediaLabel("set.step"),
  // When to start is offered in quick mode.
  quick: true,
  enabled(ctx, args) {
    const change = readFieldChange(args);
    if (change === undefined || change.ids.length === 0) return false;
    const r = resolve(ctx);
    let any = false;
    for (const id of change.ids) {
      if (!editableMedia(ctx, r, id)) return false;
      const writes = writesFor(modelOf(ctx, id), change.key, change.value);
      if (writes === undefined) return false;
      if (writes !== null) any = true;
    }
    return any;
  },
  execute(ctx, args) {
    const change = readFieldChange(args)!;
    for (const id of change.ids) {
      const writes = writesFor(modelOf(ctx, id), change.key, change.value);
      if (writes) updateElementData(ctx, id, writes);
    }
  },
});

function readIds(args: unknown): readonly ElementId[] | undefined {
  if (args === null || typeof args !== "object") return undefined;
  const ids = (args as { ids?: unknown }).ids;
  return Array.isArray(ids) && ids.length > 0 && ids.every((id) => typeof id === "string")
    ? (ids as ElementId[])
    : undefined;
}

/** The videos and sounds among the selection, the command's own or the user's. */
function mediaIds(ctx: CommandContext, args: unknown): readonly ElementId[] {
  const ids = readIds(args) ?? ctx.services.selection.get();
  return ids.filter((id) => playableMedia(ctx, id));
}

/** Plays the selected videos and sounds, or pauses them if one of them plays. Writes nothing. */
const togglePlay = defineCommand<
  { readonly ids?: readonly ElementId[] } | undefined,
  void
>({
  name: "toggle-play",
  label: mediaLabel("toggle-play"),
  description: mediaLabel("toggle-play.description"),
  quick: true,
  enabled: (ctx, args) => mediaIds(ctx, args).length > 0,
  execute(ctx, args) {
    const ids = mediaIds(ctx, args);
    const media = ctx.services.media;
    const anyPlaying = ids.some((id) => media.state(id) === "playing");
    for (const id of ids) {
      if (anyPlaying) {
        if (media.state(id) === "playing") media.toggle(id);
      } else media.toggle(id);
    }
  },
});

/** Stops the selected videos and sounds, and shows their still pictures. Writes nothing. */
const stopMedia = defineCommand<
  { readonly ids?: readonly ElementId[] } | undefined,
  void
>({
  name: "stop",
  label: mediaLabel("stop"),
  description: mediaLabel("stop.description"),
  quick: true,
  enabled: (ctx, args) => mediaIds(ctx, args).length > 0,
  execute(ctx, args) {
    for (const id of mediaIds(ctx, args)) ctx.services.media.stop(id);
  },
});

// --- Import --------------------------------------------------------------------------

const mediaFiles: ImporterDefinition = {
  name: "files",
  label: mediaLabel("files"),
  quick: true,
  fileTypes: [
    {
      label: mediaLabel("file-type.mp4"),
      mediaTypes: ["video/mp4"],
      extensions: ["mp4", "m4v"],
    },
    {
      label: mediaLabel("file-type.webm"),
      mediaTypes: ["video/webm"],
      extensions: ["webm"],
    },
    {
      label: mediaLabel("file-type.mov"),
      mediaTypes: ["video/quicktime"],
      extensions: ["mov"],
    },
    {
      label: mediaLabel("file-type.ogv"),
      mediaTypes: ["video/ogg"],
      extensions: ["ogv"],
    },
    {
      label: mediaLabel("file-type.mp3"),
      mediaTypes: ["audio/mpeg"],
      extensions: ["mp3"],
    },
    {
      label: mediaLabel("file-type.m4a"),
      mediaTypes: ["audio/mp4", "audio/aac", "audio/x-m4a"],
      extensions: ["m4a", "aac"],
    },
    {
      label: mediaLabel("file-type.ogg"),
      mediaTypes: ["audio/ogg", "audio/opus", "audio/webm"],
      extensions: ["ogg", "oga", "opus", "weba"],
    },
    {
      label: mediaLabel("file-type.wav"),
      mediaTypes: ["audio/wav", "audio/x-wav", "audio/wave"],
      extensions: ["wav"],
    },
    {
      label: mediaLabel("file-type.flac"),
      mediaTypes: ["audio/flac"],
      extensions: ["flac"],
    },
  ],
  sniff: (head) => sniffMedia(head) !== null,
  async read(source, context) {
    context.progress(undefined);
    // The file is handed on unread: only its headers are read here
    // (docs/adr/0006-storage.md, section 4.4).
    const file = source.blob();
    const facts: MediaFacts | null = await readMediaFacts(file);
    throwIfCancelled(context.cancellation);
    if (facts === null)
      return {
        fragment: buildFragment([]),
        notices: [
          { message: mediaLabel("notice.not-media"), values: { name: source.name } },
        ],
      };
    // The host stores the bytes once (by their hash), tries whether this
    // machine plays the file, and makes a video's still picture.
    const put = await context.assets.put(file, {
      mediaType: facts.mediaType,
      name: source.name,
      ...(facts.width !== undefined && facts.height !== undefined
        ? { width: facts.width, height: facts.height }
        : {}),
    });
    throwIfCancelled(context.cancellation);
    context.progress(1);
    const { id, info } = put;
    const notices: Notice[] = [];
    if (put.media?.playable === false)
      notices.push({
        message: mediaLabel("notice.unplayable"),
        values: { name: source.name },
      });
    else if (!facts.everywhere)
      notices.push({
        message: mediaLabel("notice.not-everywhere"),
        values: { name: source.name, format: facts.format },
      });
    const size = mediaSize(facts.kind, info, context.view);
    const fragment = buildFragment(
      [
        {
          type: facts.kind === "video" ? VIDEO_TYPE : AUDIO_TYPE,
          view: facts.kind === "video" ? videoView : audioView,
          x: 0,
          y: 0,
          w: size.w,
          h: size.h,
          name: source.name,
          data: { asset: id },
        },
      ],
      { [id]: info },
    );
    return { fragment, notices };
  },
};

export const mediaExtension: EditExtension = defineEditExtension({
  view: mediaViewExtension,
  contributes: {
    elementTypes: [videoEditing, audioEditing],
    commands: [insertMedia, setMedia, togglePlay, stopMedia],
    importers: [mediaFiles],
  },
});
