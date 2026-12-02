// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { jsonEquals } from "../model/grammar.ts";
import { purgeSnapshot } from "../model/purge.ts";
import { Resolver, lookupFromRecord } from "../model/resolve.ts";
import type { DocumentSnapshot } from "../model/types.ts";
import { tidyUp } from "./document-ops.ts";
import * as ops from "./ops.ts";
import { restoreVersion } from "./restore.ts";
import { lineageOf, toSnapshot } from "./snapshot.ts";
import { forkDoc, syncDocs } from "./sync.ts";
import { SAMPLE, buildSampleDocument, runScenario, seededOptions } from "./testing.ts";
import { createUndoManager } from "./track.ts";

/** What a user sees of a document: its JSON form without what is removed, revisions or marks. */
function seen(snapshot: DocumentSnapshot): DocumentSnapshot {
  return purgeSnapshot(snapshot);
}

/**
 * The version shows an element inside a container it has deleted (it
 * survived the delete through another user's work): the one case a restore
 * does not give exactly (restoreVersion).
 */
function hasSurvivors(version: DocumentSnapshot): boolean {
  const r = new Resolver(lookupFromRecord(version.elements));
  return Object.keys(version.elements).some((id) => {
    if (r.isGone(id)) return false;
    for (let at = r.parentOf(id); at !== null; at = r.parentOf(at))
      if (r.isDeleted(at)) return true;
    return false;
  });
}

function sameSeen(doc: Y.Doc, version: DocumentSnapshot): boolean {
  return jsonEquals(seen(toSnapshot(doc)), seen(version));
}

describe("restoring a version", () => {
  it("brings back what was moved, deleted, typed, added, and removed by a tidy up, as one undo step", () => {
    const doc = buildSampleDocument();
    const o = seededOptions(2);
    const version = toSnapshot(doc);
    const lineage = lineageOf(doc);

    ops.moveElement(doc, SAMPLE.shape, 999, 111, o);
    ops.renameElement(doc, SAMPLE.frame, "Renamed", o);
    ops.deleteElements(doc, [SAMPLE.group], o);
    ops.edit(
      doc,
      () => (ops.dataMap(doc, SAMPLE.text).get("text") as Y.Text).insert(0, "New "),
      o,
    );
    ops.addElement(
      doc,
      { type: "galatsa.shapes/shape", x: 5, y: 5, size: { w: 10, h: 10 } },
      o,
    );
    ops.renameStop(doc, SAMPLE.stop1, "Another name", o);
    ops.edit(doc, () => ops.stopNotes(doc, SAMPLE.stop2).insert(0, "Say this. "), o);
    ops.removeRoute(doc, SAMPLE.route2, o);
    ops.setTitle(doc, "Other title", o);
    ops.setSetting(doc, "core.background", { color: "#000000" }, o);
    ops.deleteElements(doc, [SAMPLE.image], o);
    tidyUp(doc);
    expect(sameSeen(doc, version)).toBe(false);
    const changed = toSnapshot(doc);

    const undo = createUndoManager(doc);
    const summary = undo.group(() => restoreVersion(doc, version, o));
    expect(sameSeen(doc, version)).toBe(true);
    expect(summary.made).toBeGreaterThan(0);
    expect(lineageOf(doc)).toBe(lineage);

    undo.undo();
    expect(jsonEquals(seen(toSnapshot(doc)), seen(changed))).toBe(true);
    undo.redo();
    expect(sameSeen(doc, version)).toBe(true);
  });

  it("gives back the members of a group the version had ungrouped, deleted since", () => {
    // Found by the review of F2-10: a container the version has dissolved
    // (not deleted) must not keep its members under a later delete.
    const doc = buildSampleDocument();
    const o = seededOptions(7);
    const undo = createUndoManager(doc);
    const shape = { type: "galatsa.shapes/shape", size: { w: 10, h: 10 } };
    const a = ops.addElement(doc, { ...shape, x: 5, y: 5 }, o);
    const b = ops.addElement(doc, { ...shape, x: 50, y: 5 }, o);
    undo.stopCapturing();
    const g = ops.group(doc, [a, b], o);
    undo.stopCapturing();
    ops.dissolve(doc, g, o);
    undo.stopCapturing();
    const version = toSnapshot(doc);
    undo.undo();
    undo.stopCapturing();
    ops.deleteElements(doc, [g], o);
    undo.stopCapturing();
    expect(Object.keys(seen(toSnapshot(doc)).elements)).not.toContain(a);
    undo.group(() => restoreVersion(doc, version, o));
    expect(sameSeen(doc, version)).toBe(true);
  });

  it("changes nothing when the document is the version", () => {
    const doc = buildSampleDocument();
    const before = Y.encodeStateVector(doc);
    const summary = restoreVersion(doc, toSnapshot(doc), seededOptions(3));
    expect(summary).toEqual({ changed: 0, made: 0, restored: 0, removed: 0 });
    expect(Y.encodeStateVector(doc)).toEqual(before);
  });

  it("is ordinary changes: another copy merges with it", () => {
    const doc = buildSampleDocument();
    const o = seededOptions(4);
    const version = toSnapshot(doc);
    ops.moveElement(doc, SAMPLE.shape, 999, 111, o);
    const other = forkDoc(doc, 77);
    // The other copy works offline meanwhile.
    ops.renameElement(other, SAMPLE.table, "Kept", seededOptions(5));
    restoreVersion(doc, version, o);
    syncDocs(doc, other);
    const merged = toSnapshot(doc);
    expect(merged.elements[SAMPLE.table]!.name).toBe("Kept");
    expect(merged.elements[SAMPLE.shape]!.pos).toEqual(
      version.elements[SAMPLE.shape]!.pos,
    );
    expect(jsonEquals(toSnapshot(other), merged)).toBe(true);
  });
});

