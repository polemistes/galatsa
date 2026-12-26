// SPDX-License-Identifier: GPL-3.0-or-later

// DOM input for the editor: pointer events (mouse, pen, touch and trackpad
// clicks are all pointer events), wheel events (mouse wheels and trackpad
// scrolling and pinching), and keys, turned into the plain input the editor
// core takes.
//
// - The primary button of the first pointer that goes down is the tool's until
//   it goes up; other buttons are ignored, and a pointer whose pointerup never
//   came is dropped (pointers.ts).
// - The camera (docs/adr/0009): the middle button drags the canvas, and so
//   does the primary button while Space is held (the editor's hand); the
//   selection tool drags the canvas on empty canvas too. Two fingers pan and
//   pinch. What the wheel does follows the user's setting "Navigation"
//   (wheelAction in @galatsa/player): with "mouse" it zooms about the
//   pointer; with "trackpad" two fingers scroll the canvas and, with Ctrl or
//   Cmd (what browsers send for a pinch on a trackpad), zoom. Safari sends
//   its own gesture events for a trackpad pinch; they zoom in both.
// - Keys go to the editor while the canvas has focus. It takes focus when it
//   is clicked, and lets go of held keys (Space) when it loses it.
// - Copy, cut and paste carry the system clipboard; a right click opens the
//   context menu (context-menu.ts), a long press of a finger or a pen does
//   not (it draws a band, in the selection tool).
// - Files dropped on the canvas are imported where they are dropped, files
//   on the clipboard where the view is, and the context menu can pick files
//   (import.ts, docs/adr/0012).

import type { Point } from "@galatsa/core";
import type { I18n } from "@galatsa/i18n";
import { wheelAction } from "@galatsa/player";
import type { Editor, PointerInput } from "./editor.ts";
import {
  FRAGMENT_MIME,
  readClipboard,
  readClipboardText,
  type ClipboardFile,
  type ClipboardSource,
} from "./clipboard.ts";
import type { ImportFile } from "./import.ts";
import {
  isMenuKey,
  openContextMenu,
  openKeyboardMenu,
  openTextMenu,
  type MenuClipboard,
  type TextMenuClipboard,
} from "./context-menu.ts";
import { keyInput, matchShortcut } from "./keymap.ts";
import { COMMAND_SEARCH, SHELL } from "./shell-commands.ts";
import { editorPresenter } from "./present.ts";
import { mountRulers } from "./ruler-view.ts";
import {
  isLongPressMenu,
  PointerTracker,
  type PointerAction,
  type PointerFacts,
} from "./pointers.ts";
import { NAVIGATION_SETTING, type UserSettings } from "./user-settings.ts";

/**
 * A clipboard event's data, with files that are only listed as items (some
 * browsers give a copied image as an item of kind "file" and no file).
 */
function withItemFiles(data: DataTransfer): ClipboardSource {
  const files: ClipboardFile[] = data.files ? [...data.files] : [];
  if (files.length === 0 && data.items) {
    for (const item of [...data.items]) {
      if (item.kind !== "file") continue;
      const file = item.getAsFile();
      if (file !== null) files.push(file);
    }
  }
  return { types: [...data.types], getData: (type) => data.getData(type), files };
}

/** The files of a drop. */
function filesOf(data: DataTransfer): ImportFile[] {
  const files: ImportFile[] = data.files ? [...data.files] : [];
  if (files.length > 0 || !data.items) return files;
  for (const item of [...data.items]) {
    if (item.kind !== "file") continue;
    const file = item.getAsFile();
    if (file !== null) files.push(file);
  }
  return files;
}

/**
 * Image items of the asynchronous clipboard, as files to import. They have no
 * name of their own; the one they get ("Pasted image 1") is the user's
 * language, since it becomes the element's name and may be shown in notices.
 */
async function imageFilesOf(
  items: readonly ClipboardItem[],
  i18n: I18n,
): Promise<ImportFile[]> {
  const files: ImportFile[] = [];
  for (const [i, item] of items.entries()) {
    const type = item.types.find((t) => t.startsWith("image/"));
    if (type === undefined) continue;
    const blob = await item.getType(type);
    const suffix = type
      .slice("image/".length)
      .replace("svg+xml", "svg")
      .replace("jpeg", "jpg");
    // A File over the same content, not a copy.
    files.push(
      new File(
        [blob],
        `${i18n.t("editor:import.clipboardName", { number: i + 1 })}.${suffix}`,
        {
          type,
        },
      ),
    );
  }
  return files;
}

