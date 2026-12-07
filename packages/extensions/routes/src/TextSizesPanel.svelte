<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  The panel "Text sizes" (docs/adr/0061), in the properties column while it
  is open: for the path shown, each text style, the size its texts usually
  get on the screen (as points in PowerPoint), and each slide that shows a
  text of it with the size there; the texts not of the usual size are
  marked. A row goes to its slide and selects the text. "Make equal" gives
  the marked ones the usual size, as one undo step. Opening it writes
  nothing.
-->
<script lang="ts">
  // Types only: the editor's Svelte binding for custom panels.
  import type { PanelProps } from "@galatsa/editor";
  import { styleShownName } from "@galatsa/extension-text";
  import { ROUTES } from "./commands.ts";
  import { keepFocus, runCommand } from "./run-command.ts";
  import { watchChoice } from "./state.ts";
  import { textSizesView } from "./text-sizes-panel.ts";
  import { translator } from "./translate.ts";
  import { untrack } from "svelte";

  let { context, i18n, focusCanvas }: PanelProps = $props();

  /** How long the document is still before the sizes are read again, in milliseconds. */
  const SETTLE_MS = 200;

  const t = $derived(translator(i18n));
  const doc = $derived(context.doc);
  const uid = $props.id();

  // Read again on every change of the document or of the path shown.
  let version = $state(0);
  $effect(() => {
    const watched = doc;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const bump = (): void => {
      clearTimeout(timer);
      version++;
    };
    // Not with every key typed into a text: once the document has settled.
    const later = (): void => {
      clearTimeout(timer);
      timer = setTimeout(bump, SETTLE_MS);
    };
    watched.on("update", later);
    const stop = watchChoice(watched, bump);
    return () => {
      clearTimeout(timer);
      watched.off("update", later);
      stop();
    };
  });

  // A new selection is read at once (the context is new with every change).
  let selected = "";
  $effect(() => {
    const ids = context.services.selection.get().join("\n");
    if (ids === selected) return;
    selected = ids;
    untrack(() => version++);
  });

  // Read when the version changes, not with every new context.
  const view = $derived.by(() => {
    void version;
    return untrack(() =>
      textSizesView(context, t, (style) => styleShownName(context, style)),
    );
  });

  function equalize(): void {
    runCommand(context, i18n, ROUTES.equalizeTextSizes);
    focusCanvas();
  }

  function show(stop: string, id: string): void {
    context.services.selection.set([id]);
    runCommand(context, i18n, ROUTES.goToStop, { stop });
    focusCanvas();
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section class="sizes" aria-labelledby="{uid}-title" onmousedown={keepFocus}>
  <h2 id="{uid}-title">{t("galatsa.routes:text-sizes")}</h2>
  {#if view.route === null}
    <p class="hint">{t("galatsa.routes:text-sizes.no-route")}</p>
  {:else if view.groups.length === 0}
    <p class="hint">{t("galatsa.routes:text-sizes.none")}</p>
  {:else}
    <p class="hint">{t("galatsa.routes:text-sizes.intro")}</p>
    {#each view.groups as group (group.style)}
      <details class="group" open={group.differing > 0}>
        <summary>
          <span class="style">{group.name}</span>
          <span class="usual"
            >{t("galatsa.routes:text-sizes.usual", { points: group.usual })}</span
          >
          {#if group.differing > 0}
            <span class="differing"
              >{t("galatsa.routes:text-sizes.differing", {
                count: group.differing,
              })}</span
            >
          {:else}
            <span class="same">{t("galatsa.routes:text-sizes.all-same")}</span>
          {/if}
        </summary>
        <ul>
          {#each group.rows as row (`${row.entry}\n${row.id}`)}
            <li class:differs={row.differs} class:smaller={!row.largest}>
              <button
                type="button"
                class="row"
                title={t("galatsa.routes:text-sizes.show", { n: row.number })}
                onclick={() => show(row.stop, row.id)}
              >
                <span class="number">{row.number}</span>
                <span class="name">{row.text || row.slide}</span>
                <span
                  class="points"
                  title={row.differs
                    ? t("galatsa.routes:text-sizes.differs")
                    : row.largest
                      ? undefined
                      : t("galatsa.routes:text-sizes.smaller")}
                  >{#if row.differs}<span class="mark" aria-hidden="true">≠</span>{/if}{t(
                    "galatsa.routes:text-sizes.points",
                    { points: row.points },
                  )}</span
                >
                {#if row.differs}
                  <span class="sr">{t("galatsa.routes:text-sizes.differs")}</span>
                {/if}
              </button>
            </li>
          {/each}
        </ul>
      </details>
    {/each}
    <div class="actions">
      <button type="button" disabled={view.changes === 0} onclick={equalize}
        >{t("galatsa.routes:equalize-text-sizes")}</button
      >
    </div>
    {#if view.left > 0}
      <p class="hint">{t("galatsa.routes:text-sizes.left", { count: view.left })}</p>
    {/if}
  {/if}
</section>

<style>
  .sizes {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px 12px;
    border-top: 1px solid #e2e8f0;
    font-size: 13px;
  }
  h2 {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
  }
  .hint {
    margin: 0;
    color: #64748b;
  }
  summary {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 2px 8px;
    cursor: pointer;
  }
  .style {
    font-weight: 600;
  }
  .usual,
  .same {
    color: #475569;
  }
  .differing {
    color: #b45309;
  }
  ul {
    list-style: none;
    margin: 4px 0 0;
    padding: 0;
    display: flex;
    flex-direction: column;
  }
  button {
    font: inherit;
    padding: 3px 8px;
    border: 1px solid #cbd5e1;
    border-radius: 4px;
    background: #f8fafc;
    color: inherit;
    cursor: pointer;
  }
  button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  button:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 1px;
  }
  button.row {
    display: flex;
    align-items: baseline;
    gap: 6px;
    width: 100%;
    padding: 2px 4px;
    border: none;
    background: transparent;
    text-align: start;
  }
  button.row:hover {
    background: #f1f5f9;
  }
  .number {
    color: #7c3aed;
    min-width: 1.5em;
    text-align: end;
  }
  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .points {
    font-variant-numeric: tabular-nums;
  }
  .smaller .name,
  .smaller .points {
    color: #94a3b8;
  }
  .differs .points {
    color: #b45309;
    font-weight: 600;
  }
  .mark {
    margin-inline-end: 4px;
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .actions {
    display: flex;
    gap: 6px;
  }
</style>
