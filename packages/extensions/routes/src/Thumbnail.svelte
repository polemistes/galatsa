<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  A slide's thumbnail (docs/adr/0018): as wide as its box, in the shape of
  the presentation's screen format, drawn by the editor's thumbnail service
  while it is on screen. Until the first picture comes, an empty box of the
  same shape stands in its place.
-->
<script lang="ts">
  import type {
    ThumbnailRequest,
    ThumbnailService,
  } from "@galatsa/extension-api/editing";
  import { thumbnailSize } from "./panel-model.ts";

  let {
    thumbnails,
    aspect,
    read,
  }: {
    thumbnails: ThumbnailService;
    /** Width over height of the presentation's screen. */
    aspect: number;
    /** What to show at a size in pixels (null for nothing). */
    read: (size: { width: number; height: number }) => ThumbnailRequest | null;
  } = $props();

  /** The nearest ancestor that scrolls, or null for the page. */
  function scrollerOf(element: HTMLElement): HTMLElement | null {
    for (let at = element.parentElement; at !== null; at = at.parentElement) {
      const overflow = getComputedStyle(at).overflowY;
      if (overflow === "auto" || overflow === "scroll") return at;
    }
    return null;
  }

  let box = $state<HTMLElement | null>(null);
  let width = $state(0);
  let url = $state<string | null>(null);

  // The pixel size: read by the request when it is drawn, not reactive there.
  let size: { width: number; height: number } | null = null;

  // One watch while the box is there.
  let watch: ReturnType<ThumbnailService["watch"]> | null = null;
  $effect(() => {
    const element = box;
    if (element === null) return;
    const made = thumbnails.watch(
      () => (size === null ? null : read(size)),
      (next) => (url = next),
    );
    watch = made;
    // Drawn only while in or near the visible part of the panel's scrolled
    // list: the list is the observer's root, so the margin reaches into it.
    const seen =
      typeof IntersectionObserver === "function"
        ? new IntersectionObserver(
            (entries) => made.shown(entries.some((entry) => entry.isIntersecting)),
            { root: scrollerOf(element), rootMargin: "200px 0px" },
          )
        : null;
    seen?.observe(element);
    return () => {
      seen?.disconnect();
      made.dispose();
      watch = null;
    };
  });

  // A new size, format or request: the service reads it again.
  $effect(() => {
    const next = thumbnailSize(width, aspect, globalThis.devicePixelRatio || 1);
    void read;
    if (next?.width !== size?.width || next?.height !== size?.height) size = next;
    watch?.refresh();
  });
</script>

<div
  class="thumbnail"
  bind:this={box}
  bind:clientWidth={width}
  style:aspect-ratio={String(aspect)}
>
  {#if url !== null}
    <img src={url} alt="" draggable="false" />
  {/if}
</div>

<style>
  .thumbnail {
    width: 100%;
    background: #f1f5f9;
    border-radius: 3px;
    overflow: hidden;
    box-shadow: inset 0 0 0 1px #e2e8f0;
  }
  img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
  }
</style>
