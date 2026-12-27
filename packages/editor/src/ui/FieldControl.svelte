<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  The control of one field (docs/adr/0005, section 3.9), the same in the
  properties panel and in a panel of fields (docs/adr/0023): a number, a
  colour or a fill with the program's picker, a slider, a choice, a tick box
  or text.
  Where the values of several elements differ (`mixed`), or a choice holds a
  value none of its options has, it says so. A change is told once
  (`onchange`); a colour or a slider being dragged is told as a preview
  first, where the caller can show one.
-->
<script lang="ts">
  import type { Json } from "@galatsa/core";
  import { readFill, type Fill, type FillColor } from "@galatsa/extension-api";
  import type { Control } from "@galatsa/extension-api/editing";
  import ColorPicker from "./ColorPicker.svelte";
  import { inPageLanguage } from "./number-field.ts";

  let {
    id,
    control,
    value,
    mixed = false,
    disabled = false,
    label,
    t,
    palette,
    onchange,
    onpreview,
    oncancel,
    onpalette,
    advanced = false,
  }: {
    id: string;
    control: Control;
    value: Json;
    mixed?: boolean;
    /** Shown but not changeable (a locked element's). */
    disabled?: boolean;
    /** The control's accessible name, for the colour swatch. */
    label: string;
    t: (key: string, values?: Record<string, string | number>) => string;
    palette: readonly FillColor[];
    /** False when the change was refused: a number box then shows the value again. */
    onchange: (value: Json) => boolean | void;
    onpreview?: (value: Json) => void;
    oncancel?: () => void;
    onpalette?: (index: number, color: FillColor) => void;
    /** Advanced mode: the colour picker offers transparency (docs/adr/0047). */
    advanced?: boolean;
  } = $props();

  /** A value as the colour picker shows it: a fill, or null for none. */
  function fillOf(json: Json): Fill | null {
    return readFill(json) ?? null;
  }

  function setNumber(event: Event): void {
    const input = event.currentTarget as HTMLInputElement;
    if (control.kind !== "number") return;
    const shown = (): void => {
      input.value = mixed || typeof value !== "number" ? "" : String(value);
    };
    const number = Number(input.value);
    if (input.value.trim() === "" || !Number.isFinite(number)) {
      shown();
      return;
    }
    const accepted = onchange(
      Math.min(control.max ?? Infinity, Math.max(control.min ?? -Infinity, number)),
    );
    // Refused (a width of 0, a locked element): the value as it is.
    if (accepted === false) shown();
  }

  /** A slider's value from its input, within its limits. */
  function rangeValue(event: Event): number | null {
    if (control.kind !== "range") return null;
    const number = Number((event.currentTarget as HTMLInputElement).value);
    if (!Number.isFinite(number)) return null;
    return Math.min(control.max, Math.max(control.min, number));
  }

  /** The slider's value shown beside it (a percentage where asked). */
  function rangeText(): string {
    if (control.kind !== "range" || mixed || typeof value !== "number") return "";
    return control.percent === true ? `${Math.round(value * 100)} %` : String(value);
  }

  function setChoice(event: Event): void {
    if (control.kind !== "select") return;
    const index = Number((event.currentTarget as HTMLSelectElement).value);
    const option = control.options[index];
    if (option !== undefined) onchange(option.value);
  }

  /** The option shown, or "" where the values differ or none has the value. */
  const chosen = $derived.by(() => {
    if (mixed || control.kind !== "select") return "";
    const json = JSON.stringify(value);
    const index = control.options.findIndex((o) => JSON.stringify(o.value) === json);
    return index < 0 ? "" : String(index);
  });
</script>

