<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  The slide chosen in the path panel, in the properties column under the
  properties of the selection (docs/adr/0018): its name, what it follows,
  how many paths use it, the speed into it, what it shows and hides on
  arrival (for the selected elements), its notes, "Go to slide", "Use the
  visible area", "Separate slide for this path" (when it is visited more
  than once) and "Delete slide", with a warning when paths use it (the
  users' decision, E9 in docs/adr/0013). Nothing is shown while no slide is
  chosen. Every change runs a command, one undo step each.
-->
<script lang="ts">
  import type { StopId } from "@galatsa/core";
  // Types only: the editor's Svelte binding for custom panels.
  import type { PanelProps } from "@galatsa/editor";
  import { ROUTES } from "./commands.ts";
  import DraftField from "./DraftField.svelte";
  import {
    elementName,
    isLiveStop,
    liveRoutes,
    readRoutes,
    routeSteps,
    routesUsing,
  } from "./model.ts";
  import { slidesOf } from "./panel-model.ts";
  import { keepFocus, runCommand } from "./run-command.ts";
  import { speedOfTransition, STOP_SPEEDS, type StopSpeed } from "./speed.ts";
  import { currentChoice, watchChoice } from "./state.ts";
  import { translator } from "./translate.ts";

  let { context, i18n, focusCanvas }: PanelProps = $props();

  const t = $derived(translator(i18n));
  const doc = $derived(context.doc);
  const uid = $props.id();

  // Read again on every change of the document or of the choice.
  let version = $state(0);
  $effect(() => {
    const watched = doc;
    const bump = (): void => {
      version++;
    };
    watched.on("update", bump);
    const stop = watchChoice(watched, bump);
    return () => {
      watched.off("update", bump);
      stop();
    };
  });

  const model = $derived.by(() => {
    void version;
    const sr = readRoutes(doc);
    const choice = currentChoice(doc, sr);
    const slides = slidesOf(doc, sr, choice.route, t);
    const chosen = slides.find((slide) => slide.entry === choice.entry) ?? null;
    if (chosen === null || choice.route === null) return null;
    const stop = sr.stops[chosen.stop]!;
    let visits = 0;
    for (const route of liveRoutes(sr))
      for (const s of routeSteps(sr, route)) if (s.stop === chosen.stop) visits++;
    let follows: string;
    if (stop.view.kind === "element") {
      const name = elementName(doc, stop.view.element);
      follows =
        name === ""
          ? t("galatsa.routes:follows-frame.untitled")
          : t("galatsa.routes:follows-frame", { name });
    } else follows = t("galatsa.routes:follows-fixed");
    return {
      route: choice.route,
      chosen,
      stop,
      follows,
      usedIn: routesUsing(sr, chosen.stop).length,
      visits,
      visibility: Object.entries(stop.visibility).map(([id, change]) => ({
        id,
        action: change.action,
        label: elementName(doc, id) || t("galatsa.routes:element.untitled"),
      })),
      notes: stop.notes.delta
        .map((run) => (typeof run.insert === "string" ? run.insert : ""))
        .join(""),
      speed: speedOfTransition(stop.transition),
    };
  });

  function run(id: string, args?: unknown): void {
    runCommand(context, i18n, id, args);
  }

  /** After an action with a button or a list, the canvas gets the keyboard back. */
  function act(action: () => void): () => void {
    return () => {
      action();
      focusCanvas();
    };
  }

  const selectionSize = $derived(context.services.selection.get().length);

  // -------------------------------------------------------------------------
  // The warning before deleting a slide that paths use (E9)
  // -------------------------------------------------------------------------

  let deleting = $state<StopId | null>(null);
  let dialog = $state<HTMLElement | null>(null);

  /** How many paths use the slide being deleted, now: it follows other users' changes. */
  const deletingCount = $derived.by(() => {
    void version;
    return deleting === null ? 0 : routesUsing(readRoutes(doc), deleting).length;
  });

  // A slide deleted meanwhile (by another user, or an undo) needs no question.
  $effect(() => {
    void version;
    if (deleting !== null && !isLiveStop(readRoutes(doc), deleting)) closeDialog();
  });

  /** Deleting a slide that paths use asks first (the users' decision, E9). */
  function askDelete(stop: StopId): void {
    if (routesUsing(readRoutes(doc), stop).length === 0) {
      run(ROUTES.deleteStop, { stop });
      focusCanvas();
      return;
    }
    deleting = stop;
  }

  /** Closes the dialog; the canvas gets the keyboard, so Ctrl+Z undoes at once. */
  function closeDialog(): void {
    deleting = null;
    focusCanvas();
  }

  function confirmDelete(): void {
    if (deleting === null) return;
    const stop = deleting;
    run(ROUTES.deleteStop, { stop });
    closeDialog();
  }

  function dialogButtons(): HTMLElement[] {
    return dialog === null ? [] : [...dialog.querySelectorAll<HTMLElement>("button")];
  }

  /**
   * While the dialog is open it is modal for the keyboard: Tab and Shift+Tab
   * go round its buttons, Escape closes it wherever the focus is, and no other
   * key reaches the canvas or the panels behind it.
   */
  function windowKey(event: KeyboardEvent): void {
    if (deleting === null) return;
    const buttons = dialogButtons();
    const inside =
      dialog !== null && event.target instanceof Node && dialog.contains(event.target);
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeDialog();
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      if (buttons.length === 0) return;
      const at = buttons.indexOf(document.activeElement as HTMLElement);
      const step = event.shiftKey ? -1 : 1;
      buttons[(at + step + buttons.length) % buttons.length]!.focus();
      return;
    }
    if (!inside) {
      event.preventDefault();
      event.stopPropagation();
      buttons[0]?.focus();
    }
  }

  /** The focus may not leave the open dialog (a click behind it, a script). */
  function windowFocus(event: FocusEvent): void {
    if (deleting === null || dialog === null) return;
    if (event.target instanceof Node && dialog.contains(event.target)) return;
    dialogButtons()[0]?.focus();
  }

  /** A press on the dialog's backdrop keeps the focus in the dialog. */
  function backdropDown(event: MouseEvent): void {
    if (event.target instanceof Element && event.target.classList.contains("backdrop"))
      event.preventDefault();
    else keepFocus(event);
  }

  function focusOnMount(node: HTMLElement): void {
    node.focus();
  }
