<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  The export dialog (docs/adr/0031-export.md), the same for every exporter:
  the format, what to export (a slide, a whole path, what is selected, the
  whole canvas, as far as the format and the document allow), the path and
  the slide, the format's own options, and the file name. Then the export
  runs with its progress and can be cancelled; nothing is written until it
  is done. The finished file is saved at once where the browser allows it,
  else it waits here, with its size, for a click on Save. A modal dialog:
  Escape cancels a running export, or closes the dialog.

  Room for later: the choice of quality (full, optimized, small) and the
  size before saving belong under the format's options, for every exporter
  that offers them.
-->
<script lang="ts">
  import type { Json } from "@galatsa/core";
  import type { ExportScopeKind } from "@galatsa/extension-api/editing";
  import type { Editor } from "../editor.ts";
  import { sizeText, type ExportChoice } from "../export.ts";
  import FieldControl from "./FieldControl.svelte";
  import { editorChanges, translator, Watched } from "./reactive.ts";

  let { editor, onclose }: { editor: Editor; onclose: () => void } = $props();

  const exports = $derived(editor.exports);
  const t = $derived(translator(editor.i18n));
  const watched = $derived(new Watched(exports, () => exports.state));
  const now = $derived(watched.current);
  const offered = $derived(
    new Watched(editorChanges(editor), () => ({
      exporters: exports.exporters(),
      routes: exports.routes(),
    })),
  );

  let dialog: HTMLDialogElement | undefined = $state();
  // What the dialog starts with, once: the choice is the user's from then on.
  const initial = (): ExportChoice | null => editor.exports.initialChoice();
  let choice = $state<ExportChoice | null>(initial());
  /** The user typed a file name: it is no longer suggested. */
  let nameEdited = $state(false);

  const scopes = $derived(choice === null ? [] : exports.scopes(choice.exporter));
  const options = $derived(
    choice === null ? [] : exports.options(choice.exporter, choice.scope),
  );
  const route = $derived(
    choice === null
      ? undefined
      : offered.current.routes.find((r) => r.id === choice?.route),
  );
  const exporter = $derived(
    choice === null
      ? undefined
      : offered.current.exporters.find((e) => e.id === choice?.exporter),
  );
  const busy = $derived(now.phase === "running" || now.phase === "saving");

  $effect(() => {
    if (dialog !== undefined && !dialog.open) dialog.showModal();
  });
  // Closed by the export itself (saved): the canvas gets the keyboard back.
  $effect(() => () => editor.focusCanvas());

  /** A change of the choice; the file name follows unless the user typed one. */
  function change(patch: Partial<ExportChoice>): void {
    if (choice === null) return;
    const next = { ...choice, ...patch };
    choice = nameEdited ? next : { ...next, fileName: exports.suggestedName(next) };
  }

  /** Another exporter: its first scope the document has, its options' defaults. */
  function chooseExporter(id: string): void {
    if (choice === null) return;
    const available = exports.scopes(id);
    const scope = available.includes(choice.scope) ? choice.scope : available[0];
    const found = offered.current.exporters.find((e) => e.id === id);
    const values: { [key: string]: Json } = {};
    for (const option of found?.definition.options ?? [])
      values[option.key] = option.default;
    let fileName = choice.fileName;
    // The extension follows the format even in a name the user typed.
    const old = exporter?.definition.fileType.extensions ?? [];
    const dot = fileName.lastIndexOf(".");
    if (dot > 0 && old.includes(fileName.slice(dot + 1).toLowerCase()))
      fileName = fileName.slice(0, dot);
    const ext = found?.definition.fileType.extensions[0];
    if (nameEdited && ext !== undefined) fileName = `${fileName}.${ext}`;
    change({ exporter: id, scope: scope ?? choice.scope, options: values, fileName });
  }

  function chooseRoute(id: string): void {
    const first =
      offered.current.routes.find((r) => r.id === id)?.slides[0]?.entry ?? null;
    change({ route: id, entry: first });
  }

  function setOption(key: string, value: Json): void {
    if (choice === null) return;
    change({ options: { ...choice.options, [key]: value } });
  }

  function start(): void {
    if (choice === null || busy) return;
    // A plain copy: the state is a proxy that the dialog may change meanwhile.
    void exports.start({ ...choice, options: { ...choice.options } });
  }

  /** Escape: cancels a running export, else closes. */
  function cancelEvent(event: Event): void {
    event.preventDefault();
    if (now.phase === "running") exports.cancel();
    else if (now.phase !== "saving") dialog?.close();
  }

  function routeName(r: { name: string; number: number }): string {
    return r.name.trim() !== ""
      ? r.name
      : t("editor:export.route.untitled", { n: r.number });
  }

  function slideName(s: { name: string; position: number }): string {
    return s.name === ""
      ? t("editor:export.slide.untitled", { number: s.position + 1 })
      : t("editor:export.slide.named", { number: s.position + 1, name: s.name });
  }

  const scopeLabel: Record<ExportScopeKind, string> = {
    stop: "editor:export.scope.stop",
    route: "editor:export.scope.route",
    selection: "editor:export.scope.selection",
    canvas: "editor:export.scope.canvas",
  };

  /** Why the format has nothing to export now. */
  const unavailable = $derived.by(() => {
    if (exporter === undefined) return t("editor:export.none");
    const kinds = exporter.definition.scopes;
    return kinds.every((k) => k === "stop" || k === "route")
      ? t("editor:export.unavailable.slides")
      : t("editor:export.unavailable");
  });
