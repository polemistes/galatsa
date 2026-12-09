// SPDX-License-Identifier: GPL-3.0-or-later

// The library, part 2 (docs/adr/0044-library-part-2.md): folders and tags,
// templates, reusables, and reading another presentation without opening it.

import { assetIdOf } from "@galatsa/format";
import { lineageOf, roots } from "@galatsa/core/ydoc";
import { describe, expect, it } from "vitest";
import type { StorageSession } from "./session.ts";
import type { OpenResult } from "./storage.ts";
import { addBox, blobOf, bytesOf, machine, program } from "./test-helpers.ts";

function opened(result: OpenResult): StorageSession {
  if (!result.ok) throw new Error(`open failed: ${result.problem.code}`);
  return result.session;
}

describe("folders, tags and templates", () => {
  it("keeps a folder and tags beside a presentation, and lists them", async () => {
    const p = program(machine());
    const s = await p.storage.create({ title: "Talk" });
    addBox(s.doc);
    await s.close();
    expect(
      await p.storage.setLibraryInfo(s.slot, {
        folder: "  Teaching   2027 ",
        tags: ["Greek", "greek", " ", "Week 3"],
      }),
    ).toBe(true);
    const [listed] = await p.storage.list();
    expect(listed).toMatchObject({
      folder: "Teaching 2027",
      tags: ["Greek", "Week 3"],
      template: false,
    });
    // A session writing its description does not touch them.
    const again = opened(await p.storage.open(s.slot));
    addBox(again.doc);
    await again.close();
    expect((await p.storage.list())[0]).toMatchObject({ folder: "Teaching 2027" });
    expect(await p.storage.setLibraryInfo(s.slot, { tags: [] })).toBe(true);
    expect((await p.storage.list())[0]).toMatchObject({
      folder: "Teaching 2027",
      tags: [],
    });
  });

  it("refuses a presentation that is not there", async () => {
    const p = program(machine());
    expect(await p.storage.setLibraryInfo("nothing", { folder: "x" })).toBe(false);
  });

  it("makes a template of a presentation, and a new, independent presentation of a template", async () => {
    const p = program(machine());
    const s = await p.storage.create({ title: "Lesson" });
    addBox(s.doc);
    await s.close();
    const template = await p.storage.saveAsTemplate(s.slot);
    expect(template).not.toBeNull();
    const made = await p.storage.newFromTemplate(template!, { title: "Lesson 4" });
    expect(made).not.toBeNull();
    const list = await p.storage.list();
    expect(list.find((d) => d.slot === template)?.template).toBe(true);
    expect(list.find((d) => d.slot === s.slot)?.template).toBe(false);
    const fresh = list.find((d) => d.slot === made)!;
    expect(fresh.template).toBe(false);
    expect(fresh.title).toBe("Lesson 4");
    const t = opened(await p.storage.open(template!));
    const n = opened(await p.storage.open(made!));
    expect(lineageOf(n.doc)).not.toBe(lineageOf(t.doc));
    expect(roots(n.doc).meta.get("id")).not.toBe(roots(t.doc).meta.get("id"));
    expect(roots(n.doc).elements.size).toBe(roots(t.doc).elements.size);
    // Independent: a change to the new one leaves the template as it was.
    addBox(n.doc);
    await n.close();
    await t.close();
    const t2 = opened(await p.storage.open(template!));
    expect(roots(t2.doc).elements.size).toBe(1);
  });

  it("does not tidy away a template or a filed presentation, however empty", async () => {
    const p = program(machine());
    const a = await p.storage.create();
    const b = await p.storage.create();
    await a.close();
    await b.close();
    await p.storage.setLibraryInfo(a.slot, { template: true });
    await p.storage.setLibraryInfo(b.slot, { folder: "Later" });
    expect(await p.storage.tidy()).toEqual([]);
  });
});

describe("reusables", () => {
  it("keeps elements with the bytes of their images, lists, reads, renames and deletes them", async () => {
    const p = program(machine());
    const bytes = new Uint8Array([1, 2, 3, 4, 5]);
    const id = await assetIdOf(bytes);
    const fragment = {
      elements: {},
      roots: [],
      stops: {},
      routes: {},
      fallbackViews: {},
      assets: {},
    };
    const kept = await p.storage.addReusable({
      name: " Logo ",
      fragment,
      assets: new Map([[id, blobOf(bytes)]]),
      picture: new Uint8Array([9]),
    });
    expect(kept).toMatchObject({ name: "Logo" });
    expect((await p.storage.reusables()).map((r) => r.name)).toEqual(["Logo"]);
    const read = await p.storage.readReusable(kept!.id);
    expect(read?.fragment).toEqual(fragment);
    expect([...read!.assets.keys()]).toEqual([id]);
    expect(await p.storage.reusablePicture(kept!.id)).toEqual(new Uint8Array([9]));
    // A paste of it finds its image there.
    expect(await bytesOf((await p.storage.findAsset(id))?.blob)).toEqual(bytes);
    expect(await p.storage.renameReusable(kept!.id, "Logo, blue")).toBe(true);
    expect((await p.storage.reusables())[0]!.name).toBe("Logo, blue");
    expect(await p.storage.deleteReusable(kept!.id)).toBe(true);
    expect(await p.storage.reusables()).toEqual([]);
    expect(await p.storage.findAsset(id)).toBeNull();
  });

  it("puts an image used by a reusable once into each presentation it goes into", async () => {
    const m = machine();
    const p = program(m);
    const bytes = new Uint8Array(1000).fill(7);
    const id = await assetIdOf(bytes);
    await p.storage.addReusable({
      name: "Picture",
      fragment: {},
      assets: new Map([[id, blobOf(bytes)]]),
      picture: null,
    });
    for (const title of ["One", "Two"]) {
      const s = await p.storage.create({ title });
      for (let i = 0; i < 2; i++) {
        // What the editor does after a paste: bytes it does not have are found and kept.
        if (!(await s.hasAsset(id))) {
          const found = await p.storage.findAsset(id, s.slot);
          await s.putAsset(found!.blob);
        }
      }
      await s.close();
      const stored = [...m.store.data.keys()].filter((key) =>
        key.startsWith(`doc/${s.slot}/a/`),
      );
      expect(stored).toEqual([`doc/${s.slot}/a/${id}`]);
    }
  });
});

describe("another presentation, not opened", () => {
  it("is read without a session and without writing", async () => {
    const m = machine();
    const p = program(m);
    const s = await p.storage.create({ title: "Source" });
    const box = addBox(s.doc);
    await s.close();
    const before = new Map(m.store.data);
    const snapshot = await p.storage.readDocument(s.slot);
    expect(Object.keys(snapshot!.elements)).toEqual([box]);
    expect(new Map(m.store.data)).toEqual(before);
    expect(await p.storage.readDocument("nothing")).toBeNull();
  });
});
