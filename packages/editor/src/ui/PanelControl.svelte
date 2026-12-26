<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  A control for a value in a custom panel (`PanelProps.Control`, panels.ts): the
  one the properties panel has (FieldControl.svelte), with the presentation's
  palette and the mode, which a panel need not know of.
-->
<script module lang="ts">
  import { getContext, setContext } from "svelte";
  import type { Editor } from "../editor.ts";

  const KEY = Symbol("panel editor");

  /** Says which editor the controls in the panels under this component are of. */
  export function providePanelEditor(editor: Editor): void {
    setContext(KEY, editor);
  }
</script>

<script lang="ts">
  import { SET_PALETTE_COLOR } from "../background.ts";
  import FieldControl from "./FieldControl.svelte";
  import type { PanelControlProps } from "./panels.ts";
  import { editorChanges, translator, Watched } from "./reactive.ts";

  let props: PanelControlProps = $props();

  const editor = getContext<Editor>(KEY);
  const t = translator(editor.i18n);
  // As a text: the palette is a new list each time it is asked for.
  const palette = new Watched(editorChanges(editor), () => editor.palette.join(" "));
  const mode = new Watched(editorChanges(editor), () => editor.mode);
</script>

<FieldControl
  {...props}
  {t}
  palette={palette.current.split(" ") as typeof editor.palette}
  advanced={mode.current === "advanced"}
  onpalette={(index, color) => editor.run(SET_PALETTE_COLOR, { index, color })}
/>
