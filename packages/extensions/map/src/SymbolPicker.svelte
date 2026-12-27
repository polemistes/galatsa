<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  Choosing a symbol (docs/adr/0083-symbols.md): a button that shows which it is, and
  under it, once it is pressed, the library: a field to find one in, all of them with
  their names, the images of the user's that the presentation has as symbols, and a
  button for one more from a file.
-->
<script lang="ts">
  import type { Label, Notice } from "@galatsa/extension-api/editing";
  import { tick } from "svelte";
  import {
    SYMBOL_FILES,
    ownSymbols,
    readSymbolFile,
    symbolLabel,
    symbolsCalled,
    type OwnSymbol,
    type SymbolChoice,
  } from "./symbol-choice.ts";
  import SymbolPicture from "./SymbolPicture.svelte";
  import { translator, type ViewPanelProps } from "./view-panel.ts";
  import { mapLabel } from "./view.ts";

  let {
    context,
    i18n,
    chosen,
    floats = false,
    onchoose,
  }: Pick<ViewPanelProps, "context" | "i18n"> & {
    /** Null where there are several that differ. */
    chosen: SymbolChoice | null;
    /** The library lies over what is under it, and is shut once a symbol is chosen. */
    floats?: boolean;
    onchoose: (choice: SymbolChoice) => void;
  } = $props();

  const id = $props.id();
  const t = $derived(translator(i18n));
  let isOpen = $state(false);
  let written = $state("");
  let toggle: HTMLButtonElement | undefined = $state();
  let field: HTMLInputElement | undefined = $state();

  const names = $derived(symbolsCalled(written, (label: Label) => t(label)));
  const own = $derived(isOpen ? ownSymbols(context.doc) : []);
  const image = $derived(chosen !== null && "image" in chosen ? chosen.image : null);
  const symbol = $derived(chosen !== null && "symbol" in chosen ? chosen.symbol : null);

  const imageName = ({ info }: OwnSymbol): string =>
    info.name === undefined || info.name === ""
      ? t(mapLabel("symbols.image"))
      : info.name;
  const called = $derived(
    image !== null
      ? imageName(image)
      : t(symbol === null ? mapLabel("symbols.mixed") : symbolLabel(symbol)),
  );

  async function open(): Promise<void> {
    isOpen = !isOpen;
    written = "";
    if (!isOpen || window.matchMedia("(pointer: coarse)").matches) return;
    await tick();
    field?.focus();
  }
  function shut(): void {
    isOpen = false;
    toggle?.focus();
  }
  function choose(choice: SymbolChoice, give = onchoose): void {
    give(choice);
    if (floats) shut();
  }

  /** The keyboard went on to something else; not to the system's file picker. */
  function onfocusout(event: FocusEvent & { currentTarget: HTMLElement }): void {
    const to = event.relatedTarget;
    if (floats && to instanceof Node && !event.currentTarget.contains(to)) isOpen = false;
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.isComposing || !isOpen) return;
    if (event.key === "Escape") shut();
    else if (event.key === "Enter" && event.target === field) {
      const [first] = names;
      if (first !== undefined) choose({ symbol: first });
    } else return;
    event.preventDefault();
    // The panel this stands in has the same keys.
    event.stopPropagation();
  }

  /** Opens the system's file picker, as the editor does: with a field nobody sees, that is made for it. */
  function pickFile(): void {
    const picker = document.createElement("input");
    picker.type = "file";
    picker.accept = SYMBOL_FILES;
    picker.style.display = "none";
    picker.addEventListener("change", () => {
      const file = picker.files?.[0];
      picker.remove();
      if (file !== undefined) read(file);
    });
    picker.addEventListener("cancel", () => picker.remove());
    document.body.append(picker);
    picker.click();
  }

  function read(file: File): void {
    // For what was selected when the file was chosen.
    const give = onchoose;
    const { imports, notices } = context.services;
    const isStarted = imports.start({
      async read(work) {
        const found: OwnSymbol | Notice = await readSymbolFile(file, work);
        if ("message" in found) return { command: null, notices: [found] };
        choose({ image: found }, give);
        return { command: null, notices: [] };
      },
    });
    if (!isStarted) notices.show(mapLabel("symbols.busy"));
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="picker" {onkeydown} {onfocusout}>
  <button
    bind:this={toggle}
    type="button"
    class="toggle"
    aria-expanded={isOpen}
    aria-controls="{id}-library"
    aria-label="{t(mapLabel('place.symbol'))}: {called}"
    onclick={() => void open()}
  >
    {#if chosen !== null}
      <span class="picture"><SymbolPicture choice={chosen} {context} /></span>
    {/if}
    <span class="name">{called}</span>
    <span class="chevron" class:open={isOpen}></span>
  </button>
  {#if isOpen}
    <div id="{id}-library" class="library" class:floats>
      <input
        bind:this={field}
        type="search"
        aria-label={t(mapLabel("symbols.find"))}
        placeholder={t(mapLabel("symbols.find"))}
        autocomplete="off"
        spellcheck="false"
        bind:value={written}
      />
      {#if names.length > 0}
        <div class="grid" role="group" aria-label={t(mapLabel("place.symbol"))}>
          {#each names as name (name)}
            <button
              type="button"
              class="symbol"
              aria-pressed={name === symbol}
              onclick={() => choose({ symbol: name })}
            >
              <span class="picture"
                ><SymbolPicture choice={{ symbol: name }} {context} /></span
              >
              <span class="name">{t(symbolLabel(name))}</span>
            </button>
          {/each}
        </div>
      {:else}
        <p role="status">{t(mapLabel("symbols.none"), { text: written.trim() })}</p>
      {/if}
      {#if own.length > 0}
        <h4 id="{id}-own">{t(mapLabel("symbols.own"))}</h4>
        <div class="grid" role="group" aria-labelledby="{id}-own">
          {#each own as one (one.asset)}
            <button
              type="button"
              class="symbol"
              aria-pressed={one.asset === image?.asset}
              title={imageName(one)}
              onclick={() => choose({ image: one })}
            >
              <span class="picture"
                ><SymbolPicture choice={{ image: one }} {context} /></span
              >
              <span class="name">{imageName(one)}</span>
            </button>
          {/each}
        </div>
      {/if}
      <button type="button" class="file" onclick={pickFile}
        >{t(mapLabel("symbols.file"))}</button
      >
    </div>
  {/if}
</div>

<style>
  .picker {
    position: relative;
    width: 100%;
    font-size: 13px;
    color: #1e293b;
  }
  button {
    font: inherit;
    color: inherit;
    cursor: pointer;
  }
  button:focus-visible,
  input:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 1px;
  }
  .toggle {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 3px 8px 3px 4px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #fff;
    text-align: start;
  }
  .toggle:hover,
  .file:hover {
    background: #f1f5f9;
  }
  .toggle .picture {
    flex: none;
    width: 28px;
    height: 28px;
    padding: 0;
  }
  .toggle .name {
    flex: 1 1 auto;
  }
  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .chevron {
    flex: none;
    width: 0.45em;
    height: 0.45em;
    border-right: 2px solid currentColor;
    border-bottom: 2px solid currentColor;
    transform: rotate(45deg) translate(-0.1em, -0.1em);
  }
  .chevron.open {
    transform: rotate(-135deg) translate(-0.1em, -0.1em);
  }
  .library {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-top: 6px;
  }
  .library.floats {
    position: absolute;
    z-index: 1;
    /* Upwards where the panel stands at the bottom (the editor's FloatingPanels.svelte). */
    top: var(--galatsa-drop-top, calc(100% + 4px));
    bottom: var(--galatsa-drop-bottom, auto);
    right: 0;
    box-sizing: border-box;
    width: max(100%, 19rem);
    max-width: 90vw;
    max-height: 70vh;
    margin: 0;
    padding: 8px;
    overflow: auto;
    background: #fff;
    border: 1px solid #cbd5e1;
    border-radius: 8px;
    box-shadow: 0 4px 16px rgba(15, 23, 42, 0.18);
  }
  input[type="search"] {
    box-sizing: border-box;
    width: 100%;
    font: inherit;
    padding: 4px 8px;
    border: 1px solid #94a3b8;
    border-radius: 6px;
    background: #fff;
    color: inherit;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(62px, 1fr));
    gap: 4px;
  }
  .symbol {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    min-width: 0;
    padding: 3px 2px;
    border: 1px solid transparent;
    border-radius: 6px;
    background: none;
    font-size: 11px;
  }
  .symbol .name {
    max-width: 100%;
  }
  .symbol .picture {
    width: 30px;
    height: 30px;
  }
  .symbol:hover {
    background: #f1f5f9;
  }
  .symbol[aria-pressed="true"] {
    border-color: #2563eb;
    background: #dbeafe;
  }
  h4 {
    margin: 2px 0 -2px;
    font-size: 12px;
    font-weight: 600;
  }
  p {
    margin: 0;
    color: #475569;
  }
  .file {
    align-self: start;
    padding: 4px 10px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #fff;
  }
</style>
