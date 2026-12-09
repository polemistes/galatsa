// SPDX-License-Identifier: GPL-3.0-or-later

// Versions of a stored document (docs/adr/0043-version-history.md): which
// the program takes and keeps, named ones, restoring, a restore cut short,
// and the room fifty versions take beside a document with 200 images.

import type { DocumentSnapshot } from "@galatsa/core";
import { purgeSnapshot } from "@galatsa/core";
import { addAsset, addElement, moveElement, roots, toSnapshot } from "@galatsa/core/ydoc";
import { jsonEquals } from "@galatsa/core";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import type { StorageSession } from "./session.ts";
import type { OpenResult } from "./storage.ts";
import { addBox, blobOf, machine, nudge, program, type Machine } from "./test-helpers.ts";
import {
  AUTO_VERSION_MS,
  versionKeys,
  versionsToRemove,
  type VersionInfo,
} from "./versions.ts";

function opened(result: OpenResult): StorageSession {
  if (!result.ok) throw new Error(`open failed: ${result.problem.code}`);
  return result.session;
}

/** What a user sees of a document. */
function seen(doc: Y.Doc | DocumentSnapshot): DocumentSnapshot {
  return purgeSnapshot(doc instanceof Y.Doc ? toSnapshot(doc) : doc);
}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

function version(at: number, kind: VersionInfo["kind"] = "auto", size = 1): VersionInfo {
  return {
    id: `${String(at).padStart(13, "0")}-x${at}`,
    at,
    kind,
    name: "",
    title: "",
    size,
    restored: null,
    fingerprint: String(at),
  };
}

describe("which versions the program keeps (T23)", () => {
  const now = 1_800_000_000_000;

  it("keeps all of the last day, the newest of each day for a month, then one a week", () => {
    const versions: VersionInfo[] = [];
    // Every two hours for sixty days.
    for (let t = now - 60 * DAY; t <= now; t += 2 * 60 * MINUTE)
      versions.push(version(t));
    const removed = new Set(versionsToRemove(versions, now));
    const kept = versions.filter((v) => !removed.has(v.id));
    const lastDay = kept.filter((v) => now - v.at < DAY);
    expect(lastDay).toHaveLength(versions.filter((v) => now - v.at < DAY).length);
    const month = kept.filter((v) => now - v.at >= DAY && now - v.at < 30 * DAY);
    expect(month.length).toBeGreaterThanOrEqual(29);
    expect(month.length).toBeLessThanOrEqual(31);
    const older = kept.filter((v) => now - v.at >= 30 * DAY);
    expect(older.length).toBeGreaterThanOrEqual(4);
    expect(older.length).toBeLessThanOrEqual(6);
  });

  it("never removes a named version", () => {
    const versions = [
      version(now - 90 * DAY, "named"),
      version(now - 90 * DAY + 1, "named"),
    ];
    expect(versionsToRemove(versions, now, 0)).toEqual([]);
  });

  it("removes the oldest when they take too much room, but never the newest two", () => {
    const versions = [1, 2, 3, 4].map((i) => version(now - i * MINUTE, "auto", 10));
    expect(versionsToRemove(versions, now, 25).sort()).toEqual(
      [versions[2]!.id, versions[3]!.id].sort(),
    );
    expect(versionsToRemove(versions, now, 0)).toHaveLength(2);
  });
});

