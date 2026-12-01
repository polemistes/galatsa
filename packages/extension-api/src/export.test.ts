// SPDX-License-Identifier: GPL-3.0-or-later

// What the editor's export host uses of the interface: the options' values an
// exporter gets, and the check of an exporter's declaration at load time.

import { defineMessages } from "@galatsa/i18n";
import { describe, expect, it } from "vitest";
import { EditorHost } from "./editor-host.ts";
import { EXTENSION_API_VERSION, messageKey } from "./ids.ts";
import {
  exporterProblem,
  exportOptionValues,
  optionOffered,
  optionValue,
} from "./transfer-ops.ts";
import {
  fitsInOnePiece,
  type ExporterDefinition,
  type ExportOption,
} from "./transfer.ts";

const messages = defineMessages("x", {
  nb: { a: "A", b: "B", c: "C", f: "F" },
  en: { a: "A", b: "B", c: "C", f: "F" },
});

const width: ExportOption = {
  key: "width",
  label: messageKey(messages, "a"),
  quick: true,
  control: { kind: "number", min: 16, max: 1000, step: 2 },
  default: 100,
};
const look: ExportOption = {
  key: "look",
  label: messageKey(messages, "b"),
  control: {
    kind: "select",
    options: [
      { value: "light", label: messageKey(messages, "a") },
      { value: "dark", label: messageKey(messages, "b") },
    ],
  },
  default: "light",
};
const route: ExportOption = {
  key: "notes",
  label: messageKey(messages, "c"),
  control: { kind: "toggle" },
  default: false,
  applies: (scope) => scope === "route",
};

function exporter(more: Partial<ExporterDefinition> = {}): ExporterDefinition {
  return {
    name: "e",
    label: messageKey(messages, "a"),
    fileType: {
      label: messageKey(messages, "f"),
      mediaTypes: ["a/b"],
      extensions: ["b"],
    },
    scopes: ["canvas"],
    options: [width, look, route],
    write: async () => ({ notices: [] }),
    ...more,
  };
}

describe("export options", () => {
  it("fits a value to its control, or finds none", () => {
    expect(optionValue(width, 3)).toBe(16);
    expect(optionValue(width, 5000)).toBe(1000);
    expect(optionValue(width, 101)).toBe(102);
    expect(optionValue(width, Number.NaN)).toBeUndefined();
    expect(optionValue(width, "100")).toBeUndefined();
    expect(optionValue(look, "dark")).toBe("dark");
    expect(optionValue(look, "blue")).toBeUndefined();
    expect(optionValue(route, true)).toBe(true);
    expect(optionValue(route, 1)).toBeUndefined();
  });

  it("gives every option a value: the chosen one where it is offered and fits", () => {
    const e = exporter();
    expect(
      exportOptionValues(
        e,
        { width: 200, look: "dark", notes: true },
        "advanced",
        "canvas",
      ),
    ).toEqual({ width: 200, look: "dark", notes: false });
    expect(
      exportOptionValues(e, { width: 200, look: "dark" }, "quick", "canvas"),
    ).toEqual({
      width: 200,
      look: "light",
      notes: false,
    });
    expect(exportOptionValues(e, { notes: true }, "advanced", "route")).toEqual({
      width: 100,
      look: "light",
      notes: true,
    });
    expect(exportOptionValues(e, { width: "x" }, "advanced", "canvas").width).toBe(100);
  });

  it("offers an option by mode and scope, and none whose test throws", () => {
    expect(optionOffered(look, "quick", "canvas")).toBe(false);
    expect(optionOffered(route, "advanced", "stop")).toBe(false);
    const throwing = {
      ...route,
      applies: () => {
        throw new Error("x");
      },
    };
    expect(optionOffered(throwing, "advanced", "route")).toBe(false);
  });
});

describe("an exporter's declaration", () => {
  it("is checked", () => {
    expect(exporterProblem(exporter())).toBeUndefined();
    expect(exporterProblem(exporter({ scopes: [] }))).toMatch(/no scope/);
    expect(exporterProblem(exporter({ scopes: ["canvas", "canvas"] }))).toMatch(/twice/);
    expect(
      exporterProblem(exporter({ scopes: ["page" as unknown as "canvas"] })),
    ).toMatch(/unknown scope/);
    expect(exporterProblem(exporter({ options: [width, width] }))).toMatch(/two options/);
    expect(exporterProblem(exporter({ options: [{ ...width, default: 5 }] }))).toMatch(
      /default/,
    );
    expect(
      exporterProblem(exporter({ options: [{ ...look, default: "blue" }] })),
    ).toMatch(/default/);
  });

  it("that is wrong keeps its extension from loading", () => {
    const host = new EditorHost();
    const problems = host.load([
      {
        view: {
          id: "x",
          version: "1.0.0",
          api: EXTENSION_API_VERSION,
          messages: [messages],
        },
        contributes: { exporters: [exporter({ scopes: [] })] },
      },
    ]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ code: "invalid" });
    expect(problems[0]!.detail).toMatch(/exporter e: it lists no scope/);
    expect(host.exporters()).toEqual([]);
  });

  it("that is right is offered, and found by its id", () => {
    const host = new EditorHost();
    expect(
      host.load([
        {
          view: {
            id: "x",
            version: "1.0.0",
            api: EXTENSION_API_VERSION,
            messages: [messages],
          },
          contributes: { exporters: [exporter()] },
        },
      ]),
    ).toEqual([]);
    expect(host.exporters().map((e) => e.id)).toEqual(["x/e"]);
    expect(host.exporter("x/e")?.definition.name).toBe("e");
    expect(host.exporter("x/f")).toBeUndefined();
  });
});

describe("limits", () => {
  it("say what is drawn in one piece", () => {
    const limits = { maxSide: 100, maxPixels: 1000 };
    expect(fitsInOnePiece(limits, { width: 100, height: 10 })).toBe(true);
    expect(fitsInOnePiece(limits, { width: 101, height: 1 })).toBe(false);
    expect(fitsInOnePiece(limits, { width: 50, height: 21 })).toBe(false);
  });
});
