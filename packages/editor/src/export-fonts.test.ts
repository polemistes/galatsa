// SPDX-License-Identifier: GPL-3.0-or-later

// What the export host gives an exporter that carries a presentation whole
// (the HTML file, F2-03): the program's font files, read from the page's
// rules; the stored reduced versions of images; and a file that waits for
// Save with its size shown.

import type { AssetId } from "@galatsa/core";
import {
  EXTENSION_API_VERSION,
  defineViewExtension,
  messageKey,
} from "@galatsa/extension-api";
import {
  defineEditExtension,
  type ExportContext,
  type ExporterDefinition,
  type ExportInput,
  type FontFile,
} from "@galatsa/extension-api/editing";
import type { PreviewFacts } from "@galatsa/format";
import { defineMessages } from "@galatsa/i18n";
import { memoryFile } from "@galatsa/storage";
import { afterEach, describe, expect, it } from "vitest";
import { sessionAssetStore, type AssetAccess } from "./assets.ts";
import type { Editor } from "./editor.ts";
import { fontFaceSources, pageFonts, woff2Url } from "./export-fonts.ts";
import { loadExtensions } from "./extensions.ts";
import { testEditor, testI18n } from "./test-support.ts";

/** A `@font-face` rule as a browser's CSSOM gives it. */
function faceRule(descriptors: Record<string, string>) {
  return {
    cssText: "@font-face { … }",
    style: { getPropertyValue: (name: string) => descriptors[name] ?? "" },
  };
}

describe("the page's fonts", () => {
  it("finds the WOFF2 file of a src, resolved against the sheet", () => {
    expect(
      woff2Url(
        'url("./files/a-latin-400.woff2") format("woff2"), url(./files/a.woff) format("woff")',
        "https://x.test/assets/index.css",
      ),
    ).toBe("https://x.test/assets/files/a-latin-400.woff2");
    expect(woff2Url("url(b.woff2)", "https://x.test/")).toBe("https://x.test/b.woff2");
    expect(woff2Url('url(a.woff) format("woff")', "https://x.test/")).toBeNull();
    expect(woff2Url("local(Arial)", "https://x.test/")).toBeNull();
  });

  it("reads the faces of the rules, through imports and groups, and skips what it cannot read", () => {
    const imported = {
      href: "https://x.test/fonts/noto.css",
      cssRules: [
        faceRule({
          "font-family": '"Noto Sans"',
          "font-weight": "700",
          "font-style": "italic",
          src: 'url("files/s-700i.woff2") format("woff2")',
          "unicode-range": "U+0-FF, U+131",
        }),
      ],
    };
    const foreign = {
      href: "https://cdn.test/x.css",
      get cssRules(): never {
        throw new Error("SecurityError");
      },
    };
    const sources = fontFaceSources(
      [
        {
          href: null,
          cssRules: [
            { cssText: "@import url(noto.css)", styleSheet: imported },
            {
              cssText: "@media screen { … }",
              cssRules: [
                faceRule({
                  "font-family": "'Noto Serif'",
                  "font-weight": "normal",
                  "font-style": "normal",
                  src: "url(/f/serif.woff2)",
                }),
              ],
            },
            { cssText: "body { color: red }", style: { getPropertyValue: () => "" } },
          ],
        },
        foreign,
      ],
      "https://x.test/app/",
    );
    expect(sources).toEqual([
      {
        family: "Noto Sans",
        weight: "700",
        style: "italic",
        unicodeRange: "U+0-FF, U+131",
        url: "https://x.test/fonts/files/s-700i.woff2",
      },
      {
        family: "Noto Serif",
        weight: "400",
        style: "normal",
        url: "https://x.test/f/serif.woff2",
      },
    ]);
  });

  it("gives each file once, and reads it when asked", async () => {
    const rule = faceRule({ "font-family": "Noto Sans", src: "url(a.woff2)" });
    const loaded: string[] = [];
    const fonts = pageFonts(
      {
        baseURI: "https://x.test/",
        styleSheets: [
          { href: null, cssRules: [rule, rule] },
        ] as unknown as StyleSheetList,
      },
      (url) => {
        loaded.push(url);
        return Promise.resolve(new Uint8Array([1, 2]));
      },
    );
    const files = await fonts.files();
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({
      family: "Noto Sans",
      weight: "400",
      mediaType: "font/woff2",
    });
    expect(loaded).toEqual([]);
    expect(await files[0]!.bytes()).toEqual(new Uint8Array([1, 2]));
    expect(loaded).toEqual(["https://x.test/a.woff2"]);
  });
});

