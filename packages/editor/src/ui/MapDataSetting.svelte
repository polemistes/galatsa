<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  The fine map data in the settings of the web edition
  (docs/adr/0081-map-data-in-the-editions.md): how much of it is on this
  machine, a button that fetches the rest, how far that has come, and one that
  takes it away again.
-->
<script lang="ts">
  import type { I18n } from "@galatsa/i18n";
  import type { KeptData } from "../kept-data.ts";
  import { translator, Watched } from "./reactive.ts";

  let { i18n, data }: { i18n: I18n; data: KeptData } = $props();

  const t = $derived(translator(i18n));
  const watched = $derived(new Watched(data, () => data.state));
  const state = $derived(watched.current);
  $effect(() => data.look());

  /** Whole megabytes, as people count them; never "0" for something that is there. */
  const megabytes = (bytes: number): number =>
    bytes === 0 ? 0 : Math.max(1, Math.round(bytes / 1e6));
  const isAll = $derived(state !== null && state.here >= state.all);
</script>

{#if state !== null}
  <fieldset data-setting="map-data">
    <legend>{t("editor:settings.maps")}</legend>
    <p class="detail">
      {#if isAll}
        {t("editor:settings.maps.all", { all: megabytes(state.all) })}
      {:else}
        {t("editor:settings.maps.detail", { all: megabytes(state.all) })}
        {#if state.here > 0}
          {t("editor:settings.maps.here", { here: megabytes(state.here) })}
        {/if}
      {/if}
    </p>
    {#if state.isFetching}
      <div class="row">
        <progress
          aria-label={t("editor:settings.maps.progress")}
          max={state.all}
          value={state.here}
        ></progress>
        <button type="button" data-action="cancel" onclick={() => data.stop()}>
          {t("editor:settings.maps.cancel")}
        </button>
      </div>
    {:else}
      {#if state.problem !== null}
        <p class="problem" role="alert">
          {t(`editor:settings.maps.${state.problem}`)}
        </p>
      {/if}
      <div class="row">
        {#if !isAll}
          <button type="button" data-action="keep" onclick={() => data.keepAll()}>
            {t("editor:settings.maps.keep")}
          </button>
        {/if}
        {#if state.here > 0}
          <button
            type="button"
            data-action="remove"
            title={t("editor:settings.maps.remove.detail")}
            onclick={() => data.remove()}
          >
            {t("editor:settings.maps.remove")}
          </button>
        {/if}
      </div>
    {/if}
  </fieldset>
{/if}

<style>
  fieldset {
    margin: 0 0 12px;
    padding: 8px 12px;
    border: 1px solid #e2e8f0;
    border-radius: 6px;
  }
  legend {
    padding: 0 4px;
    font-weight: 600;
  }
  .detail,
  .problem {
    margin: 0 0 8px;
    font-size: 13px;
  }
  .detail {
    color: #475569;
  }
  .problem {
    color: #b91c1c;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  progress {
    flex: 1 1 8rem;
  }
  button {
    font: inherit;
    padding: 4px 10px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #fff;
    color: #1e293b;
    cursor: pointer;
  }
  button:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 1px;
  }
</style>
