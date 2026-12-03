<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  A toolbar button with a menu (docs/adr/0047): the menu of a group of tools
  shown as one button in advanced mode, and the Insert menu. The arrow keys
  go round the entries, Home and End to the first and last; Escape closes the
  menu and Tab leaves it; a press outside closes it.
-->
<script lang="ts" module>
  export interface MenuEntry {
    readonly id: string;
    readonly label: string;
    /** The icon's SVG path, or null for none. */
    readonly icon: string | null;
    /** The shortcut as the keys are marked, or null. */
    readonly keys: string | null;
    readonly pressed: boolean | null;
    readonly disabled: boolean;
    run(): void;
  }
</script>

<script lang="ts">
  import { tick } from "svelte";
  import Icon from "./Icon.svelte";

  let {
    label,
    icon,
    entries,
    dataId,
    arrow = false,
    disabled = false,
  }: {
    /** The button's name (and the menu's). */
    label: string;
    /** The button's icon: the arrow of a split button when `arrow`. */
    icon: string;
    entries: readonly MenuEntry[];
    dataId: string;
    /** A narrow arrow next to another button rather than a button of its own. */
    arrow?: boolean;
    disabled?: boolean;
  } = $props();

  let open = $state(false);
  let menu = $state<HTMLElement | null>(null);
  let button = $state<HTMLElement | null>(null);

  function items(): HTMLElement[] {
    return menu === null
      ? []
      : [...menu.querySelectorAll<HTMLElement>("[role^=menuitem]:not([disabled])")];
  }

  async function show(): Promise<void> {
    open = true;
    await tick();
    const list = items();
    (
      list.find((item) => item.getAttribute("aria-checked") === "true") ?? list[0]
    )?.focus();
  }

  function hide(focusButton: boolean): void {
    open = false;
    if (focusButton) button?.focus();
  }

  function choose(entry: MenuEntry): void {
    open = false;
    entry.run();
  }

  function buttonKey(event: KeyboardEvent): void {
    if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      hide(true);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      void show();
    }
  }

  function menuKey(event: KeyboardEvent): void {
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      list[(at + step + list.length) % list.length]?.focus();
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      list[event.key === "Home" ? 0 : list.length - 1]?.focus();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      hide(true);
    } else if (event.key === "Tab") hide(false);
  }

  function windowDown(event: PointerEvent): void {
    if (!open) return;
    const target = event.target as Node | null;
    if (target !== null && (menu?.contains(target) || button?.contains(target))) return;
    open = false;
  }
</script>

<svelte:window onpointerdown={windowDown} />

<div class="galatsa-toolbar-menu">
  <button
    type="button"
    class:arrow
    data-id={dataId}
    bind:this={button}
    title={label}
    aria-label={label}
    aria-haspopup="menu"
    aria-expanded={open}
    {disabled}
    onclick={() => (open ? hide(false) : void show())}
    onkeydown={buttonKey}
  >
    <Icon path={icon} />
  </button>
  {#if open}
    <div
      class="menu"
      role="menu"
      tabindex="-1"
      aria-label={label}
      bind:this={menu}
      onkeydown={menuKey}
    >
      {#each entries as entry (entry.id)}
        <button
          type="button"
          role={entry.pressed === null ? "menuitem" : "menuitemradio"}
          aria-checked={entry.pressed ?? undefined}
          tabindex="-1"
          data-id={entry.id}
          disabled={entry.disabled}
          onclick={() => choose(entry)}
        >
          {#if entry.icon !== null}<Icon path={entry.icon} />{/if}
          <span class="label">{entry.label}</span>
          {#if entry.keys !== null}<span class="keys">{entry.keys}</span>{/if}
        </button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .galatsa-toolbar-menu {
    position: relative;
    display: flex;
  }
  .galatsa-toolbar-menu > button {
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
  .galatsa-toolbar-menu > button.arrow {
    width: 16px;
    margin-inline-start: -2px;
  }
  .galatsa-toolbar-menu > button:hover:not([disabled]),
  .galatsa-toolbar-menu > button[aria-expanded="true"] {
    background: #f1f5f9;
  }
  .galatsa-toolbar-menu > button:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 1px;
  }
  .galatsa-toolbar-menu > button[disabled] {
    color: #94a3b8;
    cursor: default;
  }
  .menu {
    position: absolute;
    top: calc(100% + 4px);
    inset-inline-start: 0;
    z-index: 3;
    display: flex;
    flex-direction: column;
    min-width: 12rem;
    padding: 4px;
    background: #fff;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
  }
  .menu button {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 10px 4px 6px;
    border: 1px solid transparent;
    border-radius: 4px;
    background: none;
    color: #1e293b;
    font: inherit;
    text-align: start;
    cursor: pointer;
  }
  .menu button:hover:not([disabled]),
  .menu button:focus-visible {
    background: #f1f5f9;
    outline: none;
  }
  .menu button[aria-checked="true"] {
    background: #dbeafe;
    color: #1d4ed8;
  }
  .menu button[disabled] {
    color: #94a3b8;
    cursor: default;
  }
  .label {
    flex: 1;
  }
  .keys {
    color: #64748b;
  }
</style>
