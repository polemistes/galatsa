<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  The panel over the canvas that asks what of a map file is to come
  (docs/adr/0086-importing-map-files.md): the year, where the file has more than one;
  which map; which of its fields is the name; how much of it; and whom it is from.
  Everything the file says is shown as text and nothing else.
-->
<script lang="ts">
  import { onMount } from "svelte";
  import { fileChooserOf, onFileChooser, totalOf } from "./files/choice.ts";
  import type { Counted } from "./files/file.ts";
  import { MOST } from "./files/file-limits.ts";
  import { translator, type ViewPanelProps } from "./view-panel.ts";
  import { mapLabel } from "./view.ts";

  let { context, i18n, focusCanvas }: ViewPanelProps = $props();

  const t = $derived(translator(i18n));
  // svelte-ignore state_referenced_locally
  const doc = context.doc;
  const id = $props.id();

  /** Rises with every change of the chooser. */
  let version = $state(0);
  onMount(() => onFileChooser(doc, () => version++));

  const chooser = $derived((void version, fileChooserOf(doc)));
  const now = $derived((void version, chooser?.state));
  const counted = $derived((void version, chooser?.counted ?? null));
  const canInsert = $derived((void version, chooser?.canInsert ?? false));
  const years = $derived(now?.facts?.years ?? null);
  const isMany = $derived(counted !== null && totalOf(counted) > MOST);

  /** What is written in the field of the year: it may not be a year yet. */
  let written = $state<string | null>(null);
  let first: HTMLElement | undefined = $state();
  let isAsked = false;

  // The first thing asked about has the keyboard, once for each file.
  $effect(() => {
    if (now?.facts == null) {
      isAsked = false;
      written = null;
    } else if (!isAsked && first !== undefined) {
      isAsked = true;
      first.focus();
      if (first instanceof HTMLInputElement) first.select();
    }
  });

  const yearText = (year: number): string =>
    year < 0 ? t(mapLabel("file.year.bc"), { year: String(-year) }) : String(year);

  function amount({ areas, lines, places }: Counted): string {
    const parts = [
      areas > 0 ? t(mapLabel("file.areas"), { count: areas }) : "",
      lines > 0 ? t(mapLabel("file.lines"), { count: lines }) : "",
      places > 0 ? t(mapLabel("file.places"), { count: places }) : "",
    ];
    return parts.filter((part) => part !== "").join(", ");
  }

  function writeYear(text: string): void {
    written = text;
    const year = yearIn(text);
    if (Number.isInteger(year)) chooser?.setYear(year);
  }

  const yearIn = (text: string): number =>
    text.trim() === "" ? NaN : Number(text.trim().replace("−", "-"));
  const isYear = $derived(written === null || yearIn(written) === now?.year);

  async function insert(): Promise<void> {
    if ((await chooser?.insert()) === true) focusCanvas();
  }

  function cancel(): void {
    chooser?.cancel();
    focusCanvas();
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      cancel();
    } else if (
      event.key === "Enter" &&
      event.target instanceof HTMLInputElement &&
      event.target.type !== "checkbox"
    ) {
      event.preventDefault();
      if (isYear) void insert();
    }
  }
</script>

