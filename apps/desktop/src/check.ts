// SPDX-License-Identifier: GPL-3.0-or-later

// Checks run inside the desktop app, for scripts/desktop-check.ts and the
// desktop workflow in GitHub (docs/adr/0036-desktop-shell.md). The app is
// started with GALATSA_CHECK=<check> and GALATSA_CHECK_OUT=<file>; the result
// is written there as JSON ({ ok, ... }), and the app ends, except after
// "work", where the script kills it.
//
// - contract: `checkBackendContract` against the store on the file system.
// - flow: a presentation made, saved as the file GALATSA_CHECK_FILE through
//   the program's own save, changed, saved there again (in place, after the
//   check that the file did not change elsewhere), then opened from the
//   file: everything is there.
// - given: started with a file on the command line, that file is open.
// - work: a presentation made and stored, then the script kills the app.
// - recover: the next start offers that work.
// - keep: a value (GALATSA_CHECK_VALUE) put in localStorage, where the page
//   keeps its settings; kept: the next start reads it there.
// - present: a presentation started, as the Present button does: the window
//   goes to full screen, the page still answers and draws, the presentation
//   lies over the page (its style sheet is in force), and the window comes
//   back out of full screen.
// - notes: the notes open as a window when the script presses S (Linux);
//   notes-direct: "Present with notes window" run as a command, where the
//   script cannot press a key.
// - undo-key: Ctrl+Z pressed for real (by the script: xdotool on Linux,
//   PowerShell on Windows) takes back the last step.
// - mode: advanced mode switched on (docs/adr/0047), and on macOS checked in
//   the menu bar's Mode menu; mode-kept: the next start is in advanced mode.
// - adjust: an image file made black and white (docs/adr/0051) is grey on
//   the canvas once its version with the colour matrix is made (where it
//   was made, the worker or at once, is told).
// - pdf: a PDF of three pages imported (docs/adr/0054) is three frames with
//   their pages: pdf.js's worker and the files it reads run under the app's
//   rules (a print colour on each page makes it read a colour profile),
//   and the page may compile WebAssembly, which pdf.js decodes with.
// - map: a map made as the user makes one, with the name of a place and Enter
//   (docs/adr/0074): the worker and the map data that come with the app are
//   found under its rules, and it is made without any network. Of the fine
//   data, which lies beside the program (docs/adr/0081); with "coarse" in
//   GALATSA_CHECK_VALUE there is none (a Linux package without
//   galatsa-map-data), and the map is made of the coarse, with a word about
//   it both before the view is taken and after.
// - pptx: a PowerPoint file of two slides imported (docs/adr/0055) is two
//   frames with their titles and a path through them with the notes: the
//   reader, loaded on first use, runs under the app's rules.
// - media: a video in WebM and one in MP4 imported (docs/adr/0064); which
//   of them the machine plays is told, and one that plays has its still
//   picture and plays on the canvas.
// - play: a measurement (docs/adr/0068): the test videos played from the
//   program's server, a Blob URL, and in a build for the measurement the
//   app's own URL scheme and a file address; and a long video
//   (GALATSA_CHECK_FILE) played to its end, with the program's memory.
// - pieces: a measurement (docs/adr/0065): 64 MiB written to the store and
//   read back in calls of 1, 4 and 8 MiB, and written as JSON numbers (as
//   Tauri's postMessage fallback carries bytes), in MB a second; and an
//   asset of 64 MiB through the store's Blob operations, checked.
// - large: a measurement (docs/adr/0067): the file GALATSA_CHECK_FILE (one
//   large asset, made by bench/src/large-file.ts) opened, saved over itself,
//   and opened again, each timed, with the whole program's memory sampled
//   meanwhile; the script then reads the saved file and checks the asset.
// - beside, beside-again, beside-missing: media beside the file
//   (docs/adr/0069), see `beside`.

import { invoke } from "@tauri-apps/api/core";
import { addAsset, addElement, roots } from "@galatsa/core/ydoc";
import { MODE_SETTING, type EditorApp } from "@galatsa/editor";
import { macMenuReady } from "./integration.ts";
import { StorageSession, useFilePickers } from "@galatsa/storage";
import { checkBackendContract } from "@galatsa/storage/testing";
import { writeZip } from "@galatsa/format";
import { probeMedia } from "@galatsa/renderer";
import { desktopBackend, pathTarget } from "./platform.ts";

/**
 * What the page's Content-Security-Policy has refused since the check began.
 * Nothing of the page's own may be refused: a refused style sheet leaves what
 * it styles unseen or out of place (the presentation ran under the editor),
 * so any refusal fails the check.
 */
const refused: string[] = [];

async function report(result: Record<string, unknown>, exit = true): Promise<void> {
  const told = refused.length > 0 ? { ...result, ok: false, refused } : result;
  await invoke("check_report", { result: JSON.stringify(told), exit });
}

/** How fast pieces of an asset go to the store and back (docs/adr/0065). */
async function pieces(): Promise<Record<string, unknown>> {
  const total = 64 * 1024 * 1024;
  const bytes = new Uint8Array(total);
  for (let i = 0; i < total; i++) bytes[i] = (i * 31 + (i >> 13)) & 0xff;
  const blob = new Blob([bytes]);
  const rate = (count: number, ms: number) => Math.round((count / 1e6 / ms) * 1000);
  const measured: Record<string, number> = {};
  const backend = desktopBackend();
  for (const mib of [1, 4, 8]) {
    const size = mib * 1024 * 1024;
    const key = `measure/pieces-${mib}`;
    let started = performance.now();
    const write = await invoke<number | null>("store_begin", { key });
    if (write === null) throw new Error(`${key} is there already`);
    for (let at = 0; at < total; at += size) {
      const piece = new Uint8Array(
        await blob.slice(at, Math.min(total, at + size)).arrayBuffer(),
      );
      await invoke("store_append", piece, { headers: { "x-write": String(write) } });
    }
    if (!(await invoke<boolean>("store_commit", { write })))
      throw new Error(`${key} was not made`);
    measured[`write${mib}MiB`] = rate(total, performance.now() - started);
    started = performance.now();
    let same = true;
    for (let at = 0; at < total; at += size) {
      const piece = await backend.readRange(key, at, Math.min(total, at + size));
      if (piece === undefined || piece.length !== Math.min(size, total - at))
        throw new Error(`${key} read short at ${at}`);
      if (
        piece[0] !== bytes[at] ||
        piece[piece.length - 1] !== bytes[at + piece.length - 1]
      )
        same = false;
    }
    measured[`read${mib}MiB`] = rate(total, performance.now() - started);
    if (!same) throw new Error(`${key} read back other bytes`);
    // As the postMessage fallback carries a body: JSON numbers; 16 MiB.
    const jsonTotal = 16 * 1024 * 1024;
    const json = await invoke<number | null>("store_begin", { key: `${key}-json` });
    if (json === null) throw new Error(`${key}-json is there already`);
    started = performance.now();
    for (let at = 0; at < jsonTotal; at += size)
      await invoke("store_append", Array.from(bytes.subarray(at, at + size)), {
        headers: { "x-write": String(json) },
      });
    measured[`writeJson${mib}MiB`] = rate(jsonTotal, performance.now() - started);
    await invoke("store_abort", { write: json });
    await backend.remove([key]);
  }
  // The store's own operations, with the piece size the app uses.
  let started = performance.now();
  if (!(await backend.createBlob("measure/blob", blob))) throw new Error("not made");
  const created = rate(total, performance.now() - started);
  started = performance.now();
  const back = await backend.readBlob("measure/blob");
  const read = rate(total, performance.now() - started);
  const again = new Uint8Array(await back!.arrayBuffer());
  const whole = again.length === total && again.every((b, i) => b === bytes[i]);
  await backend.remove(["measure/blob"]);
  return { ok: whole, mbPerSecond: measured, createBlob: created, readBlob: read };
}

/** The whole program's memory, sampled every quarter second: the highest seen. */
function memoryPeak(): { peak(): number | null; stop(): void } {
  let peak: number | null = null;
  const sample = (): void => {
    void invoke<{ bytes: number | null }>("memory_sample").then(
      (s) => {
        if (s.bytes !== null) peak = Math.max(peak ?? 0, s.bytes);
      },
      () => undefined,
    );
  };
  sample();
  const timer = setInterval(sample, 250);
  return { peak: () => peak, stop: () => clearInterval(timer) };
}