/** The file input's `accept`: the media types and extensions the importers read. */
export function acceptFor(editor: Editor): string {
  const out = new Set<string>();
  for (const importer of editor.host.importers(editor.mode)) {
    for (const type of importer.definition.fileTypes) {
      for (const media of type.mediaTypes) out.add(media);
      for (const extension of type.extensions) out.add(`.${extension}`);
    }
  }
  return [...out].join(",");
}

/** Safari's gesture events (a pinch on a trackpad): not in the DOM's types. */
interface GestureEvent extends UIEvent {
  readonly scale: number;
  readonly clientX: number;
  readonly clientY: number;
}

function pointerType(type: string): PointerInput["pointerType"] {
  return type === "pen" || type === "touch" ? type : "mouse";
}

/**
 * Puts the editor's canvas into `container` and connects input. Returns a
 * function that disconnects it and removes the canvas.
 */
export function mountEditor(
  editor: Editor,
  container: HTMLElement,
  i18n: I18n,
  settings: UserSettings,
): () => void {
  const surface = document.createElement("div");
  surface.className = "galatsa-canvas";
  surface.tabIndex = 0;
  surface.setAttribute("role", "application");
  surface.setAttribute("aria-label", i18n.t("editor:canvas.label"));
  Object.assign(surface.style, {
    position: "relative",
    width: "100%",
    height: "100%",
    overflow: "hidden",
    outline: "none",
    touchAction: "none",
    userSelect: "none",
    webkitUserSelect: "none",
  });
  container.append(surface);
  editor.mountCanvas(surface);
  // The rulers over the canvas's edges (docs/adr/0060).
  const rulers = mountRulers(surface);
  editor.setRulerPainter(rulers.paint);
  editor.setCanvasFocus(() => {
    if (surface.isConnected) surface.focus({ preventScroll: true });
  });
  // Presenting takes the whole page (docs/adr/0015).
  editor.setPresenter(
    editorPresenter(editor, container.ownerDocument.body, i18n, settings),
  );

  const offList: Array<() => void> = [];
  const on = <K extends keyof HTMLElementEventMap>(
    type: K,
    listener: (event: HTMLElementEventMap[K]) => void,
    options?: AddEventListenerOptions,
  ): void => {
    surface.addEventListener(type, listener as EventListener, options);
    offList.push(() =>
      surface.removeEventListener(type, listener as EventListener, options),
    );
  };

  // Mice report 0.5 while a button is down and 0 otherwise.
  const pressureOf = (e: PointerEvent): number =>
    e.pointerType === "mouse" ? 0.5 : e.pressure;
  const input = (e: PointerEvent, withCoalesced = false): PointerInput => {
    const rect = surface.getBoundingClientRect();
    // The positions the browser folded into this move (docs/adr/0062): all
    // but the last, which is this event's own. Not every browser has them.
    const folded =
      withCoalesced && typeof e.getCoalescedEvents === "function"
        ? e.getCoalescedEvents().slice(0, -1)
        : [];
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      pointerType: pointerType(e.pointerType),
      button: e.button,
      pressure: pressureOf(e),
      ...(folded.length > 0
        ? {
            coalesced: folded.map((c) => ({
              x: c.clientX - rect.left,
              y: c.clientY - rect.top,
              pressure: pressureOf(c),
            })),
          }
        : {}),
      shiftKey: e.shiftKey,
      altKey: e.altKey,
      ctrlKey: e.ctrlKey,
      metaKey: e.metaKey,
    };
  };

  /** Which pointer the tool has, or which one drags the canvas (pointers.ts). */
  const pointers = new PointerTracker();
  const facts = (e: PointerEvent): PointerFacts => ({
    id: e.pointerId,
    type: e.pointerType,
    button: e.button,
    buttons: e.buttons,
    x: e.clientX,
    y: e.clientY,
  });
  const perform = (e: PointerEvent, actions: readonly PointerAction[]): void => {
    for (const action of actions) {
      switch (action.kind) {
        case "capture":
          e.preventDefault();
          try {
            surface.setPointerCapture(e.pointerId);
          } catch {
            // A pointer that is already gone cannot be captured.
          }
          break;
        case "release":
          if (surface.hasPointerCapture?.(action.id))
            surface.releasePointerCapture(action.id);
          break;
        case "tool-down":
          editor.pointerDown(input(e));
          break;
        case "tool-move":
          editor.pointerMove(input(e, true));
          break;
        case "hover":
          editor.pointerMove(input(e));
          break;
        case "tool-up":
          editor.pointerUp(input(e));
          break;
        case "tool-cancel":
          editor.pointerCancel();
          break;
        case "tool-withdraw":
          editor.pointerWithdraw();
          break;
        case "pan":
          editor.pan(action.dx, action.dy);
          break;
        case "pinch": {
          const rect = surface.getBoundingClientRect();
          editor.pinch(
            { x: action.from.x - rect.left, y: action.from.y - rect.top },
            { x: action.to.x - rect.left, y: action.to.y - rect.top },
            action.factor,
          );
          break;
        }
      }
    }
  };

  /** The last press: a long press of a finger may come back as a context menu. */
  let lastPress: { type: string; at: number } | null = null;
  on("pointerdown", (e) => {
    lastPress = { type: e.pointerType, at: e.timeStamp };
    surface.focus({ preventScroll: true });
    const active = pointers.active;
    const captured = active !== null && surface.hasPointerCapture?.(active) === true;
    perform(e, pointers.down(facts(e), captured));
  });
  on("pointermove", (e) => perform(e, pointers.move(facts(e))));
  on("pointerup", (e) => perform(e, pointers.up(facts(e))));
  const cancel = (e: PointerEvent): void => perform(e, pointers.cancel(facts(e)));
  on("pointercancel", cancel);
  on("lostpointercapture", cancel);
  on(
    "wheel",
    (e) => {
      e.preventDefault();
      const action = wheelAction(
        e,
        settings.get(NAVIGATION_SETTING),
        surface.clientWidth,
        surface.clientHeight,
      );
      if (action.kind === "zoom") {
        const rect = surface.getBoundingClientRect();
        editor.zoomAt(
          { x: e.clientX - rect.left, y: e.clientY - rect.top },
          action.factor,
        );
      } else if (action.kind === "pan") {
        const rect = surface.getBoundingClientRect();
        editor.pan(action.dx, action.dy, {
          x: e.clientX - rect.left,
          y: e.clientY - rect.top,
        });
      }
    },
    { passive: false },
  );
  // Safari: a pinch on a trackpad comes as gesture events, with the scale
  // since the gesture began. On iOS a pinch also comes as two touch pointers,
  // which already zoom; the gesture events are then ignored.
  let gestureScale = 1;
  const gesture = (type: string, handle: (e: GestureEvent) => void): void => {
    const listener = (event: Event): void => {
      event.preventDefault();
      handle(event as GestureEvent);
    };
    surface.addEventListener(type, listener, { passive: false });
    offList.push(() => surface.removeEventListener(type, listener));
  };
  gesture("gesturestart", (e) => {
    gestureScale = e.scale > 0 ? e.scale : 1;
  });
  gesture("gesturechange", (e) => {
    if (!(e.scale > 0) || pointers.pinching) return;
    const rect = surface.getBoundingClientRect();
    editor.zoomAt(
      { x: e.clientX - rect.left, y: e.clientY - rect.top },
      e.scale / gestureScale,
    );
    gestureScale = e.scale;
  });
  gesture("gestureend", () => {
    gestureScale = 1;
  });
  on("blur", () => editor.focusLost());
  /** When the menu was last opened from the keyboard: the browser's own contextmenu event that may follow is not a right click. */
  let keyMenuAt = -Infinity;
  on("keydown", (e) => {
    if (e.isComposing) return;
    // Shift+F10 and the menu key open the context menu (docs/adr/0026).
    if (isMenuKey(e) && editor.inputEnabled) {
      e.preventDefault();
      if (e.repeat) return;
      keyMenuAt = e.timeStamp;
      openKeyboardMenu(editor, menuClipboard);
      return;
    }
    const result = editor.keyDown({ ...keyInput(e), repeat: e.repeat });
    if (result !== null) e.preventDefault();
  });
  on("keyup", (e) => {
    if (editor.keyUp(keyInput(e))) e.preventDefault();
  });
  // Copy, cut and paste: the browser's events, while the canvas has focus
  // (they are sent to the document when the focused element is not editable).
  // They carry the system clipboard (clipboard.ts).
  let clipboardHandled = false;
  const clipboard = (
    type: "copy" | "cut" | "paste",
    handle: (data: DataTransfer | null) => boolean,
  ): void => {
    const listener = (event: ClipboardEvent): void => {
      if (document.activeElement !== surface) return;
      if (handle(event.clipboardData)) {
        clipboardHandled = true;
        event.preventDefault();
      }
    };
    document.addEventListener(type, listener);
    offList.push(() => document.removeEventListener(type, listener));
  };
  clipboard("copy", (data) => editor.clipboardCopy(data ?? undefined));
  clipboard("cut", (data) => editor.clipboardCut(data ?? undefined));
  clipboard("paste", (data) =>
    data === null
      ? editor.clipboardPaste()
      : editor.clipboardPaste(readClipboard(withItemFiles(data))),
  );

  // Files dropped on the canvas: imported where they are dropped. Elements
  // dragged from the program (a reusable, docs/adr/0044) are pasted there.
  const hasFiles = (e: DragEvent): boolean =>
    e.dataTransfer !== null && [...e.dataTransfer.types].includes("Files");
  const hasFragment = (e: DragEvent): boolean =>
    e.dataTransfer !== null && [...e.dataTransfer.types].includes(FRAGMENT_MIME);
  on("dragover", (e) => {
    if (hasFragment(e) && editor.inputEnabled) {
      e.preventDefault();
      e.dataTransfer!.dropEffect = "copy";
      return;
    }
    if (!hasFiles(e) || !editor.canImport || !editor.inputEnabled) return;
    e.preventDefault();
    e.dataTransfer!.dropEffect = "copy";
  });
  on("drop", (e) => {
    if (hasFragment(e)) {
      e.preventDefault();
      surface.focus({ preventScroll: true });
      const rect = surface.getBoundingClientRect();
      editor.clipboardPaste(readClipboard(e.dataTransfer!), {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      });
      return;
    }
    if (!hasFiles(e) || !editor.canImport) return;
    e.preventDefault();
    const files = filesOf(e.dataTransfer!);
    if (files.length === 0) return;
    surface.focus({ preventScroll: true });
    const rect = surface.getBoundingClientRect();
    void editor.importFiles(files, { x: e.clientX - rect.left, y: e.clientY - rect.top });
  });

  // Picking files (the context menu's "Insert a file"): a file input that is
  // never shown, accepting what the importers read.
  const chooseFiles = (at?: Point, accept?: readonly string[]): void => {
    const picker = document.createElement("input");
    picker.type = "file";
    picker.multiple = true;
    picker.accept = accept !== undefined ? accept.join(",") : acceptFor(editor);
    picker.style.display = "none";
    picker.addEventListener("change", () => {
      const files = picker.files ? [...picker.files] : [];
      picker.remove();
      surface.focus({ preventScroll: true });
      if (files.length > 0) void editor.importFiles(files, at);
    });
    picker.addEventListener("cancel", () => picker.remove());
    document.body.append(picker);
    picker.click();
  };

  // The context menu's clipboard entries go through the same events: the
  // browser sends a copy or cut event for `execCommand` during a click. A
  // paste event cannot be asked for that way; the asynchronous clipboard is
  // read instead, and where the browser refuses, the editor's last copy is
  // pasted.
  const menuClipboard: MenuClipboard = {
    copy: () => viaEvent("copy", () => editor.clipboardCopy()),
    cut: () => viaEvent("cut", () => editor.clipboardCut()),
    paste: (at) => {
      const read = navigator.clipboard?.readText?.bind(navigator.clipboard);
      const pasteText = (): void => {
        if (read === undefined) {
          editor.clipboardPaste(undefined, at);
          return;
        }
        read().then(
          (text) => editor.clipboardPaste(readClipboardText(text), at),
          () => editor.clipboardPaste(undefined, at),
        );
      };
      // An image on the clipboard (copied in another program) is imported;
      // the asynchronous clipboard gives it as a typed item. Anything else,
      // or a browser that does not let the page read items, goes the text way.
      const readItems = navigator.clipboard?.read?.bind(navigator.clipboard);
      if (readItems === undefined || !editor.canImport) {
        pasteText();
        return;
      }
      readItems().then(
        async (items) => {
          const files = await imageFilesOf(items, i18n);
          if (files.length > 0) void editor.importFiles(files, at);
          else pasteText();
        },
        () => pasteText(),
      );
    },
    ...(editor.canImport ? { chooseFiles } : {}),
  };
  const viaEvent = (command: "copy" | "cut", fallback: () => boolean): void => {
    surface.focus({ preventScroll: true });
    clipboardHandled = false;
    let sent: boolean;
    try {
      sent = document.execCommand(command);
    } catch {
      sent = false;
    }
    // Without the event (a browser that refuses), the copy stays in memory.
    if (!sent || !clipboardHandled) fallback();
  };
  on("contextmenu", (e) => {
    e.preventDefault();
    // The browser's own event after the menu key (on its release, on
    // Windows): not from the right button, which a real right click is.
    if (e.timeStamp - keyMenuAt < 1000 && e.button !== 2) return;
    // A finger or a pen held still draws a band; the long press is not a
    // right click (nor the browser's own menu, prevented above).
    const type = (e as MouseEvent & { pointerType?: string }).pointerType;
    const since = lastPress === null ? Infinity : e.timeStamp - lastPress.at;
    if (isLongPressMenu(type, lastPress?.type ?? null, since)) return;
    const rect = surface.getBoundingClientRect();
    openContextMenu(
      editor,
      { x: e.clientX - rect.left, y: e.clientY - rect.top },
      menuClipboard,
    );
  });
  // The menu of a text being edited (a right click in it, docs/adr/0057):
  // the clipboard through the browser's own commands on the text, which its
  // editing takes as from the keys; paste reads plain text where the
  // browser lets the page.
  const textClipboard: TextMenuClipboard = {
    cut: () => {
      editor.textEdit.focus();
      document.execCommand("cut");
    },
    copy: () => {
      editor.textEdit.focus();
      document.execCommand("copy");
    },
    ...(typeof navigator.clipboard?.readText === "function"
      ? {
          paste: () => {
            void navigator.clipboard.readText().then(
              (text) => {
                if (editor.textEdit.id === null || text === "") return;
                editor.textEdit.focus();
                document.execCommand("insertText", false, text);
              },
              () => {
                // The browser or the user said no: nothing is pasted.
              },
            );
          },
        }
      : {}),
  };
  editor.textMenu = (at) => {
    const rect = surface.getBoundingClientRect();
    return openTextMenu(
      editor,
      { x: at.x - rect.left, y: at.y - rect.top },
      textClipboard,
    );
  };
  offList.push(() => {
    editor.textMenu = null;
  });
  // The canvas takes the keys back when the menu closes; the text being
  // edited, when the menu was its own.
  let textMenuOpen = false;
  const stopMenu = editor.contextMenu.subscribe(() => {
    const state = editor.contextMenu.state;
    if (state !== null) {
      textMenuOpen = state.text === true;
      return;
    }
    const wasText = textMenuOpen;
    textMenuOpen = false;
    if (wasText && editor.textEdit.id !== null) editor.textEdit.focus();
    else if (surface.isConnected) surface.focus({ preventScroll: true });
  });
  offList.push(stopMenu);

  // Keys that work from the whole page, not only on the canvas
  // (docs/adr/0026): Mod+S saves and Mod+K opens the command search from a
  // field of a panel, the search box or a text being edited, where the
  // browser would otherwise save the web page or go to its address bar
  // (in a text being edited, a key its type's commands take for texts comes
  // first: Mod+K makes a link there, docs/adr/0057); and
  // Shift+F10 or the menu key in a text being edited ends the editing and
  // opens the element's menu. Not while presenting, and not while another
  // dialog holds the keyboard (Mod+S still saves).
  const pageKey = (e: KeyboardEvent): void => {
    if (e.isComposing || e.defaultPrevented || !editor.inputEnabled) return;
    if (editor.services.presentation.active()) return;
    if (isMenuKey(e) && editor.textEdit.id !== null) {
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      editor.textEdit.end();
      keyMenuAt = e.timeStamp;
      openKeyboardMenu(editor, menuClipboard);
      return;
    }
    // A key the edited text's own commands take (Ctrl+K makes a link there,
    // docs/adr/0057) comes before the program's binding of it.
    if (editor.textEdit.id !== null) {
      const own = editor.textEdit.textCommand(keyInput(e));
      if (own !== null) {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) editor.runFromShortcut(own);
        return;
      }
    }
    const match = matchShortcut(keyInput(e), editor.platform, editor.keymap());
    if (match?.value.kind !== "command") return;
    const id = match.value.id;
    if (id !== SHELL.save && id !== SHELL.search) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    if (id === SHELL.search) {
      const dialog = document.querySelector("dialog[open]");
      if (dialog !== null || editor.services.panels.isOpen(COMMAND_SEARCH)) return;
    }
    editor.runFromShortcut(id);
  };
  window.addEventListener("keydown", pageKey, true);
  offList.push(() => window.removeEventListener("keydown", pageKey, true));
  offList.push(() => editor.contextMenu.close());
  offList.push(() => editor.setCanvasFocus(null));
  // The imports service's file picker (a command's "Add a font …").
  if (editor.canImport) {
    editor.setFilePicker((accept) => chooseFiles(undefined, accept));
    offList.push(() => editor.setFilePicker(null));
  }
  offList.push(() => editor.setPresenter(null));
  // A middle click would start the browser's autoscroll.
  on("auxclick", (e) => e.preventDefault());

  const stopCursor = editor.subscribe((change) => {
    if (change === "cursor") surface.style.cursor = editor.cursor;
  });
  surface.style.cursor = editor.cursor;

  return () => {
    stopCursor();
    editor.setRulerPainter(null);
    rulers.remove();
    for (const off of offList.splice(0)) off();
    surface.remove();
  };
}
