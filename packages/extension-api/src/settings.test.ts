// SPDX-License-Identifier: GPL-3.0-or-later

// The document's settings as element types read them (docs/adr/0023): only
// the keys a type lists, and copies that no reader can change the document
// through.

import { initDocument, roots, setSetting } from "@galatsa/core/ydoc";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { documentSettings } from "./element-ops.ts";
import {
  defineElementView,
  readsSetting,
  settingValue,
  typeSettings,
} from "./element-type.ts";
import { ViewHost } from "./host.ts";
import { EXTENSION_API_VERSION, type Label } from "./ids.ts";
import { defineViewExtension } from "./extension.ts";

describe("settings for element types", () => {
  it("a key is read where it is listed, or under a prefix ending in a dot", () => {
    expect(readsSetting(["a.b."], "a.b.c")).toBe(true);
    expect(readsSetting(["a.b."], "a.bc")).toBe(false);
    expect(readsSetting(["a.b"], "a.b")).toBe(true);
    expect(readsSetting(["a.b"], "a.b.c")).toBe(false);
  });

  it("a type gets only the keys it lists", () => {
    const all = (key: string) => `value of ${key}`;
    const filtered = typeSettings({ settings: ["mine."] }, all);
    expect(filtered("mine.x")).toBe("value of mine.x");
    expect(filtered("other.x")).toBeUndefined();
    expect(typeSettings({}, all)("mine.x")).toBeUndefined();
  });

  it("the host hands a type only its own settings", () => {
    const seen: unknown[] = [];
    const host = new ViewHost();
    expect(
      host.load([
        defineViewExtension({
          id: "t",
          version: "0.0.0",
          api: EXTENSION_API_VERSION,
          elementTypes: [
            defineElementView({
              name: "x",
              label: "common:test" as Label,
              typeVersion: 1,
              settings: ["t.look."],
              read: (_d, _v, _r, settings) => {
                seen.push(settings?.("t.look.a"), settings?.("core.background"));
                return null;
              },
              draw() {},
            }),
          ],
        }),
      ]),
    ).toEqual([]);
    host.read({ type: "t/x", typeVersion: 1, data: {} }, (key) => key);
    expect(seen).toEqual(["t.look.a", undefined]);
  });

  it("a reader gets a copy of what the document holds", () => {
    const doc = new Y.Doc();
    initDocument(doc);
    setSetting(doc, "t.look.list", { colours: ["#000000"] });
    const value = documentSettings({ doc })("t.look.list") as { colours: string[] };
    value.colours.push("#ffffff");
    expect(roots(doc).settings.get("t.look.list")).toEqual({ colours: ["#000000"] });
    expect(settingValue(3)).toBe(3);
    expect(settingValue(undefined)).toBeUndefined();
  });
});