/**
 * A large file opened, saved over itself (the file it was opened from), and
 * opened again (docs/adr/0067): times in milliseconds, and the program's
 * memory before and at its highest during each, in MiB.
 */
async function large(app: EditorApp): Promise<Record<string, unknown>> {
  const file = await invoke<string | null>("check_file");
  if (file === null) throw new Error("GALATSA_CHECK_FILE is not set");
  const mib = (bytes: number | null) =>
    bytes === null ? null : Math.round(bytes / 2 ** 20);
  const settle = () => new Promise((done) => setTimeout(done, 1000));
  // A store that has been used (the portable edition's one) starts on the
  // library or its offers, not in a presentation.
  if (app.state.editor === null) await app.newPresentation();
  await until(() => app.state.editor);
  await settle();
  const base = await invoke<{ bytes: number | null }>("memory_sample");
  const timed = async <T>(work: () => Promise<T>) => {
    const memory = memoryPeak();
    const began = performance.now();
    try {
      const value = await work();
      return { value, ms: Math.round(performance.now() - began), peak: memory.peak() };
    } finally {
      memory.stop();
    }
  };
  let progressSeen = 0;
  const stop = app.subscribe((state) => {
    if (state.reading !== null)
      progressSeen = Math.max(progressSeen, state.reading.percent);
  });
  const opened = await timed(() => app.openFile(pathTarget(file)));
  stop();
  if (!opened.value.ok) throw new Error(`open: ${opened.value.problem.code}`);
  const doc = await until(() => app.state.document);
  await settle();
  let savePercent = 0;
  const stopSave = doc.subscribe((state) => {
    if (state.savePercent !== null)
      savePercent = Math.max(savePercent, state.savePercent);
  });
  // In place: over the file it was opened from.
  const saved = await timed(() => doc.saveFile());
  stopSave();
  if (saved.value === null || !saved.value.ok)
    throw new Error(`save: ${JSON.stringify(saved.value)}`);
  await settle();
  const again = await timed(() => app.openFile(pathTarget(file)));
  if (!again.value.ok) throw new Error(`open again: ${again.value.problem.code}`);
  return {
    ok: progressSeen > 0 && savePercent > 0,
    openMs: opened.ms,
    saveMs: saved.ms,
    openAgainMs: again.ms,
    baseMiB: mib(base.bytes),
    peakOpenMiB: mib(opened.peak),
    peakSaveMiB: mib(saved.peak),
    peakOpenAgainMiB: mib(again.peak),
    openProgress: progressSeen,
    saveProgress: savePercent,
    notices: saved.value.notices.map((n) => n.code),
  };
}

async function until<T>(get: () => T | null | undefined, ms = 30_000): Promise<T> {
  const end = performance.now() + ms;
  for (;;) {
    const value = get();
    if (value !== null && value !== undefined) return value;
    if (performance.now() > end) throw new Error("timed out");
    await new Promise((done) => setTimeout(done, 50));
  }
}

/**
 * What the notes check found: the notes as a window of the system's
 * (`notes-…`) that the page drew into, or the notes over the presentation
 * (the window was refused).
 */
async function notesFound(tries: number): Promise<Record<string, unknown>> {
  let labels: string[] = [];
  for (let i = 0; i < tries; i++) {
    labels = await invoke<string[]>("window_labels");
    if (labels.some((l) => l.startsWith("notes-"))) break;
    if (document.querySelector(".gn-blocked") !== null) break;
    await new Promise((done) => setTimeout(done, 100));
  }
  const opened = labels.some((l) => l.startsWith("notes-"));
  const screens = await invoke<unknown[]>("screens");
  // The page draws into the window: the same name finds it again.
  let drawn = false;
  let styled = false;
  let title = "";
  for (let i = 0; opened && i < 50 && !drawn; i++) {
    const notes = window.open("", "galatsa-notes");
    drawn = notes?.document.querySelector(".gn-map-frame") !== null && notes !== null;
    title = notes?.document.title ?? "";
    // The notes' own style sheet is in force in the window (see `covering`).
    const root = notes?.document.querySelector(".gn") ?? null;
    styled = root !== null && notes?.getComputedStyle(root).display === "flex";
    if (!drawn) await new Promise((done) => setTimeout(done, 100));
  }
  return {
    ok: opened && drawn && styled,
    labels,
    drawn,
    styled,
    title,
    screens: screens.length,
    // The notes over the presentation: the window was refused.
    fallback: document.querySelector(".gn-blocked") !== null,
    presenting: document.querySelector(".galatsa-player") !== null,
  };
}

/**
 * Whether the presentation is what the window shows: the player's own style
 * sheet is in force, so it lies over the page and fills the window, and the
 * middle of the window is the player's. A policy that refuses the sheet (the
 * page's Content-Security-Policy, which the app's shell can make stricter
 * than it is written) leaves the player unstyled below the editor: the
 * presentation runs unseen, and the editor under it takes no keys.
 */
function covering(): Record<string, unknown> {
  const player = document.querySelector<HTMLElement>(".galatsa-player");
  if (player === null) return { covers: false };
  const position = getComputedStyle(player).position;
  const box = player.getBoundingClientRect();
  const filled = box.width >= window.innerWidth && box.height >= window.innerHeight;
  const middle = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
  const onTop = middle !== null && player.contains(middle);
  return { covers: position === "fixed" && filled && onTop, position, filled, onTop };
}

/** Live elements of the open document, by type. */
function elementTypes(app: EditorApp): string[] {
  const editor = app.state.editor;
  if (editor === null) return [];
  return [...editor.live.ids()]
    .filter((id) => !editor.live.isGone(id))
    .map((id) => editor.scene.element(id)?.type ?? "?")
    .sort();
}

/** A new presentation with a frame, a text and a slide. */
async function makePresentation(app: EditorApp, words: string): Promise<void> {
  if (app.state.editor === null) await app.newPresentation();
  const editor = await until(() => app.state.editor);
  const run = (command: string, args: unknown) => {
    const result = editor.run(command, args);
    if (!result.ok) throw new Error(`${command}: ${JSON.stringify(result)}`);
    return result.value;
  };
  const frame = run("galatsa.basics/frame", {
    rect: { x: 0, y: 0, w: 1600, h: 900 },
    style: "rect",
  }) as string;
  run("galatsa.text/insert", {
    x: 100,
    y: 100,
    w: 1200,
    scale: 1,
    parent: frame,
    text: words,
  });
  run("galatsa.routes/add-stops-from-elements", { ids: [frame] });
}

async function flow(app: EditorApp): Promise<Record<string, unknown>> {
  const file = await invoke<string | null>("check_file");
  if (file === null) throw new Error("GALATSA_CHECK_FILE is not set");
  await makePresentation(app, "Blåbær og καλημέρα");
  const doc = await until(() => app.state.document);
  // The program's own save, to the check's file instead of a dialog.
  useFilePickers({
    open: async () => pathTarget(file),
    save: async () => pathTarget(file),
  });
  const first = await doc.saveAsFile();
  if (first === null || !first.ok) throw new Error(`save as: ${JSON.stringify(first)}`);
  const editor = await until(() => app.state.editor);
  editor.run("galatsa.text/insert", { x: 100, y: 500, text: "Second" });
  const second = await doc.saveFile();
  if (second === null || !second.ok)
    throw new Error(`save in place: ${JSON.stringify(second ?? doc.state)}`);
  const saved = elementTypes(app);
  const opened = await app.openFile(pathTarget(file));
  if (!opened.ok) throw new Error(`open: ${opened.problem.code}`);
  await until(() => (app.state.editor !== editor ? app.state.editor : null));
  const reopened = elementTypes(app);
  // The window's title names the file; the file is among the recent files.
  const name = file
    .split(/[\\/]/)
    .pop()!
    .replace(/\.galatsa$/, "");
  await until(() => (document.title.includes(name) ? true : null), 5000).catch(
    () => null,
  );
  const title = document.title;
  const recent = (await invoke<{ path: string }[]>("recent_list")).map((f) => f.path);
  return {
    ok:
      JSON.stringify(saved) === JSON.stringify(reopened) &&
      title.includes(name) &&
      recent[0] === file,
    saved,
    reopened,
    title,
    recent,
  };
}

