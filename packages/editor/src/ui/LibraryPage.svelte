<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  The start page, "My presentations" (docs/adr/0033-library.md): every
  stored presentation with its picture, name, when it last changed and
  whether it is saved as a file, listed from the descriptions and pictures
  alone, without opening any. Open, new, rename, duplicate, delete (asked
  first; refused while the presentation is open in another tab), search by
  name; recently opened files where the browser keeps them; the program's
  examples (docs/adr/0091-an-example-with-maps.md); and, while the
  browser has not promised to keep the stored presentations, a word about
  it with a button to ask.
-->
<script lang="ts">
  import {
    isStoragePersisted,
    noticeText,
    pickFileToOpen,
    requestPersistentStorage,
    type RecentFile,
    type StoredDocument,
  } from "@galatsa/storage";
  import { onDestroy, tick } from "svelte";
  import { SvelteMap } from "svelte/reactivity";
  import type { EditorApp } from "../app.ts";
  import type { Example } from "../examples.ts";
  import {
    displayName,
    fileState,
    foldersOf,
    matchesFilter,
    matchesSearch,
    parseTags,
    tagsOf,
    type FolderFilter,
  } from "../library.ts";
  import Dialog from "./Dialog.svelte";
  import Icon from "./Icon.svelte";
  import { ICONS } from "./icons.ts";
  import { translator } from "./reactive.ts";

  let { app }: { app: EditorApp } = $props();

  const i18n = $derived(app.i18n);
  const t = $derived(translator(i18n));
  const library = $derived(app.library);

  /** The stored presentations, or null while they are read the first time. */
  let docs = $state<StoredDocument[] | null>(null);
  let listFailed = $state(false);
  let query = $state("");
  let recent = $state<RecentFile[]>([]);
  /** What the browser said about keeping the store: null where it cannot be asked. */
  let persisted = $state<boolean | null>(null);
  let persistAsked = $state<"granted" | "refused" | null>(null);
  /** A message about the last action, shown at the top. */
  let message = $state<string | null>(null);
  /** The presentation being renamed, and the name typed so far. */
  let renaming = $state<{ slot: string; value: string } | null>(null);
  let confirming = $state<StoredDocument | null>(null);
  /** The folder and the tag shown (docs/adr/0044-library-part-2.md): null for all. */
  let folderFilter = $state<FolderFilter>(null);
  let tagFilter = $state<string | null>(null);
  /** The presentation whose folder and tags are being changed, and what is typed. */
  let filing = $state<{ slot: string; folder: string; tags: string } | null>(null);
  let busy = $state(false);

  /** Object URLs of the pictures, by slot and the time the presentation changed. */
  const pictures = new SvelteMap<string, { at: number; url: string | null }>();

  const named = $derived((docs ?? []).map((doc) => ({ doc, name: displayName(doc, t) })));
  const presentations = $derived(named.filter(({ doc }) => !doc.template));
  const templates = $derived(
    named.filter(({ doc, name }) => doc.template && matchesSearch(doc, name, query)),
  );
  const folders = $derived(foldersOf(presentations.map(({ doc }) => doc)));
  const tags = $derived(tagsOf(presentations.map(({ doc }) => doc)));
  const shown = $derived(
    presentations.filter(
      ({ doc, name }) =>
        matchesSearch(doc, name, query) && matchesFilter(doc, folderFilter, tagFilter),
    ),
  );

  async function refresh(): Promise<void> {
    try {
      const listed = await library.list();
      docs = listed;
      listFailed = false;
      void loadPictures(listed);
    } catch (error) {
      console.error(error);
      listFailed = true;
      docs ??= [];
    }
  }

  /** Reads the pictures of presentations not read yet or changed since. */
  async function loadPictures(listed: readonly StoredDocument[]): Promise<void> {
    const wanted = listed.filter((doc) => {
      const known = pictures.get(doc.slot);
      return known === undefined || known.at !== doc.changedAt;
    });
    await Promise.all(
      wanted.map(async (doc) => {
        let url: string | null = null;
        if (doc.thumbnail) {
          const bytes = await library.thumbnail(doc.slot).catch(() => null);
          if (bytes !== null)
            url = URL.createObjectURL(
              new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "image/jpeg" }),
            );
        }
        const old = pictures.get(doc.slot);
        if (old?.url) URL.revokeObjectURL(old.url);
        pictures.set(doc.slot, { at: doc.changedAt, url });
      }),
    );
  }

  function pictureOf(slot: string): string | null {
    return pictures.get(slot)?.url ?? null;
  }

  async function start(): Promise<void> {
    // Presentations nothing was ever added to go first (docs/adr/0033-library.md).
    await library.tidy().catch(() => []);
    await refresh();
    persisted = await isStoragePersisted();
    recent = (await (await app.recentFiles)?.list()) ?? [];
  }
  void start();

  // Whether another tab opened or closed a presentation: looked at again when
  // the page comes back into view, and every few seconds.
  const timer = setInterval(() => {
    if (document.visibilityState === "visible" && !busy) void refresh();
  }, 5000);
  const onVisible = (): void => {
    if (document.visibilityState === "visible") void refresh();
  };
  document.addEventListener("visibilitychange", onVisible);
  onDestroy(() => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisible);
    for (const { url } of pictures.values()) if (url) URL.revokeObjectURL(url);
  });

  async function act(work: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true;
    message = null;
    try {
      await work();
    } catch (error) {
      console.error(error);
    } finally {
      busy = false;
    }
  }

  function open(doc: StoredDocument, name: string): void {
    void act(async () => {
      const result = await app.openStored(doc.slot);
      if (!result.ok)
        message = `${t("editor:library.openFailed", { name })} ${noticeText(i18n, result.problem)}`;
    });
  }

  function create(): void {
    void act(() => app.newPresentation());
  }

  function openFile(): void {
    void act(async () => {
      const source = await pickFileToOpen(t("editor:file.type"));
      if (source === null) return;
      const result = await app.openFile(source);
      if (!result.ok) message = noticeText(i18n, result.problem);
    });
  }

  function openRecent(file: RecentFile): void {
    void act(async () => {
      const result = await app.openRecent(file);
      if (!result.ok) message = noticeText(i18n, result.problem);
    });
  }

  function forget(file: RecentFile): void {
    void act(async () => {
      const list = await app.recentFiles;
      await list?.remove(file.id);
      recent = (await list?.list()) ?? [];
    });
  }

  async function startRename(doc: StoredDocument, name: string): Promise<void> {
    renaming = { slot: doc.slot, value: doc.title.trim() !== "" ? doc.title : name };
    await tick();
    const input = document.querySelector<HTMLInputElement>(
      ".galatsa-library .rename input",
    );
    input?.focus();
    input?.select();
  }

  function saveRename(doc: StoredDocument, name: string): void {
    const value = renaming?.value.trim() ?? "";
    renaming = null;
    if (value === "" || value === doc.title) return;
    void act(async () => {
      if (!(await library.rename(doc.slot, value)))
        message = t("editor:library.renameFailed", { name });
      await refresh();
    });
  }

  function duplicate(doc: StoredDocument, name: string): void {
    void act(async () => {
      const made = await library.duplicate(doc.slot, {
        title: t("editor:library.copyTitle", { name }),
      });
      if (made === null) message = t("editor:library.duplicateFailed", { name });
      await refresh();
    });
  }

  function startFiling(doc: StoredDocument): void {
    filing = { slot: doc.slot, folder: doc.folder, tags: doc.tags.join(", ") };
  }

  function saveFiling(doc: StoredDocument, name: string): void {
    const change = filing;
    filing = null;
    if (change === null) return;
    void act(async () => {
      if (
        !(await library.setLibraryInfo(doc.slot, {
          folder: change.folder,
          tags: parseTags(change.tags),
        }))
      )
        message = t("editor:library.fileFailed", { name });
      await refresh();
    });
  }

  function saveAsTemplate(doc: StoredDocument, name: string): void {
    void act(async () => {
      const made = await library.saveAsTemplate(doc.slot, { title: name });
      message =
        made === null
          ? t("editor:library.templateFailed", { name })
          : t("editor:library.templateSaved", { name });
      await refresh();
    });
  }

  function fromTemplate(doc: StoredDocument, name: string): void {
    void act(async () => {
      const result = await app.newFromTemplate(doc.slot, name);
      if (result === null || !result.ok)
        message = t("editor:library.templateNewFailed", { name });
    });
  }

  function openExample(example: Example): void {
    void act(async () => {
      if ((await app.openExample(example)) === "absent")
        message = t("editor:examples.absent");
    });
  }

  function remove(doc: StoredDocument, name: string): void {
    confirming = null;
    void act(async () => {
      if (!(await library.deleteDocument(doc.slot)))
        message = doc.open
          ? t("editor:library.deleteOpen", { name })
          : t("editor:library.deleteFailed", { name });
      await refresh();
    });
  }

  function askToKeep(): void {
    void act(async () => {
      const granted = await requestPersistentStorage();
      persistAsked = granted ? "granted" : "refused";
      persisted = granted;
    });
  }

  function deleteDetail(doc: StoredDocument): string {
    if (doc.fileName === null || doc.savedToFileAt === null)
      return t("editor:library.deleteDetail");
    return doc.unsavedToFile
      ? t("editor:library.deleteDetailUnsaved", { file: doc.fileName })
      : t("editor:library.deleteDetailFile", { file: doc.fileName });
  }

  /** The keyboard goes to the safe choice when the question shows. */
  function focusOnShow(button: HTMLElement): void {
    button.focus();
  }

  function onRenameKey(event: KeyboardEvent, doc: StoredDocument, name: string): void {
    if (event.key === "Enter") {
      event.preventDefault();
      saveRename(doc, name);
    } else if (event.key === "Escape") {
      event.preventDefault();
      renaming = null;
    }
  }
