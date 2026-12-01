// SPDX-License-Identifier: GPL-3.0-or-later

// The check of default shortcuts (docs/adr/0026): that it finds what it
// should (two targets on one key, on one keyboard only too; a key no press
// reaches; the browser's keys; Alt with a letter), and that the editor's own
// keys with the extensions of its tests pass it. The program's full set,
// with the routes extension, is checked in apps/web.

import { describe, expect, it } from "vitest";
import {
  LAYOUTS,
  checkShortcuts,
  presses,
  problemText,
  programBindings,
  type KeyBinding,
} from "./shortcut-check.ts";
import { testEditor } from "./test-support.ts";

function bind(...pairs: [string, string][]): KeyBinding[] {
  return pairs.map(([shortcut, target]) => ({ shortcut, target, context: "canvas" }));
}

function kinds(bindings: KeyBinding[]): string[] {
  return checkShortcuts(bindings).map((p) => p.kind);
}

describe("the check of default shortcuts", () => {
  it("passes keys that are fine on every keyboard", () => {
    expect(
      checkShortcuts(
        bind(
          ["Mod+Shift+l", "lock"],
          ["Mod+Alt+z", "something"],
          ["Shift+F10", "menu"],
          ["Delete", "delete"],
          ["r", "rectangle"],
          ["Mod+Shift+8", "bullets"],
        ),
      ).map(problemText),
    ).toEqual([]);
  });

  it("finds two targets with one shortcut, also where only one platform makes them one", () => {
    expect(kinds(bind(["Mod+e", "a"], ["Mod+E", "b"]))).toContain("duplicate");
    // Ctrl is Mod on Windows and Linux, not on macOS.
    const problems = checkShortcuts(bind(["Mod+Alt+z", "a"], ["Ctrl+Alt+z", "b"]));
    expect(problems.filter((p) => p.kind === "duplicate")).toEqual([
      {
        kind: "duplicate",
        context: "canvas",
        platform: "pc",
        shortcut: "Mod+Alt+z",
        targets: ["a", "b"],
      },
    ]);
  });

  it("finds a press that stands for two targets, on one keyboard only too", () => {
    // US: Ctrl+Shift+] gives "}".
    const us = checkShortcuts(bind(["Mod+Shift+}", "a"], ["Mod+Shift+]", "b"]));
    expect(us.some((p) => p.kind === "ambiguous" && p.layout.startsWith("US"))).toBe(
      true,
    );
    // Norwegian: Å is where [ is on a US keyboard.
    const no = checkShortcuts(bind(["Mod+å", "a"], ["Mod+[", "b"]));
    const ambiguous = no.filter((p) => p.kind === "ambiguous");
    expect(ambiguous.length).toBeGreaterThan(0);
    expect(ambiguous.every((p) => p.layout.startsWith("Norwegian"))).toBe(true);
  });

  it("finds a key that no press reaches on a keyboard", () => {
    // On a US keyboard { needs Shift, so Mod+{ is never pressed; on a
    // Norwegian one AltGr+7 gives it.
    const problems = checkShortcuts(bind(["Mod+{", "a"]));
    const layouts = problems.filter((p) => p.kind === "unreachable").map((p) => p.layout);
    expect(layouts).toContain("US, Windows and Linux");
    expect(layouts).toContain("US, macOS");
    expect(layouts).not.toContain("Norwegian, Windows and Linux");
  });

  it("finds the browser's keys, those it keeps and those not taken on purpose", () => {
    const kept = checkShortcuts(bind(["Mod+t", "a"]));
    expect(kept.some((p) => p.kind === "browser" && p.reserved)).toBe(true);
    for (const key of ["Mod+Shift+p", "Mod+Shift+n", "Mod+Shift+w", "Mod+Shift+t"])
      expect(kinds(bind([key, "a"]))).toContain("browser");
    for (const key of ["Mod+Shift+b", "Mod+Shift+Delete", "Mod+p", "F12"])
      expect(kinds(bind([key, "a"]))).toContain("browser");
    // Taken over on purpose, with a reason.
    expect(kinds(bind(["Mod+z", "undo"]))).toEqual([]);
    expect(kinds(bind(["Mod+k", "search"]))).toEqual([]);
  });

  it("finds Alt with a letter or a digit, which opens Firefox's menus (E10)", () => {
    expect(kinds(bind(["Alt+r", "a"]))).toContain("alt");
    expect(kinds(bind(["Alt+1", "a"]))).toContain("alt");
    expect(kinds(bind(["Mod+Alt+r", "a"]))).not.toContain("alt");
  });

  it("checks only the browser's keys for keys read by code of their own", () => {
    const own = (shortcut: string): KeyBinding => ({
      shortcut,
      target: "player",
      context: "presentation",
      own: true,
    });
    expect(checkShortcuts([own("/")]).map((p) => p.kind)).toEqual(["browser", "browser"]);
    expect(checkShortcuts([own("Shift+="), own("PageDown")])).toEqual([]);
  });

  it("simulates AltGr, Option and dead keys", () => {
    const no = LAYOUTS.find((l) => l.name === "Norwegian, Windows and Linux")!;
    const all = [...presses(no)];
    expect(
      all.some((p) => p.key === "[" && p.code === "Digit8" && p.altGraph && p.ctrlKey),
    ).toBe(true);
    expect(all.some((p) => p.key === "Dead" && p.code === "BracketRight")).toBe(true);
    const mac = LAYOUTS.find((l) => l.name === "US, macOS")!;
    expect(
      [...presses(mac)].some((p) => p.code === "KeyZ" && p.altKey && p.key !== "z"),
    ).toBe(true);
    // AltGr+E gives € on a Norwegian keyboard on Windows and Linux.
    expect(
      all.some((p) => p.code === "KeyE" && p.altGraph && !p.shiftKey && p.key === "€"),
    ).toBe(true);
  });

  it("finds a tool's own key that takes a key of the keyboard map not on purpose", () => {
    const tool = (shortcut: string, shadows: string[]): KeyBinding => ({
      shortcut,
      target: "tool (key)",
      context: "canvas",
      shadows,
    });
    const map = bind(["ArrowLeft", "pan-left"], ["Mod+g", "group"]);
    // Taken on purpose.
    expect(checkShortcuts([...map, tool("ArrowLeft", ["pan-left"])])).toEqual([]);
    // Not.
    const problems = checkShortcuts([...map, tool("Mod+G", [])]);
    expect(problems.map((p) => p.kind)).toEqual(["duplicate", "duplicate"]);
    // A tool's key is checked against the browser's keys too.
    expect(checkShortcuts([tool("Mod+t", [])]).map((p) => p.kind)).toContain("browser");
  });
});

describe("the editor's keys", () => {
  it("pass the check with the extensions of the tests", () => {
    const { editor } = testEditor();
    const bindings = programBindings(editor.host);
    const problems = checkShortcuts(bindings);
    editor.dispose();
    expect(problems.map(problemText)).toEqual([]);
    // The tools' own keys and a text being edited are among them.
    expect(bindings.some((b) => b.target === "galatsa.select/select (ArrowLeft)")).toBe(
      true,
    );
    expect(
      bindings.some((b) => b.context.startsWith("text of ") && b.target === "text:end"),
    ).toBe(true);
  });

  it("find a key of a text being edited that would end the editing's own", () => {
    const text = (shortcut: string, target: string): KeyBinding => ({
      shortcut,
      target,
      context: "text",
    });
    // A command on Mod+A while a text is edited would meet the browser's
    // select all of the text.
    expect(
      checkShortcuts([text("Mod+a", "text:select-all"), text("Mod+A", "bold")]).map(
        (p) => p.kind,
      ),
    ).toContain("duplicate");
  });
});