/** Started with a file on the command line: that file is the open document. */
async function given(app: EditorApp): Promise<Record<string, unknown>> {
  const file = await until(() => app.state.document?.state.file);
  return { ok: true, file, elements: elementTypes(app) };
}

async function work(app: EditorApp): Promise<Record<string, unknown>> {
  await makePresentation(app, "Work that was never saved as a file");
  const doc = await until(() => app.state.document);
  await doc.session.flush();
  return { ok: true, slot: doc.session.slot, elements: elementTypes(app) };
}

async function recover(app: EditorApp): Promise<Record<string, unknown>> {
  const offers = app.state.phase === "recovery" ? app.state.offers : [];
  return {
    ok: offers.length > 0,
    phase: app.state.phase,
    offers: offers.map((o) => ({ slot: o.slot, title: o.title })),
  };
}

const KEPT_KEY = "galatsa.check.kept";

async function keep(): Promise<Record<string, unknown>> {
  const value = await invoke<string | null>("check_value");
  if (value === null) throw new Error("GALATSA_CHECK_VALUE is not set");
  localStorage.setItem(KEPT_KEY, value);
  // Where the app keeps the settings itself (the portable edition on macOS),
  // the write is on its way; wait for it.
  await (globalThis as { __galatsaSettingsSaved?: Promise<unknown> })
    .__galatsaSettingsSaved;
  return { ok: localStorage.getItem(KEPT_KEY) === value, value };
}

/**
 * The library in the app's folder (docs/adr/0044-library-part-2.md): a
 * template made of a presentation and a new one from it, a folder and tags,
 * and a reusable kept and read back.
 */
async function library(app: EditorApp): Promise<Record<string, unknown>> {
  await makePresentation(app, "A template's words");
  const document = await until(() => app.state.document);
  const slot = document.session.slot;
  const made = await app.saveAsTemplate("Lesson");
  const listed = await app.library.list();
  const template = listed.find((d) => d.template);
  const fresh = template
    ? await app.library.newFromTemplate(template.slot, { title: "Lesson 1" })
    : null;
  const filed = await app.library.setLibraryInfo(slot, {
    folder: "Teaching",
    tags: ["greek"],
  });
  const after = await app.library.list();
  const kept = await app.storage.addReusable({
    name: "Pair",
    fragment: { roots: [] },
    assets: new Map(),
    picture: null,
  });
  const reusables = await app.storage.reusables();
  return {
    ok:
      made &&
      template !== undefined &&
      fresh !== null &&
      after.find((d) => d.slot === fresh)?.template === false &&
      filed &&
      after.find((d) => d.slot === slot)?.folder === "Teaching" &&
      kept !== null &&
      reusables.some((r) => r.name === "Pair"),
    templates: after.filter((d) => d.template).length,
    reusables: reusables.length,
  };
}

/** Advanced mode switched on, as the toolbar's switch does it; the menu on macOS follows. */
async function mode(app: EditorApp): Promise<Record<string, unknown>> {
  // The portable edition's checks share one library: with presentations in
  // it the app starts on the start page, without an editor.
  if (app.state.editor === null) await app.newPresentation();
  const editor = await until(() => app.state.editor);
  const before = editor.mode;
  editor.run("editor.shell/mode");
  const menu = await macMenuReady();
  let checked: boolean | null = null;
  if (menu !== null)
    for (let i = 0; i < 50 && checked !== true; i++) {
      checked = await menu.checked();
      if (!checked) await new Promise((done) => setTimeout(done, 100));
    }
  await (globalThis as { __galatsaSettingsSaved?: Promise<unknown> })
    .__galatsaSettingsSaved;
  const mac = /Mac/.test(navigator.platform);
  return {
    ok:
      before === "quick" &&
      editor.mode === "advanced" &&
      app.settings.get(MODE_SETTING) === "advanced" &&
      (!mac || checked === true),
    before,
    after: editor.mode,
    menu: checked,
  };
}

/** An image made black and white is drawn grey, from a version made in the worker or on the main thread. */
async function adjust(app: EditorApp): Promise<Record<string, unknown>> {
  if (app.state.editor === null) await app.newPresentation();
  const editor = await until(() => app.state.editor);
  const canvas = document.createElement("canvas");
  canvas.width = 1600;
  canvas.height = 1200;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ef4444";
  ctx.fillRect(0, 0, 1600, 1200);
  const blob = await new Promise<Blob>((done) =>
    canvas.toBlob((b) => done(b!), "image/jpeg", 0.9),
  );
  await editor.importFiles([new File([blob], "red.jpg", { type: "image/jpeg" })]);
  const id = await until(() => editor.selection[0]);
  const set = editor.run("galatsa.image/set-style", {
    ids: [id],
    key: "filter",
    value: "grayscale",
  });
  editor.services.selection.set([]);
  const b = editor.services.scene.bounds(id)!;
  const surface = document.querySelector<HTMLElement>(".galatsa-canvas")!;
  editor.services.camera.set({
    space: null,
    cx: b.x + b.w / 2,
    cy: b.y + b.h / 2,
    zoom: (surface.clientWidth * 0.8) / b.w,
  });
  const images = editor.renderer.images;
  let settled = false;
  for (let i = 0; i < 300 && !settled; i++) {
    editor.renderNow();
    settled = !editor.renderer.stats.imagesIncomplete && images?.busy === false;
    if (!settled) await new Promise((done) => setTimeout(done, 50));
  }
  editor.renderNow();
  const el = document.querySelector<HTMLCanvasElement>(".galatsa-canvas canvas")!;
  const copy = document.createElement("canvas");
  copy.width = el.width;
  copy.height = el.height;
  const c2 = copy.getContext("2d")!;
  c2.drawImage(el, 0, 0);
  const pixel = [...c2.getImageData(el.width / 2, el.height / 2, 1, 1).data];
  const [r, g, bl] = pixel as [number, number, number];
  // #ef4444 made grey with the Rec. 709 weights: 0.2126 * 239 + 0.7152 * 68
  // + 0.0722 * 68, about 104 (a JPEG's red is near).
  const grey = Math.abs(r - g) <= 3 && Math.abs(g - bl) <= 3 && Math.abs(r - 104) <= 8;
  return {
    // A small version is made at once without the worker, so whether the
    // worker was used is told, not required.
    ok: set.ok && settled && grey,
    settled,
    pixel,
    adjuster: images?.adjusterKind ?? null,
    adjusts: images?.stats.adjusts ?? null,
  };
}

/**
 * A PDF of `count` pages, written by hand: each page red, with a small
 * square in a print colour (CMYK), which pdf.js converts with a colour
 * profile in WebAssembly.
 */
