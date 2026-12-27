<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  Panels over the canvas (`location: "floating"`, panels.ts), which belong to a
  tool: choosing what a map shows (docs/adr/0074-inserting-a-map.md). They
  stand at the middle of its top, clear of the rulers; at its bottom where they
  would cover what is selected and there is more room for them there.
-->
<script lang="ts">
  import type { Editor } from "../editor.ts";
  import Panels from "./Panels.svelte";
  import { overCanvas } from "./over-canvas.ts";
  import { overSide } from "./panels.ts";
  import { editorChanges, Watched } from "./reactive.ts";

  let { editor }: { editor: Editor } = $props();

  let height = $state(0);
  const watched = $derived(
    new Watched(editorChanges(editor), () => overSide(editor, height)),
  );
</script>

<div class="over {watched.current}" {@attach overCanvas} bind:offsetHeight={height}>
  <Panels {editor} column="over" />
</div>

<style>
  .over {
    position: absolute;
    left: calc(
      (100% + var(--galatsa-stage-left, 0px) - var(--galatsa-stage-right, 0px)) / 2
    );
    transform: translateX(-50%);
    box-sizing: border-box;
    width: min(
      42rem,
      calc(100% - var(--galatsa-stage-left, 0px) - var(--galatsa-stage-right, 0px) - 48px)
    );
    pointer-events: auto;
  }
  /* OVER_TOP and OVER_BOTTOM in panels.ts. */
  .top {
    top: calc(var(--galatsa-stage-top, 0px) + 28px);
  }
  /* What drops down from a panel here opens upwards: under it, it would be off the screen. */
  .bottom {
    bottom: 56px;
    --galatsa-drop-top: auto;
    --galatsa-drop-bottom: calc(100% + 4px);
  }
</style>
