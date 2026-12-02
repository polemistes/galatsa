<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  The version history (docs/adr/0043-version-history.md): the versions the
  store keeps of the open presentation, newest first, each with its time, its
  name or how it came about, and its picture; "Show" plays it in the player
  (read only), "Open as a copy" makes a new presentation of it, and
  "Restore …" asks first, keeps the presentation as it is now, and makes it
  what the version was, as one undo step. A name and "Keep this version"
  keep the presentation as it is now. A modal dialog: Escape or "Close"
  closes it, and the canvas gets the keyboard back.
-->
<script lang="ts">
  import type { VersionInfo } from "@galatsa/storage";
  import { noticeText } from "@galatsa/storage";
  import { onDestroy } from "svelte";
  import type { EditorApp } from "../app.ts";
  import type { EditorDocument } from "../document.ts";
  import type { Editor } from "../editor.ts";
  import { versionTime } from "../versions.ts";
  import { translator } from "./reactive.ts";

  let {
    app,
    editor,
    document: doc,
    onclose,
  }: {
    app: EditorApp;
    editor: Editor;
    document: EditorDocument;
    onclose: () => void;
  } = $props();

  const t = $derived(translator(editor.i18n));
  const session = $derived(doc.session);

  let dialog: HTMLDialogElement | undefined = $state();
  let list = $state<VersionInfo[] | null>(null);
  let pictures = $state<Record<string, string>>({});
  let name = $state("");
  let asking = $state<VersionInfo | null>(null);
  let status = $state<{ text: string; problem: boolean } | null>(null);
  let busy = $state(false);

  $effect(() => {
    if (dialog !== undefined && !dialog.open) dialog.showModal();
  });

  async function load(): Promise<void> {
    const versions = await session.versions().catch(() => []);
    list = versions;
    for (const version of versions) {
      if (pictures[version.id] !== undefined) continue;
      const bytes = await session.versionPicture(version.id).catch(() => null);
      if (bytes === null) continue;
      const url = URL.createObjectURL(
        new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "image/jpeg" }),
      );
      pictures = { ...pictures, [version.id]: url };
    }
  }
  void load();

  onDestroy(() => {
    for (const url of Object.values(pictures)) URL.revokeObjectURL(url);
  });

  function when(version: VersionInfo): string {
    return versionTime(editor.i18n, version);
  }

  function label(version: VersionInfo): string {
    if (version.kind === "named") return version.name;
    if (version.kind === "restore") {
      const restored = list?.find((v) => v.id === version.restored);
      return restored !== undefined
        ? t("editor:versions.kind.restore", { when: when(restored) })
        : t("editor:versions.kind.restoreUnknown");
    }
    return t("editor:versions.kind.auto");
  }

  /** Runs an action with the buttons off; they come back whatever happens. */
  async function busyWith<T>(work: () => Promise<T>): Promise<T | null> {
    busy = true;
    try {
      return await work();
    } catch (error) {
      console.error(error);
      status = { text: t("editor:versions.failed"), problem: true };
      return null;
    } finally {
      busy = false;
    }
  }

  async function keep(): Promise<void> {
    const result = await busyWith(() => session.saveVersion(name));
    if (result === null) return;
    if (result.ok) {
      status = {
        text: t("editor:versions.saved", { name: result.version.name }),
        problem: false,
      };
      name = "";
      await load();
    } else status = { text: noticeText(editor.i18n, result.problem), problem: true };
  }

  async function show(version: VersionInfo): Promise<void> {
    const snapshot = await busyWith(() => session.readVersion(version.id));
    if (snapshot === null) {
      status = { text: t("editor:versions.unreadable"), problem: true };
      return;
    }
    // The player comes over the page; the dialog would stay above it.
    dialog?.close();
    editor.present({}, snapshot);
  }

  async function copy(version: VersionInfo): Promise<void> {
    const title = doc.title();
    const ok = await busyWith(() =>
      app.openVersionCopy(
        version.id,
        t("editor:versions.copy.title", {
          title: title !== "" ? title : t("editor:document.untitled"),
          when: when(version),
        }),
      ),
    );
    if (ok === false) status = { text: t("editor:versions.copy.failed"), problem: true };
  }

  async function restore(version: VersionInfo): Promise<void> {
    asking = null;
    const result = await busyWith(() =>
      session.restoreVersion(version.id, (change) => editor.undo.group(change)),
    );
    if (result === null) return;
    if (result.ok) {
      status = {
        text: t("editor:versions.restored", { when: when(version) }),
        problem: false,
      };
      await load();
    } else status = { text: noticeText(editor.i18n, result.problem), problem: true };
  }
</script>

<dialog
  class="versions"
  aria-labelledby="galatsa-versions-title"
  aria-busy={busy}
  bind:this={dialog}
  {onclose}
