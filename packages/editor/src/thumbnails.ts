// SPDX-License-Identifier: GPL-3.0-or-later

// The editor's thumbnail service (docs/adr/0018): pictures of regions of the
// open document, drawn by the renderer's `Thumbnails` over the document as it
// is (a scene of the live resolver without the preview of a gesture), with
// the viewing parts of the extensions, the document's images and the
// program's text. Made when the first picture is asked for; the renderer
// behind it is told of every change of the elements, and the requests are
// read again after every update of the document (a slide's region or what it
// hides may have changed).

import type { ElementData, ElementId, LiveResolver } from "@galatsa/core";
import { roots } from "@galatsa/core/ydoc";
import type { Fill, Label, ViewHost } from "@galatsa/extension-api";
import type { ThumbnailService } from "@galatsa/extension-api/editing";
import type { MessageValues } from "@galatsa/i18n";
import {
  Thumbnails,
  type ImageSource,
  type AssetBytesSource,
  type SceneAssets,
  type ThumbnailScheduler,
} from "@galatsa/renderer";
import type * as Y from "yjs";
import { EditorScene, elementsReading } from "./scene-source.ts";

export interface EditorThumbnailOptions {
  readonly doc: Y.Doc;
  readonly live: LiveResolver;
  /** What is laid over the elements' own data (`DerivedAssets.over`). */
  readonly over?: (id: ElementId) => ElementData | undefined;
  readonly host: ViewHost;
  readonly viewing: {
    readonly images?: ImageSource;
    readonly assets: SceneAssets;
    readonly assetBytes?: AssetBytesSource;
  };
  readonly t: (label: Label, values?: MessageValues) => string;
  readonly background?: Fill | null;
  readonly schedule?: ThumbnailScheduler;
}

/** The service, and how to end it with the editor. */
export interface EditorThumbnails {
  readonly service: ThumbnailService;
  /** The pictures' drawer, once one was asked for (for tests and measuring). */
  readonly current: Thumbnails | null;
  /** The canvas's background changed: the pictures are drawn again with it. */
  setBackground(background: Fill | null): void;
  /** What is laid over these elements changed: the pictures that show them are drawn again. */
  overChanged(ids: readonly ElementId[]): void;
  /** Image assets arrived or changed: the pictures that lacked them are drawn again. */
  imagesChanged(assets: readonly string[]): void;
  dispose(): void;
}

export function editorThumbnails(options: EditorThumbnailOptions): EditorThumbnails {
  let thumbnails: Thumbnails | null = null;
  const stops: Array<() => void> = [];
  let disposed = false;
  let background = options.background === undefined ? "#ffffff" : options.background;

  const make = (): Thumbnails => {
    if (thumbnails !== null) return thumbnails;
    const made = new Thumbnails({
      host: options.host,
      scene: new EditorScene(options.doc, options.live, options.over),
      ...options.viewing,
      t: options.t,
      background,
      ...(options.schedule ? { schedule: options.schedule } : {}),
    });
    stops.push(
      options.live.subscribe((changes) =>
        made.changed([...changes.added, ...changes.changed, ...changes.removed]),
      ),
    );
    // Elements whose look the document's settings define (the text styles,
    // docs/adr/0023) change with those settings.
    const settings = roots(options.doc).settings;
    const settingsChanged = (event: Y.YMapEvent<unknown>): void => {
      const ids = elementsReading(
        options.doc,
        options.live,
        options.host,
        event.keysChanged,
      );
      if (ids.length > 0) made.changed(ids);
    };
    settings.observe(settingsChanged);
    stops.push(() => settings.unobserve(settingsChanged));
    // Slides and paths are not elements: their changes come as updates.
    const update = (): void => made.refreshAll();
    options.doc.on("update", update);
    stops.push(() => options.doc.off("update", update));
    thumbnails = made;
    return made;
  };

  return {
    service: {
      watch(read, deliver) {
        if (disposed) return { shown() {}, refresh() {}, dispose() {} };
        return make().watch(read, deliver);
      },
    },
    get current() {
      return thumbnails;
    },
    setBackground(next) {
      background = next;
      thumbnails?.setBackground(next);
    },
    overChanged(ids) {
      thumbnails?.changed(ids);
    },
    imagesChanged(assets) {
      thumbnails?.imagesChanged(assets);
    },
    dispose() {
      disposed = true;
      for (const stop of stops.splice(0)) stop();
      thumbnails?.dispose();
      thumbnails = null;
    },
  };
}
