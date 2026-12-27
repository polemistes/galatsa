<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  The user's settings (user-settings.ts): the language, quick or advanced
  mode (docs/adr/0047), how the wheel navigates, and whether the camera may
  move; in the web edition the map data kept on the machine (docs/adr/0081);
  what has been fetched for maps from services of others (docs/adr/0088);
  and "About Galatsa". They belong to the user, not to
  the presentation, and are kept in the browser. A modal dialog: the keyboard
  stays in it, Escape or "Close" closes it, and focus goes back to where it
  was.
-->
<script lang="ts">
  import { LOCALES, isLocale } from "@galatsa/i18n";
  import type { MotionPreference } from "@galatsa/extension-api/editing";
  import type { Mode } from "@galatsa/extension-api";
  import type { Navigation } from "@galatsa/player";
  import type { EditorApp } from "../app.ts";
  import AboutDialog from "./AboutDialog.svelte";
  import FetchedDataSetting from "./FetchedDataSetting.svelte";
  import MapDataSetting from "./MapDataSetting.svelte";
  import { MODE_SETTING, MOTION_SETTING, NAVIGATION_SETTING } from "../user-settings.ts";
  import { translator, Watched } from "./reactive.ts";

  let { app, onclose }: { app: EditorApp; onclose: () => void } = $props();

  const i18n = $derived(app.i18n);
  const t = $derived(translator(i18n));
  const language = $derived(new Watched(i18n, () => i18n.locale));
  const navigation = $derived(
    new Watched(app.settings, () => app.settings.get(NAVIGATION_SETTING)),
  );
  const motion = $derived(
    new Watched(app.settings, () => app.settings.get(MOTION_SETTING)),
  );

  const mode = $derived(new Watched(app.settings, () => app.settings.get(MODE_SETTING)));
  const MODE_CHOICES: readonly Mode[] = ["quick", "advanced"];
  const NAVIGATION_CHOICES: readonly Navigation[] = ["mouse", "trackpad"];
  const MOTION_CHOICES: readonly MotionPreference[] = ["system", "reduce", "allow"];

  let dialog: HTMLDialogElement | undefined = $state();
  let isAboutOpen = $state(false);

  $effect(() => {
    if (dialog !== undefined && !dialog.open) dialog.showModal();
  });

  function chooseLanguage(event: Event): void {
    const value = (event.currentTarget as HTMLSelectElement).value;
    if (isLocale(value)) i18n.setLocale(value);
  }
</script>

<dialog
  bind:this={dialog}
  class="galatsa-settings"
  aria-labelledby="galatsa-settings-heading"
  {onclose}
>
  <h2 id="galatsa-settings-heading">{t("editor:settings.heading")}</h2>

  <label class="row">
    <span class="name">{t("editor:toolbar.language")}</span>
    <select data-setting="language" value={language.current} onchange={chooseLanguage}>
      {#each LOCALES as locale (locale)}
        <option value={locale}>{t(`editor:language.${locale}`)}</option>
      {/each}
    </select>
  </label>

  <fieldset data-setting="mode">
    <legend>{t("editor:settings.mode")}</legend>
    {#each MODE_CHOICES as choice (choice)}
      <label class="choice">
        <input
          type="radio"
          name="galatsa-mode"
          value={choice}
          checked={mode.current === choice}
          onchange={() => app.settings.set(MODE_SETTING, choice)}
        />
        <span>
          <span class="name">{t(`editor:settings.mode.${choice}`)}</span>
          <span class="detail">{t(`editor:settings.mode.${choice}.detail`)}</span>
        </span>
      </label>
    {/each}
  </fieldset>

  <fieldset data-setting="navigation">
    <legend>{t("editor:settings.navigation")}</legend>
    {#each NAVIGATION_CHOICES as choice (choice)}
      <label class="choice">
        <input
          type="radio"
          name="galatsa-navigation"
          value={choice}
          checked={navigation.current === choice}
          onchange={() => app.settings.set(NAVIGATION_SETTING, choice)}
        />
        <span>
          <span class="name">{t(`editor:settings.navigation.${choice}`)}</span>
          <span class="detail">{t(`editor:settings.navigation.${choice}.detail`)}</span>
        </span>
      </label>
    {/each}
  </fieldset>

  <fieldset data-setting="motion">
    <legend>{t("editor:settings.motion")}</legend>
    {#each MOTION_CHOICES as choice (choice)}
      <label class="choice">
        <input
          type="radio"
          name="galatsa-motion"
          value={choice}
          checked={motion.current === choice}
          onchange={() => app.settings.set(MOTION_SETTING, choice)}
        />
        <span class="name">{t(`editor:settings.motion.${choice}`)}</span>
      </label>
    {/each}
    <p class="detail">{t("editor:settings.motion.detail")}</p>
  </fieldset>

  {#if app.mapData !== null}
    <MapDataSetting {i18n} data={app.mapData} />
  {/if}
  {#each app.fetchedData as data (data.name)}
    <FetchedDataSetting {i18n} {data} />
  {/each}

  <div class="buttons">
    {#if app.about !== null}
      <button type="button" data-action="about" onclick={() => (isAboutOpen = true)}>
        {t("editor:about.heading")}
      </button>
    {/if}
    <button type="button" class="close" onclick={() => dialog?.close()}>
      {t("editor:settings.close")}
    </button>
  </div>
  {#if isAboutOpen && app.about !== null}
    <AboutDialog {i18n} about={app.about} onclose={() => (isAboutOpen = false)} />
  {/if}
</dialog>

<style>
  dialog {
    width: min(30rem, calc(100% - 32px));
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
  .row {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 12px;
  }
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
  .choice {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 4px 0;
  }
  .choice input {
    margin-top: 3px;
  }
  .name {
    display: block;
  }
  .detail {
    display: block;
    margin: 2px 0 0;
    color: #475569;
    font-size: 13px;
  }
  select,
  button {
    font: inherit;
    padding: 4px 10px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #fff;
    color: #1e293b;
  }
  button {
    cursor: pointer;
  }
  button:focus-visible,
  select:focus-visible,
  input:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 1px;
  }
  .buttons {
    display: flex;
  }
  .close {
    margin-inline-start: auto;
  }
</style>