>
  <h2 id="galatsa-versions-title">{t("editor:versions.title")}</h2>
  <p class="explain">{t("editor:versions.explain")}</p>
  <form
    class="keep"
    onsubmit={(event) => {
      event.preventDefault();
      void keep();
    }}
  >
    <label>
      <span>{t("editor:versions.name.label")}</span>
      <input
        type="text"
        data-id="version-name"
        bind:value={name}
        placeholder={t("editor:versions.name.placeholder")}
        maxlength="200"
      />
    </label>
    <button type="submit" data-action="keep" disabled={busy || name.trim() === ""}>
      {t("editor:versions.save")}
    </button>
  </form>
  {#if status !== null}
    <p role="status" class:problem={status.problem} data-id="versions-status">
      {status.text}
    </p>
  {/if}
  {#if asking !== null}
    {@const version = asking}
    <div class="ask" role="alertdialog" aria-labelledby="galatsa-versions-ask">
      <p id="galatsa-versions-ask">
        {t("editor:versions.restore.explain", { when: when(version) })}
      </p>
      <div class="buttons">
        <button
          type="button"
          class="primary"
          data-action="restore-confirm"
          onclick={() => void restore(version)}
        >
          {t("editor:versions.restore.confirm")}
        </button>
        <button
          type="button"
          data-action="restore-cancel"
          onclick={() => (asking = null)}
        >
          {t("editor:versions.restore.cancel")}
        </button>
      </div>
    </div>
  {/if}
  <div class="list">
    {#if list === null}
      <p>{t("editor:versions.loading")}</p>
    {:else if list.length === 0}
      <p data-id="versions-empty">{t("editor:versions.empty")}</p>
    {:else}
      <ol>
        {#each list as version (version.id)}
          <li data-version={version.id} data-kind={version.kind}>
            <div class="picture">
              {#if pictures[version.id] !== undefined}
                <img src={pictures[version.id]} alt="" />
              {/if}
            </div>
            <div class="text">
              <strong>{when(version)}</strong>
              <span class:named={version.kind === "named"}>{label(version)}</span>
            </div>
            <div class="actions">
              <button
                type="button"
                data-action="show"
                disabled={busy}
                onclick={() => void show(version)}
              >
                {t("editor:versions.show")}
              </button>
              <button
                type="button"
                data-action="copy"
                disabled={busy}
                onclick={() => void copy(version)}
              >
                {t("editor:versions.copy")}
              </button>
              <button
                type="button"
                data-action="restore"
                disabled={busy}
                onclick={() => ((asking = version), (status = null))}
              >
                {t("editor:versions.restore")}
              </button>
            </div>
          </li>
        {/each}
      </ol>
    {/if}
  </div>
  <div class="buttons">
    <button type="button" data-action="close" onclick={() => dialog?.close()}>
      {t("editor:versions.close")}
    </button>
  </div>
</dialog>

<style>
  dialog {
    pointer-events: auto;
    width: min(44rem, calc(100% - 32px));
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
  .explain {
    margin: 0 0 12px;
    font-size: 13px;
    color: var(--galatsa-muted, #475569);
  }
  .keep {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: end;
    margin-bottom: 12px;
  }
  .keep label {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1;
    min-width: 12rem;
    font-size: 13px;
  }
  .keep input {
    font: inherit;
    padding: 6px 8px;
    border: 1px solid var(--galatsa-border, #cbd5e1);
    border-radius: 6px;
  }
  .list {
    max-height: 50vh;
    overflow: auto;
  }
  ol {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 6px;
  }
  li {
    display: grid;
    grid-template-columns: 96px 1fr auto;
    gap: 10px;
    align-items: center;
    padding: 6px;
    border: 1px solid var(--galatsa-border, #e2e8f0);
    border-radius: 8px;
  }
  .picture {
    width: 96px;
    aspect-ratio: 400 / 250;
    background: var(--galatsa-subtle, #f1f5f9);
    border-radius: 4px;
    overflow: hidden;
  }
  .picture img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 13px;
    min-width: 0;
  }
  .text span {
    color: var(--galatsa-muted, #475569);
  }
  .text span.named {
    color: inherit;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    justify-content: end;
  }
  .ask {
    margin: 0 0 12px;
    padding: 8px 12px;
    border-radius: 8px;
    background: var(--galatsa-subtle, #f1f5f9);
  }
  .buttons {
    display: flex;
    gap: 8px;
    justify-content: end;
    margin-top: 12px;
  }
  button {
    font: inherit;
    font-size: 13px;
    padding: 5px 10px;
    border: 1px solid var(--galatsa-border, #cbd5e1);
    border-radius: 6px;
    background: var(--galatsa-surface, #fff);
    color: inherit;
    cursor: pointer;
  }
  button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  button.primary {
    background: #2563eb;
    border-color: #2563eb;
    color: #fff;
  }
  .problem {
    color: #b91c1c;
  }
</style>
