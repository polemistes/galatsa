<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  An import that runs, and the report of one that has ended
  (docs/adr/0054-import-svg-and-pdf.md). While a file is read, a card shows
  how far it has come, with a button that cancels it; it shows only after a
  moment, so a small file does not make it flash. When an import gave more
  than one notice, a modal dialog lists them, each once with how many times
  it came; Escape or "Close" closes it and gives the canvas the keyboard back.
-->
<script lang="ts">
  import type { Editor } from "../editor.ts";
  import { translator, Watched } from "./reactive.ts";

  let { editor }: { editor: Editor } = $props();

  /** How long an import runs before its progress is shown, in milliseconds. */
  const SHOW_AFTER = 400;

  const t = $derived(translator(editor.i18n));
  const progress = $derived(new Watched(editor, () => editor.importProgress));
  const report = $derived(new Watched(editor, () => editor.importReport));
  const running = $derived(progress.current);
  const isRunning = $derived(running !== null);
  const lines = $derived(report.current);

  // Started again for each import, not for each step of its progress.
  let shown = $state(false);
  $effect(() => {
    if (!isRunning) {
      shown = false;
      return;
    }
    const timer = setTimeout(() => (shown = true), SHOW_AFTER);
    return () => clearTimeout(timer);
  });

  // Null again once the dialog has closed and is gone.
  let dialog: HTMLDialogElement | null | undefined = $state();
  $effect(() => {
    if (dialog && !dialog.open) dialog.showModal();
  });

  function closed(): void {
    editor.dismissImportReport();
    editor.focusCanvas();
  }
</script>

{#if running !== null && shown}
  <div class="card" role="status" data-id="import-progress">
    <span>{t("editor:import.running")}</span>
    <progress
      aria-label={t("editor:import.progress")}
      max="1"
      value={running.fraction ?? undefined}
    ></progress>
    <button
      type="button"
      data-action="cancel-import"
      onclick={() => editor.cancelImport()}
    >
      {t("editor:import.cancel")}
    </button>
  </div>
{/if}

{#if lines !== null}
  <dialog
    class="report"
    aria-labelledby="galatsa-import-report-title"
    data-id="import-report"
    bind:this={dialog}
    onclose={closed}
  >
    <h2 id="galatsa-import-report-title">{t("editor:import.report.heading")}</h2>
    <p>{t("editor:import.report.intro")}</p>
    <ul>
      {#each lines as line, i (i)}
        <li>
          {t(line.message, line.values)}
          {#if line.count > 1}
            <span class="count"
              >{t("editor:import.report.count", { count: line.count })}</span
            >
          {/if}
        </li>
      {/each}
    </ul>
    <div class="buttons">
      <button type="button" data-action="close" onclick={() => dialog?.close()}>
        {t("editor:import.report.close")}
      </button>
    </div>
  </dialog>
{/if}

<style>
  .card {
    position: absolute;
    left: calc(
      50% + (var(--galatsa-stage-left, 0px) - var(--galatsa-stage-right, 0px)) / 2
    );
    bottom: 16px;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 12px;
    background: #fff;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12);
    pointer-events: auto;
  }
  progress {
    width: 12rem;
  }
  dialog {
    pointer-events: auto;
    width: min(36rem, calc(100% - 32px));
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
  ul {
    max-height: 50vh;
    overflow: auto;
    margin: 0;
    padding-inline-start: 1.25rem;
  }
  li + li {
    margin-top: 4px;
  }
  .count {
    color: var(--galatsa-muted, #64748b);
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    margin-top: 12px;
  }
</style>
