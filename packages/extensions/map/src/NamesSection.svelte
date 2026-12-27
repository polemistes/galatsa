<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  The names on a map, in the map's panel (docs/adr/0080-names-on-a-map.md): their
  language, which there are, how many towns, and how large they are written; in
  advanced mode the rest of the layers, and a colour and a size for each. Over them
  the names that are picked, to be written in another way or hidden. What it says is
  in names-panel.ts; the layers are rows of layer-list.ts.
-->
<script lang="ts">
  import type { CommandContext } from "@galatsa/extension-api/editing";
  import type { Label } from "@galatsa/extension-api";
  import type { Json } from "@galatsa/core";
  import type { MessageValues } from "@galatsa/i18n";
  import { MAP_COMMANDS } from "./commands.ts";
  import { NAME_ROWS, NAME_SIZE, TOWN_RANK, type NameRow } from "./layer-list.ts";
  import {
    isOwnLayer,
    layerValue,
    type MapPanelActions,
    type MapPanelState,
  } from "./map-panel.ts";
  import { languagesFor, namesPanelState } from "./names-panel.ts";
  import type { MapPanelProps } from "./view-panel.ts";
  import { mapLabel } from "./view.ts";

  interface Props {
    context: CommandContext;
    state: MapPanelState;
    actions: MapPanelActions;
    Control: MapPanelProps["Control"];
    t: (key: Label, values?: MessageValues) => string;
    focusCanvas: () => void;
  }
  let { context, state: map, actions, Control, t, focusCanvas }: Props = $props();

  const uid = $props.id();
  const isAdvanced = $derived(context.mode === "advanced");
  const now = $derived(namesPanelState(map, context));
  const id = $derived(map.ids[0]!);
  const rows = $derived(NAME_ROWS.filter(({ quick }) => isAdvanced || quick));
  const languages = $derived(languagesFor(isAdvanced, map.model.language));

  const FOLDED = "galatsa.map.names-folded";
  let folds = $state(0);
  const isFolded = $derived.by(() => {
    void folds;
    return context.services.settings.get(FOLDED) === true;
  });
  function fold(): void {
    context.services.settings.set(FOLDED, !isFolded);
    folds++;
  }
  /** The layer whose size is shown, in advanced mode. */
  let open = $state<string | null>(null);

  const parts = $derived(now.picked.map(({ part }) => part));
  const isChanged = $derived(now.picked.some(({ choice }) => choice !== undefined));
  /** The layer that has the colour and the size of a row's names. */
  const lettersOf = ({ layer }: NameRow) => (layer === "places" ? "placeNames" : layer);
  const labelOf = (layer: string): string =>
    t(
      NAME_ROWS.find((row) => row.layer === layer || lettersOf(row) === layer)?.label ??
        mapLabel("names"),
    );

  function choose(event: Event): void {
    const { value } = event.currentTarget as HTMLSelectElement;
    actions.pick(map, value === "" ? null : value);
  }
  function rename(event: Event): void {
    const { value } = event.currentTarget as HTMLInputElement;
    const [only] = now.picked;
    if (only === undefined || value === only.text) return;
    actions.rename(id, only.part, value.trim() === only.known ? null : value);
  }
  function key(event: KeyboardEvent): void {
    const field = event.currentTarget as HTMLInputElement;
    if (event.key === "Enter") focusCanvas();
    else if (event.key === "Escape") {
      field.value = now.picked[0]?.text ?? "";
      focusCanvas();
    } else return;
    event.stopPropagation();
  }
</script>

