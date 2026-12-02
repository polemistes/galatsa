<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  Take from another presentation (docs/adr/0044-library-part-2.md): choose a
  stored presentation, then frames and elements at its top (each with
  everything in it), and insert them here as a paste does. The other
  presentation is read, never opened or changed. A modal dialog: Escape or
  "Cancel" closes it, and the canvas gets the keyboard back.
-->
<script lang="ts">
  import type { DocumentSnapshot, ElementId } from "@galatsa/core";
  import type { StoredDocument } from "@galatsa/storage";
  import type { EditorApp } from "../app.ts";
  import type { EditorDocument } from "../document.ts";
  import type { Editor } from "../editor.ts";
  import { displayName } from "../library.ts";
  import { fragmentFrom, insertFragment, topItems, type TopItem } from "../reusables.ts";
  import { FRAME_SECTION_LABEL } from "./properties.ts";
  import { translator } from "./reactive.ts";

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

  let dialog: HTMLDialogElement | undefined = $state();
  let others = $state<StoredDocument[] | null>(null);
  let chosen = $state<StoredDocument | null>(null);
  let snapshot = $state<DocumentSnapshot | null>(null);
  let items = $state<TopItem[]>([]);
  let picked = $state<Record<string, boolean>>({});
  let status = $state<string | null>(null);
  let busy = $state(false);

  $effect(() => {
    if (dialog !== undefined && !dialog.open) dialog.showModal();
  });

  async function load(): Promise<void> {
    const listed = await app.library.list().catch(() => []);
    others = listed.filter((d) => d.slot !== doc.session.slot);
  }
  void load();

  async function choose(other: StoredDocument): Promise<void> {
    busy = true;
    status = null;
    chosen = other;
    snapshot = await app.storage.readDocument(other.slot).catch(() => null);
    busy = false;
    if (snapshot === null) {
      status = t("editor:takeFrom.unreadable");
      items = [];
      return;
    }
    items = topItems(snapshot);
    picked = {};
  }

  function itemLabel(item: TopItem): string {
    if (item.name.trim() !== "") return item.name;
    if (item.frame) return t(FRAME_SECTION_LABEL);
    const type = editor.host.elementType(item.type);
    return type !== undefined ? t(type.view.label) : item.type;
  }

  function insert(): void {
    if (snapshot === null) return;
    const ids = items
      .filter((item) => picked[item.id])
      .map((item) => item.id as ElementId);
    if (ids.length === 0) return;
    if (insertFragment(editor, fragmentFrom(snapshot, ids))) dialog?.close();
    else status = t("editor:takeFrom.failed");
  }

  const count = $derived(items.filter((item) => picked[item.id]).length);
</script>

<dialog
  class="take-from"
  aria-labelledby="galatsa-take-from-title"
  aria-busy={busy}
  bind:this={dialog}
  {onclose}
>
  <h2 id="galatsa-take-from-title">{t("editor:takeFrom.title")}</h2>
  {#if chosen === null}
    <p>{t("editor:takeFrom.choose")}</p>
    {#if others === null}
      <p>{t("editor:takeFrom.loading")}</p>
    {:else if others.length === 0}
      <p data-id="take-from-none">{t("editor:takeFrom.none")}</p>
    {:else}
      <ul class="presentations">
        {#each others as other (other.slot)}
          <li>
            <button
              type="button"
              data-slot={other.slot}
              disabled={busy}
              onclick={() => void choose(other)}
            >
              {displayName(other, t)}
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  {:else}
    <p>
      {t("editor:takeFrom.from", { name: displayName(chosen, t) })}
      <button type="button" class="link" onclick={() => (chosen = null)}>
        {t("editor:takeFrom.another")}
      </button>
    </p>
    {#if items.length === 0 && status === null}
      <p>{t("editor:takeFrom.empty")}</p>
    {:else}
      <ul class="items">
        {#each items as item (item.id)}
          <li>
            <label>
              <input type="checkbox" data-item={item.id} bind:checked={picked[item.id]} />
              <span class:frame={item.frame}>{itemLabel(item)}</span>
            </label>
          </li>
        {/each}
      </ul>
    {/if}
  {/if}
  {#if status !== null}
    <p role="status" class="problem">{status}</p>
  {/if}
  <div class="buttons">
    {#if chosen !== null}
      <button
        type="button"
        class="primary"
        data-action="insert"
        disabled={busy || count === 0}
        onclick={insert}
      >
        {t("editor:takeFrom.insert", { count })}
      </button>
    {/if}
    <button type="button" data-action="close" onclick={() => dialog?.close()}>
      {t("editor:takeFrom.cancel")}
    </button>
  </div>
</dialog>

<style>
  dialog {
    pointer-events: auto;
    width: min(32rem, calc(100% - 32px));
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
    list-style: none;
    margin: 0;
    padding: 0;
    max-height: 45vh;
    overflow: auto;
    display: grid;
    gap: 4px;
  }
  .presentations button {
    width: 100%;
    text-align: left;
  }
  .items label {
    display: flex;
    gap: 8px;
    align-items: center;
    font-size: 14px;
  }
  .frame {
    font-weight: 600;
  }
  .buttons {
    display: flex;
    gap: 8px;
    justify-content: end;
    margin-top: 12px;
  }
  button {
    font: inherit;
    font-size: 13px;
    padding: 5px 10px;
    border: 1px solid var(--galatsa-border, #cbd5e1);
    border-radius: 6px;
    background: var(--galatsa-surface, #fff);
    color: inherit;
    cursor: pointer;
  }
  button.link {
    border: 0;
    padding: 0 4px;
    text-decoration: underline;
    background: none;
  }
  button.primary {
    background: #2563eb;
    border-color: #2563eb;
    color: #fff;
  }
  button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .problem {
    color: #b91c1c;
  }
</style>
