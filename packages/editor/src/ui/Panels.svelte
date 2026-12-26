<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  The panels of one column whose view is a Svelte component (panels.ts,
  docs/adr/0018), or a list of fields (panel-fields.ts, docs/adr/0023): the
  start column's open panels, the panels under the properties in the end
  column, or those over the canvas. Each panel labels itself.
-->
<script lang="ts">
  import type { Editor } from "../editor.ts";
  import FieldsPanel from "./FieldsPanel.svelte";
  import { fieldsOf } from "./panel-fields.ts";
  import { columnPanels, panelChanges, svelteView, type PanelColumn } from "./panels.ts";
  import PanelControl, { providePanelEditor } from "./PanelControl.svelte";
  import { Watched } from "./reactive.ts";

  let { editor, column }: { editor: Editor; column: PanelColumn } = $props();

  // svelte-ignore state_referenced_locally
  providePanelEditor(editor);

  // Not with every move of the camera: a pan would draw the panels again.
  const watched = $derived(new Watched(panelChanges(editor), () => editor.version));

  const open = $derived.by(() => {
    void watched.current;
    const env = editor.environment();
    // Each panel with its own extension's settings only (docs/adr/0020).
    const shown = columnPanels(editor, column)
      .shown.map((panel) => ({
        panel,
        View: svelteView(panel),
        fields: fieldsOf(panel) !== null,
        context: editor.host.commands.context(env, panel.extension),
      }))
      .filter((entry) => entry.View !== null || entry.fields);
    return { shown };
  });
</script>

{#each open.shown as { panel, View, fields, context } (panel.id)}
  {#if View !== null}
    <div class="galatsa-panel" data-panel={panel.id}>
      <View
        {context}
        i18n={editor.i18n}
        focusCanvas={() => editor.focusCanvas()}
        Control={PanelControl}
      />
    </div>
  {:else if fields}
    <FieldsPanel {editor} {panel} {context} />
  {/if}
{/each}

<style>
  .galatsa-panel {
    display: contents;
  }
</style>
