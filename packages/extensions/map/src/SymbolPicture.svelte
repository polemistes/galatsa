<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  A symbol as a small picture in a panel (docs/adr/0083-symbols.md): one of the
  program's, drawn from the same outlines as on the canvas, or an image of the
  user's.
-->
<script lang="ts">
  import type { CommandContext } from "@galatsa/extension-api/editing";
  import { untrack } from "svelte";
  import { symbolFile, symbolPicture, type SymbolChoice } from "./symbol-choice.ts";

  let { choice, context }: { choice: SymbolChoice; context: CommandContext } = $props();

  const drawn = $derived("symbol" in choice ? symbolPicture(choice.symbol) : null);
  const asset = $derived("image" in choice ? choice.image.asset : null);
  let url = $state<string | null>(null);

  $effect(() => {
    const id = asset;
    if (id === null) return;
    // Not made again with every change of the presentation: it would flicker.
    const { decoded } = untrack(() => context.services);
    let made: string | null = null;
    let isWanted = true;
    const show = (tries: number): void => {
      if (!isWanted) return;
      const file = decoded.get(id, symbolFile);
      if (file.state === "ready") url = made = URL.createObjectURL(file.value);
      else if (file.state === "loading" && tries > 0)
        void decoded.settled().then(() => show(tries - 1));
    };
    show(5);
    return () => {
      isWanted = false;
      url = null;
      if (made !== null) URL.revokeObjectURL(made);
    };
  });
</script>

{#if drawn !== null}
  <svg viewBox="-1.3 -1.3 2.6 2.6" aria-hidden="true">
    <path class="rim" d={drawn.shape} />
    <path class="shape" d={drawn.shape} />
    <path class="inside" d={drawn.inside} />
  </svg>
{:else if url !== null}
  <img src={url} alt="" />
{:else}
  <span></span>
{/if}

<style>
  svg,
  img,
  span {
    display: block;
    width: 100%;
    height: 100%;
  }
  img {
    object-fit: contain;
  }
  .rim {
    fill: none;
    stroke: #fff;
    stroke-width: 0.48;
    stroke-linejoin: round;
  }
  .shape {
    fill: #1e293b;
  }
  .inside {
    fill: #fff;
  }
</style>
