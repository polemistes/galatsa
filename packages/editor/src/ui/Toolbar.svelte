<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  The toolbar (docs/adr/0016): the tools, inserting a picture from a file,
  undo and redo, the commands that ask for a button (`toolbar`), opening and
  saving a presentation file, the start page with the stored presentations
  (docs/adr/0033-library.md), and the settings. Built from the extension host
  and the command registry (toolbar.ts), so what other extensions add appears
  here without a change. Every button has a tooltip with its shortcut.
-->
<script lang="ts">
  import { REUSABLES_PANEL } from "../reusables.ts";
  import { VERSIONS_DIALOG } from "../versions.ts";
  import { pickFileToOpen } from "@galatsa/storage";
  import { tick } from "svelte";
  import type { EditorApp } from "../app.ts";
  import type { EditorDocument } from "../document.ts";
  import { acceptFor } from "../dom.ts";
  import type { Editor } from "../editor.ts";
  import ExportMenu from "./ExportMenu.svelte";
  import OpenDialog from "./OpenDialog.svelte";
  import Icon from "./Icon.svelte";
  import { ICONS } from "./icons.ts";
  import SettingsDialog from "./SettingsDialog.svelte";
  import { editorChanges, translator, Watched } from "./reactive.ts";
  import {
    pressButton,
    shortcutText,
    toolbarModel,
    type ToolbarButton,
  } from "./toolbar.ts";

  let { app, editor, doc }: { app: EditorApp; editor: Editor; doc: EditorDocument } =
    $props();

  const i18n = $derived(app.i18n);
  const t = $derived(translator(i18n));
  const model = $derived(new Watched(editorChanges(editor), () => toolbarModel(editor)));
  const toolbar = $derived(model.current);
  const watchedDoc = $derived(new Watched(doc, () => doc.state));
  const info = $derived(watchedDoc.current);
  const busy = $derived(info.phase !== "open" || info.savingFile);
  const canImport = $derived(editor.canImport && acceptFor(editor) !== "");

  /** The open dialog: shown before a file replaces work not saved to a file. */
  let asking = $state(false);
  /** The settings dialog is open. */
  let settingsOpen = $state(false);

  /** The menu of ways to present is open. */
  let presentOpen = $state(false);
  let presentMenu = $state<HTMLElement | null>(null);
  let presentMore = $state<HTMLElement | null>(null);

  function menuItems(): HTMLElement[] {
    return presentMenu === null
      ? []
      : [...presentMenu.querySelectorAll<HTMLElement>("[role=menuitem]:not([disabled])")];
  }

  async function openPresentMenu(focusFirst: boolean): Promise<void> {
    presentOpen = true;
    await tick();
    if (focusFirst) menuItems()[0]?.focus();
  }

  function closePresentMenu(focusButton: boolean): void {
    presentOpen = false;
    if (focusButton) presentMore?.focus();
  }

  /** A way to present chosen in the menu. */
  function presentWith(button: ToolbarButton): void {
    presentOpen = false;
    press(button);
  }

  function moreKey(event: KeyboardEvent): void {
    if (event.key === "Escape" && presentOpen) {
      event.preventDefault();
      event.stopPropagation();
      closePresentMenu(true);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      void openPresentMenu(true);
    }
  }

  /** The menu: the arrows go round its entries, Escape and Tab close it. */
  function menuKey(event: KeyboardEvent): void {
    const items = menuItems();
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      items[(at + step + items.length) % items.length]?.focus();
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      items[event.key === "Home" ? 0 : items.length - 1]?.focus();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closePresentMenu(true);
    } else if (event.key === "Tab") closePresentMenu(false);
  }

  /** A press outside the open menu closes it. */
  function windowDown(event: PointerEvent): void {
    if (!presentOpen) return;
    const target = event.target as Node | null;
    if (
      target !== null &&
      (presentMenu?.contains(target) || presentMore?.contains(target))
    )
      return;
    presentOpen = false;
  }

  function tooltip(label: string, shortcut: string | null): string {
    const text = t(label);
    if (shortcut === null) return text;
    return t("editor:toolbar.tooltip", {
      label: text,
      shortcut: shortcutText(shortcut, editor.platform, (key) => t(key)),
    });
  }

  function buttonTooltip(button: ToolbarButton): string {
    return tooltip(button.description ?? button.label, button.shortcut);
  }

  function press(button: ToolbarButton): void {
    pressButton(editor, button);
    editor.focusCanvas();
  }

  function insertFile(): void {
    const picker = document.createElement("input");
    picker.type = "file";
    picker.multiple = true;
    picker.accept = acceptFor(editor);
    picker.style.display = "none";
    picker.addEventListener("change", () => {
      const files = picker.files ? [...picker.files] : [];
      picker.remove();
      editor.focusCanvas();
      if (files.length > 0) void editor.importFiles(files);
    });
    picker.addEventListener("cancel", () => picker.remove());
    document.body.append(picker);
    picker.click();
  }

  /** Saves to the presentation's file if it has one the browser can write again, else asks where. */
  async function save(): Promise<void> {
    await doc.saveFile();
    editor.focusCanvas();
  }

  async function saveAs(): Promise<void> {
    await doc.saveAsFile();
    editor.focusCanvas();
  }

  const saveLabel = $derived(
    info.file !== null
      ? t("editor:toolbar.saveTo", { name: info.file })
      : t("editor:toolbar.save"),
  );

  /** The save button's tooltip, with Mod+S, which saves as it does (docs/adr/0026). */
  const saveTooltip = $derived.by(() => {
    const shortcut = toolbar.saveShortcut;
    return shortcut === null
      ? saveLabel
      : t("editor:toolbar.tooltip", {
          label: saveLabel,
          shortcut: shortcutText(shortcut, editor.platform, (key) => t(key)),
        });
  });

  function open(): void {
    if (doc.state.status.unsavedToFile) asking = true;
    else void chooseAndOpen();
  }

  /** Picks a file (from the click, which the browser asks for) and opens it. */
  async function chooseAndOpen(): Promise<void> {
    asking = false;
    let source;
    try {
      source = await pickFileToOpen(t("editor:file.type"));
    } catch (error) {
      console.error(error);
      editor.services.notices.show("editor:open.pickFailed");
      return;
    }
    if (source === null) return;
    let result;
    try {
      result = await app.openFile(source);
    } catch (error) {
      // Not a refusal the storage layer could name: say it, never silently.
      console.error(error);
      editor.services.notices.show("editor:open.readFailed");
      return;
    }
    if (!result.ok) doc.addNotices([result.problem]);
  }
