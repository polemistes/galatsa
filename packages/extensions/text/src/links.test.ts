// SPDX-License-Identifier: GPL-3.0-or-later

// Links (docs/adr/0057): while a text is edited, the link's fields make the
// selected characters (the link or word at the caret) a link to an address
// or a stop, underlined, as one undo step; an address that cannot be http,
// https or mailto is refused with a notice; "Remove the link" takes it off
// with its underline. Outside editing, the selected elements, as wholes,
// are links (`core.link`). Stops linked to are in `refs`, also after other
// edits. Two users who link at once both keep their links.

import type { ElementId } from "@galatsa/core";
import {
  addRoute,
  addStop,
  createUndoManager,
  dataMap,
  initDocument,
  insertRouteEntry,
  roots,
} from "@galatsa/core/ydoc";
import {
  EditorHost,
  elementLink,
  type CommandEnvironment,
} from "@galatsa/extension-api/editing";
import { createTestServices } from "@galatsa/extension-api/testing";
import { createI18n, memoryLocaleStorage } from "@galatsa/i18n";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { LINK_PANEL, TEXT_COMMANDS, textExtension } from "./index.ts";

function setup(doc = new Y.Doc()) {
  if (doc.getMap("meta").size === 0) initDocument(doc);
  const undo = createUndoManager(doc, { captureTimeout: 0 });
  const i18n = createI18n({ dev: false, locale: "en", storage: memoryLocaleStorage() });
  const host = new EditorHost({ i18n });
  expect(host.load([textExtension])).toEqual([]);
  const services = createTestServices(doc);
  const env = (): CommandEnvironment => ({ doc, undo, services });
  const run = <R = unknown>(id: string, args?: unknown) =>
    host.commands.execute<R>(id, env(), args);
  const must = <R = unknown>(id: string, args?: unknown): R => {
    const outcome = run<R>(id, args);
    if (!outcome.ok) throw new Error(`${id}: ${outcome.reason} ${String(outcome.error)}`);
    return outcome.value;
  };
  const text = (id: ElementId): Y.Text => dataMap(doc, id).get("text") as Y.Text;
  const refs = (id: ElementId): string[] => {
    const set = roots(doc).elements.get(id)!.get("refs") as Y.Map<unknown>;
    return [...set.keys()].sort();
  };
  const insert = (value = "Go to the web or the end\n"): ElementId =>
    must<ElementId>(TEXT_COMMANDS.insert, { x: 0, y: 0, w: 5000, scale: 1, text: value });
  const editAt = (id: ElementId, index: number, length = 0) => {
    services.state.text = { id, key: "text", index, length };
  };
  const panel = () =>
    host.panels("quick").find((p) => p.id === LINK_PANEL)!.definition
      .content as unknown as {
      fields: { key: string; get(ctx: unknown): unknown }[];
    };
  const read = (key: "url" | "stop") =>
    panel()
      .fields.find((f) => f.key === key)!
      .get(host.commands.context(env(), "galatsa.text"));
  const setLink = (key: "url" | "stop", value: string) =>
    run(TEXT_COMMANDS.setLink, { ids: [], key, value });
  return {
    doc,
    undo,
    host,
    services,
    run,
    must,
    text,
    refs,
    insert,
    editAt,
    read,
    setLink,
  };
}

/** The runs of a text, neighbours with the same attributes joined. */
function runs(text: Y.Text) {
  const out: { insert: unknown; attributes?: object }[] = [];
  for (const op of text.toDelta() as { insert: unknown; attributes?: object }[]) {
    const last = out.at(-1);
    if (
      last !== undefined &&
      typeof last.insert === "string" &&
      typeof op.insert === "string" &&
      JSON.stringify(last.attributes ?? {}) === JSON.stringify(op.attributes ?? {})
    )
      out[out.length - 1] = { ...last, insert: last.insert + op.insert };
    else out.push(op);
  }
  return out;
}

function stop(doc: Y.Doc, name: string): string {
  const id = addStop(doc, { view: { kind: "overview", padding: 0 }, name });
  return id;
}

