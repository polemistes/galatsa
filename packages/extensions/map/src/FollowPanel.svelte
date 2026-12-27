<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  The panel over the canvas while something is drawn point by point on a map
  (docs/adr/0085-following-lines-on-a-map.md): whether it follows the map's lines, and
  what the next click does. The points are the tool's (the pen of the shapes).
-->
<script lang="ts">
  import { onMount } from "svelte";
  import { MAP_COMMANDS } from "./commands.ts";
  import { following, isFollowing, onFollowing } from "./following.ts";
  import { translator, type ViewPanelProps } from "./view-panel.ts";
  import { mapLabel } from "./view.ts";

  let { context, i18n, focusCanvas }: ViewPanelProps = $props();

  const t = $derived(translator(i18n));
  const read = () => ({
    is: following(),
    isOn: isFollowing(context.services.settings),
  });
  let now = $state.raw(read());
  onMount(() => onFollowing(() => (now = read())));

  function toggle(): void {
    context.run(MAP_COMMANDS.followLines);
    // The keys are the tool's again.
    focusCanvas();
  }
</script>

<section class="follow-panel" aria-label={t(mapLabel("follow"))}>
  <label>
    <input type="checkbox" checked={now.isOn} onchange={toggle} />
    {t(mapLabel("follow"))}
  </label>
  <p role="status" data-state={now.isOn ? now.is : "off"}>
    {t(mapLabel(now.isOn ? `follow.${now.is}` : "follow.off"))}
  </p>
</section>

<style>
  .follow-panel {
    box-sizing: border-box;
    width: fit-content;
    max-width: 100%;
    margin: 0 auto;
    padding: 6px 12px;
    background: #fff;
    border: 1px solid #cbd5e1;
    border-radius: 8px;
    box-shadow: 0 4px 16px rgba(15, 23, 42, 0.18);
    text-align: center;
  }
  label {
    display: inline-flex;
    gap: 6px;
    align-items: center;
    color: #1e293b;
    cursor: pointer;
  }
  input {
    width: 16px;
    height: 16px;
    margin: 0;
    accent-color: #2563eb;
  }
  input:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 2px;
  }
  p {
    margin: 2px 0 0;
    font-size: 12px;
    color: #475569;
  }
</style>
