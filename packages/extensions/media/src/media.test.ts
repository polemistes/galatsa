// SPDX-License-Identifier: GPL-3.0-or-later

// Videos and sounds (docs/adr/0064): the four standing tests for the new
// element types (a total reader, two users at once, a copy to share without
// what was removed; saving and opening is in packages/format), the commands
// that change how they play and the ones that play them, what is drawn in
// each state, and what the headers of real files say.

import { readFileSync } from "node:fs";
import type { AssetId, ElementId, ExtensionElement } from "@galatsa/core";
import {
  addAsset,
  addElement,
  createUndoManager,
  forkDoc,
  independentCopy,
  initDocument,
  deleteElements,
  syncDocs,
  toSnapshot,
} from "@galatsa/core/ydoc";
import type { MediaDrawRequest, MediaState } from "@galatsa/extension-api";
import {
  EditorHost,
  type CommandEnvironment,
  type MediaService,
} from "@galatsa/extension-api/editing";
import {
  createRecordingDrawContext,
  createTestServices,
} from "@galatsa/extension-api/testing";
import { basicsExtension } from "@galatsa/extension-basics";
import { createI18n, memoryLocaleStorage } from "@galatsa/i18n";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  AUDIO_TYPE,
  MEDIA_SET,
  MEDIA_STOP,
  MEDIA_TOGGLE,
  VIDEO_TYPE,
  audioView,
  mediaExtension,
  mediaFacts,
  mediaSize,
  readMedia,
  readMediaFacts,
  sniffMedia,
  videoView,
  type MediaModel,
} from "./index.ts";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const fixture = (name: string): Uint8Array =>
  new Uint8Array(readFileSync(new URL(`${name}.head`, FIXTURES)));

const ASSET = `sha256-${"a".repeat(64)}` as AssetId;
const OTHER = `sha256-${"b".repeat(64)}` as AssetId;

/** A media service that records what it was asked, with states set by the test. */
function fakeMedia() {
  const states = new Map<ElementId, MediaState>();
  const asked: string[] = [];
  const service: MediaService = {
    state: (id) => states.get(id),
    toggle: (id) => {
      asked.push(`toggle ${id}`);
      states.set(id, states.get(id) === "playing" ? "paused" : "playing");
    },
    stop: (id) => {
      asked.push(`stop ${id}`);
      states.set(id, "paused");
    },
    subscribe: () => () => {},
  };
  return { service, states, asked };
}

function setup(doc = new Y.Doc(), init = true) {
  if (init) initDocument(doc);
  const undo = createUndoManager(doc);
  const i18n = createI18n({ dev: false, locale: "en", storage: memoryLocaleStorage() });
  const host = new EditorHost({ i18n });
  const problems = host.load([basicsExtension, mediaExtension]);
  const media = fakeMedia();
  const services = {
    ...createTestServices(doc, { mode: "advanced" }),
    media: media.service,
  };
  const env = (): CommandEnvironment => ({ doc, undo, services });
  const run = (id: string, args?: unknown) => host.commands.execute(id, env(), args);
  const must = <R = unknown>(id: string, args?: unknown): R => {
    const outcome = host.commands.execute<R>(id, env(), args);
    if (!outcome.ok)
      throw new Error(`${id} failed: ${outcome.reason} ${String(outcome.error)}`);
    return outcome.value;
  };
  const element = (id: ElementId) => toSnapshot(doc).elements[id] as ExtensionElement;
  const model = (id: ElementId): MediaModel =>
    videoView.read(element(id).data, 1, () => {});
  const add = (type: string, data: Record<string, unknown> = {}): ElementId => {
    addAsset(doc, ASSET, {
      mediaType: "video/webm",
      byteLength: 1000,
      width: 320,
      height: 180,
    });
    const id = addElement(doc, {
      type,
      x: 0,
      y: 0,
      size: { w: 320, h: 180 },
      data: { asset: ASSET, ...data } as never,
    });
    undo.clear();
    return id;
  };
  return {
    doc,
    undo,
    host,
    problems,
    services,
    media,
    env,
    run,
    must,
    element,
    model,
    add,
  };
}

