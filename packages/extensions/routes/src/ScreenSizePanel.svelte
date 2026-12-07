<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  How large the selected text is on the screen (docs/adr/0061), under its
  properties: in each slide of the path shown that shows it, as points in
  PowerPoint, for each style in it; and where a style of it is not the size
  the style's other texts have, that size. Writes nothing.
-->
<script lang="ts">
  // Types only: the editor's Svelte binding for custom panels.
  import type { PanelProps } from "@galatsa/editor";
  import { styleShownName } from "@galatsa/extension-text";
  import { watchChoice } from "./state.ts";
  import { screenSizeView } from "./text-sizes-panel.ts";
  import { translator } from "./translate.ts";
  import { untrack } from "svelte";

  let { context, i18n }: PanelProps = $props();

  /** How long the document is still before the sizes are read again, in milliseconds. */
  const SETTLE_MS = 200;

  const t = $derived(translator(i18n));
  const doc = $derived(context.doc);
  const uid = $props.id();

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
    return untrack(() => {
      const ids = context.services.selection.get();
      if (ids.length !== 1) return null;
      return screenSizeView(context, ids[0]!, t, (style) =>
        styleShownName(context, style),
      );
    });
  });
</script>

{#if view !== null}
  <section class="screen" aria-labelledby="{uid}-title">
    <h2 id="{uid}-title">{t("galatsa.routes:screen-size")}</h2>
    {#if view.rows.length === 0}
      <p class="hint">{t("galatsa.routes:screen-size.not-shown")}</p>
    {:else}
      <p class="hint">{t("galatsa.routes:screen-size.intro")}</p>
      <ul>
        {#each view.rows as row (row.entry)}
          <li>
            <span class="slide" title={row.slide}
              >{t("galatsa.routes:screen-size.row", { n: row.number })}</span
            >
            <span class="sizes">
              {#each row.sizes as size (size.style)}
                <span class:differs={size.differs}
                  >{#if row.sizes.length > 1}{size.name}
                  {/if}{t("galatsa.routes:text-sizes.points", {
                    points: size.points,
                  })}</span
                >
              {/each}
            </span>
          </li>
        {/each}
      </ul>
      {#each view.usual as usual (usual.name)}
        <p class="differing">
          {t("galatsa.routes:screen-size.usual", {
            style: usual.name,
            points: usual.points,
          })}
        </p>
      {/each}
    {/if}
  </section>
{/if}

<style>
  .screen {
    display: flex;
    flex-direction: column;
    gap: 6px;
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
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  li {
    display: flex;
    gap: 8px;
    align-items: baseline;
  }
  .slide {
    color: #475569;
    min-width: 5em;
  }
  .sizes {
    display: flex;
    flex-wrap: wrap;
    gap: 0 10px;
    font-variant-numeric: tabular-nums;
  }
  .differs {
    color: #b45309;
    font-weight: 600;
  }
  .differing {
    margin: 0;
    color: #b45309;
  }
</style>
