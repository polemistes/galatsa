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
});