</script>

<svelte:window onpointerdown={windowDown} />

{#snippet buttons(list: readonly ToolbarButton[])}
  {#each list as button (button.id)}
    <button
      type="button"
      data-id={button.id}
      title={buttonTooltip(button)}
      aria-label={t(button.label)}
      aria-pressed={button.pressed ?? undefined}
      disabled={!button.enabled}
      onclick={() => press(button)}
    >
      <Icon path={button.icon} />
    </button>
  {/each}
{/snippet}

<div class="galatsa-toolbar" role="toolbar" aria-label={t("editor:toolbar.label")}>
  <div class="group">
    <button
      type="button"
      data-id="editor/library"
      title={t("editor:library.open")}
      aria-label={t("editor:library.open")}
      disabled={busy}
      onclick={() => void app.showLibrary()}
    >
      <Icon path={ICONS["library"]!} />
    </button>
  </div>
  {#each toolbar.tools as group (group.key)}
    <div class="group">{@render buttons(group.buttons)}</div>
  {/each}
  {#if canImport}
    <div class="group">
      <button
        type="button"
        data-id="editor/insert-file"
        title={t("editor:toolbar.insertFile")}
        aria-label={t("editor:toolbar.insertFile")}
        disabled={editor.importing}
        onclick={insertFile}
      >
        <Icon path={ICONS["image"]!} />
      </button>
    </div>
  {/if}
  {#if toolbar.history !== null}
    <div class="group">{@render buttons(toolbar.history.buttons)}</div>
  {/if}
  {#each toolbar.commands as group (group.key)}
    <div class="group">{@render buttons(group.buttons)}</div>
  {/each}
  <div class="group">
    <button
      type="button"
      data-id="editor/open-file"
      title={t("editor:toolbar.open")}
      aria-label={t("editor:toolbar.open")}
      disabled={busy}
      onclick={open}
    >
      <Icon path={ICONS["open"]!} />
    </button>
    <button
      type="button"
      data-id="editor/save-file"
      title={saveTooltip}
      aria-label={saveLabel}
      disabled={busy}
      onclick={() => void save()}
    >
      <Icon path={ICONS["save"]!} />
    </button>
    {#if info.file !== null}
      <button
        type="button"
        data-id="editor/save-file-as"
        title={t("editor:toolbar.saveAs")}
        aria-label={t("editor:toolbar.saveAs")}
        disabled={busy}
        onclick={() => void saveAs()}
      >
        <Icon path={ICONS["save-as"]!} />
      </button>
    {/if}
    <button
      type="button"
      data-id="editor/reusables"
      title={t("editor:reusables.open")}
      aria-label={t("editor:reusables.open")}
      disabled={busy}
      onclick={() => editor.services.panels.open(REUSABLES_PANEL)}
    >
      <Icon path={ICONS["reusables"]!} />
    </button>
    <button
      type="button"
      data-id="editor/versions"
      title={t("editor:versions.open")}
      aria-label={t("editor:versions.open")}
      aria-haspopup="dialog"
      disabled={busy}
      onclick={() => editor.services.panels.open(VERSIONS_DIALOG)}
    >
      <Icon path={ICONS["history"]!} />
    </button>
    <ExportMenu {editor} disabled={busy} />
  </div>
  <div class="group">
    <button
      type="button"
      data-id="editor/settings"
      title={t("editor:settings.open")}
      aria-label={t("editor:settings.open")}
      aria-haspopup="dialog"
      onclick={() => (settingsOpen = true)}
    >
      <Icon path={ICONS["settings"]!} />
    </button>
  </div>
  {#if toolbar.present.length > 0}
    {@const main = toolbar.present[0]!}
    <div class="present">
      <button
        type="button"
        class="present-main"
        data-id={main.id}
        title={buttonTooltip(main)}
        disabled={!main.enabled}
        onclick={() => press(main)}
      >
        <Icon path={ICONS["present"]!} />
        <span>{t("editor:present.label")}</span>
      </button>
      {#if toolbar.present.length > 1}
        <button
          type="button"
          class="present-more"
          bind:this={presentMore}
          aria-haspopup="menu"
          aria-expanded={presentOpen}
          aria-label={t("editor:present.menu")}
          title={t("editor:present.menu")}
          onclick={() =>
            presentOpen ? closePresentMenu(false) : void openPresentMenu(true)}
          onkeydown={moreKey}
        >
          <Icon path={ICONS["menu-down"]!} />
        </button>
      {/if}
      {#if presentOpen}
        <div
          class="present-menu"
          role="menu"
          tabindex="-1"
          aria-label={t("editor:present.menu")}
          bind:this={presentMenu}
          onkeydown={menuKey}
        >
          {#each toolbar.present as button (button.id)}
            <button
              type="button"
              role="menuitem"
              tabindex="-1"
              data-id={button.id}
              disabled={!button.enabled}
              onclick={() => presentWith(button)}
            >
              <span>{t(button.label)}</span>
              {#if button.shortcut !== null}
                <span class="keys"
                  >{shortcutText(button.shortcut, editor.platform, (key) => t(key))}</span
                >
              {/if}
            </button>
          {/each}
        </div>
      {/if}
    </div>
  {/if}
</div>

{#if settingsOpen}
  <SettingsDialog {app} onclose={() => (settingsOpen = false)} />
{/if}

{#if asking}
  <OpenDialog
    {t}
    {info}
    {busy}
    onsave={() => void doc.saveFile()}
    onopen={() => void chooseAndOpen()}
    onclose={() => (asking = false)}
  />
{/if}

<style>
  .galatsa-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
  }
  .group {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .group + .group {
    padding-inline-start: 4px;
    border-inline-start: 1px solid #e2e8f0;
  }
  .galatsa-toolbar button {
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
  .galatsa-toolbar button:hover:not([disabled]) {
    background: #f1f5f9;
  }
  .galatsa-toolbar button:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 1px;
  }
  .galatsa-toolbar button[aria-pressed="true"] {
    background: #dbeafe;
    border-color: #93c5fd;
    color: #1d4ed8;
  }
  .galatsa-toolbar button[disabled] {
    color: #94a3b8;
    cursor: default;
  }
  /* The ways to present, at the end of the bar. */
  .present {
    position: relative;
    display: flex;
    margin-inline-start: auto;
  }
  .galatsa-toolbar .present-main {
    display: flex;
    gap: 6px;
    width: auto;
    padding: 0 12px 0 10px;
    background: #2563eb;
    border-color: #2563eb;
    color: #fff;
    font: inherit;
    font-weight: 600;
    border-start-end-radius: 0;
    border-end-end-radius: 0;
  }
  .galatsa-toolbar .present-main:only-child {
    border-radius: 6px;
  }
  .galatsa-toolbar .present-main:hover:not([disabled]),
  .galatsa-toolbar .present-more:hover:not([disabled]) {
    background: #1d4ed8;
  }
  .galatsa-toolbar .present-more {
    width: 26px;
    background: #2563eb;
    border-color: #2563eb;
    border-inline-start-color: #93c5fd;
    color: #fff;
    border-start-start-radius: 0;
    border-end-start-radius: 0;
  }
  .galatsa-toolbar .present-main[disabled] {
    background: #94a3b8;
    border-color: #94a3b8;
    color: #fff;
  }
  .present-menu {
    position: absolute;
    top: calc(100% + 4px);
    right: 0;
    z-index: 2;
    display: flex;
    flex-direction: column;
    min-width: 16rem;
    padding: 4px;
    background: #fff;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
  }
  .galatsa-toolbar .present-menu button {
    display: flex;
    justify-content: space-between;
    gap: 16px;
    width: auto;
    height: auto;
    padding: 6px 10px;
    font: inherit;
    text-align: start;
  }
  .present-menu .keys {
    color: #64748b;
  }
</style>
