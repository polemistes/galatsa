<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  The presentation's files (docs/adr/0037-file-size.md): each file's name,
  size, pixels and how many elements show it, largest first, with the total;
  its own fonts, with how many texts are in each, the licence each font's
  file gives, and a way to remove one (docs/adr/0058-own-fonts.md);
  "Tidy up …" asks first, since it removes deleted content and the
  files nothing uses for good (D2), and then says what it removed. A modal
  dialog: Escape or "Close" closes it, and the canvas gets the keyboard back.
  Video and sound (docs/adr/0069): their size, and the choice to keep them
  in a folder beside the file, with "Pack into one file" and "Check the
  media"; where the browser can only save one file, it says so.
-->
<script lang="ts">
  import {
    assetRows,
    fontLicense,
    fontRows,
    REMOVE_FONT,
    tidyAssets,
  } from "../assets-panel.ts";
  import type { EditorDocument } from "../document.ts";
  import type { Editor } from "../editor.ts";
  import { sizeText } from "../export.ts";
  import { editorChanges, translator, Watched } from "./reactive.ts";

  let {
    editor,
    doc = null,
    onclose,
  }: { editor: Editor; doc?: EditorDocument | null; onclose: () => void } = $props();

  const t = $derived(translator(editor.i18n));
  const rows = $derived(new Watched(editorChanges(editor), () => assetRows(editor)));
  const list = $derived(rows.current);
  const total = $derived(list.reduce((sum, row) => sum + row.byteLength, 0));
  const fonts = $derived(new Watched(editorChanges(editor), () => fontRows(editor)));
  const fontList = $derived(fonts.current);
  const canRemoveFont = $derived(editor.host.commands.get(REMOVE_FONT) !== undefined);
  const mediaList = $derived(
    list.filter(
      (row) => row.mediaType.startsWith("video/") || row.mediaType.startsWith("audio/"),
    ),
  );
  const mediaTotal = $derived(mediaList.reduce((sum, row) => sum + row.byteLength, 0));
  const docState = $derived(doc === null ? null : new Watched(doc, () => doc.state));
  const media = $derived(docState?.current.status.media ?? null);
  const busy = $derived(
    docState === null ||
      docState.current.savingFile ||
      docState.current.checkingMedia !== null,
  );
  const canBeside = $derived(doc?.canKeepMediaBeside() ?? false);
  /** Drawn again after a choice, so that a cancelled one shows as it was. */
  let choices = $state(0);

  async function keepMedia(mode: "beside" | "one"): Promise<void> {
    await doc?.keepMedia(mode);
    choices++;
  }

  /** The licence shown, per font id: its text, or null where the file gives none. */
  let licenses = $state<Record<string, { text: string | null } | undefined>>({});

  async function toggleLicense(id: string): Promise<void> {
    if (licenses[id] !== undefined) {
      licenses = { ...licenses, [id]: undefined };
      return;
    }
    const read = await fontLicense(editor, id);
    const parts =
      read === null
        ? []
        : [read.copyright, read.license, read.url].filter((p): p is string => p !== null);
    licenses = {
      ...licenses,
      [id]: { text: parts.length > 0 ? parts.join("\n\n") : null },
    };
  }

  function removeFont(id: string): void {
    editor.run(REMOVE_FONT, { font: id });
    editor.invalidate();
  }

  const FACE_KEYS = {
    "400": "editor:assets.face.regular",
    "700": "editor:assets.face.bold",
    "400-italic": "editor:assets.face.italic",
    "700-italic": "editor:assets.face.boldItalic",
  } as const;

  let dialog: HTMLDialogElement | undefined = $state();
  let asking = $state(false);
  let done = $state<string | null>(null);

  $effect(() => {
    if (dialog !== undefined && !dialog.open) dialog.showModal();
  });

  function tidy(): void {
    const summary = tidyAssets(editor);
    asking = false;
    done = t("editor:assets.tidy.done", {
      assets: summary.assets,
      elements: summary.elements + summary.containers,
    });
    editor.invalidate();
  }
</script>

<dialog
  class="assets"
  aria-labelledby="galatsa-assets-title"
  bind:this={dialog}
  {onclose}
