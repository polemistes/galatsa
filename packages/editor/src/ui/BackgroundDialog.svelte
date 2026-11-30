<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  The background dialog (docs/adr/0021): the canvas's background, a colour
  or a gradient chosen with the program's colour picker and shown on the
  canvas while it is dragged, and the images used as backgrounds, each with
  "Detach from the background" and "Delete", and "Choose an image …", which
  puts one in so that it fills what is seen of the canvas. Every change is
  one undo step. A modal dialog: the keyboard stays in it, Escape or "Close"
  closes it, and the canvas gets the keyboard back.
-->
<script lang="ts">
  import { DEFAULT_BACKGROUND } from "@galatsa/extension-api";
  import { BASICS } from "@galatsa/extension-basics";
  import {
    DETACH_BACKGROUND,
    SET_BACKGROUND,
    SET_PALETTE_COLOR,
    backgroundElements,
    backgroundName,
    refusalOf,
  } from "../background.ts";
  import type { Editor } from "../editor.ts";
  import ColorPicker from "./ColorPicker.svelte";
  import { editorChanges, translator, Watched } from "./reactive.ts";

  let { editor, onclose }: { editor: Editor; onclose: () => void } = $props();

  const t = $derived(translator(editor.i18n));
  const shown = $derived(
    new Watched(editorChanges(editor), () => ({
      background: editor.background,
      palette: editor.palette,
      images: backgroundElements(editor).map((image) => ({
        ...image,
        file: backgroundName(editor.doc, image.id),
      })),
      busy: editor.importing,
    })),
  );

  let dialog: HTMLDialogElement | undefined = $state();
  /** Why the last action was refused, until the next one. */
  let refusal = $state<string | null>(null);

  /** Runs an action on a background element, and says why when it is refused. */
  function act(command: string, id: string): void {
    const outcome = editor.run(command, { ids: [id] });
    if (outcome.ok) {
      refusal = null;
      return;
    }
    const why = refusalOf(editor, id);
    refusal = t(why.message, why.values);
  }

  $effect(() => {
    if (dialog !== undefined && !dialog.open) dialog.showModal();
  });
  // A background being dragged in the picker goes with the dialog.
  $effect(() => () => editor.previewBackground(undefined));

  function imageName(
    image: { readonly name: string; readonly file: string },
    index: number,
  ): string {
    if (image.name !== "") return image.name;
    if (image.file !== "") return image.file;
    return t("editor:background.image.unnamed", { number: index + 1 });
  }

  function chooseFile(): void {
    const picker = document.createElement("input");
    picker.type = "file";
    picker.accept = "image/*";
    picker.style.display = "none";
    picker.addEventListener("change", () => {
      const files = picker.files ? [...picker.files] : [];
      picker.remove();
      if (files.length > 0) void editor.importBackground(files[0]!);
    });
    picker.addEventListener("cancel", () => picker.remove());
    document.body.append(picker);
    picker.click();
  }
</script>

<dialog
  bind:this={dialog}
  class="galatsa-background"
  aria-labelledby="galatsa-background-heading"
  {onclose}
>
  <h2 id="galatsa-background-heading">{t("editor:background.heading")}</h2>

  <section aria-labelledby="galatsa-background-fill">
    <div class="row">
      <span id="galatsa-background-fill" class="name">{t("editor:background.fill")}</span>
      <ColorPicker
        {t}
        kind="fill"
        allowNone
        noneColor={DEFAULT_BACKGROUND}
        dataId="background-fill"
        value={shown.current.background}
        palette={shown.current.palette}
        label={t("editor:background.fill")}
        onpreview={(value) => editor.previewBackground(value)}
        oncommit={(value) => {
          editor.previewBackground(undefined);
          editor.run(SET_BACKGROUND, { fill: value });
        }}
        oncancel={() => editor.previewBackground(undefined)}
        onpalette={(index, color) => editor.run(SET_PALETTE_COLOR, { index, color })}
      />
    </div>
    <p class="detail">{t("editor:background.fill.detail")}</p>
  </section>

  <section aria-labelledby="galatsa-background-images">
    <h3 id="galatsa-background-images">{t("editor:background.images")}</h3>
    <p class="detail">{t("editor:background.images.detail")}</p>
    {#if shown.current.images.length === 0}
      <p class="empty">{t("editor:background.images.none")}</p>
    {:else}
      <ul>
        {#each shown.current.images as image, index (image.id)}
          <li data-background={image.id}>
            <span class="label">
              <span class="name">{imageName(image, index)}</span>
              <span class="where">
                {image.frame === null
                  ? t("editor:background.image.onCanvas")
                  : t("editor:background.image.inFrame", {
                      name: image.frame.name === "" ? "–" : image.frame.name,
                    })}
              </span>
            </span>
            <button
              type="button"
              data-action="detach"
              onclick={() => act(DETACH_BACKGROUND, image.id)}
            >
              {t("editor:background.detach")}
            </button>
            <button
              type="button"
              data-action="delete"
              onclick={() => act(BASICS.delete, image.id)}
            >
              {t("editor:background.delete")}
            </button>
          </li>
        {/each}
      </ul>
    {/if}
    {#if refusal !== null}
      <p class="refusal" role="status">{refusal}</p>
    {/if}
    {#if editor.canImport}
      <button
        type="button"
        data-action="choose"
        disabled={shown.current.busy}
        onclick={chooseFile}
      >
        {t("editor:background.choose")}
      </button>
    {/if}
  </section>

  <div class="buttons">
    <button type="button" data-action="close" onclick={() => dialog?.close()}>
      {t("editor:background.close")}
    </button>
  </div>
</dialog>

<style>
  dialog {
    /* The interface's layer lets presses through to the canvas; the dialog takes them. */
    pointer-events: auto;
    width: min(32rem, calc(100% - 32px));
    padding: 16px 20px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #fff;
    color: #1e293b;
    box-shadow: 0 4px 16px rgba(15, 23, 42, 0.2);
    font:
      14px/1.4 system-ui,
      sans-serif;
  }
  dialog::backdrop {
    background: rgba(15, 23, 42, 0.25);
  }
  h2 {
    margin: 0 0 12px;
    font-size: 18px;
  }
  h3 {
    margin: 0;
    font-size: 15px;
  }
  section + section {
    margin-top: 14px;
    padding-top: 12px;
    border-top: 1px solid #e2e8f0;
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .name {
    font-weight: 600;
  }
  .detail,
  .empty,
  .where {
    color: #64748b;
  }
  .detail,
  .empty {
    margin: 4px 0 8px;
    font-size: 13px;
  }
  ul {
    list-style: none;
    margin: 0 0 8px;
    padding: 0;
  }
  li {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 0;
    border-bottom: 1px solid #f1f5f9;
  }
  .label {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .label .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .where {
    font-size: 12px;
  }
  .refusal {
    margin: 4px 0 8px;
    padding: 6px 8px;
    border-radius: 6px;
    background: #fef3c7;
    color: #78350f;
    font-size: 13px;
  }
  button {
    padding: 4px 10px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #fff;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  button:hover:not([disabled]) {
    background: #f1f5f9;
  }
  button:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 1px;
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    margin-top: 16px;
  }
</style>
