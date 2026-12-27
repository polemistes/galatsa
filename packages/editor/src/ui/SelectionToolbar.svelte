<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  The small toolbar over the selection (selection-toolbar.ts,
  docs/adr/0019): a colour, to the front, to the back, lock, what extensions
  add (add to the path), delete. It stands above the selection, inside the
  canvas, never over a handle, and is hidden during a drag and while a text is
  edited. Tab from the canvas reaches it first; the arrow keys move along it
  and Escape gives the keyboard back to the canvas.
-->
<script lang="ts">
  import { readFill, type Fill } from "@galatsa/extension-api";
  import { tick } from "svelte";
  import { SET_PALETTE_COLOR } from "../background.ts";
  import type { Editor } from "../editor.ts";
  import ColorPicker from "./ColorPicker.svelte";
  import Icon from "./Icon.svelte";
  import { overCanvas } from "./over-canvas.ts";
  import { ColorDrag, type PropertyField } from "./properties.ts";
  import { editorChanges, translator, Watched } from "./reactive.ts";
  import {
    placeSelectionToolbar,
    pressSelectionButton,
    selectionContentChanges,
    selectionToolbarContent,
    selectionToolbarGeometry,
    type SelectionButton,
  } from "./selection-toolbar.ts";
  import { shortcutText } from "./toolbar.ts";

  let { editor }: { editor: Editor } = $props();

  const t = $derived(translator(editor.i18n));
  const advanced = $derived(
    new Watched(editorChanges(editor), () => editor.mode === "advanced"),
  );
  // What it holds is worked out again when the selection or the document
  // changes; where it stands, with every move of the camera too.
  const content = $derived(
    new Watched(selectionContentChanges(editor), () => selectionToolbarContent(editor)),
  );
  const watched = $derived(
    new Watched(editorChanges(editor), () => ({
      geometry: selectionToolbarGeometry(editor),
      canvas: editor.screen,
    })),
  );
  const model = $derived(content.current);
  const geometry = $derived(watched.current.geometry);

  let element: HTMLElement | undefined = $state();
  let width = $state(0);
  let height = $state(0);
  const place = $derived(
    model === null || geometry === null
      ? null
      : placeSelectionToolbar(geometry, { width, height }, watched.current.canvas),
  );

  /** The colour being dragged in the picker: one gesture, for one field of one selection. */
  const colorDrag = $derived(new ColorDrag(editor));
  const palette = $derived(
    new Watched(selectionContentChanges(editor), () => editor.palette.join(" ")),
  );

  // The toolbar or its colour goes (the selection changed, a drag began)
  // while the picker is open: the preview goes with it.
  $effect(() => {
    if (model?.color == null) colorDrag.cancel();
    else colorDrag.keepOnly([model.color.field]);
  });
  $effect(() => {
    const drag = colorDrag;
    return () => drag.cancel();
  });

  function fillOf(field: PropertyField): Fill | null {
    return readFill(field.value) ?? null;
  }

  /**
   * The picker closed. After a choice with the mouse the canvas has the
   * keyboard again (Delete, Ctrl+Z), as after the toolbar's buttons.
   */
  function colorClosed(pointer: boolean): void {
    if (pointer) editor.focusCanvas();
  }

  /** The swatch's name; the picker adds what it shows (a colour, a gradient, none). */
  function colorTitle(field: PropertyField): string {
    return t("editor:selectionBar.colorOf", { field: t(field.label) });
  }

  function tooltip(button: SelectionButton): string {
    const text = t(button.label);
    if (button.shortcut === null) return text;
    return t("editor:toolbar.tooltip", {
      label: text,
      shortcut: shortcutText(button.shortcut, editor.platform, (key) => t(key)),
    });
  }

  /**
   * Runs the button's command. After a click with the mouse the canvas has
   * the keyboard again, as after the toolbar's buttons; pressed with the
   * keyboard, the focus stays in the bar while it is there: on the button,
   * or on the one now in its place when it was greyed out (to the front,
   * once in front).
   */
  async function press(button: SelectionButton, event: MouseEvent): Promise<void> {
    const index = controls().indexOf(event.currentTarget as HTMLElement);
    pressSelectionButton(editor, button);
    if (event.detail > 0) {
      editor.focusCanvas();
      return;
    }
    await tick();
    const active = document.activeElement as HTMLElement | null;
    if (element?.isConnected && active !== null && element.contains(active)) {
      if (!(active as HTMLButtonElement).disabled) return;
    }
    const all = controls();
    if (element?.isConnected && all.length > 0)
      all[Math.min(Math.max(index, 0), all.length - 1)]!.focus();
    else editor.focusCanvas();
  }

  function controls(): HTMLElement[] {
    return [
      ...(element?.querySelectorAll<HTMLElement>(
        ":scope > button:not([disabled]), :scope > .color > button:not([disabled])",
      ) ?? []),
    ];
  }

  function keydown(event: KeyboardEvent): void {
    // The colour picker's panel has keys of its own.
    if ((event.target as HTMLElement | null)?.closest(".galatsa-color-panel")) return;
    if (event.key === "Escape") {
      event.preventDefault();
      editor.focusCanvas();
      return;
    }
    const steps: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1 };
    const all = controls();
    if (all.length === 0) return;
    const at = all.indexOf(document.activeElement as HTMLElement);
    let next: number | null = null;
    if (event.key in steps) next = (at + steps[event.key]! + all.length) % all.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = all.length - 1;
    if (next === null) return;
    event.preventDefault();
    all[next]!.focus();
  }
