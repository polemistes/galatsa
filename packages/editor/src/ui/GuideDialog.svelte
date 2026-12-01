<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  The quick guide (docs/adr/0029): the canvas, paths and presenting, with the
  keys of the keyboard map as they are marked on this platform, and what
  moves the canvas for the user's navigation setting (guide.ts). A modal
  dialog, as the settings are: the keyboard stays in it, Escape or "Close"
  closes it, and the keyboard goes back to where it was (EditorUi.svelte). It follows a change of
  language or of the setting while it is open.
-->
<script lang="ts">
  import type { Editor } from "../editor.ts";
  import { NAVIGATION_SETTING } from "../user-settings.ts";
  import { guideModel, guideParts } from "./guide.ts";
  import { translator, Watched } from "./reactive.ts";

  let {
    editor,
    onclose,
  }: {
    editor: Editor;
    /** Called when the guide closes, with what had the keyboard when it opened. */
    onclose: (opener: HTMLElement | null) => void;
  } = $props();

  /** What had the keyboard when the guide opened, to give it back. */
  const opener =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;

  const t = $derived(translator(editor.i18n));
  const navigation = $derived(
    new Watched(editor.settings, () => editor.settings.get(NAVIGATION_SETTING)),
  );
  const model = $derived.by(() => {
    void navigation.current;
    return guideModel(editor, (key) => t(key));
  });

  let dialog: HTMLDialogElement | undefined = $state();

  $effect(() => {
    if (dialog !== undefined && !dialog.open) dialog.showModal();
  });
</script>

<dialog
  bind:this={dialog}
  class="galatsa-guide"
  aria-labelledby="galatsa-guide-heading"
  data-navigation={model.navigation}
  onclose={() => onclose(opener)}
>
  <h2 id="galatsa-guide-heading">{t("editor:guide.heading")}</h2>
  <p class="intro">{t("editor:guide.intro")}</p>
  {#each model.sections as section (section.id)}
    <section data-section={section.id} aria-labelledby="galatsa-guide-{section.id}">
      <h3 id="galatsa-guide-{section.id}">{t(section.heading)}</h3>
      <ul>
        {#each section.lines as line (line.messageKey)}
          <li data-line={line.messageKey}>
            {#each guideParts(line, t) as part, i (i)}
              {#if "key" in part}<kbd>{part.key}</kbd>{:else}{part.text}{/if}
            {/each}
          </li>
        {/each}
      </ul>
    </section>
  {/each}
  <div class="buttons">
    <button type="button" onclick={() => dialog?.close()}>
      {t("editor:guide.close")}
    </button>
  </div>
</dialog>

<style>
  dialog {
    width: min(40rem, calc(100% - 32px));
    max-height: calc(100% - 48px);
    padding: 16px 20px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #fff;
    color: #1e293b;
    box-shadow: 0 4px 16px rgba(15, 23, 42, 0.2);
    /* The editor's layer passes pointers through to the canvas; the dialog takes them. */
    pointer-events: auto;
    font:
      14px/1.5 system-ui,
      sans-serif;
  }
  dialog::backdrop {
    background: rgba(15, 23, 42, 0.25);
  }
  h2 {
    margin: 0 0 8px;
    font-size: 18px;
  }
  h3 {
    margin: 16px 0 4px;
    font-size: 15px;
  }
  .intro {
    margin: 0;
    color: #334155;
  }
  ul {
    margin: 0;
    padding-inline-start: 20px;
  }
  li {
    margin: 4px 0;
  }
  kbd {
    display: inline-block;
    min-width: 1.2em;
    padding: 0 5px;
    border: 1px solid #cbd5e1;
    border-bottom-width: 2px;
    border-radius: 4px;
    background: #f8fafc;
    font:
      12px/1.5 system-ui,
      sans-serif;
    text-align: center;
    white-space: nowrap;
  }
  button {
    font: inherit;
    padding: 4px 10px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #fff;
    color: #1e293b;
    cursor: pointer;
  }
  button:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 1px;
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    margin-top: 12px;
  }
</style>
