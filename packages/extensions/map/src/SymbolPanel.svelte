<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!-- The symbol of the places that are selected, over their properties (docs/adr/0083-symbols.md). -->
<script lang="ts">
  import { MAP_COMMANDS } from "./commands.ts";
  import { symbolOfPlaces } from "./place-commands.ts";
  import type { SymbolChoice } from "./symbol-choice.ts";
  import SymbolPicker from "./SymbolPicker.svelte";
  import { translator, type ViewPanelProps } from "./view-panel.ts";
  import { mapLabel } from "./view.ts";

  let { context, i18n }: ViewPanelProps = $props();

  const label = $derived(translator(i18n)(mapLabel("place.symbol")));
  const onchoose = $derived.by(() => {
    const ids = [...context.services.selection.get()];
    return (choice: SymbolChoice) => {
      context.run(MAP_COMMANDS.setSymbol, { ids, ...choice });
    };
  });
</script>

<section class="symbol-panel" aria-label={label}>
  <h2>{label}</h2>
  <SymbolPicker {context} {i18n} chosen={symbolOfPlaces(context)} {onchoose} />
</section>

<style>
  .symbol-panel {
    padding: 8px 12px 10px;
    border-bottom: 1px solid #e2e8f0;
  }
  h2 {
    margin: 0 0 6px;
    font-size: 14px;
    font-weight: 600;
  }
</style>
