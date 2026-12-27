<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  The toolbar over a text while it is edited in place (text-toolbar.ts,
  docs/adr/0052): the style, the font, the size, the colour and the
  alignment, then bold, italic and the lists. It stands above the text,
  inside the canvas. A choice made in it gives the keyboard back to the
  text, with its selection; Escape does too.
-->
<script lang="ts">
  import type { Json } from "@galatsa/core";
  import { readFill, type Fill } from "@galatsa/extension-api";
  import { SET_PALETTE_COLOR } from "../background.ts";
  import type { Editor } from "../editor.ts";
  import ColorPicker from "./ColorPicker.svelte";
  import Icon from "./Icon.svelte";
  import { inPageLanguage } from "./number-field.ts";
  import { overCanvas } from "./over-canvas.ts";
  import { changeField, type PropertyField } from "./properties.ts";
  import { editorChanges, translator, Watched } from "./reactive.ts";
  import { selectionContentChanges, type SelectionButton } from "./selection-toolbar.ts";
  import {
    placeTextToolbar,
    pressTextButton,
    textToolbarContent,
    textToolbarGeometry,
  } from "./text-toolbar.ts";
  import { shortcutText } from "./toolbar.ts";

  let { editor }: { editor: Editor } = $props();

  const t = $derived(translator(editor.i18n));
  const advanced = $derived(
    new Watched(editorChanges(editor), () => editor.mode === "advanced"),
  );
  // What it holds is worked out again when the text's selection or the
  // document changes; where it stands, with every move of the camera too.
  const content = $derived(
    new Watched(selectionContentChanges(editor), () => textToolbarContent(editor)),
  );
  const watched = $derived(
    new Watched(editorChanges(editor), () => ({
      geometry: textToolbarGeometry(editor),
      canvas: editor.screen,
    })),
  );
  const palette = $derived(
    new Watched(selectionContentChanges(editor), () => editor.palette.join(" ")),
  );
  const model = $derived(content.current);
  const geometry = $derived(watched.current.geometry);

  let width = $state(0);
  let height = $state(0);
  const place = $derived(
    model === null || geometry === null
      ? null
      : placeTextToolbar(geometry, { width, height }, watched.current.canvas),
  );

  /** The keyboard back to the text being edited, with its selection. */
  function backToText(): void {
    if (editor.textEdit.id !== null) editor.textEdit.focus();
  }

  /**
   * A choice or a number: set, and the text has the keyboard again. (A
   * colour gives it back when its picker closes.)
   */
  function change(field: PropertyField, value: Json): boolean {
    const outcome = changeField(editor, field, value);
    backToText();
    return outcome.ok;
  }

  /** The option of a choice that is its value, or "" where none is (a later version's). */
  function chosen(field: PropertyField): string {
    if (field.control.kind !== "select") return "";
    const json = JSON.stringify(field.value);
    const index = field.control.options.findIndex(
      (o) => JSON.stringify(o.value) === json,
    );
    return index < 0 ? "" : String(index);
  }

  function setChoice(field: PropertyField, event: Event): void {
    if (field.control.kind !== "select") return;
    const index = Number((event.currentTarget as HTMLSelectElement).value);
    const option = field.control.options[index];
    if (option !== undefined) change(field, option.value);
  }

  function setNumber(field: PropertyField, event: Event): void {
    if (field.control.kind !== "number") return;
    const input = event.currentTarget as HTMLInputElement;
    const shown = (): void => {
      input.value =
        field.mixed || typeof field.value !== "number" ? "" : String(field.value);
    };
    const number = Number(input.value);
    if (input.value.trim() === "" || !Number.isFinite(number)) {
      shown();
      return;
    }
    const { min = -Infinity, max = Infinity } = field.control;
    // Refused (a size of 0): the value as it is.
    if (!change(field, Math.min(max, Math.max(min, number)))) shown();
  }

  function fillOf(field: PropertyField): Fill | null {
    return readFill(field.value) ?? null;
  }

  function tooltip(button: SelectionButton): string {
    const text = t(button.label);
    if (button.shortcut === null) return text;
    return t("editor:toolbar.tooltip", {
      label: text,
      shortcut: shortcutText(button.shortcut, editor.platform, (key) => t(key)),
    });
  }

  function press(button: SelectionButton): void {
    pressTextButton(editor, button);
    backToText();
  }

  function keydown(event: KeyboardEvent): void {
    // The colour picker's panel has keys of its own.
    if ((event.target as HTMLElement | null)?.closest(".galatsa-color-panel")) return;
    if (event.key === "Escape") {
      event.preventDefault();
      backToText();
    }
  }
