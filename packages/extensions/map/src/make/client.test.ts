// SPDX-License-Identifier: GPL-3.0-or-later

// Asking the worker for cuts (client.ts, worker.ts), with both ends here: a
// request gets its cut; one that is stopped is let go of at once, and the
// worker gives it up instead of finishing it before the next.

import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readCut } from "../cut.ts";
import { WORLD_VIEW } from "../model.ts";
import { TEST_VIEW } from "../test-world.ts";
import { CutMaker } from "./client.ts";
import type { WorkerAnswer, WorkerRequest } from "./worker.ts";

// Reading the world takes seconds on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

interface PageEnd {
  onmessage?: (event: { data: WorkerAnswer }) => void;
  postMessage(data: WorkerRequest): void;
  terminate(): void;
}
const answers: WorkerAnswer[] = [];
/** The worker that runs, as the page sees it. */
let page: PageEnd | undefined;

beforeEach(async () => {
  answers.length = 0;
  vi.stubGlobal("fetch", async (file: URL) => new Response(await readFile(file)));
  vi.stubGlobal("postMessage", (answer: WorkerAnswer) => {
    answers.push(answer);
    page?.onmessage?.({ data: answer });
  });
  await import("./worker.ts");
  const inside = (globalThis as { onmessage?: unknown }).onmessage as (event: {
    data: WorkerRequest;
  }) => void;
  // `new` gives what the function returns.
  vi.stubGlobal("Worker", function () {
    page = {
      postMessage(data) {
        const sent = structuredClone(data);
        queueMicrotask(() => inside({ data: sent }));
      },
      terminate() {
        page = undefined;
      },
    };
    return page;
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("CutMaker", () => {
  it("gets the cut it asks for, and lets go of one it no longer wants", async () => {
    const maker = new CutMaker();
    const small = {
      view: { ...TEST_VIEW, center: [10, 61] as const, width: 0.1 },
      aspect: 0.5,
      languages: ["nb"],
    };
    expect(await readCut((await maker.make(small)).bytes)).not.toBeNull();

    const stop = new AbortController();
    const world = { view: WORLD_VIEW, aspect: 0.5, languages: ["nb"] };
    const unwanted = maker.make(world, stop.signal);
    const wanted = maker.make(small);
    stop.abort();
    await expect(unwanted).rejects.toThrow("Stopped");
    expect(await readCut((await wanted).bytes)).not.toBeNull();
    // The worker gave the first up: it says so, and made nothing of it.
    await vi.waitFor(() => expect(answers).toHaveLength(3));
    expect(answers.filter((answer) => "error" in answer)).toEqual([
      { id: 1, error: expect.stringContaining("AbortError") as string },
    ]);
    await expect(maker.make(world, stop.signal)).rejects.toThrow("Stopped");
    expect(answers).toHaveLength(3);
  });

  it("gets a relief and height bands, and lets go of a relief it no longer wants", async () => {
    const maker = new CutMaker();
    const request = { view: { ...TEST_VIEW, width: 0.05 }, aspect: 0.5 };
    const relief = await maker.relief(request);
    // Two pixels to each height: 319 km.
    expect(relief).toMatchObject({ width: 344, height: 172, coarser: false });
    expect(relief.sources).toHaveLength(1);
    expect(relief.bytes.length).toBeGreaterThan(1000);
    const { bytes, coarser, sources } = await maker.bands(request);
    expect(sources).toEqual(relief.sources);
    expect((await readCut(bytes))!.layers.get("heights")!.length).toBeGreaterThan(0);
    expect(coarser).toBe(false);

    const stop = new AbortController();
    const unwanted = maker.relief({ ...request, view: TEST_VIEW }, stop.signal);
    stop.abort();
    await expect(unwanted).rejects.toThrow("Stopped");
    await vi.waitFor(() => expect(answers).toHaveLength(3));
    expect(answers[2]).toEqual({
      id: 2,
      error: expect.stringContaining("AbortError") as string,
    });
  });

  it("fails what waits when it is closed", async () => {
    const maker = new CutMaker();
    const waiting = maker.make({ view: WORLD_VIEW, aspect: 0.5, languages: ["nb"] });
    maker.dispose();
    await expect(waiting).rejects.toThrow("closed");
  });
});