</script>

<svelte:window onkeydowncapture={windowKey} onfocusin={windowFocus} />

{#if model !== null}
  {@const chosen = model.chosen}
  {@const route = model.route}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <section class="slide" aria-labelledby="{uid}-title" onmousedown={keepFocus}>
    <h2 id="{uid}-title">
      {t("galatsa.routes:selected-stop")}
      <span class="number">{chosen.number}</span>
    </h2>
    <div class="field">
      <label for="{uid}-name">{t("galatsa.routes:stop.name")}</label>
      {#key chosen.stop}
        <DraftField
          id="{uid}-name"
          target={chosen.stop}
          value={model.stop.name}
          oncommit={(stop, name) => run(ROUTES.renameStop, { stop, name })}
        />
      {/key}
    </div>
    <p class="hint">
      {model.follows} · {t("galatsa.routes:used-in", { count: model.usedIn })}
    </p>
    <div class="row">
      <button
        type="button"
        onclick={act(() => run(ROUTES.goToStop, { stop: chosen.stop }))}
        >{t("galatsa.routes:go-to-stop")}</button
      >
      <button
        type="button"
        onclick={act(() => run(ROUTES.updateStopView, { stop: chosen.stop }))}
        >{t("galatsa.routes:update-stop-view")}</button
      >
      {#if model.visits > 1}
        <button
          type="button"
          onclick={act(() =>
            run(ROUTES.copyStopForRoute, { route, entry: chosen.entry }),
          )}>{t("galatsa.routes:copy-stop-for-route")}</button
        >
      {/if}
    </div>

    <div class="field">
      <label for="{uid}-speed">{t("galatsa.routes:speed")}</label>
      <select
        id="{uid}-speed"
        value={model.speed}
        onchange={(e) =>
          run(ROUTES.setStopSpeed, {
            stop: chosen.stop,
            speed: (e.currentTarget as HTMLSelectElement).value as StopSpeed,
          })}
      >
        {#each STOP_SPEEDS as speed (speed)}
          <option value={speed}>{t(`galatsa.routes:speed.${speed}`)}</option>
        {/each}
        {#if model.speed === "other"}
          <option value="other" disabled>{t("galatsa.routes:speed.other")}</option>
        {/if}
      </select>
    </div>

    <h3>{t("galatsa.routes:visibility")}</h3>
    <div class="row">
      <button
        type="button"
        disabled={selectionSize === 0}
        onclick={act(() =>
          run(ROUTES.setVisibility, { stop: chosen.stop, action: "show" }),
        )}>{t("galatsa.routes:show-here")}</button
      >
      <button
        type="button"
        disabled={selectionSize === 0}
        onclick={act(() =>
          run(ROUTES.setVisibility, { stop: chosen.stop, action: "hide" }),
        )}>{t("galatsa.routes:hide-here")}</button
      >
      <button
        type="button"
        disabled={selectionSize === 0}
        onclick={act(() =>
          run(ROUTES.setVisibility, { stop: chosen.stop, action: null }),
        )}>{t("galatsa.routes:clear-here")}</button
      >
    </div>
    {#if model.visibility.length === 0}
      <p class="hint">{t("galatsa.routes:visibility.none")}</p>
    {:else}
      <ul class="changes">
        {#each model.visibility as change (change.id)}
          <li>
            <span class="name">{change.label}</span>
            <span class="action"
              >{change.action === "show"
                ? t("galatsa.routes:visibility.show")
                : t("galatsa.routes:visibility.hide")}</span
            >
            <button
              type="button"
              class="icon"
              aria-label={t("galatsa.routes:visibility.remove")}
              title={t("galatsa.routes:visibility.remove")}
              onclick={act(() =>
                run(ROUTES.setVisibility, {
                  stop: chosen.stop,
                  ids: [change.id],
                  action: null,
                }),
              )}>×</button
            >
          </li>
        {/each}
      </ul>
    {/if}

    <div class="field">
      <label for="{uid}-notes">{t("galatsa.routes:notes")}</label>
      {#key chosen.stop}
        <DraftField
          id="{uid}-notes"
          target={chosen.stop}
          value={model.notes}
          multiline
          oncommit={(stop, text) => run(ROUTES.setStopNotes, { stop, text })}
        />
      {/key}
    </div>
    <div class="row">
      <button type="button" class="danger" onclick={() => askDelete(chosen.stop)}
        >{t("galatsa.routes:delete-stop")}</button
      >
    </div>
  </section>
{/if}

{#if deleting !== null}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="backdrop" onmousedown={backdropDown}>
    <div
      bind:this={dialog}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="{uid}-delete"
      aria-describedby="{uid}-delete-text"
      class="dialog"
      tabindex="-1"
    >
      <h2 id="{uid}-delete">{t("galatsa.routes:delete.title")}</h2>
      <p id="{uid}-delete-text">
        {t("galatsa.routes:delete.used", { count: deletingCount })}
      </p>
      <div class="row end">
        <button type="button" use:focusOnMount onclick={closeDialog}
          >{t("galatsa.routes:cancel")}</button
        >
        <button type="button" class="danger" onclick={confirmDelete}
          >{t("galatsa.routes:delete.confirm")}</button
        >
      </div>
    </div>
  </div>
{/if}

<style>
  .slide {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px 12px;
    border-top: 1px solid #e2e8f0;
    font-size: 13px;
  }
  h2 {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
  }
  .number {
    color: #7c3aed;
    margin-inline-start: 4px;
  }
  h3 {
    margin: 4px 0 0;
    font-size: 13px;
    color: #475569;
  }
  .hint {
    margin: 0;
    color: #64748b;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  select {
    font: inherit;
    padding: 4px 6px;
    border: 1px solid #cbd5e1;
    border-radius: 4px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .end {
    justify-content: flex-end;
  }
  button {
    font: inherit;
    padding: 3px 8px;
    border: 1px solid #cbd5e1;
    border-radius: 4px;
    background: #f8fafc;
    color: inherit;
    cursor: pointer;
  }
  button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  button:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 1px;
  }
  button.icon {
    padding: 2px 6px;
    background: transparent;
  }
  button.danger {
    border-color: #fca5a5;
    color: #b91c1c;
  }
  .changes {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .changes li {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .action {
    color: #475569;
    font-size: 12px;
  }
  .backdrop {
    position: fixed;
    inset: 0;
    display: grid;
    place-items: center;
    background: rgba(15, 23, 42, 0.25);
    z-index: 10;
    pointer-events: auto;
  }
  .dialog {
    max-width: min(28rem, calc(100% - 32px));
    padding: 16px 20px;
    background: #fff;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .dialog h2 {
    font-size: 16px;
  }
  .dialog p {
    margin: 0;
  }
</style>
