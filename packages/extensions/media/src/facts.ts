// SPDX-License-Identifier: GPL-3.0-or-later

// What a video or sound file is, from its bytes alone (docs/adr/0064): its
// container, whether it holds a picture, the picture's size and the codec,
// so that the importer can make the element the right shape and say when a
// file may not play on every machine. Headers only: nothing is decoded, and
// a file is never read past its index (the MP4 "moov" box, the WebM tracks).
// A file that does not read as one of these is no media file.

/** What a file is. */
export interface MediaFacts {
  readonly kind: "video" | "audio";
  readonly mediaType: string;
  /** The picture's size in pixels, where the header gives it. */
  readonly width?: number;
  readonly height?: number;
  /** The format as people know it: "MP4 (H.264)", "WebM (VP9)", "MP3". */
  readonly format: string;
  /**
   * Whether it plays on almost every machine: MP4 with H.264 (and AAC),
   * MP3, AAC, WAV and FLAC sound (docs/adr/0064, "Formats").
   */
  readonly everywhere: boolean;
}

const ascii = (b: Uint8Array, at: number, n: number): string => {
  let s = "";
  for (let i = 0; i < n && at + i < b.length; i++) s += String.fromCharCode(b[at + i]!);
  return s;
};

const u32 = (b: Uint8Array, at: number): number =>
  at + 4 <= b.length
    ? ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0
    : 0;

/** The container a file's first bytes say it is in, or null. */
export function sniffMedia(head: Uint8Array): {
  readonly container:
    "mp4" | "mov" | "m4a" | "webm" | "ogg" | "mp3" | "aac" | "wav" | "flac";
} | null {
  if (ascii(head, 4, 4) === "ftyp") {
    const brand = ascii(head, 8, 4);
    if (brand === "qt  ") return { container: "mov" };
    if (brand === "M4A " || brand === "M4B ") return { container: "m4a" };
    // Image formats in the same boxes (HEIF, AVIF) are not media.
    if (/^(heic|heix|hevc|mif1|msf1|avif|avis)$/.test(brand)) return null;
    return { container: "mp4" };
  }
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3)
    return { container: "webm" };
  if (ascii(head, 0, 4) === "OggS") return { container: "ogg" };
  if (ascii(head, 0, 4) === "RIFF" && ascii(head, 8, 4) === "WAVE")
    return { container: "wav" };
  if (ascii(head, 0, 4) === "fLaC") return { container: "flac" };
  if (ascii(head, 0, 3) === "ID3") return { container: "mp3" };
  if (head[0] === 0xff && head.length > 1 && (head[1]! & 0xe0) === 0xe0) {
    // A frame header: layer bits 00 are AAC (ADTS), the others MPEG audio.
    const layer = (head[1]! >> 1) & 0x03;
    const version = (head[1]! >> 3) & 0x03;
    if (layer === 0 && (head[1]! & 0xf6) === 0xf0) return { container: "aac" };
    if (layer !== 0 && version !== 1) return { container: "mp3" };
  }
  return null;
}

// --- MP4 and QuickTime ----------------------------------------------------------

/** Boxes holding other boxes on the way to the tracks' facts. */
const CONTAINERS = new Set(["moov", "trak", "mdia", "minf", "stbl"]);

interface Track {
  handler?: string;
  codec?: string;
  width?: number;
  height?: number;
}

/** Walks the boxes in [from, to), calling `visit` with each box's type and content range. */
function boxes(
  b: Uint8Array,
  from: number,
  to: number,
  visit: (type: string, start: number, end: number) => void,
): void {
  let at = from;
  for (let n = 0; at + 8 <= to && n < 100_000; n++) {
    let size = u32(b, at);
    const type = ascii(b, at + 4, 4);
    let header = 8;
    if (size === 1) {
      // A 64-bit size: past 4 GiB only for "mdat", which is passed over.
      const high = u32(b, at + 8);
      const low = u32(b, at + 12);
      size = high * 2 ** 32 + low;
      header = 16;
    } else if (size === 0) size = to - at;
    if (size < header) return;
    const end = Math.min(to, at + size);
    visit(type, at + header, end);
    at += size;
  }
}

function mp4Tracks(b: Uint8Array): Track[] {
  const tracks: Track[] = [];
  let track: Track | null = null;
  const walk = (from: number, to: number, depth: number): void =>
    boxes(b, from, to, (type, start, end) => {
      if (type === "trak") {
        track = {};
        tracks.push(track);
        walk(start, end, depth + 1);
        track = null;
      } else if (CONTAINERS.has(type) && depth < 8) walk(start, end, depth + 1);
      else if (track !== null && type === "tkhd") {
        const version = b[start] ?? 0;
        const at = start + (version === 1 ? 88 : 76);
        const w = u32(b, at) / 65536;
        const h = u32(b, at + 4) / 65536;
        if (w > 0 && h > 0) {
          track.width = Math.round(w);
          track.height = Math.round(h);
        }
      } else if (track !== null && type === "hdlr")
        track.handler = ascii(b, start + 8, 4);
      else if (track !== null && type === "stsd") track.codec = ascii(b, start + 12, 4);
    });
  walk(0, b.length, 0);
  return tracks;
}

