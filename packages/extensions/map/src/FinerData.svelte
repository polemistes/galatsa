<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  Finer data for a map, in its panel: the details of a small area
  (docs/adr/0089-details-for-a-map.md) and finer heights
  (docs/adr/0088-finer-heights.md). What would be fetched and how much of it, from whom,
  and what they get to see, before anything is; or why there is nothing to gain. And the
  way back to what comes with the program.
-->
<script lang="ts">
  import { untrack } from "svelte";
  import type { Label } from "@galatsa/extension-api";
  import type { CommandContext } from "@galatsa/extension-api/editing";
  import type { MessageValues } from "@galatsa/i18n";
  import { MAP_COMMANDS } from "./commands.ts";
  import { cellNow, detailsState, heightsState } from "./finer.ts";
  import type { FinerPlan } from "./make/worker.ts";
  import type { MapPanelActions, MapPanelState } from "./map-panel.ts";
  import { widestDetails } from "./tiles/level.ts";
  import { MAPTERHORN, OPENFREEMAP, type TileService } from "./tiles/service.ts";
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
  const details = $derived(detailsState(map.model));
  const heights = $derived(heightsState(map.model));
  const isBusy = $derived(context.services.imports.running());

  /** What there is to fetch for what the map shows, and for which view that was found out. */
  let plan = $state.raw<{
    readonly of: string;
    readonly plan: FinerPlan | null;
  } | null>(null);
  const shown = $derived.by(() => {
    const box = context.services.scene.placement(id);
    const shape = box === null ? "" : (box.h / box.w).toPrecision(6);
    return [map.model.view.id, shape, details === "off", heights === "off"].join(" ");
  });
  $effect(() => {
    // Again when something has been fetched, or the user has given up fetching it.
    void isBusy;
    const of = shown;
    const map = id;
    const about = { details: details !== "off", heights: heights !== "off" };
    let isLate = false;
    // Not again for all else that changes in the document.
    void untrack(() => actions.planFiner(map, about)).then((found) => {
      if (!isLate) plan = { of, plan: found };
    });
    return () => (isLate = true);
  });
  const now = $derived(plan?.of === shown ? plan.plan : null);

  /** What the map does not have, and can get. */
  interface Offer {
    readonly what: "details" | "heights";
    readonly service: TileService;
    readonly missing: number;
    readonly bytes: number;
  }
  const offers = $derived.by((): readonly Offer[] => {
    const out: Offer[] = [];
    if (now?.details?.kind === "offer") {
      const { missing, bytes, level } = now.details;
      const has = details === "making" || (map.model.cut?.level ?? -1) >= level;
      if (!has) out.push({ what: "details", service: OPENFREEMAP, missing, bytes });
    }
    if (now?.heights?.kind === "offer") {
      const { missing, bytes, cell } = now.heights;
      const has =
        heights === "making" ||
        (heights === "fetched" && (cellNow(map.model) ?? Infinity) <= cell * 1.01);
      if (!has) out.push({ what: "heights", service: MAPTERHORN, missing, bytes });
    }
    return out;
  });

  /** Those of them the user does not want. */
  let left = $state.raw<readonly string[]>([]);
  const chosen = $derived(
    offers.length > 1 ? offers.filter(({ what }) => !left.includes(what)) : offers,
  );
  const asked = $derived(chosen.filter(({ missing }) => missing > 0));
  const names = $derived(
    new Intl.ListFormat(context.services.language.locale()).format(
      asked.map(({ service }) => service.name),
    ),
  );

  function choose(what: string, isWanted: boolean): void {
    left = isWanted ? left.filter((one) => one !== what) : [...left, what];
  }

  const textOf = ({ what, service, missing, bytes }: Offer): string =>
    missing === 0
      ? t(mapLabel(`${what}.kept`))
      : t(mapLabel(`${what}.offer`), {
          name: service.name,
          host: service.host,
          size: Math.max(1, Math.round(bytes / 1e6)),
        });

  /** The day the data of the map's details is from. */
  const day = $derived.by((): string | null => {
    const [, year, month, date] =
      /^osm-(\d{4})(\d\d)(\d\d)$/.exec(map.cut?.data ?? "") ?? [];
    if (year === undefined) return null;
    return new Intl.DateTimeFormat(context.services.language.locale(), {
      dateStyle: "long",
      timeZone: "UTC",
    }).format(Date.UTC(Number(year), Number(month) - 1, Number(date)));
  });
</script>

