// SPDX-License-Identifier: GPL-3.0-or-later

// What the tests of finer data for a map have together (map-heights.spec.ts,
// map-details.spec.ts): the one map in the presentation as it is stored and as it is
// seen, the box in the map's panel, and services that answer as they are told to.

import { expect, type Page, type Route } from "@playwright/test";
import { frames } from "./text-support.ts";

export interface Made {
  readonly asset: string;
  readonly for: string;
  readonly cell?: number;
  readonly level?: number;
  readonly sources?: { credit: string; required?: true }[];
}
export interface MapData {
  readonly view: { readonly id: string; readonly center: [number, number] };
  readonly cut: Made | null;
  readonly relief: Made | null;
  readonly heightsFrom?: FetchedFrom | null;
  readonly detailsFrom?: FetchedFrom | null;
}
interface FetchedFrom {
  readonly service: string;
  readonly id: string;
}
interface Editor {
  run(command: string, args?: unknown): { ok: boolean };
  readonly live: {
    ids(): Iterable<string>;
    isGone(id: string): boolean;
    get(id: string): { type: string } | undefined;
  };
  readonly scene: { stored(id: string): { data: unknown } };
  readonly undo: { undo(): void; redo(): void; readonly undoStack: unknown[] };
  readonly derived: { readonly running: number };
  readonly services: {
    readonly imports: { running(): boolean };
    readonly camera: { set(view: object): void };
  };
  readonly renderer: {
    readonly stats: { readonly imagesIncomplete: boolean };
    screenBounds(id: string): { corners: { x: number; y: number }[] } | null;
  };
}
interface App {
  readonly state: {
    readonly document: {
      readonly session: { readonly slot: string; checkpoint(): Promise<unknown> };
    } | null;
  };
  readonly storage: {
    exportFile(slot: string): Promise<Uint8Array | null>;
    importFile(
      bytes: Uint8Array,
      about: { name: string },
    ): Promise<
      | { ok: true; session: { readonly slot: string; close(): Promise<void> } }
      | { ok: false }
    >;
  };
  restore(slot: string): Promise<unknown>;
}
export interface PageWindow {
  readonly galatsaDev: { editor(): Editor; readonly ready: Promise<App> };
}

export async function withEditor<A, T>(
  page: Page,
  act: (editor: Editor, arg: A) => T,
  arg: A,
): Promise<T> {
  return page.evaluate(
    ([source, a]) =>
      (new Function(`return (${source as string})`)() as typeof act)(
        (window as unknown as PageWindow).galatsaDev.editor(),
        a as A,
      ),
    [act.toString(), arg] as const,
  );
}

/** The one map in the presentation, as it is stored. */
export function mapData(
  page: Page,
): Promise<MapData & { id: string; undoSteps: number }> {
  return withEditor(
    page,
    (editor) => {
      const id = [...editor.live.ids()].find(
        (one) =>
          !editor.live.isGone(one) && editor.live.get(one)?.type === "galatsa.map/map",
      )!;
      const { view, cut, relief, heightsFrom, detailsFrom } = editor.scene.stored(id)
        .data as MapData;
      return {
        id,
        view,
        cut: cut ?? null,
        relief: relief ?? null,
        heightsFrom: heightsFrom ?? null,
        detailsFrom: detailsFrom ?? null,
        undoSteps: editor.undo.undoStack.length,
      };
    },
    null,
  );
}

/** Waits until nothing is fetched, made or read any more, and gives the map. */
export async function settled(page: Page) {
  await expect
    .poll(
      () =>
        withEditor(
          page,
          (editor) =>
            editor.services.imports.running() ||
            editor.derived.running > 0 ||
            editor.renderer.stats.imagesIncomplete,
          null,
        ),
      { timeout: 90_000 },
    )
    .toBe(false);
  await frames(page);
  return mapData(page);
}