>
  <h2 id="galatsa-assets-title">{t("editor:assets.title")}</h2>
  {#if list.length === 0}
    <p>{t("editor:assets.empty")}</p>
  {:else}
    <p data-id="assets-total">
      {t("editor:assets.total", {
        count: list.length,
        size: sizeText(total, editor.i18n),
      })}
    </p>
    <div class="table">
      <table>
        <thead>
          <tr>
            <th scope="col">{t("editor:assets.column.name")}</th>
            <th scope="col">{t("editor:assets.column.size")}</th>
            <th scope="col">{t("editor:assets.column.pixels")}</th>
            <th scope="col">{t("editor:assets.column.used")}</th>
          </tr>
        </thead>
        <tbody>
          {#each list as row (row.id)}
            <tr class:unused={row.used === 0} data-asset={row.id}>
              <td>
                {row.font !== null
                  ? t("editor:assets.fontFile", {
                      name: row.font.name ?? t("editor:assets.unnamed"),
                      face: t(FACE_KEYS[row.font.face]),
                    })
                  : row.made !== null
                    ? t(row.made.label, { name: row.made.name })
                    : row.name !== ""
                      ? row.name
                      : t("editor:assets.unnamed")}
              </td>
              <td>{sizeText(row.byteLength, editor.i18n)}</td>
              <td>
                {row.width !== null && row.height !== null
                  ? `${editor.i18n.formatNumber(row.width)} × ${editor.i18n.formatNumber(row.height)}`
                  : "–"}
              </td>
              <td>{t("editor:assets.used", { count: row.used })}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
  {#if mediaList.length > 0}
    <section class="media" data-id="assets-media">
      <h3>{t("editor:assets.media")}</h3>
      <p data-id="assets-media-total">
        {t("editor:assets.media.total", {
          count: mediaList.length,
          size: sizeText(mediaTotal, editor.i18n),
        })}
      </p>
      <p class="detail" data-id="assets-media-small">{t("editor:assets.media.small")}</p>
    </section>
  {/if}
  {#if doc !== null && (list.length > 0 || fontList.length > 0 || media !== null)}
    <section class="media" data-id="assets-place">
      <h3>{t("editor:assets.place")}</h3>
      {#if canBeside || media !== null}
        {#key choices}
          <fieldset disabled={busy}>
            <label>
              <input
                type="radio"
                name="galatsa-media-place"
                value="one"
                data-action="media-one"
                checked={media === null}
                onchange={() => void keepMedia("one")}
              />
              {t("editor:assets.media.one")}
            </label>
            <p class="detail">{t("editor:assets.media.one.detail")}</p>
            <label>
              <input
                type="radio"
                name="galatsa-media-place"
                value="beside"
                data-action="media-beside"
                checked={media !== null}
                onchange={() => void keepMedia("beside")}
              />
              {t("editor:assets.media.beside")}
            </label>
            <p class="detail">
              {media !== null
                ? t("editor:assets.media.beside.detail", { folder: media.folder })
                : t("editor:assets.media.besideNew")}
            </p>
          </fieldset>
        {/key}
        {#if media !== null}
          <div class="buttons">
            <button
              type="button"
              data-action="media-pack"
              disabled={busy}
              onclick={() => void doc.packToFile()}
            >
              {t("editor:assets.media.pack")}
            </button>
            {#if media.reachable}
              <button
                type="button"
                data-action="media-check"
                disabled={busy}
                onclick={() => void doc.checkMedia()}
              >
                {editor.i18n.t("storage:media.check")}
              </button>
            {/if}
          </div>
        {/if}
      {:else}
        <p class="detail" data-id="assets-media-one-only">
          {t("editor:assets.media.browserOnly")}
        </p>
      {/if}
    </section>
  {/if}
  {#if fontList.length > 0}
    <h3>{t("editor:assets.fonts")}</h3>
    <ul class="fonts" data-id="assets-fonts">
      {#each fontList as font (font.id)}
        <li data-font={font.id}>
          <div class="font">
            <span class="name">{font.name ?? t("editor:assets.unnamed")}</span>
            <span class="facts">
              {font.faces.map((face) => t(FACE_KEYS[face])).join(", ")} ·
              {sizeText(font.byteLength, editor.i18n)} ·
              {t("editor:assets.fontUsed", { count: font.used })}
            </span>
            <button
              type="button"
              data-action="font-license"
              aria-expanded={licenses[font.id] !== undefined}
              onclick={() => void toggleLicense(font.id)}
            >
              {t("editor:assets.fontLicense")}
            </button>
            {#if canRemoveFont}
              <button
                type="button"
                data-action="font-remove"
                onclick={() => removeFont(font.id)}
              >
                {t("editor:assets.fontRemove")}
              </button>
            {/if}
          </div>
          {#if licenses[font.id] !== undefined}
            <p class="license" data-id="font-license">
              {licenses[font.id]!.text ?? t("editor:assets.fontNoLicense")}
            </p>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
  {#if done !== null}
    <p role="status" data-id="assets-done">{done}</p>
  {/if}
  {#if asking}
    <div class="ask" role="alertdialog" aria-labelledby="galatsa-assets-ask">
      <p id="galatsa-assets-ask">{t("editor:assets.tidy.explain")}</p>
      <div class="buttons">
        <button type="button" class="danger" data-action="tidy-confirm" onclick={tidy}>
          {t("editor:assets.tidy.confirm")}
        </button>
        <button type="button" data-action="tidy-cancel" onclick={() => (asking = false)}>
          {t("editor:assets.tidy.cancel")}
        </button>
      </div>
    </div>
  {/if}
  <div class="buttons">
    {#if !asking}
      <button
        type="button"
        data-action="tidy"
        onclick={() => ((asking = true), (done = null))}
      >
        {t("editor:assets.tidy")}
      </button>
    {/if}
    <button type="button" data-action="close" onclick={() => dialog?.close()}>
      {t("editor:assets.close")}
    </button>
  </div>
</dialog>

<style>
  dialog {
    pointer-events: auto;
    width: min(40rem, calc(100% - 32px));
    padding: 16px 20px;
    border: 1px solid var(--galatsa-border, #cbd5e1);
    border-radius: 10px;
    background: var(--galatsa-surface, #fff);
    color: var(--galatsa-text, #0f172a);
  }
  h2 {
    margin: 0 0 8px;
    font-size: 18px;
  }
  h3 {
    margin: 12px 0 4px;
    font-size: 15px;
  }
  .fonts {
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: 13px;
  }
  .fonts li {
    padding: 4px 0;
    border-bottom: 1px solid var(--galatsa-border, #e2e8f0);
  }
  .font {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 8px;
    align-items: baseline;
  }
  .font .name {
    font-weight: 600;
  }
  .font .facts {
    flex: 1;
    color: var(--galatsa-muted, #64748b);
  }
  .license {
    max-height: 10rem;
    overflow: auto;
    margin: 4px 0 0;
    white-space: pre-wrap;
    color: var(--galatsa-muted, #475569);
  }
  .media fieldset {
    margin: 0;
    padding: 0;
    border: 0;
  }
  .media label {
    display: block;
    margin-top: 6px;
    font-weight: 600;
  }
  .detail {
    margin: 2px 0 0 24px;
    font-size: 13px;
    color: var(--galatsa-muted, #475569);
  }
  .table {
    max-height: 50vh;
    overflow: auto;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
  }
  th,
  td {
    padding: 4px 8px;
    text-align: left;
    border-bottom: 1px solid var(--galatsa-border, #e2e8f0);
  }
  td:nth-child(2),
  td:nth-child(3) {
    white-space: nowrap;
  }
  tr.unused td {
    color: var(--galatsa-muted, #64748b);
    font-style: italic;
  }
  .ask {
    margin-top: 12px;
    padding: 8px 12px;
    border-radius: 8px;
    background: var(--galatsa-warning-bg, #fef3c7);
  }
  .buttons {
    display: flex;
    gap: 8px;
    justify-content: flex-end;
    margin-top: 12px;
  }
  .danger {
    font-weight: 600;
  }
</style>
