// SPDX-License-Identifier: GPL-3.0-or-later

// The properties panel's model (docs/adr/0005, section 3.9; docs/adr/0016):
// fields per element type and mode, shown only where they apply to every
// selected element, a mixed state where the values differ, one undo step per
// change, and a colour drag previewed without writing and committed once.

import type { ElementId } from "@galatsa/core";
import { roots } from "@galatsa/core/ydoc";
import { SHAPE_INSERT, SHAPE_TYPE, shapeExtension } from "@galatsa/extension-shape";
import {
  STYLES_PANEL,
  TEXT_COMMANDS,
  TEXT_TYPE,
  textExtension,
} from "@galatsa/extension-text";
import { describe, expect, it } from "vitest";
import { loadExtensions } from "../extensions.ts";
import { testEditor, testI18n } from "../test-support.ts";
import {
  changeField,
  ColorDrag,
  FieldGesture,
  fieldGroups,
  foldKey,
  FRAME_SECTION_LABEL,
  PROPERTIES_LIMIT,
  propertiesHint,
  propertiesModel,
  runAction,
  type PropertyField,
} from "./properties.ts";
import { changePanelField, panelFields } from "./panel-fields.ts";

function setup(mode: "quick" | "advanced" = "quick") {
  const i18n = testI18n();
  const loaded = loadExtensions(i18n, [textExtension, shapeExtension]);
  expect(loaded.problems).toEqual([]);
  const { editor } = testEditor({ i18n, host: loaded.host, mode });
  const shape = (kind: string, fill?: string): ElementId => {
    const made = editor.run<ElementId>(SHAPE_INSERT, {
      kind,
      x: 0,
      y: 0,
      w: 40,
      h: kind === "line" ? 0 : 30,
      ...(fill !== undefined ? { style: { fill } } : {}),
    });
    if (!made.ok) throw new Error(`no ${kind}`);
    return made.value;
  };
  const data = (id: ElementId) =>
    (
      roots(editor.doc).elements.get(id)!.get("data") as {
        toJSON(): Record<string, unknown>;
      }
    ).toJSON();
  return { editor, shape, data };
}

const keys = (fields: readonly { key: string }[]) => fields.map((f) => f.key);

