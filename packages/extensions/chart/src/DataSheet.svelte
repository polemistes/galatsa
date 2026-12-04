<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  The data sheet of the chart selected, in the properties column under its
  properties (docs/adr/0050-charts.md): a row per category, a column per
  series, the series' names over them and the categories' labels before
  them. A field's change is saved when it is left or Enter is pressed, one
  undo step each; Enter goes on to the field under it, Escape puts the value
  back. Cells copied in a spreadsheet and pasted into a field go in from
  there, and the chart grows to take them. "Add category" and "Add series"
  add one at the end, the buttons with a cross delete one, Alt with an arrow
  key moves the category or series of the field, and "Take values from a
  CSV file" puts a file's numbers in place of the chart's.
-->
<script lang="ts">
  import type { ElementId } from "@galatsa/core";
  import {
    decodeText,
    parseDelimited,
    pastedTable,
    tabularStrings,
  } from "@galatsa/extension-table/tabular";
  import { CHART_COMMANDS } from "./commands.ts";
  import { editableChart, modelOf } from "./data.ts";
  import { MAX_VALUES } from "./sheet.ts";
  import {
    fieldChange,
    runSheetCommand,
    sheetRows,
    translator,
    type SheetProps,
  } from "./sheet-panel.ts";
  import { chartLabel } from "./view.ts";

  let { context, i18n, focusCanvas }: SheetProps = $props();

  const t = $derived(translator(i18n));
  const doc = $derived(context.doc);

  // Read again on every change of the document.
  let version = $state(0);
  $effect(() => {
    const watched = doc;
    const bump = (): void => {
      version++;
    };
    watched.on("update", bump);
    return () => watched.off("update", bump);
  });

  const chart = $derived.by(() => {
    void version;
    const ids = context.services.selection.get();
    const id = ids.length === 1 ? ids[0] : undefined;
    if (id === undefined || !editableChart(context, id)) return null;
    const model = modelOf(context, id);
    return { id: id as ElementId, model, rows: sheetRows(model) };
  });

  let fileInput: HTMLInputElement | undefined = $state();
  let table: HTMLTableElement | undefined = $state();

  function run(command: string, args: unknown): boolean {
    return runSheetCommand(context, i18n, command, args);
  }

  /** The field at a row and column of the sheet. */
  function fieldAt(row: number, col: number): HTMLInputElement | null {
    return (
      table?.querySelector<HTMLInputElement>(
        `input[data-row="${row}"][data-col="${col}"]`,
      ) ?? null
    );
  }

  function place(input: HTMLInputElement): { row: number; col: number } {
    return { row: Number(input.dataset["row"]), col: Number(input.dataset["col"]) };
  }

  /** What a field shows for the chart as it is. */
  function shown(row: number, col: number): string {
    const c = chart;
    if (c === null) return "";
    if (row === 0) return c.model.series[col - 1]?.name ?? "";
    const r = c.rows[row - 1];
    if (r === undefined) return "";
    return col === 0 ? r.label : (r.values[col - 1] ?? "");
  }

  /** Saves a field's text; puts the value back where it is not a number. */
  function commit(input: HTMLInputElement): void {
    const c = chart;
    if (c === null) return;
    const { row, col } = place(input);
    const change = fieldChange(c.model, c.id, row, col, input.value);
    if (change === null) return;
    if (change === "invalid") {
      context.services.notices.show(chartLabel("not-number"), { text: input.value });
      input.value = shown(row, col);
      return;
    }
    if (!run(change.command, change.args)) input.value = shown(row, col);
  }

  function onKey(event: KeyboardEvent): void {
    const input = event.currentTarget as HTMLInputElement;
    const c = chart;
    if (c === null) return;
    const { row, col } = place(input);
    if (event.key === "Enter") {
      event.preventDefault();
      commit(input);
      fieldAt(row + 1, col)?.focus();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      input.value = shown(row, col);
      focusCanvas();
      return;
    }
    // Alt and an arrow key: the category (up, down) or the series (left, right) moves.
    if (!event.altKey || event.ctrlKey || event.metaKey) return;
    const step =
      event.key === "ArrowUp"
        ? -1
        : event.key === "ArrowDown"
          ? 1
          : event.key === "ArrowLeft"
            ? -1
            : event.key === "ArrowRight"
              ? 1
              : 0;
    if (step === 0) return;
    const vertical = event.key === "ArrowUp" || event.key === "ArrowDown";
    if (vertical && row > 0) {
      const cat = c.model.categories[row - 1]!;
      const to = row - 1 + step;
      if (to < 0 || to >= c.model.categories.length) return;
      event.preventDefault();
      commit(input);
      if (run(CHART_COMMANDS.moveCategory, { id: c.id, category: cat.id, to }))
        queueMicrotask(() => fieldAt(to + 1, col)?.focus());
    } else if (!vertical && col > 0) {
      const s = c.model.series[col - 1]!;
      const to = col - 1 + step;
      if (to < 0 || to >= c.model.series.length) return;
      event.preventDefault();
      commit(input);
      if (run(CHART_COMMANDS.moveSeries, { id: c.id, series: s.id, to }))
        queueMicrotask(() => fieldAt(row, to + 1)?.focus());
    }
  }

  /** Cells copied in a spreadsheet go in from the field; one value is pasted as text. */
  function onPaste(event: ClipboardEvent): void {
    const c = chart;
    const data = event.clipboardData;
    if (c === null || data === null) return;
    const text = data.getData("text/plain");
    const html = data.getData("text/html");
    const read = pastedTable(
      { text: text === "" ? null : text, html: html === "" ? null : html },
      { maxCells: MAX_VALUES * 2 },
    );
    if (read === null) return;
    const cells = tabularStrings(read);
    if (cells.length <= 1 && (cells[0]?.length ?? 0) <= 1) return;
    event.preventDefault();
    const { row, col } = place(event.currentTarget as HTMLInputElement);
    run(CHART_COMMANDS.paste, { id: c.id, row, col, cells });
  }

  async function readFile(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    const c = chart;
    if (file === undefined || c === null) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const tab =
      /\.(tsv|tab)$/i.test(file.name) || file.type === "text/tab-separated-values";
    const read = parseDelimited(decodeText(bytes), {
      maxCells: MAX_VALUES * 2,
      ...(tab ? { delimiter: "\t" } : {}),
    });
    run(CHART_COMMANDS.replace, { id: c.id, cells: tabularStrings(read) });
    focusCanvas();
  }

  function button(command: string, args: unknown): void {
    run(command, args);
  }
