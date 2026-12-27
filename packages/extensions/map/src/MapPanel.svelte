<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  The panel of the map that is selected, over the properties
  (docs/adr/0078-layers-colours-and-disputed-areas.md): the areas that are
  picked, with their colour and, for a disputed area, who holds it, who claims it
  and how it is shown; the colour sets, as small pictures of this map; whose
  borders the map follows, only where there is a choice; and the list of layers.
  What it says and does is in map-panel.ts; the layers are rows of layer-list.ts.
-->
<script lang="ts">
  import type { Json } from "@galatsa/core";
  import { lakesOn } from "./areas.ts";
  import { AREAS_TOOL, DRAW_AREA_TOOL, MAP_COMMANDS, PLACE_TOOL } from "./commands.ts";
  import { GRID } from "./cut.ts";
  import {
    layerFields,
    layerRows,
    rowColour,
    type LayerField,
    type LayerRow,
  } from "./layer-list.ts";
  import {
    MapPanelActions,
    hasOwnColours,
    isOwnLayer,
    layerValue,
    noteAbout,
    panelState,
    type PlacingRow,
  } from "./map-panel.ts";
  import { ALL_MARKED, LAYERS, type Placing } from "./model.ts";
  import FinerData from "./FinerData.svelte";
  import { detailsState, heightsState } from "./finer.ts";
  import NamesSection from "./NamesSection.svelte";
  import { smallMap } from "./small-map.ts";
  import { coarseTerrain } from "./terrain.ts";
  import { THEME_NAMES } from "./theme.ts";
  import { translator, type MapPanelProps } from "./view-panel.ts";
  import { mapLabel } from "./view.ts";

  let { context, i18n, focusCanvas, Control }: MapPanelProps = $props();

  const t = $derived(translator(i18n));
  const uid = $props.id();
  /** Rises when the map's data has been read. */
  let read = $state(0);
  const now = $derived.by(() => {
    void read;
    // The names are in the program's language.
    void t(mapLabel("name"));
    return panelState(context);
  });
  const actions = new MapPanelActions(() => context);

  // What is shown of the map's data is there when it has been read.
  const isReading = $derived(now?.isReading ?? false);
  $effect(() => {
    if (!isReading) return;
    let isWaiting = true;
    void context.services.decoded.settled().then(() => {
      if (isWaiting) read++;
    });
    return () => (isWaiting = false);
  });

  // A colour being dragged is for the maps and the areas it was begun with.
  const subject = $derived(
    now === null ? "" : JSON.stringify([now.ids, now.picked?.parts ?? null]),
  );
  $effect(() => {
    void subject;
    return () => actions.clearPreview();
  });

  const isAdvanced = $derived(context.mode === "advanced");
  /** What the panel says of finer data is shown, for the map it was opened for. */
  let finerOf = $state<string | null>(null);
  const showsFiner = $derived(now !== null && finerOf === now.ids[0]);
  const heights = $derived(now === null ? "off" : heightsState(now.model));
  const details = $derived(now === null ? "off" : detailsState(now.model));
  const listOf = (names: readonly string[]): string =>
    new Intl.ListFormat(context.services.language.locale()).format(names);
  /** One button, for what this map can have: a map of a small area gets both with it. */
  const finerLabel = $derived.by(() => {
    if (details !== "off") return details === "own" ? "details.fetch" : "details.open";
    return heights === "fetched" || heights === "making"
      ? "heights.open"
      : "heights.fetch";
  });
  /** Why the map is coarser than what was fetched for it. */
  const gone = $derived.by(() => {
    if (details === "gone") return "details.gone";
    return heights === "gone" ? "heights.gone" : null;
  });
  const isPicking = $derived(context.services.tools.current() === AREAS_TOOL);
  const isDrawing = $derived(context.services.tools.current() === DRAW_AREA_TOOL);

  // ---- Colour sets ----------------------------------------------------------
  const PICTURE = { w: 96, h: 54 };
  const pictures = $derived.by(() => {
    if (now === null) return [];
    const { model, cut } = now;
    return THEME_NAMES.map((name) => ({
      name,
      map: smallMap(model, cut, name, PICTURE.w, PICTURE.h),
    }));
  });
  const theme = $derived(
    now?.models.every(({ theme }) => theme === now.model.theme) ? now.model.theme : null,
  );

  // ---- Layers ---------------------------------------------------------------
  const FOLDED = "galatsa.map.folded";
  let folds = $state(0);
  const isFolded = $derived.by(() => {
    void folds;
    return context.services.settings.get(FOLDED) === true;
  });
  function fold(): void {
    context.services.settings.set(FOLDED, !isFolded);
    folds++;
  }
  /** The row whose properties are shown, in advanced mode. */
  let open = $state<string | null>(null);

  const has = (row: LayerRow, property: string): boolean =>
    (LAYERS[row.layer] as readonly string[]).includes(property);

  function fieldValue(field: LayerField, value: Json): Json {
    return field.values === undefined ? value : value === field.values[1];
  }
  function storedValue(field: LayerField, value: Json): Json {
    return field.values === undefined ? value : field.values[value === true ? 1 : 0];
  }

  // ---- Borders --------------------------------------------------------------
  /** How many names are shown before the rest is asked for. */
  const FEW = 6;
  let showsAll = $state(false);
  const isMarked = $derived(now?.model.recognition === ALL_MARKED);
  /** The sets to choose between, in groups with a heading each but the first. */
  const choices = $derived.by(() => {
    if (now === null || now.names === null || now.sets.offered.length === 0) return [];
    const { names, sets, model } = now;
    const [first = [], parties = [], others = []] = sets.offered;
    // A set taken over from another map, that has nothing of its own to say here.
    const isListed = isMarked || sets.offered.flat().includes(model.recognition);
    const inOrder = (ids: readonly string[]): { id: string; name: string }[] =>
      names.sortedSets(ids).map((id) => ({ id, name: names.set(id) }));
    return [
      {
        label: null,
        sets: inOrder(isListed ? first : [...first, model.recognition]),
      },
      { label: mapLabel("borders.parties"), sets: inOrder(parties) },
      { label: mapLabel("borders.countries"), sets: inOrder(others) },
    ].filter(({ sets }) => sets.length > 0);
  });
  const asked = $derived.by(() => {
    if (now === null || now.names === null) return null;
    const { names, sets } = now;
    const listOf = (ids: readonly string[]): string | null =>
      ids.length === 0
        ? null
        : names.list(names.sortedSets(ids).map((id) => names.set(id)));
    return {
      areas: sets.areas.map(({ id }) => id!),
      same: listOf(sets.same),
      unknown: listOf(sets.unknown),
      own:
        now.ownPlacings.length === 0
          ? null
          : names.list(now.ownPlacings.map((id) => names.area(id))),
    };
  });

  // ---- Areas ----------------------------------------------------------------
  const listed = $derived.by(() => {
    if (now === null || now.cut === null || now.names === null) return null;
    const { cut, names, model } = now;
    // A map with details has no countries to pick among.
    if (model.cut?.level !== undefined) return null;
    const seen = (layer: string, kind?: string): string[] =>
      names.sorted(
        (cut.layers.get(layer) ?? [])
          .filter(
            (item) => item.kind === "area" && item.box !== null && item.id !== undefined,
          )
          .filter(
            (item) =>
              kind === undefined || (item.class === "disputed") === (kind === "disputed"),
          )
          .map(({ id }) => id!),
      );
    const provinces =
      layerValue({ models: [model] }, "provinces", "on").value === true
        ? seen("provinces")
        : [];
    return {
      countries: seen("land", "country"),
      disputed: seen("land", "disputed"),
      provinces: [...new Set(provinces)],
      // Those that can be found on the map: a fiftieth of its width.
      lakes: names.sorted(
        lakesOn(model, cut, GRID / 50)
          .filter(({ id }) => names.area(id!) !== id)
          .map(({ id }) => id!),
      ),
    };
  });

  function choose(event: Event): void {
    if (now === null) return;
    const select = event.currentTarget as HTMLSelectElement;
    actions.pick(now, select.value === "" ? null : select.value);
  }

  /** A few names, and how many more there are. */
  function few(names: readonly string[], most = FEW): string {
    const { names: on } = now!;
    if (names.length <= most) return on!.list(names);
    return t(mapLabel("borders.more"), {
      names: names.slice(0, most - 1).join(", "),
      count: names.length - most + 1,
    });
  }
  const parties = (ids: readonly string[]): string =>
    now!.names!.list(ids.map((id) => (id === "self" ? t(mapLabel("borders.self")) : id)));

  function placingText({ placing, country }: PlacingRow): string {
    if (placing === "marked") return t(mapLabel("borders.marked"));
    if (placing === "own") return t(mapLabel("borders.alone"));
    return t(mapLabel("borders.of"), { country: country ?? placing.slice(3) });
  }

  /** The panel's top is what a click on the map is about. */
  let top: HTMLElement | undefined = $state();
  let shownParts = "";
  $effect(() => {
    void now;
    const parts = context.services.parts.get()?.parts?.join() ?? "";
    if (parts !== "" && parts !== shownParts) top?.scrollIntoView?.({ block: "nearest" });
    shownParts = parts;
  });
