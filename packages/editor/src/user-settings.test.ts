// SPDX-License-Identifier: GPL-3.0-or-later

// The user's settings: defaults, values kept across a new start of the
// program, values that are not valid read as the default, and listeners.

import { describe, expect, it } from "vitest";
import {
  MOTION_SETTING,
  NAVIGATION_SETTING,
  UserSettings,
  booleanSetting,
  memorySettingsStorage,
  numberSetting,
  START_PANEL_WIDTH_SETTING,
  stringListSetting,
  type SettingsStorage,
} from "./user-settings.ts";

describe("the user's settings", () => {
  it("start at their defaults: the mouse, and motion as the system says", () => {
    const settings = new UserSettings(memorySettingsStorage());
    expect(settings.get(NAVIGATION_SETTING)).toBe("mouse");
    expect(settings.get(MOTION_SETTING)).toBe("system");
  });

  it("are kept for the next start, together, and tell listeners of a change", () => {
    const storage = memorySettingsStorage();
    const settings = new UserSettings(storage);
    let told = 0;
    const stop = settings.subscribe(() => told++);
    settings.set(NAVIGATION_SETTING, "trackpad");
    settings.set(MOTION_SETTING, "reduce");
    // The same value again is no change.
    settings.set(MOTION_SETTING, "reduce");
    expect(told).toBe(2);
    stop();
    settings.set(MOTION_SETTING, "allow");
    expect(told).toBe(2);
    const again = new UserSettings(storage);
    expect(again.get(NAVIGATION_SETTING)).toBe("trackpad");
    expect(again.get(MOTION_SETTING)).toBe("allow");
    expect(JSON.parse(storage.read()!)).toEqual({
      navigation: "trackpad",
      motion: "allow",
    });
  });

  it("are shared by tabs: a change does not undo another tab's, and is taken in by the others", () => {
    // One localStorage, two tabs; the browser tells the tab that did not write.
    let text: string | null = null;
    const watchers = new Set<() => void>();
    const tab = (): SettingsStorage => {
      let own: (() => void) | null = null;
      return {
        read: () => text,
        write(next) {
          text = next;
          for (const changed of watchers) if (changed !== own) changed();
        },
        watch(changed) {
          own = changed;
          watchers.add(changed);
          return () => watchers.delete(changed);
        },
      };
    };
    const a = new UserSettings(tab());
    const b = new UserSettings(tab());
    let toldB = 0;
    b.subscribe(() => toldB++);
    a.set(NAVIGATION_SETTING, "trackpad");
    // B shows A's choice at once.
    expect(b.get(NAVIGATION_SETTING)).toBe("trackpad");
    expect(toldB).toBe(1);
    // B's change keeps A's.
    b.set(MOTION_SETTING, "allow");
    expect(JSON.parse(text!)).toEqual({ navigation: "trackpad", motion: "allow" });
    expect(a.get(MOTION_SETTING)).toBe("allow");
    // A change written while B did not hear of it is still kept by B's next write.
    text = JSON.stringify({ navigation: "mouse", motion: "allow" });
    b.set(MOTION_SETTING, "reduce");
    expect(JSON.parse(text)).toEqual({ navigation: "mouse", motion: "reduce" });
    expect(b.get(NAVIGATION_SETTING)).toBe("mouse");
    // Disposed, a tab no longer follows.
    a.dispose();
    b.set(NAVIGATION_SETTING, "trackpad");
    expect(a.get(NAVIGATION_SETTING)).toBe("mouse");
    b.dispose();
  });

  it("read what is not a value of a setting as its default", () => {
    for (const text of ["not json", "[1,2]", "null", '"mouse"']) {
      const settings = new UserSettings(memorySettingsStorage(text));
      expect(settings.get(NAVIGATION_SETTING)).toBe("mouse");
    }
    const settings = new UserSettings(
      memorySettingsStorage('{"navigation":"pen","motion":7}'),
    );
    expect(settings.get(NAVIGATION_SETTING)).toBe("mouse");
    expect(settings.get(MOTION_SETTING)).toBe("system");
    expect(() => settings.set(NAVIGATION_SETTING, "pen" as "mouse")).toThrow();
  });

  it("take settings of other kinds: on or off, and numbers within bounds", () => {
    const flag = booleanSetting("test.flag", false);
    const width = numberSetting("test.width", 280, 200, 600);
    const storage = memorySettingsStorage('{"test.width":9000,"test.flag":"yes"}');
    const settings = new UserSettings(storage);
    expect(settings.get(flag)).toBe(false);
    expect(settings.get(width)).toBe(600);
    settings.set(flag, true);
    settings.set(width, 320);
    const again = new UserSettings(storage);
    expect(again.get(flag)).toBe(true);
    expect(again.get(width)).toBe(320);
  });

  it("take lists of strings, leaving out what is not one, and the panels' widths within bounds", () => {
    const list = stringListSetting("test.list");
    const storage = memorySettingsStorage(
      '{"test.list":["a",3,"b","a"],"panels.startWidth":50}',
    );
    const settings = new UserSettings(storage);
    expect(settings.get(list)).toEqual(["a", "b"]);
    expect(settings.get(START_PANEL_WIDTH_SETTING)).toBe(200);
    settings.set(list, ["c"]);
    expect(new UserSettings(storage).get(list)).toEqual(["c"]);
    expect(
      new UserSettings(memorySettingsStorage('{"test.list":"a"}')).get(list),
    ).toEqual([]);
  });
});
