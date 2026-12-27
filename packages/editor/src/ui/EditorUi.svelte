<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  The editor's interface around the canvas: the toolbar across the top
  (docs/adr/0016), the start column with the panels that ask for it (the
  path panel) and the properties column at the end, each as wide as the user
  dragged it and folded away where the user folded it (docs/adr/0018); the
  zoom controls at the canvas's lower right corner, the save status and the
  storage layer's notices, the recovery offers at start (docs/adr/0006,
  section 7.1), extensions that were not loaded, and shortcut conflicts; the
  quick guide, and on an empty canvas an offer to read it (docs/adr/0029); the
  export dialog (docs/adr/0031-export.md); the start page with the stored
  presentations (docs/adr/0033-library.md). The
  canvas lies between the columns, under none of them.
-->
<script lang="ts">
  import { noticeText } from "@galatsa/storage";
  import { tick } from "svelte";
  import type { EditorApp } from "../app.ts";
  import type { Editor } from "../editor.ts";
  import type { Example } from "../examples.ts";
  import {
    END_PANEL_WIDTH_SETTING,
    FOLDED_PANELS_SETTING,
    PANEL_MAX_WIDTH,
    PANEL_MIN_WIDTH,
    GUIDE_OFFER_SETTING,
    START_PANEL_WIDTH_SETTING,
  } from "../user-settings.ts";
  import { BACKGROUND_DIALOG } from "../background.ts";
  import AssetsDialog from "./AssetsDialog.svelte";
  import ReusablesPanel from "./ReusablesPanel.svelte";
  import TakeFromDialog from "./TakeFromDialog.svelte";
  import { REUSABLES_PANEL, TAKE_FROM_DIALOG } from "../reusables.ts";
  import VersionsDialog from "./VersionsDialog.svelte";
  import { VERSIONS_DIALOG } from "../versions.ts";
  import BackgroundDialog from "./BackgroundDialog.svelte";
  import CommandSearch from "./CommandSearch.svelte";
  import { ASSETS_DIALOG } from "../assets-panel.ts";
  import { COMMAND_SEARCH, GUIDE, SAVE_REQUEST } from "../shell-commands.ts";
  import ExportDialog from "./ExportDialog.svelte";
  import FloatingPanels from "./FloatingPanels.svelte";
  import GuideDialog from "./GuideDialog.svelte";
  import LibraryPage from "./LibraryPage.svelte";
  import ContextMenu from "./ContextMenu.svelte";
  import DocumentBar from "./DocumentBar.svelte";
  import EditorNotice from "./EditorNotice.svelte";
  import ImportStatus from "./ImportStatus.svelte";
  import Icon from "./Icon.svelte";
  import { ICONS, iconPath } from "./icons.ts";
  import Panels from "./Panels.svelte";
  import { applyFolded, columnPanels, foldedAfter, panelChanges } from "./panels.ts";
  import Problems from "./Problems.svelte";
  import Properties from "./Properties.svelte";
  import RecoveryDialog from "./RecoveryDialog.svelte";
  import SelectionToolbar from "./SelectionToolbar.svelte";
  import TextToolbar from "./TextToolbar.svelte";
  import Splitter from "./Splitter.svelte";
  import Toolbar from "./Toolbar.svelte";
  import ZoomControls from "./ZoomControls.svelte";
  import { editorChanges, translator, Watched } from "./reactive.ts";

  let { app }: { app: EditorApp } = $props();

  const i18n = $derived(app.i18n);
  const t = $derived(translator(i18n));
  const watched = $derived(new Watched(app, () => app.state));
  const appState = $derived(watched.current);
  const offer = $derived(appState.phase === "recovery" ? appState.offers[0] : undefined);
  /** The toolbar and the side columns are shown while a document is edited. */
  const shell = $derived(
    appState.phase === "editing" &&
      appState.document !== null &&
      appState.editor !== null,
  );
  const shellEditor = $derived(shell ? appState.editor : null);

  // The columns' widths: the user's settings (which another tab may change),
  // or the width being dragged now.
  const settings = $derived(app.settings);
  const stored = $derived(
    new Watched(settings, () => ({
      start: settings.get(START_PANEL_WIDTH_SETTING),
      end: settings.get(END_PANEL_WIDTH_SETTING),
    })),
  );
  let dragging = $state<{ start: number | null; end: number | null }>({
    start: null,
    end: null,
  });
  let windowWidth = $state(1280);
  /** No column takes more than 40 % of the window, nor less than the narrowest. */
  const widest = $derived(
    Math.max(PANEL_MIN_WIDTH, Math.min(PANEL_MAX_WIDTH, Math.floor(windowWidth * 0.4))),
  );
  /** The narrow edge of a folded start column, in CSS pixels. */
  const STRIP = 40;
  /**
   * The columns' widths: as the user wants them, but always leaving the
   * canvas at least 320 pixels or 30 % of the window; on a narrow window
   * both are made narrower in proportion, below the narrowest if need be.
   */
  const widths = $derived.by(() => {
    const start =
      startState === "open"
        ? Math.min(widest, dragging.start ?? stored.current.start)
        : 0;
    const end = Math.min(widest, dragging.end ?? stored.current.end);
    const canvas = Math.max(320, Math.floor(windowWidth * 0.3));
    const room = Math.max(
      0,
      windowWidth - canvas - (startState === "folded" ? STRIP : 0),
    );
    const scale = start + end > room ? room / (start + end) : 1;
    return { start: Math.floor(start * scale), end: Math.floor(end * scale) };
  });
  const startWidth = $derived(widths.start);
  const endWidth = $derived(widths.end);

  // Which panels of the start column are open: the user's setting when an
  // editor is shown, and remembered when the user folds or unfolds one.
  $effect(() => {
    const editor = shellEditor;
    if (editor === null) return;
    applyFolded(editor, settings.get(FOLDED_PANELS_SETTING));
    return editor.subscribe((change) => {
      if (change !== "panels") return;
      const before = settings.get(FOLDED_PANELS_SETTING);
      const after = foldedAfter(editor, before);
      if (JSON.stringify(after) !== JSON.stringify(before))
        settings.set(FOLDED_PANELS_SETTING, after);
    });
  });

  const start = $derived.by(() => {
    const editor = shellEditor;
    if (editor === null) return null;
    return new Watched(panelChanges(editor), () => columnPanels(editor, "start"));
  });
  const startPanels = $derived(start?.current ?? { shown: [], folded: [] });

  // The background dialog, opened by "Change the background …" through the
  // panel service (docs/adr/0021).
  const backgroundDialog = $derived.by(() => {
    const editor = shellEditor;
    if (editor === null) return null;
    return new Watched(panelChanges(editor), () =>
      editor.services.panels.isOpen(BACKGROUND_DIALOG),
    );
  });
  const backgroundOpen = $derived(backgroundDialog?.current ?? false);

  // The presentation's image files (docs/adr/0037-file-size.md), through the
  // panel service.
  const assetsDialog = $derived.by(() => {
    const editor = shellEditor;
    if (editor === null) return null;
    return new Watched(panelChanges(editor), () =>
      editor.services.panels.isOpen(ASSETS_DIALOG),
    );
  });
  const assetsOpen = $derived(assetsDialog?.current ?? false);

  // The reusables and taking from another presentation (docs/adr/0044), through the panel service.
  const libraryPanels = $derived.by(() => {
    const editor = shellEditor;
    if (editor === null) return null;
    return new Watched(panelChanges(editor), () => ({
      reusables: editor.services.panels.isOpen(REUSABLES_PANEL),
      takeFrom: editor.services.panels.isOpen(TAKE_FROM_DIALOG),
    }));
  });
  const reusablesOpen = $derived(libraryPanels?.current.reusables ?? false);
  const takeFromOpen = $derived(libraryPanels?.current.takeFrom ?? false);
  // The version history (docs/adr/0043-version-history.md), through the panel service.
  const versionsDialog = $derived.by(() => {
    const editor = shellEditor;
    if (editor === null) return null;
    return new Watched(panelChanges(editor), () =>
      editor.services.panels.isOpen(VERSIONS_DIALOG),
    );
  });
  const versionsOpen = $derived(versionsDialog?.current ?? false);

  // The command search, opened by "Search for a command" (Mod+K, and its
  // button) through the panel service (docs/adr/0026).
  const commandSearch = $derived.by(() => {
    const editor = shellEditor;
    if (editor === null) return null;
    return new Watched(panelChanges(editor), () =>
      editor.services.panels.isOpen(COMMAND_SEARCH),
    );
  });
  const searchOpen = $derived(commandSearch?.current ?? false);

  // The export dialog, opened by "Export …" (the toolbar's export menu, the
  // command search) through the export service (docs/adr/0031-export.md).
  const exportDialog = $derived.by(() => {
    const editor = shellEditor;
    if (editor === null) return null;
    return new Watched(editor.exports, () => editor.exports.isOpen);
  });
  const exportOpen = $derived(exportDialog?.current ?? false);

  // The quick guide, opened by its command (F1, its button, the command
  // search) or from the offer on an empty canvas, through the panel service
  // (docs/adr/0029). Once it has been opened, the offer is not made again.
  const guide = $derived.by(() => {
    const editor = shellEditor;
    if (editor === null) return null;
    return new Watched(panelChanges(editor), () => editor.services.panels.isOpen(GUIDE));
  });
  const guideOpen = $derived(guide?.current ?? false);
  $effect(() => {
    if (guideOpen && settings.get(GUIDE_OFFER_SETTING))
      settings.set(GUIDE_OFFER_SETTING, false);
  });

  // The offer: while the presentation is empty and the user has neither
  // opened the guide nor turned the offer down.
  const offerWanted = $derived(
    new Watched(settings, () => settings.get(GUIDE_OFFER_SETTING)),
  );
  const canvasEmpty = $derived.by(() => {
    const editor = shellEditor;
    if (editor === null) return null;
    return new Watched(editorChanges(editor), () => {
      for (const id of editor.live.ids()) if (!editor.live.isGone(id)) return false;
      return true;
    });
  });
  // Not while the editor's notice is shown: they would take the same place.
  const noticeShown = $derived.by(() => {
    const editor = shellEditor;
    if (editor === null) return null;
    return new Watched(editor, () => editor.notice !== null);
  });
  // Nor while a tool has a panel there (choosing what a map shows).
  const over = $derived.by(() => {
    const editor = shellEditor;
    if (editor === null) return null;
    return new Watched(
      panelChanges(editor),
      () => columnPanels(editor, "over").shown.length > 0,
    );
  });
  const guideOffered = $derived(
    shellEditor !== null &&
      !guideOpen &&
      !(over?.current ?? false) &&
      offerWanted.current &&
      !(noticeShown?.current ?? false) &&
      (canvasEmpty?.current ?? false),
  );

  /** Opens an example from the guide; what was open is found on the start page. */
  async function openExample(editor: Editor, example: Example): Promise<void> {
    if ((await app.openExample(example)) === "absent")
      editor.services.notices.show("editor:examples.absent");
  }

  // F1 is the guide's wherever the keyboard is in the editor: on the canvas
  // (where the keyboard map runs the command too), in a panel, in a text being
  // edited, and in the guide itself, which stays open. The browser never gets
  // it, so it never opens its own help. Another dialog (the settings, the
  // command search) keeps the keyboard; a presentation has the page, and the
  // player keeps F1 from the browser itself.
  $effect(() => {
    const editor = shellEditor;
    if (editor === null) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "F1") return;
      event.preventDefault();
      if (editor.presenting !== null) return;
      if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
      if (editor.services.panels.isOpen(GUIDE)) return;
      if (document.querySelector("dialog[open]") !== null) return;
      editor.services.panels.open(GUIDE);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  // Mod+S (docs/adr/0026): the open presentation is saved, as the toolbar's
  // save button saves it.
  const saveRequest = $derived.by(() => {
    const editor = shellEditor;
    if (editor === null) return null;
    return new Watched(panelChanges(editor), () =>
      editor.services.panels.isOpen(SAVE_REQUEST),
    );
  });
  $effect(() => {
    const editor = shellEditor;
    const doc = appState.document;
    if (!(saveRequest?.current ?? false) || editor === null) return;
    editor.services.panels.close(SAVE_REQUEST);
    if (doc === null || doc.state.phase !== "open" || doc.state.savingFile) return;
    // Save: to the presentation's file when it has one, else asking where.
    void doc.saveFile().then(() => editor.focusCanvas());
  });
  /** The start column: its panels, a narrow edge to unfold them, or nothing. */
  const startState = $derived(
    startPanels.shown.length > 0
      ? "open"
      : startPanels.folded.length > 0
        ? "folded"
        : "none",
  );

  let bandHeight = $state(0);
  let zoomWidth = $state(0);
  const insets = $derived(
    shell
      ? {
          top: bandHeight,
          // The columns' widths as set, borders included, not as measured: a
          // measurement would move the canvas while the browser is telling
          // of sizes (a ResizeObserver loop).
          left: startState === "open" ? startWidth : startState === "folded" ? STRIP : 0,
          right: endWidth,
        }
      : { top: 0, left: 0, right: 0 },
  );

  // The canvas lies between the bars, never under them. The toolbar's height
  // is measured (it wraps on a narrow window), and a measurement arrives
  // while the browser tells of sizes: the canvas, which the browser measures
  // too, then takes its new height with the next frame, not in the middle of
  // that (it would be a ResizeObserver loop). The columns' widths are set,
  // not measured, and the canvas follows them at once.
  let appliedTop = 0;
  $effect(() => {
    const next = insets;
    if (next.top === appliedTop) {
      app.setStageInsets(next);
      return;
    }
    const frame = requestAnimationFrame(() => {
      appliedTop = next.top;
      app.setStageInsets(next);
    });
    return () => cancelAnimationFrame(frame);
  });

  let startColumn = $state<HTMLElement | undefined>();

  /**
   * Unfolds a panel. With the keyboard (the button pressed with Enter or
   * Space), the keyboard goes into the panel, to its first control, since
   * the button it was on goes away; after a click the canvas keeps it.
   */
  async function unfold(editor: Editor, id: string, event: MouseEvent): Promise<void> {
    editor.services.panels.open(id);
    if (event.detail !== 0) return;
    await tick();
    startColumn
      ?.querySelector<HTMLElement>(
        "button:not([disabled]), select, input, textarea, [tabindex='0']",
      )
      ?.focus();
  }
</script>

<svelte:window bind:innerWidth={windowWidth} />

<div
  class="layer"
  style:--galatsa-stage-top="{insets.top}px"
  style:--galatsa-stage-left="{insets.left}px"
  style:--galatsa-stage-right="{insets.right}px"
  style:--galatsa-corner-right="{shell ? zoomWidth + 16 + insets.right : 0}px"
>
  <!-- First, so that Tab from the canvas reaches it first. -->
  {#if shell && appState.editor !== null}
    <SelectionToolbar editor={appState.editor} />
    <TextToolbar editor={appState.editor} />
  {/if}
  {#if appState.noStorage}
    <div role="alert" class="card corner">{t("editor:status.noStorage")}</div>
  {/if}
  {#if appState.phase === "library"}
    <LibraryPage {app} />
  {/if}
  {#if appState.reading !== null}
    <!-- A file being read: its assets copied into the store and checked. -->
    <div role="status" class="card reading galatsa-reading">
      {t("editor:status.openingFile", {
        name: appState.reading.name,
        percent: appState.reading.percent,
      })}
      <button type="button" onclick={() => app.cancelOpen()}>
        {t("editor:action.cancelOpen")}
      </button>
    </div>
  {:else if appState.phase === "starting" || appState.phase === "opening"}
    <div role="status" class="card top">{t("editor:status.opening")}</div>
  {:else if appState.phase === "failed" && appState.problem !== null}
    <div role="alert" class="card top">{noticeText(i18n, appState.problem)}</div>
  {:else if appState.phase === "closed"}
    <div role="status" class="card top">{t("editor:status.closed")}</div>
  {/if}
  {#if appState.phase === "editing" && appState.document !== null}
    <DocumentBar {i18n} doc={appState.document} />
  {/if}
  {#if shell && appState.document !== null && appState.editor !== null}
    {@const editor = appState.editor}
    {#key editor}
      <div class="band" bind:offsetHeight={bandHeight}>
        <Toolbar {app} {editor} doc={appState.document} />
      </div>
      {#if startState !== "none"}
        <div
          class="column start"
          class:folded={startState === "folded"}
          style:width={startState === "open" ? `${startWidth}px` : undefined}
          bind:this={startColumn}
        >
          {#if startState === "open"}
            <div class="scroll start-scroll">
              <Panels {editor} column="start" />
            </div>
            <Splitter
              column="start"
              width={dragging.start ?? stored.current.start}
              min={PANEL_MIN_WIDTH}
              max={PANEL_MAX_WIDTH}
              label={t("editor:panels.resize", {
                name: t(startPanels.shown[0]!.definition.label),
              })}
              onchange={(width) => (dragging.start = width)}
              oncancel={() => (dragging.start = null)}
              oncommit={(width) => {
                settings.set(START_PANEL_WIDTH_SETTING, width);
                dragging.start = null;
              }}
            />
          {:else}
            <div class="strip">
              {#each startPanels.folded as panel (panel.id)}
                {@const name = t(panel.definition.label)}
                <button
                  type="button"
                  data-panel={panel.id}
                  title={t("editor:panels.unfold", { name })}
                  aria-label={t("editor:panels.unfold", { name })}
                  onclick={(event) => void unfold(editor, panel.id, event)}
                >
                  <Icon path={ICONS["unfold-start"]!} />
                  <Icon path={iconPath(panel.definition.icon, panel.id)} />
                </button>
              {/each}
            </div>
          {/if}
        </div>
      {/if}
      <div class="column end" style:width="{endWidth}px">
        <div class="scroll">
          <Panels {editor} column="first" />
          <Properties {editor} />
          <Panels {editor} column="end" />
        </div>
        <Splitter
          column="end"
          width={dragging.end ?? stored.current.end}
          min={PANEL_MIN_WIDTH}
          max={PANEL_MAX_WIDTH}
          label={t("editor:panels.resize", { name: t("editor:properties.label") })}
          onchange={(width) => (dragging.end = width)}
          oncancel={() => (dragging.end = null)}
          oncommit={(width) => {
            settings.set(END_PANEL_WIDTH_SETTING, width);
            dragging.end = null;
          }}
        />
      </div>
      <ZoomControls {editor} settings={app.settings} bind:width={zoomWidth} />
      <FloatingPanels {editor} />
    {/key}
  {/if}
  {#if backgroundOpen && shellEditor !== null}
    {@const editor = shellEditor}
    <BackgroundDialog
      {editor}
      onclose={() => {
        editor.services.panels.close(BACKGROUND_DIALOG);
        editor.focusCanvas();
      }}
    />
  {/if}
  {#if assetsOpen && shellEditor !== null}
    {@const editor = shellEditor}
    <AssetsDialog
      {editor}
      doc={appState.document}
      onclose={() => {
        editor.services.panels.close(ASSETS_DIALOG);
        editor.focusCanvas();
      }}
    />
  {/if}
  {#if reusablesOpen && shellEditor !== null && appState.document !== null}
    {@const editor = shellEditor}
    <ReusablesPanel
      {app}
      {editor}
      document={appState.document}
      onclose={() => {
        editor.services.panels.close(REUSABLES_PANEL);
        editor.focusCanvas();
      }}
    />
  {/if}
  {#if versionsOpen && shellEditor !== null && appState.document !== null}
    {@const editor = shellEditor}
    <VersionsDialog
      {app}
      {editor}
      document={appState.document}
      onclose={() => {
        editor.services.panels.close(VERSIONS_DIALOG);
        editor.focusCanvas();
      }}
    />
  {/if}
  {#if takeFromOpen && shellEditor !== null && appState.document !== null}
    {@const editor = shellEditor}
    <TakeFromDialog
      {app}
      {editor}
      document={appState.document}
      onclose={() => {
        editor.services.panels.close(TAKE_FROM_DIALOG);
        editor.focusCanvas();
      }}
    />
  {/if}
  {#if searchOpen && shellEditor !== null}
    {@const editor = shellEditor}
    <CommandSearch
      {editor}
      onclose={() => {
        editor.services.panels.close(COMMAND_SEARCH);
        // Back to the text being edited, if one is; otherwise the canvas.
        if (editor.textEdit.id !== null) editor.textEdit.focus();
        else editor.focusCanvas();
      }}
    />
  {/if}
  {#if exportOpen && shellEditor !== null}
    {@const editor = shellEditor}
    <ExportDialog
      {editor}
      onclose={() => {
        editor.exports.close();
        editor.focusCanvas();
      }}
    />
  {/if}
  {#if guideOffered && shellEditor !== null}
    {@const editor = shellEditor}
    <aside class="card guide-offer" aria-label={t("editor:guide.offer.label")}>
      <p>{t("editor:guide.offer")}</p>
      <div class="offer-buttons">
        <button
          type="button"
          class="primary"
          data-id="editor/guide-offer-open"
          onclick={() => editor.services.panels.open(GUIDE)}
        >
          {t("editor:guide.offer.open")}
        </button>
        <button
          type="button"
          data-id="editor/guide-offer-dismiss"
          onclick={() => {
            settings.set(GUIDE_OFFER_SETTING, false);
            editor.focusCanvas();
          }}
        >
          {t("editor:guide.offer.dismiss")}
        </button>
      </div>
    </aside>
  {/if}
  {#if guideOpen && shellEditor !== null}
    {@const editor = shellEditor}
    <GuideDialog
      {editor}
      examples={app.examples}
      onexample={(example) => void openExample(editor, example)}
      onclose={(opener) => {
        editor.services.panels.close(GUIDE);
        // Back to where the keyboard was: the text being edited, or what had
        // it (a panel, a button); the canvas when that is gone, as the offer's
        // button is once the guide opens.
        if (editor.textEdit.id !== null) editor.textEdit.focus();
        else if (opener !== null && opener.isConnected && opener !== document.body)
          opener.focus();
        else editor.focusCanvas();
      }}
    />
  {/if}
  {#if appState.editor !== null}
    <ContextMenu editor={appState.editor} />
    <EditorNotice editor={appState.editor} />
    <ImportStatus editor={appState.editor} />
  {/if}
  {#if offer !== undefined}
    {#key offer.slot}
      <RecoveryDialog {i18n} {app} {offer} problem={appState.problem} />
    {/key}
  {/if}
  <Problems {i18n} problems={appState.problems} conflicts={appState.conflicts} />
</div>

<style>
  .layer {
    position: absolute;
    inset: 0;
    pointer-events: none;
    font:
      14px/1.4 system-ui,
      sans-serif;
    color: #1e293b;
  }
  .band {
    position: absolute;
    left: 0;
    right: 0;
    top: 0;
    padding: 4px 8px;
    background: #f8fafc;
    border-bottom: 1px solid #cbd5e1;
    pointer-events: auto;
  }
  .column {
    position: absolute;
    top: var(--galatsa-stage-top);
    bottom: 0;
    box-sizing: border-box;
    background: #fff;
    pointer-events: auto;
  }
  .column.start {
    left: 0;
    border-right: 1px solid #cbd5e1;
  }
  /* The narrow edge of a folded column (STRIP). */
  .column.start.folded {
    width: 40px;
  }
  .column.end {
    right: 0;
    border-left: 1px solid #cbd5e1;
  }
  .scroll {
    position: absolute;
    inset: 0;
    overflow: auto;
  }
  /* The start column's panel fills it, and scrolls its own list. */
  .start-scroll {
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .strip {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    padding: 6px 4px;
  }
  .strip button {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    padding: 4px;
    border: 1px solid transparent;
    border-radius: 6px;
    background: none;
    color: #1e293b;
    cursor: pointer;
  }
  .strip button:hover {
    background: #f1f5f9;
  }
  .strip button:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 1px;
  }
  .card {
    position: absolute;
    padding: 8px 12px;
    background: #fff;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12);
    pointer-events: auto;
  }
  .top {
    left: 8px;
    top: 8px;
  }
  /*
    A file being read, and its Cancel button: at the top of the canvas, in
    the middle, below the toolbar (as the guide's offer), so it can be
    pressed while the open document stays.
  */
  .reading,
  .guide-offer {
    top: calc(var(--galatsa-stage-top, 0px) + 12px);
    left: calc(
      (100% + var(--galatsa-stage-left, 0px) - var(--galatsa-stage-right, 0px)) / 2
    );
    transform: translateX(-50%);
    box-sizing: border-box;
    /* Within the canvas, never over the side columns. */
    max-width: min(
      28rem,
      calc(100% - var(--galatsa-stage-left, 0px) - var(--galatsa-stage-right, 0px) - 32px)
    );
  }
  .reading {
    /* Over the guide's offer, which an empty canvas shows in the same place. */
    z-index: 1;
    display: flex;
    gap: 12px;
    align-items: center;
  }
  .guide-offer p {
    margin: 0 0 8px;
  }
  .offer-buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .offer-buttons button {
    font: inherit;
    padding: 4px 10px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #fff;
    color: #1e293b;
    cursor: pointer;
  }
  .offer-buttons button.primary {
    background: #2563eb;
    border-color: #2563eb;
    color: #fff;
  }
  .offer-buttons button:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 1px;
  }
  /* Above the zoom controls. */
  .corner {
    right: calc(var(--galatsa-stage-right, 0px) + 8px);
    bottom: 56px;
  }
</style>