</script>

<dialog
  bind:this={dialog}
  class="galatsa-export"
  aria-labelledby="galatsa-export-heading"
  aria-busy={busy}
  oncancel={cancelEvent}
  {onclose}
>
  <h2 id="galatsa-export-heading">{t("editor:export.heading")}</h2>

  {#if now.phase === "choosing" || now.phase === "closed"}
    {#if offered.current.exporters.length === 0}
      <p class="detail">{t("editor:export.none")}</p>
    {:else}
      <form
        onsubmit={(event) => {
          event.preventDefault();
          start();
        }}
      >
        <label class="row">
          <span class="name">{t("editor:export.format")}</span>
          <select
            data-id="export-format"
            value={choice?.exporter ?? offered.current.exporters[0]!.id}
            onchange={(event) => chooseExporter(event.currentTarget.value)}
          >
            {#each offered.current.exporters as item (item.id)}
              <option value={item.id}>{t(item.definition.label)}</option>
            {/each}
          </select>
        </label>

        {#if choice === null || scopes.length === 0}
          <p class="detail" role="status">{unavailable}</p>
        {:else}
          <fieldset>
            <legend class="name">{t("editor:export.what")}</legend>
            {#each scopes as scope (scope)}
              <label class="choice">
                <input
                  type="radio"
                  name="galatsa-export-scope"
                  value={scope}
                  data-scope={scope}
                  checked={choice.scope === scope}
                  onchange={() => change({ scope })}
                />
                {t(scopeLabel[scope])}
              </label>
            {/each}
          </fieldset>

          {#if choice.scope === "stop" || choice.scope === "route"}
            <label class="row">
              <span class="name">{t("editor:export.route")}</span>
              <select
                data-id="export-route"
                value={choice.route ?? ""}
                onchange={(event) => chooseRoute(event.currentTarget.value)}
              >
                {#each offered.current.routes as item (item.id)}
                  <option value={item.id}>{routeName(item)}</option>
                {/each}
              </select>
            </label>
          {/if}
          {#if choice.scope === "stop" && route !== undefined}
            <label class="row">
              <span class="name">{t("editor:export.slide")}</span>
              <select
                data-id="export-slide"
                value={choice.entry ?? ""}
                onchange={(event) => change({ entry: event.currentTarget.value })}
              >
                {#each route.slides as slide (slide.entry)}
                  <option value={slide.entry}>{slideName(slide)}</option>
                {/each}
              </select>
            </label>
          {/if}

          {#if options.length > 0}
            <fieldset>
              <legend class="name">{t("editor:export.options")}</legend>
              {#each options as option (option.key)}
                {@const id = `galatsa-export-option-${option.key}`}
                <div class="row" data-option={option.key}>
                  <label for={id}>{t(option.label)}</label>
                  <FieldControl
                    {id}
                    control={option.control}
                    value={choice.options[option.key] ?? option.default}
                    label={t(option.label)}
                    {t}
                    palette={[]}
                    onchange={(value) => setOption(option.key, value)}
                  />
                </div>
              {/each}
            </fieldset>
          {/if}

          <label class="row">
            <span class="name">{t("editor:export.fileName")}</span>
            <input
              type="text"
              data-id="export-file-name"
              value={choice.fileName}
              oninput={(event) => {
                nameEdited = true;
                change({ fileName: event.currentTarget.value });
              }}
            />
          </label>
        {/if}

        {#if now.problem !== null}
          <p class="problem" role="alert">{t(now.problem.message, now.problem.values)}</p>
        {/if}

        <div class="buttons">
          <button
            type="submit"
            class="primary"
            data-action="export"
            disabled={choice === null || scopes.length === 0}
          >
            {t("editor:export.start")}
          </button>
          <button type="button" data-action="close" onclick={() => dialog?.close()}>
            {t("editor:export.close")}
          </button>
        </div>
      </form>
    {/if}
  {:else if now.phase === "running"}
    <p role="status">{t("editor:export.running")}</p>
    <progress
      data-id="export-progress"
      aria-label={t("editor:export.progress")}
      max="1"
      value={now.progress ?? undefined}
    ></progress>
    <div class="buttons">
      <button type="button" data-action="cancel" onclick={() => exports.cancel()}>
        {t("editor:export.cancel")}
      </button>
    </div>
  {:else}
    <p role="status" data-id="export-ready">
      {now.phase === "saving"
        ? t("editor:export.saving")
        : t(now.count > 1 ? "editor:export.ready.files" : "editor:export.ready", {
            name: now.fileName ?? "",
            size: sizeText(now.size ?? 0, editor.i18n),
            count: now.count,
          })}
    </p>
    {#if now.phase === "ready"}
      <p class="detail">
        {t(now.count > 1 ? "editor:export.ready.saveFiles" : "editor:export.ready.save")}
      </p>
    {/if}
    {#if now.problem !== null}
      <p class="problem" role="alert">{t(now.problem.message, now.problem.values)}</p>
    {/if}
    <div class="buttons">
      <button
        type="button"
        class="primary"
        data-action="save"
        disabled={now.phase === "saving"}
        onclick={() => void exports.save()}
      >
        {t("editor:export.save")}
      </button>
      <button
        type="button"
        data-action="back"
        disabled={now.phase === "saving"}
        onclick={() => exports.back()}
      >
        {t("editor:export.back")}
      </button>
      <button
        type="button"
        data-action="close"
        disabled={now.phase === "saving"}
        onclick={() => dialog?.close()}
      >
        {t("editor:export.close")}
      </button>
    </div>
  {/if}
</dialog>

<style>
  dialog {
    /* The interface's layer lets presses through to the canvas; the dialog takes them. */
    pointer-events: auto;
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
  form {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  fieldset {
    margin: 0;
    padding: 0;
    border: none;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  legend {
    padding: 0;
    margin-bottom: 4px;
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .row select,
  .row input[type="text"] {
    min-width: 0;
    flex: 0 1 18rem;
    font: inherit;
  }
  .name {
    font-weight: 600;
  }
  .choice {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .detail {
    margin: 4px 0;
    color: #64748b;
    font-size: 13px;
  }
  .problem {
    margin: 4px 0;
    padding: 6px 8px;
    border-radius: 6px;
    background: #fef3c7;
    color: #78350f;
    font-size: 13px;
  }
  progress {
    width: 100%;
  }
  button {
    padding: 4px 10px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #fff;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  button.primary {
    background: #2563eb;
    border-color: #2563eb;
    color: #fff;
  }
  button:hover:not([disabled]):not(.primary) {
    background: #f1f5f9;
  }
  button[disabled] {
    opacity: 0.6;
    cursor: default;
  }
  button:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 1px;
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 12px;
  }
</style>