describe("the properties panel", () => {
  it("shows nothing without a selection", () => {
    const { editor, shape } = setup();
    shape("rect");
    editor.services.selection.set([]);
    expect(propertiesModel(editor)).toEqual([]);
  });

  it("shows a type's fields for the mode, only where they apply to all", () => {
    const quick = setup();
    const rect = quick.shape("rect");
    quick.editor.services.selection.set([rect]);
    const [section] = propertiesModel(quick.editor);
    expect(section!.type).toBe(SHAPE_TYPE);
    expect(keys(section!.fields)).toEqual(["fill", "stroke", "strokeWidth"]);

    // Fill applies only to closed outlines: not with a line in the selection.
    const line = quick.shape("line");
    quick.editor.services.selection.set([rect, line]);
    expect(keys(propertiesModel(quick.editor)[0]!.fields)).toEqual([
      "stroke",
      "strokeWidth",
    ]);

    const advanced = setup("advanced");
    const r = advanced.shape("rect");
    const e = advanced.shape("ellipse");
    advanced.editor.services.selection.set([r]);
    expect(keys(propertiesModel(advanced.editor)[0]!.fields)).toContain("cornerRadius");
    // Corner rounding is for kinds with corners only.
    advanced.editor.services.selection.set([r, e]);
    expect(keys(propertiesModel(advanced.editor)[0]!.fields)).not.toContain(
      "cornerRadius",
    );
  });

  it("shows a mixed state when the values differ, and one section per type", () => {
    const { editor, shape } = setup();
    const a = shape("rect", "#ff0000");
    const b = shape("rect", "#00ff00");
    editor.services.selection.set([a, b]);
    const fill = propertiesModel(editor)[0]!.fields.find((f) => f.key === "fill")!;
    expect(fill).toMatchObject({ mixed: true, value: "#ff0000", ids: [a, b] });
    const stroke = propertiesModel(editor)[0]!.fields.find((f) => f.key === "stroke")!;
    expect(stroke.mixed).toBe(false);

    const text = editor.run<ElementId>(TEXT_COMMANDS.insert, { x: 100, y: 100 });
    expect(text.ok).toBe(true);
    editor.services.selection.set([a, text.ok ? text.value : "", b]);
    const sections = propertiesModel(editor);
    expect(sections.map((s) => s.type)).toEqual([SHAPE_TYPE, TEXT_TYPE]);
    expect(sections[0]!.ids).toEqual([a, b]);
  });

  it("changes a value of every selected element as one undo step", () => {
    const { editor, shape, data } = setup();
    const a = shape("rect", "#ff0000");
    const b = shape("ellipse", "#00ff00");
    editor.services.selection.set([a, b]);
    const steps = editor.undo.undoStack.length;
    const fill = propertiesModel(editor)[0]!.fields.find((f) => f.key === "fill")!;
    expect(changeField(editor, fill, "#123456").ok).toBe(true);
    expect(editor.undo.undoStack.length).toBe(steps + 1);
    expect([data(a)["fill"], data(b)["fill"]]).toEqual(["#123456", "#123456"]);
    expect(
      propertiesModel(editor)[0]!.fields.find((f) => f.key === "fill")!,
    ).toMatchObject({ mixed: false, value: "#123456" });
    editor.undo.undo();
    expect([data(a)["fill"], data(b)["fill"]]).toEqual(["#ff0000", "#00ff00"]);
  });

  it("previews a colour being dragged without writing, and commits it once", () => {
    const { editor, shape, data } = setup();
    const a = shape("rect", "#ff0000");
    editor.services.selection.set([a]);
    const steps = editor.undo.undoStack.length;
    let updates = 0;
    editor.doc.on("update", () => updates++);
    const fill = propertiesModel(editor)[0]!.fields.find((f) => f.key === "fill")!;
    const gesture = new FieldGesture(editor, fill);
    for (const value of ["#100000", "#200000", "#300000"]) gesture.preview(value);
    expect(updates).toBe(0);
    expect(data(a)["fill"]).toBe("#ff0000");
    expect(gesture.commit("#400000")?.ok).toBe(true);
    expect(data(a)["fill"]).toBe("#400000");
    expect(editor.undo.undoStack.length).toBe(steps + 1);

    // A cancelled drag writes nothing.
    const again = new FieldGesture(editor, fill);
    again.preview("#500000");
    again.cancel();
    expect(data(a)["fill"]).toBe("#400000");
    expect(editor.undo.undoStack.length).toBe(steps + 1);
  });

  it("drops a colour being dragged when the selection changes, and never commits it to other elements", () => {
    const { editor, shape, data } = setup();
    const a = shape("rect", "#111111");
    const b = shape("rect", "#222222");
    const fill = () => propertiesModel(editor)[0]!.fields.find((f) => f.key === "fill")!;
    const drag = new ColorDrag(editor);
    editor.services.selection.set([a]);
    const steps = editor.undo.undoStack.length;
    drag.preview(fill(), "#ff0000");
    expect(drag.active).toBe(true);
    // The gesture holds undoable commands back while it is open.
    expect(editor.isEnabled("galatsa.basics/delete", { ids: [a] })).toBe(false);
    // Another element is selected: the panel shows its field, the drag goes.
    editor.services.selection.set([b]);
    drag.keepOnly(propertiesModel(editor).flatMap((s) => s.fields));
    expect(drag.active).toBe(false);
    expect(editor.isEnabled("galatsa.basics/delete", { ids: [b] })).toBe(true);
    expect(data(a).fill).toBe("#111111");
    // A picker for the new selection, its change: on b only, one step.
    drag.preview(fill(), "#00ff00");
    drag.commit(fill(), "#00ff00");
    expect(data(b).fill).toBe("#00ff00");
    expect(data(a).fill).toBe("#111111");
    expect(editor.undo.undoStack.length).toBe(steps + 1);
  });

  it("commits a change for other elements than the preview was for to those, dropping the preview", () => {
    const { editor, shape, data } = setup();
    const a = shape("rect", "#111111");
    const b = shape("rect", "#222222");
    const fill = () => propertiesModel(editor)[0]!.fields.find((f) => f.key === "fill")!;
    const drag = new ColorDrag(editor);
    editor.services.selection.set([a]);
    drag.preview(fill(), "#ff0000");
    editor.services.selection.set([b]);
    // No keepOnly in between: the change still goes to b, not to a.
    drag.commit(fill(), "#0000ff");
    expect(data(a).fill).toBe("#111111");
    expect(data(b).fill).toBe("#0000ff");
    expect(drag.active).toBe(false);
  });

  it("drops a colour when the picker closes without a choice: nothing written, commands free", () => {
    const { editor, shape, data } = setup();
    const a = shape("rect", "#111111");
    editor.services.selection.set([a]);
    const field = propertiesModel(editor)[0]!.fields.find((f) => f.key === "fill")!;
    const drag = new ColorDrag(editor);
    const steps = editor.undo.undoStack.length;
    drag.preview(field, "#ff0000");
    drag.cancel();
    expect(data(a).fill).toBe("#111111");
    expect(editor.undo.undoStack.length).toBe(steps);
    expect(editor.isEnabled("galatsa.basics/delete", { ids: [a] })).toBe(true);
  });

  it("says why it shows no fields: nothing selected, too much selected, or nothing with fields", () => {
    const { editor, shape } = setup();
    const hint = () => propertiesHint(editor, propertiesModel(editor));
    expect(hint()).toBe("select");
    const group = editor.run<string>("galatsa.basics/group", {
      ids: [shape("rect"), shape("rect")],
    });
    expect(group.ok).toBe(true);
    editor.services.selection.set([group.ok ? group.value : ""]);
    expect(hint()).toBe("noFields");
    const many = Array.from({ length: PROPERTIES_LIMIT + 1 }, () => shape("rect"));
    editor.services.selection.set(many);
    expect(hint()).toBe("tooMany");
    editor.services.selection.set(many.slice(0, 2));
    expect(hint()).toBeNull();
  });
});

