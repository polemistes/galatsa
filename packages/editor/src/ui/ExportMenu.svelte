<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  The toolbar's export menu (docs/adr/0031-export.md): a button that lists
  the exporters of the current mode, by name, as the extension host has them,
  so that an exporter an extension adds appears here without a change. An
  entry opens the export dialog with that exporter chosen. The arrow keys go
  round the entries; Escape and Tab close the menu.
-->
<script lang="ts">
  import { tick } from "svelte";
  import type { Editor } from "../editor.ts";
  import { SHELL } from "../shell-commands.ts";
  import Icon from "./Icon.svelte";
  import { ICONS } from "./icons.ts";
  import { editorChanges, translator, Watched } from "./reactive.ts";

  let { editor, disabled = false }: { editor: Editor; disabled?: boolean } = $props();

  const t = $derived(translator(editor.i18n));
  const exporters = $derived(
    new Watched(editorChanges(editor), () => editor.host.exporters(editor.mode)),
  );
  const list = $derived(exporters.current);

  let open = $state(false);
  let menu = $state<HTMLElement | null>(null);
  let button = $state<HTMLElement | null>(null);

  function items(): HTMLElement[] {
    return menu === null
      ? []
      : [...menu.querySelectorAll<HTMLElement>("[role=menuitem]:not([disabled])")];
  }

  async function show(focusFirst: boolean): Promise<void> {
    open = true;
    await tick();
    if (focusFirst) items()[0]?.focus();
  }

  function hide(focusButton: boolean): void {
    open = false;
    if (focusButton) button?.focus();
  }

  function choose(id: string): void {
    open = false;
    editor.run(SHELL.export, { exporter: id });
  }

  function buttonKey(event: KeyboardEvent): void {
    if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      hide(true);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      void show(true);
    }
  }

  function menuKey(event: KeyboardEvent): void {
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      all[(at + step + all.length) % all.length]?.focus();
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      all[event.key === "Home" ? 0 : all.length - 1]?.focus();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      hide(true);
    } else if (event.key === "Tab") hide(false);
  }

  /** A press outside the open menu closes it. */
  function windowDown(event: PointerEvent): void {
    if (!open) return;
    const target = event.target as Node | null;
    if (target !== null && (menu?.contains(target) || button?.contains(target))) return;
    open = false;
  }
</script>

<svelte:window onpointerdown={windowDown} />

{#if list.length > 0}
  <div class="export">
    <button
      type="button"
      data-id="editor/export-menu"
      bind:this={button}
      title={t("editor:export.menu")}
      aria-label={t("editor:export.menu")}
      aria-haspopup="menu"
      aria-expanded={open}
      {disabled}
      onclick={() => (open ? hide(false) : void show(true))}
      onkeydown={buttonKey}
    >
      <Icon path={ICONS["export"]!} />
    </button>
    {#if open}
      <div
        class="menu"
        role="menu"
        tabindex="-1"
        aria-label={t("editor:export.menu")}
        bind:this={menu}
        onkeydown={menuKey}
      >
        {#each list as exporter (exporter.id)}
          <button
            type="button"
            role="menuitem"
            tabindex="-1"
            data-id={exporter.id}
            onclick={() => choose(exporter.id)}
          >
            {t(exporter.definition.label)}
          </button>
        {/each}
        <button
          type="button"
          role="menuitem"
          tabindex="-1"
          class="separated"
          data-id="editor/assets"
          onclick={() => {
            open = false;
            editor.run(SHELL.assets);
          }}
        >
          {t("editor:assets.open")}
        </button>
      </div>
    {/if}
  </div>
{/if}

<style>
  .separated {
    border-top: 1px solid var(--galatsa-border, #e2e8f0);
  }
  .export {
    position: relative;
    display: flex;
  }
  .export > button {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    padding: 0;
    border: 1px solid transparent;
    border-radius: 6px;
    background: none;
    color: #1e293b;
    cursor: pointer;
  }
  .export > button:hover:not([disabled]) {
    background: #f1f5f9;
  }
  .export button:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 1px;
  }
  .export > button[disabled] {
    color: #94a3b8;
    cursor: default;
  }
  .menu {
    position: absolute;
    top: calc(100% + 4px);
    left: 0;
    z-index: 2;
    display: flex;
    flex-direction: column;
    min-width: 14rem;
    padding: 4px;
    background: #fff;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
  }
  .menu button {
    padding: 6px 10px;
    border: none;
    border-radius: 4px;
    background: none;
    color: #1e293b;
    font: inherit;
    text-align: start;
    cursor: pointer;
  }
  .menu button:hover,
  .menu button:focus {
    background: #f1f5f9;
  }
</style>