describe("the session's reduced versions", () => {
  it("lists them smallest first and reads one", async () => {
    const id = `sha256-${"cd".repeat(32)}` as AssetId;
    const stored: PreviewFacts[] = [
      { width: 512, height: 256, mediaType: "image/webp" },
      { width: 256, height: 128, mediaType: "image/webp" },
    ];
    const access: AssetAccess = {
      putAsset: () => Promise.resolve(id),
      getAsset: () => Promise.resolve(new Blob([new Uint8Array([9])])),
      putPreviews: () => Promise.resolve(),
      previewFacts: () => Promise.resolve(stored),
      getPreview: (_id, facts) => Promise.resolve(new Uint8Array([facts.width / 256])),
    };
    const store = sessionAssetStore(access);
    expect((await store.versions(id)).map((v) => v.width)).toEqual([256, 512]);
    expect(await store.version(id, stored[0]!)).toEqual(new Uint8Array([2]));
    expect(
      await store.version(id, { width: 1, height: 1, mediaType: "image/gif" }),
    ).toBeUndefined();
  });
});

const messages = defineMessages("test.whole", {
  nb: { whole: "Hel", file: "Fil" },
  en: { whole: "Whole", file: "File" },
});

let seen: { input: ExportInput; context: ExportContext } | null = null;

const whole: ExporterDefinition = {
  name: "whole",
  label: messageKey(messages, "whole"),
  quick: true,
  fileType: {
    label: messageKey(messages, "file"),
    mediaTypes: ["text/html"],
    extensions: ["html"],
  },
  scopes: ["canvas"],
  sizeBeforeSave: true,
  async write(input, output, context) {
    seen = { input, context };
    await output.write(new Uint8Array(1234));
    return { notices: [] };
  },
};

const extension = defineEditExtension({
  view: defineViewExtension({
    id: "test.whole",
    version: "0.1.0",
    api: EXTENSION_API_VERSION,
    messages: [messages],
  }),
  contributes: { exporters: [whole] },
});

const open: Editor[] = [];
afterEach(() => {
  for (const e of open.splice(0)) e.dispose();
  seen = null;
});

describe("an export whose size is shown before saving", () => {
  it("waits for Save with its size, and gets the host's fonts and versions", async () => {
    const i18n = testI18n();
    const loaded = loadExtensions(i18n, [extension]);
    const asked: string[] = [];
    const file = memoryFile("x");
    const font: FontFile = {
      family: "Noto Sans",
      weight: "400",
      style: "normal",
      mediaType: "font/woff2",
      bytes: () => Promise.resolve(new Uint8Array()),
    };
    const fonts = { files: () => Promise.resolve([font]) };
    const { editor } = testEditor({
      i18n,
      host: loaded.host,
      exportOptions: {
        noRenderer: true,
        fonts,
        pickTarget: (name) => {
          asked.push(name);
          return Promise.resolve(file);
        },
      },
    });
    open.push(editor);
    editor.exports.open({ exporter: "test.whole/whole" });
    expect(await editor.exports.start(editor.exports.initialChoice()!)).toBe(false);
    expect(editor.exports.state).toMatchObject({ phase: "ready", size: 1234 });
    expect(asked).toEqual([]);
    expect(await editor.exports.save()).toBe(true);
    expect(asked).toHaveLength(1);
    expect(seen!.context.fonts).toBe(fonts);
    // The reduced versions where the editor's store has them (none here).
    expect(seen!.input.assets.get).toBeTypeOf("function");
  });
});