const VIDEO_CODECS: Readonly<Record<string, string>> = {
  avc1: "H.264",
  avc3: "H.264",
  hvc1: "HEVC (H.265)",
  hev1: "HEVC (H.265)",
  av01: "AV1",
  vp09: "VP9",
  vp08: "VP8",
  mp4v: "MPEG-4",
  apcn: "ProRes",
  apch: "ProRes",
  apcs: "ProRes",
  apco: "ProRes",
  ap4h: "ProRes",
};

function mp4Facts(b: Uint8Array, container: "mp4" | "mov" | "m4a"): MediaFacts {
  const tracks = mp4Tracks(b);
  const video = tracks.find((t) => t.handler === "vide" && t.width !== undefined);
  const sound = tracks.find((t) => t.handler === "soun");
  const soundOk =
    sound === undefined || sound.codec === "mp4a" || sound.codec === undefined;
  if (video === undefined || container === "m4a") {
    return {
      kind: "audio",
      mediaType: "audio/mp4",
      format:
        sound?.codec === "mp4a" || sound === undefined ? "AAC" : (sound.codec ?? "MP4"),
      everywhere: soundOk,
    };
  }
  const codec = VIDEO_CODECS[video.codec ?? ""] ?? video.codec ?? "?";
  const h264 = codec === "H.264";
  const name = container === "mov" ? "QuickTime" : "MP4";
  return {
    kind: "video",
    mediaType: container === "mov" ? "video/quicktime" : "video/mp4",
    width: video.width!,
    height: video.height!,
    format: `${name} (${codec})`,
    everywhere: h264 && soundOk && container === "mp4",
  };
}

// --- WebM and Matroska ------------------------------------------------------------

/** An EBML variable-length number at `at`: its value (marker kept for ids) and length. */
function vint(
  b: Uint8Array,
  at: number,
  keepMarker: boolean,
): { value: number; length: number; unknown: boolean } | null {
  const first = b[at];
  if (first === undefined || first === 0) return null;
  let length = 1;
  while (length <= 8 && (first & (0x80 >> (length - 1))) === 0) length++;
  if (length > 8 || at + length > b.length) return null;
  let value = keepMarker ? first : first & (0xff >> length);
  let ones = value === 0xff >> length;
  for (let i = 1; i < length; i++) {
    const byte = b[at + i]!;
    value = value * 256 + byte;
    if (byte !== 0xff) ones = false;
  }
  return { value, length, unknown: !keepMarker && ones };
}

const SEGMENT = 0x18538067;
const TRACKS = 0x1654ae6b;
const TRACK_ENTRY = 0xae;
const TRACK_TYPE = 0x83;
const CODEC_ID = 0x86;
const VIDEO = 0xe0;
const PIXEL_WIDTH = 0xb0;
const PIXEL_HEIGHT = 0xba;
const DOC_TYPE = 0x4282;
const EBML = 0x1a45dfa3;

function ebml(
  b: Uint8Array,
  from: number,
  to: number,
  visit: (id: number, start: number, end: number) => boolean | void,
): void {
  let at = from;
  for (let n = 0; at < to && n < 100_000; n++) {
    const id = vint(b, at, true);
    if (id === null) return;
    const size = vint(b, at + id.length, false);
    if (size === null) return;
    const start = at + id.length + size.length;
    const end = size.unknown ? to : Math.min(to, start + size.value);
    if (visit(id.value, start, end) === true) return;
    if (size.unknown) return;
    at = end;
  }
}

const uint = (b: Uint8Array, start: number, end: number): number => {
  let v = 0;
  for (let i = start; i < end && i < start + 8; i++) v = v * 256 + b[i]!;
  return v;
};

function webmFacts(b: Uint8Array): MediaFacts | null {
  let docType = "";
  const tracks: { type?: number; codec?: string; width?: number; height?: number }[] = [];
  ebml(b, 0, b.length, (id, start, end) => {
    if (id === EBML)
      ebml(b, start, end, (inner, s, e) => {
        if (inner === DOC_TYPE) docType = ascii(b, s, e - s).replace(/\0+$/, "");
      });
    else if (id === SEGMENT)
      ebml(b, start, end, (inner, s, e) => {
        if (inner !== TRACKS) return;
        ebml(b, s, e, (entry, es, ee) => {
          if (entry !== TRACK_ENTRY) return;
          const track: (typeof tracks)[number] = {};
          tracks.push(track);
          ebml(b, es, ee, (field, fs, fe) => {
            if (field === TRACK_TYPE) track.type = uint(b, fs, fe);
            else if (field === CODEC_ID) track.codec = ascii(b, fs, fe - fs);
            else if (field === VIDEO)
              ebml(b, fs, fe, (v, vs, ve) => {
                if (v === PIXEL_WIDTH) track.width = uint(b, vs, ve);
                else if (v === PIXEL_HEIGHT) track.height = uint(b, vs, ve);
              });
          });
        });
        return true;
      });
    return id === SEGMENT;
  });
  if (docType !== "webm" && docType !== "matroska") return null;
  const name = docType === "webm" ? "WebM" : "Matroska";
  const video = tracks.find((t) => t.type === 1 && (t.width ?? 0) > 0);
  if (video === undefined)
    return {
      kind: "audio",
      mediaType: docType === "webm" ? "audio/webm" : "audio/x-matroska",
      format: name,
      everywhere: false,
    };
  const codec = (video.codec ?? "").replace(/^V_/, "").replace("MPEG4/ISO/AVC", "H.264");
  return {
    kind: "video",
    mediaType: docType === "webm" ? "video/webm" : "video/x-matroska",
    width: video.width!,
    height: video.height!,
    format: codec === "" ? name : `${name} (${codec})`,
    everywhere: false,
  };
}