describe("versions while working", () => {
  async function work(): Promise<{
    m: Machine;
    p: ReturnType<typeof program>;
    s: StorageSession;
  }> {
    const m = machine();
    const p = program(m);
    const s = await p.storage.create({ title: "Talk" });
    return { m, p, s };
  }

  it("takes one at a checkpoint at most every ten minutes, and keeps the end of the session", async () => {
    const { m, p, s } = await work();
    const box = addBox(s.doc);
    await p.scheduler.advance(40_000);
    expect((await s.versions()).map((v) => v.kind)).toEqual(["auto"]);
    // Work for nine minutes: checkpoints, no new version.
    for (let i = 0; i < 9; i++) {
      nudge(s.doc, box, 1);
      await p.scheduler.advance(MINUTE);
    }
    expect(await s.versions()).toHaveLength(1);
    // Past ten minutes: another.
    for (let i = 0; i < 2; i++) {
      nudge(s.doc, box, 1);
      await p.scheduler.advance(MINUTE);
    }
    const two = await s.versions();
    expect(two).toHaveLength(2);
    // Three minutes more, then closing: the end replaces the newest.
    nudge(s.doc, box, 1);
    await p.scheduler.advance(3 * MINUTE);
    const end = toSnapshot(s.doc);
    expect((await s.close()).ok).toBe(true);
    const after = await program(m).storage.open(s.slot);
    const s2 = opened(after);
    const list = await s2.versions();
    expect(list).toHaveLength(2);
    expect(list[1]!.id).toBe(two[1]!.id);
    // The end of the session took the place of the version from three minutes before.
    expect(list[0]!.id).not.toBe(two[0]!.id);
    expect(list[0]!.at - two[0]!.at).toBeLessThan(AUTO_VERSION_MS);
    expect(jsonEquals(seen((await s2.readVersion(list[0]!.id))!), seen(end))).toBe(true);
  });

  it("takes one when something was only taken away (the state vector does not count it)", async () => {
    const { p, s } = await work();
    const box = addBox(s.doc);
    await p.scheduler.advance(40_000);
    expect(await s.versions()).toHaveLength(1);
    await p.scheduler.advance(20 * MINUTE);
    // A delete that only takes away (undo of an addition removes the item).
    const map = roots(s.doc).elements.get(box)!;
    s.doc.transact(() => map.delete("name"));
    await p.scheduler.advance(40_000);
    expect(await s.versions()).toHaveLength(2);
  });

  it("takes none when nothing changed since the newest", async () => {
    const { p, s } = await work();
    addBox(s.doc);
    await p.scheduler.advance(40_000);
    await p.scheduler.advance(20 * MINUTE);
    expect(await s.close()).toMatchObject({ ok: true });
    expect(await s.versions()).toHaveLength(1);
  });

  it("keeps a named version, and restores any version exactly, keeping today's first", async () => {
    const { m, p, s } = await work();
    const a = addBox(s.doc, 1, 1);
    const named = await s.saveVersion("  First draft ");
    expect(named.ok && named.version).toMatchObject({
      kind: "named",
      name: "First draft",
    });
    const first = toSnapshot(s.doc);
    moveElement(s.doc, a, 50, 50);
    addBox(s.doc, 9, 9);
    await p.scheduler.advance(40_000);
    const second = toSnapshot(s.doc);
    const id = named.ok ? named.version.id : "";
    const result = await s.restoreVersion(id);
    expect(result.ok).toBe(true);
    expect(jsonEquals(seen(s.doc), seen(first))).toBe(true);
    const list = await s.versions();
    // Today's version was kept first; the version restored is still there.
    const before = list.find((v) => v.kind === "restore")!;
    expect(before.restored).toBe(id);
    expect(list.some((v) => v.id === id)).toBe(true);
    expect(jsonEquals(seen((await s.readVersion(before.id))!), seen(second))).toBe(true);
    await s.flush();
    const s2 = opened(await program(m).storage.open(s.slot));
    expect(jsonEquals(seen(s2.doc), seen(first))).toBe(true);
  });

  it("changes nothing when the version cannot be read", async () => {
    const { m, s } = await work();
    addBox(s.doc);
    const named = await s.saveVersion("x");
    const id = named.ok ? named.version.id : "";
    const data = m.store.data.get(versionKeys.data(s.slot, id))!.slice();
    data[data.length - 1]! ^= 0xff;
    m.store.data.set(versionKeys.data(s.slot, id), data);
    const before = toSnapshot(s.doc);
    const result = await s.restoreVersion(id);
    expect(!result.ok && result.problem.code).toBe("version-unreadable");
    expect(jsonEquals(toSnapshot(s.doc), before)).toBe(true);
  });

  it("gives the state before or after when the program stops anywhere in a restore", async () => {
    let total = Number.POSITIVE_INFINITY;
    for (let stopAt = 0; stopAt <= total; stopAt++) {
      const m = machine();
      const p = program(m);
      const s = await p.storage.create({ title: "Cut" });
      const a = addBox(s.doc, 1, 1);
      const named = await s.saveVersion("v");
      const id = named.ok ? named.version.id : "";
      const v = toSnapshot(s.doc);
      moveElement(s.doc, a, 70, 70);
      addBox(s.doc, 3, 3);
      await s.flush();
      const now = toSnapshot(s.doc);
      let ops = 0;
      m.store.beforeOperation = async (operation) => {
        if (operation === "read" || operation === "list") return;
        if (ops++ === stopAt) p.crash(s);
      };
      await s.restoreVersion(id).catch(() => undefined);
      await s.flush().catch(() => undefined);
      m.store.beforeOperation = null;
      if (!p.backend.killed) {
        total = ops;
        p.crash(s);
      }
      const s2 = opened(await program(m).storage.open(s.slot));
      const shown = seen(s2.doc);
      expect(
        jsonEquals(shown, seen(now)) || jsonEquals(shown, seen(v)),
        `stopped before write ${stopAt}`,
      ).toBe(true);
      if (jsonEquals(shown, seen(v))) {
        // Restored: today's version was kept before.
        expect((await s2.versions()).some((x) => x.kind === "restore")).toBe(true);
      }
    }
    expect(total).toBeGreaterThan(2);
  });
});

describe("room", () => {
  it("fifty versions of a presentation with 200 image files take less than the presentation", async () => {
    const m = machine();
    const p = program(m);
    const s = await p.storage.create({ title: "Images" });
    // 200 images of 20 kB each, each shown by an element.
    for (let i = 0; i < 200; i++) {
      const bytes = new Uint8Array(20_000);
      for (let b = 0; b < bytes.length; b++) bytes[b] = (b * 31 + i * 17) & 0xff;
      bytes[0] = 0x89; // not a real picture: the store keeps bytes, whatever they are
      const id = await s.putAsset(blobOf(bytes));
      addAsset(s.doc, id, {
        mediaType: "application/octet-stream",
        byteLength: bytes.length,
        name: `p${i}`,
      });
      addElement(s.doc, {
        type: "test.images/image",
        x: i * 10,
        y: 0,
        size: { w: 100, h: 80 },
        data: { asset: id },
      });
    }
    await s.checkpoint();
    const sizeOf = (prefix: string) =>
      [...m.store.data.entries()]
        .filter(([key]) => key.startsWith(prefix))
        .reduce((sum, [, bytes]) => sum + bytes.length, 0);
    const documentSize = sizeOf(`doc/${s.slot}/`);
    for (let i = 0; i < 50; i++) {
      addBox(s.doc, i, i);
      expect((await s.saveVersion(`v${i}`)).ok).toBe(true);
    }
    const versionsSize =
      sizeOf(versionKeys.infos(s.slot)) +
      sizeOf(versionKeys.datas(s.slot)) +
      sizeOf(`doc/${s.slot}/vt/`);
    expect((await s.versions()).filter((v) => v.kind === "named")).toHaveLength(50);
    // Under twice the document's room in all: the versions under the document's own.
    expect(versionsSize).toBeLessThan(documentSize);
    // It measures room, not time: fifty versions take a second or two alone,
    // several times that when every test file runs at once.
  }, 30_000);
});