{#if chooser !== null && now !== undefined}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <section class="file-panel" aria-label={t(mapLabel("file.panel"))} {onkeydown}>
    <header>
      <h2>
        <bdi>{now.name}</bdi>
        <span class="amount" role="status" data-part="amount">
          {#if now.hasFailed || now.facts === null || counted === null}
            &nbsp;
          {:else if totalOf(counted) === 0}
            {t(mapLabel(years === null ? "file.nothing" : "file.nothing.year"))}
          {:else}
            {amount(counted)}
          {/if}
        </span>
      </h2>
      <button type="button" class="quiet" data-action="cancel-file" onclick={cancel}
        >{t(mapLabel("file.cancel"))}</button
      >
      <button
        type="button"
        class="primary"
        data-action="insert-file"
        disabled={!canInsert || !isYear}
        onclick={insert}>{t(mapLabel("file.insert"))}</button
      >
    </header>

    {#if now.hasFailed}
      <p class="hint failed" role="alert">{t(mapLabel("file.failed"))}</p>
    {:else if now.facts === null}
      <p class="hint" role="status">{t(mapLabel("file.reading"))}</p>
    {:else}
      {@const { facts } = now}
      <div class="fields">
        {#if years !== null}
          <label for="{id}-year">{t(mapLabel("file.year"))}</label>
          <div>
            {#if years.form === "span"}
              <input
                id="{id}-year"
                class="year"
                type="text"
                inputmode="text"
                autocomplete="off"
                aria-describedby="{id}-years"
                aria-invalid={!isYear}
                value={written ?? String(now.year)}
                bind:this={first}
                oninput={(event) => writeYear(event.currentTarget.value)}
              />
              <span class="hint" id="{id}-years"
                >{t(mapLabel("file.year.about"), {
                  first: yearText(years.first),
                  last: yearText(years.last),
                })}
                {#if years.first < 0}{t(mapLabel("file.year.minus"))}{/if}</span
              >
            {:else}
              <select
                id="{id}-year"
                bind:this={first}
                onchange={(event) => chooser.setYear(Number(event.currentTarget.value))}
              >
                {#each years.years as year (year)}
                  <option value={year} selected={year === now.year}
                    >{yearText(year)}</option
                  >
                {/each}
              </select>
            {/if}
          </div>
        {/if}

        {#if now.targets.length > 0}
          <label for="{id}-target">{t(mapLabel("file.target"))}</label>
          <div>
            <select
              id="{id}-target"
              value={now.target ?? ""}
              onchange={({ currentTarget: { value } }) =>
                chooser.setTarget(value === "" ? null : value)}
            >
              {#each now.targets as target (target.id)}
                <option value={target.id}>{target.name}</option>
              {/each}
              <option value="">{t(mapLabel("file.target.new"))}</option>
            </select>
            {#if now.isBeside}
              <span class="hint" role="status"
                >{t(
                  mapLabel(now.target === null ? "file.beside" : "file.beside.chosen"),
                )}</span
              >
            {:else if now.targets.length > 1}
              <span class="hint">{t(mapLabel("file.target.about"))}</span>
            {/if}
          </div>
        {/if}

        <label for="{id}-field">{t(mapLabel("file.field"))}</label>
        <div>
          <select
            id="{id}-field"
            value={now.field ?? ""}
            onchange={({ currentTarget: { value } }) =>
              chooser.setField(value === "" ? null : value)}
          >
            {#each facts.names as { key, examples } (key)}
              <option value={key}
                >{t(mapLabel("file.field.examples"), {
                  field: key,
                  examples: examples.join(", "),
                })}</option
              >
            {/each}
            <option value="">{t(mapLabel("file.field.none"))}</option>
          </select>
        </div>

        <label for="{id}-credit">{t(mapLabel("file.credit"))}</label>
        <div class="credit">
          <input
            id="{id}-credit"
            type="text"
            autocomplete="off"
            maxlength="300"
            aria-describedby="{id}-credit-about"
            placeholder={t(mapLabel("file.credit.placeholder"))}
            value={now.credit}
            oninput={(event) => chooser.choose({ credit: event.currentTarget.value })}
          />
          <span class="hint" id="{id}-credit-about"
            >{t(mapLabel("file.credit.about"))}</span
          >
        </div>
      </div>

      <div class="ticks">
        {#if now.seen !== null && now.all !== null && totalOf(now.seen) > 0 && totalOf(now.seen) < totalOf(now.all)}
          <label>
            <input
              type="checkbox"
              data-tick="seen"
              checked={now.isSeenOnly}
              onchange={(event) => chooser.setSeenOnly(event.currentTarget.checked)}
            />
            {t(mapLabel("file.seen"), {
              count: totalOf(now.seen),
              all: totalOf(now.all),
            })}
          </label>
        {/if}
        {#if counted !== null && counted.areas > 0}
          {#if now.field !== null}
            <label title={t(mapLabel("file.names.about"))}>
              <input
                type="checkbox"
                data-tick="names"
                checked={now.writesNames}
                onchange={(event) =>
                  chooser.choose({ writesNames: event.currentTarget.checked })}
              />
              {t(mapLabel("file.names"))}
            </label>
          {/if}
          <label>
            <input
              type="checkbox"
              data-tick="countries"
              checked={now.hidesCountries}
              onchange={(event) =>
                chooser.choose({ hidesCountries: event.currentTarget.checked })}
            />
            {t(mapLabel("file.countries"))}
          </label>
        {/if}
        {#if counted !== null && counted.wholes > 0}
          <label>
            <input
              type="checkbox"
              data-tick="wholes"
              checked={now.takesWholes}
              onchange={(event) => chooser.setWholes(event.currentTarget.checked)}
            />
            {t(mapLabel("file.wholes"), { count: counted.wholes })}
          </label>
        {/if}
        {#if isMany}
          <p class="hint failed" role="alert">
            {t(mapLabel("file.many"), { most: MOST })}
          </p>
          <label>
            <input
              type="checkbox"
              data-tick="largest"
              checked={now.isLargestOnly}
              onchange={(event) =>
                chooser.choose({ isLargestOnly: event.currentTarget.checked })}
            />
            {t(mapLabel("file.largest"), { most: MOST })}
          </label>
        {/if}
      </div>

      {#if counted?.list && counted.list.length > 1}
        {@const list = counted.list}
        <details>
          <summary>{t(mapLabel("file.which"))}</summary>
          <div class="row">
            <button
              type="button"
              onclick={() =>
                chooser.setTaken(
                  list.map((one) => one.id),
                  true,
                )}>{t(mapLabel("file.which.all"))}</button
            >
            <button
              type="button"
              onclick={() =>
                chooser.setTaken(
                  list.map((one) => one.id),
                  false,
                )}>{t(mapLabel("file.which.none"))}</button
            >
          </div>
          <ul>
            {#each list as one (one.id)}
              <li>
                <label>
                  <input
                    type="checkbox"
                    checked={!now.without.has(one.id)}
                    onchange={(event) =>
                      chooser.setTaken([one.id], event.currentTarget.checked)}
                  />
                  <bdi>{one.name === "" ? t(mapLabel("file.unnamed")) : one.name}</bdi>
                </label>
              </li>
            {/each}
          </ul>
        </details>
      {/if}
    {/if}
  </section>
{/if}

<style>
  .file-panel {
    box-sizing: border-box;
    width: 100%;
    max-height: min(32rem, 70vh);
    overflow: auto;
    padding: 10px 12px;
    background: #fff;
    border: 1px solid #cbd5e1;
    border-radius: 8px;
    box-shadow: 0 4px 16px rgba(15, 23, 42, 0.18);
    color: #0f172a;
  }
  header {
    display: flex;
    gap: 6px;
    align-items: center;
  }
  h2 {
    flex: 1;
    min-width: 0;
    margin: 0;
    font-size: 14px;
    overflow-wrap: anywhere;
  }
  .amount {
    margin-inline-start: 6px;
    font-weight: normal;
    color: #475569;
  }
  .fields {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 6px 10px;
    align-items: baseline;
    margin-top: 10px;
  }
  .fields > div {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 10px;
    align-items: baseline;
  }
  button,
  select,
  input[type="text"] {
    font: inherit;
    padding: 5px 10px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #fff;
    color: #1e293b;
  }
  button {
    cursor: pointer;
    white-space: nowrap;
  }
  select {
    max-width: 100%;
  }
  .year {
    width: 5.5rem;
  }
  .credit input {
    flex: 1 1 100%;
  }
  input[aria-invalid="true"] {
    border-color: #b91c1c;
  }
  button:hover:not(:disabled) {
    background: #f1f5f9;
  }
  .primary {
    background: #2563eb;
    border-color: #2563eb;
    color: #fff;
  }
  .primary:hover:not(:disabled) {
    background: #1d4ed8;
  }
  .primary:disabled {
    background: #cbd5e1;
    border-color: #cbd5e1;
    color: #475569;
    cursor: default;
  }
  input:focus-visible,
  select:focus-visible,
  summary:focus-visible,
  button:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 1px;
  }
  .ticks {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 18px;
    margin-top: 10px;
  }
  .ticks label,
  li label {
    display: flex;
    gap: 6px;
    align-items: baseline;
  }
  .hint {
    margin: 0;
    font-size: 12px;
    color: #475569;
  }
  p.hint {
    margin-top: 8px;
    flex-basis: 100%;
  }
  .hint.failed {
    color: #b91c1c;
  }
  details {
    margin-top: 10px;
  }
  summary {
    cursor: pointer;
  }
  .row {
    display: flex;
    gap: 6px;
    margin: 6px 0;
  }
  ul {
    max-height: 12rem;
    overflow: auto;
    margin: 0;
    padding: 0;
    list-style: none;
    columns: 14rem;
  }
</style>