describe("a type's commands and panels of fields (docs/adr/0023)", () => {
  it("shows a type's commands as buttons, greyed out where they would be refused", () => {
    const { editor } = setup();
    const text = editor.run<ElementId>(TEXT_COMMANDS.insert, { x: 0, y: 0, text: "a" });
    if (!text.ok) throw new Error("no text");
    editor.services.selection.set([text.value]);
    const [section] = propertiesModel(editor);
    expect(section!.fields[0]!.key).toBe("style");
    const enabled = () =>
      Object.fromEntries(
        propertiesModel(editor)[0]!.actions.map((a) => [a.command, a.enabled]),
      );
    expect(enabled()).toEqual({
      [TEXT_COMMANDS.resetToStyle]: false,
      [TEXT_COMMANDS.editStyle]: true,
      [TEXT_COMMANDS.updateStyle]: false,
    });
    // No size for a box selected as a whole (docs/adr/next-character-sizes.md).
    expect(section!.fields.some((f) => f.key === "fontSize")).toBe(false);
    changeField(
      editor,
      section!.fields.find((f) => f.key === "fontFamily")!,
      "serif",
    );
    expect(enabled()).toEqual({
      [TEXT_COMMANDS.resetToStyle]: true,
      [TEXT_COMMANDS.editStyle]: true,
      [TEXT_COMMANDS.updateStyle]: true,
    });
    const reset = propertiesModel(editor)[0]!.actions[0]!;
    const steps = editor.undo.undoStack.length;
    expect(runAction(editor, propertiesModel(editor)[0]!, reset).ok).toBe(true);
    expect(editor.undo.undoStack.length).toBe(steps + 1);
    expect(enabled()[TEXT_COMMANDS.resetToStyle]).toBe(false);
  });

  it("reads a panel's fields from the document, and changes them as one step each", () => {
    const { editor } = setup();
    const text = editor.run<ElementId>(TEXT_COMMANDS.insert, { x: 0, y: 0, text: "a" });
    if (!text.ok) throw new Error("no text");
    editor.services.selection.set([text.value]);
    const edit = propertiesModel(editor)[0]!.actions.find(
      (a) => a.command === TEXT_COMMANDS.editStyle,
    )!;
    runAction(editor, propertiesModel(editor)[0]!, edit);
    const panel = editor.host.panels(editor.mode).find((p) => p.id === STYLES_PANEL)!;
    expect(editor.services.panels.isOpen(panel.id)).toBe(true);
    const context = editor.host.commands.context(editor.environment(), panel.extension);
    const fields = () => panelFields(editor, panel, context);
    // Quick mode: the style it changes and its keys; the style's choices
    // are the document's.
    expect(fields().map((f) => [f.key, f.value])).toEqual([
      ["style", "body"],
      ["fontFamily", "sans"],
      ["fontSize", 24],
      ["bold", false],
      ["italic", false],
      ["color", "#1e293b"],
      ["align", "left"],
    ]);
    const choice = fields()[0]!.control;
    expect(choice.kind === "select" && choice.options.map((o) => o.value)).toEqual([
      "title",
      "subtitle",
      "body",
    ]);
    const steps = editor.undo.undoStack.length;
    const size = fields().find((f) => f.key === "fontSize")!;
    expect(changePanelField(editor, size, 30).ok).toBe(true);
    expect(editor.undo.undoStack.length).toBe(steps + 1);
    expect(fields().find((f) => f.key === "fontSize")!.value).toBe(30);
    // The text follows its style; its size is not a field of the box
    // selected as a whole (docs/adr/next-character-sizes.md).
    expect(
      propertiesModel(editor)[0]!.fields.find((f) => f.key === "fontSize"),
    ).toBeUndefined();
  });
});

