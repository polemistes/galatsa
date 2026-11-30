<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  A panel of fields (panel-fields.ts, docs/adr/0023): the panel's label as
  its heading with a button that closes it, and a control per field, read
  from the editor's command context. Every change runs the field's command,
  so it is one undo step; a colour is written when it is chosen or let go.
-->
<script lang="ts">
  import type { Json } from "@galatsa/core";
  import { readFill, type Fill } from "@galatsa/extension-api";
  import type {
    CommandContext,
    PanelDefinition,
    Registered,
  } from "@galatsa/extension-api/editing";
  import { SET_PALETTE_COLOR } from "../background.ts";
  import type { Editor } from "../editor.ts";
  import ColorPicker from "./ColorPicker.svelte";
  import { changePanelField, panelFields, type PanelField } from "./panel-fields.ts";
  import { editorChanges, translator, Watched } from "./reactive.ts";

  let {
    editor,
    panel,
    context,
  }: {
    editor: Editor;
    panel: Registered<PanelDefinition>;
    context: CommandContext;
  } = $props();

  const t = $derived(translator(editor.i18n));
  const watched = $derived(
    new Watched(editorChanges(editor), () => ({
      fields: panelFields(editor, panel, context),
      palette: editor.palette,
    })),
  );
  const fields = $derived(watched.current.fields);
  const colors = $derived(watched.current.palette);
  const headingId = $derived(idOf("heading"));

  function idOf(key: string): string {
    return `galatsa-panel-${panel.id}-${key}`.replace(/[^A-Za-z0-9_-]/g, "-");
  }

  function close(): void {
    editor.services.panels.close(panel.id);
    editor.focusCanvas();
  }

  function setNumber(field: PanelField, event: Event): void {
    const input = event.currentTarget as HTMLInputElement;
    if (input.value.trim() === "" || field.control.kind !== "number") return;
    const value = Number(input.value);
    if (!Number.isFinite(value)) return;
    const control = field.control;
    const clamped = Math.min(
      control.max ?? Infinity,
      Math.max(control.min ?? -Infinity, value),
    );
    changePanelField(editor, field, clamped);
  }

  function setChoice(field: PanelField, event: Event): void {
    if (field.control.kind !== "select") return;
    const index = Number((event.currentTarget as HTMLSelectElement).value);
    const option = field.control.options[index];
    if (option !== undefined) changePanelField(editor, field, option.value);
  }

  function chosenIndex(field: PanelField): string {
    if (field.control.kind !== "select") return "";
    const value = JSON.stringify(field.value);
    const index = field.control.options.findIndex(
      (o) => JSON.stringify(o.value) === value,
    );
    return index < 0 ? "" : String(index);
  }

  function fillOf(value: Json): Fill | null {
    return readFill(value) ?? null;
  }
</script>

<section class="galatsa-fields-panel" data-panel={panel.id} aria-labelledby={headingId}>
  <header>
    <h2 id={headingId}>{t(panel.definition.label)}</h2>
    <button type="button" class="close" onclick={close}>{t("editor:panel.close")}</button>
  </header>
  {#each fields as field (field.key)}
    {@const id = idOf(field.key)}
    {@const control = field.control}
    <div class="field" data-key={field.key}>
      <label for={id}>{t(field.label)}</label>
      <div class="control">
        {#if control.kind === "number"}
          <input
            {id}
            type="number"
            min={control.min}
            max={control.max}
            step={control.step ?? "any"}
            value={typeof field.value === "number" ? field.value : ""}
            onchange={(event) => setNumber(field, event)}
          />
          {#if control.unit !== undefined}
            <span class="unit">{t(control.unit)}</span>
          {/if}
        {:else if control.kind === "color" || control.kind === "fill"}
          <ColorPicker
            {id}
            {t}
            kind={control.kind}
            value={fillOf(field.value)}
            allowNone={control.allowNone ?? false}
            palette={colors}
            label={t(field.label)}
            oncommit={(value) => changePanelField(editor, field, value)}
            onpalette={(index, color) => editor.run(SET_PALETTE_COLOR, { index, color })}
          />
        {:else if control.kind === "select"}
          <select
            {id}
            value={chosenIndex(field)}
            onchange={(event) => setChoice(field, event)}
          >
            {#each control.options as option, index (index)}
              <option value={String(index)}>{t(option.label)}</option>
            {/each}
          </select>
        {:else if control.kind === "toggle"}
          <input
            {id}
            type="checkbox"
            checked={field.value === true}
            onchange={(event) =>
              changePanelField(
                editor,
                field,
                (event.currentTarget as HTMLInputElement).checked,
              )}
          />
        {:else}
          <input
            {id}
            type="text"
            value={typeof field.value === "string" ? field.value : ""}
            onchange={(event) =>
              changePanelField(
                editor,
                field,
                (event.currentTarget as HTMLInputElement).value,
              )}
          />
        {/if}
      </div>
    </div>
  {/each}
</section>

<style>
  section {
    padding: 8px 12px;
    border-top: 1px solid #e2e8f0;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 6px;
  }
  h2 {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
  }
  .close {
    font: inherit;
    padding: 2px 8px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #fff;
    color: inherit;
    cursor: pointer;
  }
  .close:hover {
    background: #f1f5f9;
  }
  .close:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 1px;
  }
  .field {
    display: grid;
    grid-template-columns: 6.5rem 1fr;
    align-items: center;
    gap: 6px;
    margin: 4px 0;
  }
  .control {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
  }
  input[type="number"],
  input[type="text"],
  select {
    width: 100%;
    min-width: 0;
    box-sizing: border-box;
    font: inherit;
    padding: 3px 6px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #fff;
    color: inherit;
  }
  input[type="number"] {
    width: 5.5rem;
  }
  .unit {
    color: #64748b;
  }
</style>
