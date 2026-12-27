<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  A field to find a place in, with the places found in a list under it
  (docs/adr/0074-inserting-a-map.md, docs/adr/0082-places-and-pins.md). The keys are
  the field's all the time: the panel it stands in takes Enter and the arrows.
-->
<script lang="ts" generics="Place extends { readonly id: string; readonly name: string }">
  import type { SearchState } from "./view-panel.ts";

  let {
    state: search,
    label,
    placeholder,
    about,
    none,
    found,
    onwrite,
    onchoose,
  }: {
    state: SearchState<Place>;
    label: string;
    placeholder: string;
    /** What is said of a place beside its name. */
    about: (place: Place) => string;
    /** That nothing was found. */
    none: (text: string) => string;
    /** How many were found, for a screen reader. */
    found: (count: number) => string;
    onwrite: (text: string) => void;
    onchoose: (place: Place) => void;
  } = $props();

  const id = $props.id();
  let field: HTMLInputElement | undefined = $state();
  const isListed = $derived(search.isOpen && search.places.length > 0);

  export function focus(): void {
    field?.focus();
  }

  /** Whether an event is the field's own. */
  export function has(target: EventTarget | null): boolean {
    return target !== null && target === field;
  }

  /** Whether the list of places has more room over the field than under it. */
  function isLow(): boolean {
    const box = field?.getBoundingClientRect();
    return box !== undefined && box.top > window.innerHeight - box.bottom;
  }
</script>

<div class="search">
  <input
    bind:this={field}
    type="text"
    role="combobox"
    aria-label={label}
    aria-expanded={isListed}
    aria-controls="{id}-list"
    aria-autocomplete="list"
    aria-activedescendant={isListed ? `${id}-${search.active}` : undefined}
    autocomplete="off"
    spellcheck="false"
    {placeholder}
    value={search.text}
    oninput={(event) => onwrite(event.currentTarget.value)}
  />
  {#if search.isOpen}
    <ul id="{id}-list" class:up={isLow()} role="listbox" aria-label={label}>
      {#each search.places as place, i (place.id)}
        <!-- The keys are the field's: it has the focus all the time. -->
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <li
          id="{id}-{i}"
          role="option"
          aria-selected={i === search.active}
          onpointerdown={(event) => event.preventDefault()}
          onclick={() => onchoose(place)}
        >
          <span class="name">{place.name}</span>
          <span class="kind">{about(place)}</span>
        </li>
      {/each}
      {#if search.isMissing}
        <li class="none" role="option" aria-selected="false" aria-disabled="true">
          {none(search.text.trim())}
        </li>
      {/if}
    </ul>
  {/if}
  <div class="told" aria-live="polite">
    {#if isListed}
      {found(search.places.length)}
    {/if}
  </div>
</div>

<style>
  /* On a narrow canvas the field has a line of its own. */
  .search {
    position: relative;
    flex: 1 1 13rem;
    min-width: 0;
  }
  input {
    box-sizing: border-box;
    width: 100%;
    font: inherit;
    font-size: 15px;
    padding: 6px 10px;
    border: 1px solid #94a3b8;
    border-radius: 6px;
    color: #1e293b;
    background: #fff;
  }
  input:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 1px;
  }
  ul {
    position: absolute;
    z-index: 1;
    /* Upwards where the panel stands at the bottom (the editor's FloatingPanels.svelte). */
    top: var(--galatsa-drop-top, calc(100% + 4px));
    bottom: var(--galatsa-drop-bottom, auto);
    left: 0;
    right: 0;
    min-width: 15rem;
    margin: 0;
    padding: 4px;
    list-style: none;
    background: #fff;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    box-shadow: 0 4px 16px rgba(15, 23, 42, 0.18);
    max-height: 60vh;
    overflow: auto;
  }
  /* Too far down for the list to go under the field. */
  ul.up {
    top: auto;
    bottom: calc(100% + 4px);
  }
  ul:empty {
    display: none;
  }
  li {
    display: flex;
    flex-wrap: wrap;
    gap: 0 8px;
    align-items: baseline;
    justify-content: space-between;
    padding: 6px 8px;
    border-radius: 4px;
    cursor: pointer;
  }
  li[aria-selected="true"] {
    background: #dbeafe;
  }
  li:hover {
    background: #eff6ff;
  }
  li.none {
    background: none;
    cursor: default;
    color: #475569;
  }
  .kind {
    color: #475569;
    font-size: 12px;
  }
  .told {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
