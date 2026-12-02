// SPDX-License-Identifier: GPL-3.0-or-later

// The users' memory measurement (docs/adr/0039-desktop-integration.md):
// `galatsa --measure` makes a presentation of 40 photo-like images of
// 3000 x 2000 pixels in a library of its own (it never touches the user's),
// visits each image with the camera twice, as a presentation does, and
// samples the memory of the whole program (this process and the web view's)
// four times a second. The figures are saved as JSON in the Documents
// folder's "Galatsa-maaling", and the program says where.

import { invoke } from "@tauri-apps/api/core";
import type { EditorApp } from "@galatsa/editor";
import { imageBudgetFor } from "@galatsa/renderer";

/** The number of images, and their size: photos from a camera of about 6 megapixels. */
const IMAGES = 40;
const [WIDTH, HEIGHT] = [3000, 2000];

interface Sample {
  readonly bytes: number | null;
  /** Why `bytes` is missing (a web view process not found or read). */
  readonly problem: string | null;
}

async function photos(app: EditorApp, count: number): Promise<void> {
  const editor = app.state.editor!;
  const noise = new OffscreenCanvas(WIDTH, HEIGHT);
  const data = new ImageData(WIDTH, HEIGHT);
  let s = 7;
  for (let i = 0; i < data.data.length; i += 4) {
    s = (s * 1103515245 + 12345) % 2147483648;
    data.data[i] = s & 255;
    data.data[i + 1] = (s >> 8) & 255;
    data.data[i + 2] = (s >> 16) & 255;
    data.data[i + 3] = 50;
  }
  noise.getContext("2d")!.putImageData(data, 0, 0);
  const canvas = new OffscreenCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext("2d")!;
  for (let batch = 0; batch < count / 10; batch++) {
    const files: File[] = [];
    for (let i = 0; i < 10; i++) {
      const seed = batch * 10 + i;
      const g = ctx.createLinearGradient(0, 0, WIDTH, HEIGHT);
      g.addColorStop(0, `hsl(${(seed * 47) % 360} 70% 55%)`);
      g.addColorStop(1, `hsl(${(seed * 47 + 120) % 360} 70% 35%)`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
      ctx.drawImage(noise, (seed * 13) % 40, (seed * 29) % 40);
      const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 });
      files.push(new File([blob], `photo-${seed}.jpg`, { type: "image/jpeg" }));
    }
    await editor.importFiles(files);
  }
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * Runs the measurement; with `quiet` (the app's checks), without the
 * dialogs, and returns the report instead of saving it.
 */
export async function measure(
  app: EditorApp,
  options: { quiet?: boolean; images?: number } = {},
): Promise<Record<string, unknown> | null> {
  const t = (key: string, values?: Record<string, string>) =>
    app.i18n.t(`web:${key}`, values);
  if (!options.quiet)
    await invoke("tell", {
      title: t("desktop.measure.title"),
      message: t("desktop.measure.start"),
    });
  if (app.state.editor === null) await app.newPresentation();
  const samples: { at: number; bytes: number | null; phase: string }[] = [];
  let problem: string | null = null;
  const began = performance.now();
  let phase = "start";
  const sampler = setInterval(() => {
    void invoke<Sample>("memory_sample").then((s) => {
      samples.push({ at: Math.round(performance.now() - began), bytes: s.bytes, phase });
      if (s.bytes === null && problem === null) problem = s.problem;
    });
  }, 250);
  try {
    await wait(2000);
    phase = "importing";
    await photos(app, options.images ?? IMAGES);
    phase = "settling";
    await wait(5000);
    const editor = app.state.editor!;
    const images = [...editor.live.ids()].filter(
      (id) =>
        !editor.live.isGone(id) &&
        editor.scene.element(id)?.type === "galatsa.image/image",
    );
    for (let round = 1; round <= 2; round++) {
      phase = `visit ${round}`;
      for (const id of images) {
        const bounds = editor.live.boundsIn(id, null);
        if (bounds === null) continue;
        editor.services.camera.fit(bounds, null);
        await wait(700);
      }
    }
    phase = "idle";
    await wait(5000);
  } finally {
    clearInterval(sampler);
  }
  const known = samples.map((s) => s.bytes).filter((b): b is number => b !== null);
  const report = {
    when: new Date().toISOString(),
    platform: navigator.userAgent,
    source: await invoke<string>("memory_source"),
    screen: { width: screen.width, height: screen.height, pixelRatio: devicePixelRatio },
    imageBudget: imageBudgetFor(screen, devicePixelRatio),
    images: { count: options.images ?? IMAGES, width: WIDTH, height: HEIGHT },
    peakBytes: known.length > 0 ? Math.max(...known) : null,
    problem,
    samples,
  };
  if (options.quiet) return report;
  const stamp = report.when.replace(/[:.]/g, "-");
  const path = await invoke<string>("measure_report", {
    name: `galatsa-memory-${stamp}.json`,
    json: JSON.stringify(report, null, 2),
  });
  await invoke("tell", {
    title: t("desktop.measure.title"),
    message: t("desktop.measure.done", {
      peak:
        report.peakBytes === null ? "?" : `${Math.round(report.peakBytes / 2 ** 20)} MiB`,
      path,
    }),
  });
  return null;
}
