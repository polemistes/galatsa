// SPDX-License-Identifier: GPL-3.0-or-later

// Media beside the file in a browser (docs/adr/0069): in Chromium, whose
// File System Access API can pick a folder, the video and the image file go
// into a folder
// beside the presentation file when the user turns the choice on in "Files
// in the presentation", and the file is saved without it; opened again,
// the file asks for access to the folder, and after it the video is there
// without being read in; "Pack into one file" writes a new file with the
// video in it; turning the choice off puts it back in the file, and the
// folder keeps its file. In Firefox, which can only save one file, the
// dialog says so. The file and folder are in the origin private file
// system, which the pickers are made to return.
//
// Runs in the "chromium" and "editor-firefox" projects.

import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./playwright.config.ts";

const PAGE = `http://localhost:${WEB_PORT}/?lang=en`;
const CLIP = new URL("./fixtures/media/clip.webm", import.meta.url);

interface DevApp {
  state: {
    editor: {
      importFiles(files: File[]): Promise<boolean>;
      importing: boolean;
    } | null;
    document: {
      state: {
        status: {
          media: {
            folder: string;
            reachable: boolean;
            missing: unknown[];
          } | null;
        };
        savingFile: boolean;
      };
      saveFile(): Promise<{ ok: boolean } | null>;
    } | null;
  };
}

type W = Window & { galatsaDev: { app(): DevApp | null } };

/** Before the page's scripts: the pickers return files and folders of the origin private file system. */
function pickers(): void {
  const w = window as unknown as Record<string, unknown>;
  if (typeof w["showSaveFilePicker"] !== "function") return;
  w["showSaveFilePicker"] = async (options: { suggestedName: string }) => {
    const root = await navigator.storage.getDirectory();
    // The presentation is "Talk.galatsa"; a packed copy keeps its own name.
    const name = options.suggestedName.includes("(")
      ? options.suggestedName
      : "Talk.galatsa";
    return root.getFileHandle(name, { create: true });
  };
  w["showOpenFilePicker"] = async () => {
    const root = await navigator.storage.getDirectory();
    return [await root.getFileHandle("Talk.galatsa")];
  };
  w["showDirectoryPicker"] = async () => {
    const root = await navigator.storage.getDirectory();
    return root.getDirectoryHandle("Talk media", { create: true });
  };
}

async function start(page: Page): Promise<void> {
  await page.addInitScript(pickers);
  await page.goto(PAGE);
  await page.waitForFunction(
    () => Boolean((window as unknown as W).galatsaDev?.app()?.state.editor),
    null,
    { timeout: 90_000 },
  );
  const bytes = [...readFileSync(CLIP)];
  await page.evaluate(async (b) => {
    const editor = (window as unknown as W).galatsaDev.app()!.state.editor!;
    // An image file large enough to have reduced versions (from 384 pixels).
    const canvas = document.createElement("canvas");
    canvas.width = 800;
    canvas.height = 600;
    const ctx = canvas.getContext("2d")!;
    // Noise, so that the reduced versions are smaller than the original.
    const pixels = ctx.createImageData(800, 600);
    for (let i = 0; i < pixels.data.length; i++)
      pixels.data[i] = i % 4 === 3 ? 255 : Math.floor(Math.random() * 256);
    ctx.putImageData(pixels, 0, 0);
    const png = await new Promise<Blob>((done) =>
      canvas.toBlob((p) => done(p!), "image/png"),
    );
    await editor.importFiles([
      new File([new Uint8Array(b)], "clip.webm", { type: "video/webm" }),
      new File([png], "red.png", { type: "image/png" }),
    ]);
    for (let i = 0; i < 200 && editor.importing; i++)
      await new Promise((done) => setTimeout(done, 50));
  }, bytes);
}

/** The names in a file of the origin private file system that is a zip (its central directory is plain text). */
async function opfs(page: Page, path: string[]): Promise<string | null> {
  return page.evaluate(async (parts) => {
    let dir = await navigator.storage.getDirectory();
    for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
    try {
      const file = await (await dir.getFileHandle(parts.at(-1)!)).getFile();
      return new TextDecoder("latin1").decode(await file.arrayBuffer());
    } catch {
      return null;
    }
  }, path);
}

