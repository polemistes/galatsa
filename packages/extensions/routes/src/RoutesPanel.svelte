<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<!--
  The path panel (docs/adr/0018), in the column at the start of the line.
  At the top: the path shown, with a list to choose another, its name, "New
  path" and "Delete path". Under it: the slides of the path in order, as
  numbered thumbnails as wide as the panel, with their names. A click chooses
  a slide and flies there; a drag up or down moves it, with a line where it
  lands; the cross by the pointer takes it out of the path (the slide stays).
  With the keyboard: the arrows go between the slides, Alt and an arrow moves
  one, Delete takes it out. Under a slide, indented: the elements it shows one
  at a time (docs/adr/0024), in order; a drag or Alt and an arrow moves one, the
  cross or Delete shows it with the slide again, a click selects it on the
  canvas. At the bottom: a slide from the visible area,
  slides from selected frames, the screen format, and the slides that are
  not in the path, folded. The chosen slide's properties are in the
  properties column (StopPanel.svelte). Every change runs a command, one
  undo step each.
-->
<script lang="ts">
  import type { ElementId, RouteEntryId, StopId } from "@galatsa/core";
  // Types only: the editor's Svelte binding for custom panels.
  import type { PanelProps } from "@galatsa/editor";
  import { tick, untrack } from "svelte";
  import {
    NEW_FRAMES_AS_SLIDES_SETTING,
    PATH_TOOL,
    ROUTES,
    ROUTES_PANEL,
    TEXT_SIZES_PANEL,
    routesCommandEnabled,
  } from "./commands.ts";
  import DraftField from "./DraftField.svelte";
  import {
    aspectOf,
    SCREEN_FORMATS,
    screenFormatOf,
    type ScreenFormat,
  } from "./format.ts";
  import { entryOrder, liveRoutes, readRoutes, type StopsAndRoutes } from "./model.ts";
  import {
    dropTarget,
    gapAt,
    slidesOf,
    slidesOutside,
    slideThumbnail,
    type BuildItem,
    type SlideItem,
  } from "./panel-model.ts";
  import { keepFocus, runCommand } from "./run-command.ts";
  import { choose, currentChoice, watchChoice } from "./state.ts";
  import Thumbnail from "./Thumbnail.svelte";
  import { translator } from "./translate.ts";

  let { context, i18n, focusCanvas }: PanelProps = $props();

  const t = $derived(translator(i18n));
  const doc = $derived(context.doc);
  const uid = $props.id();
  // The services are the editor's, the same in every context it passes.
  const services = untrack(() => context.services);

  // Read again on every change of the document or of the choice.
  let version = $state(0);
  $effect(() => {
    const watched = doc;
    const bump = (): void => {
      version++;
    };
    watched.on("update", bump);
    const stop = watchChoice(watched, () => {
      bump();
      // The route line shows the chosen route and step.
      services.overlays.invalidate();
    });
    return () => {
      watched.off("update", bump);
      stop();
    };
  });

  /**
   * The stops and routes for the thumbnails, read once per change of the
   * document (each thumbnail reads them when it is drawn).
   */
  let cached: { version: number; sr: StopsAndRoutes } | null = null;
  function current(): StopsAndRoutes {
    const now = untrack(() => version);
    if (cached === null || cached.version !== now)
      cached = { version: now, sr: readRoutes(doc) };
    return cached.sr;
  }

  const model = $derived.by(() => {
    void version;
    const sr = readRoutes(doc);
    const choice = currentChoice(doc, sr);
    const routes = liveRoutes(sr).map((id, i) => ({
      id,
      label: sr.routes[id]!.name || t("galatsa.routes:route.untitled", { n: i + 1 }),
      name: sr.routes[id]!.name,
    }));
    // An element without a name or a text is called by what it is.
    const typeLabel = (type: string): string | undefined => {
      const label = context.extensions.elementType(type)?.view.label;
      return label === undefined ? undefined : i18n.t(label);
    };
    const slides = slidesOf(doc, sr, choice.route, t, typeLabel);
    const chosenIndex = slides.findIndex((slide) => slide.entry === choice.entry);
    const format = screenFormatOf(doc);
    return {
      route: choice.route,
      routeName: routes.find((r) => r.id === choice.route)?.name ?? "",
      routes,
      slides,
      chosenIndex,
      outside: slidesOutside(doc, sr, choice.route, t),
      format,
      aspect: aspectOf(format),
    };
  });

  /** Whether a command would run now with these arguments (to grey out a button). */
  function can(id: string, args?: unknown): boolean {
    void version;
    void context;
    return routesCommandEnabled(context, id, args);
  }

  function run(id: string, args?: unknown): void {
    runCommand(context, i18n, id, args);
  }

  /**
   * After an action with a button or a list (not typing in a text field),
   * the canvas gets the keyboard back, so undo and its other keys work at
   * once (docs/adr/0013).
   */
  function act(action: () => void): () => void {
    return () => {
      action();
      focusCanvas();
    };
  }

  /** Chooses a slide and flies there. */
  function goTo(slide: SlideItem): void {
    if (model.route === null) return;
    choose(doc, { route: model.route, entry: slide.entry });
    if (can(ROUTES.goToStop, { stop: slide.stop }))
      run(ROUTES.goToStop, { stop: slide.stop });
  }

  function addOutside(stop: StopId): void {
    run(ROUTES.addVisit, model.route === null ? { stop } : { stop, route: model.route });
  }

  // -------------------------------------------------------------------------
  // Editing the path on the canvas (docs/adr/0020)
  // -------------------------------------------------------------------------

  /** Whether the path is being edited on the canvas (the path tool is the current one). */
  const editing = $derived.by(() => {
    void context;
    return services.tools.current() === PATH_TOOL;
  });

  /** "New frames become slides", the user's setting; read again after it is set here. */
  let settingVersion = $state(0);
  const newFrames = $derived.by(() => {
    void context;
    void settingVersion;
    return services.settings.get(NEW_FRAMES_AS_SLIDES_SETTING) === true;
  });

  // -------------------------------------------------------------------------
  // The less used choices, behind a button at the foot (so that the list keeps its room)
  // -------------------------------------------------------------------------

  let moreOpen = $state(false);
  let moreButton = $state<HTMLButtonElement | null>(null);
  let moreBox = $state<HTMLElement | null>(null);

  /** An action in the box of choices: done, the box closes. */
  function more(action: () => void): void {
    action();
    moreOpen = false;
  }

  /**
   * Escape, wherever the keyboard is, closes the box first (and nothing
   * else); from inside it, the keyboard goes back to its button.
   */
  function moreKey(event: KeyboardEvent): void {
    if (!moreOpen || event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    const inside = moreBox?.contains(document.activeElement) === true;
    moreOpen = false;
    if (inside) moreButton?.focus();
  }

  function windowKey(event: KeyboardEvent): void {
    dragKey(event);
    buildDragKey(event);
    moreKey(event);
  }

  /** A press outside the box and its button closes it. */
  function outsideMore(event: PointerEvent): void {
    if (!moreOpen) return;
    const target = event.target as Node | null;
    if (target !== null && (moreBox?.contains(target) || moreButton?.contains(target)))
      return;
    moreOpen = false;
  }

  /** Where a slide put last goes: after the last slide of the path shown. */
  function lastPlace(): { route?: string; after?: string } {
    const route = model.route;
    if (route === null) return {};
    const last = entryOrder(readRoutes(doc), route).at(-1);
    return { route, ...(last !== undefined ? { after: last } : {}) };
  }

  // -------------------------------------------------------------------------
  // The list: the keyboard
  // -------------------------------------------------------------------------

  let list = $state<HTMLElement | null>(null);
  /** The slide that takes the list's place in the Tab order. */
  let focusEntry = $state<RouteEntryId | null>(null);
  const tabIndex = $derived.by(() => {
    const at = model.slides.findIndex((slide) => slide.entry === focusEntry);
    if (at >= 0) return at;
    return model.chosenIndex >= 0 ? model.chosenIndex : 0;
  });

  async function focusSlide(entry: RouteEntryId | undefined): Promise<void> {
    if (entry === undefined) return;
    focusEntry = entry;
    await tick();
    list
      ?.querySelector<HTMLElement>(`li[data-entry="${CSS.escape(entry)}"] button.slide`)
      ?.focus();
  }

  /** The rows the arrow keys go between: each slide, then the elements it shows one at a time. */
  const rows = $derived(
    model.slides.flatMap((slide) => [
      { entry: slide.entry, element: null as ElementId | null },
      ...slide.builds.map((build) => ({
        entry: slide.entry,
        element: build.element as ElementId | null,
      })),
    ]),
  );

  async function focusBuild(entry: RouteEntryId, element: ElementId): Promise<void> {
    await tick();
    list
      ?.querySelector<HTMLElement>(
        `li[data-entry="${CSS.escape(entry)}"] li[data-element="${CSS.escape(element)}"] button.build`,
      )
      ?.focus();
  }

  /** Moves the keyboard `by` rows from a row (a slide, or one of its elements). */
  function focusRow(entry: RouteEntryId, element: ElementId | null, by: number): void {
    const at = rows.findIndex((row) => row.entry === entry && row.element === element);
    const to = rows[Math.min(rows.length - 1, Math.max(0, at + by))];
    if (at < 0 || to === undefined) return;
    if (to.element === null) void focusSlide(to.entry);
    else void focusBuild(to.entry, to.element);
  }

  /** The keys of an element a slide shows by itself: as a slide's, within the slide's list. */
  function buildKey(
    event: KeyboardEvent,
    slide: SlideItem,
    index: number,
    build: BuildItem,
  ): void {
    const plain = !event.ctrlKey && !event.metaKey && !event.shiftKey;
    const mod = (event.ctrlKey || event.metaKey) && !event.altKey;
    const key = event.key.toLowerCase();
    const again = (): void => void focusBuild(slide.entry, build.element);
    let handled = true;
    if (mod && key === "z") {
      context.run(event.shiftKey ? REDO : UNDO);
      again();
    } else if (mod && !event.shiftKey && key === "y") {
      context.run(REDO);
      again();
    } else if (plain && !event.altKey && event.key === "Escape") focusCanvas();
    else if (
      plain &&
      event.altKey &&
      (event.key === "ArrowUp" || event.key === "ArrowDown")
    ) {
      // Moving keeps the keyboard on the element, so it can be moved again.
      const to = index + (event.key === "ArrowUp" ? -1 : 1);
      if (to >= 0 && to < slide.builds.length)
        run(ROUTES.moveBuild, { stop: slide.stop, element: build.element, index: to });
      again();
    } else if (plain && !event.altKey && event.key === "ArrowUp")
      focusRow(slide.entry, build.element, -1);
    else if (plain && !event.altKey && event.key === "ArrowDown")
      focusRow(slide.entry, build.element, 1);
    else if (plain && !event.altKey && event.key === "Home")
      void focusSlide(model.slides[0]?.entry);
    else if (plain && !event.altKey && event.key === "End")
      void focusSlide(model.slides[model.slides.length - 1]?.entry);
    else if (
      plain &&
      !event.altKey &&
      (event.key === "Delete" || event.key === "Backspace")
    ) {
      // The canvas gets the keyboard, so Ctrl+Z takes the element back at once.
      run(ROUTES.removeBuild, { stop: slide.stop, element: build.element });
      focusEntry = slide.entry;
      focusCanvas();
    } else handled = false;
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  /** A click on an element in a slide's list chooses the slide and selects the element on the canvas. */
  function clickBuild(slide: SlideItem, build: BuildItem): void {
    if (dragged) return;
    if (model.route !== null) choose(doc, { route: model.route, entry: slide.entry });
    services.selection.set([build.element]);
    focusCanvas();
  }

  function slideKey(event: KeyboardEvent, index: number, slide: SlideItem): void {
    const slides = model.slides;
    const route = model.route;
    if (route === null) return;
    const plain = !event.ctrlKey && !event.metaKey && !event.shiftKey;
    const mod = (event.ctrlKey || event.metaKey) && !event.altKey;
    const key = event.key.toLowerCase();
    let handled = true;
    if (mod && key === "z") {
      // Undo and redo work here too, after a slide was moved with the keyboard.
      context.run(event.shiftKey ? REDO : UNDO);
      void focusSlide(slide.entry);
    } else if (mod && !event.shiftKey && key === "y") {
      context.run(REDO);
      void focusSlide(slide.entry);
    } else if (plain && !event.altKey && event.key === "Escape") focusCanvas();
    else if (
      plain &&
      event.altKey &&
      (event.key === "ArrowUp" || event.key === "ArrowDown")
    ) {
      // Moving keeps the keyboard on the slide, so it can be moved again.
      const to = index + (event.key === "ArrowUp" ? -1 : 1);
      if (to >= 0 && to < slides.length)
        run(ROUTES.moveVisit, { route, entry: slide.entry, index: to });
      void focusSlide(slide.entry);
    } else if (plain && !event.altKey && event.key === "ArrowUp")
      focusRow(slide.entry, null, -1);
    else if (plain && !event.altKey && event.key === "ArrowDown")
      focusRow(slide.entry, null, 1);
    else if (plain && !event.altKey && event.key === "Home")
      void focusSlide(slides[0]?.entry);
    else if (plain && !event.altKey && event.key === "End")
      void focusSlide(slides[slides.length - 1]?.entry);
    else if (
      plain &&
      !event.altKey &&
      (event.key === "Delete" || event.key === "Backspace")
    ) {
      // The next slide takes the list's place in the Tab order; the canvas
      // gets the keyboard, so Ctrl+Z takes the slide back at once.
      const next = slides[index + 1] ?? slides[index - 1];
      run(ROUTES.removeVisit, { route, entry: slide.entry });
      if (next !== undefined) focusEntry = next.entry;
      focusCanvas();
    } else handled = false;
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  // -------------------------------------------------------------------------
  // The list: dragging a slide to another place
  // -------------------------------------------------------------------------

  /** The basics' undo and redo (docs/adr/0005, section 12.1). */
  const UNDO = "galatsa.basics/undo";
  const REDO = "galatsa.basics/redo";

  /** Pixels a press must move before it is a drag. */
  const DRAG_START = 5;

  let drag = $state<{
    readonly pointer: number;
    readonly entry: RouteEntryId;
    readonly from: number;
    readonly y: number;
    active: boolean;
    gap: number;
  } | null>(null);
  /** A drag just ended: the click that follows it is not a choice. */
  let dragged = false;

  function items(): HTMLElement[] {
    return list === null ? [] : [...list.querySelectorAll<HTMLElement>(":scope > li")];
  }

  function press(event: PointerEvent, index: number, slide: SlideItem): void {
    const target = event.target as Element;
    if (event.button !== 0 || target.closest(".remove") !== null) return;
    // The elements a slide shows one at a time are dragged among themselves.
    if (target.closest(".builds") !== null) return;
    // A finger drags by the number, the slide's grip; elsewhere it scrolls
    // the list.
    if (event.pointerType === "touch" && target.closest(".number") === null) return;
    drag = {
      pointer: event.pointerId,
      entry: slide.entry,
      from: index,
      y: event.clientY,
      active: false,
      gap: index,
    };
  }

  /** Where the pointer of the drag is, for the list's scrolling while it stands still. */
  let pointerY = 0;
  let scrolling = 0;

  function pointerMove(event: PointerEvent): void {
    if (drag === null || event.pointerId !== drag.pointer) return;
    if (!drag.active) {
      if (Math.abs(event.clientY - drag.y) < DRAG_START) return;
      drag.active = true;
      try {
        list?.setPointerCapture(event.pointerId);
      } catch {
        // A pointer the browser no longer tracks: the list's own events carry on.
      }
      scrolling = requestAnimationFrame(scrollStep);
    }
    pointerY = event.clientY;
    regap();
  }

  function regap(): void {
    if (drag === null) return;
    drag.gap = gapAt(
      pointerY,
      items().map((item) => item.getBoundingClientRect()),
    );
  }

  /**
   * Near the ends of the scrolled list, it scrolls, frame by frame, also
   * while the pointer stands still there.
   */
  function scrollStep(): void {
    if (drag === null || !drag.active) return;
    const scroller = list?.parentElement;
    if (scroller) {
      const box = scroller.getBoundingClientRect();
      const before = scroller.scrollTop;
      if (pointerY < box.top + 24) scroller.scrollBy(0, -8);
      else if (pointerY > box.bottom - 24) scroller.scrollBy(0, 8);
      if (scroller.scrollTop !== before) regap();
    }
    scrolling = requestAnimationFrame(scrollStep);
  }

  /** Ends a drag without moving anything. */
  function abandon(): void {
    if (drag === null) return;
    const pointer = drag.pointer;
    drag = null;
    cancelAnimationFrame(scrolling);
    if (list?.hasPointerCapture(pointer)) list.releasePointerCapture(pointer);
  }

  /** Escape during a drag puts the slide back where it was. */
  function dragKey(event: KeyboardEvent): void {
    if (drag === null || !drag.active || event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    dragged = true;
    setTimeout(() => (dragged = false), 0);
    abandon();
  }

  function pointerUp(event: PointerEvent): void {
    if (drag === null || event.pointerId !== drag.pointer) return;
    const done = drag;
    drag = null;
    cancelAnimationFrame(scrolling);
    if (!done.active || model.route === null) return;
    dragged = true;
    setTimeout(() => (dragged = false), 0);
    // From the list as it is now: another user may have changed it meanwhile.
    const gap = gapAt(
      event.clientY,
      items().map((item) => item.getBoundingClientRect()),
    );
    const to = dropTarget(
      model.slides.map((slide) => slide.entry),
      done.entry,
      gap,
    );
    if (to !== null)
      run(ROUTES.moveVisit, { route: model.route, entry: done.entry, index: to });
    focusCanvas();
  }

  function pointerCancel(event: PointerEvent): void {
    if (drag !== null && event.pointerId === drag.pointer) abandon();
  }

  /** Where the line that shows where the slide lands is drawn, in the list's space. */
  const dropLine = $derived.by(() => {
    if (drag === null || !drag.active) return null;
    const all = items();
    if (all.length === 0) return null;
    const gap = drag.gap;
    const item = all[Math.min(gap, all.length - 1)]!;
    return gap < all.length ? item.offsetTop - 3 : item.offsetTop + item.offsetHeight + 1;
  });

  function clickSlide(slide: SlideItem): void {
    if (dragged) return;
    goTo(slide);
    focusCanvas();
  }

  // -------------------------------------------------------------------------
  // The list: dragging an element a slide shows one at a time to another place
  // -------------------------------------------------------------------------

  let buildDrag = $state<{
    readonly pointer: number;
    readonly entry: RouteEntryId;
    readonly stop: StopId;
    readonly element: ElementId;
    readonly y: number;
    active: boolean;
    gap: number;
  } | null>(null);

  /** The rows of the elements a slide shows one at a time. */
  function buildRows(entry: RouteEntryId): HTMLElement[] {
    return list === null
      ? []
      : [
          ...list.querySelectorAll<HTMLElement>(
            `:scope > li[data-entry="${CSS.escape(entry)}"] ol.builds > li`,
          ),
        ];
  }

  function buildPress(
    event: PointerEvent,
    slide: SlideItem,
    index: number,
    build: BuildItem,
  ): void {
    const target = event.target as Element;
    if (event.button !== 0 || target.closest(".remove") !== null) return;
    // A finger drags by the number; elsewhere it scrolls the list.
    if (event.pointerType === "touch" && target.closest(".order") === null) return;
    buildDrag = {
      pointer: event.pointerId,
      entry: slide.entry,
      stop: slide.stop,
      element: build.element,
      y: event.clientY,
      active: false,
      gap: index,
    };
  }

  function buildMove(event: PointerEvent): void {
    if (buildDrag === null || event.pointerId !== buildDrag.pointer) return;
    if (!buildDrag.active) {
      if (Math.abs(event.clientY - buildDrag.y) < DRAG_START) return;
      buildDrag.active = true;
      try {
        (event.currentTarget as Element).setPointerCapture(event.pointerId);
      } catch {
        // A pointer the browser no longer tracks: the list's own events carry on.
      }
    }
    buildDrag.gap = gapAt(
      event.clientY,
      buildRows(buildDrag.entry).map((item) => item.getBoundingClientRect()),
    );
  }

  function buildUp(event: PointerEvent): void {
    if (buildDrag === null || event.pointerId !== buildDrag.pointer) return;
    const done = buildDrag;
    buildDrag = null;
    if (!done.active) return;
    dragged = true;
    setTimeout(() => (dragged = false), 0);
    // From the list as it is now: another user may have changed it meanwhile.
    const gap = gapAt(
      event.clientY,
      buildRows(done.entry).map((item) => item.getBoundingClientRect()),
    );
    const builds = model.slides.find((slide) => slide.entry === done.entry)?.builds ?? [];
    const to = dropTarget(
      builds.map((build) => build.element),
      done.element,
      gap,
    );
    if (to !== null)
      run(ROUTES.moveBuild, { stop: done.stop, element: done.element, index: to });
    focusCanvas();
  }

  function buildCancel(event: PointerEvent): void {
    if (buildDrag !== null && event.pointerId === buildDrag.pointer) buildDrag = null;
  }

  /** Escape during a drag leaves the element where it was. */
  function buildDragKey(event: KeyboardEvent): void {
    if (buildDrag === null || !buildDrag.active || event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    dragged = true;
    setTimeout(() => (dragged = false), 0);
    buildDrag = null;
  }

  /** Where the line that shows where the element lands is drawn, in its list's space. */
  const buildLine = $derived.by(() => {
    if (buildDrag === null || !buildDrag.active) return null;
    const all = buildRows(buildDrag.entry);
    if (all.length === 0) return null;
    const gap = buildDrag.gap;
    const item = all[Math.min(gap, all.length - 1)]!;
    return gap < all.length ? item.offsetTop - 2 : item.offsetTop + item.offsetHeight;
  });
</script>

<svelte:window onkeydowncapture={windowKey} onpointerdowncapture={outsideMore} />

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section class="panel" aria-labelledby="{uid}-title" onmousedown={keepFocus}>
  <header>
    <h2 id="{uid}-title">{t("galatsa.routes:panel")}</h2>
    <button
      type="button"
      class="icon"
      aria-label={t("galatsa.routes:fold")}
      title={t("galatsa.routes:fold")}
      aria-keyshortcuts="Shift+R"
      onclick={act(() => services.panels.close(ROUTES_PANEL))}
    >
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
        <path d="M14 6l-6 6 6 6M19 4v16" />
      </svg>
    </button>
  </header>

  <div class="paths">
    {#if model.routes.length === 0}
      <p class="hint">{t("galatsa.routes:no-routes")}</p>
    {:else}
      <div class="field">
        <!-- Named for the screen reader only: the list shows the path. -->
        <label class="sr-only" for="{uid}-route">{t("galatsa.routes:route")}</label>
        <select
          id="{uid}-route"
          value={model.route ?? ""}
          onchange={(e) => {
            choose(doc, { route: e.currentTarget.value, entry: null });
            focusCanvas();
          }}
        >
          {#each model.routes as route (route.id)}
            <option value={route.id}>{route.label}</option>
          {/each}
        </select>
      </div>
      {#if model.route !== null}
        {@const route = model.route}
        <div class="field">
          <label class="sr-only" for="{uid}-route-name"
            >{t("galatsa.routes:route.name")}</label
          >
          {#key route}
            <DraftField
              id="{uid}-route-name"
              target={route}
              value={model.routeName}
              placeholder={t("galatsa.routes:route.name")}
              oncommit={(id, name) => run(ROUTES.renameRoute, { route: id, name })}
            />
          {/key}
        </div>
      {/if}
    {/if}
    <div class="row">
      <button type="button" onclick={act(() => run(ROUTES.addRoute))}
        >{t("galatsa.routes:add-route")}</button
      >
      {#if model.route !== null}
        {@const route = model.route}
        <button type="button" onclick={act(() => run(ROUTES.deleteRoute, { route }))}
          >{t("galatsa.routes:delete-route")}</button
        >
      {/if}
      <button
        type="button"
        class="edit"
        aria-pressed={editing}
        aria-keyshortcuts="P"
        title={t("galatsa.routes:edit-path.description")}
        onclick={act(() => run(ROUTES.editPath))}>{t("galatsa.routes:edit-path")}</button
      >
    </div>
  </div>

  <div class="scroller">
    {#if model.slides.length === 0}
      <p class="hint">{t("galatsa.routes:no-steps")}</p>
    {:else}
      <p id="{uid}-hint" class="sr-only">{t("galatsa.routes:slides.hint")}</p>
      <p id="{uid}-builds-hint" class="sr-only">{t("galatsa.routes:builds.hint")}</p>
      <ol
        class="slides"
        class:dragging={drag?.active}
        bind:this={list}
        aria-label={t("galatsa.routes:steps")}
        onpointermove={pointerMove}
        onpointerup={pointerUp}
        onpointercancel={pointerCancel}
      >
        {#each model.slides as slide, i (slide.entry)}
          {@const route = model.route!}
          <li
            data-entry={slide.entry}
            class:chosen={i === model.chosenIndex}
            class:moving={drag?.active && drag.entry === slide.entry}
            onpointerdown={(e) => press(e, i, slide)}
          >
            <button
              type="button"
              class="slide"
              tabindex={i === tabIndex ? 0 : -1}
              aria-current={i === model.chosenIndex ? "step" : undefined}
              aria-describedby="{uid}-hint"
              aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Delete"
              onclick={() => clickSlide(slide)}
              onkeydown={(e) => slideKey(e, i, slide)}
              onfocus={() => (focusEntry = slide.entry)}
            >
              <span class="number">{slide.number}</span>
              <span class="picture">
                <Thumbnail
                  thumbnails={services.thumbnails}
                  aspect={model.aspect}
                  read={(size) => slideThumbnail(doc, current(), route, i, size)}
                />
                <span class="name">{slide.label}</span>
              </span>
            </button>
            <button
              type="button"
              class="remove"
              tabindex="-1"
              aria-label={t("galatsa.routes:remove-visit")}
              title={t("galatsa.routes:remove-visit")}
              onclick={act(() => run(ROUTES.removeVisit, { route, entry: slide.entry }))}
            >
              <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
            {#if slide.builds.length > 0}
              <!-- The elements the slide shows one at a time, in order. -->
              <div class="builds">
                <ol
                  class="builds"
                  class:dragging={buildDrag?.active && buildDrag.entry === slide.entry}
                  aria-label={t("galatsa.routes:builds")}
                  onpointermove={buildMove}
                  onpointerup={buildUp}
                  onpointercancel={buildCancel}
                >
                  {#each slide.builds as build, b (build.element)}
                    <li
                      data-element={build.element}
                      class:moving={buildDrag?.active &&
                        buildDrag.entry === slide.entry &&
                        buildDrag.element === build.element}
                      onpointerdown={(e) => buildPress(e, slide, b, build)}
                    >
                      <button
                        type="button"
                        class="build"
                        tabindex="-1"
                        aria-describedby="{uid}-builds-hint"
                        aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Delete"
                        onclick={() => clickBuild(slide, build)}
                        onkeydown={(e) => buildKey(e, slide, b, build)}
                      >
                        <span class="order">{b + 1}</span>
                        <span class="name">{build.label}</span>
                      </button>
                      <button
                        type="button"
                        class="remove"
                        tabindex="-1"
                        aria-label="{t('galatsa.routes:remove-build')}: {build.label}"
                        title={t("galatsa.routes:remove-build")}
                        onclick={act(() =>
                          run(ROUTES.removeBuild, {
                            stop: slide.stop,
                            element: build.element,
                          }),
                        )}
                      >
                        <svg
                          viewBox="0 0 24 24"
                          width="12"
                          height="12"
                          aria-hidden="true"
                        >
                          <path d="M6 6l12 12M18 6L6 18" />
                        </svg>
                      </button>
                    </li>
                  {/each}
                </ol>
                {#if buildLine !== null && buildDrag?.entry === slide.entry}
                  <div
                    class="drop-line"
                    style:top="{buildLine}px"
                    aria-hidden="true"
                  ></div>
                {/if}
              </div>
            {/if}
          </li>
        {/each}
      </ol>
      {#if dropLine !== null}
        <div class="drop-line" style:top="{dropLine}px" aria-hidden="true"></div>
      {/if}
    {/if}
  </div>

  <footer>
    <div class="row main">
      {#if editing}
        <button
          type="button"
          onclick={act(() => run(ROUTES.addStopFromView, lastPlace()))}
          ><span class="plus" aria-hidden="true">+</span>{t(
            "galatsa.routes:add-view-last",
          )}</button
        >
        <button
          type="button"
          class="primary"
          title={t("galatsa.routes:edit-path.hint")}
          onclick={act(() => run(ROUTES.editPath))}
          >{t("galatsa.routes:edit-path.done")}</button
        >
      {:else}
        <button type="button" onclick={act(() => run(ROUTES.addStopFromView))}
          ><span class="plus" aria-hidden="true">+</span>{t(
            "galatsa.routes:add-stop-from-view",
          )}</button
        >
      {/if}
      <button
        type="button"
        class="more"
        bind:this={moreButton}
        aria-expanded={moreOpen}
        aria-controls="{uid}-more"
        aria-label={t("galatsa.routes:more")}
        title={t("galatsa.routes:more")}
        onclick={() => (moreOpen = !moreOpen)}
      >
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
          <path d="M5 12h.01M12 12h.01M19 12h.01" />
        </svg>
      </button>
      {#if moreOpen}
        <div
          id="{uid}-more"
          class="more-options"
          role="group"
          aria-label={t("galatsa.routes:more")}
          bind:this={moreBox}
        >
          {#if editing}
            <p class="hint">{t("galatsa.routes:edit-path.hint")}</p>
          {/if}
          <button type="button" onclick={act(() => more(() => run(ROUTES.addOverview)))}
            ><span class="plus" aria-hidden="true">+</span>{t(
              "galatsa.routes:add-overview",
            )}</button
          >
          <button
            type="button"
            disabled={!can(ROUTES.addStopsFromElements)}
            onclick={act(() => more(() => run(ROUTES.addStopsFromElements)))}
            ><span class="plus" aria-hidden="true">+</span>{t(
              "galatsa.routes:add-stops-from-elements",
            )}</button
          >
          <label class="check">
            <input
              type="checkbox"
              checked={newFrames}
              onchange={(e) => {
                run(ROUTES.setNewFramesAsSlides, { on: e.currentTarget.checked });
                settingVersion++;
              }}
            />
            {t("galatsa.routes:new-frames-as-slides")}
          </label>
          <div class="field inline">
            <label for="{uid}-format">{t("galatsa.routes:screen-format")}</label>
            <select
              id="{uid}-format"
              value={model.format}
              onchange={(e) => {
                run(ROUTES.setScreenFormat, {
                  format: e.currentTarget.value as ScreenFormat,
                });
              }}
            >
              {#each SCREEN_FORMATS as format (format)}
                <option value={format}
                  >{t(`galatsa.routes:screen-format.${format.replace(":", "x")}`)}</option
                >
              {/each}
            </select>
          </div>
          {#if context.services.mode.get() === "advanced"}
            <button
              type="button"
              aria-pressed={services.panels.isOpen(TEXT_SIZES_PANEL)}
              onclick={act(() => more(() => run(ROUTES.toggleTextSizes)))}
              >{t("galatsa.routes:toggle-text-sizes")}</button
            >
          {/if}
        </div>
      {/if}
    </div>
    {#if model.outside.length > 0}
      <details class="outside">
        <summary
          >{t("galatsa.routes:slides.outside", { count: model.outside.length })}</summary
        >
        <ul aria-label={t("galatsa.routes:existing")}>
          {#each model.outside as stop (stop.id)}
            <li>
              <span class="name">{stop.label}</span>
              <button
                type="button"
                aria-label="{t('galatsa.routes:add-visit')}: {stop.label}"
                title={t("galatsa.routes:add-visit")}
                onclick={act(() => addOutside(stop.id))}
                >{t("galatsa.routes:add-visit.short")}</button
              >
            </li>
          {/each}
        </ul>
      </details>
    {/if}
  </footer>
</section>

<style>
  .panel {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    font-size: 13px;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 8px 4px 12px;
  }
  button.edit[aria-pressed="true"] {
    background: #7c3aed;
    border-color: #7c3aed;
    color: #ffffff;
  }
  h2 {
    margin: 0;
    font-size: 15px;
  }
  .paths {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 0 12px 6px;
    border-bottom: 1px solid #e2e8f0;
  }
  .scroller {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 4px 8px 4px 4px;
  }
  footer {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 12px;
    border-top: 1px solid #e2e8f0;
  }
  .row.main {
    flex-wrap: nowrap;
    align-items: center;
  }
  .row.main > button:first-child {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-align: left;
  }
  button.more {
    display: inline-flex;
    align-items: center;
    padding: 3px 6px;
  }
  button.more path {
    fill: none;
    stroke: currentColor;
    stroke-width: 3;
    stroke-linecap: round;
  }
  button.more[aria-expanded="true"] {
    background: #ede9fe;
    border-color: #a78bfa;
  }
  /* Over the foot of the list, not in the panel's flow: opening it moves nothing. */
  .more-options {
    position: absolute;
    left: 8px;
    right: 8px;
    bottom: calc(100% + 4px);
    z-index: 2;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 6px;
    padding: 8px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #ffffff;
    box-shadow: 0 4px 16px rgb(15 23 42 / 18%);
  }
  .more-options .hint {
    padding: 0;
  }
  .hint {
    margin: 0;
    padding: 0 8px;
    color: #64748b;
  }
  button.primary {
    background: #7c3aed;
    border-color: #7c3aed;
    color: #ffffff;
  }
  .check {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .field.inline {
    flex-direction: row;
    align-items: center;
    gap: 6px;
  }
  select {
    font: inherit;
    padding: 3px 6px;
    border: 1px solid #cbd5e1;
    border-radius: 4px;
    min-width: 0;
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
    display: grid;
    place-items: center;
    padding: 3px;
    border-color: transparent;
    background: none;
  }
  button.icon:hover {
    background: #f1f5f9;
  }
  svg {
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .slides {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .slides.dragging {
    cursor: grabbing;
  }
  .slides li {
    position: relative;
  }
  .slides li.moving {
    opacity: 0.45;
  }
  .slide {
    width: 100%;
    display: flex;
    align-items: flex-start;
    gap: 4px;
    padding: 4px 6px 4px 2px;
    border-color: transparent;
    background: none;
    text-align: left;
  }
  .slide:hover {
    background: #f8fafc;
  }
  li.chosen .slide {
    border-color: #db2777;
    background: #fdf2f8;
  }
  .number {
    flex: 0 0 1.5rem;
    text-align: right;
    color: #7c3aed;
    font-weight: 600;
    padding-top: 2px;
    /* The grip a finger drags the slide by (the rest of the slide scrolls). */
    touch-action: none;
    cursor: grab;
  }
  /* On a touch screen the grip is easier to hit, and the cross is always there. */
  @media (pointer: coarse) {
    .number {
      flex-basis: 2.25rem;
      align-self: stretch;
    }
    .remove {
      opacity: 1 !important;
    }
  }
  .picture {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .remove {
    position: absolute;
    top: 8px;
    right: 10px;
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    padding: 0;
    border-radius: 11px;
    background: rgba(255, 255, 255, 0.92);
    opacity: 0;
  }
  .slides > li:hover > .remove,
  .slides > li:focus-within > .remove {
    opacity: 1;
  }
  .slides.dragging .remove,
  ol.builds.dragging .remove {
    opacity: 0;
  }
  /* The elements a slide shows one at a time: indented under it, in order. */
  div.builds {
    position: relative;
    margin: 0 6px 4px calc(1.5rem + 6px);
  }
  ol.builds {
    position: relative;
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  ol.builds.dragging {
    cursor: grabbing;
  }
  ol.builds li {
    position: relative;
    display: flex;
    align-items: center;
  }
  ol.builds li.moving {
    opacity: 0.45;
  }
  .build {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: baseline;
    gap: 6px;
    padding: 2px 26px 2px 4px;
    border-color: transparent;
    background: none;
    text-align: left;
  }
  .build:hover {
    background: #f8fafc;
  }
  .order {
    flex: 0 0 1rem;
    text-align: right;
    color: #64748b;
    font-size: 11px;
    font-variant-numeric: tabular-nums;
    /* The grip a finger drags the element by. */
    touch-action: none;
    cursor: grab;
  }
  ol.builds .remove {
    top: 1px;
    right: 2px;
    width: 18px;
    height: 18px;
    border-radius: 9px;
  }
  ol.builds li:hover .remove,
  ol.builds li:focus-within .remove {
    opacity: 1;
  }
  div.builds .drop-line {
    left: 0;
    right: 0;
    height: 2px;
  }
  .drop-line {
    position: absolute;
    left: 6px;
    right: 6px;
    height: 3px;
    border-radius: 2px;
    background: #2563eb;
    pointer-events: none;
  }
  .plus {
    margin-inline-end: 4px;
    font-weight: 600;
  }
  .outside summary {
    cursor: pointer;
    color: #475569;
  }
  .outside ul {
    max-height: 30vh;
    overflow: auto;
    list-style: none;
    margin: 4px 0 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .outside li {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .outside .name {
    flex: 1;
    min-width: 0;
  }
</style>