<div class="finer" data-part="finer">
  {#if details === "making" || heights === "making"}
    <p role="status">{t(mapLabel("details.making"))}</p>
  {:else if offers.length > 0}
    {#if details === "fewer" && offers[0]?.what === "details"}
      <p>{t(mapLabel("details.fewer"))}</p>
    {/if}
    {#if offers.length > 1}
      <p>{t(mapLabel("finer.offers"))}</p>
      <ul>
        {#each offers as offer (offer.what)}
          <li>
            <label>
              <input
                type="checkbox"
                name={offer.what}
                checked={!left.includes(offer.what)}
                onchange={(event) => choose(offer.what, event.currentTarget.checked)}
              />
              <span>{textOf(offer)}</span>
            </label>
          </li>
        {/each}
      </ul>
    {:else}
      <p>{textOf(offers[0]!)}</p>
    {/if}
    {#if asked.length > 0}
      <p>
        {t(mapLabel("finer.sees"), { name: names })}
        {#each asked as { service } (service.id)}
          <a href={service.privacy} target="_blank" rel="noopener noreferrer"
            >{t(mapLabel("finer.privacy"), { name: service.name })}</a
          >
        {/each}
      </p>
    {/if}
    {#if chosen.length > 0}
      <p>{t(mapLabel("finer.after"))}</p>
    {/if}
    {#if chosen.some(({ what }) => what === "details")}
      <p data-part="licence">{t(mapLabel("details.licence"))}</p>
    {/if}
    <div class="row">
      <button
        type="button"
        class="main"
        data-command={MAP_COMMANDS.fetchFiner}
        disabled={isBusy || chosen.length === 0}
        onclick={() => {
          const has = (what: string): boolean => chosen.some((one) => one.what === what);
          actions.fetchFiner(id, { details: has("details"), heights: has("heights") });
          focusCanvas();
        }}
        >{t(
          mapLabel(chosen.length > 0 && asked.length === 0 ? "finer.use" : "finer.start"),
        )}</button
      >
      <button
        type="button"
        onclick={() => {
          onclose();
          focusCanvas();
        }}>{t(mapLabel("finer.later"))}</button
      >
    </div>
  {:else}
    {#if now?.details?.kind === "none"}
      <p>{t(mapLabel("details.none"))}</p>
    {/if}
    {#if heights === "off"}
      <p>{t(mapLabel("heights.off"))}</p>
    {:else if now?.heights?.kind === "wide"}
      <p>{t(mapLabel("heights.wide"), { kilometres: now.heights.kilometres })}</p>
    {:else if now?.heights?.kind === "none"}
      <p>{t(mapLabel("heights.none"), { name: MAPTERHORN.name })}</p>
    {/if}
  {/if}
  {#if details === "off"}
    <p>{t(mapLabel("details.wide"), { kilometres: widestDetails() })}</p>
  {/if}
  {#if details === "fetched" || details === "fewer"}
    <p data-part="details-from">
      {day === null
        ? t(mapLabel("details.has"))
        : t(mapLabel("details.has.day"), { date: day })}
      {#if !map.hasCountries}{t(mapLabel("details.areas"))}{/if}
    </p>
  {/if}
  {#if heights === "fetched"}
    <p>{t(mapLabel("heights.has"), { name: MAPTERHORN.name })}</p>
  {/if}
  {#each [["detailsFrom", "details.own"], ["heightsFrom", "heights.own"]] as const as [key, words] (key)}
    {#if map.model[key] !== null}
      <button
        type="button"
        class="link"
        data-own={key}
        onclick={() => {
          actions.useOwn(id, key);
          focusCanvas();
        }}>{t(mapLabel(words))}</button
      >
    {/if}
  {/each}
</div>

<style>
  .finer {
    margin-top: 8px;
    padding: 8px;
    border: 1px solid #bfdbfe;
    border-radius: 8px;
    background: #eff6ff;
  }
  p,
  ul,
  label {
    font-size: 13px;
  }
  p,
  ul {
    margin: 0 0 6px;
  }
  ul {
    padding: 0;
    list-style: none;
  }
  li + li {
    margin-top: 4px;
  }
  label {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 6px;
    cursor: pointer;
  }
  input {
    width: 16px;
    height: 16px;
    margin: 1px 0 0;
    accent-color: #2563eb;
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
  a {
    margin-right: 8px;
  }
  a,
  .link {
    color: #1d4ed8;
    font-size: 13px;
  }
  .link {
    display: block;
    margin-top: 6px;
    padding: 2px 0;
    border: none;
    background: none;
    text-align: start;
    text-decoration: underline;
    cursor: pointer;
  }
  button:focus-visible,
  input:focus-visible,
  a:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 1px;
  }
</style>