async function folderNames(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle("Talk media");
    const out: string[] = [];
    for await (const [name] of (
      dir as unknown as { entries(): AsyncIterable<[string, unknown]> }
    ).entries())
      out.push(name);
    return out.sort();
  });
}

async function openFiles(page: Page) {
  await page.locator('[data-id="editor/export-menu"]').click();
  await page.getByRole("menuitem", { name: "Files in the presentation …" }).click();
  const box = page.getByRole("dialog", { name: "Files in the presentation" });
  await expect(box).toBeVisible();
  return box;
}

const media = (page: Page) =>
  page.evaluate(
    () => (window as unknown as W).galatsaDev.app()!.state.document!.state.status.media,
  );

const idle = (page: Page) =>
  expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as W).galatsaDev.app()!.state.document?.state.savingFile ??
          true,
      ),
    )
    .toBe(false);

test("in Chromium the video goes into a folder beside the file, is found again with access, packs into one file and comes back", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Only Chromium can pick a folder");
  test.setTimeout(120_000);
  await start(page);
  await page.evaluate(() =>
    (window as unknown as W).galatsaDev.app()!.state.document!.saveFile(),
  );

  const box = await openFiles(page);
  await expect(box.locator('[data-id="assets-media-total"]')).toContainText(
    "1 video or sound file",
  );
  await expect(box.locator('[data-id="assets-media-small"]')).toBeVisible();
  await box.locator('[data-action="media-beside"]').check();
  await expect.poll(() => media(page).then((m) => m?.folder)).toBe("Talk media");
  await idle(page);
  // Both media files go beside; the file keeps the image's reduced versions.
  const names = await folderNames(page);
  expect(names).toHaveLength(2);
  const id = names.find((name) => name.endsWith(".webm"))!.slice(0, -5);
  const image = names.find((name) => name.endsWith(".png"))!.slice(0, -4);
  const beside = (await opfs(page, ["Talk.galatsa"]))!;
  expect(beside).not.toContain(`assets/${id}`);
  expect(beside).not.toContain(`assets/${image}`);
  expect(beside).toContain(`previews/${image}/`);
  expect(beside).toContain('"external"');
  await box.getByRole("button", { name: "Close" }).click();

  // Opened again: the browser must be let into the folder.
  await page.locator('[data-id="editor/open-file"]').click();
  await expect.poll(() => media(page).then((m) => m?.reachable)).toBe(false);
  const card = page.locator('[data-id="media-status"]');
  await expect(card).toContainText("cannot reach the folder “Talk media”");
  await card.getByRole("button", { name: "Give access to the folder" }).click();
  await expect.poll(() => media(page)).toMatchObject({ reachable: true, missing: [] });
  await expect(card).toHaveCount(0);

  // Pack into one file: a new file with the video in it; the folder as it was.
  const again = await openFiles(page);
  await again.locator('[data-action="media-pack"]').click();
  await expect
    .poll(() => opfs(page, ["Talk (one file).galatsa"]).then((s) => s ?? ""))
    .toContain(`assets/${id}`);
  expect(await opfs(page, ["Talk (one file).galatsa"])).toContain(`assets/${image}`);
  await idle(page);
  expect(await opfs(page, ["Talk.galatsa"])).toBe(beside);

  // Turned off: back in the file; the folder keeps its file.
  await again.locator('[data-action="media-one"]').check();
  await expect.poll(() => media(page)).toBeNull();
  await idle(page);
  const back = (await opfs(page, ["Talk.galatsa"]))!;
  expect(back).toContain(`assets/${id}`);
  expect(back).toContain(`assets/${image}`);
  expect(await folderNames(page)).toEqual(names);
});

test("in Firefox the dialog says that the browser saves one file only", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "firefox", "Firefox has no folder picker");
  await start(page);
  const box = await openFiles(page);
  await expect(box.locator('[data-id="assets-media-one-only"]')).toContainText(
    "can only save the presentation as one file",
  );
  await expect(box.locator('[data-action="media-beside"]')).toHaveCount(0);
});
