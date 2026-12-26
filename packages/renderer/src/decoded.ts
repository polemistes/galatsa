// SPDX-License-Identifier: GPL-3.0-or-later WITH AdditionRef-Galatsa-Player-exception-1.0

// What element types read from the bytes of an asset (`DrawContext.decoded`,
// docs/adr/0073-the-map-element.md): read once per asset and decoder, kept
// while it is drawn, and let go of, least recently drawn first, when the values
// together take more than the budget. As for images (images.ts), an asset that
// is missing or cannot be read is tried again after a growing wait, and at once
// when the host says that its bytes have changed (`forget`).

import type { AssetDecoder, DecodedAsset } from "@galatsa/extension-api";
import { IMAGE_BUDGET, RETRY_FIRST_MS, RETRY_MAX_MS } from "./images.ts";

/** Reads the bytes of an asset; undefined where there are none (missing). */
export type AssetBytesSource = (
  asset: string,
) => Uint8Array | undefined | Promise<Uint8Array | undefined>;

/**
 * Reading and decoding one asset may take this long before it counts as
 * missing (and is tried again later): a store that never answers must not hold
 * an export, or a thumbnail, for ever. The largest map measured takes under a
 * second (docs/adr/0073), so half a minute is far past what a slow machine
 * needs, and short enough to wait for.
 */
export const DECODE_TIMEOUT_MS = 30_000;

export interface DecodedCacheOptions {
  /**
   * Bytes of memory kept, by the decoders' own count; what the last frame drew
   * is kept in any case. Default the floor of the images' budget
   * (`IMAGE_BUDGET.min`): some ten maps of a continent.
   */
  readonly budgetBytes?: number;
  readonly timeoutMs?: number;
  /** Called when an asset has been read, or could not be. */
  readonly onChange?: () => void;
  /** Clock for the retry waits, in milliseconds (tests). Default performance.now. */
  readonly now?: () => number;
}

interface Entry {
  state: "loading" | "ready" | "missing";
  value: unknown;
  bytes: number;
  lastUsed: number;
  retryAt: number;
  retryDelay: number;
}

export class DecodedCache {
  readonly #source: AssetBytesSource;
  readonly #budget: number;
  readonly #timeout: number;
  readonly #onChange: (() => void) | undefined;
  readonly #now: () => number;
  readonly #entries = new Map<AssetDecoder<unknown>, Map<string, Entry>>();
  /** Reads under way; each ends by itself, at the latest at the time limit. */
  readonly #running = new Set<Promise<void>>();
  #bytes = 0;
  #frame = 0;
  #disposed = false;

  constructor(source: AssetBytesSource, options: DecodedCacheOptions = {}) {
    this.#source = source;
    this.#budget = options.budgetBytes ?? IMAGE_BUDGET.min;
    this.#timeout = options.timeoutMs ?? DECODE_TIMEOUT_MS;
    this.#onChange = options.onChange;
    this.#now = options.now ?? (() => performance.now());
  }

  /** Bytes of memory the values take, by their decoders' count. */
  get bytes(): number {
    return this.#bytes;
  }

  /** True while an asset is being read. */
  get busy(): boolean {
    return this.#running.size > 0;
  }

  /** Call at the start of each frame. */
  beginFrame(): void {
    this.#frame++;
  }

  /** Call at the end of each frame. */
  endFrame(): void {
    this.#evict();
  }

  get<T>(asset: string, decoder: AssetDecoder<T>): DecodedAsset<T> {
    const key = decoder as AssetDecoder<unknown>;
    let entries = this.#entries.get(key);
    if (entries === undefined) {
      entries = new Map();
      this.#entries.set(key, entries);
    }
    let entry = entries.get(asset);
    if (
      entry === undefined ||
      (entry.state === "missing" && this.#now() >= entry.retryAt)
    )
      entry = this.#read(asset, key, entries, entry);
    entry.lastUsed = this.#frame;
    return entry.state === "ready"
      ? { state: "ready", value: entry.value as T }
      : { state: entry.state };
  }

  /** Resolves when nothing is being read any more. Always does, within the time limit. */
  async settle(): Promise<void> {
    while (this.#running.size > 0 && !this.#disposed) await Promise.all(this.#running);
  }

  /** The asset's bytes arrived, changed or went away: read again when next drawn. */
  forget(asset: string): void {
    for (const entries of this.#entries.values()) {
      const entry = entries.get(asset);
      if (entry === undefined) continue;
      this.#bytes -= entry.bytes;
      entries.delete(asset);
    }
  }

  dispose(): void {
    this.#disposed = true;
    this.#entries.clear();
    this.#bytes = 0;
  }

  #read(
    asset: string,
    decoder: AssetDecoder<unknown>,
    entries: Map<string, Entry>,
    before: Entry | undefined,
  ): Entry {
    const entry: Entry = {
      state: "loading",
      value: null,
      bytes: 0,
      lastUsed: this.#frame,
      retryAt: 0,
      retryDelay: before?.retryDelay ?? 0,
    };
    entries.set(asset, entry);
    const run = this.#value(asset, decoder).then((read) => {
      this.#running.delete(run);
      // Forgotten or replaced meanwhile: what was read is not of these bytes.
      if (this.#disposed || entries.get(asset) !== entry) return;
      if (read === null) {
        entry.state = "missing";
        entry.retryDelay =
          entry.retryDelay === 0
            ? RETRY_FIRST_MS
            : Math.min(entry.retryDelay * 2, RETRY_MAX_MS);
        entry.retryAt = this.#now() + entry.retryDelay;
      } else {
        entry.state = "ready";
        entry.value = read.value;
        entry.bytes = read.bytes;
        this.#bytes += read.bytes;
      }
      this.#onChange?.();
    });
    this.#running.add(run);
    return entry;
  }

  /** What the decoder makes of the asset, or null. Never rejects, and never waits for ever. */
  async #value(
    asset: string,
    decoder: AssetDecoder<unknown>,
  ): Promise<{ readonly value: unknown; readonly bytes: number } | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), this.#timeout);
    });
    const read = async () => {
      const bytes = await this.#source(asset);
      if (bytes === undefined || this.#disposed) return null;
      const value = await decoder.decode(bytes);
      if (value === null || value === undefined) return null;
      const size = decoder.bytes(value);
      return { value, bytes: Number.isFinite(size) && size > 0 ? size : 0 };
    };
    try {
      return await Promise.race([read().catch(() => null), late]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Lets go of what was drawn longest ago, but nothing of the last frame's. */
  #evict(): void {
    while (this.#bytes > this.#budget) {
      let from: Map<string, Entry> | null = null;
      let victim: string | null = null;
      let oldest = this.#frame;
      for (const entries of this.#entries.values())
        for (const [asset, entry] of entries)
          if (entry.state === "ready" && entry.bytes > 0 && entry.lastUsed < oldest) {
            oldest = entry.lastUsed;
            from = entries;
            victim = asset;
          }
      if (from === null || victim === null) return;
      this.#bytes -= from.get(victim)!.bytes;
      from.delete(victim);
    }
  }
}
