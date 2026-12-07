<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  A panel of fields (panel-fields.ts, docs/adr/0023): the panel's label as
  its heading with a button that closes it, and a control per field, read
  from the editor's command context. Every change runs the field's command,
  so it is one undo step; a colour is written when it is chosen or let go.
-->
<script lang="ts">
  import type {
    CommandContext,
    PanelDefinition,
    Registered,
  } from "@galatsa/extension-api/editing";
  import { SET_PALETTE_COLOR } from "../background.ts";
  import type { Editor } from "../editor.ts";
  import FieldControl from "./FieldControl.svelte";
  import { changePanelField, panelActions, panelFields } from "./panel-fields.ts";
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
  /**
   * Raised after a field or a button ran: the panel reads its fields again,
   * also where the command changed nothing in the document (a choice the
   * extension keeps itself, such as the style being changed).
   */
  let ran = $state(0);
  const watched = $derived(
    new Watched(editorChanges(editor), () => ({
      fields: panelFields(editor, panel, context),
      actions: panelActions(editor, panel),
      palette: editor.palette,
    })),
  );
  const read = $derived.by(() => {
    void ran;
    return ran === 0
      ? watched.current
      : {
          fields: panelFields(editor, panel, context),
          actions: panelActions(editor, panel),
          palette: watched.current.palette,
        };
  });
  const fields = $derived(read.fields);
  const actions = $derived(read.actions);
  const colors = $derived(read.palette);
  const headingId = $derived(idOf("heading"));

  function idOf(key: string): string {
    return `galatsa-panel-${panel.id}-${key}`.replace(/[^A-Za-z0-9_-]/g, "-");
  }

  function close(): void {
    editor.services.panels.close(panel.id);
    editor.focusCanvas();
  }
</script>

<section class="galatsa-fields-panel" data-panel={panel.id} aria-labelledby={headingId}>
  <header>
    <h2 id={headingId}>{t(panel.definition.label)}</h2>
    <button type="button" class="close" onclick={close}>{t("editor:panel.close")}</button>
  </header>
  {#each fields as field (field.key)}
    {@const id = idOf(field.key)}
    <div class="field" data-key={field.key}>
      <label for={id}>{t(field.label)}</label>
      <div class="control">
        <FieldControl
          {id}
          {t}
          control={field.control}
          value={field.value}
          label={t(field.label)}
          palette={colors}
          onchange={(value) => {
            const ok = changePanelField(editor, field, value).ok;
            ran++;
            return ok;
          }}
          onpalette={(index, color) => editor.run(SET_PALETTE_COLOR, { index, color })}
          advanced={editor.mode === "advanced"}
        />
      </div>
    </div>
  {/each}
  {#if actions.length > 0}
    <div class="actions">
      {#each actions as action (action.command)}
        <button
          type="button"
          data-command={action.command}
          disabled={!action.enabled}
          onclick={() => {
            editor.run(action.command);
            ran++;
          }}>{t(action.label)}</button
        >
      {/each}
    </div>
  {/if}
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
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 8px;
  }
  .actions button {
    font: inherit;
    padding: 2px 8px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #fff;
    color: inherit;
    cursor: pointer;
  }
  .actions button:hover:not(:disabled) {
    background: #f1f5f9;
  }
  .actions button:disabled {
    color: #94a3b8;
    cursor: default;
  }
  .actions button:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 1px;
  }
  .control {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
  }
</style>
