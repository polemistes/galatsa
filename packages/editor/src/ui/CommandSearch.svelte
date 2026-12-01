<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  The command search (command-search.ts, docs/adr/0026): a box at the top of
  the window where the user types part of a command's name and picks the
  command, each with the shortcut that reaches it. It works with the keyboard
  alone: the arrow keys (and Home, End, Page Up, Page Down) move in the list,
  Enter runs the command, Escape closes the search, and the canvas gets the
  keyboard back. A click on a command runs it too. A modal dialog: the
  keyboard stays in it.
-->
<script lang="ts">
  import type { Editor } from "../editor.ts";
  import {
    filterEntries,
    runEntry,
    searchEntries,
    type SearchEntry,
  } from "./command-search.ts";
  import { translator } from "./reactive.ts";
  import { shortcutText } from "./toolbar.ts";

  let { editor, onclose }: { editor: Editor; onclose: () => void } = $props();

  const t = $derived(translator(editor.i18n));
  /** What the search offers: read once, when it opens, for the selection then. */
  const entries = $derived(searchEntries(editor));

  let query = $state("");
  let active = $state(0);
  let dialog: HTMLDialogElement | undefined = $state();
  let input: HTMLInputElement | undefined = $state();
  let list: HTMLElement | undefined = $state();

  const shown = $derived(filterEntries(entries, query, (label) => t(label)));
  const current = $derived(shown[Math.min(active, shown.length - 1)] ?? null);

  $effect(() => {
    if (dialog !== undefined && !dialog.open) {
      dialog.showModal();
      input?.focus();
    }
  });

  // The entry chosen with the keys is kept in sight.
  $effect(() => {
    const index = shown.indexOf(current as SearchEntry);
    list
      ?.querySelector<HTMLElement>(`[data-index="${index}"]`)
      ?.scrollIntoView({ block: "nearest" });
  });

  function optionId(index: number): string {
    return `galatsa-search-option-${index}`;
  }

  /**
   * Closes the search. The modal dialog is closed first, so that the canvas
   * can take the keyboard back: nothing outside an open modal dialog can.
   */
  function close(): void {
    if (dialog?.open === true) dialog.close();
    onclose();
  }

  /** Closes the search and runs the entry, if it can run now. */
  function choose(entry: SearchEntry | null): void {
    if (entry === null || !entry.enabled) return;
    close();
    runEntry(editor, entry);
  }

  function keydown(event: KeyboardEvent): void {
    if (event.isComposing) return;
    const last = shown.length - 1;
    const page = 8;
    const moves: Record<string, () => number> = {
      ArrowDown: () => (active >= last ? 0 : active + 1),
      ArrowUp: () => (active <= 0 ? last : active - 1),
      PageDown: () => Math.min(last, active + page),
      PageUp: () => Math.max(0, active - page),
    };
    const move = moves[event.key];
    if (move !== undefined && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      if (last >= 0) active = move();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      choose(current);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }
    // The keyboard stays in the box: Tab has nowhere else to go.
    if (event.key === "Tab") event.preventDefault();
  }

  function typed(event: Event): void {
    query = (event.currentTarget as HTMLInputElement).value;
    active = 0;
  }

  function shortcut(entry: SearchEntry): string {
    return entry.shortcut === null
      ? ""
      : shortcutText(entry.shortcut, editor.platform, (key) => t(key));
  }
</script>

<dialog
  bind:this={dialog}
  class="galatsa-command-search"
  aria-label={t("editor:search.label")}
  oncancel={(event) => {
    event.preventDefault();
    close();
  }}
  onclick={(event) => {
    // A click beside the box, on the backdrop, closes it; one on its edge
    // (the dialog itself, inside its box) does not.
    if (event.target !== dialog || dialog === undefined) return;
    const box = dialog.getBoundingClientRect();
    const inside =
      event.clientX >= box.left &&
      event.clientX <= box.right &&
      event.clientY >= box.top &&
      event.clientY <= box.bottom;
    if (!inside) close();
  }}
>
  <input
    bind:this={input}
    type="text"
    role="combobox"
    aria-expanded="true"
    aria-controls="galatsa-search-list"
    aria-autocomplete="list"
    aria-activedescendant={current === null
      ? undefined
      : optionId(shown.indexOf(current))}
    aria-label={t("editor:search.label")}
    placeholder={t("editor:search.placeholder")}
    autocomplete="off"
    spellcheck="false"
    value={query}
    oninput={typed}
    onkeydown={keydown}
  />
  <ul
    id="galatsa-search-list"
    role="listbox"
    bind:this={list}
    aria-label={t("editor:search.label")}
  >
    {#each shown as entry, index (entry.kind + entry.id)}
      <li
        id={optionId(index)}
        role="option"
        data-index={index}
        data-id={entry.id}
        aria-selected={entry === current}
        aria-disabled={!entry.enabled}
        class:current={entry === current}
        class:disabled={!entry.enabled}
        onpointerdown={(event) => {
          // The box keeps the keyboard: a press on an entry does not take it.
          event.preventDefault();
        }}
        onpointerup={(event) => {
          if (event.button === 0) choose(entry);
        }}
        onpointermove={() => (active = index)}
      >
        <span class="name">
          {t(entry.label)}
          {#if entry.kind === "tool"}
            <span class="tag">{t("editor:search.tool")}</span>
          {:else if entry.kind === "exporter"}
            <span class="tag">{t("editor:search.exporter")}</span>
          {/if}
          {#if !entry.enabled}
            <span class="tag">{t("editor:search.unavailable")}</span>
          {/if}
        </span>
        {#if entry.shortcut !== null}
          <kbd>{shortcut(entry)}</kbd>
        {/if}
      </li>
    {/each}
  </ul>
  {#if shown.length === 0}
    <p class="none" role="status">{t("editor:search.none")}</p>
  {/if}
</dialog>

<style>
  dialog {
    /* The interface's layer lets presses through to the canvas; the dialog takes them. */
    pointer-events: auto;
    margin: 64px auto auto;
    width: min(34rem, calc(100% - 32px));
    max-height: min(28rem, calc(100% - 96px));
    padding: 8px;
    border: 1px solid #cbd5e1;
    border-radius: 8px;
    background: #fff;
    color: #1e293b;
    box-shadow: 0 8px 24px rgba(15, 23, 42, 0.25);
    font:
      14px/1.4 system-ui,
      sans-serif;
    flex-direction: column;
  }
  dialog[open] {
    display: flex;
  }
  dialog::backdrop {
    background: rgba(15, 23, 42, 0.15);
  }
  input {
    box-sizing: border-box;
    width: 100%;
    padding: 8px 10px;
    border: 1px solid #94a3b8;
    border-radius: 6px;
    font: inherit;
    font-size: 15px;
  }
  input:focus {
    outline: 2px solid #2563eb;
    outline-offset: -1px;
  }
  ul {
    list-style: none;
    margin: 6px 0 0;
    padding: 0;
    overflow-y: auto;
  }
  li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 6px 10px;
    border-radius: 6px;
    cursor: default;
  }
  li.current {
    background: #dbeafe;
  }
  li.disabled {
    color: #94a3b8;
  }
  .tag {
    margin-left: 6px;
    font-size: 12px;
    color: #64748b;
  }
  kbd {
    font: inherit;
    font-size: 12px;
    color: #475569;
    white-space: nowrap;
  }
  .none {
    margin: 8px 10px;
    color: #64748b;
  }
</style>
