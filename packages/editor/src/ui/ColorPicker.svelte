<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  The program's colour picker (color-picker.ts, docs/adr/0021), in place of
  the browser's: a swatch that opens a small panel with the presentation's
  palette first, then any colour (a square of saturation and brightness, a
  hue slider and a colour code), and "None" where the field allows it. For a
  fill it also offers a straight or round gradient between two colours, each
  end edited the same way, and the straight one's angle; where `patterns`
  says so, also a pattern (docs/adr/0059) in one colour over another, its
  kind, its angle and how far apart it repeats. In advanced mode
  (docs/adr/0047) a slider sets how transparent the colour is; a colour
  keeps its transparency when another one is picked, in either mode.

  A colour chosen from the palette follows it ("palette:<n>",
  docs/adr/0059): its swatch is marked, and "Detach from the palette" makes
  it a plain colour. A colour changed in the square, on the slider or with
  a code is a plain colour.

  Every choice is told once (`oncommit`: one undo step); a colour being
  dragged in the square or on the slider is told as a preview first
  (`onpreview`), and dropped (`oncancel`) if the panel closes before it is
  let go. The palette can be changed from here: "Change the palette", then a
  colour of it, which the square, the slider and the code then change
  (`onpalette`, one undo step each).

  Keyboard: the swatch opens it with Enter or Space, and the keyboard goes to
  the panel; Tab goes through it, the arrow keys move along the palette and
  move the point in the square, Escape closes it and gives the keyboard back
  to the swatch. A press outside closes it.
