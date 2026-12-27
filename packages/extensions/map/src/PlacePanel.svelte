<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  The panel over the canvas while places are put on a map
  (docs/adr/0082-places-and-pins.md): a field to find a town in, which is put where it
  is, one after another; coordinates too in advanced mode; and which symbol the next
  one gets (docs/adr/0083-symbols.md). A click on the map is the tool's (place-tool.ts).
-->
<script lang="ts">
  import { onMount } from "svelte";
  import SymbolPicker from "./SymbolPicker.svelte";
  import { nextSymbol, setNextSymbol } from "./symbol-choice.ts";
  import { PlaceFinder, placeTarget, type FoundTown } from "./place-search.ts";
  import { onPlaceTyped } from "./place-tool.ts";
  import SearchField from "./SearchField.svelte";
  import { placeText, translator, type ViewPanelProps } from "./view-panel.ts";
  import { mapLabel } from "./view.ts";

  let { context, i18n, focusCanvas }: ViewPanelProps = $props();

  const t = $derived(translator(i18n));
  /** Rises with every change of the search. */
  let version = $state(0);
  const finder = new PlaceFinder(
    () => context,
    (key, values) => i18n.t(key, values),
    () => version++,
  );
  let field: SearchField<FoundTown> | undefined = $state();

  const now = $derived.by(() => {
    void version;
    return {
      search: finder.state,
      news: finder.news,
      hasMap: placeTarget(context) !== null,
      symbol: nextSymbol(context.doc),
    };
  });
  const advanced = $derived(context.mode === "advanced");

  onMount(() => {
    // A finger would get the keyboard of the screen over the map.
    if (!window.matchMedia("(pointer: coarse)").matches) field?.focus();
    return onPlaceTyped((text) => {
      field?.focus();
      finder.write(text);
    });
  });

  function done(): void {
    context.services.tools.pickDefault();
    focusCanvas();
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      done();
    } else if (!field?.has(event.target)) return;
    else if (event.key === "Enter") {
      event.preventDefault();
      void finder.enter();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      finder.step(event.key === "ArrowDown" ? 1 : -1);
    }
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section class="place-panel" aria-label={t(mapLabel("place.panel"))} {onkeydown}>
  <div class="row">
    {#if now.hasMap}
      {@const label = t(mapLabel(advanced ? "place.search.advanced" : "place.search"))}
      <SearchField
        bind:this={field}
        state={now.search}
        {label}
        placeholder={label}
        about={(place) => placeText(t, place)}
        none={(text) => t(mapLabel("place.none"), { text })}
        found={(count) => t(mapLabel("panel.found"), { count })}
        onwrite={(text) => finder.write(text)}
        onchoose={(place) => finder.choose(place)}
      />
    {/if}
    <div class="symbol">
      <SymbolPicker
        {context}
        {i18n}
        chosen={now.symbol}
        closes
        onchoose={(choice) => {
          setNextSymbol(context.doc, choice);
          version++;
        }}
      />
    </div>
    <button type="button" class="done" onclick={done}>{t(mapLabel("panel.done"))}</button>
  </div>
  {#if now.search.hasFailed}
    <p class="failed" role="alert">{t(mapLabel("panel.failed"))}</p>
  {:else if now.news !== null}
    <p class:failed={now.news.what !== "added"} role="status">
      {t(mapLabel(`place.${now.news.what}`), { name: now.news.name })}
    </p>
  {:else}
    <p>{t(mapLabel(now.hasMap ? "place.hint.search" : "place.hint"))}</p>
  {/if}
</section>

<style>
  .place-panel {
    box-sizing: border-box;
    width: 100%;
    padding: 8px;
    background: #fff;
    border: 1px solid #cbd5e1;
    border-radius: 8px;
    box-shadow: 0 4px 16px rgba(15, 23, 42, 0.18);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
    justify-content: flex-end;
  }
  .symbol {
    flex: 1 1 10rem;
    min-width: 0;
  }
  .done {
    font: inherit;
    padding: 5px 10px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #fff;
    color: #1e293b;
    cursor: pointer;
    white-space: nowrap;
  }
  .done:hover {
    background: #f1f5f9;
  }
  .done:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 1px;
  }
  p {
    margin: 8px 2px 0;
    font-size: 12px;
    color: #475569;
  }
  p.failed {
    color: #b91c1c;
  }
</style>
