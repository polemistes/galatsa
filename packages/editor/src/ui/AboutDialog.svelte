<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  "About Galatsa", opened from the settings: the version, the licence, and those
  who made the fonts and the map data the program carries, with thanks
  (docs/adr/0081-map-data-in-the-editions.md).
-->
<script lang="ts">
  import type { I18n } from "@galatsa/i18n";
  import type { About, Credit } from "../about.ts";
  import { translator } from "./reactive.ts";

  let { i18n, about, onclose }: { i18n: I18n; about: About; onclose: () => void } =
    $props();

  const t = $derived(translator(i18n));
  let dialog: HTMLDialogElement | undefined = $state();
  $effect(() => {
    if (dialog !== undefined && !dialog.open) dialog.showModal();
  });
</script>

{#snippet list(credits: readonly Credit[])}
  <ul>
    {#each credits as { name, by, license, terms, address } (name)}
      {@const under = terms === undefined ? license : t(terms)}
      <li>
        <a href={address} target="_blank" rel="noopener noreferrer">{name}</a>
        <span class="detail">{by === name ? under : `${by}. ${under}`}</span>
      </li>
    {/each}
  </ul>
{/snippet}

<dialog
  bind:this={dialog}
  class="galatsa-about"
  aria-labelledby="galatsa-about-heading"
  {onclose}
>
  <h2 id="galatsa-about-heading">{t("editor:about.heading")}</h2>
  <p>{t("editor:about.version", { version: about.version })}</p>
  <p>
    {t("editor:about.license")}
    <a href={about.address} target="_blank" rel="noopener noreferrer">{about.address}</a>
  </p>
  <h3>{t("editor:about.maps")}</h3>
  <p class="detail">{t("editor:about.maps.detail")}</p>
  {@render list(about.mapData)}
  <h3>{t("editor:about.fonts")}</h3>
  {@render list(about.fonts)}
  <div class="buttons">
    <button type="button" onclick={() => dialog?.close()}>
      {t("editor:settings.close")}
    </button>
  </div>
</dialog>

<style>
  dialog {
    width: min(32rem, calc(100% - 32px));
    padding: 16px 20px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #fff;
    color: #1e293b;
    box-shadow: 0 4px 16px rgba(15, 23, 42, 0.2);
    font:
      14px/1.4 system-ui,
      sans-serif;
  }
  dialog::backdrop {
    background: rgba(15, 23, 42, 0.25);
  }
  h2 {
    margin: 0 0 12px;
    font-size: 18px;
  }
  h3 {
    margin: 16px 0 4px;
    font-size: 14px;
  }
  p {
    margin: 0 0 8px;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    margin: 0 0 6px;
  }
  .detail {
    display: block;
    color: #475569;
    font-size: 13px;
  }
  a {
    color: #1d4ed8;
    overflow-wrap: anywhere;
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
  a:focus-visible,
  button:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 1px;
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    margin-top: 12px;
  }
</style>