/**
 * Seeds of the property test: 40 by default; GALATSA_RESTORE_SEEDS runs more,
 * once, by hand.
 */
const SEEDS = Number(
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
    ?.GALATSA_RESTORE_SEEDS ?? 40,
);

describe("restoring any version, after random work by three users", () => {
  it(
    `shows exactly what the version showed, and undo takes it back (${SEEDS} seeds)`,
    () => {
      const failures: string[] = [];
      let excused = 0;
      for (let seed = 1; seed <= SEEDS; seed++) {
        const versions: DocumentSnapshot[] = [];
        const result = runScenario(seed, {
          steps: 60,
          live: false,
          checkpoint: (doc) => versions.push(toSnapshot(doc)),
        });
        if (versions.length === 0) continue;
        const doc = forkDoc(result.replicas[0]!, 5000 + seed);
        const now = toSnapshot(doc);
        const undo = createUndoManager(doc);
        const k = seed % versions.length;
        const summary = undo.group(() =>
          restoreVersion(doc, versions[k]!, seededOptions(seed)),
        );
        if (!sameSeen(doc, versions[k]!)) {
          if (hasSurvivors(versions[k]!)) excused++;
          else failures.push(`seed ${seed}: version ${k} differs`);
        }
        undo.undo();
        // Records made again stay in the document, removed, after an undo; a
        // slide that followed one of them then has its place again. So with
        // those, only the elements are compared.
        const back = seen(toSnapshot(doc));
        const exact =
          summary.made === 0
            ? jsonEquals(back, seen(now))
            : jsonEquals(back.elements, seen(now).elements);
        if (!exact) failures.push(`seed ${seed}: undo did not take it back`);
      }
      expect(failures).toEqual([]);
      // An element that survived a delete of its container, in the version,
      // and a delete of that container to write again: rare, and only from
      // users working at once (6 of 1000 seeds when this was written).
      expect(excused).toBeLessThan(Math.max(2, SEEDS / 50));
      // About 0.1 s a seed on the development machine; room for a slow one.
    },
    30_000 + SEEDS * 500,
  );
});
