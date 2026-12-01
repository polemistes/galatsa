<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  "Open another presentation?" (docs/adr/0016), asked before a file replaces
  work not saved to a file: save as a file, open without saving, or cancel.
  A modal dialog, as the settings are: the keyboard goes into it and stays
  there, the canvas's keys do not reach behind it, Escape closes it, and the
  focus goes back to where it was.
-->
<script lang="ts">
  import type { MessageValues } from "@galatsa/i18n";
  import type { DocumentState } from "../document.ts";

  let {
    t,
    info,
    busy,
    onsave,
    onopen,
    onclose,
  }: {
    t: (key: string, values?: MessageValues) => string;
    info: DocumentState;
    busy: boolean;
    onsave: () => void;
    onopen: () => void;
    onclose: () => void;
  } = $props();

  let dialog: HTMLDialogElement | undefined = $state();

  $effect(() => {
    if (dialog !== undefined && !dialog.open) dialog.showModal();
  });

  /** Tab and Shift+Tab go round the dialog's buttons; they never leave it. */
  function keepTab(event: KeyboardEvent): void {
    if (event.key !== "Tab" || dialog === undefined) return;
    const buttons = [...dialog.querySelectorAll<HTMLElement>("button:not([disabled])")];
    if (buttons.length === 0) return;
    event.preventDefault();
    const at = buttons.indexOf(document.activeElement as HTMLElement);
    const step = event.shiftKey ? -1 : 1;
    buttons[(at + step + buttons.length) % buttons.length]!.focus();
  }
</script>

<dialog
  bind:this={dialog}
  class="galatsa-open"
  aria-labelledby="galatsa-open-heading"
  {onclose}
  onkeydown={keepTab}
>
  <h2 id="galatsa-open-heading">{t("editor:open.heading")}</h2>
  {#if info.status.unsavedToFile}
    <p>{t("editor:open.detail")}</p>
    {#if info.status.downloadedAt !== null}
      <p>{t("editor:open.downloaded", { when: info.status.downloadedAt })}</p>
    {/if}
  {/if}
  <div class="buttons">
    <button type="button" disabled={busy} onclick={onsave}>
      {info.file !== null
        ? t("editor:toolbar.saveTo", { name: info.file })
        : t("editor:toolbar.save")}
    </button>
    <button type="button" disabled={busy} onclick={onopen}>
      {info.status.unsavedToFile
        ? t("editor:open.withoutSaving")
        : t("editor:open.choose")}
    </button>
    <button type="button" onclick={() => dialog?.close()}>
      {t("editor:open.cancel")}
    </button>
  </div>
</dialog>

<style>
  dialog {
    max-width: min(32rem, calc(100% - 32px));
    padding: 16px 20px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12);
    font:
      14px/1.4 system-ui,
      sans-serif;
    color: #1e293b;
  }
  dialog::backdrop {
    background: rgba(15, 23, 42, 0.25);
  }
  h2 {
    margin: 0;
    font-size: 18px;
  }
  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 12px;
  }
</style>
