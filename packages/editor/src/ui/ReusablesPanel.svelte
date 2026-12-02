<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  Reusables (docs/adr/0044-library-part-2.md): elements and frames the user
  keeps in the library to put into any presentation. A panel beside the
  canvas, not a modal dialog, so that a reusable can be dragged onto the
  canvas; "Insert" puts it where a paste goes. "Keep the selection" keeps
  what is selected, with its images and a picture. Escape or "Close" closes
  it.
-->
<script lang="ts">
  import type { AssetId } from "@galatsa/core";
  import type { Reusable } from "@galatsa/storage";
  import { onDestroy } from "svelte";
  import type { EditorApp } from "../app.ts";
  import type { EditorDocument } from "../document.ts";
  import type { Editor } from "../editor.ts";
  import { FRAGMENT_MIME } from "../clipboard.ts";
  import {
    fragmentAssets,
    fragmentText,
    insertFragment,
    selectionFragment,
    selectionPicture,
    TAKE_FROM_DIALOG,
  } from "../reusables.ts";
  import { editorChanges, translator, Watched } from "./reactive.ts";

  let {
    app,
    editor,
    document: doc,
    onclose,
  }: {
    app: EditorApp;
    editor: Editor;
    document: EditorDocument;
    onclose: () => void;
  } = $props();

  const t = $derived(translator(editor.i18n));
  const storage = $derived(app.storage);
  const selection = $derived(
    new Watched(editorChanges(editor), () => editor.selection.length),
  );

  let list = $state<Reusable[] | null>(null);
  /** Each reusable's fragment, read when listed, so that a drag can carry it at once. */
  let fragments = $state<Record<string, unknown>>({});
  let pictures = $state<Record<string, string>>({});
  let name = $state("");
  let renaming = $state<{ id: string; value: string } | null>(null);
  let status = $state<{ text: string; problem: boolean } | null>(null);
  let busy = $state(false);

  async function load(): Promise<void> {
    const items = await storage.reusables().catch(() => []);
    list = items;
    for (const item of items) {
      if (fragments[item.id] === undefined) {
        const content = await storage.readReusable(item.id).catch(() => null);
        if (content !== null) fragments = { ...fragments, [item.id]: content.fragment };
      }
      if (pictures[item.id] === undefined) {
        const bytes = await storage.reusablePicture(item.id).catch(() => null);
        if (bytes !== null)
          pictures = {
            ...pictures,
            [item.id]: URL.createObjectURL(
              new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "image/jpeg" }),
            ),
          };
      }
    }
  }
  void load();

  onDestroy(() => {
    for (const url of Object.values(pictures)) URL.revokeObjectURL(url);
  });

  async function keep(): Promise<void> {
    const fragment = selectionFragment(editor);
    if (fragment === null) return;
    busy = true;
    try {
      // Not state: built here and handed to the store.
      const found: [AssetId, Uint8Array][] = [];
      for (const id of fragmentAssets(fragment)) {
        const bytes = await doc.session.getAsset(id).catch(() => undefined);
        if (bytes !== undefined) found.push([id, bytes]);
      }
      const assets: ReadonlyMap<AssetId, Uint8Array> = new globalThis.Map(found);
      const picture = await selectionPicture(editor);
      const kept = await storage.addReusable({
        name: name.trim() !== "" ? name : t("editor:reusables.unnamed"),
        fragment,
        assets,
        picture,
      });
      if (kept === null)
        status = { text: t("editor:reusables.keepFailed"), problem: true };
      else {
        status = {
          text: t("editor:reusables.kept", { name: kept.name }),
          problem: false,
        };
        name = "";
        await load();
      }
    } finally {
      busy = false;
    }
  }

  function insert(item: Reusable): void {
    const fragment = fragments[item.id];
    if (fragment === undefined || !insertFragment(editor, fragment))
      status = { text: t("editor:reusables.insertFailed"), problem: true };
    else editor.focusCanvas();
  }

  function drag(event: DragEvent, item: Reusable): void {
    const fragment = fragments[item.id];
    if (fragment === undefined || event.dataTransfer === null) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.setData(FRAGMENT_MIME, fragmentText(fragment));
    event.dataTransfer.effectAllowed = "copy";
  }

  async function saveRename(item: Reusable): Promise<void> {
    const value = renaming?.value ?? "";
    renaming = null;
    if (value.trim() === "" || value === item.name) return;
    await storage.renameReusable(item.id, value);
    await load();
  }

  async function remove(item: Reusable): Promise<void> {
    if (!(await storage.deleteReusable(item.id)))
      status = { text: t("editor:reusables.deleteFailed"), problem: true };
    const { [item.id]: url, ...rest } = pictures;
    if (url !== undefined) URL.revokeObjectURL(url);
    pictures = rest;
    await load();
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<aside
  class="reusables"
  aria-labelledby="galatsa-reusables-title"
  onkeydown={(event) => {
    if (event.key === "Escape" && renaming === null) {
      event.stopPropagation();
      onclose();
    }
  }}
>
  <header>
    <h2 id="galatsa-reusables-title">{t("editor:reusables.title")}</h2>
    <button type="button" data-action="close" onclick={onclose}>
      {t("editor:reusables.close")}
    </button>
  </header>
  <p class="explain">{t("editor:reusables.explain")}</p>
  <button
    type="button"
    class="take"
    data-action="take-from"
    onclick={() => editor.services.panels.open(TAKE_FROM_DIALOG)}
  >
    {t("editor:takeFrom.open")}
  </button>
  <form
    class="keep"
    onsubmit={(event) => {
      event.preventDefault();
      void keep();
    }}
  >
    <input
      type="text"
      data-id="reusable-name"
      aria-label={t("editor:reusables.name")}
      placeholder={t("editor:reusables.name")}
      bind:value={name}
      maxlength="100"
    />
    <button type="submit" data-action="keep" disabled={busy || selection.current === 0}>
      {t("editor:reusables.keep")}
    </button>
  </form>
  {#if status !== null}
    <p role="status" class:problem={status.problem} data-id="reusables-status">
      {status.text}
    </p>
  {/if}
  {#if list === null}
    <p>{t("editor:reusables.loading")}</p>
  {:else if list.length === 0}
    <p data-id="reusables-empty">{t("editor:reusables.empty")}</p>
  {:else}
    <ul>
      {#each list as item (item.id)}
        <li data-reusable={item.id}>
          <div
            class="picture"
            role="button"
            tabindex="-1"
            draggable={fragments[item.id] !== undefined}
            title={t("editor:reusables.drag")}
            ondragstart={(event) => drag(event, item)}
          >
            {#if pictures[item.id] !== undefined}
              <img src={pictures[item.id]} alt="" draggable="false" />
            {/if}
          </div>
          {#if renaming?.id === item.id}
            <form
              class="rename"
              onsubmit={(event) => {
                event.preventDefault();
                void saveRename(item);
              }}
            >
              <input
                type="text"
                aria-label={t("editor:reusables.renameLabel", { name: item.name })}
                bind:value={renaming.value}
              />
              <button type="submit">{t("editor:reusables.renameSave")}</button>
            </form>
          {:else}
            <span class="name">{item.name}</span>
          {/if}
          <div class="actions">
            <button
              type="button"
              data-action="insert"
              disabled={fragments[item.id] === undefined}
              onclick={() => insert(item)}
            >
              {t("editor:reusables.insert")}
            </button>
            <button
              type="button"
              data-action="rename"
              onclick={() => (renaming = { id: item.id, value: item.name })}
            >
              {t("editor:reusables.rename")}
            </button>
            <button type="button" data-action="delete" onclick={() => void remove(item)}>
              {t("editor:reusables.delete")}
            </button>
          </div>
        </li>
      {/each}
    </ul>
  {/if}
</aside>

<style>
  .reusables {
    pointer-events: auto;
    position: fixed;
    right: 16px;
    top: 72px;
    bottom: 16px;
    width: min(20rem, calc(100% - 32px));
    overflow: auto;
    padding: 12px 14px;
    border: 1px solid var(--galatsa-border, #cbd5e1);
    border-radius: 10px;
    background: var(--galatsa-surface, #fff);
    color: var(--galatsa-text, #0f172a);
    box-shadow: 0 8px 24px rgba(15, 23, 42, 0.15);
    z-index: 20;
  }
  header {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  h2 {
    margin: 0;
    font-size: 16px;
  }
  .explain {
    font-size: 12px;
    color: var(--galatsa-muted, #475569);
  }
  .keep,
  .rename {
    display: flex;
    gap: 6px;
  }
  input {
    flex: 1;
    min-width: 0;
    font: inherit;
    font-size: 13px;
    padding: 4px 6px;
    border: 1px solid var(--galatsa-border, #cbd5e1);
    border-radius: 6px;
  }
  ul {
    list-style: none;
    margin: 12px 0 0;
    padding: 0;
    display: grid;
    gap: 10px;
  }
  li {
    display: grid;
    gap: 4px;
  }
  .picture {
    aspect-ratio: 240 / 160;
    background: var(--galatsa-subtle, #f1f5f9);
    border: 1px solid var(--galatsa-border, #e2e8f0);
    border-radius: 6px;
    overflow: hidden;
    cursor: grab;
  }
  .picture img {
    width: 100%;
    height: 100%;
    object-fit: contain;
    display: block;
  }
  .name {
    font-size: 13px;
    font-weight: 600;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  button {
    font: inherit;
    font-size: 12px;
    padding: 3px 8px;
    border: 1px solid var(--galatsa-border, #cbd5e1);
    border-radius: 6px;
    background: var(--galatsa-surface, #fff);
    color: inherit;
    cursor: pointer;
  }
  button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .take {
    margin-bottom: 8px;
  }
  .problem {
    color: #b91c1c;
  }
</style>