/** The map on the canvas: how light each point of a grid of 160 by 90 is. */
export async function lights(page: Page): Promise<number[]> {
  await frames(page);
  return withEditor(
    page,
    (editor) => {
      const id = [...editor.live.ids()].find(
        (one) =>
          !editor.live.isGone(one) && editor.live.get(one)?.type === "galatsa.map/map",
      )!;
      const { corners } = editor.renderer.screenBounds(id)!;
      const canvas = document.querySelector<HTMLCanvasElement>(".galatsa-canvas canvas")!;
      const ratio = canvas.width / canvas.getBoundingClientRect().width;
      const [from, to] = [corners[0]!, corners[2]!];
      const [w, h] = [(to.x - from.x) * ratio, (to.y - from.y) * ratio];
      const { data, width } = canvas
        .getContext("2d")!
        .getImageData(from.x * ratio, from.y * ratio, w, h);
      return Array.from({ length: 160 * 90 }, (_, i) => {
        const x = Math.floor((((i % 160) + 0.5) / 160) * w);
        const y = Math.floor(((Math.floor(i / 160) + 0.5) / 90) * h);
        const at = 4 * (y * width + x);
        return Math.round((data[at]! + data[at + 1]! + data[at + 2]!) / 3);
      });
    },
    null,
  );
}
/** How many points of the map are not as light as they were. */
export const differing = async (page: Page, before: readonly number[]): Promise<number> =>
  (await lights(page)).filter((light, i) => light !== before[i]).length;

/** A map 40 km wide, of the program's own data. */
export async function insertMap(page: Page, center: [number, number] = [9.7, 61.55]) {
  const isIn = await withEditor(
    page,
    (editor, at) =>
      editor.run("galatsa.map/new", {
        view: {
          id: "first",
          projection: "equal-area",
          auto: true,
          center: at,
          turn: 0,
          parallels: null,
          width: 40 / 6371,
          offset: [0, 0],
        },
        rect: { x: -320, y: -180, w: 640, h: 360 },
      }).ok,
    center,
  );
  expect(isIn).toBe(true);
  await lookAtMap(page);
  return settled(page);
}

/** The camera where the whole map is seen, the same in every window. */
export const lookAtMap = (page: Page): Promise<void> =>
  withEditor(
    page,
    (editor) => editor.services.camera.set({ space: null, cx: 0, cy: 0, zoom: 1 }),
    null,
  );

/** The box of the panel that says what can be fetched, and the button that opens it. */
export const panel = (page: Page) => page.locator('[data-part="finer"]');
export const opener = (page: Page) => page.locator('[data-part="finer-open"]');
export const get = (page: Page) =>
  panel(page).getByRole("button", { name: "Get", exact: true });
export const notice = (page: Page) => page.locator(".galatsa-editor-notice");

/** The presentation as a file, as it is now. */
export const fileOf = (page: Page): Promise<number[]> =>
  page.evaluate(async () => {
    const app = await (window as unknown as PageWindow).galatsaDev.ready;
    const { session } = app.state.document!;
    await session.checkpoint();
    return [...(await app.storage.exportFile(session.slot))!];
  });

/** Opens a presentation's file in a page where the editor is open. */
export async function openFile(page: Page, file: readonly number[]): Promise<void> {
  await page.evaluate(async (bytes) => {
    const app = await (window as unknown as PageWindow).galatsaDev.ready;
    const opened = await app.storage.importFile(new Uint8Array(bytes), {
      name: "map.galatsa",
    });
    if (!opened.ok) throw new Error("not opened");
    const { slot } = opened.session;
    await opened.session.close();
    await app.restore(slot);
  }, file);
  await page.waitForFunction(() =>
    Boolean((window as unknown as PageWindow).galatsaDev.editor()),
  );
}

export const CORS = { "Access-Control-Allow-Origin": "*" };
type Answer = (route: Route, count: number) => Promise<void>;

/**
 * Answers for the services, by their hosts, and notes what each is asked for. No test asks
 * a real one for anything: whatever else leaves the page is an error.
 */
export async function answerFor<Host extends string>(
  page: Page,
  answers: Readonly<Record<Host, Answer>>,
): Promise<{
  readonly asked: Readonly<Record<Host, string[]>>;
  readonly elsewhere: string[];
}> {
  const hosts = Object.keys(answers) as Host[];
  const asked = Object.fromEntries(hosts.map((host) => [host, []])) as unknown as Record<
    Host,
    string[]
  >;
  const elsewhere: string[] = [];
  await page.route(
    ({ hostname, protocol }) => protocol.startsWith("http") && hostname !== "localhost",
    async (route) => {
      const { hostname, pathname } = new URL(route.request().url());
      const host = hosts.find((one) => one === hostname);
      if (host === undefined) {
        elsewhere.push(route.request().url());
        await route.abort();
        return;
      }
      asked[host].push(pathname);
      await answers[host](route, asked[host].length);
    },
  );
  return { asked, elsewhere };
}