describe("a frame's properties", () => {
  const frame = (editor: ReturnType<typeof setup>["editor"], style?: string) => {
    const made = editor.run<ElementId>("galatsa.basics/frame", {
      rect: { x: 0, y: 0, w: 160, h: 90 },
      parent: null,
      ...(style !== undefined ? { style } : {}),
    });
    if (!made.ok) throw new Error("no frame");
    return made.value;
  };

  it("shows the style and clipping, and fill and outline only for a visible style", () => {
    const { editor } = setup();
    const a = frame(editor);
    editor.services.selection.set([a]);
    const [section] = propertiesModel(editor);
    expect(section).toMatchObject({ type: "core/frame", label: FRAME_SECTION_LABEL });
    expect(keys(section!.fields)).toEqual(["style", "clip"]);
    expect(section!.fields[0]).toMatchObject({ value: "none", mixed: false });

    const b = frame(editor, "ellipse");
    editor.services.selection.set([b]);
    expect(keys(propertiesModel(editor)[0]!.fields)).toEqual([
      "style",
      "fill",
      "stroke",
      "strokeWidth",
      "clip",
    ]);
    // An invisible frame among them: its fill and outline are not drawn.
    editor.services.selection.set([a, b]);
    const fields = propertiesModel(editor)[0]!.fields;
    expect(keys(fields)).toEqual(["style", "clip"]);
    expect(fields[0]).toMatchObject({ value: "none", mixed: true });
  });

  it("changes every selected frame as one undo step", () => {
    const { editor, data } = setup();
    const a = frame(editor);
    const b = frame(editor, "rect");
    editor.services.selection.set([a, b]);
    const steps = editor.undo.undoStack.length;
    const style = propertiesModel(editor)[0]!.fields.find((f) => f.key === "style")!;
    expect(changeField(editor, style, "brackets").ok).toBe(true);
    expect(editor.undo.undoStack.length).toBe(steps + 1);
    expect([data(a)["style"], data(b)["style"]]).toEqual(["brackets", "brackets"]);
    const fill = propertiesModel(editor)[0]!.fields.find((f) => f.key === "fill")!;
    const gradient = { kind: "radial", from: "#FF0000", to: "#0000ff" };
    expect(changeField(editor, fill, gradient).ok).toBe(true);
    expect(data(a)["fill"]).toEqual({ kind: "radial", from: "#ff0000", to: "#0000ff" });
    expect(editor.undo.undoStack.length).toBe(steps + 2);
    editor.undo.undo();
    editor.undo.undo();
    expect([data(a)["style"], data(b)["style"]]).toEqual(["none", "rect"]);
    expect([data(a)["fill"], data(b)["fill"]]).toEqual([null, null]);
  });

  it("previews a colour being dragged on a frame and commits it once", () => {
    const { editor, data } = setup();
    const a = frame(editor, "rect");
    editor.services.selection.set([a]);
    const field = propertiesModel(editor)[0]!.fields.find((f) => f.key === "stroke")!;
    const drag = new ColorDrag(editor);
    const steps = editor.undo.undoStack.length;
    drag.preview(field, "#ff0000");
    drag.preview(field, "#00ff00");
    expect(editor.undo.undoStack.length).toBe(steps);
    drag.commit(field, "#0000ff");
    expect(data(a)["stroke"]).toBe("#0000ff");
    expect(editor.undo.undoStack.length).toBe(steps + 1);
  });
});

describe("the panel's headings (docs/adr/0047)", () => {
  const field = (key: string, section?: `${string}:${string}`): PropertyField => ({
    key,
    label: `x:${key}`,
    control: { kind: "toggle" },
    command: "test/set",
    ids: [],
    value: null,
    mixed: false,
    ...(section !== undefined ? { section } : {}),
  });

  it("puts the fields without a heading first, then each heading in the order of its first field", () => {
    const groups = fieldGroups([
      field("a", "x:look"),
      field("b"),
      field("c", "x:size"),
      field("d", "x:look"),
      field("e"),
    ]);
    expect(groups.map((g) => [g.section, g.fields.map((f) => f.key)])).toEqual([
      [null, ["b", "e"]],
      ["x:look", ["a", "d"]],
      ["x:size", ["c"]],
    ]);
    expect(fieldGroups([])).toEqual([]);
  });

  it("are remembered as folded by their type, and by heading within it", () => {
    expect(foldKey("galatsa.shape/shape")).toBe("galatsa.shape/shape");
    expect(foldKey("galatsa.shape/shape", "x:look")).toBe("galatsa.shape/shape/x:look");
  });
});
