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
  import type { Json } from "@galatsa/core";
  import { tick } from "svelte";
  import type { Editor } from "../editor.ts";
  import Icon from "./Icon.svelte";
  import { changeField, FieldGesture, type PropertyField } from "./properties.ts";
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

  /** The colour being dragged in the picker (not shown, so not reactive state). */
  let dragging: { readonly field: PropertyField; readonly gesture: FieldGesture } | null =
    null;
  /** The colour field was last taken with the pointer, not the keyboard. */
  let pickedWithPointer = false;

  /** Drops a colour being dragged that was never chosen: nothing is written. */
  function cancelColor(): void {
    dragging?.gesture.cancel();
    dragging = null;
  }

  // The toolbar or its colour goes (the selection changed, a drag began)
  // while the picker is open: the preview goes with it.
  $effect(() => {
    if (model?.color === null || model === null) cancelColor();
  });
  $effect(() => () => cancelColor());

  /** A colour as a colour input takes it (#rrggbb). */
  function hex(value: Json): string {
    if (typeof value !== "string") return "#000000";
    if (/^#[0-9a-f]{6}$/i.test(value)) return value.toLowerCase();
    const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(value);
    if (short !== null)
      return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`;
    return "#000000";
  }

  function previewColor(field: PropertyField, event: Event): void {
    if (dragging !== null && dragging.field !== field) cancelColor();
    dragging ??= { field, gesture: new FieldGesture(editor, field) };
    dragging.gesture.preview((event.currentTarget as HTMLInputElement).value);
  }

  /**
   * The colour chosen: one undo step. Chosen with the mouse, the canvas has
   * the keyboard again (Delete, Ctrl+Z), as after the toolbar's buttons.
   */
  function commitColor(field: PropertyField, event: Event): void {
    const value = (event.currentTarget as HTMLInputElement).value;
    const gesture = dragging?.field === field ? dragging.gesture : null;
    if (gesture === null) cancelColor();
    dragging = null;
    if (gesture !== null) gesture.commit(value);
    else changeField(editor, field, value);
    if (pickedWithPointer) editor.focusCanvas();
    pickedWithPointer = false;
  }

  /**
   * The picker closed without a choice (a colour previewed, then the one it
   * had taken again, sends no change): the preview is dropped once the field
   * has lost the focus.
   */
  function leaveColor(event: FocusEvent): void {
    const input = event.currentTarget as HTMLInputElement;
    setTimeout(() => {
      if (document.activeElement !== input) cancelColor();
    }, 0);
  }

  function colorTitle(field: PropertyField): string {
    const name = t(field.label);
    if (field.mixed)
      return t("editor:selectionBar.colorState", {
        field: name,
        state: t("editor:properties.mixed"),
      });
    if (field.value === null)
      return t("editor:selectionBar.colorState", {
        field: name,
        state: t("editor:properties.none"),
      });
    return t("editor:selectionBar.colorOf", { field: name });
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
      ...(element?.querySelectorAll<HTMLElement>("button:not([disabled]), input") ?? []),
    ];
  }

  function keydown(event: KeyboardEvent): void {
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
        <label
          class="color"
          class:none={field.value === null && !field.mixed}
          class:mixed={field.mixed}
          title={colorTitle(field)}
        >
          <input
            type="color"
            data-id="color"
            aria-label={colorTitle(field)}
            value={hex(field.value)}
            disabled={!model.color.enabled}
            onpointerdown={() => (pickedWithPointer = true)}
            onkeydown={(event) => {
              if (event.key !== "Escape") pickedWithPointer = false;
            }}
            oninput={(event) => previewColor(field, event)}
            onchange={(event) => commitColor(field, event)}
            onblur={leaveColor}
          />
        </label>
      {/if}
      {#each model.buttons as button (button.id)}
        <button
          type="button"
          data-id={button.id}
          title={tooltip(button)}
          aria-label={t(button.label)}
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
  button:focus-visible,
  input:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: -2px;
  }
  button[disabled] {
    color: #94a3b8;
  }
  .color {
    position: relative;
  }
  /* No colour: a red stroke across the swatch. Values that differ: a "?". */
  .none::after,
  .mixed::after {
    position: absolute;
    inset: 4px;
    pointer-events: none;
    content: "";
  }
  .none::after {
    background: linear-gradient(
      to top right,
      transparent calc(50% - 1px),
      #dc2626 calc(50% - 1px) calc(50% + 1px),
      transparent calc(50% + 1px)
    );
  }
  .mixed::after {
    content: "?";
    font:
      600 14px/22px system-ui,
      sans-serif;
    text-align: center;
    color: #1e293b;
    background: rgba(255, 255, 255, 0.75);
  }
  input[type="color"][disabled] {
    opacity: 0.4;
  }
  input[type="color"] {
    width: 22px;
    height: 22px;
    padding: 0;
    border: 1px solid #cbd5e1;
    border-radius: 4px;
    background: none;
    cursor: default;
  }
</style>
