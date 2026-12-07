// SPDX-License-Identifier: GPL-3.0-or-later

// Several styles in one text box (docs/adr/0057): while a text is edited,
// the style field gives the paragraphs the selection touches a style of
// their own (one undo step, with the height), and shows the caret's
// paragraph's; for whole boxes it gives the whole box its style. A change
// of a style changes the paragraphs that name it. What the text sets itself
// is laid over every paragraph's style. Two users who style paragraphs at
// once both keep their work. Data that does not fit is read without a throw.

import type { ElementId } from "@galatsa/core";
import { createUndoManager, dataMap, initDocument, roots } from "@galatsa/core/ydoc";
import {
  EditorHost,
  documentSettings,
  type CommandEnvironment,
} from "@galatsa/extension-api/editing";
import { createTestServices } from "@galatsa/extension-api/testing";
import { createI18n, memoryLocaleStorage } from "@galatsa/i18n";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  DEFAULT_STYLES,
  LINE_HEIGHT,
  TEXT_COMMANDS,
  readText,
  styleOf,
  textEditing,
  textExtension,
  textView,
  type TextModel,
} from "./index.ts";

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
  const model = (id: ElementId): TextModel => {
    const data: Record<string, unknown> = {};
    for (const [key, value] of dataMap(doc, id).entries())
      data[key] =
        value instanceof Y.Text ? { $y: "text", delta: value.toDelta() } : value;
    return readText(data as never, () => {}, documentSettings({ doc }));
  };
  const text = (id: ElementId): Y.Text => dataMap(doc, id).get("text") as Y.Text;
  const height = (id: ElementId): number =>
    (roots(doc).elements.get(id)!.get("size") as { h: number }).h;
  const insert = (args: Record<string, unknown> = {}): ElementId =>
    must<ElementId>(TEXT_COMMANDS.insert, {
      x: 0,
      y: 0,
      w: 5000,
      scale: 1,
      text: "Heading\nSome body\nMore",
      ...args,
    });
  return { doc, undo, host, services, run, must, model, text, height, insert };
}

const set = (id: ElementId, value: string) => ({ ids: [id], key: "style", value });

