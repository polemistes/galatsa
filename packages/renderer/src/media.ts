// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// Videos and sounds on the screen (docs/adr/0064-video-and-sound.md). Each
// element that is drawn gets a media element of the browser's own, made the
// first time it is drawn: a <video> whose picture of the moment the renderer
// draws into the canvas (so order, clipping in frames, zoom and rotation work
// as for everything else), or an <audio>. A <video> is in the page unseen,
// one pixel (WebKitGTK draws pictures only from one laid out there). While a
// video plays, the screen is drawn again at each new picture
// (requestVideoFrameCallback where there is one, otherwise each animation
// frame).
//
// The files come as Blob URLs, or as addresses they play from (the app plays
// from the disk, docs/adr/0068), one per asset however many elements play it
// (`MediaUrls`, which an editor shares with the presentation it starts).
// Media elements not drawn for a while and not playing are let go of, so a
// presentation with many videos does not hold them all.

import { mediaRefused } from "./media-engine.ts";
import { addressOpened, addressesOpen } from "./media-address.ts";
import { placeUnseen } from "./media-element.ts";
import type { MediaDrawRequest, MediaState } from "@galatsa/extension-api";

/**
 * An address a media asset plays from, kept by whoever gave it until
 * `release` (the app plays from the disk, docs/adr/0068).
 */
export interface MediaAddress {
  readonly url: string;
  /**
   * False: loaded without asking for CORS, where the address cannot answer
   * it (a file beside a page opened from disk, docs/adr/0035). A canvas the
   * video is drawn into may then not be read back. Default true.
   */
  readonly cors?: boolean;
  release(): void;
}

/**
 * Where a media asset comes from: a Blob of it (given its media type), an
 * address it plays from, or undefined when it is missing. With `address`
 * false, an address did not play here: a Blob, if there is one.
 */
export type MediaSource = (
  asset: string,
  options: { readonly address: boolean },
) => Promise<Blob | MediaAddress | undefined>;

interface UrlEntry {
  refs: number;
  url: Promise<string | undefined>;
  /** A Blob URL made here, revoked when let go of. */
  made: string | undefined;
  /** An address given, released when let go of. */
  address: MediaAddress | undefined;
}

/**
 * URLs of media assets, one per asset, kept while something uses it: a
 * Blob URL made once from the Blob the source gives, or the address it
 * gives.
 */
export class MediaUrls {
  readonly #source: MediaSource;
  readonly #urls = new Map<string, UrlEntry>();
  /** Assets whose address did not play here: Blobs from now on. */
  readonly #noAddress = new Set<string>();
  /** The addresses that did not play here. */
  readonly #refused = new Set<string>();

  constructor(source: MediaSource) {
    this.#source = source;
  }

  /** A URL for the asset's file, or undefined when it is missing. Release it after. */
  acquire(asset: string): Promise<string | undefined> {
    let entry = this.#urls.get(asset);
    if (entry === undefined) {
      const made: UrlEntry = {
        refs: 0,
        made: undefined,
        address: undefined,
        url: Promise.resolve(undefined),
      };
      made.url = this.#source(asset, { address: !this.#noAddress.has(asset) })
        .then((content) => {
          if (content === undefined) return undefined;
          const address = "url" in content ? content : undefined;
          // Released before it came: nothing keeps it.
          if (this.#urls.get(asset) !== made) {
            address?.release();
            return undefined;
          }
          if (address !== undefined) {
            made.address = address;
            return address.url;
          }
          made.made = URL.createObjectURL(content as Blob);
          return made.made;
        })
        .catch(() => undefined);
      entry = made;
      this.#urls.set(asset, entry);
    }
    entry.refs++;
    return entry.url;
  }

  /** False where the asset plays from an address that is loaded without CORS (`MediaAddress.cors`). */
  cors(asset: string): boolean {
    return this.#urls.get(asset)?.address?.cors !== false;
  }

  release(asset: string): void {
    const entry = this.#urls.get(asset);
    if (entry === undefined) return;
    entry.refs--;
    if (entry.refs > 0) return;
    this.#urls.delete(asset);
    letGo(entry);
  }

