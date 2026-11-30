<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  The edge of a side column towards the canvas, which the user drags to make
  the column wider or narrower (docs/adr/0018). A separator in the sense of
  ARIA: it is reached with Tab, the arrow keys change the width by 16 pixels
  (64 with Shift), Home and End give the narrowest and the widest. The width
  is the one the user wants; on a narrow window the column may be shown
  narrower (EditorUi.svelte), and a drag or a key changes the wanted width
  from where it is, never from the narrower one. The width is told while it
  is dragged (`onchange`) and once when it is let go or a key changed it
  (`oncommit`), which is when it is remembered; a press that does not move
  changes nothing.
-->
<script lang="ts">
  let {
    column,
    width,
    min,
    max,
    label,
    onchange,
    oncommit,
    oncancel,
  }: {
    /** The column it resizes: its edge is at the column's side towards the canvas. */
    column: "start" | "end";
    /** The width the user wants, within `min` and `max`. */
    width: number;
    min: number;
    max: number;
    label: string;
    onchange: (width: number) => void;
    oncommit: (width: number) => void;
    /** A press ended without a move: the width is as it was. */
    oncancel: () => void;
  } = $props();

  /** The drag in progress: where it started, and the width then. */
  let drag: {
    readonly pointer: number;
    readonly x: number;
    readonly width: number;
  } | null = null;
  let last = 0;

  /** Moving right widens the start column and narrows the end column. */
  const sign = $derived(column === "start" ? 1 : -1);

  function clamp(value: number): number {
    return Math.round(Math.min(max, Math.max(min, value)));
  }

  function down(event: PointerEvent): void {
    if (event.button !== 0) return;
    event.preventDefault();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    drag = { pointer: event.pointerId, x: event.clientX, width };
    last = width;
  }

  function move(event: PointerEvent): void {
    if (drag === null || event.pointerId !== drag.pointer) return;
    last = clamp(drag.width + sign * (event.clientX - drag.x));
    onchange(last);
  }

  function up(event: PointerEvent): void {
    if (drag === null || event.pointerId !== drag.pointer) return;
    const moved = last !== drag.width;
    drag = null;
    // A press without a move (a click) leaves the width as it was.
    if (moved) oncommit(last);
    else oncancel();
  }

  function key(event: KeyboardEvent): void {
    const step = event.shiftKey ? 64 : 16;
    let next: number | null = null;
    if (event.key === "ArrowRight") next = width + sign * step;
    else if (event.key === "ArrowLeft") next = width - sign * step;
    else if (event.key === "Home") next = min;
    else if (event.key === "End") next = max;
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    const value = clamp(next);
    onchange(value);
    oncommit(value);
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  class="splitter {column}"
  role="separator"
  aria-orientation="vertical"
  aria-label={label}
  title={label}
  aria-valuenow={Math.round(width)}
  aria-valuemin={min}
  aria-valuemax={max}
  tabindex="0"
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
  onlostpointercapture={up}
  onkeydown={key}
></div>

<style>
  .splitter {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 7px;
    cursor: col-resize;
    touch-action: none;
    z-index: 1;
    pointer-events: auto;
  }
  .splitter.start {
    right: -4px;
  }
  .splitter.end {
    left: -4px;
  }
  .splitter:hover,
  .splitter:focus-visible {
    background: linear-gradient(
      to right,
      transparent 2px,
      #93c5fd 2px,
      #93c5fd 5px,
      transparent 5px
    );
    outline: none;
  }
</style>
