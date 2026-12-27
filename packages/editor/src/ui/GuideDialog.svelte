<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  The quick guide (docs/adr/0029): the canvas, paths and presenting, then a
  part for each kind of tool, under a list of contents that goes to each; with the
  keys of the keyboard map as they are marked on this platform, and what
  moves the canvas for the user's navigation setting (guide.ts). A modal
  dialog, as the settings are: the keyboard stays in it, Escape or "Close"
  closes it, and the keyboard goes back to where it was (EditorUi.svelte). It follows a change of
  language or of the setting while it is open.
-->
<script lang="ts">
  import type { Editor } from "../editor.ts";
  import type { Example } from "../examples.ts";
  import { NAVIGATION_SETTING } from "../user-settings.ts";
  import { guideModel, guideParts } from "./guide.ts";
  import { translator, Watched } from "./reactive.ts";

  let {
    editor,
    examples,
    onexample,
    onclose,
  }: {
    editor: Editor;
    /** The program's examples: each is offered under the part it belongs to. */
    examples: readonly Example[];
    /** Called when the user wants to open one, once the guide has closed. */
    onexample: (example: Example) => void;
    /** Called when the guide closes, with what had the keyboard when it opened. */
    onclose: (opener: HTMLElement | null) => void;
  } = $props();

  /** What had the keyboard when the guide opened, to give it back. */
  const opener =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;

  const t = $derived(translator(editor.i18n));
  const navigation = $derived(
    new Watched(editor.settings, () => editor.settings.get(NAVIGATION_SETTING)),
  );
  const model = $derived.by(() => {
    void navigation.current;
    return guideModel(editor, t);
  });

  let dialog: HTMLDialogElement | undefined = $state();

  $effect(() => {
    if (dialog !== undefined && !dialog.open) dialog.showModal();
  });

  /** Scrolls to a part from the contents, and gives its heading the keyboard. */
  function goTo(id: string): void {
    const heading = dialog?.querySelector<HTMLElement>(`#galatsa-guide-${id}`);
    if (heading === null || heading === undefined) return;
    heading.scrollIntoView({ block: "start" });
    heading.focus({ preventScroll: true });
  }
</script>

<dialog
  bind:this={dialog}
  class="galatsa-guide"
  aria-labelledby="galatsa-guide-heading"
  data-navigation={model.navigation}
  onclose={() => onclose(opener)}
>
  <h2 id="galatsa-guide-heading">{t("editor:guide.heading")}</h2>
  <p class="intro">{t("editor:guide.intro")}</p>
  <nav class="contents" aria-labelledby="galatsa-guide-contents">
    <p id="galatsa-guide-contents" class="contents-heading">
      {t("editor:guide.contents")}
    </p>
    <ul>
      {#each model.sections as section (section.id)}
        <li>
          <button
            type="button"
            class="link"
            data-goto={section.id}
            onclick={() => goTo(section.id)}>{t(section.heading)}</button
          >
        </li>
      {/each}
    </ul>
  </nav>
  {#each model.sections as section (section.id)}
    <section data-section={section.id} aria-labelledby="galatsa-guide-{section.id}">
      <h3 id="galatsa-guide-{section.id}" tabindex="-1">{t(section.heading)}</h3>
      <!-- What is done in order is numbered. -->
      <svelte:element this={section.isSteps === true ? "ol" : "ul"}>
        {#each section.lines as line (line.messageKey)}
          <li data-line={line.messageKey}>
            {#each guideParts(line, t) as part, i (i)}
              {#if "key" in part}<kbd>{part.key}</kbd>{:else if "address" in part}<a
                  href={part.address}
                  target="_blank"
                  rel="noopener noreferrer">{part.text}</a
                >{:else}{part.text}{/if}
            {/each}
          </li>
        {/each}
      </svelte:element>
      {#each examples.filter(({ part }) => part === section.id) as example (example.id)}
        {@const title = t(example.title)}
        <div class="example">
          <img src={example.files[editor.i18n.locale].picture} alt="" />
          <div>
            <p>{t("editor:guide.example", { title, about: t(example.about) })}</p>
            <button
              type="button"
              data-example={example.id}
              onclick={() => {
                dialog?.close();
                onexample(example);
              }}>{t("editor:examples.open")}</button
            >
          </div>
        </div>
      {/each}
    </section>
  {/each}
  <div class="buttons">
    <button type="button" onclick={() => dialog?.close()}>
      {t("editor:guide.close")}
    </button>
  </div>
</dialog>

<style>
  dialog {
    width: min(40rem, calc(100% - 32px));
    max-height: calc(100% - 48px);
    padding: 16px 20px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #fff;
    color: #1e293b;
    box-shadow: 0 4px 16px rgba(15, 23, 42, 0.2);
    /* The editor's layer passes pointers through to the canvas; the dialog takes them. */
    pointer-events: auto;
    font:
      14px/1.5 system-ui,
      sans-serif;
  }
  dialog::backdrop {
    background: rgba(15, 23, 42, 0.25);
  }
  h2 {
    margin: 0 0 8px;
    font-size: 18px;
  }
  h3 {
    margin: 16px 0 4px;
    font-size: 15px;
  }
  .intro {
    margin: 0;
    color: #334155;
  }
  .contents {
    margin: 12px 0 0;
    padding: 8px 12px;
    border: 1px solid #e2e8f0;
    border-radius: 6px;
    background: #f8fafc;
  }
  .contents-heading {
    margin: 0 0 4px;
    font-weight: 600;
  }
  .contents ul {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 16px;
    padding: 0;
    list-style: none;
  }
  .contents li {
    margin: 0;
  }
  button.link {
    padding: 0;
    border: none;
    background: none;
    color: #1d4ed8;
    text-decoration: underline;
  }
  h3:focus {
    outline: none;
  }
  h3:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 2px;
  }
  ul,
  ol {
    margin: 0;
    padding-inline-start: 20px;
  }
  li {
    margin: 4px 0;
  }
  kbd {
    display: inline-block;
    min-width: 1.2em;
    padding: 0 5px;
    border: 1px solid #cbd5e1;
    border-bottom-width: 2px;
    border-radius: 4px;
    background: #f8fafc;
    font:
      12px/1.5 system-ui,
      sans-serif;
    text-align: center;
    white-space: nowrap;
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
  .example {
    display: flex;
    align-items: center;
    gap: 12px;
    margin: 8px 0 0 20px;
    padding: 8px;
    border: 1px solid #e2e8f0;
    border-radius: 6px;
    background: #f8fafc;
  }
  .example img {
    width: 160px;
    aspect-ratio: 8 / 5;
    object-fit: contain;
  }
  .example p {
    margin: 0 0 6px;
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    margin-top: 12px;
  }
</style>