-->
<script lang="ts">
  import {
    PATTERNS,
    fillCss,
    paletteColor,
    resolveColor,
    type ColorValue,
    type Fill,
    type FillColor,
    type PatternKind,
  } from "@galatsa/extension-api";
  import { tick, untrack } from "svelte";
  import {
    alphaOf,
    colorAt,
    followed,
    hexToHsv,
    hsvFor,
    hsvToHex,
    modeOf,
    opaque,
    paletteKey,
    parseHex,
    placePopup,
    shadeAt,
    shadeKey,
    PATTERN_SCALE_MAX,
    PATTERN_SCALE_MIN,
    withAngle,
    withColor,
    withAlpha,
    withMode,
    withPattern,
    withScale,
    withoutBackground,
    type FillMode,
    type Hsv,
    type PickerKind,
    type Stop,
  } from "./color-picker.ts";
  import { inPageLanguage } from "./number-field.ts";

  let {
    value,
    mixed = false,
    kind,
    allowNone = false,
    noneColor = "#000000",
    palette,
    label,
    disabled = false,
    t,
    compact = false,
    id,
    dataId,
    onpreview,
    oncommit,
    oncancel,
    onpalette,
    onclose,
    advanced = false,
    patterns = false,
  }: {
    /** The value shown (the first element's when they differ); null for none. */
    value: Fill | null;
    /** The elements' values differ. */
    mixed?: boolean;
    /** A colour only, or a fill (a colour or a gradient). */
    kind: PickerKind;
    /** "None" is offered. */
    allowNone?: boolean;
    /** The colour to start from where there is none (what none looks like: white for the canvas). */
    noneColor?: FillColor;
    /** The presentation's palette. */
    palette: readonly FillColor[];
    /** The swatch's accessible name (the field it is for, and its state). */
    label: string;
    disabled?: boolean;
    /** The program's translations. */
    t: (key: string, values?: Record<string, string | number>) => string;
    /** A small swatch, as in the toolbar over the selection. */
    compact?: boolean;
    /** The swatch's id, for a label. */
    id?: string;
    /** The swatch's `data-id`, for tests. */
    dataId?: string;
    onpreview?: (value: Fill) => void;
    oncommit: (value: Fill | null) => void;
    oncancel?: () => void;
    /** A colour of the palette changed (index 0 to 7). */
    onpalette?: (index: number, color: FillColor) => void;
    /** The panel closed; `pointer` when the last thing done in it was with a pointer. */
    onclose?: (pointer: boolean) => void;
    /** Advanced mode: the transparency slider is shown. */
    advanced?: boolean;
    /** A fill may be a pattern (an area's fill; not the canvas's background), offered in advanced mode. */
    patterns?: boolean;
  } = $props();

  let open = $state(false);
  /** The fill being edited: the value, and what was chosen since it opened. */
  let draft = $state<Fill | null>(null);
  /** Which end of a gradient is edited. */
  let stop = $state<Stop>("from");
  /** The square's and the slider's position (kept for greys, whose hue is not in their code). */
  let hsv = $state<Hsv>({ h: 0, s: 0, v: 0 });
  /** "Change the palette" is on. */
  let editingPalette = $state(false);
  /** The palette colour being changed, while the palette is being changed. */
  let slot = $state<number | null>(null);
  /** A palette colour being dragged, shown before it is let go. */
  let slotDraft = $state<FillColor | null>(null);
  /** The text of the colour code field. */
  let code = $state("");
  /** How opaque the colour edited is (0 to 1), kept when another colour is picked. */
  let alpha = $state(1);
  let place = $state<{ x: number; y: number } | null>(null);
  let trigger: HTMLButtonElement | undefined = $state();
  let panel: HTMLElement | undefined = $state();
  /** A preview was told and not yet committed or dropped. */
  let previewing = false;
  /** A drag in the square is going on. */
  let dragging = $state(false);
  /** The last thing done in the panel was with a pointer. */
  let byPointer = false;
  /** The palette swatch that takes the keyboard (one stop in the Tab order). */
  let paletteFocus = $state(0);

  const uid = Math.random().toString(36).slice(2, 9);

  const mode = $derived(modeOf(draft));
  /** The colour edited, as stored: a colour of the palette is "palette:<n>". */
  const stored = $derived<ColorValue>(
    editingPalette && slot !== null
      ? (slotDraft ?? palette[slot] ?? "#000000")
      : (colorAt(draft, stop) ?? (mode === "pattern" ? "#ffffff" : noneColor)),
  );
  /** The colour the square, the slider and the code edit now (a colour of the palette looked up). */
  const target = $derived<FillColor>(resolveColor(stored, palette));
  /** The colour of the palette the colour edited follows, if it does. */
  const follows = $derived(editingPalette ? null : followed(stored, palette));
  const shownHex = $derived(withAlpha(hsvToHex(hsv), editingPalette ? 1 : alpha));
  /** What the swatch shows, in words, for its tooltip and a screen reader. */
  const valueText = $derived.by(() => {
    if (mixed) return t("editor:colors.mixed");
    if (value === null) return t("editor:colors.none");
    if (typeof value === "string") return colorText(value);
    if (value.kind === "linear")
      return t("editor:colors.linear", {
        from: colorText(value.from),
        to: colorText(value.to),
        angle: value.angle,
      });
    if (value.kind === "pattern")
      return t("editor:colors.pattern.value", {
        pattern: t(`editor:colors.pattern.${value.pattern}`),
        color: colorText(value.color),
        background:
          value.background === null
            ? t("editor:colors.none")
            : colorText(value.background),
      });
    return t("editor:colors.radial", {
      from: colorText(value.from),
      to: colorText(value.to),
    });
  });

  /** A colour in words: a colour of the palette by its number, else its code. */
  function colorText(color: ColorValue): string {
    const ref = followed(color, palette);
    return ref === null
      ? color
      : t("editor:colors.followed", { number: ref.index + 1, color: ref.color });
  }

  // The value changed outside (another user, undo) while nothing is dragged:
  // the panel follows it.
  $effect(() => {
    const next = value;
    if (dragging) return;
    draft = next;
  });
  // The square and the code follow the colour edited.
  $effect(() => {
    const color = target;
    if (dragging) return;
    hsv = hsvFor(
      color,
      untrack(() => hsv),
    );
    alpha = alphaOf(color);
    code = color.toLowerCase();
  });

  function swatchCss(fill: Fill | null): string {
    return fill === null ? "transparent" : fillCss(fill, palette);
  }

  async function openPanel(): Promise<void> {
    if (disabled || open) return;
    draft = value;
    stop = "from";
    editingPalette = false;
    slot = null;
    slotDraft = null;
    const first = colorAt(value, "from") ?? noneColor;
    const color = resolveColor(first, palette);
    hsv = hexToHsv(color);
    alpha = alphaOf(color);
    code = color.toLowerCase();
    const index =
      followed(first, palette)?.index ??
      palette.findIndex((p) => opaque(p) === opaque(color));
    paletteFocus = index < 0 ? 0 : index;
    place = null;
    open = true;
    await tick();
    position();
    // Shown once placed: what is hidden cannot take the keyboard.
    await tick();
    panel?.querySelector<HTMLElement>("[data-focus-first]")?.focus();
  }

  function position(): void {
    if (trigger === undefined || panel === undefined) return;
    const r = trigger.getBoundingClientRect();
    place = placePopup(
      r,
      { width: panel.offsetWidth, height: panel.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
    );
  }

  /** Closes the panel; a preview not committed is dropped. */
  function close(focusSwatch: boolean): void {
    if (!open) return;
    if (previewing) {
      previewing = false;
      oncancel?.();
    }
    dragging = false;
    open = false;
    editingPalette = false;
    slot = null;
    slotDraft = null;
    if (focusSwatch) trigger?.focus();
    onclose?.(byPointer && !focusSwatch);
    byPointer = false;
  }

  /**
   * The colour edited changes to `color` (exactly; `tinted` gives one picked
   * in the square, on the slider or in the palette the transparency kept):
   * shown at once, told as a preview or a choice.
   */
  function setColor(color: ColorValue, how: "preview" | "commit"): void {
    if (editingPalette) {
      color = opaque(color);
      if (slot === null) return;
      if (how === "preview") slotDraft = color;
      else {
        slotDraft = null;
        if (opaque(palette[slot] ?? "") !== color) onpalette?.(slot, color);
      }
      return;
    }
    const next = kind === "color" ? color : withColor(draft, stop, color);
    draft = next;
    if (how === "preview") {
      previewing = true;
      onpreview?.(next);
    } else {
      previewing = false;
      oncommit(next);
    }
  }

  /** A colour picked without a transparency of its own: with the one kept. */
  function tinted(color: FillColor): FillColor {
    return editingPalette ? opaque(color) : withAlpha(color, alpha);
  }

  function choosePalette(index: number, event: MouseEvent): void {
    byPointer = event.detail > 0;
    paletteFocus = index;
    if (editingPalette) {
      slot = index;
      slotDraft = null;
      return;
    }
    if (palette[index] === undefined) return;
    // Followed: it changes with the palette (docs/adr/0059).
    setColor(paletteColor(index, alpha), "commit");
    // One colour chosen: done. A gradient's ends are chosen one after the other.
    if (mode === "solid") close(!byPointer);
  }

  function paletteKeys(event: KeyboardEvent): void {
    const next = paletteKey(event.key, paletteFocus, palette.length);
    if (next === null) return;
    event.preventDefault();
    paletteFocus = next;
    panel?.querySelector<HTMLElement>(`[data-palette="${next}"]`)?.focus();
  }

  function shadeFrom(event: PointerEvent, element: HTMLElement): Hsv {
    const { s, v } = shadeAt(
      element.getBoundingClientRect(),
      event.clientX,
      event.clientY,
    );
    return { h: hsv.h, s, v };
  }

  function shadeDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    event.preventDefault();
    const element = event.currentTarget as HTMLElement;
    element.setPointerCapture(event.pointerId);
    element.focus();
    byPointer = true;
    dragging = true;
    hsv = shadeFrom(event, element);
    setColor(tinted(hsvToHex(hsv)), "preview");
  }

  function shadeMove(event: PointerEvent): void {
    if (!dragging) return;
    hsv = shadeFrom(event, event.currentTarget as HTMLElement);
    setColor(tinted(hsvToHex(hsv)), "preview");
  }

  function shadeUp(): void {
    if (!dragging) return;
    dragging = false;
    setColor(tinted(hsvToHex(hsv)), "commit");
  }

  /** The arrow keys preview; letting go of the key chooses (one step per press). */
  function shadeKeyDown(event: KeyboardEvent): void {
    const next = shadeKey(event.key, event.shiftKey, hsv);
    if (next === null) return;
    event.preventDefault();
    byPointer = false;
    dragging = true;
    hsv = next;
    setColor(tinted(hsvToHex(hsv)), "preview");
  }

  function shadeKeyUp(event: KeyboardEvent): void {
    if (!dragging || shadeKey(event.key, false, hsv) === null) return;
    dragging = false;
    setColor(tinted(hsvToHex(hsv)), "commit");
  }

  /** The colour edited when the slider began to move, or null while it is still. */
  let hueFrom: FillColor | null = null;

  function hueInput(event: Event): void {
    if (hueFrom === null) hueFrom = opaque(target);
    dragging = true;
    hsv = { ...hsv, h: Number((event.currentTarget as HTMLInputElement).value) };
    setColor(tinted(hsvToHex(hsv)), "preview");
  }

  /**
   * The slider let go (its change, or the pointer or key released, since a
   * slider moved back to where it was sends no change): one undo step, or
   * nothing and the preview dropped when the colour is the one it started from.
   */
  function hueDone(): void {
    if (hueFrom === null) return;
    const from = hueFrom;
    hueFrom = null;
    dragging = false;
    const color = hsvToHex(hsv);
    if (color === from) dropPreview();
    else setColor(tinted(color), "commit");
  }

  /** The transparency when the slider began to move, or null while it is still. */
  let alphaFrom: number | null = null;

  /** The transparency slider moves (0 % opaque to 100 % transparent): previewed. */
  function alphaInput(event: Event): void {
    if (alphaFrom === null) alphaFrom = alpha;
    dragging = true;
    alpha = 1 - Number((event.currentTarget as HTMLInputElement).value) / 100;
    setColor(seeThrough(alpha), "preview");
  }

  /** The colour edited with another transparency: a colour of the palette stays followed. */
  function seeThrough(to: number): ColorValue {
    return follows !== null
      ? paletteColor(follows.index, to * alphaOf(palette[follows.index] ?? "#000000"))
      : withAlpha(target, to);
  }

  /** "Detach from the palette": the colour edited becomes the plain colour it stands for. */
  function detach(event: MouseEvent): void {
    byPointer = event.detail > 0;
    if (follows === null) return;
    setColor(target, "commit");
  }

  /** The transparency slider let go: one undo step, or nothing where it started. */
  function alphaDone(): void {
    if (alphaFrom === null) return;
    const from = alphaFrom;
    alphaFrom = null;
    dragging = false;
    const color = seeThrough(alpha);
    if (seeThrough(from) === color) dropPreview();
    else setColor(color, "commit");
  }

  /** Drops a colour shown but not chosen. */
  function dropPreview(): void {
    if (editingPalette) {
      slotDraft = null;
      return;
    }
    draft = value;
    if (previewing) {
      previewing = false;
      oncancel?.();
    }
  }

  function codeChange(): void {
    const parsed = parseHex(code);
    if (parsed === null) {
      code = target.toLowerCase();
      return;
    }
    // A palette colour is opaque; elsewhere the code is the colour exactly.
    const color = editingPalette ? opaque(parsed) : parsed;
    byPointer = false;
    hsv = hsvFor(color, hsv);
    if (!editingPalette) alpha = alphaOf(color);
    code = color;
    if (color !== target.toLowerCase()) setColor(color, "commit");
  }

  function chooseMode(next: FillMode): void {
    if (next === mode) return;
    const fill = withMode(draft ?? noneColor, next, palette);
    draft = fill;
    stop = "from";
    oncommit(fill);
    // Its controls change its height: it stands where it fits again.
    void tick().then(position);
  }

  function chooseStop(next: Stop): void {
    stop = next;
    editingPalette = false;
    slot = null;
  }

  function angleChange(event: Event): void {
    if (draft === null || typeof draft === "string" || draft.kind === "radial") return;
    const input = event.currentTarget as HTMLInputElement;
    // An emptied field changes nothing: the angle it had comes back.
    const angle = input.value.trim() === "" ? NaN : Number(input.value);
    if (!Number.isFinite(angle)) {
      input.value = String(draft.angle);
      return;
    }
    const next = withAngle(draft, angle);
    if (next.angle === draft.angle) return;
    draft = next;
    oncommit(next);
  }

  function choosePattern(next: PatternKind): void {
    if (draft === null || typeof draft === "string" || draft.kind !== "pattern") return;
    if (draft.pattern === next) return;
    const fill = withPattern(draft, next);
    draft = fill;
    oncommit(fill);
  }

  function scaleChange(event: Event): void {
    if (draft === null || typeof draft === "string" || draft.kind !== "pattern") return;
    const input = event.currentTarget as HTMLInputElement;
    const scale = input.value.trim() === "" ? NaN : Number(input.value);
    const next = withScale(draft, scale);
    input.value = String(next.scale);
    if (next.scale === draft.scale) return;
    draft = next;
    oncommit(next);
  }

  /** A pattern's background taken away: only its colour is drawn. */
  function noBackground(event: MouseEvent): void {
    byPointer = event.detail > 0;
    if (draft === null) return;
    const next = withoutBackground(draft);
    draft = next;
    previewing = false;
    oncommit(next);
  }

  function chooseNone(event: MouseEvent): void {
    byPointer = event.detail > 0;
    draft = null;
    previewing = false;
    oncommit(null);
    close(!byPointer);
  }

  function togglePalette(): void {
    editingPalette = !editingPalette;
    slot = editingPalette ? paletteFocus : null;
    slotDraft = null;
  }

  function panelKeys(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    }
  }

  /** The keyboard left the panel (and its swatch): it closes. */
  function focusOut(event: FocusEvent): void {
    const next = event.relatedTarget as Node | null;
    if (next !== null && (panel?.contains(next) || trigger?.contains(next))) return;
    // Focus that went nowhere (a click on the panel's background) stays in it.
    if (next === null) return;
    close(false);
  }

  // A press outside the panel and its swatch closes it.
  $effect(() => {
    if (!open) return;
    const press = (event: PointerEvent): void => {
      const at = event.target as Node | null;
      if (at !== null && (panel?.contains(at) || trigger?.contains(at))) return;
      byPointer = true;
      close(false);
    };
    const reposition = (): void => position();
    window.addEventListener("pointerdown", press, true);
    window.addEventListener("resize", reposition);
    return () => {
      window.removeEventListener("pointerdown", press, true);
      window.removeEventListener("resize", reposition);
    };
  });
  // Gone with the field: a preview is dropped.
  $effect(() => () => {
    if (previewing) oncancel?.();
  });

  function toggle(event: MouseEvent): void {
    byPointer = event.detail > 0;
    if (open) close(false);
    else void openPanel();
  }

  const stopLabel = (which: Stop): string =>
    t(
      mode === "radial"
        ? `editor:colors.${which}.radial`
        : mode === "pattern"
          ? `editor:colors.${which}.pattern`
          : `editor:colors.${which}`,
    );
  const MODES = $derived<readonly FillMode[]>(
    (patterns && advanced) || mode === "pattern"
      ? ["solid", "linear", "radial", "pattern"]
      : ["solid", "linear", "radial"],
  );
