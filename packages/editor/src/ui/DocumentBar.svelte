<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  The open document: its save status and the storage layer's notices, and
  the offer to save as a file before a document with unstored changes is
  closed (docs/adr/0006, section 7.1). Saving as a file is in the toolbar
  (docs/adr/0016); in a browser, a presentation is closed with its tab.
-->
<script lang="ts">
  import type { I18n } from "@galatsa/i18n";
  import { noticeText } from "@galatsa/storage";
  import { statusMessage, type EditorDocument } from "../document.ts";
  import Dialog from "./Dialog.svelte";
  import { translator, Watched } from "./reactive.ts";

  let { i18n, doc }: { i18n: I18n; doc: EditorDocument } = $props();

  const t = $derived(translator(i18n));
  const watched = $derived(new Watched(doc, () => doc.state));
  const state = $derived(watched.current);
  const status = $derived(state.status);

  const statusLine = $derived.by(() => {
    const message = statusMessage(state);
    return message === null ? null : t(message.key, message.values);
  });
</script>

<div class="notices">
  {#if status.problem !== null}
    <div role="alert" class="card">{noticeText(i18n, status.problem)}</div>
  {/if}
  {#each state.notices as notice, index (index)}
    <div role={notice.severity === "error" ? "alert" : "status"} class="card">
      {noticeText(i18n, notice)}
      <button type="button" onclick={() => doc.dismissNotice(index)}>
        {t("editor:action.dismissNotice")}
      </button>
    </div>
  {/each}
</div>

<div class="bar">
  <span role="status" class="galatsa-save-status">{statusLine}</span>
  {#if state.savingFile}
    <!-- A long save (a large video) can be stopped; the file stays as it was. -->
    <button type="button" class="galatsa-save-cancel" onclick={() => doc.cancelSave()}>
      {t("editor:action.cancelSave")}
    </button>
  {/if}
</div>

{#if state.fileConflict && state.file !== null}
  <Dialog heading={t("editor:conflict.heading")}>
    <p>{t("editor:conflict.detail", { name: state.file })}</p>
    <div class="buttons">
      <button type="button" onclick={() => void doc.resolveConflict("save-as")}>
        {t("editor:toolbar.saveAs")}
      </button>
      <button type="button" onclick={() => void doc.resolveConflict("overwrite")}>
        {t("editor:conflict.overwrite")}
      </button>
      <button type="button" onclick={() => void doc.resolveConflict("cancel")}>
        {t("editor:conflict.cancel")}
      </button>
    </div>
  </Dialog>
{:else if state.phase === "offer-save"}
  <Dialog heading={t("editor:close.heading")}>
    <p>{t("editor:close.detail")}</p>
    {#each state.notices as notice, index (index)}
      <p role={notice.severity === "error" ? "alert" : "status"}>
        {noticeText(i18n, notice)}
      </p>
    {/each}
    <div class="buttons">
      <button
        type="button"
        disabled={state.savingFile}
        onclick={() => void doc.saveThenClose()}
      >
        {state.file !== null
          ? t("editor:toolbar.saveTo", { name: state.file })
          : t("editor:action.saveAsFile")}
      </button>
      {#if state.file !== null}
        <!-- A way out when saving to that file fails (moved, refused). -->
        <button
          type="button"
          disabled={state.savingFile}
          onclick={() => void doc.saveThenClose({ asNew: true })}
        >
          {t("editor:toolbar.saveAs")}
        </button>
      {/if}
      <button
        type="button"
        disabled={state.savingFile}
        onclick={() => void doc.closeAnyway()}
      >
        {t("editor:close.anyway")}
      </button>
      <button type="button" disabled={state.savingFile} onclick={() => doc.keepOpen()}>
        {t("editor:close.keepOpen")}
      </button>
    </div>
  </Dialog>
{/if}

<style>
  .bar {
    position: absolute;
    left: calc(var(--galatsa-stage-left, 0px) + 8px);
    bottom: 8px;
    /* Beside the zoom controls at the lower right corner, never under them. */
    box-sizing: border-box;
    max-width: calc(
      100% - var(--galatsa-stage-left, 0px) - var(--galatsa-corner-right, 0px) - 16px
    );
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    padding: 6px 10px;
    background: rgba(255, 255, 255, 0.92);
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    pointer-events: auto;
  }
  .notices {
    position: absolute;
    left: calc(
      50% + (var(--galatsa-stage-left, 0px) - var(--galatsa-stage-right, 0px)) / 2
    );
    bottom: 56px;
    transform: translateX(-50%);
    max-width: min(36rem, calc(100% - 16px));
    display: flex;
    flex-direction: column;
    gap: 6px;
    pointer-events: auto;
  }
  .card {
    padding: 8px 12px;
    background: #fff;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12);
  }
</style>