  /**
   * The address `url` of the asset did not open here (an engine that
   * refuses it): true if it was one, and the asset now plays from a Blob.
   * Those who hold it keep their hold; the caller lets go of its media
   * element and acquires the asset again.
   */
  fallBack(asset: string, url: string): boolean {
    if (this.#refused.has(url)) return true;
    // The engine opens addresses: this file is one it does not play.
    if (addressesOpen()) return false;
    const entry = this.#urls.get(asset);
    const address = entry?.address;
    if (entry === undefined || address?.url !== url) return false;
    this.#refused.add(url);
    this.#noAddress.add(asset);
    entry.address = undefined;
    address.release();
    entry.url = this.#source(asset, { address: false })
      .then((content) => {
        if (content === undefined || "url" in content) {
          if (content !== undefined) content.release();
          return undefined;
        }
        if (this.#urls.get(asset) !== entry) return undefined;
        entry.made = URL.createObjectURL(content);
        return entry.made;
      })
      .catch(() => undefined);
    return true;
  }

  /** Forgets an asset whose file arrived or changed: the next acquire reads it again. */
  forget(asset: string): void {
    const entry = this.#urls.get(asset);
    if (entry === undefined) return;
    this.#urls.delete(asset);
    letGo(entry);
  }

  dispose(): void {
    for (const entry of this.#urls.values()) letGo(entry);
    this.#urls.clear();
  }
}

/** Revokes the Blob URL made, or releases the address given. */
function letGo(entry: UrlEntry): void {
  if (entry.made !== undefined) URL.revokeObjectURL(entry.made);
  entry.made = undefined;
  entry.address?.release();
  entry.address = undefined;
}

/** What the renderer draws for one media element in a frame. */
export interface MediaFrame {
  readonly state: MediaState;
  /** The video's picture of the moment, when there is one to draw. */
  readonly image: CanvasImageSource | null;
  readonly width: number;
  readonly height: number;
}

/** What the renderer needs of the media on screen. */
export interface MediaFrames {
  beginFrame(): void;
  /** The element `owner` is drawn in this frame, as `request` says. */
  frame(owner: string, request: MediaDrawRequest): MediaFrame;
  endFrame(): void;
}

export interface MediaPlayersOptions {
  /** The files; a source or URLs shared with another player. */
  readonly urls: MediaUrls;
  /** A picture changed (a new video frame, a state): draw the screen again. */
  readonly onChange: () => void;
  /** Where the media elements are made; default the page's document. */
  readonly document?: Document;
  /** Media not drawn for this long and not playing are let go of. Default 10 s. */
  readonly keepMs?: number;
  /** Milliseconds from any fixed start; default the platform's clock. */
  readonly now?: () => number;
  /** Called when the state of an element changes (the player's controls). */
  readonly onState?: (owner: string, state: MediaState) => void;
}

/** What the browser's video element offers beyond the DOM's types. */
interface FrameCallbacks {
  requestVideoFrameCallback?(callback: () => void): number;
  cancelVideoFrameCallback?(handle: number): void;
}

/** Seconds a time may be off and count as there (a seek lands on a frame). */
const NEAR_S = 0.05;

class Player {
  readonly owner: string;
  request: MediaDrawRequest;
  state: MediaState = "loading";
  element: HTMLMediaElement | null = null;
  /** The asset whose URL this holds (released when let go of). */
  held: string | null = null;
  lastDrawn = 0;
  /** Paused part way: playing goes on from there. */
  partWay = false;
  /** A play asked for before the file was ready. */
  wantPlay = false;
  /** The playing loop's handles. */
  frameHandle = 0;
  animationHandle = 0;
  /** Bumped when the element is let go of, so late callbacks do nothing. */
  generation = 0;

  constructor(owner: string, request: MediaDrawRequest) {
    this.owner = owner;
    this.request = request;
  }
}

function sameRequest(a: MediaDrawRequest, b: MediaDrawRequest): boolean {
  return (
    a.kind === b.kind &&
    a.asset === b.asset &&
    a.start === b.start &&
    a.end === b.end &&
    a.loop === b.loop &&
    a.volume === b.volume &&
    a.poster === b.poster &&
    a.play === b.play
  );
}

const clampVolume = (v: number): number =>
  Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1;

/**
 * The media of one screen: an editor's canvas, or a presentation. The
 * renderer asks for each media element it draws (`frame`); the editor and
 * the player start and stop them.
 */
export class MediaPlayers implements MediaFrames {
  readonly #options: MediaPlayersOptions;
  readonly #players = new Map<string, Player>();
  #drawing = new Set<string>();
  #drawn: ReadonlySet<string> = new Set();
  #disposed = false;
  readonly #now: () => number;

  constructor(options: MediaPlayersOptions) {
    this.#options = options;
    this.#now = options.now ?? (() => performance.now());
  }

  /** The elements drawn in the last frame on screen. */
  get drawn(): ReadonlySet<string> {
    return this.#drawn;
  }

  /** The elements known (drawn lately or playing). */
  get known(): readonly string[] {
    return [...this.#players.keys()];
  }

  beginFrame(): void {
    this.#drawing = new Set();
  }

  frame(owner: string, request: MediaDrawRequest): MediaFrame {
    this.#drawing.add(owner);
    let player = this.#players.get(owner);
    if (player === undefined) {
      player = new Player(owner, request);
      this.#players.set(owner, player);
      this.#load(player);
    } else if (!sameRequest(player.request, request)) this.#change(player, request);
    player.lastDrawn = this.#now();
    const el = player.element;
    if (
      request.kind === "video" &&
      el instanceof HTMLVideoElement &&
      el.readyState >= 2 &&
      el.videoWidth > 0 &&
      el.videoHeight > 0
    )
      return {
        state: player.state,
        image: el,
        width: el.videoWidth,
        height: el.videoHeight,
      };
    return { state: player.state, image: null, width: 0, height: 0 };
  }

  endFrame(): void {
    this.#drawn = this.#drawing;
    const now = this.#now();
    const keep = this.#options.keepMs ?? 10_000;
    for (const player of [...this.#players.values()])
      if (
        !this.#drawn.has(player.owner) &&
        player.state !== "playing" &&
        now - player.lastDrawn > keep
      )
        this.#letGo(player);
  }

  /** The state of an element's media, or undefined when it has not been drawn. */
  state(owner: string): MediaState | undefined {
    return this.#players.get(owner)?.state;
  }

  /** How it is to be played, as last drawn. */
  request(owner: string): MediaDrawRequest | undefined {
    return this.#players.get(owner)?.request;
  }

  /** Where it is, in seconds of the file, and how long the file is. */
  time(owner: string): { readonly at: number; readonly duration: number } | undefined {
    const el = this.#players.get(owner)?.element;
    if (!el) return undefined;
    return {
      at: el.currentTime,
      duration: Number.isFinite(el.duration) ? el.duration : 0,
    };
  }

  /** The browser's media element of an element, while it has one (for diagnosis and tests). */
  elementOf(owner: string): HTMLMediaElement | null {
    return this.#players.get(owner)?.element ?? null;
  }

  /** Plays it from where it is (from its start when it is at the still picture or the end). */
  play(owner: string): void {
    const player = this.#players.get(owner);
    if (player === undefined) return;
    if (player.state === "unsupported" || player.state === "missing") return;
    const el = player.element;
    if (el === null || player.state === "loading") {
      player.wantPlay = true;
      return;
    }
    const { start, end } = this.#span(player, el);
    // From the start unless it was paused part way.
    if (
      !player.partWay ||
      el.currentTime < start - NEAR_S ||
      el.currentTime >= end - NEAR_S ||
      el.ended
    )
      el.currentTime = start;
    player.partWay = false;
    player.wantPlay = false;
    el.volume = clampVolume(player.request.volume);
    const generation = player.generation;
    let started: Promise<void> | undefined;
    try {
      started = el.play();
    } catch {
      started = Promise.reject(new Error("play"));
    }
    this.#setState(player, "playing");
    this.#loop(player);
    void Promise.resolve(started).catch((error: unknown) => {
      if (player.generation !== generation || player.element !== el) return;
      // The browser wants a press of the user's first.
      const blocked =
        error !== null &&
        typeof error === "object" &&
        (error as { name?: unknown }).name === "NotAllowedError";
      this.#stopLoop(player);
      if (blocked) this.#setState(player, "blocked");
      else if (player.state === "playing") this.#setState(player, "paused");
    });
  }

  /** Pauses it where it is. */
  pause(owner: string): void {
    const player = this.#players.get(owner);
    if (player === undefined) return;
    player.wantPlay = false;
    const el = player.element;
    if (player.state === "playing") player.partWay = true;
    if (el !== null && !el.paused) el.pause();
    this.#stopLoop(player);
    if (player.state === "playing" || player.state === "blocked")
      this.#setState(player, "paused");
  }

  /** Plays it if it does not play, pauses it if it does. */
  toggle(owner: string): void {
    const state = this.#players.get(owner)?.state;
    if (state === "playing") this.pause(owner);
    else this.play(owner);
  }

  /** Stops it and shows its still picture again. */
  stop(owner: string): void {
    const player = this.#players.get(owner);
    if (player === undefined) return;
    this.pause(owner);
    const el = player.element;
    if (el !== null && player.state !== "loading") this.#seekPoster(player, el);
  }

  /** Stops every one. */
  stopAll(): void {
    for (const owner of this.#players.keys()) this.stop(owner);
  }

  /** The asset's file arrived or changed: elements that play it open it again. */
  assetChanged(asset: string): void {
    this.#options.urls.forget(asset);
    for (const player of this.#players.values())
      if (player.request.asset === asset) {
        this.#letGo(player);
      }
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    for (const player of [...this.#players.values()]) this.#letGo(player);
  }

  // ---------------------------------------------------------------------------

  #setState(player: Player, state: MediaState): void {
    if (player.state === state) return;
    player.state = state;
    this.#options.onState?.(player.owner, state);
    this.#options.onChange();
  }

  /** The part of the file played: the trim, within the file. */
  #span(player: Player, el: HTMLMediaElement): { start: number; end: number } {
    const duration =
      Number.isFinite(el.duration) && el.duration > 0 ? el.duration : Infinity;
    const start = Math.min(Math.max(0, player.request.start), duration);
    const end =
      player.request.end === null
        ? duration
        : Math.min(Math.max(start, player.request.end), duration);
    return { start, end: end > start ? end : duration };
  }

  #seekPoster(player: Player, el: HTMLMediaElement): void {
    player.partWay = false;
    const duration = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
    const at = Math.min(
      Math.max(0, player.request.poster),
      Math.max(0, duration - 0.001),
    );
    if (Math.abs(el.currentTime - at) > NEAR_S / 5) el.currentTime = at;
  }

  #change(player: Player, request: MediaDrawRequest): void {
    const before = player.request;
    player.request = request;
    if (before.asset !== request.asset || before.kind !== request.kind) {
      const playing = player.state === "playing";
      this.#letGo(player);
      this.#players.set(player.owner, player);
      player.state = "loading";
      player.wantPlay = playing;
      this.#load(player);
      return;
    }
    const el = player.element;
    if (el === null) return;
    el.volume = clampVolume(request.volume);
    // A new still picture is shown at once when it does not play.
    if (before.poster !== request.poster && player.state === "paused")
      this.#seekPoster(player, el);
  }

  #load(player: Player): void {
    const doc =
      this.#options.document ?? (globalThis as { document?: Document }).document;
    const { asset, kind } = player.request;
    // Where there is no page (a test without a browser), or the machine
    // cannot play media at all (media-engine.ts), nothing plays.
    if (
      doc === undefined ||
      typeof URL.createObjectURL !== "function" ||
      mediaRefused()
    ) {
      player.state = "unsupported";
      return;
    }
    player.held = asset;
    const generation = player.generation;
    void this.#options.urls.acquire(asset).then((url) => {
      if (player.generation !== generation || this.#disposed) return;
      if (url === undefined) {
        this.#setState(player, "missing");
        return;
      }
      const el = doc.createElement(kind === "video" ? "video" : "audio");
      el.preload = "auto";
      if (el instanceof HTMLVideoElement) {
        el.playsInline = true;
        el.disablePictureInPicture = true;
      }
      placeUnseen(el, doc);
      if (!this.#options.urls.cors(asset)) el.removeAttribute("crossorigin");
      el.volume = clampVolume(player.request.volume);
      player.element = el;
      const ready = (): void => {
        if (player.generation !== generation) return;
        if (!url.startsWith("blob:")) addressOpened();
        if (player.state === "loading") {
          this.#setState(player, "paused");
          if (player.wantPlay) this.play(player.owner);
        } else this.#options.onChange();
      };
      el.addEventListener(
        "loadedmetadata",
        () => {
          if (player.generation !== generation) return;
          this.#seekPoster(player, el);
          // A seek that changes nothing gives no "seeked".
          if (el.readyState >= 2) ready();
        },
        { once: true },
      );
      el.addEventListener("seeked", ready);
      el.addEventListener("loadeddata", ready);
      el.addEventListener("error", () => {
        if (player.generation !== generation) return;
        // An address the engine would not open (docs/adr/0068): once more
        // from a Blob, as before.
        if (player.state === "loading" && this.#options.urls.fallBack(asset, url)) {
          this.#reload(player);
          return;
        }
        const code = el.error?.code;
        // 4: the format; 3: it would not decode. Both: this machine cannot play it.
        this.#stopLoop(player);
        this.#setState(player, code === 2 ? "missing" : "unsupported");
      });
      el.addEventListener("ended", () => {
        if (player.generation !== generation) return;
        this.#ended(player, el);
      });
      el.addEventListener("timeupdate", () => {
        if (player.generation !== generation) return;
        this.#check(player, el);
        // A sound has no pictures; its element shows where it is.
        if (kind === "audio") this.#options.onChange();
      });
      el.src = url;
    });
  }

  /** At the end of the trim: again from the start, or stop. */
  #check(player: Player, el: HTMLMediaElement): void {
    if (player.state !== "playing") return;
    const { end } = this.#span(player, el);
    if (el.currentTime >= end - 0.01) this.#ended(player, el);
  }

  #ended(player: Player, el: HTMLMediaElement): void {
    if (player.state !== "playing") return;
    const { start } = this.#span(player, el);
    if (player.request.loop) {
      el.currentTime = start;
      if (el.paused) void el.play().catch(() => {});
      return;
    }
    el.pause();
    this.#stopLoop(player);
    this.#seekPoster(player, el);
    this.#setState(player, "paused");
  }

  /** While it plays: the screen is drawn at each new picture, and the end of the trim checked. */
  #loop(player: Player): void {
    this.#stopLoop(player);
    const el = player.element;
    if (el === null) return;
    const generation = player.generation;
    const video = el as HTMLMediaElement & FrameCallbacks;
    const win = this.#window();
    if (
      player.request.kind === "video" &&
      typeof video.requestVideoFrameCallback === "function"
    ) {
      const next = (): void => {
        if (player.generation !== generation || player.state !== "playing") return;
        this.#check(player, el);
        this.#options.onChange();
        if (player.state === "playing")
          player.frameHandle = video.requestVideoFrameCallback!(next);
      };
      player.frameHandle = video.requestVideoFrameCallback(next);
    }
    // Each animation frame: the trim's end, and the pictures where there is
    // no frame callback.
    const tick = (): void => {
      if (player.generation !== generation || player.state !== "playing") return;
      this.#check(player, el);
      if (player.request.kind === "video" && player.frameHandle === 0)
        this.#options.onChange();
      if (player.state === "playing")
        player.animationHandle = win.requestAnimationFrame(tick);
    };
    player.animationHandle = win.requestAnimationFrame(tick);
  }

  #window(): Pick<Window, "requestAnimationFrame" | "cancelAnimationFrame"> {
    const doc =
      this.#options.document ?? (globalThis as { document?: Document }).document;
    return doc?.defaultView ?? globalThis;
  }

  #stopLoop(player: Player): void {
    const win = this.#window();
    const video = player.element as (HTMLMediaElement & FrameCallbacks) | null;
    if (player.frameHandle !== 0) video?.cancelVideoFrameCallback?.(player.frameHandle);
    if (player.animationHandle !== 0) win.cancelAnimationFrame(player.animationHandle);
    player.frameHandle = 0;
    player.animationHandle = 0;
  }

  /** Lets go of an element's media: stops it, frees the file. */
  /** Its element let go of, and its file asked for again; it stays where it was. */
  #reload(player: Player): void {
    this.#stopLoop(player);
    player.generation++;
    const el = player.element;
    if (el !== null) {
      el.removeAttribute("src");
      try {
        el.load();
      } catch {
        // Gone anyway.
      }
      el.remove();
    }
    player.element = null;
    // Asked for again before the old hold is let go, so the file being
    // fetched for those who hold it is not dropped and fetched twice.
    const held = player.held;
    player.held = null;
    this.#load(player);
    if (held !== null) this.#options.urls.release(held);
  }

  #letGo(player: Player): void {
    this.#stopLoop(player);
    player.generation++;
    const el = player.element;
    if (el !== null) {
      el.pause();
      el.removeAttribute("src");
      try {
        el.load();
      } catch {
        // Gone anyway.
      }
      el.remove();
    }
    player.element = null;
    if (player.held !== null) this.#options.urls.release(player.held);
    player.held = null;
    this.#players.delete(player.owner);
  }
}