</script>

<button
  bind:this={trigger}
  type="button"
  {id}
  class="swatch"
  class:compact
  class:none={value === null && !mixed}
  class:mixed
  data-id={dataId}
  data-galatsa-color-picker=""
  title="{label}: {valueText}"
  aria-label="{label}: {valueText}"
  aria-haspopup="dialog"
  aria-expanded={open}
  {disabled}
  onclick={toggle}
>
  <span class="fill"><span style:background={swatchCss(value)}></span></span>
</button>

{#if open}
  <div
    bind:this={panel}
    class="galatsa-color-panel"
    class:unplaced={place === null}
    role="dialog"
    tabindex="-1"
    aria-label={t("editor:colors.label", { field: label })}
    style:left="{place?.x ?? 0}px"
    style:top="{place?.y ?? 0}px"
    onkeydown={panelKeys}
    onfocusout={focusOut}
  >
    {#if kind === "fill"}
      <div class="modes" role="radiogroup" aria-label={t("editor:colors.kind")}>
        {#each MODES as each (each)}
          <label class="mode" class:chosen={mode === each}>
            <input
              type="radio"
              name="galatsa-fill-mode-{uid}"
              value={each}
              checked={mode === each}
              data-mode={each}
              onchange={() => chooseMode(each)}
            />
            <span>{t(`editor:colors.kind.${each}`)}</span>
          </label>
        {/each}
      </div>
      {#if mode !== "solid" && draft !== null && typeof draft !== "string"}
        <div
          class="preview"
          style:background={fillCss(draft, palette, 12)}
          aria-hidden="true"
        ></div>
        {#if draft.kind === "pattern"}
          {@const current = draft.pattern}
          <div class="patterns" role="radiogroup" aria-label={t("editor:colors.pattern")}>
            {#each PATTERNS as each (each)}
              <label class="pattern" class:chosen={current === each}>
                <input
                  type="radio"
                  name="galatsa-pattern-{uid}"
                  value={each}
                  checked={current === each}
                  data-pattern={each}
                  onchange={() => choosePattern(each)}
                />
                <span
                  class="sample"
                  aria-hidden="true"
                  style:background={fillCss({ ...draft, pattern: each }, palette, 6)}
                ></span>
                <span>{t(`editor:colors.pattern.${each}`)}</span>
              </label>
            {/each}
          </div>
        {/if}
        <div class="stops">
          {#each ["from", "to"] as const as which (which)}
            <button
              type="button"
              class="stop"
              data-stop={which}
              aria-pressed={!editingPalette && stop === which}
              onclick={() => chooseStop(which)}
            >
              <span
                class="dot"
                class:none={colorAt(draft, which) === null}
                style:background={resolveColor(
                  colorAt(draft, which) ?? "transparent",
                  palette,
                )}
              ></span>
              {stopLabel(which)}
            </button>
          {/each}
          {#if draft.kind === "pattern"}
            <label class="angle">
              <span>{t("editor:colors.pattern.scale")}</span>
              <input
                type="number"
                min={PATTERN_SCALE_MIN}
                max={PATTERN_SCALE_MAX}
                step="1"
                value={draft.scale}
                data-scale=""
                onchange={scaleChange}
                {@attach inPageLanguage}
              />
            </label>
          {/if}
          {#if draft.kind === "linear" || draft.kind === "pattern"}
            <label class="angle">
              <span>{t("editor:colors.angle")}</span>
              <input
                type="number"
                min="0"
                max="359"
                step="15"
                value={draft.angle}
                data-angle=""
                onchange={angleChange}
              />
              <span class="unit">{t("editor:colors.angle.unit")}</span>
            </label>
          {/if}
        </div>
      {/if}
    {/if}

    <div class="heading">
      <span id="galatsa-palette-{uid}">{t("editor:colors.palette")}</span>
      <button
        type="button"
        class="link"
        data-edit-palette=""
        aria-pressed={editingPalette}
        onclick={togglePalette}
      >
        {editingPalette
          ? t("editor:colors.editPalette.done")
          : t("editor:colors.editPalette")}
      </button>
    </div>
    <div class="palette" role="group" aria-labelledby="galatsa-palette-{uid}">
      {#each palette as color, index (index)}
        {@const shown =
          editingPalette && slot === index && slotDraft !== null ? slotDraft : color}
        <button
          type="button"
          class="color"
          data-palette={index}
          data-focus-first={index === paletteFocus ? "" : undefined}
          tabindex={index === paletteFocus ? 0 : -1}
          style:background={shown}
          title="{t('editor:colors.paletteColor', { number: index + 1 })}: {shown}"
          aria-label="{t('editor:colors.paletteColor', { number: index + 1 })}: {shown}"
          class:followed={follows?.index === index}
          aria-pressed={editingPalette ? slot === index : follows?.index === index}
          onkeydown={paletteKeys}
          onclick={(event) => choosePalette(index, event)}
        ></button>
      {/each}
    </div>
    {#if editingPalette}
      <p class="hint">{t("editor:colors.editPalette.hint")}</p>
    {:else if follows !== null}
      <p class="follows">
        <span>{t("editor:colors.follows", { number: follows.index + 1 })}</span>
        <button type="button" class="link" data-detach="" onclick={detach}>
          {t("editor:colors.detach")}
        </button>
      </p>
    {/if}

    <div
      class="shade"
      class:dragging
      role="slider"
      tabindex="0"
      aria-label={t("editor:colors.shade")}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(hsv.s * 100)}
      aria-valuetext={t("editor:colors.shade.value", {
        saturation: Math.round(hsv.s * 100),
        value: Math.round(hsv.v * 100),
      })}
      data-shade=""
      style:background-color={hsvToHex({ h: hsv.h, s: 1, v: 1 })}
      onpointerdown={shadeDown}
      onpointermove={shadeMove}
      onpointerup={shadeUp}
      onpointercancel={shadeUp}
      onkeydown={shadeKeyDown}
      onkeyup={shadeKeyUp}
    >
      <span
        class="knob"
        style:left="{hsv.s * 100}%"
        style:top="{(1 - hsv.v) * 100}%"
        style:background={shownHex}
      ></span>
    </div>
    <input
      class="hue"
      type="range"
      min="0"
      max="359"
      step="1"
      value={Math.round(hsv.h)}
      aria-label={t("editor:colors.hue")}
      data-hue=""
      oninput={hueInput}
      onchange={hueDone}
      onpointerup={hueDone}
      onkeyup={hueDone}
      onblur={hueDone}
    />
    {#if advanced && !editingPalette}
      <label class="alpha">
        <span>{t("editor:colors.transparency")}</span>
        <input
          type="range"
          min="0"
          max="100"
          step="1"
          value={Math.round((1 - alpha) * 100)}
          data-alpha=""
          style:--galatsa-alpha-color={opaque(target)}
          oninput={alphaInput}
          onchange={alphaDone}
          onpointerup={alphaDone}
          onkeyup={alphaDone}
          onblur={alphaDone}
        />
        <span class="unit">{Math.round((1 - alpha) * 100)} %</span>
      </label>
    {/if}
    <div class="row">
      <label class="code">
        <span>{t("editor:colors.hex")}</span>
        <input
          type="text"
          spellcheck="false"
          autocomplete="off"
          maxlength="9"
          bind:value={code}
          data-code=""
          onchange={codeChange}
          onkeydown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              codeChange();
            }
          }}
        />
      </label>
      <span class="current" aria-hidden="true"
        ><span style:background={shownHex}></span></span
      >
    </div>
    <div class="row end">
      {#if mode === "pattern" && stop === "to" && !editingPalette}
        <button type="button" data-no-background="" onclick={noBackground}>
          {t("editor:colors.pattern.noBackground")}
        </button>
      {/if}
      {#if allowNone}
        <button type="button" data-none="" onclick={chooseNone}>
          {t("editor:colors.none")}
        </button>
      {/if}
      <button type="button" data-close="" onclick={() => close(true)}>
        {t("editor:colors.close")}
      </button>
    </div>
  </div>
{/if}

<style>
  .swatch {
    position: relative;
    display: inline-flex;
    width: 40px;
    height: 28px;
    padding: 3px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #fff;
    cursor: pointer;
  }
  .swatch.compact {
    width: 22px;
    height: 22px;
    padding: 0;
    border-radius: 4px;
  }
  .swatch[disabled] {
    opacity: 0.4;
    cursor: default;
  }
  .swatch:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 1px;
  }
  .fill {
    display: flex;
    flex: 1;
    border-radius: 3px;
    /* A checkerboard behind, for colours that are not opaque. */
    background: repeating-conic-gradient(#cbd5e1 0% 25%, #fff 0% 50%) 0 0 / 8px 8px;
  }
  .fill > span {
    flex: 1;
    border-radius: 3px;
    box-shadow: inset 0 0 0 1px rgba(15, 23, 42, 0.12);
  }
  /* No colour: a red stroke across the swatch. Values that differ: a "?". */
  .none::after,
  .mixed::after {
    position: absolute;
    inset: 3px;
    pointer-events: none;
    content: "";
  }
  .none::after {
    background: linear-gradient(
      to top right,
      transparent calc(50% - 1px),
      #dc2626 calc(50% - 1px) calc(50% + 1px),
      transparent calc(50% + 1px)
    );
  }
  .mixed::after {
    content: "?";
    font:
      600 14px/20px system-ui,
      sans-serif;
    text-align: center;
    color: #1e293b;
    background: rgba(255, 255, 255, 0.75);
  }
  .compact.mixed::after,
  .compact.none::after {
    inset: 0;
    line-height: 22px;
  }

  .galatsa-color-panel {
    position: fixed;
    z-index: 60;
    box-sizing: border-box;
    width: 248px;
    /* Taller than the window (a pattern's controls in a small one): it scrolls. */
    max-height: calc(100vh - 16px);
    overflow-y: auto;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    background: #fff;
    color: #1e293b;
    border: 1px solid #cbd5e1;
    border-radius: 8px;
    box-shadow: 0 6px 20px rgba(15, 23, 42, 0.22);
    pointer-events: auto;
    font:
      13px/1.35 system-ui,
      sans-serif;
    outline: none;
  }
  .unplaced {
    visibility: hidden;
  }
  .galatsa-color-panel > :global(*) {
    flex-shrink: 0;
  }
  /* On two lines where the four kinds do not fit: the last was cut off in Norwegian. */
  .modes {
    display: flex;
    flex-wrap: wrap;
    gap: 2px;
    padding: 2px;
    background: #f1f5f9;
    border-radius: 6px;
  }
  .mode {
    flex: 1 1 auto;
    position: relative;
    text-align: center;
    padding: 3px 2px;
    border-radius: 4px;
    font-size: 12px;
    cursor: pointer;
  }
  .mode input {
    position: absolute;
    opacity: 0;
    inset: 0;
    margin: 0;
    cursor: pointer;
  }
  .mode.chosen {
    background: #fff;
    box-shadow: 0 1px 2px rgba(15, 23, 42, 0.15);
  }
  .mode:has(input:focus-visible) {
    outline: 2px solid #2563eb;
  }
  .preview {
    height: 18px;
    border-radius: 4px;
    border: 1px solid #cbd5e1;
  }
  .stops {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .stop {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 6px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #fff;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  .stop[aria-pressed="true"] {
    border-color: #2563eb;
    box-shadow: 0 0 0 1px #2563eb;
  }
  .dot {
    width: 12px;
    height: 12px;
    border-radius: 50%;
    border: 1px solid rgba(15, 23, 42, 0.25);
  }
  .angle {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .angle input {
    width: 3.6rem;
    font: inherit;
    padding: 1px 4px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
  }
  .unit {
    color: #64748b;
  }
  .heading {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    color: #475569;
    font-size: 12px;
  }
  .link {
    padding: 0;
    border: 0;
    background: none;
    color: #2563eb;
    font: inherit;
    cursor: pointer;
    text-decoration: underline;
  }
  .palette {
    display: grid;
    grid-template-columns: repeat(8, 1fr);
    gap: 4px;
  }
  .color {
    aspect-ratio: 1;
    padding: 0;
    border: 1px solid rgba(15, 23, 42, 0.25);
    border-radius: 4px;
    cursor: pointer;
  }
  .color[aria-pressed="true"] {
    box-shadow:
      0 0 0 2px #fff,
      0 0 0 4px #2563eb;
  }
  .color:focus-visible,
  .shade:focus-visible,
  .link:focus-visible,
  .stop:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 2px;
  }
  .hint {
    margin: 0;
    color: #64748b;
    font-size: 12px;
  }
  .follows {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 6px;
    margin: 0;
    color: #475569;
    font-size: 12px;
  }
  .dot.none {
    background: linear-gradient(
      to top right,
      transparent calc(50% - 1px),
      #dc2626 calc(50% - 1px) calc(50% + 1px),
      transparent calc(50% + 1px)
    );
  }
  .patterns {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 4px;
  }
  .pattern {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    padding: 3px 2px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    font-size: 11px;
    cursor: pointer;
  }
  .pattern input {
    position: absolute;
    opacity: 0;
    inset: 0;
    margin: 0;
    cursor: pointer;
  }
  .pattern.chosen {
    border-color: #2563eb;
    box-shadow: 0 0 0 1px #2563eb;
  }
  .pattern:has(input:focus-visible) {
    outline: 2px solid #2563eb;
  }
  .sample {
    width: 100%;
    height: 18px;
    border-radius: 3px;
    border: 1px solid rgba(15, 23, 42, 0.15);
  }
  .shade {
    position: relative;
    height: 120px;
    border-radius: 4px;
    background-image:
      linear-gradient(to top, #000, transparent),
      linear-gradient(to right, #fff, transparent);
    cursor: crosshair;
    touch-action: none;
  }
  .knob {
    position: absolute;
    width: 12px;
    height: 12px;
    margin: -7px 0 0 -7px;
    border: 2px solid #fff;
    border-radius: 50%;
    box-shadow: 0 0 0 1px rgba(15, 23, 42, 0.6);
    pointer-events: none;
  }
  .hue {
    width: 100%;
    margin: 0;
    height: 14px;
    appearance: none;
    border-radius: 7px;
    background: linear-gradient(
      to right,
      #f00 0%,
      #ff0 16.67%,
      #0f0 33.33%,
      #0ff 50%,
      #00f 66.67%,
      #f0f 83.33%,
      #f00 100%
    );
  }
  /* The transparency: the colour fading to nothing over a checkerboard. */
  .alpha {
    display: grid;
    grid-template-columns: auto 1fr auto;
    align-items: center;
    gap: 6px;
    font-size: 13px;
  }
  .alpha input {
    width: 100%;
    margin: 0;
    height: 14px;
    appearance: none;
    border-radius: 7px;
    background:
      linear-gradient(to right, var(--galatsa-alpha-color, #000), transparent),
      repeating-conic-gradient(#cbd5e1 0% 25%, #fff 0% 50%) 0 0 / 8px 8px;
  }
  .alpha .unit {
    min-width: 3.2em;
    text-align: end;
    color: #64748b;
  }
  .alpha input::-webkit-slider-thumb,
  .hue::-webkit-slider-thumb {
    appearance: none;
    width: 14px;
    height: 14px;
    border: 2px solid #fff;
    border-radius: 50%;
    background: transparent;
    box-shadow: 0 0 0 1px rgba(15, 23, 42, 0.6);
  }
  .alpha input::-moz-range-thumb,
  .hue::-moz-range-thumb {
    width: 10px;
    height: 10px;
    border: 2px solid #fff;
    border-radius: 50%;
    background: transparent;
    box-shadow: 0 0 0 1px rgba(15, 23, 42, 0.6);
  }
  .alpha input:focus-visible,
  .hue:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 2px;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .row.end {
    justify-content: flex-end;
  }
  .code {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 1;
  }
  .code input {
    width: 6rem;
    font:
      12px/1.4 ui-monospace,
      monospace;
    padding: 2px 6px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
  }
  .current {
    display: flex;
    width: 28px;
    height: 20px;
    border-radius: 4px;
    border: 1px solid #cbd5e1;
    background: repeating-conic-gradient(#cbd5e1 0% 25%, #fff 0% 50%) 0 0 / 8px 8px;
  }
  .current > span {
    flex: 1;
    border-radius: 3px;
  }
  .row button {
    padding: 3px 10px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #fff;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  .row button:hover {
    background: #f1f5f9;
  }
  .row button:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 1px;
  }
</style>