{#if control.kind === "number"}
  <input
    {id}
    type="number"
    min={control.min}
    max={control.max}
    step={control.step ?? "any"}
    value={mixed || typeof value !== "number" ? "" : value}
    placeholder={mixed ? t("editor:properties.mixed") : ""}
    {disabled}
    onchange={setNumber}
    {@attach inPageLanguage}
  />
  {#if control.unit !== undefined}
    <span class="unit">{t(control.unit)}</span>
  {/if}
{:else if control.kind === "range"}
  <!--
    Dragged: each value is a preview; let go (or a key): set once. The
    browser sends "change" when the drag ends and for each arrow key.
  -->
  <input
    {id}
    type="range"
    min={control.min}
    max={control.max}
    step={control.step ?? "any"}
    value={mixed || typeof value !== "number" ? (control.min + control.max) / 2 : value}
    {disabled}
    class:mixed-range={mixed}
    oninput={(event) => {
      const v = rangeValue(event);
      if (v !== null) onpreview?.(v);
    }}
    onchange={(event) => {
      const v = rangeValue(event);
      if (v !== null) onchange(v);
    }}
  />
  <span class="unit range-value"
    >{mixed ? t("editor:properties.mixed") : rangeText()}</span
  >
{:else if control.kind === "color" || control.kind === "fill"}
  <ColorPicker
    {id}
    {t}
    kind={control.kind}
    patterns={control.kind === "fill"}
    value={fillOf(value)}
    {mixed}
    allowNone={control.allowNone ?? false}
    {disabled}
    {palette}
    {label}
    onpreview={(fill) => onpreview?.(fill)}
    oncommit={(fill) => onchange(fill)}
    oncancel={() => oncancel?.()}
    onpalette={(index, color) => onpalette?.(index, color)}
    {advanced}
  />
  {#if mixed}
    <span class="mixed">{t("editor:properties.mixed")}</span>
  {:else if value === null}
    <span class="mixed">{t("editor:properties.none")}</span>
  {/if}
{:else if control.kind === "select"}
  <select {id} value={chosen} {disabled} onchange={setChoice}>
    {#if chosen === ""}
      <!-- The values differ, or none of the options has the value (a later version's). -->
      <option value="" disabled
        >{mixed ? t("editor:properties.mixed") : t("editor:properties.unknown")}</option
      >
    {/if}
    {#each control.options as option, index (index)}
      <!-- An option for advanced mode only is shown in quick mode while it is the value. -->
      <!-- A hidden one (a removed style) only while it is the value. -->
      {#if chosen === String(index) || ((advanced || option.advanced !== true) && option.hidden !== true)}
        <option value={String(index)}>{option.text ?? t(option.label)}</option>
      {/if}
    {/each}
  </select>
{:else if control.kind === "toggle"}
  <input
    {id}
    type="checkbox"
    checked={value === true && !mixed}
    indeterminate={mixed}
    {disabled}
    onchange={(event) => onchange((event.currentTarget as HTMLInputElement).checked)}
  />
{:else if control.multiline}
  <textarea
    {id}
    value={mixed || typeof value !== "string" ? "" : value}
    placeholder={mixed ? t("editor:properties.mixed") : ""}
    {disabled}
    onchange={(event) => onchange((event.currentTarget as HTMLTextAreaElement).value)}
  ></textarea>
{:else}
  <input
    {id}
    type="text"
    value={mixed || typeof value !== "string" ? "" : value}
    placeholder={mixed ? t("editor:properties.mixed") : ""}
    {disabled}
    onchange={(event) => onchange((event.currentTarget as HTMLInputElement).value)}
  />
{/if}

<style>
  input[type="number"],
  input[type="text"],
  select,
  textarea {
    width: 100%;
    min-width: 0;
    box-sizing: border-box;
    font: inherit;
    padding: 3px 6px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #fff;
    color: inherit;
  }
  input[type="number"] {
    width: 5.5rem;
  }
  input[type="range"] {
    flex: 1 1 auto;
    min-width: 0;
    width: 100%;
  }
  .mixed-range {
    opacity: 0.6;
  }
  .range-value {
    min-width: 3.2em;
    text-align: end;
    font-variant-numeric: tabular-nums;
  }
  .mixed,
  .unit {
    color: #64748b;
  }
</style>