function random(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** Random JSON, with values near the right form. */
function junk(next: () => number, depth = 0): unknown {
  const pick = Math.floor(next() * (depth > 2 ? 5 : 9));
  switch (pick) {
    case 0:
      return null;
    case 1:
      return next() * 4 - 2;
    case 2:
      return [Infinity, NaN, -0, 1e300, 2 ** 60, "1", true, ASSET, "sha256-x"][
        Math.floor(next() * 9)
      ];
    case 3:
      return ["arrival", "click", "hover", "__proto__", ""][Math.floor(next() * 5)];
    case 4:
      return next() < 0.5;
    case 5:
      return Array.from({ length: Math.floor(next() * 4) }, () => junk(next, depth + 1));
    case 6:
      return { start: junk(next, depth + 1), end: junk(next, depth + 1) };
    case 7:
      return { start: next() * 10, end: next() < 0.3 ? null : next() * 10 };
    default:
      return { x: junk(next, depth + 1) };
  }
}

describe("a video's or a sound's data", () => {
  it("is read totally: any JSON gives a model and reports, never an error", () => {
    const next = random(7);
    let reported = 0;
    for (let i = 0; i < 3000; i++) {
      const data: Record<string, unknown> = {};
      for (const key of [
        "asset",
        "trim",
        "play",
        "loop",
        "across",
        "volume",
        "poster",
        "other",
      ])
        if (next() < 0.7) data[key] = junk(next);
      const reports: string[] = [];
      let model: MediaModel | undefined;
      expect(() => {
        model = readMedia(data as never, (path) => reports.push(path));
      }).not.toThrow();
      const m = model!;
      expect(m.trim.start >= 0 && Number.isFinite(m.trim.start)).toBe(true);
      expect(m.trim.end === null || m.trim.end > m.trim.start).toBe(true);
      expect(["arrival", "click"]).toContain(m.play);
      expect(typeof m.loop).toBe("boolean");
      expect(typeof m.across).toBe("boolean");
      expect(m.volume >= 0 && m.volume <= 1).toBe(true);
      expect(m.poster >= 0 && Number.isFinite(m.poster)).toBe(true);
      expect(m.asset === null || m.asset === ASSET).toBe(true);
      const box = { id: "x", w: 50 * next(), h: 40 };
      for (const view of [videoView, audioView]) {
        expect(() => view.draw(m, createRecordingDrawContext(), box)).not.toThrow();
        expect(() => view.hitTest!(m, { x: 10, y: 10 }, box, 1)).not.toThrow();
      }
      if (reports.length > 0) reported++;
      for (const r of reports)
        expect(["asset", "trim", "play", "loop", "across", "volume", "poster"]).toContain(
          r,
        );
    }
    expect(reported).toBeGreaterThan(1000);
    // Nothing set is the defaults, without a report.
    const empty = readMedia({}, () => expect.fail("reported"));
    expect(empty).toEqual({
      asset: null,
      trim: { start: 0, end: null },
      play: "arrival",
      loop: false,
      across: false,
      volume: 1,
      poster: 0,
    });
  });

  it("is lenient about what a later version may write: a new play mode, a volume out of range", () => {
    const reports: string[] = [];
    const model = readMedia({ play: "hover", volume: 3 }, (path) => reports.push(path));
    expect(reports).toEqual([]);
    expect(model.play).toBe("arrival");
    expect(model.volume).toBe(1);
    expect(readMedia({ volume: -1 }, () => {}).volume).toBe(0);
    // A background sound written by this version is read as one.
    expect(readMedia({ across: true }, () => expect.fail("reported")).across).toBe(true);
  });

  it("is merged without loss when two users change a video at once", () => {
    const a = setup();
    const id = a.add(VIDEO_TYPE);
    const b = setup(forkDoc(a.doc, 2), false);
    a.must(MEDIA_SET, { ids: [id], key: "play", value: "click" });
    b.must(MEDIA_SET, { ids: [id], key: "volume", value: 0.5 });
    b.must(MEDIA_SET, { ids: [id], key: "across", value: true });
    syncDocs(a.doc, b.doc);
    expect(toSnapshot(b.doc)).toEqual(toSnapshot(a.doc));
    expect(a.model(id)).toMatchObject({ play: "click", volume: 0.5, across: true });
    // The trim is one value: two users who set its two ends at once end
    // alike, with one of the two (docs/adr/0064, "Known limitations").
    a.must(MEDIA_SET, { ids: [id], key: "trimStart", value: 1 });
    b.must(MEDIA_SET, { ids: [id], key: "trimEnd", value: 5 });
    syncDocs(a.doc, b.doc);
    expect(toSnapshot(b.doc)).toEqual(toSnapshot(a.doc));
    const trim = a.model(id).trim;
    expect([
      JSON.stringify({ start: 1, end: null }),
      JSON.stringify({ start: 0, end: 5 }),
    ]).toContain(JSON.stringify(trim));
    // One removes the video the other changes: the copies end alike.
    deleteElements(a.doc, [id]);
    b.must(MEDIA_SET, { ids: [id], key: "loop", value: true });
    syncDocs(a.doc, b.doc);
    expect(toSnapshot(b.doc)).toEqual(toSnapshot(a.doc));
  });

  it("holds no removed video in a copy to share", () => {
    const t = setup();
    const id = t.add(VIDEO_TYPE, { poster: 1.2345678, across: true });
    expect(JSON.stringify(toSnapshot(t.doc))).toContain("2345678");
    deleteElements(t.doc, [id]);
    const copy = independentCopy(t.doc, { purge: true });
    const bytes = String.fromCharCode(...Y.encodeStateAsUpdate(copy));
    expect(bytes).not.toContain("2345678");
    expect(bytes).not.toContain(ASSET);
  });
});

describe("the command that sets how they play", () => {
  it("writes each value in one undo step, and only values of the right form", () => {
    const t = setup();
    const video = t.add(VIDEO_TYPE);
    const sound = t.add(AUDIO_TYPE);
    t.must(MEDIA_SET, { ids: [video, sound], key: "loop", value: true });
    expect(t.model(video).loop).toBe(true);
    expect(t.model(sound).loop).toBe(true);
    expect(t.undo.undoStack).toHaveLength(1);
    t.undo.undo();
    expect(t.model(video).loop).toBe(false);
    t.must(MEDIA_SET, { ids: [video], key: "trimStart", value: 2 });
    t.must(MEDIA_SET, { ids: [video], key: "trimEnd", value: 4.5 });
    expect(t.model(video).trim).toEqual({ start: 2, end: 4.5 });
    // 0 is the end of the file.
    t.must(MEDIA_SET, { ids: [video], key: "trimEnd", value: 0 });
    expect(t.model(video).trim).toEqual({ start: 2, end: null });
    t.must(MEDIA_SET, { ids: [video], key: "poster", value: 1.5 });
    expect(t.model(video).poster).toBe(1.5);
    for (const [key, value] of [
      ["play", "hover"],
      ["loop", 1],
      ["volume", 1.5],
      ["volume", NaN],
      ["poster", -1],
      ["trimStart", -1],
      ["trimEnd", 1],
      ["other", 1],
    ] as const)
      expect(t.run(MEDIA_SET, { ids: [video], key, value }).ok, `${key} ${value}`).toBe(
        false,
      );
    // A value it has already changes nothing.
    expect(t.run(MEDIA_SET, { ids: [video], key: "poster", value: 1.5 }).ok).toBe(false);
    // Only videos and sounds.
    const other = addElement(t.doc, { type: "x.y/z", x: 0, y: 0, size: { w: 1, h: 1 } });
    expect(t.run(MEDIA_SET, { ids: [other], key: "loop", value: true }).ok).toBe(false);
  });
});

describe("playing", () => {
  it("is asked of the screen for the selection, and writes nothing", () => {
    const t = setup();
    const a = t.add(VIDEO_TYPE);
    const b = t.add(AUDIO_TYPE);
    const before = Y.encodeStateVector(t.doc);
    t.services.selection.set([a, b]);
    t.must(MEDIA_TOGGLE);
    expect(t.media.asked).toEqual([`toggle ${a}`, `toggle ${b}`]);
    // One plays: pressed again, those that play are paused.
    t.media.states.set(b, "paused");
    t.must(MEDIA_TOGGLE);
    expect(t.media.asked.slice(2)).toEqual([`toggle ${a}`]);
    t.must(MEDIA_STOP, { ids: [b] });
    expect(t.media.asked.slice(3)).toEqual([`stop ${b}`]);
    expect(Y.encodeStateVector(t.doc)).toEqual(before);
    expect(t.undo.undoStack).toHaveLength(0);
    t.services.selection.set([]);
    expect(t.run(MEDIA_TOGGLE).ok).toBe(false);
  });
});

describe("drawing", () => {
  const model = (data: Record<string, unknown> = {}): MediaModel =>
    readMedia({ asset: ASSET, ...data } as never, () => {});
  const box = { id: "v", w: 320, h: 180 };
  /** A context whose screen plays media, in the state given. */
  const playing = (state: MediaState, picture: boolean) => {
    const ctx = createRecordingDrawContext({ t: (label) => String(label) });
    const asked: MediaDrawRequest[] = [];
    return {
      ctx: Object.assign(ctx, {
        drawMedia: (request: MediaDrawRequest) => {
          asked.push(request);
          return { state, picture };
        },
      }),
      asked,
    };
  };

  it("shows a video's still picture where media are not played (pictures, PDF, thumbnails)", () => {
    const ctx = createRecordingDrawContext();
    videoView.draw(model(), ctx, box);
    expect(ctx.calls.filter((c) => c.op === "image")).toHaveLength(1);
  });

  it("asks the screen to play it as its data says, and draws the play button while it does not play", () => {
    const paused = playing("paused", true);
    videoView.draw(
      model({
        trim: { start: 1, end: 2 },
        loop: true,
        volume: 0.25,
        poster: 1.5,
        play: "click",
      }),
      paused.ctx,
      box,
    );
    expect(paused.asked).toEqual([
      {
        kind: "video",
        asset: ASSET,
        start: 1,
        end: 2,
        loop: true,
        across: false,
        volume: 0.25,
        poster: 1.5,
        play: "click",
      },
    ]);
    // The picture of the moment was drawn: no still picture; a play button.
    expect(paused.ctx.calls.filter((c) => c.op === "image")).toHaveLength(0);
    expect(
      paused.ctx.calls.some(
        (c) => c.op === "fill" && c.path.some((p) => p.startsWith("arc")),
      ),
    ).toBe(true);
    const on = playing("playing", true);
    videoView.draw(model(), on.ctx, box);
    expect(
      on.ctx.calls.some(
        (c) => c.op === "fill" && c.path.some((p) => p.startsWith("arc")),
      ),
    ).toBe(false);
  });

  it("says when this machine cannot play it, or its file is missing, over the still picture", () => {
    for (const [state, text] of [
      ["unsupported", "state.unsupported"],
      ["missing", "state.missing"],
    ] as const) {
      const { ctx } = playing(state, false);
      videoView.draw(model(), ctx, box);
      expect(ctx.calls.filter((c) => c.op === "image")).toHaveLength(1);
      expect(
        ctx.calls.some((c) => c.op === "text" && c.text.includes(text)),
        state,
      ).toBe(true);
    }
  });

  it("draws a sound as a speaker, blue while it plays", () => {
    const quiet = playing("paused", false);
    audioView.draw(model(), quiet.ctx, { id: "a", w: 64, h: 64 });
    expect(quiet.asked[0]!.kind).toBe("audio");
    const loud = playing("playing", false);
    audioView.draw(model(), loud.ctx, { id: "a", w: 64, h: 64 });
    const colours = (ctx: typeof loud.ctx) =>
      ctx.calls.flatMap((c) => (c.op === "fill" ? [String(c.color)] : []));
    expect(colours(loud.ctx)).toContain("rgb(37 99 235)");
    expect(colours(quiet.ctx)).not.toContain("rgb(37 99 235)");
  });
});

describe("the headers of real files", () => {
  it("say what each file of the tests is", () => {
    expect(mediaFacts(fixture("clip.webm"))).toEqual({
      kind: "video",
      mediaType: "video/webm",
      width: 640,
      height: 360,
      format: "WebM (VP8)",
      everywhere: false,
    });
    expect(mediaFacts(fixture("clip.mp4"))).toEqual({
      kind: "video",
      mediaType: "video/mp4",
      width: 320,
      height: 180,
      format: "MP4 (H.264)",
      everywhere: true,
    });
    expect(mediaFacts(fixture("tone.mp3"))).toMatchObject({
      kind: "audio",
      mediaType: "audio/mpeg",
      everywhere: true,
    });
    expect(mediaFacts(fixture("tone.wav"))).toMatchObject({
      kind: "audio",
      mediaType: "audio/wav",
    });
    expect(mediaFacts(fixture("tone.ogg"))).toMatchObject({
      kind: "audio",
      mediaType: "audio/ogg",
      everywhere: false,
    });
  });

  it("know an MP4 with HEVC as one that may not play everywhere, and images in the same boxes as none", () => {
    const box = (type: string, ...content: Uint8Array[]): Uint8Array => {
      const size = 8 + content.reduce((n, c) => n + c.length, 0);
      const out = new Uint8Array(size);
      new DataView(out.buffer).setUint32(0, size);
      out.set(new TextEncoder().encode(type), 4);
      let at = 8;
      for (const c of content) {
        out.set(c, at);
        at += c.length;
      }
      return out;
    };
    const bytes = (n: number, fill: (v: DataView) => void = () => {}) => {
      const b = new Uint8Array(n);
      fill(new DataView(b.buffer));
      return b;
    };
    const tkhd = box(
      "tkhd",
      bytes(84, (v) => {
        v.setUint32(76, 1920 * 65536);
        v.setUint32(80, 1080 * 65536);
      }),
    );
    const hdlr = box(
      "hdlr",
      bytes(4),
      bytes(4),
      new TextEncoder().encode("vide"),
      bytes(12),
    );
    const stsd = box("stsd", bytes(8), bytes(4), new TextEncoder().encode("hvc1"));
    const file = new Uint8Array([
      ...box("ftyp", new TextEncoder().encode("isom"), bytes(4)),
      ...box(
        "moov",
        box("trak", tkhd, box("mdia", hdlr, box("minf", box("stbl", stsd)))),
      ),
    ]);
    expect(mediaFacts(file)).toMatchObject({
      kind: "video",
      width: 1920,
      height: 1080,
      format: "MP4 (HEVC (H.265))",
      everywhere: false,
    });
    expect(
      sniffMedia(box("ftyp", new TextEncoder().encode("avif"), bytes(4))),
    ).toBeNull();
    expect(mediaFacts(new TextEncoder().encode("not a media file at all"))).toBeNull();
  });

  it("never throw, whatever the bytes", () => {
    const next = random(3);
    const heads = [fixture("clip.mp4"), fixture("clip.webm"), fixture("tone.ogg")];
    for (let i = 0; i < 2000; i++) {
      const base = heads[i % heads.length]!.slice(0, Math.floor(next() * 2000));
      for (let k = 0; k < 20; k++)
        base[Math.floor(next() * base.length)] = Math.floor(next() * 256);
      expect(() => mediaFacts(base)).not.toThrow();
    }
  });
});

describe("the facts of a file given as a Blob", () => {
  /** A file that counts the bytes read from it. */
  class CountingBlob extends Blob {
    read = { bytes: 0 };
    override slice(start?: number, end?: number, type?: string): Blob {
      const piece = super.slice(start, end, type);
      this.read.bytes += piece.size;
      return piece;
    }
    override arrayBuffer(): Promise<ArrayBuffer> {
      throw new Error("read whole");
    }
  }

  it("are those of its bytes, for each file of the tests", async () => {
    for (const name of ["clip.webm", "clip.mp4", "tone.mp3", "tone.wav", "tone.ogg"]) {
      const bytes = fixture(name) as Uint8Array<ArrayBuffer>;
      expect(await readMediaFacts(new CountingBlob([bytes]))).toEqual(mediaFacts(bytes));
    }
    expect(await readMediaFacts(new Blob(["not a media file at all"]))).toBeNull();
  });

  it("come from the index of an MP4 that has it at the end, reading only headers", async () => {
    const head = fixture("clip.mp4");
    // The fixture is the start of the file: "ftyp" (32 bytes), then "moov",
    // cut where the fixture ends, which the reading takes as it is.
    expect(new TextDecoder().decode(head.subarray(36, 40))).toBe("moov");
    const ftyp = head.subarray(0, 32);
    const moov = head.subarray(32);
    // 40 MB of picture data before the index, in a box with a 64-bit size.
    const data = 40_000_000;
    const mdat = new Uint8Array(16);
    const view = new DataView(mdat.buffer);
    view.setUint32(0, 1);
    mdat.set(new TextEncoder().encode("mdat"), 4);
    view.setUint32(12, data + 16);
    const file = new CountingBlob([
      ftyp as Uint8Array<ArrayBuffer>,
      mdat,
      new Uint8Array(data),
      moov as Uint8Array<ArrayBuffer>,
    ]);
    expect(await readMediaFacts(file)).toEqual(mediaFacts(head));
    expect(file.read.bytes).toBeLessThan(5 * 1024 * 1024);
  });

  it("never throw, whatever the bytes", async () => {
    const next = random(5);
    const heads = [fixture("clip.mp4"), fixture("clip.webm"), fixture("tone.ogg")];
    for (let i = 0; i < 300; i++) {
      const base = heads[i % heads.length]!.slice(0, Math.floor(next() * 2000));
      for (let k = 0; k < 20; k++)
        base[Math.floor(next() * base.length)] = Math.floor(next() * 256);
      await expect(readMediaFacts(new Blob([base]))).resolves.not.toThrow();
    }
  });
});

describe("the box a file comes in with", () => {
  it("is half the view for a video, in its proportions, and a small square for a sound", () => {
    const view = { x: 0, y: 0, w: 1600, h: 900 };
    expect(mediaSize("video", { width: 1920, height: 1080 }, view)).toEqual({
      w: 800,
      h: 450,
    });
    const tall = mediaSize("video", { width: 1080, height: 1920 }, view);
    expect(tall.h).toBeCloseTo(450);
    expect(mediaSize("audio", {}, view)).toEqual({ w: 108, h: 108 });
    expect(OTHER).not.toBe(ASSET);
  });
});