/** A delta with neighbouring runs of the same attributes joined (as Yjs may not). */
function joined(delta: readonly { insert: unknown; attributes?: object }[]) {
  const out: { insert: unknown; attributes?: object }[] = [];
  for (const op of delta) {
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

describe("several styles in one text box", () => {
  it("gives the edited paragraphs a style of their own, as one step with the height", () => {
    const { must, run, services, text, height, undo, insert, model } = setup();
    const id = insert();
    expect(height(id)).toBeCloseTo(3 * 24 * LINE_HEIGHT);
    services.state.text = { id, key: "text", index: 2, length: 0 };
    const steps = undo.undoStack.length;
    must(TEXT_COMMANDS.setStyle, set(id, "title"));
    expect(undo.undoStack.length).toBe(steps + 1);
    expect(joined(text(id).toDelta())).toEqual([
      { insert: "Heading" },
      { insert: "\n", attributes: { style: "title" } },
      { insert: "Some body\nMore\n" },
    ]);
    expect(height(id)).toBeCloseTo((64 + 24 + 24) * LINE_HEIGHT);
    // The box keeps its style; the paragraph's is in the model.
    expect(model(id).style).toBe("body");
    expect(Object.keys(model(id).paragraphStyles)).toEqual(["title"]);
    // The same again changes nothing.
    expect(run(TEXT_COMMANDS.setStyle, set(id, "title")).ok).toBe(false);
    // Two paragraphs at once; the box's own style takes theirs off.
    services.state.text = { id, key: "text", index: 3, length: 10 };
    must(TEXT_COMMANDS.setStyle, set(id, "subtitle"));
    expect(joined(text(id).toDelta())).toEqual([
      { insert: "Heading" },
      { insert: "\n", attributes: { style: "subtitle" } },
      { insert: "Some body" },
      { insert: "\n", attributes: { style: "subtitle" } },
      { insert: "More\n" },
    ]);
    must(TEXT_COMMANDS.setStyle, set(id, "body"));
    expect(joined(text(id).toDelta())).toEqual([
      { insert: "Heading\nSome body\nMore\n" },
    ]);
    undo.undo();
    undo.undo();
    expect(joined(text(id).toDelta())).toEqual([
      { insert: "Heading" },
      { insert: "\n", attributes: { style: "title" } },
      { insert: "Some body\nMore\n" },
    ]);
    expect(height(id)).toBeCloseTo((64 + 24 + 24) * LINE_HEIGHT);
  });

  it("shows the style of the caret's paragraph while the text is edited", () => {
    const { must, services, insert, model, host, doc } = setup();
    const id = insert();
    services.state.text = { id, key: "text", index: 0, length: 0 };
    must(TEXT_COMMANDS.setStyle, set(id, "title"));
    const field = host
      .properties("galatsa.text/text", "quick")
      .find((f) => f.key === "style")!;
    expect(field.textValue!(model(id), { id, key: "text", index: 1, length: 0 })).toBe(
      "title",
    );
    expect(field.textValue!(model(id), { id, key: "text", index: 9, length: 0 })).toBe(
      "body",
    );
    expect(field.get(model(id))).toBe("body");
    // "Change the style…" opens the panel on the caret's paragraph's style.
    services.state.text = { id, key: "text", index: 1, length: 0 };
    must(TEXT_COMMANDS.editStyle, { ids: [id] });
    services.state.text = null;
    const panel = host.panels("quick").find((p) => p.id === "galatsa.text/styles")!;
    const fields = (
      panel.definition.content as unknown as {
        fields: { key: string; get(ctx: unknown): unknown }[];
      }
    ).fields;
    expect(fields[0]!.get({ doc, services })).toBe("title");
  });

  it("gives whole boxes their style in every paragraph", () => {
    const { must, run, services, text, insert, model } = setup();
    const id = insert();
    services.state.text = { id, key: "text", index: 0, length: 0 };
    must(TEXT_COMMANDS.setStyle, set(id, "title"));
    services.state.text = null;
    // Its own style still, but a paragraph names another: offered.
    expect(run(TEXT_COMMANDS.setStyle, set(id, "body")).ok).toBe(true);
    must(TEXT_COMMANDS.setStyle, set(id, "subtitle"));
    expect(joined(text(id).toDelta())).toEqual([
      { insert: "Heading\nSome body\nMore\n" },
    ]);
    expect(model(id).style).toBe("subtitle");
  });

  it("follows a change of the style its paragraphs name, height too", () => {
    const { must, services, insert, height, model } = setup();
    const id = insert();
    services.state.text = { id, key: "text", index: 0, length: 0 };
    must(TEXT_COMMANDS.setStyle, set(id, "title"));
    services.state.text = null;
    must(TEXT_COMMANDS.changeStyle, { ids: [], key: "title.fontSize", value: 100 });
    expect(model(id).paragraphStyles["title"]!.fontSize).toBe(100);
    expect(height(id)).toBeCloseTo((100 + 24 + 24) * LINE_HEIGHT);
    // What the text sets itself is laid over every paragraph's style.
    must(TEXT_COMMANDS.setStyle, { ids: [id], key: "color", value: "#ff0000" });
    expect(model(id).paragraphStyles["title"]!.color).toBe("#ff0000");
    // Drawn with the paragraphs' styles.
    const style = styleOf(model(id));
    expect(style.paragraphs?.["title"]).toMatchObject({
      fontSize: 100,
      color: "#ff0000",
    });
    // A text whose paragraphs name styles reads all of them.
    expect(textView.settingsOf!(model(id))).toEqual(["galatsa.text.style."]);
    // The editing element is laid out with them too.
    expect(
      textEditing.textEditing!(model(id), { w: 10, h: 10 } as never)!.style.paragraphs,
    ).toBeDefined();
  });

  it("reads paragraph styles that do not fit without a throw", () => {
    const deltas: unknown[] = [
      [{ insert: "a\n", attributes: { style: 5 } }],
      [{ insert: "a\n", attributes: { style: "Not A Name" } }],
      [null, 3, { insert: 4 }, { insert: "x\n", attributes: null }],
      [{ insert: "a\n", attributes: { style: "snowhere123" } }],
    ];
    for (const delta of deltas) {
      const model = readText({ text: { $y: "text", delta } } as never, () => {});
      expect(model.style).toBe("body");
      for (const look of Object.values(model.paragraphStyles))
        expect(look.fontSize).toBe(DEFAULT_STYLES.body.fontSize);
    }
  });
});

describe("two users", () => {
  it("who style paragraphs of one text at once both keep their work", () => {
    const a = setup();
    const id = a.insert();
    const b = setup(new Y.Doc());
    Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc));
    a.services.state.text = { id, key: "text", index: 0, length: 0 };
    a.must(TEXT_COMMANDS.setStyle, set(id, "title"));
    b.services.state.text = { id, key: "text", index: 9, length: 0 };
    b.must(TEXT_COMMANDS.setStyle, set(id, "subtitle"));
    Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc));
    Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc));
    for (const { text } of [a, b])
      expect(joined(text(id).toDelta())).toEqual([
        { insert: "Heading" },
        { insert: "\n", attributes: { style: "title" } },
        { insert: "Some body" },
        { insert: "\n", attributes: { style: "subtitle" } },
        { insert: "More\n" },
      ]);
  });
});