function smallPdf(count: number): Uint8Array {
  const objects: string[] = ["<< /Type /Catalog /Pages 2 0 R >>", ""];
  const kids: number[] = [];
  for (let n = 1; n <= count; n++) {
    const content = "0.9 0.1 0.1 rg 0 0 400 300 re f 0 1 1 0 k 10 10 20 20 re f";
    const stream = objects.push(
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    );
    kids.push(
      objects.push(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Contents ${stream} 0 R >>`,
      ),
    );
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${count} >>`;
  let out = "%PDF-1.7\n";
  const offsets = objects.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const at of offsets) out += `${String(at).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

/** A PDF imported in the app is a frame per page, each with its page's image. */
async function pdf(app: EditorApp): Promise<Record<string, unknown>> {
  if (app.state.editor === null) await app.newPresentation();
  const editor = await until(() => app.state.editor);
  const bytes = smallPdf(3);
  const began = performance.now();
  const pasted = await editor.importFiles([
    new File([bytes as Uint8Array<ArrayBuffer>], "three.pdf", {
      type: "application/pdf",
    }),
  ]);
  const seen = [...editor.live.ids()].filter((id) => !editor.live.isGone(id));
  const frames = seen.filter((id) => editor.scene.element(id)?.type === "core/frame");
  const filled = frames.filter((frame) =>
    seen.some(
      (id) =>
        editor.live.logicalParentOf(id) === frame &&
        editor.scene.element(id)?.type === "galatsa.image/image",
    ),
  );
  // The page may compile WebAssembly ('wasm-unsafe-eval' in the app's
  // rules): pdf.js decodes JPEG 2000 and JBIG2 images and converts colour
  // profiles with it. Without it the pages are still drawn, but print
  // colours only approximately, unlike in the browsers.
  let wasm: boolean | string;
  try {
    await WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
    wasm = true;
  } catch (error) {
    wasm = String(error);
  }
  return {
    ok: pasted && frames.length === 3 && filled.length === 3 && wasm === true,
    frames: frames.length,
    filled: filled.length,
    notice: editor.notice?.message ?? null,
    ms: Math.round(performance.now() - began),
    wasm,
  };
}

/** The map tool, "Kaukasus" and Enter give a map with its data and its relief; how long each part took. */
async function map(app: EditorApp): Promise<Record<string, unknown>> {
  const isCoarse = (await invoke<string | null>("check_value")) === "coarse";
  if (app.state.editor === null) await app.newPresentation();
  const editor = await until(() => app.state.editor);
  const began = performance.now();
  editor.tools.select("galatsa.map/new-map");
  const field = await until(() =>
    document.querySelector<HTMLInputElement>('.view-panel input[role="combobox"]'),
  );
  if (isCoarse)
    await until(() => document.querySelector('.view-panel [data-part="coarser"]'));
  field.value = "Kaukasus";
  field.dispatchEvent(new Event("input", { bubbles: true }));
  field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  const found = await until(() =>
    [...editor.live.ids()].find(
      (id) => !editor.live.isGone(id) && editor.live.get(id)?.type === "galatsa.map/map",
    ),
  );
  const there = performance.now() - began;
  const stored = () =>
    editor.scene.stored(found)!.data as unknown as {
      view: { id: string };
      cut: { for: string; asset: string; coarse?: true } | null;
      relief?: { for: string; asset: string; coarse?: true } | null;
    };
  await until(() => (stored().cut?.for === stored().view.id ? true : null));
  const done = performance.now() - began;
  await until(() => (stored().relief?.for === stored().view.id ? true : null));
  const bytesOf = (asset: string): number =>
    (roots(editor.doc).assets.get(asset) as { byteLength?: number } | undefined)
      ?.byteLength ?? 0;
  const bytes = bytesOf(stored().cut!.asset);
  // The picture of the light and the shade, made of the heights that come with the app.
  const reliefBytes = bytesOf(stored().relief!.asset);
  const { cut, relief } = stored();
  const coarse = [cut?.coarse === true, relief?.coarse === true];
  const notice = editor.notice?.message ?? null;
  return {
    ok:
      bytes > 10_000 &&
      reliefBytes > 20_000 &&
      coarse.every((is) => is === isCoarse) &&
      notice === (isCoarse ? "galatsa.map:coarser" : null),
    bytes,
    reliefBytes,
    coarse,
    notice,
    noticeText: editor.notice === null ? null : JSON.stringify(editor.notice.values),
    thereMs: Math.round(there),
    doneMs: Math.round(done),
    reliefMs: Math.round(performance.now() - began),
  };
}

/** A PowerPoint file of `count` slides, written by hand: a title on each, notes on the first. */
function smallPptx(count: number): Uint8Array {
  const ns =
    'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
    'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
  const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const rels = (entries: [string, string, string][]) =>
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    entries
      .map(
        ([id, type, to]) =>
          `<Relationship Id="${id}" Type="${rel}/${type}" Target="${to}"/>`,
      )
      .join("") +
    "</Relationships>";
  const tree = (shapes: string) =>
    `<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${shapes}</p:spTree></p:cSld>`;
  const shape = (ph: string, xfrm: string, text: string) =>
    `<p:sp><p:nvSpPr><p:cNvPr id="2" name="T"/><p:cNvSpPr/><p:nvPr>${ph}</p:nvPr></p:nvSpPr>` +
    `<p:spPr>${xfrm}</p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-GB"/><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
  const files: [string, string][] = [
    [
      "[Content_Types].xml",
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`,
    ],
    ["_rels/.rels", rels([["rId1", "officeDocument", "ppt/presentation.xml"]])],
    [
      "ppt/presentation.xml",
      `<p:presentation ${ns}><p:sldIdLst>` +
        Array.from(
          { length: count },
          (_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`,
        ).join("") +
        `</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>`,
    ],
    [
      "ppt/_rels/presentation.xml.rels",
      rels(
        Array.from({ length: count }, (_, i): [string, string, string] => [
          `rId${i + 1}`,
          "slide",
          `slides/slide${i + 1}.xml`,
        ]),
      ),
    ],
    [
      "ppt/notesSlides/notesSlide1.xml",
      `<p:notes ${ns}>${tree(shape('<p:ph type="body" idx="1"/>', "", "Notes"))}</p:notes>`,
    ],
  ];
  for (let n = 1; n <= count; n++) {
    files.push([
      `ppt/slides/slide${n}.xml`,
      `<p:sld ${ns}>${tree(shape('<p:ph type="title"/>', '<a:xfrm><a:off x="838200" y="365125"/><a:ext cx="10515600" cy="1325563"/></a:xfrm>', `Slide ${n}`))}</p:sld>`,
    ]);
    if (n === 1)
      files.push([
        "ppt/slides/_rels/slide1.xml.rels",
        rels([["rId1", "notesSlide", "../notesSlides/notesSlide1.xml"]]),
      ]);
  }
  const encoder = new TextEncoder();
  return writeZip(
    files.map(([name, text]) => ({ name, data: encoder.encode(text), compress: true })),
  );
}

/** A PowerPoint file imported in the app is a frame per slide, and a path with the notes. */
async function pptx(app: EditorApp): Promise<Record<string, unknown>> {
  if (app.state.editor === null) await app.newPresentation();
  const editor = await until(() => app.state.editor);
  const began = performance.now();
  const pasted = await editor.importFiles([
    new File([smallPptx(2) as Uint8Array<ArrayBuffer>], "two.pptx", {
      type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    }),
  ]);
  const seen = [...editor.live.ids()].filter((id) => !editor.live.isGone(id));
  const frames = seen.filter((id) => editor.scene.element(id)?.type === "core/frame");
  const titled = frames.filter((frame) =>
    seen.some(
      (id) =>
        editor.live.logicalParentOf(id) === frame &&
        editor.scene.element(id)?.type === "galatsa.text/text",
    ),
  );
  const routes = Object.values(
    editor.doc.getMap("routes").toJSON() as Record<string, { entries: object }>,
  );
  const stops = Object.values(
    editor.doc.getMap("stops").toJSON() as Record<string, { notes?: string }>,
  );
  const notes = stops.some((stop) => stop.notes === "Notes");
  return {
    ok:
      pasted &&
      frames.length === 2 &&
      titled.length === 2 &&
      routes.length === 1 &&
      Object.keys(routes[0]!.entries).length === 2 &&
      notes,
    frames: frames.length,
    titled: titled.length,
    routes: routes.length,
    notes,
    notice: editor.notice?.message ?? null,
    ms: Math.round(performance.now() - began),
  };
}

/**
 * Two videos of one second, 400 by 226 (large enough for a still picture),
 * blue with a red quarter, made with FFmpeg from its colour source (so ours):
 * VP8 in WebM and H.264 in MP4, the two formats docs/adr/0064 recommends.
 *
 *   ffmpeg -f lavfi -i "color=c=0x2563eb:size=400x226:rate=10:duration=1,drawbox=x=0:y=0:w=200:h=113:color=0xdc2626:t=fill" -c:v libvpx -b:v 20k -an tiny.webm
 *   ffmpeg -f lavfi -i "color=…same…" -c:v libx264 -pix_fmt yuv420p -profile:v baseline -an -movflags +faststart tiny.mp4
 */
const TINY_VIDEOS = {
  webm: {
    type: "video/webm",
    base64:
      "GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAARKEU2bdLpNu4tTq4QVSalmU6yBoU" +
      "27i1OrhBZUrmtTrIHYTbuMU6uEElTDZ1OsggE1TbuMU6uEHFO7a1OsggQ07AEAAAAAAABZAAAAAAAAAAAAAAAAAAAA" +
      "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
      "AAAAAAAAAVSalmsirXsYMPQkBNgI1MYXZmNjMuMTYuMTAwV0GNTGF2ZjYzLjE2LjEwMESJiECPQAAAAAAAFlSua9iu" +
      "AQAAAAAAAE/XgQFzxYgE6/1lefEGXJyBACK1nIN1bmSIgQCGhVZfVlA4g4EBI+ODhAX14QDgkbCCAZC6geKagQJVsI" +
      "RVuYEBVe6BAOwBAAAAAAAAAgAAElTDZ/xzc6BjwIBnyJpFo4dFTkNPREVSRIeNTGF2ZjYzLjE2LjEwMHNz1mPAi2PF" +
      "iATr/WV58QZcZ8ihRaOHRU5DT0RFUkSHlExhdmM2My4yNC4xMDAgbGlidnB4Z8ihRaOIRFVSQVRJT05Eh5MwMDowMD" +
      "owMS4wMDAwMDAwMDAAH0O2dUJ454EAo0E2gQAAgPAbAJ0BKpAB4gAABwiFhYiFhIgCAgLElQv4D+EHKVMR4D+DX6c7" +
      "iBagf4D+AOKA/wH2/7sB/gIZcqe5D32yYie5D32ych77ZOQ+IDKgWS7Xi5OQ99tIJfS7Xi5OQ99snKHebXi5OQ99sn" +
      "IfEBlQLJdrxcnIe+2kEvpdrxcnIe+2TlDvNrxcnCkQK430jO6lIrNwT1HIrxrJP6e2TkPfbJyHvtk5D32ych77ZOQ9" +
      "9snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvrA/vrDYrncP9" +
      "2e9dZZWXtT4cTxr6U1o34cr7VNI1lc53TZN7GfGqgoX9YY6f2gedw1lrajhkKcSCJ3RRn4I6DjQADwxhTCm8gAAKOk" +
      "gQBkAJEDAA8R/AAYABhYL/QXb3/8DCRAgAFX+R1L2ITHxpAAo6WBAMgAMQMADxAQABgAGFgv9AAIgAQCB8b0KEAmPj" +
      "ehQMIF5AAAo6GBASwAMQMADxAQABgAGFgv5+gIgAEBsYz1g2t5zneMOACjoIEBkAARAwAPEBAAGAAYWC/0AAiABAIH" +
      "xvRNhOP+RrAAo6CBAfQAEQMADxAQABgAGFgv9AAIgAQCB8b0TYTj/kawAKOggQJYABEDAA8QEAAYABhYL/QACIAEAg" +
      "fG9E2E4/5GsACjoIECvAARAwAPEBAUYABhYL/QACIAEAgfG9E2E4/5GsAAo6CBAyAAEQMADxAQABgAGFgv9AAIgAQC" +
      "B8b0TYTj/kawAKOggQOEABEDAA8QEAAYABhYL/QACIAEAgfG9E2E4/5GsAAcU7trkbuPs4EAt4r3gQHxggG28IED",
  },
  mp4: {
    type: "video/mp4",
    base64:
      "AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAANObW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAA+" +
      "gAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAA" +
      "AAAAAAAAAAAAAAAAAgAAAnh0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAA+gAAAAAAAAAAAAAAAAAAA" +
      "AAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAZAAAADiAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAA" +
      "AAEAAAPoAAAAAAABAAAAAAHwbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAAAoAAAAKABVxAAAAAAALWhkbHIAAAAAAA" +
      "AAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABm21pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5m" +
      "AAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAVtzdGJsAAAAu3N0c2QAAAAAAAAAAQAAAKthdmMxAAAAAAAAAA" +
      "EAAAAAAAAAAAAAAAAAAAAAAZAA4gBIAAAASAAAAAAAAAABFUxhdmM2My4yNC4xMDAgbGlieDI2NAAAAAAAAAAAAAAA" +
      "GP//AAAAMWF2Y0MBQsAM/+EAGWdCwAzZAZH/iMBEAAADAAQAAAMAUDxQqSABAAVoy4PLIAAAABBwYXNwAAAAAQAAAA" +
      "EAAAAUYnRydAAAAAAAACPwAAAAAAAAABhzdHRzAAAAAAAAAAEAAAAKAAAEAAAAABRzdHNzAAAAAAAAAAEAAAABAAAA" +
      "HHN0c2MAAAAAAAAAAQAAAAEAAAAKAAAAAQAAADxzdHN6AAAAAAAAAAAAAAAKAAAEDAAAABoAAAALAAAACwAAAAsAAA" +
      "ALAAAACwAAAAsAAAALAAAACwAAABRzdGNvAAAAAAAAAAEAAAN+AAAAYnVkdGEAAABabWV0YQAAAAAAAAAhaGRscgAA" +
      "AAAAAAAAbWRpcmFwcGwAAAAAAAAAAAAAAAAtaWxzdAAAACWpdG9vAAAAHWRhdGEAAAABAAAAAExhdmY2My4xNi4xMD" +
      "AAAAAIZnJlZQAABIZtZGF0AAACcQYF//9t3EXpvebZSLeWLNgg2SPu73gyNjQgLSBjb3JlIDE2NSByMzIyMiBiMzU2" +
      "MDVhIC0gSC4yNjQvTVBFRy00IEFWQyBjb2RlYyAtIENvcHlsZWZ0IDIwMDMtMjAyNSAtIGh0dHA6Ly93d3cudmlkZW" +
      "9sYW4ub3JnL3gyNjQuaHRtbCAtIG9wdGlvbnM6IGNhYmFjPTAgcmVmPTMgZGVibG9jaz0xOjA6MCBhbmFseXNlPTB4" +
      "MToweDExMSBtZT1oZXggc3VibWU9NyBwc3k9MSBwc3lfcmQ9MS4wMDowLjAwIG1peGVkX3JlZj0xIG1lX3JhbmdlPT" +
      "E2IGNocm9tYV9tZT0xIHRyZWxsaXM9MSA4eDhkY3Q9MCBjcW09MCBkZWFkem9uZT0yMSwxMSBmYXN0X3Bza2lwPTEg" +
      "Y2hyb21hX3FwX29mZnNldD0tMiB0aHJlYWRzPTcgbG9va2FoZWFkX3RocmVhZHM9MSBzbGljZWRfdGhyZWFkcz0wIG" +
      "5yPTAgZGVjaW1hdGU9MSBpbnRlcmxhY2VkPTAgYmx1cmF5X2NvbXBhdD0wIGNvbnN0cmFpbmVkX2ludHJhPTAgYmZy" +
      "YW1lcz0wIHdlaWdodHA9MCBrZXlpbnQ9MjUwIGtleWludF9taW49MTAgc2NlbmVjdXQ9NDAgaW50cmFfcmVmcmVzaD" +
      "0wIHJjX2xvb2thaGVhZD00MCByYz1jcmYgbWJ0cmVlPTEgY3JmPTIzLjAgcWNvbXA9MC42MCBxcG1pbj0wIHFwbWF4" +
      "PTY5IHFwc3RlcD00IGlwX3JhdGlvPTEuNDAgYXE9MToxLjAwAIAAAAGTZYiED/EYoAAk0xwABEzjgACexJycnJycnJ" +
      "ycnJycRBMDq4gAAgSgACAREAAEDQAAQGYiCcUAAnRwycnJycnJycnJycnXXXXXXXXXXXXT09dddddddddddddddddd" +
      "dddddPT1111111111111111111111109PXXXXXXXXXXXXXXXXXXXXXXXT09dddddddddddddddddddddddPT111111" +
      "1111111111111111109PXXXXXXXXXXXFQSCmIAATAAEEhCAAFgABBnQHAEOfLDgCHPl+BwAgwqWHACDCpftVa2tra2" +
      "tra2traxaPCABEawIACFcTA4AEDBEvwOAATAKHy+ofrrrrrrrrrrrrFAAJV1111111111111111111111111111111" +
      "111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111" +
      "11111111111111111111111111111111111111111111111111114AAAABZBmjgf4CXP5/P5/P5/P5/P5/P5+A1oAA" +
      "AAB0GaVAf4BeIAAAAHQZpgP8AvEAAAAAdBmoA/wC8QAAAAB0GaoD/ALxAAAAAHQZrAP8AvEAAAAAdBmuA/wC8QAAAA" +
      "B0GbADvALxAAAAAHQZsgN8AvEA==",
  },
} as const;

/**
 * Videos in the app's web view (docs/adr/0064): each format comes in, and
 * says whether this machine plays it; one that plays gets its still picture
 * and plays on the canvas, its pictures drawn. Which formats play is told:
 * the engine's media framework decides it (GStreamer's plugins on Linux).
 */
async function media(app: EditorApp): Promise<Record<string, unknown>> {
  if (app.state.editor === null) await app.newPresentation();
  const editor = await until(() => app.state.editor);
  const doc = await until(() => app.state.document);
  const out: Record<string, unknown> = {};
  let ok = true;
  let played = 0;
  // MP4 first: a WebM drawn into the canvas on macOS taints it (below), and
  // no colours can be read from it after that.
  for (const name of ["mp4", "webm"] as const) {
    const video = TINY_VIDEOS[name];
    const bytes = Uint8Array.from(atob(video.base64), (c) => c.charCodeAt(0));
    const before = new Set(editor.live.ids());
    const pasted = await editor.importFiles([
      new File([bytes], `tiny.${name}`, { type: video.type }),
    ]);
    const id = [...editor.live.ids()].find(
      (i) => !before.has(i) && editor.scene.element(i)?.type === "galatsa.media/video",
    );
    if (!pasted || id === undefined) {
      out[name] = { imported: false, notice: editor.notice?.message ?? null };
      ok = false;
      continue;
    }
    type AssetId = Parameters<typeof doc.session.previewFacts>[0];
    const asset = editor.scene.element(id)!.data["asset"] as AssetId;
    const stills = (await doc.session.previewFacts(asset)).length;
    let state: string | undefined;
    try {
      state = await until(() => {
        const s = editor.media.state(id);
        return s === undefined || s === "loading" ? null : s;
      }, 20_000);
    } catch {
      state = editor.media.state(id) ?? "none";
    }
    // What the probe finds by itself, so that a missing still picture
    // says where it stopped.
    const probed = await probeMedia(new Blob([bytes], { type: video.type }));
    // Where it plays from: the program's server on 127.0.0.1, reading the
    // store's file, not a copy in the page (docs/adr/0068).
    const urls = editor.viewing.mediaUrls;
    const url = (await urls?.acquire(asset)) ?? "";
    urls?.release(asset);
    const fromDisk = url.startsWith("http://127.0.0.1:");
    // A format this machine plays plays from the disk; one it does not may
    // have been tried from a Blob too (docs/adr/0068).
    if (!fromDisk && state === "paused") ok = false;
    const found: Record<string, unknown> = {
      from: fromDisk ? "disk" : url.slice(0, 5),
      state,
      stills,
      probe: {
        playable: probed.playable,
        width: probed.width ?? null,
        height: probed.height ?? null,
        still: probed.still?.size ?? null,
      },
    };
    if (state === "paused") {
      editor.services.selection.set([id]);
      const placed = editor.live.get(id);
      if (placed?.size !== undefined)
        editor.fit({
          x: placed.pos.x,
          y: placed.pos.y,
          w: placed.size.w,
          h: placed.size.h,
        });
      found["still"] = await showsVideo(editor, id);
      const frames = editor.renderer.stats.frames;
      editor.run("galatsa.media/toggle-play");
      let playing = false;
      try {
        await until(() => (editor.media.state(id) === "playing" ? true : null), 10_000);
        playing = true;
      } catch {
        // Told below.
      }
      await new Promise((done) => setTimeout(done, 500));
      found["playing"] = playing;
      found["drawn"] = editor.renderer.stats.frames - frames;
      found["pictures"] = await showsVideo(editor, id);
      editor.run("galatsa.media/stop");
      // Its picture where it stands, paused and playing, not an empty box.
      // Known (docs/adr/0064): WebKit on macOS gives a WebM no picture size
      // and taints the canvas it is drawn into, so it has no still picture
      // and its colours cannot be read; that it plays is all that is checked.
      const macWebm =
        name === "webm" &&
        navigator.userAgent.includes("Mac") &&
        String(found["still"]).startsWith("SecurityError");
      if (macWebm) found["known"] = "macOS: WebM taints the canvas, no still picture";
      const seen = macWebm || (found["still"] === true && found["pictures"] === true);
      if (playing && (stills > 0 || macWebm) && seen) played += 1;
      else ok = false;
    }
    out[name] = found;
  }
  return { ok, played, ...out };
}

/**
 * Ways to play a video from the disk (docs/adr/0068), a measurement: each
 * test video played from the program's server on 127.0.0.1, from a Blob
 * URL (as before), and, in a build with the feature `measure-play`, from
 * the app's own URL scheme and from a file address. For each: whether it
 * loads and plays, and whether its colours can be read back from a canvas
 * (a canvas the engine counts as tainted gives its error). Then, with
 * GALATSA_CHECK_FILE (a presentation with one long video, made by
 * bench/src/large-file.ts make-video), that video played on the canvas to
 * its end, with the program's memory.
 */
async function play(app: EditorApp): Promise<Record<string, unknown>> {
  if (app.state.editor === null) await app.newPresentation();
  const editor = await until(() => app.state.editor);
  const out: Record<string, unknown> = {};
  let fromServer = 0;
  let played = 0;
  for (const name of ["mp4", "webm"] as const) {
    const video = TINY_VIDEOS[name];
    const bytes = Uint8Array.from(atob(video.base64), (c) => c.charCodeAt(0));
    const before = new Set(editor.live.ids());
    await editor.importFiles([new File([bytes], `tiny.${name}`, { type: video.type })]);
    const id = [...editor.live.ids()].find(
      (i) => !before.has(i) && editor.scene.element(i)?.type === "galatsa.media/video",
    );
    if (id === undefined) {
      out[name] = { imported: false };
      continue;
    }
    const asset = editor.scene.element(id)!.data["asset"] as string;
    const urls = editor.viewing.mediaUrls!;
    const server = (await urls.acquire(asset)) ?? "";
    const others = await invoke<{ scheme: string; file: string }>("media_measure_urls", {
      url: server,
    }).catch(() => null);
    const blob = URL.createObjectURL(new Blob([bytes], { type: video.type }));
    const ways: Record<string, string | undefined> = {
      server,
      blob,
      scheme: others?.scheme,
      file: others?.file,
    };
    const found: Record<string, unknown> = {};
    for (const [way, url] of Object.entries(ways))
      if (url !== undefined) found[way] = await tryPlaying(url);
    URL.revokeObjectURL(blob);
    urls.release(asset);
    const s = found["server"] as { playing?: boolean; seen?: unknown } | undefined;
    const b = found["blob"] as { playing?: boolean } | undefined;
    if (b?.playing === true) played++;
    if (s?.playing === true && b?.playing === true) fromServer++;
    out[name] = found;
  }
  // Every format this machine plays from a Blob plays from the server too.
  let ok = played > 0 && fromServer === played;
  const file = await invoke<string | null>("check_file");
  if (file !== null) {
    const long = await playLong(app, file);
    out["long"] = long;
    ok = ok && long["ended"] === true;
  }
  return { ok, ...out };
}

/** A video at `url` tried in an element of its own, unseen in the page. */
async function tryPlaying(url: string): Promise<Record<string, unknown>> {
  const el = document.createElement("video");
  el.muted = true;
  el.playsInline = true;
  el.crossOrigin = "anonymous";
  el.preload = "auto";
  Object.assign(el.style, {
    position: "fixed",
    left: "0",
    top: "0",
    width: "1px",
    height: "1px",
    opacity: "0",
    pointerEvents: "none",
  });
  document.body.append(el);
  const event = (names: string[], ms: number): Promise<string> =>
    new Promise((done) => {
      const timer = setTimeout(() => finish("timeout"), ms);
      const finish = (what: string): void => {
        clearTimeout(timer);
        for (const n of names) el.removeEventListener(n, handlers.get(n)!);
        done(what);
      };
      const handlers = new Map(names.map((n) => [n, () => finish(n)] as const));
      for (const [n, h] of handlers) el.addEventListener(n, h);
    });
  const result: Record<string, unknown> = {};
  try {
    const loaded = event(["loadeddata", "error"], 10_000);
    el.src = url;
    const how = await loaded;
    result["loaded"] = how === "loadeddata";
    if (how !== "loadeddata") {
      result["error"] = el.error ? `${el.error.code} ${el.error.message}` : how;
      return result;
    }
    try {
      await el.play();
      result["playing"] = true;
    } catch (error) {
      result["playing"] = false;
      result["error"] = String(error);
      return result;
    }
    await new Promise((done) => setTimeout(done, 600));
    const canvas = document.createElement("canvas");
    canvas.width = el.videoWidth || 1;
    canvas.height = el.videoHeight || 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(el, 0, 0, canvas.width, canvas.height);
    try {
      let red = false;
      let blue = false;
      for (let a = 1; a <= 5; a++)
        for (let c = 1; c <= 5; c++) {
          const [r, g, b] = ctx.getImageData(
            Math.floor((canvas.width * a) / 6),
            Math.floor((canvas.height * c) / 6),
            1,
            1,
          ).data;
          if (r! > 160 && g! < 90 && b! < 90) red = true;
          if (b! > 160 && r! < 90) blue = true;
        }
      result["seen"] = red && blue;
    } catch (error) {
      result["seen"] = String(error);
    }
    return result;
  } finally {
    el.pause();
    el.remove();
    el.removeAttribute("src");
    el.load();
  }
}

/**
 * The presentation in `file` opened, and its one video played on the
 * canvas, as the editor plays it, to its end: whether it got there, how
 * often it waited for data, and the program's memory before and at its
 * highest while it played, in MiB.
 */
async function playLong(app: EditorApp, file: string): Promise<Record<string, unknown>> {
  const mib = (bytes: number | null) =>
    bytes === null ? null : Math.round(bytes / 2 ** 20);
  // For comparison (GALATSA_CHECK_VALUE=blob): played as before, from a
  // Blob built in the page.
  const asBlob = (await invoke<string | null>("check_value")) === "blob";
  if (asBlob) StorageSession.prototype.playFrom = async () => undefined;
  const opened = await app.openFile(pathTarget(file));
  if (!opened.ok) return { opened: opened.problem.code };
  const editor = await until(() => app.state.editor);
  const id = await until(() =>
    [...editor.live.ids()].find(
      (i) => editor.scene.element(i)?.type === "galatsa.media/video",
    ),
  );
  const placed = editor.live.get(id);
  if (placed?.size !== undefined)
    editor.fit({ x: placed.pos.x, y: placed.pos.y, w: placed.size.w, h: placed.size.h });
  editor.services.selection.set([id]);
  const state = await until(() => {
    const s = editor.media.state(id);
    return s === undefined || s === "loading" ? null : s;
  }, 60_000).catch(() => editor.media.state(id) ?? "none");
  if (state !== "paused") return { state };
  const asset = editor.scene.element(id)!.data["asset"] as string;
  const url = (await editor.viewing.mediaUrls?.acquire(asset)) ?? "";
  editor.viewing.mediaUrls?.release(asset);
  await new Promise((done) => setTimeout(done, 2000));
  const base = await invoke<{ bytes: number | null }>("memory_sample");
  const memory = memoryPeak();
  const frames = editor.renderer.stats.frames;
  const began = performance.now();
  editor.run("galatsa.media/toggle-play");
  await until(() => (editor.media.state(id) === "playing" ? true : null), 20_000).catch(
    () => null,
  );
  const el = editor.media.elementOf(id);
  let waits = 0;
  let error: string | null = null;
  // The furthest it got: the player pauses at the end and goes back to the
  // still picture's moment, so where it stands after is not where it got.
  let furthest = 0;
  el?.addEventListener("waiting", () => waits++);
  el?.addEventListener("timeupdate", () => {
    furthest = Math.max(furthest, el.currentTime);
  });
  el?.addEventListener("error", () => (error = `${el.error?.code} ${el.error?.message}`));
  const duration = editor.media.time(id)?.duration ?? 0;
  const limit = (Number.isFinite(duration) ? duration : 600) * 1500 + 60_000;
  let lastAt = 0;
  let stuckSince = performance.now();
  let playedFor = 0;
  while (performance.now() - began < limit && error === null) {
    await new Promise((done) => setTimeout(done, 250));
    if (editor.media.state(id) !== "playing") break;
    playedFor = performance.now() - began;
    if (furthest > lastAt) {
      lastAt = furthest;
      stuckSince = performance.now();
    } else if (performance.now() - stuckSince > 30_000) break;
  }
  memory.stop();
  const ended = error === null && duration > 0 && furthest >= duration - 1;
  return {
    url: url.startsWith("http://127.0.0.1:") ? "server" : url.slice(0, 5),
    ended,
    seconds: Math.round(playedFor / 1000),
    furthest,
    duration,
    state: editor.media.state(id) ?? null,
    waits,
    error,
    drawn: editor.renderer.stats.frames - frames,
    baseMiB: mib(base.bytes),
    peakMiB: mib(memory.peak()),
  };
}

/**
 * Whether the canvas shows the test video where it stands: its red quarter
 * and its blue among 25 points inside it (a few tries over a second). A film
 * strip, or nothing drawn (an engine that draws no pictures from the video),
 * has neither. The error, if the canvas may not be read.
 */
async function showsVideo(
  editor: EditorApp["state"]["editor"] & object,
  id: string,
): Promise<boolean | string> {
  for (let n = 0; n < 10; n++) {
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const b = editor.renderer.screenBounds(id);
    const el = document.querySelector<HTMLCanvasElement>(".galatsa-canvas canvas");
    const ctx = el?.getContext("2d");
    if (!b || !el || !ctx) return false;
    const xs = b.corners.map((p) => p.x);
    const ys = b.corners.map((p) => p.y);
    const x0 = Math.min(...xs);
    const y0 = Math.min(...ys);
    const w = Math.max(...xs) - x0;
    const h = Math.max(...ys) - y0;
    const k = el.width / el.getBoundingClientRect().width;
    let red = false;
    let blue = false;
    try {
      ctx.getImageData(0, 0, 1, 1);
    } catch (error) {
      // A canvas the engine counts as tainted by the video: said, not thrown.
      return String(error);
    }
    for (let a = 1; a <= 5; a++)
      for (let c = 1; c <= 5; c++) {
        const [r, g, bl] = ctx.getImageData(
          Math.floor((x0 + (w * a) / 6) * k),
          Math.floor((y0 + (h * c) / 6) * k),
          1,
          1,
        ).data;
        if (r! > 160 && g! < 90 && bl! < 90) red = true;
        if (bl! > 160 && r! < 90) blue = true;
      }
    if (red && blue) return true;
    await new Promise((done) => setTimeout(done, 100));
  }
  return false;
}

/**
 * Media beside the file in the app (docs/adr/0069), in three runs the
 * script starts on the same file (GALATSA_CHECK_FILE), moving and hiding
 * the folder between them:
 *
 * - "beside": a presentation with a video (put in without decoding it: the
 *   check needs no media engine) saved with the choice on: the folder
 *   "<file> media" beside the file holds the video, the file does not.
 * - "beside-again" (the script moved the file and the folder together):
 *   opened from the file, the folder is reached and nothing is missing; the
 *   video is not copied into the store; it plays from the program's server
 *   (a video element reads its length there); a change is saved, and the
 *   script sees that the media file was not written again.
 * - "beside-missing" (the script hid the folder): opened, the status says the
 *   folder is not reached and names the video; a save keeps the reference
 *   and the folder's name, and puts nothing new in the file.
 */
async function beside(app: EditorApp, step: string): Promise<Record<string, unknown>> {
  const file = await invoke<string | null>("check_file");
  if (file === null) throw new Error("GALATSA_CHECK_FILE is not set");
  useFilePickers({
    open: async () => pathTarget(file),
    save: async () => pathTarget(file),
  });
  // A store that has been used (the portable edition's one) starts on the
  // library or its offers, not in a presentation.
  if (app.state.editor === null) await app.newPresentation();
  await until(() => app.state.editor);
  if (step === "beside") {
    const doc = await until(() => app.state.document);
    const video = TINY_VIDEOS.webm;
    const bytes = Uint8Array.from(atob(video.base64), (c) => c.charCodeAt(0));
    const id = await doc.session.putAsset(new Blob([bytes], { type: video.type }));
    addAsset(doc.session.doc, id, {
      mediaType: video.type,
      byteLength: bytes.length,
      name: "tiny.webm",
    });
    addElement(doc.session.doc, {
      type: "galatsa.media/video",
      x: 0,
      y: 0,
      size: { w: 400, h: 226 },
      data: { asset: id },
    });
    const saved = await doc.keepMedia("beside");
    if (saved === null || !saved.ok) throw new Error(`save: ${JSON.stringify(saved)}`);
    const media = doc.state.status.media;
    const listed = await doc.session.mediaFolder?.list();
    return {
      ok:
        media?.folder !== undefined &&
        media.reachable &&
        media.missing.length === 0 &&
        listed?.get(id) === bytes.length,
      id,
      folder: media?.folder ?? null,
      where: media?.where ?? null,
    };
  }
  const opened = await app.openFile(pathTarget(file));
  if (!opened.ok) throw new Error(`open: ${opened.problem.code}`);
  const doc = await until(() => app.state.document);
  const media = doc.state.status.media;
  const ids = [...roots(doc.session.doc).assets.keys()];
  const id = ids[0] as Parameters<typeof doc.session.playFrom>[0];
  if (step === "beside-missing") {
    const saved = await doc.saveFile();
    return {
      ok:
        media !== null &&
        !media.reachable &&
        media.missing.length === 1 &&
        saved !== null &&
        saved.ok &&
        doc.state.status.media?.folder === media.folder,
      media,
      notices: saved?.ok ? saved.notices.map((n) => n.code) : saved,
    };
  }
  // Not read in: the store has no copy of the video.
  const stored = await desktopBackend().size(`doc/${doc.session.slot}/a/${id}`);
  // Played from the folder: a video element given the server's address
  // reads its length (the page's rules let media, not fetch, reach it).
  const address = await doc.session.playFrom(id, "video/webm");
  let duration: number | string = "no address";
  if (address !== undefined) {
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    duration = await new Promise<number | string>((done) => {
      const timer = setTimeout(() => done("no answer"), 20_000);
      video.onloadedmetadata = () => (clearTimeout(timer), done(video.duration));
      video.onerror = () => (clearTimeout(timer), done(`error ${video.error?.code}`));
      video.src = address.url;
    });
    video.removeAttribute("src");
    video.load();
    address.release();
  }
  const editor = await until(() => app.state.editor);
  editor.run("galatsa.text/insert", { x: 100, y: 500, text: "Changed" });
  const saved = await doc.saveFile();
  return {
    ok:
      media !== null &&
      media.reachable &&
      media.missing.length === 0 &&
      stored === undefined &&
      typeof duration === "number" &&
      duration > 0 &&
      saved !== null &&
      saved.ok,
    media,
    stored: stored ?? null,
    duration,
    notices: saved?.ok ? saved.notices.map((n) => n.code) : saved,
  };
}

export async function runCheck(app: EditorApp, check: string): Promise<void> {
  document.addEventListener("securitypolicyviolation", (event) => {
    refused.push(`${event.effectiveDirective} ${event.blockedURI}`);
  });
  try {
    switch (check) {
      case "contract":
        await checkBackendContract(desktopBackend(), "contract/");
        await report({ ok: true });
        return;
      case "flow":
        await report(await flow(app));
        return;
      case "mode":
        await report(await mode(app));
        return;
      case "adjust":
        await report(await adjust(app));
        return;
      case "pdf":
        await report(await pdf(app));
        return;
      case "map":
        await report(await map(app));
        return;
      case "pptx":
        await report(await pptx(app));
        return;
      case "media":
        await report(await media(app));
        return;
      case "play":
        await report(await play(app));
        return;
      case "pieces":
        await report(await pieces());
        return;
      case "large":
        await report(await large(app));
        return;
      case "beside":
      case "beside-again":
      case "beside-missing":
        await report(await beside(app, check));
        return;
      case "mode-kept": {
        if (app.state.editor === null) await app.newPresentation();
        const editor = await until(() => app.state.editor);
        await report({ ok: editor.mode === "advanced", mode: editor.mode });
        return;
      }
      case "given":
        await report(await given(app));
        return;
      case "work":
        await report(await work(app), false);
        return;
      case "present": {
        // The Present button with one screen: the player asks for full
        // screen, which the window gives (platform.ts). A window operation
        // that stops the program's main thread shows here as no result.
        await makePresentation(app, "Presenting");
        const editor = await until(() => app.state.editor);
        const before = [window.innerWidth, window.innerHeight];
        // Whether the page has the keyboard, before and in full screen
        // (told, not required: a machine without a user may give it to none).
        const focus = [document.hasFocus()];
        const began = performance.now();
        editor.run("galatsa.routes/present");
        let full = false;
        for (let i = 0; i < 100 && !full; i++) {
          full = await invoke<boolean>("is_fullscreen");
          if (!full) await new Promise((done) => setTimeout(done, 100));
        }
        const entered = Math.round(performance.now() - began);
        // The page draws: frames in one second (told, not required: a
        // window that is not seen draws none on some systems).
        let frames = 0;
        const count = (): void => {
          frames++;
          requestAnimationFrame(count);
        };
        requestAnimationFrame(count);
        await new Promise((done) => setTimeout(done, 1000));
        const presenting = document.querySelector(".galatsa-player") !== null;
        const element = document.fullscreenElement !== null;
        const seen = covering();
        focus.push(document.hasFocus());
        const size = [window.innerWidth, window.innerHeight];
        await document.exitFullscreen();
        let left = false;
        for (let i = 0; i < 100 && !left; i++) {
          left = !(await invoke<boolean>("is_fullscreen"));
          if (!left) await new Promise((done) => setTimeout(done, 100));
        }
        await report({
          ok: full && presenting && element && left && seen["covers"] === true,
          full,
          presenting,
          ...seen,
          element,
          left,
          entered,
          frames,
          before,
          size,
          focus,
        });
        return;
      }
      case "notes": {
        // The presentation's notes open as a window of the system's when the
        // presenter presses S (docs/adr/0042-presenter-screen.md). A window
        // opens only from a real key press: the script sends one (xdotool)
        // once this says it is waiting.
        await makePresentation(app, "Notes window");
        const editor = await until(() => app.state.editor);
        editor.run("galatsa.routes/present");
        await new Promise((done) => setTimeout(done, 1500));
        await report({ ok: false, waiting: true }, false);
        await report(await notesFound(200));
        return;
      }
      case "undo-key": {
        // Ctrl+Z (Cmd+Z) from the keyboard takes back the last step. The
        // script clicks the canvas and presses the keys once this says it
        // is waiting, at the canvas's middle (`at`, in the page's pixels).
        await makePresentation(app, "Undo");
        const editor = await until(() => app.state.editor);
        const canvas = await until(() => document.querySelector("canvas"));
        const box = canvas.getBoundingClientRect();
        const steps = editor.undo.undoStack.length;
        await report(
          {
            ok: false,
            waiting: true,
            at: [Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2)],
            ratio: window.devicePixelRatio,
          },
          false,
        );
        let undone = false;
        for (let i = 0; i < 300 && !undone; i++) {
          undone = editor.undo.redoStack.length > 0;
          if (!undone) await new Promise((done) => setTimeout(done, 100));
        }
        await report({
          ok: undone && editor.undo.undoStack.length === steps - 1,
          steps,
          left: editor.undo.undoStack.length,
          focus: document.hasFocus(),
        });
        return;
      }
      case "notes-direct": {
        // "Present with notes window" without a key press, where the script
        // cannot send one (Windows, macOS): the web view is asked for a
        // window while the program's main thread handles the request. A
        // program that stops there leaves only the waiting result.
        await makePresentation(app, "Notes window");
        const editor = await until(() => app.state.editor);
        await report({ ok: false, waiting: true }, false);
        editor.run("galatsa.routes/present-with-notes");
        await report(await notesFound(100));
        return;
      }
      case "measure": {
        // The users' measurement, quietly and with ten images.
        const { measure } = await import("./measure.ts");
        const made = (await measure(app, { quiet: true, images: 10 }))!;
        const peak = made["peakBytes"];
        const samples = (made["samples"] as unknown[]).length;
        const problem = made["problem"] ?? null;
        // A figure, or (where the web view's processes cannot be found, as
        // on a CI Mac) the reason there is none.
        await report({
          ok:
            samples > 0 &&
            ((typeof peak === "number" && peak > 0) || typeof problem === "string"),
          peakMiB: typeof peak === "number" ? Math.round(peak / 2 ** 20) : null,
          samples,
          problem,
        });
        return;
      }
      case "recover":
        await report(await recover(app));
        return;
      case "library":
        await report(await library(app));
        return;
      case "keep":
        await report(await keep());
        return;
      case "kept":
        await report({ ok: true, value: localStorage.getItem(KEPT_KEY) });
        return;
      default:
        await report({ ok: false, error: `unknown check ${check}` });
    }
  } catch (error) {
    await report({ ok: false, error: String(error) });
  }
}