</script>

{#if chart !== null}
  {@const c = chart}
  <section class="sheet" aria-label={t("galatsa.chart:sheet")}>
    <h2>{t("galatsa.chart:sheet")}</h2>
    <div class="scroll">
      <table bind:this={table}>
        <thead>
          <tr>
            <th scope="col" class="corner">{t("galatsa.chart:sheet.categories")}</th>
            {#each c.model.series as s, j (s.id)}
              <th scope="col">
                <div class="head">
                  <input
                    data-row="0"
                    data-col={j + 1}
                    value={s.name}
                    aria-label={t("galatsa.chart:set-name")}
                    onchange={(e) => commit(e.currentTarget)}
                    onkeydown={onKey}
                    onpaste={onPaste}
                  />
                  <button
                    class="icon"
                    title={t("galatsa.chart:remove-series")}
                    aria-label={t("galatsa.chart:remove-series")}
                    onclick={() =>
                      button(CHART_COMMANDS.removeSeries, { id: c.id, series: s.id })}
                    >×</button
                  >
                </div>
              </th>
            {/each}
          </tr>
        </thead>
        <tbody>
          {#each c.rows as r, i (r.id)}
            <tr>
              <th scope="row">
                <div class="head">
                  <input
                    data-row={i + 1}
                    data-col="0"
                    value={r.label}
                    aria-label={t("galatsa.chart:set-label")}
                    onchange={(e) => commit(e.currentTarget)}
                    onkeydown={onKey}
                    onpaste={onPaste}
                  />
                  <button
                    class="icon"
                    title={t("galatsa.chart:remove-category")}
                    aria-label={t("galatsa.chart:remove-category")}
                    onclick={() =>
                      button(CHART_COMMANDS.removeCategory, { id: c.id, category: r.id })}
                    >×</button
                  >
                </div>
              </th>
              {#each r.values as v, j (c.model.series[j]!.id)}
                <td>
                  <input
                    class="value"
                    inputmode="decimal"
                    data-row={i + 1}
                    data-col={j + 1}
                    value={v}
                    aria-label={t("galatsa.chart:sheet.value", {
                      series: c.model.series[j]!.name,
                      category: r.label,
                    })}
                    onchange={(e) => commit(e.currentTarget)}
                    onkeydown={onKey}
                    onpaste={onPaste}
                  />
                </td>
              {/each}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    <div class="row">
      <button onclick={() => button(CHART_COMMANDS.addCategory, { id: c.id })}
        >{t("galatsa.chart:add-category")}</button
      >
      <button onclick={() => button(CHART_COMMANDS.addSeries, { id: c.id })}
        >{t("galatsa.chart:add-series")}</button
      >
      <button onclick={() => fileInput?.click()}>{t("galatsa.chart:replace")}</button>
      <input
        bind:this={fileInput}
        class="file"
        type="file"
        accept=".csv,.tsv,.tab,text/csv,text/tab-separated-values"
        tabindex="-1"
        aria-hidden="true"
        onchange={readFile}
      />
    </div>
  </section>
{/if}

<style>
  .sheet {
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
  .scroll {
    overflow: auto;
    max-height: 50vh;
    border: 1px solid #e2e8f0;
    border-radius: 4px;
  }
  table {
    border-collapse: collapse;
  }
  th,
  td {
    padding: 0;
    border: 1px solid #e2e8f0;
    font-weight: normal;
  }
  th.corner {
    padding: 2px 6px;
    color: #64748b;
    text-align: start;
  }
  thead th,
  tbody th {
    background: #f8fafc;
  }
  .head {
    display: flex;
    align-items: center;
  }
  input {
    font: inherit;
    width: 5.5em;
    padding: 3px 4px;
    border: none;
    background: transparent;
    color: inherit;
    box-sizing: border-box;
  }
  /* A series' column as wide as its name's field and its cross. */
  thead input {
    width: 4em;
  }
  input.value {
    text-align: end;
    width: 100%;
    min-width: 4em;
  }
  input:focus {
    outline: 2px solid #2563eb;
    outline-offset: -2px;
    background: #fff;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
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
  button:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 1px;
  }
  button.icon {
    padding: 0 5px;
    border: none;
    background: transparent;
    color: #64748b;
  }
  .file {
    display: none;
  }
</style>
