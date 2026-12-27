<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  Finer heights for a map, in its panel (docs/adr/0088-finer-heights.md): what would be
  fetched and how much of it, from whom, and what they get to see, before anything is; or
  why there is nothing to gain. And the way back to the heights that come with the program.
-->
<script lang="ts">
  import { untrack } from "svelte";
  import type { Label } from "@galatsa/extension-api";
  import type { CommandContext } from "@galatsa/extension-api/editing";
  import type { MessageValues } from "@galatsa/i18n";
  import { MAP_COMMANDS } from "./commands.ts";
  import { cellNow, heightsState } from "./fine-heights.ts";
  import type { HeightPlan } from "./make/fetched-heights.ts";
  import type { MapPanelActions, MapPanelState } from "./map-panel.ts";
  import { MAPTERHORN } from "./tiles/service.ts";
  import { mapLabel } from "./view.ts";

  interface Props {
    context: CommandContext;
    state: MapPanelState;
    actions: MapPanelActions;
    t: (key: Label, values?: MessageValues) => string;
    focusCanvas: () => void;
    onclose: () => void;
  }
  let { context, state: map, actions, t, focusCanvas, onclose }: Props = $props();

  const id = $derived(map.ids[0]!);
  const stands = $derived(heightsState(map.model));
  const isBusy = $derived(context.services.imports.running());

  /** What there is to fetch for what the map shows, and for which view that was found out. */
  let plan = $state<{ readonly of: string; readonly plan: HeightPlan | null } | null>(
    null,
  );
  const shown = $derived.by(() => {
    const box = context.services.scene.placement(id);
    return `${map.model.view.id} ${box === null ? "" : (box.h / box.w).toPrecision(6)}`;
  });
  $effect(() => {
    // Again when something has been fetched, or the user has given up fetching it.
    void isBusy;
    if (stands === "off") return;
    const of = shown;
    const map = id;
    let isLate = false;
    // Not again for all else that changes in the document.
    void untrack(() => actions.planHeights(map)).then((found) => {
      if (!isLate) plan = { of, plan: found };
    });
    return () => (isLate = true);
  });
  const now = $derived(plan?.of === shown ? plan.plan : null);
  /** The map has all of what could be fetched for it. */
  const hasAll = $derived.by(() => {
    const cell = cellNow(map.model);
    return (
      now?.kind === "offer" &&
      stands === "fetched" &&
      cell !== null &&
      cell <= now.cell * 1.01
    );
  });
  const service = { name: MAPTERHORN.name, host: MAPTERHORN.host };
  const megabytes = (bytes: number): number => Math.max(1, Math.round(bytes / 1e6));
</script>

<div class="heights" data-part="fine-heights">
  {#if stands === "off"}
    <p>{t(mapLabel("heights.off"))}</p>
  {:else if stands === "making"}
    <p role="status">{t(mapLabel("heights.making"))}</p>
  {:else if now?.kind === "wide"}
    <p>{t(mapLabel("heights.wide"), { kilometres: now.kilometres })}</p>
  {:else if now?.kind === "none"}
    <p>{t(mapLabel("heights.none"), service)}</p>
  {:else if now?.kind === "offer" && !hasAll}
    {#if now.missing === 0}
      <p>{t(mapLabel("heights.kept"))}</p>
    {:else}
      <p>
        {t(mapLabel("heights.offer"), { ...service, size: megabytes(now.bytes) })}
      </p>
      <p>
        {t(mapLabel("heights.sees"), service)}
        <a href={MAPTERHORN.privacy} target="_blank" rel="noopener noreferrer"
          >{t(mapLabel("heights.privacy"), service)}</a
        >
      </p>
      <p>{t(mapLabel("heights.after"), service)}</p>
    {/if}
    <div class="row">
      <button
        type="button"
        class="main"
        data-command={MAP_COMMANDS.fetchHeights}
        disabled={isBusy}
        onclick={() => {
          actions.fetchHeights(id);
          focusCanvas();
        }}>{t(mapLabel(now.missing === 0 ? "heights.use" : "heights.start"))}</button
      >
      <button
        type="button"
        onclick={() => {
          onclose();
          focusCanvas();
        }}>{t(mapLabel("heights.later"))}</button
      >
    </div>
  {/if}
  {#if stands === "fetched" && hasAll}
    <p>{t(mapLabel("heights.has"), service)}</p>
  {/if}
  {#if map.model.heightsFrom !== null}
    <button
      type="button"
      class="link"
      data-command={MAP_COMMANDS.useHeights}
      onclick={() => {
        actions.useOwnHeights(id);
        focusCanvas();
      }}>{t(mapLabel("heights.own"))}</button
    >
  {/if}
</div>

<style>
  .heights {
    margin-top: 8px;
    padding: 8px;
    border: 1px solid #bfdbfe;
    border-radius: 8px;
    background: #eff6ff;
  }
  p {
    margin: 0 0 6px;
    font-size: 13px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  button {
    font: inherit;
    color: inherit;
  }
  .row button {
    padding: 4px 10px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #fff;
    cursor: pointer;
  }
  .row button.main {
    border-color: #2563eb;
    background: #2563eb;
    color: #fff;
  }
  .row button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  a,
  .link {
    color: #1d4ed8;
    font-size: 13px;
  }
  .link {
    margin-top: 6px;
    padding: 2px 0;
    border: none;
    background: none;
    text-align: start;
    text-decoration: underline;
    cursor: pointer;
  }
  button:focus-visible,
  a:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 1px;
  }
</style>