</script>

<main class="galatsa-library" aria-labelledby="galatsa-library-heading">
  <header>
    <h1 id="galatsa-library-heading">{t("editor:library.heading")}</h1>
    <div class="actions">
      <button type="button" class="primary" disabled={busy} onclick={create}>
        {t("editor:library.new")}
      </button>
      <button type="button" disabled={busy} onclick={openFile}>
        {t("editor:library.openFile")}
      </button>
    </div>
    <input
      type="search"
      class="search"
      aria-label={t("editor:library.search")}
      placeholder={t("editor:library.search")}
      bind:value={query}
    />
  </header>

  {#if message !== null}
    <p role="alert" class="message">{message}</p>
  {/if}

  {#if persistAsked === "granted"}
    <p role="status" class="keep">{t("editor:library.persist.granted")}</p>
  {:else if persistAsked === "refused"}
    <p role="status" class="keep">{t("editor:library.persist.refused")}</p>
  {:else if persisted === false && (docs?.length ?? 0) > 0}
    <div class="keep">
      <p>{t("editor:library.persist.ask")}</p>
      <button type="button" disabled={busy} onclick={askToKeep}>
        {t("editor:library.persist.button")}
      </button>
    </div>
  {/if}

  {#if recent.length > 0}
    <section aria-labelledby="galatsa-library-recent" class="recent">
      <h2 id="galatsa-library-recent">{t("editor:library.recent")}</h2>
      <ul>
        {#each recent as file (file.id)}
          <li>
            <button
              type="button"
              class="link"
              disabled={busy}
              onclick={() => openRecent(file)}
            >
              {file.name}
            </button>
            <span class="muted">{t("editor:library.recentAt", { when: file.at })}</span>
            <button
              type="button"
              class="small"
              disabled={busy}
              aria-label={t("editor:library.recentRemove", { name: file.name })}
              title={t("editor:library.recentRemove", { name: file.name })}
              onclick={() => forget(file)}
            >
              <Icon path={ICONS["remove"]!} />
            </button>
          </li>
        {/each}
      </ul>
    </section>
  {/if}

  {#if templates.length > 0}
    <section aria-labelledby="galatsa-library-templates" class="templates">
      <h2 id="galatsa-library-templates">{t("editor:library.templates")}</h2>
      <ul class="grid">
        {#each templates as { doc, name } (doc.slot)}
          {@const picture = pictureOf(doc.slot)}
          <li class="card template" data-slot={doc.slot} data-template="true">
            <div class="open still">
              {#if picture !== null}
                <img src={picture} alt="" width="200" height="125" />
              {:else}
                <span class="placeholder">{t("editor:library.noThumbnail")}</span>
              {/if}
            </div>
            <h3 class="name">{name}</h3>
            <div class="row" role="group" aria-label={name}>
              <button
                type="button"
                class="small primary"
                data-action="from-template"
                disabled={busy}
                onclick={() => fromTemplate(doc, name)}
              >
                {t("editor:library.templateNew")}
              </button>
              <button
                type="button"
                class="small"
                disabled={busy}
                aria-label={t("editor:library.templateEdit", { name })}
                onclick={() => open(doc, name)}
              >
                {t("editor:library.templateEditShort")}
              </button>
              <button
                type="button"
                class="small"
                disabled={busy || doc.open}
                onclick={() => (confirming = doc)}
              >
                {t("editor:library.delete")}
              </button>
            </div>
          </li>
        {/each}
      </ul>
    </section>
  {/if}

  {#if folders.length > 0 || tags.length > 0}
    <div class="filters" role="group" aria-label={t("editor:library.filters")}>
      {#if folders.length > 0}
        <label>
          <span>{t("editor:library.folder")}</span>
          <select
            data-id="library-folder"
            value={folderFilter === null ? "*" : `f:${folderFilter}`}
            onchange={(event) => {
              const value = (event.currentTarget as HTMLSelectElement).value;
              folderFilter = value === "*" ? null : value.slice(2);
            }}
          >
            <option value="*">{t("editor:library.folderAll")}</option>
            <option value="f:">{t("editor:library.folderNone")}</option>
            {#each folders as folder (folder)}
              <option value={`f:${folder}`}>{folder}</option>
            {/each}
          </select>
        </label>
      {/if}
      {#if tags.length > 0}
        <div class="tags" role="group" aria-label={t("editor:library.tags")}>
          {#each tags as tag (tag)}
            <button
              type="button"
              class="tag"
              data-tag={tag}
              aria-pressed={tagFilter === tag}
              onclick={() => (tagFilter = tagFilter === tag ? null : tag)}
            >
              {tag}
            </button>
          {/each}
        </div>
      {/if}
    </div>
  {/if}

  {#if docs === null}
    <p role="status">{t("editor:library.loading")}</p>
  {:else if listFailed}
    <p role="alert">{t("editor:library.listFailed")}</p>
  {:else if presentations.length === 0}
    <p>{t("editor:library.empty")}</p>
  {:else if shown.length === 0}
    <p role="status">{t("editor:library.searchNone", { query: query.trim() })}</p>
  {/if}

  <ul class="grid" aria-label={t("editor:library.heading")}>
    {#each shown as { doc, name } (doc.slot)}
      {@const picture = pictureOf(doc.slot)}
      {@const state = fileState(doc)}
      <li class="card" data-slot={doc.slot}>
        <button
          type="button"
          class="open"
          disabled={busy}
          aria-label={t("editor:library.openPresentation", { name })}
          onclick={() => open(doc, name)}
        >
          {#if picture !== null}
            <img src={picture} alt="" width="200" height="125" />
          {:else}
            <span class="placeholder">{t("editor:library.noThumbnail")}</span>
          {/if}
        </button>
        {#if renaming?.slot === doc.slot}
          <div class="rename">
            <input
              type="text"
              aria-label={t("editor:library.renameLabel", { name })}
              bind:value={renaming.value}
              onkeydown={(event) => onRenameKey(event, doc, name)}
            />
            <div class="row">
              <button type="button" onclick={() => saveRename(doc, name)}>
                {t("editor:library.renameSave")}
              </button>
              <button type="button" onclick={() => (renaming = null)}>
                {t("editor:library.renameCancel")}
              </button>
            </div>
          </div>
        {:else}
          <h3 class="name">{name}</h3>
        {/if}
        <p class="muted">{t("editor:library.changed", { when: doc.changedAt })}</p>
        <p class="muted file">{t(state.key, state.values)}</p>
        {#if doc.open}
          <p class="badge">{t("editor:library.openElsewhere")}</p>
        {/if}
        {#if filing?.slot === doc.slot}
          <form
            class="filing"
            onsubmit={(event) => {
              event.preventDefault();
              saveFiling(doc, name);
            }}
          >
            <label>
              <span>{t("editor:library.folder")}</span>
              <input
                type="text"
                data-id="filing-folder"
                list="galatsa-library-folders"
                bind:value={filing.folder}
              />
            </label>
            <label>
              <span>{t("editor:library.tagsLabel")}</span>
              <input type="text" data-id="filing-tags" bind:value={filing.tags} />
            </label>
            <div class="row">
              <button type="submit">{t("editor:library.fileSave")}</button>
              <button type="button" onclick={() => (filing = null)}>
                {t("editor:library.renameCancel")}
              </button>
            </div>
          </form>
        {:else if doc.folder !== "" || doc.tags.length > 0}
          <p class="muted filed">
            {#if doc.folder !== ""}<span class="folder"
                ><Icon path={ICONS["folder"]!} />{doc.folder}</span
              >{/if}
            {#each doc.tags as tag (tag)}<span class="tag">{tag}</span>{/each}
          </p>
        {/if}
        <div class="row" role="group" aria-label={name}>
          <button
            type="button"
            class="small"
            disabled={busy}
            onclick={() => void startRename(doc, name)}
          >
            {t("editor:library.rename")}
          </button>
          <button
            type="button"
            class="small"
            disabled={busy}
            onclick={() => duplicate(doc, name)}
          >
            {t("editor:library.duplicate")}
          </button>
          <button
            type="button"
            class="small"
            data-action="filing"
            disabled={busy}
            onclick={() => startFiling(doc)}
          >
            {t("editor:library.file")}
          </button>
          <button
            type="button"
            class="small"
            data-action="save-template"
            disabled={busy}
            onclick={() => saveAsTemplate(doc, name)}
          >
            {t("editor:library.templateSave")}
          </button>
          <button
            type="button"
            class="small"
            disabled={busy || doc.open}
            title={doc.open ? t("editor:library.deleteOpen", { name }) : undefined}
            onclick={() => (confirming = doc)}
          >
            {t("editor:library.delete")}
          </button>
        </div>
      </li>
    {/each}
  </ul>
  {#if app.examples.length > 0}
    <section aria-labelledby="galatsa-library-examples" class="examples">
      <h2 id="galatsa-library-examples">{t("editor:examples.heading")}</h2>
      <ul class="grid">
        {#each app.examples as example (example.id)}
          <li class="card" data-example={example.id}>
            <div class="open still">
              <img
                src={example.files[i18n.locale].picture}
                alt=""
                width="200"
                height="125"
              />
            </div>
            <h3 class="name">{t(example.title)}</h3>
            <p class="muted">{t(example.about)}</p>
            <div class="row">
              <button
                type="button"
                class="small"
                data-action="open-example"
                disabled={busy}
                aria-label={t("editor:examples.openNamed", { name: t(example.title) })}
                onclick={() => openExample(example)}
              >
                {t("editor:examples.open")}
              </button>
            </div>
          </li>
        {/each}
      </ul>
    </section>
  {/if}
  <datalist id="galatsa-library-folders">
    {#each folders as folder (folder)}
      <option value={folder}></option>
    {/each}
  </datalist>
</main>

{#if confirming !== null}
  {@const doc = confirming}
  {@const name = displayName(doc, t)}
  <Dialog heading={t("editor:library.deleteHeading", { name })}>
    <p>{deleteDetail(doc)}</p>
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="buttons"
      onkeydown={(event) => event.key === "Escape" && (confirming = null)}
    >
      <button type="button" class="danger" onclick={() => remove(doc, name)}>
        {t("editor:library.deleteConfirm")}
      </button>
      <button type="button" {@attach focusOnShow} onclick={() => (confirming = null)}>
        {t("editor:library.deleteCancel")}
      </button>
    </div>
  </Dialog>
{/if}

<style>
  .filters {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    align-items: center;
    margin: 8px 0 12px;
  }
  .filters label,
  .filing label {
    display: flex;
    gap: 6px;
    align-items: center;
    font-size: 13px;
  }
  .filing {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .filing input {
    flex: 1;
    min-width: 0;
  }
  .tags {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .tag,
  .folder {
    display: inline-block;
    padding: 1px 8px;
    margin: 0 4px 2px 0;
    border-radius: 999px;
    font-size: 12px;
    background: var(--galatsa-subtle, #f1f5f9);
    border: 1px solid var(--galatsa-border, #e2e8f0);
  }
  button.tag[aria-pressed="true"] {
    background: #2563eb;
    border-color: #2563eb;
    color: #fff;
  }
  .templates h2 {
    font-size: 16px;
  }
  .examples {
    margin-top: 28px;
  }
  .still {
    cursor: default;
  }
  .galatsa-library {
    position: absolute;
    inset: 0;
    overflow: auto;
    box-sizing: border-box;
    padding: 24px max(16px, 4vw);
    background: #f8fafc;
    pointer-events: auto;
  }
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px 16px;
    margin-bottom: 16px;
  }
  h1 {
    margin: 0;
    font-size: 24px;
  }
  h2 {
    margin: 0 0 6px;
    font-size: 16px;
  }
  h3 {
    margin: 6px 0 2px;
    font-size: 15px;
    overflow-wrap: anywhere;
  }
  .actions,
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .search {
    flex: 1 1 14rem;
    max-width: 24rem;
    font: inherit;
    padding: 5px 8px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
  }
  button {
    font: inherit;
    padding: 5px 12px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #fff;
    color: #1e293b;
    cursor: pointer;
  }
  button:disabled {
    cursor: default;
    opacity: 0.55;
  }
  button.primary {
    background: #2563eb;
    border-color: #2563eb;
    color: #fff;
  }
  button.danger {
    background: #b91c1c;
    border-color: #b91c1c;
    color: #fff;
  }
  button.small {
    padding: 2px 8px;
    font-size: 13px;
  }
  button.link {
    padding: 0;
    border: none;
    background: none;
    color: #1d4ed8;
    text-decoration: underline;
  }
  button:focus-visible,
  .search:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 1px;
  }
  .message,
  .keep {
    max-width: 48rem;
    margin: 0 0 12px;
    padding: 8px 12px;
    background: #fff;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
  }
  .keep p {
    margin: 0 0 8px;
  }
  .recent {
    margin-bottom: 16px;
  }
  .recent ul {
    margin: 0;
    padding: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .recent li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .grid {
    margin: 0;
    padding: 0;
    list-style: none;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(13.5rem, 1fr));
    gap: 16px;
  }
  .card {
    display: flex;
    flex-direction: column;
    padding: 10px;
    background: #fff;
    border: 1px solid #cbd5e1;
    border-radius: 8px;
  }
  .card p {
    margin: 0 0 2px;
  }
  .open {
    display: block;
    padding: 0;
    aspect-ratio: 8 / 5;
    width: 100%;
    overflow: hidden;
    background: #e2e8f0;
  }
  .open img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
  }
  .placeholder {
    display: grid;
    place-items: center;
    height: 100%;
    color: #64748b;
    font-size: 13px;
  }
  .muted {
    color: #475569;
    font-size: 13px;
  }
  .badge {
    align-self: flex-start;
    padding: 1px 8px;
    border-radius: 999px;
    background: #fef3c7;
    color: #78350f;
    font-size: 12px;
  }
  .card > .row {
    margin-top: auto;
    padding-top: 8px;
  }
  .rename input {
    width: 100%;
    box-sizing: border-box;
    margin: 6px 0 4px;
    font: inherit;
    padding: 4px 6px;
  }
</style>
