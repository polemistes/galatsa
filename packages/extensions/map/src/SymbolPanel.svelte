<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!-- The symbol of the places that are selected, over their properties (docs/adr/0083-symbols.md). -->
<script lang="ts">
  import { MAP_COMMANDS } from "./commands.ts";
  import { symbolOfPlaces } from "./place-commands.ts";
  import SymbolPicker from "./SymbolPicker.svelte";
  import type { ViewPanelProps } from "./view-panel.ts";

  let { context, i18n }: ViewPanelProps = $props();
</script>

<SymbolPicker
  {context}
  {i18n}
  chosen={symbolOfPlaces(context)}
  onchoose={(choice) =>
    context.run(MAP_COMMANDS.setSymbol, {
      ids: [...context.services.selection.get()],
      ...choice,
    })}
/>
