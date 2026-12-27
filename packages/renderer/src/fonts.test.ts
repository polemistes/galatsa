// SPDX-License-Identifier: GPL-3.0-or-later

// Waiting for fonts (fonts.ts): a face of the text's script that has not
// loaded makes the text wait, also where the font set's `check` says it is
// ready (Chromium 158 with Greek, docs/adr/0032-same-text-everywhere.md).

import { describe, expect, it } from "vitest";
import { documentFontWaiter } from "./fonts.ts";

function faces(statuses: { latin: string; greek: string }) {
  const list = [
    {
      family: "Noto Sans",
      style: "normal",
      weight: "400",
      unicodeRange: "U+0000-00FF, U+0131, U+2000-206F",
      status: statuses.latin,
    },
    {
      family: '"Noto Sans"',
      style: "normal",
      weight: "400",
      unicodeRange:
        "U+0370-0377, U+037A-037F, U+0384-038A, U+038C, U+038E-03A1, U+03A3-03FF",
      status: statuses.greek,
    },
  ];
  const loads: string[] = [];
  const set = {
    check: () => true,
    load: (font: string, text?: string) => {
      loads.push(`${font}|${text}`);
      list[1]!.status = "loaded";
      return Promise.resolve([]);
    },
    [Symbol.iterator]: () => list[Symbol.iterator](),
  };
  return { set, loads };
}

const FONT = '400 1000px "Noto Sans", sans-serif';

describe("waiting for fonts", () => {
  it("waits for a face of the text's script that has not loaded, whatever check says", async () => {
    const { set, loads } = faces({ latin: "loaded", greek: "unloaded" });
    let loaded = 0;
    const waiter = documentFontWaiter(set, () => loaded++);
    expect(waiter.ready([FONT], "Hello")).toBe(true);
    expect(waiter.ready([FONT], "Γεια σου")).toBe(false);
    expect(loads).toEqual([`${FONT}|Γεια σου`]);
    await Promise.resolve();
    await Promise.resolve();
    expect(loaded).toBe(1);
    expect(waiter.ready([FONT], "Γεια σου")).toBe(true);
  });

  it("waits for a face that says error while it loads, as WebKit's do", async () => {
    const { set } = faces({ latin: "loaded", greek: "error" });
    let arrive = (): void => {};
    const arrived = new Promise<void>((resolve) => (arrive = resolve));
    const load = set.load;
    let loaded = 0;
    const waiter = documentFontWaiter(
      { ...set, load: (font, text) => arrived.then(() => load(font, text)) },
      () => loaded++,
    );
    expect(waiter.ready([FONT], "Γεια")).toBe(false);
    expect(waiter.ready([FONT], "σου")).toBe(false);
    arrive();
    await waiter.settled?.();
    expect(loaded).toBe(2);
    expect(waiter.ready([FONT], "Γεια")).toBe(true);
    expect(waiter.ready([FONT], "σου")).toBe(true);
  });

  it("asks once for each text for a face that could not be loaded, and does with the fallback", async () => {
    for (const load of [
      () => Promise.reject(new Error("no such file")),
      () => Promise.resolve([]),
    ]) {
      const { set } = faces({ latin: "loaded", greek: "error" });
      let asked = 0;
      const waiter = documentFontWaiter(
        { ...set, load: () => (asked++, load()) },
        () => {},
      );
      expect(waiter.ready([FONT], "Γεια")).toBe(false);
      await waiter.settled?.();
      expect(waiter.ready([FONT], "Γεια")).toBe(true);
      expect(waiter.ready([FONT], "Γεια")).toBe(true);
      expect(asked).toBe(1);
    }
  });

  it("does not wait for faces of another weight, style or family", () => {
    const { set } = faces({ latin: "loaded", greek: "unloaded" });
    const waiter = documentFontWaiter(set, () => {});
    expect(waiter.ready(['700 1000px "Noto Sans", sans-serif'], "Γεια")).toBe(true);
    expect(waiter.ready(['italic 400 1000px "Noto Sans", sans-serif'], "Γεια")).toBe(
      true,
    );
    expect(waiter.ready(['400 1000px "Noto Serif", serif'], "Γεια")).toBe(true);
  });

  it("says when the loads it started have settled", async () => {
    const { set } = faces({ latin: "loaded", greek: "unloaded" });
    const waiter = documentFontWaiter(set, () => {});
    expect(waiter.settled?.()).toBeNull();
    expect(waiter.ready([FONT], "Γεια")).toBe(false);
    const settled = waiter.settled?.();
    expect(settled).toBeInstanceOf(Promise);
    await settled;
    expect(waiter.settled?.()).toBeNull();
    expect(waiter.ready([FONT], "Γεια")).toBe(true);
  });
});