</script>

{#if now !== null}
  {@const state = now}
  <section class="map-panel" aria-label={t(mapLabel("name"))} bind:this={top}>
    <h2>{t(mapLabel("name"))}</h2>
    {#if state.ids.length === 1}
      <div class="buttons">
        <button
          type="button"
          data-command={MAP_COMMANDS.changeView}
          onclick={() => actions.changeView(state.ids)}
          >{t(mapLabel("change-view"))}</button
        >
        {#if state.model.cut?.level === undefined}
          <button
            type="button"
            data-command={MAP_COMMANDS.pickAreas}
            aria-pressed={isPicking}
            title={t(mapLabel("areas.tool.description"))}
            onclick={() => {
              actions.pickAreas(state.ids);
              focusCanvas();
            }}>{t(mapLabel("areas.tool"))}</button
          >
        {/if}
        <button
          type="button"
          data-tool={PLACE_TOOL}
          title={t(mapLabel("place.tool.description"))}
          onclick={() => actions.addPlaces()}>{t(mapLabel("place.add"))}</button
        >
        <button
          type="button"
          data-command={MAP_COMMANDS.drawArea}
          aria-pressed={isDrawing}
          title={t(mapLabel("territory.draw.description"))}
          onclick={() => {
            actions.drawArea(state.ids);
            focusCanvas();
          }}>{t(mapLabel("territory.draw"))}</button
        >
        <button
          type="button"
          data-part="finer-open"
          aria-expanded={showsFiner}
          onclick={() => (finerOf = showsFiner ? null : state.ids[0]!)}
          >{t(mapLabel(finerLabel))}</button
        >
      </div>
      {#if isDrawing}
        <p class="hint" role="status">{t(mapLabel("territory.draw.description"))}</p>
      {/if}
    {/if}

    {#if state.ids.length === 1 && (showsFiner || gone !== null)}
      {#if gone !== null}
        <p class="hint" data-part="finer-gone">{t(mapLabel(gone))}</p>
      {/if}
      {#if showsFiner}
        <FinerData
          {context}
          {state}
          {actions}
          {t}
          {focusCanvas}
          onclose={() => (finerOf = null)}
        />
      {/if}
    {/if}

    {#if state.outdated === "coarse" || (state.outdated === "older" && isAdvanced)}
      <div class="outdated" data-part="outdated">
        <p class="hint">{t(mapLabel(`update.${state.outdated}`))}</p>
        <button
          type="button"
          data-command={MAP_COMMANDS.updateData}
          onclick={() => {
            actions.updateData(state.ids);
            focusCanvas();
          }}
          >{t(mapLabel(state.outdated === "coarse" ? "update.finer" : "update"))}</button
        >
      </div>
    {/if}

    {#if listed !== null}
      <div class="areas" data-part="areas">
        <select
          aria-label={t(mapLabel("areas.find"))}
          value={state.picked?.parts.length === 1 ? state.picked.parts[0] : ""}
          onchange={choose}
        >
          <option value=""
            >{state.picked !== null && state.picked.parts.length > 1
              ? t(mapLabel("areas.several"), { count: state.picked.parts.length })
              : t(mapLabel("areas.find.none"))}</option
          >
          {#each [["areas.countries", listed.countries], ["areas.disputed", listed.disputed], ["areas.provinces", listed.provinces], ["areas.lakes", listed.lakes]] as const as [label, ids] (label)}
            {#if ids.length > 0}
              <optgroup label={t(mapLabel(label))}>
                {#each ids as id (id)}
                  <option value={id}>{state.names!.area(id)}</option>
                {/each}
              </optgroup>
            {/if}
          {/each}
        </select>
        {#if state.picked === null}
          <p class="hint">{t(mapLabel(isPicking ? "areas.hint.tool" : "areas.hint"))}</p>
        {:else}
          {@const picked = state.picked}
          {@const id = state.ids[0]!}
          <div class="picked" data-part="picked">
            {#if picked.parts.length > 1}
              <p class="names">{few(picked.names, 8)}</p>
            {/if}
            <div class="colours">
              {#each state.palette as { value, colour }, i (value)}
                <button
                  type="button"
                  class="swatch"
                  class:chosen={picked.hasOwn && !picked.isMixed && picked.fill === value}
                  style:background={colour}
                  aria-label={t(mapLabel("areas.palette"), { number: i + 1 })}
                  title={t(mapLabel("areas.palette"), { number: i + 1 })}
                  onclick={() => {
                    actions.colour(id, picked.parts, value);
                    focusCanvas();
                  }}
                ></button>
              {/each}
            </div>
            <div class="row">
              <label for="{uid}-area">{t(mapLabel("areas.colour"))}</label>
              <Control
                id="{uid}-area"
                control={{ kind: "fill" }}
                value={picked.fill}
                mixed={picked.isMixed}
                label={t(mapLabel("areas.colour"))}
                onchange={(fill) => actions.colour(id, picked.parts, fill)}
                onpreview={(fill) => actions.previewAreas(state, picked.parts, fill)}
                oncancel={() => actions.clearPreview()}
              />
              {#if picked.hasOwn}
                <button
                  type="button"
                  class="link"
                  data-command={MAP_COMMANDS.clearAreas}
                  onclick={() => {
                    actions.colour(id, picked.parts, null);
                    focusCanvas();
                  }}>{t(mapLabel("areas.clear"))}</button
                >
              {/if}
            </div>
            <button
              type="button"
              class="make"
              data-command={MAP_COMMANDS.makeArea}
              title={t(mapLabel("territory.make.description"))}
              onclick={() => {
                actions.makeArea(state.ids);
                focusCanvas();
              }}
              >{t(mapLabel("territory.make.of"), { names: few(picked.names, 3) })}</button
            >
            {#if picked.placings.length > 0}
              {#if picked.dispute !== null}
                {@const { controlledBy, claimedBy } = picked.dispute}
                <p class="facts">
                  {controlledBy.length === 0
                    ? t(mapLabel("borders.held.none"))
                    : t(mapLabel("borders.held"), { names: parties(controlledBy) })}
                  {claimedBy.length === 0
                    ? t(mapLabel("borders.claimed.none"))
                    : t(mapLabel("borders.claimed"), { names: parties(claimedBy) })}
                </p>
              {/if}
              <fieldset>
                <legend>{t(mapLabel("borders.shown"))}</legend>
                {#each picked.placings as row (row.placing)}
                  <label class="choice">
                    <input
                      type="radio"
                      name="{uid}-placing"
                      value={row.placing}
                      checked={row.placing === picked.placing}
                      onchange={() =>
                        actions.place(state, picked.parts, row.placing as Placing)}
                    />
                    <span>
                      {placingText(row)}
                      {#if row.sets.length > 0}
                        <small
                          >{t(mapLabel("borders.as"), { sets: few(row.sets, 4) })}</small
                        >
                      {/if}
                    </span>
                  </label>
                {/each}
              </fieldset>
              {#if picked.dispute?.isWithoutSource}
                <p class="note">
                  {t(mapLabel("borders.no-source"), {
                    set: state.names!.set(state.model.recognition),
                  })}
                </p>
              {/if}
            {/if}
            {#if picked.whole !== null}
              {@const { id: whole, name } = picked.whole}
              <button
                type="button"
                class="link"
                onclick={() => {
                  actions.pick(state, whole);
                  focusCanvas();
                }}>{t(mapLabel("areas.whole"), { name })}</button
              >
            {/if}
          </div>
        {/if}
      </div>
    {/if}

    <h3>{t(mapLabel("theme"))}</h3>
    <div class="themes" role="group" aria-label={t(mapLabel("theme"))}>
      {#each pictures as { name, map } (name)}
        <button
          type="button"
          class="theme"
          data-theme={name}
          aria-pressed={theme === name}
          onclick={() => {
            if (theme !== name || hasOwnColours(state)) actions.setTheme(state.ids, name);
            focusCanvas();
          }}
        >
          <svg viewBox="0 0 {PICTURE.w} {PICTURE.h}" aria-hidden="true">
            <rect width={PICTURE.w} height={PICTURE.h} fill={map.sea} />
            {#each map.shapes as { d, fill, stroke, width }, i (i)}
              <path
                {d}
                fill={fill ?? "none"}
                fill-rule="evenodd"
                {stroke}
                stroke-width={width}
              />
            {/each}
          </svg>
          <span>{t(mapLabel(`theme.${name}`))}</span>
        </button>
      {/each}
    </div>
    {#if hasOwnColours(state) && theme !== null}
      <button
        type="button"
        class="link"
        onclick={() => {
          actions.setTheme(state.ids, theme);
          focusCanvas();
        }}>{t(mapLabel("theme.reset"))}</button
      >
    {/if}

    {#snippet setOptions(sets: readonly { id: string; name: string }[])}
      {#each sets as { id, name } (id)}
        <option value={id}
          >{(asked?.own ?? null) !== null && id === state.model.recognition
            ? t(mapLabel("borders.changed"), { set: name })
            : name}</option
        >
      {/each}
    {/snippet}
    {#if state.undecided.length > 0}
      <div data-part="borders-undecided">
        <h3>{t(mapLabel("borders"))}</h3>
        <p class="hint">
          {t(mapLabel("details.disputed"), { areas: listOf(state.undecided) })}
        </p>
      </div>
    {/if}
    {#if state.disputed.length > 0 && asked !== null}
      <div data-part="borders">
        <h3>{t(mapLabel("borders"))}</h3>
        {#if choices.length > 0 && !isMarked}
          <label class="stacked" for="{uid}-set">{t(mapLabel("borders.set"))}</label>
          <select
            id="{uid}-set"
            value={state.model.recognition}
            onchange={(event) =>
              actions.follow(state.ids, (event.currentTarget as HTMLSelectElement).value)}
          >
            {#each choices as { label, sets } (label)}
              {#if label === null}
                {@render setOptions(sets)}
              {:else}
                <optgroup label={t(label)}>{@render setOptions(sets)}</optgroup>
              {/if}
            {/each}
          </select>
          {#if asked.same !== null || asked.unknown !== null}
            <details class="others">
              <summary>{t(mapLabel("borders.others"))}</summary>
              {#if asked.same !== null}
                <p>{t(mapLabel("borders.same"), { sets: asked.same })}</p>
              {/if}
              {#if asked.unknown !== null}
                <p>{t(mapLabel("borders.unknown"), { sets: asked.unknown })}</p>
              {/if}
            </details>
          {/if}
        {/if}
        {#if asked.own !== null}
          <p class="own">
            {t(mapLabel("borders.own"), { names: asked.own })}
            <button
              type="button"
              class="link"
              data-command={MAP_COMMANDS.placeAreas}
              onclick={() => {
                actions.dropPlacings(state);
                focusCanvas();
              }}>{t(mapLabel("borders.own.drop"))}</button
            >
          </p>
        {/if}
        <label class="check">
          <input
            type="checkbox"
            checked={isMarked}
            onchange={(event) =>
              actions.markAll(state, (event.currentTarget as HTMLInputElement).checked)}
          />
          {t(mapLabel("borders.mark"))}
        </label>
        {#if asked.areas.length > 0 && !isMarked}
          <p class="places">
            {t(mapLabel("borders.about"))}
            {#each showsAll ? asked.areas : asked.areas.slice(0, FEW) as id (id)}
              <button
                type="button"
                class="place"
                onclick={() => {
                  actions.pick(state, id);
                  focusCanvas();
                }}>{state.names!.area(id)}</button
              >
            {/each}
            {#if asked.areas.length > FEW}
              <button type="button" class="link" onclick={() => (showsAll = !showsAll)}
                >{showsAll
                  ? t(mapLabel("borders.fewer"))
                  : t(mapLabel("borders.all"), {
                      count: asked.areas.length - FEW,
                    })}</button
              >
            {/if}
          </p>
        {/if}
      </div>
    {/if}

    <NamesSection {context} {state} {actions} {Control} {t} {focusCanvas} />

    <h3 class="foldable">
      <button
        type="button"
        class="fold"
        aria-expanded={!isFolded}
        aria-controls="{uid}-layers"
        onclick={fold}
      >
        <span class="chevron" class:closed={isFolded} aria-hidden="true"></span>
        {t(mapLabel("layers"))}
      </button>
    </h3>
    <div
      id="{uid}-layers"
      role="group"
      aria-label={t(mapLabel("layers"))}
      hidden={isFolded}
    >
      {#each layerRows(isAdvanced) as row (row.layer)}
        {@const { layer } = row}
        {@const id = `${uid}-${layer}`}
        {@const name = t(row.label)}
        {@const isUsed =
          layer === "land"
            ? layerValue(state, layer, "by").value === "one"
            : !row.toggles || layerValue(state, layer, "on").value === true}
        {@const fields = layerFields(row, isAdvanced)}
        {@const colour = rowColour(row, isAdvanced)}
        {@const about = noteAbout(state, layer)}
        {@const quick = fields.filter((field) => field.quick)}
        {@const more = fields.filter((field) => !field.quick)}
        <div class="layer" data-layer={layer}>
          <div class="row">
            {#if row.toggles}
              {@const on = layerValue(state, layer, "on")}
              <input
                id="{id}-on"
                type="checkbox"
                checked={on.value === true && !on.isMixed}
                indeterminate={on.isMixed}
                onchange={(event) =>
                  actions.setLayer(state.ids, layer, {
                    on: (event.currentTarget as HTMLInputElement).checked,
                  })}
              />
              <label for="{id}-on">{name}</label>
            {:else}
              <span class="blank"></span>
              <span class="name">{name}</span>
            {/if}
            {#if isOwnLayer(state, layer)}
              <button
                type="button"
                class="reset"
                title={t(mapLabel("layers.reset"), { layer: name })}
                aria-label={t(mapLabel("layers.reset"), { layer: name })}
                onclick={() => {
                  actions.resetLayer(state, layer);
                  focusCanvas();
                }}
                ><svg viewBox="0 0 24 24" aria-hidden="true"
                  ><path d="M9 14L4 9l5-5M4 9h11a5 5 0 0 1 0 10h-4" /></svg
                ></button
              >
            {/if}
            {#if more.length > 0}
              <button
                type="button"
                class="more"
                aria-expanded={open === layer}
                aria-controls={open === layer ? `${id}-more` : undefined}
                aria-label={t(mapLabel("layers.more"), { layer: name })}
                title={t(mapLabel("layers.more"), { layer: name })}
                onclick={() => (open = open === layer ? null : layer)}
                ><span class="chevron" class:closed={open !== layer}></span></button
              >
            {/if}
            {#if colour !== undefined && has(row, colour)}
              {@const property = colour}
              {@const value = layerValue(state, layer, property)}
              <span class="colour" class:faded={!isUsed}>
                <Control
                  id="{id}-colour"
                  control={{ kind: property }}
                  value={value.value}
                  mixed={value.isMixed}
                  label={t(mapLabel("layers.colour"), { layer: name })}
                  onchange={(next) =>
                    actions.setLayer(state.ids, layer, { [property]: next })}
                  onpreview={(next) => actions.previewLayer(state, layer, property, next)}
                  oncancel={() => actions.clearPreview()}
                />
              </span>
            {/if}
          </div>
          {#snippet fieldRow(field: LayerField)}
            {@const value = layerValue(state, layer, field.property)}
            {@const isBox = field.control.kind === "toggle"}
            <div class="field" class:box={isBox} data-property={field.property}>
              <label for="{id}-{field.property}">{t(field.label)}</label>
              <div class="control">
                <Control
                  id="{id}-{field.property}"
                  control={field.control}
                  value={fieldValue(field, value.value)}
                  mixed={value.isMixed}
                  label={t(field.label)}
                  onchange={(next) =>
                    actions.setLayer(state.ids, layer, {
                      [field.property]: storedValue(field, next),
                    })}
                  onpreview={(next) =>
                    actions.previewLayer(
                      state,
                      layer,
                      field.property,
                      storedValue(field, next),
                    )}
                  oncancel={() => actions.clearPreview()}
                />
              </div>
            </div>
          {/snippet}
          {#if isUsed || !row.toggles}
            {#each quick as field (field.property)}
              {@render fieldRow(field)}
            {/each}
          {/if}
          {#if coarseTerrain(state.model, state.model.view.width) === layer}
            <p class="blurred">
              {t(
                mapLabel(details === "off" ? "terrain.blurred" : "terrain.blurred.small"),
              )}
            </p>
          {/if}
          {#if about !== null}
            <p class="blurred">{t(about.message, about.values)}</p>
          {/if}
          {#if more.length > 0 && open === layer}
            <div id="{id}-more">
              {#each more as field (field.property)}
                {@render fieldRow(field)}
              {/each}
            </div>
          {/if}
        </div>
      {/each}
    </div>
  </section>
{/if}

<style>
  .map-panel {
    padding: 8px 12px 10px;
    border-bottom: 1px solid #e2e8f0;
  }
  h2 {
    margin: 0 0 6px;
    font-size: 14px;
    font-weight: 600;
  }
  h3 {
    margin: 12px 0 4px;
    font-size: 13px;
    font-weight: 600;
    color: #334155;
  }
  button,
  select {
    font: inherit;
    color: inherit;
  }
  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .buttons button {
    flex: 1 1 auto;
  }
  .buttons button,
  .make {
    padding: 4px 8px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #fff;
    cursor: pointer;
  }
  .buttons button:hover,
  .make:hover {
    background: #f1f5f9;
  }
  .buttons button[aria-pressed="true"] {
    border-color: #2563eb;
    background: #dbeafe;
  }
  button:focus-visible,
  select:focus-visible,
  input:focus-visible,
  summary:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 1px;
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
  .outdated {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
  }
  .outdated button {
    padding: 4px 8px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #fff;
    cursor: pointer;
  }
  .hint,
  .others,
  small {
    color: #64748b;
  }
  .areas {
    margin-top: 8px;
  }
  .picked {
    margin-top: 6px;
    padding: 8px;
    border: 1px solid #bfdbfe;
    border-radius: 8px;
    background: #eff6ff;
  }
  .names {
    margin-top: 0;
    font-weight: 600;
  }
  .colours {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }
  .swatch {
    width: 24px;
    height: 24px;
    padding: 0;
    border: 1px solid #94a3b8;
    border-radius: 6px;
    cursor: pointer;
  }
  .swatch.chosen {
    outline: 2px solid #2563eb;
    outline-offset: 1px;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 28px;
  }
  .picked .row {
    margin-top: 4px;
  }
  .make {
    width: 100%;
    margin-top: 8px;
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
  .picked .row .link {
    margin-inline-start: auto;
  }
  .facts {
    margin-top: 6px;
  }
  fieldset {
    margin: 6px 0;
    padding: 0;
    border: none;
  }
  legend {
    padding: 0;
    font-size: 13px;
    font-weight: 600;
  }
  .choice {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 6px;
    align-items: start;
    margin: 3px 0;
    font-size: 13px;
  }
  .choice input {
    margin: 2px 0 0;
  }
  .choice small {
    display: block;
    font-size: 12px;
    color: #475569;
  }
  .note {
    color: #475569;
  }
  .themes {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(54px, 1fr));
    gap: 6px;
  }
  .theme {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 2px;
    border: 1px solid transparent;
    border-radius: 7px;
    background: none;
    font-size: 12px;
    cursor: pointer;
  }
  .theme:hover {
    background: #f1f5f9;
  }
  .theme[aria-pressed="true"] {
    border-color: #2563eb;
    background: #dbeafe;
  }
  .theme svg {
    display: block;
    width: 100%;
    border-radius: 5px;
    box-shadow: 0 0 0 1px #cbd5e1;
  }
  .stacked {
    display: block;
    margin-bottom: 2px;
    font-size: 13px;
  }
  .others {
    margin-top: 4px;
    font-size: 13px;
  }
  .others summary {
    cursor: pointer;
  }
  .check {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 6px 0;
    font-size: 13px;
  }
  .place {
    margin: 2px 2px 2px 0;
    padding: 1px 7px;
    border: 1px solid #cbd5e1;
    border-radius: 999px;
    background: #fff;
    font-size: 12px;
    cursor: pointer;
  }
  .place:hover {
    background: #f1f5f9;
  }
  .foldable {
    margin-inline-start: -4px;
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
  .fold:hover {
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
  .layer .row > label,
  .layer .name {
    flex: 1 1 auto;
    min-width: 0;
  }
  .blank {
    width: 13px;
    margin: 0 3px 0 4px;
  }
  .faded {
    opacity: 0.45;
  }
  .reset,
  .more {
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
  .reset:hover,
  .more:hover {
    background: #f1f5f9;
    color: #0f172a;
  }
  .reset svg {
    width: 15px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .field {
    display: grid;
    grid-template-columns: 6rem 1fr;
    align-items: center;
    gap: 6px;
    margin: 2px 0 4px 22px;
    font-size: 13px;
  }
  /* A box to tick, before what it says. */
  .field.box {
    grid-template-columns: auto 1fr;
  }
  .field.box .control {
    order: -1;
  }
  .blurred {
    margin: 0 0 6px 22px;
    font-size: 12px;
    color: #64748b;
  }
  .control {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
</style>