// --- The rest -----------------------------------------------------------------------

function oggFacts(b: Uint8Array): MediaFacts {
  // The first page names the first stream's codec: a Theora header is video.
  const head = ascii(b, 0, Math.min(b.length, 512));
  if (head.includes("\x80theora")) {
    const at = head.indexOf("\x80theora");
    // Theora's identification header: the picture's size in 24-bit fields.
    const w = ((b[at + 14]! << 16) | (b[at + 15]! << 8) | b[at + 16]!) >>> 0;
    const h = ((b[at + 17]! << 16) | (b[at + 18]! << 8) | b[at + 19]!) >>> 0;
    return {
      kind: "video",
      mediaType: "video/ogg",
      ...(w > 0 && h > 0 ? { width: w, height: h } : {}),
      format: "Ogg (Theora)",
      everywhere: false,
    };
  }
  return { kind: "audio", mediaType: "audio/ogg", format: "Ogg", everywhere: false };
}

/**
 * What a video or sound file is, or null when it is none this version
 * knows. Never throws: a damaged header gives what could be read.
 */
export function mediaFacts(bytes: Uint8Array): MediaFacts | null {
  try {
    const sniffed = sniffMedia(bytes.subarray(0, 4096));
    if (sniffed === null) return null;
    switch (sniffed.container) {
      case "mp4":
      case "mov":
      case "m4a":
        return mp4Facts(bytes, sniffed.container);
      case "webm":
        return webmFacts(bytes);
      case "ogg":
        return oggFacts(bytes);
      case "mp3":
        return {
          kind: "audio",
          mediaType: "audio/mpeg",
          format: "MP3",
          everywhere: true,
        };
      case "aac":
        return { kind: "audio", mediaType: "audio/aac", format: "AAC", everywhere: true };
      case "wav":
        return { kind: "audio", mediaType: "audio/wav", format: "WAV", everywhere: true };
      case "flac":
        return {
          kind: "audio",
          mediaType: "audio/flac",
          format: "FLAC",
          everywhere: true,
        };
    }
  } catch {
    return null;
  }
}

/**
 * How much of a file's start is read for its facts (4 MiB): WebM and
 * Matroska put their tracks before the clusters, within the first few
 * kilobytes in the files tried; Ogg's first page is at the start.
 */
export const HEAD_BYTES = 4 * 1024 * 1024;
/** The largest MP4 index ("moov" box) read (64 MiB; a long film's is a few). */
export const MAX_INDEX_BYTES = 64 * 1024 * 1024;

async function part(file: Blob, start: number, end: number): Promise<Uint8Array> {
  return new Uint8Array(await file.slice(start, end).arrayBuffer());
}

/**
 * The facts of a file given as a Blob, reading only its headers: the start
 * of the file, and for MP4 and QuickTime the box headers on the way to the
 * index ("moov", which may be at the end) and the index itself. A file of
 * any size is never read whole. Never throws for what the file holds.
 */
export async function readMediaFacts(file: Blob): Promise<MediaFacts | null> {
  const head = await part(file, 0, Math.min(file.size, HEAD_BYTES));
  const sniffed = sniffMedia(head.subarray(0, 4096));
  if (sniffed === null) return null;
  if (
    sniffed.container !== "mp4" &&
    sniffed.container !== "mov" &&
    sniffed.container !== "m4a"
  )
    return mediaFacts(head);
  // The top-level boxes, by their headers, to the index.
  let at = 0;
  for (let n = 0; at + 8 <= file.size && n < 100_000; n++) {
    const header = await part(file, at, Math.min(file.size, at + 16));
    let size = u32(header, 0);
    const type = ascii(header, 4, 4);
    let length = 8;
    if (size === 1) {
      size = u32(header, 8) * 2 ** 32 + u32(header, 12);
      length = 16;
    } else if (size === 0) size = file.size - at;
    if (size < length) break;
    if (type === "moov") {
      if (size > MAX_INDEX_BYTES) break;
      // The box alone, as a file holding only it: its tracks are what count.
      const index = await part(file, at, Math.min(file.size, at + size));
      try {
        return mp4Facts(index, sniffed.container);
      } catch {
        return null;
      }
    }
    at += size;
  }
  // No index found: what the start gives.
  return mediaFacts(head);
}