</script>

{#if model !== null}
  <!-- Clipped to the layer: a toolbar not yet moved after the window shrank never makes the page scroll. -->
  <div class="clip">
    <div
      bind:this={element}
      {@attach overCanvas}
      bind:offsetWidth={width}
      bind:offsetHeight={height}
      class="galatsa-selection-toolbar"
      class:unplaced={place === null}
      role="toolbar"
      tabindex="-1"
      aria-label={t("editor:selectionBar.label")}
      style:left="calc(var(--galatsa-stage-left, 0px) + {place?.x ?? 0}px)"
      style:top="calc(var(--galatsa-stage-top, 0px) + {place?.y ?? 0}px)"
      onkeydown={keydown}
    >
      {#if model.color !== null}
        {@const field = model.color.field}
        <!-- None and mixed values are marked over the swatch, as the properties panel says them. -->
        <span class="color">
          <ColorPicker
            {t}
            compact
            dataId="color"
            kind={field.control.kind === "fill" ? "fill" : "color"}
            patterns={field.control.kind === "fill"}
            value={fillOf(field)}
            mixed={field.mixed}
            allowNone={field.control.kind === "color" || field.control.kind === "fill"
              ? (field.control.allowNone ?? false)
              : false}
            palette={palette.current.split(" ")}
            label={colorTitle(field)}
            disabled={!model.color.enabled}
            onpreview={(value) => colorDrag.preview(field, value)}
            oncommit={(value) => colorDrag.commit(field, value)}
            oncancel={() => colorDrag.cancel()}
            onpalette={(index, color) => editor.run(SET_PALETTE_COLOR, { index, color })}
            onclose={colorClosed}
            advanced={advanced.current}
          />
        </span>
      {/if}
      {#each model.buttons as button (button.id)}
        <button
          type="button"
          data-id={button.id}
          title={tooltip(button)}
          aria-label={t(button.label)}
          aria-pressed={button.pressed ?? undefined}
          disabled={!button.enabled}
          onclick={(event) => void press(button, event)}
        >
          <Icon path={button.icon} />
        </button>
      {/each}
    </div>
  </div>
{/if}

<style>
  .clip {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
  }
  .galatsa-selection-toolbar {
    position: absolute;
    /* Its own width wherever it stands, so that moving it never resizes it. */
    width: max-content;
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 3px;
    background: #fff;
    border: 1px solid #cbd5e1;
    border-radius: 8px;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.16);
    pointer-events: auto;
    outline: none;
  }
  /* Measured, but not shown, until it has a place that covers no handle. */
  .unplaced {
    visibility: hidden;
  }
  button,
  .color {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 30px;
    height: 30px;
    padding: 0;
    border: 0;
    border-radius: 6px;
    background: none;
    color: inherit;
    cursor: default;
  }
  button:hover:not([disabled]),
  .color:hover {
    background: #e0e7ff;
  }
  button:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: -2px;
  }
  button[disabled] {
    color: #94a3b8;
  }
  button[aria-pressed="true"] {
    background: #dbeafe;
    color: #1d4ed8;
  }
  .color {
    position: relative;
  }
</style>
