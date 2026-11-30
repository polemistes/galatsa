<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  The controls at the lower right corner of the canvas: the switch between
  the two ways of navigating with the wheel (the user's setting
  "Navigation", user-settings.ts), and zoom out, zoom in and show everything
  (the navigation commands, navigation.ts). Every button has a tooltip, with
  its shortcut where it has one, and is reached with the keyboard. A click
  gives the canvas the keyboard back.
-->
<script lang="ts">
  import type { ContributionId } from "@galatsa/extension-api";
  import type { Navigation } from "@galatsa/player";
  import type { Editor } from "../editor.ts";
  import { NAVIGATION } from "../navigation.ts";
  import { NAVIGATION_SETTING, type UserSettings } from "../user-settings.ts";
  import Icon from "./Icon.svelte";
  import { ICONS } from "./icons.ts";
  import { translator, Watched, type Store } from "./reactive.ts";
  import { shortcutText } from "./toolbar.ts";

  let {
    editor,
    settings,
    width = $bindable(0),
  }: {
    editor: Editor;
    settings: UserSettings;
    /** The controls' width, for what shares the canvas's lower edge with them. */
    width?: number;
  } = $props();

  const t = $derived(translator(editor.i18n));
  const navigation = $derived(
    new Watched(settings, () => settings.get(NAVIGATION_SETTING)),
  );
  // The shortcuts follow the mode, and "show everything" whether there is
  // anything to show: worked out again when the mode or the document
  // changes, not with every move of the camera.
  // The editor is held here, not read from the props again: they are gone
  // when the subscription ends as the editor is closed.
  function modeAndDocument(of: Editor): Store {
    return {
      subscribe(listener) {
        const stop = of.subscribe((change) => {
          if (change === "mode") listener();
        });
        of.doc.on("update", listener);
        return () => {
          stop();
          of.doc.off("update", listener);
        };
      },
    };
  }
  const changes = $derived.by(() => {
    const of = editor;
    return new Watched(modeAndDocument(of), () => ({
      keymap: of.keymap(),
      canViewAll: of.isEnabled(NAVIGATION.viewAll),
    }));
  });

  const CHOICES: readonly { readonly id: Navigation; readonly icon: string }[] = [
    { id: "mouse", icon: "mouse" },
    { id: "trackpad", icon: "trackpad" },
  ];

  const BUTTONS: readonly {
    readonly command: ContributionId;
    readonly label: string;
    readonly icon: string;
  }[] = [
    { command: NAVIGATION.zoomOut, label: "editor:nav.zoomOut", icon: "zoom-out" },
    { command: NAVIGATION.zoomIn, label: "editor:nav.zoomIn", icon: "zoom-in" },
    { command: NAVIGATION.viewAll, label: "editor:nav.viewAll", icon: "view-all" },
  ];

  /** The label, with the command's shortcut where it has one. */
  function tooltip(command: ContributionId, label: string): string {
    for (const [shortcut, target] of changes.current.keymap) {
      if (target.id !== command) continue;
      return t("editor:toolbar.tooltip", {
        label: t(label),
        shortcut: shortcutText(shortcut, editor.platform, (key) => t(key)),
      });
    }
    return t(label);
  }

  /**
   * After a click with the mouse the canvas has the keyboard again, as after
   * the toolbar's buttons, so the tools' keys and Space work at once. A
   * button pressed with the keyboard (Enter or Space: a click without a
   * pointer, `detail` 0) keeps the focus, so it can be pressed again.
   */
  let bar: HTMLDivElement | undefined = $state();

  // The controls lie on the canvas: the wheel over them does what it does
  // over the canvas (and Ctrl with it never zooms the page). The event is
  // passed to the canvas, whose handler reads where the pointer is.
  $effect(() => {
    const node = bar;
    if (node === undefined) return;
    const wheel = (event: WheelEvent): void => {
      event.preventDefault();
      const canvas = node.ownerDocument.querySelector(".galatsa-canvas");
      canvas?.dispatchEvent(new WheelEvent("wheel", event));
    };
    node.addEventListener("wheel", wheel, { passive: false });
    return () => node.removeEventListener("wheel", wheel);
  });

  function pressed(event: MouseEvent): void {
    if (event.detail > 0) editor.focusCanvas();
  }

  function enabled(command: ContributionId): boolean {
    return command !== NAVIGATION.viewAll || changes.current.canViewAll;
  }
</script>

<div
  class="galatsa-zoom"
  role="toolbar"
  aria-label={t("editor:zoom.label")}
  bind:this={bar}
  bind:offsetWidth={width}
>
  <div class="group" role="group" aria-label={t("editor:settings.navigation")}>
    {#each CHOICES as choice (choice.id)}
      {@const name = t(`editor:settings.navigation.${choice.id}`)}
      <button
        type="button"
        data-navigation={choice.id}
        title={t("editor:zoom.navigation", { choice: name })}
        aria-label={name}
        aria-pressed={navigation.current === choice.id}
        onclick={(event) => {
          settings.set(NAVIGATION_SETTING, choice.id);
          pressed(event);
        }}
      >
        <Icon path={ICONS[choice.icon]!} />
      </button>
    {/each}
  </div>
  <div class="group">
    {#each BUTTONS as button (button.command)}
      <button
        type="button"
        data-id={button.command}
        title={tooltip(button.command, button.label)}
        aria-label={t(button.label)}
        disabled={!enabled(button.command)}
        onclick={(event) => {
          editor.run(button.command);
          pressed(event);
        }}
      >
        <Icon path={ICONS[button.icon]!} />
      </button>
    {/each}
  </div>
</div>

<style>
  .galatsa-zoom {
    position: absolute;
    right: calc(var(--galatsa-stage-right, 0px) + 8px);
    bottom: 8px;
    display: flex;
    gap: 4px;
    padding: 4px;
    background: #f8fafc;
    border: 1px solid #cbd5e1;
    border-radius: 8px;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12);
    pointer-events: auto;
  }
  .group {
    display: flex;
    gap: 2px;
  }
  .group + .group {
    padding-inline-start: 4px;
    border-inline-start: 1px solid #e2e8f0;
  }
  button {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    padding: 0;
    border: 1px solid transparent;
    border-radius: 6px;
    background: none;
    color: #1e293b;
    cursor: pointer;
  }
  button:hover:not([disabled]) {
    background: #f1f5f9;
  }
  button:focus-visible {
    outline: 2px solid #2563eb;
    outline-offset: 1px;
  }
  button[aria-pressed="true"] {
    background: #dbeafe;
    border-color: #93c5fd;
    color: #1d4ed8;
  }
  button[disabled] {
    color: #94a3b8;
    cursor: default;
  }
</style>