<div data-part="names">
  <h3>
    <button
      type="button"
      class="fold"
      aria-expanded={!isFolded}
      aria-controls="{uid}-names"
      onclick={fold}
    >
      <span class="chevron" class:closed={isFolded} aria-hidden="true"></span>
      {t(mapLabel("names"))}
    </button>
  </h3>

  {#if now.picked.length > 0}
    <div class="picked" data-part="picked-names">
      {#if now.picked.length === 1}
        {@const [only] = now.picked}
        <label for="{uid}-text">{t(mapLabel("names.text"))}</label>
        {#key `${only!.part} ${only!.text}`}
          <input
            id="{uid}-text"
            type="text"
            value={only!.text}
            maxlength="1000"
            data-command={MAP_COMMANDS.rename}
            onchange={rename}
            onkeydown={key}
          />
        {/key}
        <p class="hint">{t(mapLabel("names.move.hint"))}</p>
      {:else}
        <p class="several">
          {t(mapLabel("names.several"), { count: now.picked.length })}
        </p>
      {/if}
      <div class="row">
        <button
          type="button"
          class="button"
          data-command={MAP_COMMANDS.hideNames}
          onclick={() => {
            actions.hideNames(id, parts);
            focusCanvas();
          }}>{t(mapLabel("names.hide"))}</button
        >
        {#if now.towns.length > 0}
          <button
            type="button"
            class="button"
            data-command={MAP_COMMANDS.ownPlaces}
            onclick={() => {
              actions.ownPlaces(id, now.towns);
              focusCanvas();
            }}>{t(mapLabel("place.own"))}</button
          >
        {/if}
        {#if isChanged}
          <button
            type="button"
            class="link"
            data-command={MAP_COMMANDS.resetNames}
            onclick={() => {
              actions.resetNames(map.ids, parts);
              focusCanvas();
            }}>{t(mapLabel("names.reset"))}</button
          >
        {/if}
      </div>
    </div>
  {/if}

  <div id="{uid}-names" role="group" aria-label={t(mapLabel("names"))} hidden={isFolded}>
    <div class="field">
      <label for="{uid}-language">{t(mapLabel("language"))}</label>
      <select
        id="{uid}-language"
        value={now.language ?? ""}
        data-command={MAP_COMMANDS.setLanguage}
        onchange={(event) =>
          actions.setLanguage(map.ids, (event.currentTarget as HTMLSelectElement).value)}
      >
        {#if now.language === null}<option value=""></option>{/if}
        {#each languages as language (language)}
          <option value={language}>{t(mapLabel(`language.${language}`))}</option>
        {/each}
      </select>
    </div>

    <div class="layers" class:quick={!isAdvanced}>
      {#each rows as row (row.layer)}
        {@const { layer } = row}
        {@const letters = lettersOf(row)}
        {@const on = layerValue(map, layer, "on")}
        {@const name = t(row.label)}
        <div class="layer" data-layer={layer}>
          <div class="row">
            <input
              id="{uid}-{layer}"
              type="checkbox"
              checked={on.value === true && !on.isMixed}
              indeterminate={on.isMixed}
              onchange={(event) =>
                actions.setLayer(map.ids, layer, {
                  on: (event.currentTarget as HTMLInputElement).checked,
                })}
            />
            <label for="{uid}-{layer}">{name}</label>
            {#if isAdvanced}
              {@const colour = layerValue(map, letters, "color")}
              {#if isOwnLayer(map, layer) || isOwnLayer(map, letters)}
                <button
                  type="button"
                  class="small"
                  title={t(mapLabel("layers.reset"), { layer: name })}
                  aria-label={t(mapLabel("layers.reset"), { layer: name })}
                  onclick={() => {
                    actions.resetLayers(map, [layer, letters]);
                    focusCanvas();
                  }}
                  ><svg viewBox="0 0 24 24" aria-hidden="true"
                    ><path d="M9 14L4 9l5-5M4 9h11a5 5 0 0 1 0 10h-4" /></svg
                  ></button
                >
              {/if}
              <button
                type="button"
                class="small"
                aria-expanded={open === layer}
                aria-label={t(mapLabel("layers.more"), { layer: name })}
                title={t(mapLabel("layers.more"), { layer: name })}
                onclick={() => (open = open === layer ? null : layer)}
                ><span class="chevron" class:closed={open !== layer}></span></button
              >
              <span class:faded={on.value !== true}>
                <Control
                  id="{uid}-{layer}-colour"
                  control={{ kind: "color" }}
                  value={colour.value}
                  mixed={colour.isMixed}
                  label={t(mapLabel("layers.colour"), { layer: name })}
                  onchange={(color) => actions.setLayer(map.ids, letters, { color })}
                  onpreview={(color) =>
                    actions.previewLayer(map, letters, "color", color)}
                  oncancel={() => actions.clearPreview()}
                />
              </span>
            {/if}
          </div>
          {#if isAdvanced && open === layer}
            {#if layer === "places"}
              {#each [["placeNames", "on", "names.placeNames"], ["places", "capitals", "names.capitals"]] as const as [of, property, label] (property)}
                {@const value = layerValue(map, of, property)}
                <label class="check">
                  <input
                    type="checkbox"
                    checked={value.value === true}
                    indeterminate={value.isMixed}
                    onchange={(event) =>
                      actions.setLayer(map.ids, of, {
                        [property]: (event.currentTarget as HTMLInputElement).checked,
                      })}
                  />
                  {t(mapLabel(label))}
                </label>
              {/each}
              {@render slider("places", "size", mapLabel("names.symbols"), NAME_SIZE)}
            {/if}
            {@render slider(letters, "size", mapLabel("names.size"), NAME_SIZE)}
          {/if}
        </div>
      {/each}
    </div>

    {#if layerValue(map, "places", "on").value === true}
      {@render slider("places", "rank", mapLabel("names.towns"), TOWN_RANK)}
    {/if}
    {#if !isAdvanced || open === null}
      {@const size = actions.nameSize(map)}
      <div class="field" data-property="size">
        <label for="{uid}-size">{t(mapLabel("names.size"))}</label>
        <div class="control">
          <Control
            id="{uid}-size"
            control={NAME_SIZE}
            value={size.value}
            mixed={size.isMixed}
            label={t(mapLabel("names.size"))}
            onchange={(value) => actions.sizeNames(map.ids, value as number)}
            onpreview={(value) => actions.previewNameSize(map, value as number)}
            oncancel={() => actions.clearPreview()}
          />
        </div>
      </div>
    {/if}

    {#if now.hidden > 0}
      <p>
        {t(mapLabel("names.hidden"), { count: now.hidden })}
        <button
          type="button"
          class="link"
          data-command={MAP_COMMANDS.resetNames}
          onclick={() => {
            actions.showNames(map.ids);
            focusCanvas();
          }}>{t(mapLabel("names.show"))}</button
        >
      </p>
    {/if}
    {#if now.listed.length > 0}
      <select
        aria-label={t(mapLabel("names.find"))}
        value={parts.length === 1 ? parts[0] : ""}
        onchange={choose}
      >
        <option value="">{t(mapLabel("names.find.none"))}</option>
        {#each now.listed as { layer, names } (layer)}
          <optgroup label={labelOf(layer)}>
            {#each names as { part, text } (part)}
              <option value={part}>{text}</option>
            {/each}
          </optgroup>
        {/each}
      </select>
      {#if now.picked.length === 0}
        <p class="hint">{t(mapLabel("names.hint"))}</p>
      {/if}
    {/if}
  </div>
</div>

{#snippet slider(
  layer: "places" | ReturnType<typeof lettersOf>,
  property: "size" | "rank",
  label: Label,
  control: typeof NAME_SIZE | typeof TOWN_RANK,
)}
  {@const value = layerValue(map, layer, property)}
  <div class="field" data-property="{layer}/{property}">
    <label for="{uid}-{layer}-{property}">{t(label)}</label>
    <div class="control">
      <Control
        id="{uid}-{layer}-{property}"
        {control}
        value={value.value}
        mixed={value.isMixed}
        label={t(label)}
        onchange={(next: Json) => actions.setLayer(map.ids, layer, { [property]: next })}
        onpreview={(next: Json) => actions.previewLayer(map, layer, property, next)}
        oncancel={() => actions.clearPreview()}
      />
    </div>
  </div>
{/snippet}

<style>
  h3 {
    margin: 12px 0 4px -4px;
    font-size: 13px;
    font-weight: 600;
    color: #334155;
  }
  button,
  select,
  input {
    font: inherit;
    color: inherit;
  }
  button:focus-visible,
  select:focus-visible,
  input:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 1px;
  }
  .fold {
    display: flex;
    align-items: center;
    gap: 4px;
    width: 100%;
    padding: 2px 4px;
    border: none;
    border-radius: 4px;
    background: none;
    font-weight: 600;
    text-align: start;
    cursor: pointer;
  }
  .fold:hover,
  .button:hover,
  .small:hover {
    background: #f1f5f9;
  }
  .chevron {
    width: 0.4em;
    height: 0.4em;
    margin: 0 0.2em;
    border-right: 2px solid currentColor;
    border-bottom: 2px solid currentColor;
    transform: rotate(45deg) translate(-0.1em, -0.1em);
    transition: transform 0.1s;
  }
  .chevron.closed {
    transform: rotate(-45deg);
  }
  .picked {
    margin: 4px 0 8px;
    padding: 8px;
    border: 1px solid #bfdbfe;
    border-radius: 8px;
    background: #eff6ff;
    font-size: 13px;
  }
  .picked input {
    width: 100%;
    box-sizing: border-box;
    margin-top: 2px;
    padding: 3px 6px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #fff;
  }
  .several {
    margin-top: 0;
    font-weight: 600;
  }
  .button {
    padding: 3px 12px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #fff;
    cursor: pointer;
  }
  .link {
    padding: 2px 0;
    border: none;
    background: none;
    color: #1d4ed8;
    font-size: 13px;
    text-align: start;
    text-decoration: underline;
    cursor: pointer;
  }
  select {
    width: 100%;
    min-width: 0;
    box-sizing: border-box;
    padding: 3px 6px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #fff;
  }
  p {
    margin: 4px 0;
    font-size: 13px;
  }
  .hint {
    color: #64748b;
  }
  .layers {
    margin: 4px 0;
    font-size: 13px;
  }
  .layers.quick {
    display: grid;
    grid-template-columns: auto 1fr;
    column-gap: 14px;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 26px;
  }
  .picked .row {
    margin-top: 6px;
    gap: 10px;
  }
  .layer .row > label {
    flex: 1 1 auto;
    min-width: 0;
  }
  .faded {
    opacity: 0.45;
  }
  .small {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    padding: 0;
    border: none;
    border-radius: 5px;
    background: none;
    color: #64748b;
    cursor: pointer;
  }
  .small svg {
    width: 15px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .field {
    display: grid;
    grid-template-columns: 7rem 1fr;
    align-items: center;
    gap: 6px;
    margin: 4px 0;
    font-size: 13px;
  }
  .control {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .layer .field,
  .check {
    margin-inline-start: 22px;
  }
  .check {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 24px;
  }
</style>
