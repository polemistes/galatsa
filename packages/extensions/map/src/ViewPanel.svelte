<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  The panel for choosing what a map shows, over the canvas while a map is
  inserted or its view is changed (docs/adr/0074-inserting-a-map.md): a search
  field with the places found, the world and its parts as buttons, and Done and
  Cancel. In advanced mode also the projection, with what each is good for, and
  a slider that turns the map. The map itself is moved on the canvas (tools.ts).
-->
<script lang="ts">
  import { onMount } from "svelte";
  import { chooserOf, onChooser } from "./chooser.ts";
  import { coarserText } from "./coarser.ts";
  import SearchField from "./SearchField.svelte";
  import { onTyped } from "./tools.ts";
  import {
    PROJECTION_CHOICES,
    PlaceSearch,
    QUICK_KEYS,
    placeText,
    translator,
    type Found,
    type ViewPanelProps,
  } from "./view-panel.ts";
  import { mapLabel } from "./view.ts";

  let { context, i18n, focusCanvas }: ViewPanelProps = $props();

  const t = $derived(translator(i18n));
  // svelte-ignore state_referenced_locally
  const doc = context.doc;
  const id = $props.id();

  /** Rises with every change of the chooser and of the search. */
  let version = $state(0);
  const search = new PlaceSearch(
    doc,
    (key) => i18n.t(key),
    () => version++,
  );
  let field: SearchField<Found> | undefined = $state();
  /** What was chosen here made the map, or moved it: the keys are then the canvas's. */
  let choseHere = false;

  const now = $derived.by(() => {
    void version;
    const chooser = chooserOf(doc);
    return {
      search: search.state,
      isNew: chooser?.map === null,
      projection: chooser?.isAuto === false ? chooser.look.projection : "auto",
      turn: Math.round(chooser?.look.turn ?? 0),
      isMoving: chooser?.isMoving ?? false,
      isTerrainCoarse: chooser?.isTerrainCoarse ?? false,
      isWithoutDetails: chooser?.isWithoutDetails ?? false,
      coarser: chooser?.coarser ?? false,
      isUntouched: chooser?.isUntouched ?? true,
    };
  });
  const advanced = $derived(context.mode === "advanced");

  /** A finger would get the keyboard of the screen over the map. */
  function hasKeyboard(): boolean {
    return !window.matchMedia("(pointer: coarse)").matches;
  }

  onMount(() => {
    let open = chooserOf(doc);
    if (hasKeyboard()) field?.focus();
    const stop = onChooser(doc, () => {
      version++;
      const next = chooserOf(doc);
      if (next === null || next === open) return;
      open = next;
      if (choseHere) {
        choseHere = false;
        focusCanvas();
      } else {
        search.clear();
        if (hasKeyboard()) field?.focus();
      }
    });
    // A letter typed on the canvas is the beginning of a place's name.
    const stopTyped = onTyped((text) => {
      field?.focus();
      search.write(text);
    });
    return () => {
      stop();
      stopTyped();
    };
  });

  function choose(place: Found): void {
    choseHere = true;
    void search.choose(place).then(focusCanvas);
  }

  function chooseQuick(key: (typeof QUICK_KEYS)[number], name: string): void {
    choseHere = true;
    void search.chooseQuick(key, name).then(focusCanvas);
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      cancel();
    } else if (!field?.has(event.target)) return;
    else if (event.key === "Enter") {
      event.preventDefault();
      void search.enter().then((isDone) => {
        if (isDone) focusCanvas();
      });
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      search.step(event.key === "ArrowDown" ? 1 : -1);
    }
  }

  /** A press between the controls leaves the keys where they are: in the field. */
  function onmousedown(event: MouseEvent): void {
    const at = event.target;
    if (at instanceof Element && at.closest("input, select, button, label") === null)
      event.preventDefault();
  }

  function done(): void {
    const chooser = chooserOf(doc);
    // What is written and not chosen is taken as Enter takes it.
    if (chooser?.map === null || now.search.isOpen) void search.enter().then(focusCanvas);
    else {
      chooser?.finish();
      focusCanvas();
    }
  }

  function cancel(): void {
    chooserOf(doc)?.cancel();
    focusCanvas();
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section
  class="view-panel"
  class:aside={now.isMoving}
  aria-label={t(mapLabel("panel.label"))}
  {onkeydown}
  {onmousedown}
>
  <div class="row">
    <SearchField
      bind:this={field}
      state={now.search}
      label={t(mapLabel("panel.search"))}
      placeholder={t(mapLabel("panel.placeholder"))}
      about={(place) => placeText(t, place)}
      none={(text) => t(mapLabel("panel.none"), { text })}
      found={(count) => t(mapLabel("panel.found"), { count })}
      onwrite={(text) => search.write(text)}
      onchoose={choose}
    />
    {#if !now.isNew}
      <button
        type="button"
        class="icon"
        title={t(mapLabel("panel.zoomOut"))}
        aria-label={t(mapLabel("panel.zoomOut"))}
        onclick={() => chooserOf(doc)?.zoom(1 / 1.5)}>−</button
      >
      <button
        type="button"
        class="icon"
        title={t(mapLabel("panel.zoomIn"))}
        aria-label={t(mapLabel("panel.zoomIn"))}
        onclick={() => chooserOf(doc)?.zoom(1.5)}>+</button
      >
    {/if}
    <button type="button" class="quiet" onclick={cancel}
      >{t(mapLabel("panel.cancel"))}</button
    >
    <button type="button" class="primary" onclick={done}
      >{t(mapLabel("panel.done"))}</button
    >
  </div>
  <div class="quick" role="group" aria-label={t(mapLabel("panel.quick"))}>
    {#each QUICK_KEYS as key (key)}
      {@const name = t(mapLabel(`quick.${key}`))}
      <button type="button" data-quick={key} onclick={() => chooseQuick(key, name)}
        >{name}</button
      >
    {/each}
  </div>
  {#if advanced && !now.isNew}
    <div class="advanced">
      <label for="{id}-projection">{t(mapLabel("panel.projection"))}</label>
      <select
        id="{id}-projection"
        aria-describedby="{id}-about"
        value={now.projection}
        onchange={(event) => chooserOf(doc)?.setProjection(event.currentTarget.value)}
      >
        {#each PROJECTION_CHOICES as choice (choice)}
          <option value={choice}>{t(mapLabel(`projection.${choice}`))}</option>
        {/each}
      </select>
      <label for="{id}-turn">{t(mapLabel("panel.turn"))}</label>
      <input
        id="{id}-turn"
        type="range"
        min="-180"
        max="180"
        step="1"
        value={now.turn}
        aria-valuetext={t(mapLabel("panel.turn.degrees"), { degrees: now.turn })}
        oninput={(event) => chooserOf(doc)?.setTurn(event.currentTarget.valueAsNumber)}
      />
      <output for="{id}-turn"
        >{t(mapLabel("panel.turn.degrees"), { degrees: now.turn })}</output
      >
      <button
        type="button"
        disabled={now.turn === 0}
        onclick={() => chooserOf(doc)?.setTurn(0)}
        >{t(mapLabel("panel.turn.reset"))}</button
      >
    </div>
    <p class="hint" id="{id}-about">
      {#if PROJECTION_CHOICES.some((choice) => choice === now.projection)}
        {t(
          mapLabel(
            `projection.${now.projection as (typeof PROJECTION_CHOICES)[number]}.about`,
          ),
        )}
      {/if}
    </p>
  {/if}
  <p
    class="hint"
    class:failed={now.search.hasFailed}
    role={now.search.hasFailed ? "alert" : undefined}
  >
    {#if now.search.hasFailed}
      {t(mapLabel("panel.failed"))}
    {:else if now.isNew}
      {t(mapLabel("panel.hint.new"))}
    {:else}
      {t(mapLabel("panel.hint.view"))}
    {/if}
  </p>
  {#if now.coarser !== false}
    {@const { message, values } = coarserText(
      t,
      now.isUntouched ? "panel.coarser.any" : "panel.coarser",
      now.coarser,
    )}
    <p class="hint" role="status" data-part="coarser">{t(message, values)}</p>
  {/if}
  {#if now.isWithoutDetails}
    <p class="hint" data-part="details-hint">{t(mapLabel("panel.details"))}</p>
  {:else if now.isTerrainCoarse}
    <p class="hint">{t(mapLabel("panel.blurred"))}</p>
  {/if}
</section>

<style>
  .view-panel {
    box-sizing: border-box;
    width: 100%;
    padding: 8px;
    background: #fff;
    border: 1px solid #cbd5e1;
    border-radius: 8px;
    box-shadow: 0 4px 16px rgba(15, 23, 42, 0.18);
    transition: opacity 120ms;
  }
  /* The world is being moved: all of the map is to be seen. */
  .view-panel.aside {
    opacity: 0.12;
  }
  @media (prefers-reduced-motion: reduce) {
    .view-panel {
      transition: none;
    }
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
    justify-content: flex-end;
  }
  button,
  select {
    font: inherit;
    padding: 5px 10px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #fff;
    color: #1e293b;
    cursor: pointer;
    white-space: nowrap;
  }
  button:hover:not(:disabled) {
    background: #f1f5f9;
  }
  button:disabled {
    color: #94a3b8;
    cursor: default;
  }
  .icon {
    padding: 5px 9px;
    font-size: 16px;
    line-height: 1.2;
  }
  .primary {
    background: #2563eb;
    border-color: #2563eb;
    color: #fff;
  }
  .primary:hover:not(:disabled) {
    background: #1d4ed8;
  }
  input:focus-visible,
  select:focus-visible,
  button:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 1px;
  }
  /* One line, so that the panel hides no more of the canvas than it must. */
  .quick {
    display: flex;
    gap: 4px;
    margin: 6px -2px 0;
    padding: 2px;
    overflow-x: auto;
    scrollbar-width: thin;
  }
  .quick button {
    flex: none;
    padding: 3px 8px;
    font-size: 12.5px;
    border-radius: 999px;
  }
  .advanced {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 8px;
    align-items: center;
    margin-top: 8px;
    padding-top: 8px;
    border-top: 1px solid #e2e8f0;
  }
  .advanced input {
    flex: 1;
    min-width: 5rem;
  }
  .advanced label + input {
    margin-left: 0;
  }
  .advanced select + label {
    margin-left: 8px;
  }
  .advanced output {
    min-width: 2.6em;
    text-align: right;
  }
  .hint {
    margin: 8px 2px 0;
    font-size: 12px;
    color: #475569;
  }
  .hint.failed {
    color: #b91c1c;
  }
</style>