</script>

{#if model !== null}
  <!-- Clipped to the layer: a toolbar not yet moved after the window shrank never makes the page scroll. -->
  <div class="clip">
    <div
      {@attach overCanvas}
      bind:offsetWidth={width}
      bind:offsetHeight={height}
      class="galatsa-text-toolbar"
      class:unplaced={place === null}
      role="toolbar"
      tabindex="-1"
      aria-label={t("editor:textBar.label")}
      style:left="calc(var(--galatsa-stage-left, 0px) + {place?.x ?? 0}px)"
      style:top="calc(var(--galatsa-stage-top, 0px) + {place?.y ?? 0}px)"
      onkeydown={keydown}
    >
      {#each model.fields as field (field.key)}
        {@const label = t(field.label)}
        {#if field.control.kind === "select"}
          {@const at = chosen(field)}
          <select
            data-field={field.key}
            title={label}
            aria-label={label}
            value={at}
            disabled={field.disabled}
            onchange={(event) => setChoice(field, event)}
          >
            {#if at === ""}
              <option value="" disabled>{t("editor:properties.unknown")}</option>
            {/if}
            {#each field.control.options as option, index (index)}
              {#if at === String(index) || ((advanced.current || option.advanced !== true) && option.hidden !== true)}
                <option value={String(index)}>{option.text ?? t(option.label)}</option>
              {/if}
            {/each}
          </select>
        {:else if field.control.kind === "number"}
          <input
            type="number"
            data-field={field.key}
            title={label}
            aria-label={label}
            min={field.control.min}
            max={field.control.max}
            step={field.control.step ?? "any"}
            value={field.mixed || typeof field.value !== "number" ? "" : field.value}
            placeholder={field.mixed ? t("editor:properties.mixed") : ""}
            disabled={field.disabled}
            onchange={(event) => setNumber(field, event)}
            onkeydown={(event) => {
              // Enter sets the value and goes back to the text. The key is
              // used up here: it must not reach the text as a line break.
              if (event.key !== "Enter") return;
              event.preventDefault();
              setNumber(field, event);
            }}
            {@attach inPageLanguage}
          />
        {:else if field.control.kind === "color" || field.control.kind === "fill"}
          <span class="color">
            <ColorPicker
              {t}
              compact
              dataId={`field-${field.key}`}
              kind={field.control.kind}
              value={fillOf(field)}
              allowNone={field.control.allowNone ?? false}
              palette={palette.current.split(" ")}
              label={t("editor:selectionBar.colorOf", { field: label })}
              disabled={field.disabled ?? false}
              oncommit={(value) => void changeField(editor, field, value)}
              onpalette={(index, color) =>
                editor.run(SET_PALETTE_COLOR, { index, color })}
              onclose={backToText}
              advanced={advanced.current}
            />
          </span>
        {/if}
      {/each}
      {#if model.fields.length > 0 && model.buttons.length > 0}
        <span class="separator" aria-hidden="true"></span>
      {/if}
      {#each model.buttons as button (button.id)}
        <!-- The press must not take the keyboard, and the selection, from the text. -->
        <button
          type="button"
          data-id={button.id}
          title={tooltip(button)}
          aria-label={t(button.label)}
          aria-pressed={button.pressed ?? undefined}
          disabled={!button.enabled}
          onpointerdown={(event) => event.preventDefault()}
          onmousedown={(event) => event.preventDefault()}
          onclick={() => press(button)}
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
  .galatsa-text-toolbar {
    position: absolute;
    /* Its own width wherever it stands, so that moving it never resizes it. */
    width: max-content;
    display: flex;
    align-items: center;
    gap: 3px;
    padding: 3px;
    background: #fff;
    border: 1px solid #cbd5e1;
    border-radius: 8px;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.16);
    pointer-events: auto;
    outline: none;
    font-size: 0.875rem;
  }
  /* Measured, but not shown, until it has a place. */
  .unplaced {
    visibility: hidden;
  }
  select,
  input[type="number"] {
    height: 30px;
    box-sizing: border-box;
    font: inherit;
    padding: 2px 6px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #fff;
    color: inherit;
  }
  select {
    max-width: 9.5rem;
  }
  input[type="number"] {
    width: 4.5rem;
  }
  select:focus-visible,
  input:focus-visible,
  button:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: -2px;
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
  .separator {
    width: 1px;
    height: 20px;
    margin: 0 2px;
    background: #e2e8f0;
  }
</style>
