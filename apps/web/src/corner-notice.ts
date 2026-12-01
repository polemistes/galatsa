// SPDX-License-Identifier: GPL-3.0-or-later

// A notice of the web page itself (docs/adr/0027): a new version, or a
// presentation to open again after an update. It stands at the top right
// corner of the canvas, under the toolbar and left of the properties column,
// where nothing of the editor's is; the editor's own notices are at the top
// centre and the bottom, and the zoom controls at the bottom right.

import type { I18n } from "@galatsa/i18n";

export interface NoticeButton {
  /** `data-id`, for tests. */
  readonly id: string;
  readonly label: () => string;
  readonly run: () => void | Promise<void>;
}

export interface NoticeContent {
  readonly text: () => string;
  readonly detail?: () => string;
  readonly buttons: readonly NoticeButton[];
}

/** The editor's layer that knows where the canvas is (EditorUi.svelte). */
function editorLayer(): HTMLElement | null {
  return document.querySelector<HTMLElement>(".galatsa-ui .layer");
}

/** A length the editor's layer sets, in pixels, or 0. */
function inset(layer: HTMLElement | null, name: string): number {
  if (layer === null) return 0;
  return parseFloat(getComputedStyle(layer).getPropertyValue(name)) || 0;
}

export class CornerNotice {
  readonly #box = document.createElement("div");
  readonly #text = document.createElement("p");
  readonly #detail = document.createElement("p");
  readonly #buttons = document.createElement("div");
  #content: NoticeContent | null = null;
  #watching: MutationObserver | null = null;

  constructor(i18n: I18n, className: string) {
    this.#box.className = className;
    this.#box.setAttribute("role", "status");
    this.#box.hidden = true;
    Object.assign(this.#box.style, {
      position: "fixed",
      zIndex: "1000",
      maxWidth: "min(24rem, calc(100% - 24px))",
      padding: "10px 12px",
      background: "#fff",
      border: "1px solid #cbd5e1",
      borderRadius: "6px",
      boxShadow: "0 2px 8px rgba(0, 0, 0, 0.18)",
      font: "14px/1.4 system-ui, sans-serif",
      color: "#0f172a",
    });
    this.#text.style.margin = "0 0 4px";
    this.#text.style.fontWeight = "600";
    Object.assign(this.#detail.style, {
      margin: "0 0 8px",
      fontSize: "13px",
      color: "#475569",
    });
    Object.assign(this.#buttons.style, {
      display: "flex",
      flexWrap: "wrap",
      gap: "8px",
      justifyContent: "end",
    });
    this.#box.append(this.#text, this.#detail, this.#buttons);
    document.body.append(this.#box);
    i18n.subscribe(() => this.#render());
    window.addEventListener("resize", () => this.#place());
  }

  get shown(): boolean {
    return !this.#box.hidden;
  }

  show(content: NoticeContent): void {
    this.#content = content;
    this.#box.hidden = false;
    this.#buttons.replaceChildren(
      ...content.buttons.map((b) => {
        const button = document.createElement("button");
        button.type = "button";
        button.dataset["id"] = b.id;
        button.addEventListener("click", () => void b.run());
        return button;
      }),
    );
    this.#render();
    this.#place();
    this.#watch();
  }

  hide(): void {
    this.#box.hidden = true;
    this.#content = null;
  }

  #render(): void {
    const content = this.#content;
    if (content === null) return;
    this.#text.textContent = content.text();
    this.#detail.textContent = content.detail?.() ?? "";
    this.#detail.hidden = content.detail === undefined;
    content.buttons.forEach((b, i) => {
      const button = this.#buttons.children[i];
      if (button !== undefined) button.textContent = b.label();
    });
  }

  /** Under the toolbar, at the right edge of the canvas. */
  #place(): void {
    const layer = editorLayer();
    this.#box.style.top = `${inset(layer, "--galatsa-stage-top") + 8}px`;
    this.#box.style.right = `${inset(layer, "--galatsa-stage-right") + 8}px`;
  }

  /** Follows the editor's layout (a toolbar that wraps, a column dragged wider). */
  #watch(): void {
    const layer = editorLayer();
    if (layer === null || this.#watching !== null) return;
    this.#watching = new MutationObserver(() => this.#place());
    this.#watching.observe(layer, { attributes: true, attributeFilter: ["style"] });
  }
}
