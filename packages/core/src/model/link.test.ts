// SPDX-License-Identifier: GPL-3.0-or-later

// Links (docs/adr/0057): only http, https and mailto addresses, and stops
// with valid ids, are links. Hostile values are read as no link.

import { describe, expect, it } from "vitest";
import { followableUrl, isLinkUrl, linkUrlOf, readLink, sameLink } from "./link.ts";

describe("links", () => {
  it("are http, https and mailto addresses only", () => {
    for (const url of [
      "https://example.com",
      "http://example.com/a?b=c#d",
      "HTTPS://EXAMPLE.COM/",
      "mailto:someone@example.com",
      "https://example.com/ø%20x",
    ])
      expect(isLinkUrl(url)).toBe(true);
    for (const url of [
      "javascript:alert(1)",
      "JavaScript:alert(1)",
      " javascript:alert(1)",
      "java\nscript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:x",
      "file:///etc/passwd",
      "https://",
      "https:///x",
      "https://exa mple.com",
      "https://example.com/\u0000",
      "https://example.com/ ",
      'https://example.com/"onmouseover=x',
      "https://example.com/<script>",
      "//example.com",
      "mailto:",
      `https://example.com/${"a".repeat(2048)}`,
      7,
      null,
    ])
      expect(isLinkUrl(url)).toBe(false);
  });

  it("are read without a throw; anything else is no link", () => {
    expect(readLink({ url: "https://example.com" })).toEqual({
      url: "https://example.com",
    });
    expect(readLink({ stop: "abc_12" })).toEqual({ stop: "abc_12" });
    for (const value of [
      { url: "javascript:alert(1)" },
      { stop: "__proto__" },
      { stop: "has space" },
      { stop: 5 },
      { url: 5 },
      {},
      [],
      "https://example.com",
      null,
      undefined,
      // Both: the address decides.
      { url: "javascript:x", stop: "a" },
    ])
      expect(readLink(value)).toBeNull();
  });

  it("take what the user wrote as an address", () => {
    expect(linkUrlOf("example.com")).toBe("https://example.com");
    expect(linkUrlOf("  example.com/side?x=1 ")).toBe("https://example.com/side?x=1");
    expect(linkUrlOf("localhost:8080/x")).toBe("https://localhost:8080/x");
    expect(linkUrlOf("someone@example.com")).toBe("mailto:someone@example.com");
    expect(linkUrlOf("http://example.com")).toBe("http://example.com");
    expect(linkUrlOf("javascript:alert(1)")).toBeNull();
    expect(linkUrlOf("data:text/html,x")).toBeNull();
    expect(linkUrlOf("two words")).toBeNull();
    expect(linkUrlOf("")).toBeNull();
  });

  it("are followed only where the browser reads them as http, https or mailto", () => {
    expect(followableUrl({ url: "https://example.com" })).toBe("https://example.com/");
    expect(followableUrl({ url: "javascript:alert(1)" })).toBeNull();
    expect(followableUrl({ stop: "a" })).toBeNull();
  });

  it("are the same when they go to the same place", () => {
    expect(sameLink({ url: "https://a.no" }, { url: "https://a.no" })).toBe(true);
    expect(sameLink({ url: "https://a.no" }, { stop: "a" })).toBe(false);
    expect(sameLink({ stop: "a" }, { stop: "a" })).toBe(true);
    expect(sameLink(null, null)).toBe(true);
    expect(sameLink(null, { stop: "a" })).toBe(false);
  });
});