describe("links in text", () => {
  it("make the selected characters a link, underlined, as one undo step", () => {
    const { text, insert, editAt, setLink, undo, read, services, must } = setup();
    const id = insert();
    editAt(id, 10, 3);
    const steps = undo.undoStack.length;
    expect(setLink("url", "example.com").ok).toBe(true);
    expect(undo.undoStack.length).toBe(steps + 1);
    expect(runs(text(id))).toEqual([
      { insert: "Go to the " },
      {
        insert: "web",
        attributes: { link: { url: "https://example.com" }, underline: true },
      },
      { insert: " or the end\n" },
    ]);
    // The field shows it, also with the caret in it.
    editAt(id, 11);
    expect(read("url")).toBe("https://example.com");
    // "Link …" opens the panel.
    must(TEXT_COMMANDS.link);
    expect(services.state.openPanels.has(LINK_PANEL)).toBe(true);
    undo.undo();
    expect(runs(text(id))).toEqual([{ insert: "Go to the web or the end\n" }]);
  });

  it("refuse an address that cannot be http, https or mailto, with a notice", () => {
    const { text, insert, editAt, setLink, services } = setup();
    const id = insert();
    editAt(id, 10, 3);
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "two words"]) {
      setLink("url", bad);
      expect(runs(text(id))).toEqual([{ insert: "Go to the web or the end\n" }]);
    }
    expect(services.state.notices.map((n) => n.message)).toEqual([
      "galatsa.text:link.bad-url",
      "galatsa.text:link.bad-url",
      "galatsa.text:link.bad-url",
    ]);
    setLink("url", "someone@example.com");
    expect(runs(text(id))[1]).toEqual({
      insert: "web",
      attributes: { link: { url: "mailto:someone@example.com" }, underline: true },
    });
  });

  it("change and take off the whole link at the caret", () => {
    const { text, insert, editAt, setLink, must, run } = setup();
    const id = insert();
    editAt(id, 6, 7);
    setLink("url", "https://a.example");
    // The caret in the link: the whole link.
    editAt(id, 8);
    setLink("url", "https://b.example");
    expect(runs(text(id))[1]).toEqual({
      insert: "the web",
      attributes: { link: { url: "https://b.example" }, underline: true },
    });
    must(TEXT_COMMANDS.removeLink);
    expect(runs(text(id))).toEqual([{ insert: "Go to the web or the end\n" }]);
    expect(run(TEXT_COMMANDS.removeLink).ok).toBe(false);
    // An empty address takes it off too.
    editAt(id, 6, 7);
    setLink("url", "https://a.example");
    editAt(id, 8);
    setLink("url", "");
    expect(runs(text(id))).toEqual([{ insert: "Go to the web or the end\n" }]);
  });

  it("go to a stop, which is in the element's references while linked", () => {
    const { doc, text, insert, editAt, setLink, refs, read, must, run } = setup();
    const route = addRoute(doc, {});
    const first = stop(doc, "First");
    const end = stop(doc, "The end");
    insertRouteEntry(doc, route, first);
    insertRouteEntry(doc, route, end);
    const id = insert();
    editAt(id, 21, 3);
    expect(setLink("stop", end).ok).toBe(true);
    expect(runs(text(id))[1]).toEqual({
      insert: "end",
      attributes: { link: { stop: end }, underline: true },
    });
    expect(refs(id)).toEqual([end]);
    expect(read("stop")).toBe(end);
    // Another edit of the text keeps the reference.
    must(TEXT_COMMANDS.setStyle, { ids: [id], key: "fontSize", value: 30 });
    expect(refs(id)).toEqual([end]);
    // A stop that does not exist is refused.
    expect(setLink("stop", "nowhere").ok).toBe(false);
    must(TEXT_COMMANDS.removeLink);
    expect(refs(id)).toEqual([]);
    expect(run(TEXT_COMMANDS.removeLink).ok).toBe(false);
  });

  it("offer the stops as the routes visit them", () => {
    const { doc, host } = setup();
    const route = addRoute(doc, {});
    const a = stop(doc, "Start");
    const b = stop(doc, "");
    const lone = stop(doc, "Lone");
    insertRouteEntry(doc, route, a);
    insertRouteEntry(doc, route, b);
    const panel = host.panels("quick").find((p) => p.id === LINK_PANEL)!;
    const content = panel.definition.content as unknown as {
      fields: {
        key: string;
        options?(ctx: unknown): { value: unknown; text?: string; hidden?: boolean }[];
      }[];
    };
    const options = content.fields.find((f) => f.key === "stop")!.options!({ doc });
    expect(options.map((o) => [o.value, o.text ?? null, o.hidden ?? false])).toEqual([
      ["", null, false],
      [a, "1 · Start", false],
      [b, "2", false],
      [lone, null, true],
    ]);
  });
});

describe("links on whole elements", () => {
  it("make the selected elements links, with stops in their references", () => {
    const { doc, insert, services, setLink, must, refs, read, undo } = setup();
    const end = stop(doc, "End");
    const a = insert("A button\n");
    const b = insert("Another\n");
    services.state.selection = [a, b];
    const steps = undo.undoStack.length;
    expect(setLink("stop", end).ok).toBe(true);
    expect(undo.undoStack.length).toBe(steps + 1);
    expect(elementLink({ doc }, a)).toEqual({ stop: end });
    expect(elementLink({ doc }, b)).toEqual({ stop: end });
    expect(refs(a)).toEqual([end]);
    expect(read("stop")).toBe(end);
    // An edit of the data keeps the link's stop among the references.
    must(TEXT_COMMANDS.setStyle, { ids: [a], key: "fontFamily", value: "serif" });
    expect(refs(a)).toEqual([end]);
    // An address in place of the stop: the stop leaves the references.
    setLink("url", "https://example.com");
    expect(elementLink({ doc }, a)).toEqual({ url: "https://example.com" });
    expect(refs(a)).toEqual([]);
    must(TEXT_COMMANDS.removeLink);
    expect(elementLink({ doc }, a)).toBeNull();
    expect(read("url")).toBe("");
  });

  it("are read as no link where the slot holds something else", () => {
    const { doc, insert } = setup();
    const id = insert();
    const map = roots(doc).elements.get(id)!;
    const ext = new Y.Map<unknown>();
    map.set("ext", ext);
    for (const value of [{ url: "javascript:alert(1)" }, "https://x.no", 5, null]) {
      ext.set("core.link", value);
      expect(elementLink({ doc }, id)).toBeNull();
    }
  });
});

describe("two users", () => {
  it("who link words of one text at once both keep their links", () => {
    const a = setup();
    const id = a.insert();
    const b = setup(new Y.Doc());
    Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc));
    a.editAt(id, 0, 2);
    a.setLink("url", "https://a.example");
    b.editAt(id, 21, 3);
    b.setLink("url", "https://b.example");
    Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc));
    Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc));
    for (const { text } of [a, b])
      expect(runs(text(id))).toEqual([
        {
          insert: "Go",
          attributes: { link: { url: "https://a.example" }, underline: true },
        },
        { insert: " to the web or the " },
        {
          insert: "end",
          attributes: { link: { url: "https://b.example" }, underline: true },
        },
        { insert: "\n" },
      ]);
  });
});
