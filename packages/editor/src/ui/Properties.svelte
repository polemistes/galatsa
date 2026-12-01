<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  The properties panel (docs/adr/0005, section 3.9; docs/adr/0016): the
  fields of the selected elements' types that apply to all of them, with a
  mixed state where their values differ. Every change runs the field's
  command, so it is one undo step; a colour being dragged is previewed and
  committed once.
-->
<script lang="ts">
  import type { Json } from "@galatsa/core";
  import { SET_PALETTE_COLOR } from "../background.ts";
  import type { Editor } from "../editor.ts";
  import FieldControl from "./FieldControl.svelte";
  import {
    changeField,
    ColorDrag,
    PROPERTIES_LIMIT,
    propertiesHint,
    propertiesModel,
    runAction,
    type PropertyField,
  } from "./properties.ts";
  import { PLACEMENT_SECTION, placementModel } from "./placement.ts";
  import { editorChanges, translator, Watched } from "./reactive.ts";
  import { selectionContentChanges } from "./selection-toolbar.ts";

  let { editor }: { editor: Editor } = $props();

  const t = $derived(translator(editor.i18n));
  const model = $derived(
    new Watched(editorChanges(editor), () => propertiesModel(editor)),
  );
  // Position and size first (docs/adr/0026), then the types' fields.
  // Not read again when the camera moves: nothing in it depends on the view.
  const placement = $derived(
    new Watched(selectionContentChanges(editor), () => placementModel(editor)),
  );
  const placementNow = $derived(placement.current);
  const sections = $derived([
    ...(placementNow === null ? [] : [placementNow.section]),
    ...model.current,
  ]);
  const hint = $derived(propertiesHint(editor, sections));
  const palette = $derived(
    new Watched(editorChanges(editor), () => editor.palette.join(" ")),
  );
  const colors = $derived(palette.current.split(" "));

  /** The colour being dragged (not shown, so not reactive state). */
  const colorDrag = $derived(new ColorDrag(editor));

  // The field the colour is dragged for went (the selection changed, the
  // element was deleted): the preview goes with it. And with the panel.
  $effect(() => {
    const fields = sections.flatMap((section) => section.fields);
    colorDrag.keepOnly(fields);
  });
  $effect(() => {
    const drag = colorDrag;
    return () => drag.cancel();
  });

  /** A colour of the palette changed from a picker: one undo step. */
  function setPalette(index: number, color: string): void {
    editor.run(SET_PALETTE_COLOR, { index, color });
  }

  function fieldId(type: string, field: PropertyField): string {
    return `galatsa-field-${type}-${field.key}`.replace(/[^A-Za-z0-9_-]/g, "-");
  }

  /** A change: a colour through its drag (committed once), anything else at once. */
  function change(field: PropertyField, value: Json): boolean {
    if (field.control.kind === "color" || field.control.kind === "fill") {
      colorDrag.commit(field, value);
      return true;
    }
    return changeField(editor, field, value).ok;
  }
</script>

<aside class="galatsa-properties" aria-label={t("editor:properties.label")}>
  {#if hint === "select"}
    <p class="hint">{t("editor:properties.hint")}</p>
  {:else if hint === "tooMany"}
    <p class="hint">{t("editor:properties.tooMany", { limit: PROPERTIES_LIMIT })}</p>
  {:else if hint === "noFields"}
    <p class="hint">{t("editor:properties.noFields")}</p>
  {/if}
  {#each sections as section (section.type)}
    <section data-type={section.type}>
      <h2>
        {t(section.label)}
        {#if section.ids.length > 1}
          <span class="count"
            >{t("editor:properties.count", { count: section.ids.length })}</span
          >
        {/if}
      </h2>
      {#if section.type === PLACEMENT_SECTION && placementNow?.locked === true}
        <p class="note">{t("editor:placement.locked")}</p>
      {/if}
      {#each section.fields as field (field.key)}
        {@const id = fieldId(section.type, field)}
        <div class="field" data-key={field.key}>
          <label for={id}>{t(field.label)}</label>
          <div class="control">
            <FieldControl
              {id}
              {t}
              control={field.control}
              value={field.value}
              mixed={field.mixed}
              disabled={field.disabled ?? false}
              label={t(field.label)}
              palette={colors}
              onchange={(value) => change(field, value)}
              onpreview={(value) => colorDrag.preview(field, value)}
              oncancel={() => colorDrag.cancel()}
              onpalette={setPalette}
            />
          </div>
        </div>
      {/each}
      {#if section.actions.length > 0}
        <!-- The type's commands for these elements (docs/adr/0023). -->
        <div class="actions">
          {#each section.actions as action (action.command)}
            <button
              type="button"
              data-command={action.command}
              disabled={!action.enabled}
              onclick={() => runAction(editor, section, action)}>{t(action.label)}</button
            >
          {/each}
        </div>
      {/if}
    </section>
  {/each}
</aside>

<style>
  aside {
    padding: 8px 12px;
  }
  .hint {
    margin: 0;
    color: #64748b;
  }
  .note {
    margin: 0 0 6px;
    font-size: 13px;
    color: #64748b;
  }
  section + section {
    margin-top: 8px;
    padding-top: 8px;
    border-top: 1px solid #e2e8f0;
  }
  h2 {
    margin: 0 0 6px;
    font-size: 14px;
    font-weight: 600;
  }
  .count {
    font-weight: 400;
    color: #64748b;
    margin-inline-start: 4px;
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
  .actions {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 4px;
    margin-top: 8px;
  }
  .actions button {
    font: inherit;
    text-align: start;
    padding: 4px 8px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #fff;
    color: inherit;
    cursor: pointer;
  }
  .actions button:hover:not(:disabled) {
    background: #f1f5f9;
  }
  .actions button:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 1px;
  }
  .actions button:disabled {
    color: #94a3b8;
    cursor: default;
  }
</style>
