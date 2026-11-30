// SPDX-License-Identifier: GPL-3.0-or-later

// A jump to a slide while editing follows the user's setting for motion:
// always without motion, allow motion, or the system's setting (here, where
// there is no system setting, motion).

import { describe, expect, it, vi } from "vitest";
import { browserJumpEnvironment } from "./jump.ts";

describe("the user's setting for motion", () => {
  it("decides whether a jump moves the camera", () => {
    expect(browserJumpEnvironment("reduce").comfort.reducedMotion).toBe(true);
    expect(browserJumpEnvironment("allow").comfort.reducedMotion).toBe(false);
    expect(browserJumpEnvironment("system").comfort.reducedMotion).toBe(false);
    expect(browserJumpEnvironment().comfort.reducedMotion).toBe(false);
  });

  it('follows the system\'s reduced motion with "system", and not with "allow"', () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("prefers-reduced-motion: reduce"),
    }));
    try {
      expect(browserJumpEnvironment("system").comfort.reducedMotion).toBe(true);
      expect(browserJumpEnvironment().comfort.reducedMotion).toBe(true);
      expect(browserJumpEnvironment("allow").comfort.reducedMotion).toBe(false);
      expect(browserJumpEnvironment("reduce").comfort.reducedMotion).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
