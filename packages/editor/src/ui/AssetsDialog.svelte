<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  The presentation's image files (docs/adr/XXXX-file-size.md): each file's
  name, size, pixels and how many elements show it, largest first, with the
  total; "Tidy up …" asks first, since it removes deleted content and the
  files nothing uses for good (D2), and then says what it removed. A modal
  dialog: Escape or "Close" closes it, and the canvas gets the keyboard back.
-->
<script lang="ts">
  import { assetRows, tidyAssets } from "../assets-panel.ts";
  import type { Editor } from "../editor.ts";
  import { sizeText } from "../export.ts";
  import { editorChanges, translator, Watched } from "./reactive.ts";

  let { editor, onclose }: { editor: Editor; onclose: () => void } = $props();

  const t = $derived(translator(editor.i18n));
  const rows = $derived(new Watched(editorChanges(editor), () => assetRows(editor)));
  const list = $derived(rows.current);
  const total = $derived(list.reduce((sum, row) => sum + row.byteLength, 0));

  let dialog: HTMLDialogElement | undefined = $state();
  let asking = $state(false);
  let done = $state<string | null>(null);

  $effect(() => {
    if (dialog !== undefined && !dialog.open) dialog.showModal();
  });

  function tidy(): void {
    const summary = tidyAssets(editor);
    asking = false;
    done = t("editor:assets.tidy.done", {
      assets: summary.assets,
      elements: summary.elements + summary.containers,
    });
    editor.invalidate();
  }
</script>

<dialog
  class="assets"
  aria-labelledby="galatsa-assets-title"
  bind:this={dialog}
  {onclose}
>
  <h2 id="galatsa-assets-title">{t("editor:assets.title")}</h2>
  {#if list.length === 0}
    <p>{t("editor:assets.empty")}</p>
  {:else}
    <p data-id="assets-total">
      {t("editor:assets.total", {
        count: list.length,
        size: sizeText(total, editor.i18n),
      })}
    </p>
    <div class="table">
      <table>
        <thead>
          <tr>
            <th scope="col">{t("editor:assets.column.name")}</th>
            <th scope="col">{t("editor:assets.column.size")}</th>
            <th scope="col">{t("editor:assets.column.pixels")}</th>
            <th scope="col">{t("editor:assets.column.used")}</th>
          </tr>
        </thead>
        <tbody>
          {#each list as row (row.id)}
            <tr class:unused={row.used === 0} data-asset={row.id}>
              <td>{row.name !== "" ? row.name : t("editor:assets.unnamed")}</td>
              <td>{sizeText(row.byteLength, editor.i18n)}</td>
              <td>
                {row.width !== null && row.height !== null
                  ? `${editor.i18n.formatNumber(row.width)} × ${editor.i18n.formatNumber(row.height)}`
                  : "–"}
              </td>
              <td>{t("editor:assets.used", { count: row.used })}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
  {#if done !== null}
    <p role="status" data-id="assets-done">{done}</p>
  {/if}
  {#if asking}
    <div class="ask" role="alertdialog" aria-labelledby="galatsa-assets-ask">
      <p id="galatsa-assets-ask">{t("editor:assets.tidy.explain")}</p>
      <div class="buttons">
        <button type="button" class="danger" data-action="tidy-confirm" onclick={tidy}>
          {t("editor:assets.tidy.confirm")}
        </button>
        <button type="button" data-action="tidy-cancel" onclick={() => (asking = false)}>
          {t("editor:assets.tidy.cancel")}
        </button>
      </div>
    </div>
  {/if}
  <div class="buttons">
    {#if !asking}
      <button
        type="button"
        data-action="tidy"
        onclick={() => ((asking = true), (done = null))}
      >
        {t("editor:assets.tidy")}
      </button>
    {/if}
    <button type="button" data-action="close" onclick={() => dialog?.close()}>
      {t("editor:assets.close")}
    </button>
  </div>
</dialog>

<style>
  dialog {
    pointer-events: auto;
    width: min(40rem, calc(100% - 32px));
    padding: 16px 20px;
    border: 1px solid var(--galatsa-border, #cbd5e1);
    border-radius: 10px;
    background: var(--galatsa-surface, #fff);
    color: var(--galatsa-text, #0f172a);
  }
  h2 {
    margin: 0 0 8px;
    font-size: 18px;
  }
  .table {
    max-height: 50vh;
    overflow: auto;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
  }
  th,
  td {
    padding: 4px 8px;
    text-align: left;
    border-bottom: 1px solid var(--galatsa-border, #e2e8f0);
  }
  td:nth-child(2),
  td:nth-child(3) {
    white-space: nowrap;
  }
  tr.unused td {
    color: var(--galatsa-muted, #64748b);
    font-style: italic;
  }
  .ask {
    margin-top: 12px;
    padding: 8px 12px;
    border-radius: 8px;
    background: var(--galatsa-warning-bg, #fef3c7);
  }
  .buttons {
    display: flex;
    gap: 8px;
    justify-content: flex-end;
    margin-top: 12px;
  }
  .danger {
    font-weight: 600;
  }
</style>
