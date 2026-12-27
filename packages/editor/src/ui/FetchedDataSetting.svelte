<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  What the user has had fetched from a service of others, in the settings
  (docs/adr/0088-finer-heights.md): how much of it is on this machine, and a button that
  takes it away. Nothing at all where nothing has been fetched.
-->
<script lang="ts">
  import type { I18n } from "@galatsa/i18n";
  import type { FetchedData } from "../kept-data.ts";
  import { translator } from "./reactive.ts";

  let { i18n, data }: { i18n: I18n; data: FetchedData } = $props();

  const t = $derived(translator(i18n));
  /** Null until it is known. */
  let bytes = $state<number | null>(null);
  $effect(() => {
    let isLate = false;
    void data.size().then((size) => {
      if (!isLate) bytes = size;
    });
    return () => (isLate = true);
  });
  let isRemoving = $state(false);

  async function remove(): Promise<void> {
    isRemoving = true;
    try {
      await data.remove();
    } catch (error) {
      console.error(error);
    }
    bytes = await data.size();
    isRemoving = false;
  }
</script>

{#if bytes !== null && bytes > 0}
  <fieldset data-setting="fetched-data">
    <legend>{t("editor:settings.fetched", { name: data.name })}</legend>
    <p>
      {t("editor:settings.fetched.detail", {
        name: data.name,
        size: Math.max(1, Math.round(bytes / 1e6)),
      })}
    </p>
    <button
      type="button"
      data-action="remove"
      disabled={isRemoving}
      onclick={() => void remove()}
    >
      {t("editor:settings.fetched.remove")}
    </button>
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
  p {
    margin: 0 0 8px;
    color: #475569;
    font-size: 13px;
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
