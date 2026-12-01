// SPDX-License-Identifier: GPL-3.0-or-later

// Places kept by an undo, from the top down (settleStep rule 3 in
// packages/core/src/ydoc/track.ts; docs/adr/0001 section 10, docs/adr/0028).
// Written in a review of that rule, where it found an element moved by what
// keeps the containers above it (kept-places-review.test.ts has that case).
//
// Each scenario is scripted, with random variation: frame F holds frame P,
// which holds frame Q and a shape, and Q holds a shape; frame G is beside
// them. User A takes some of P, Q and the shapes out of their containers
// into another one, one or two times, each time as one step made with core
// operations (so also a container and something in it, which the built-in
// commands reach only when another user has put one inside the other
// meanwhile). User B moves some of the frames and shapes, before and after
// receiving that. Then A undoes and redoes, with more moves by B in between.
//
// Checked at every undo and redo of A: nothing that A sees moves on the
// canvas. In a second kind of scenario B also deletes one or two of them;
// there an undo may move what it brings back, and what is checked is that
// nothing B's delete hides comes back, and that nothing A saw is gone by
// anything but A's own marks.
//
// And after every sync the two replicas hold the same document.
//
// KEPT_PLACES_SEEDS ("1-400" or "1,5,9") changes the run. (Seeds 1 to 4000 of
// the first kind and 1 to 8000 of the second passed when the undo manager
// last changed.)

import { Resolver, lookupFromRecord, type ElementId, type Point } from "@galatsa/core";
import { seededRandom } from "@galatsa/core/testing";
import { forkDoc, reparent, roots, syncDocs, toSnapshot } from "@galatsa/core/ydoc";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { BASICS } from "./index.ts";
import { envList, setupBasics, withSeed, type BasicsSetup } from "./testing.ts";

const SEEDS = envList(
  "KEPT_PLACES_SEEDS",
  Array.from({ length: 40 }, (_, i) => i + 1),
);

/** The clients that wrote the marks hiding an element. */
function removers(t: BasicsSetup, id: ElementId): Set<number> {
  const r = t.resolver();
  const elements = roots(t.doc).elements;
  const out = new Set<number>();
  for (const { root, action } of r.deleters(id)) {
    const marks = (elements.get(root) as Y.Map<unknown>).get("deleted") as Y.Map<unknown>;
    const item = marks._map.get(action);
    if (item) out.add(item.id.client);
  }
  return out;
}

/** Where everything the user sees is on the canvas. */
function places(t: BasicsSetup): Map<ElementId, Point> {
  const r = new Resolver(lookupFromRecord(toSnapshot(t.doc).elements));
  const out = new Map<ElementId, Point>();
  for (const id of r.drawOrder()) out.set(id, r.worldOrigin(id));
  return out;
}

function scenario(seed: number, deletes: boolean): void {
  withSeed(seed, () => {
    const docA = new Y.Doc();
    // The order of the client ids decides who wins a concurrent write.
    docA.clientID = seed % 2 === 0 ? 1000 + seed : 3000 + seed;
    const a = setupBasics({ doc: docA });
    const b = setupBasics({ doc: forkDoc(docA, 2000 + seed) });
    const random = seededRandom(seed);
    const int = (n: number) => Math.floor(random() * n);
    const chance = (p: number) => random() < p;
    const sync = () => {
      syncDocs(a.doc, b.doc);
      expect(toSnapshot(b.doc)).toEqual(toSnapshot(a.doc));
    };
    const f = a.frame(0, 0, 800, 800);
    const p = a.frame(50, 50, 600, 600, f);
    const q = a.frame(30, 30, 400, 400, p);
    const e = a.shape(20, 20, 10, 10, q);
    const e2 = a.shape(500, 20, 10, 10, p);
    const g = a.frame(900, 0, 300, 300);
    sync();
    a.undo.clear();
    b.undo.clear();
    const all = [f, p, q, e, e2, g];
    const any = () => all[int(all.length)]!;
    const moveByB = () =>
      b.run(BASICS.move, { ids: [any()], dx: 10 + 20 * int(5), dy: 5 + 10 * int(4) });

    const sets: ElementId[][] = [
      [p, q, e],
      [q, e],
      [p, e],
      [p, q],
      [q, e, e2],
      [p, q, e, e2],
      [e, q],
    ];
    for (let step = 1 + int(2); step > 0; step--) {
      const ids = sets[int(sets.length)]!;
      const target = [null, f, g, null][int(4)]!;
      // Core operations as one step: each of them moves, also one inside another.
      a.undo.group(() => {
        for (const id of chance(0.5) ? ids : [...ids].reverse()) {
          try {
            reparent(a.doc, id, target);
          } catch {
            // Refused (into itself, or into something inside it): the rest go.
          }
        }
      });
      if (chance(0.3)) moveByB();
    }
    if (chance(0.6)) sync();
    for (let i = 1 + int(3); i > 0; i--) moveByB();
    if (chance(0.2))
      b.run(BASICS.reparent, { ids: [any()], target: [null, f, g][int(3)]! });
    if (deletes) {
      b.run(BASICS.delete, { ids: [any()] });
      if (chance(0.5)) b.run(BASICS.delete, { ids: [any()] });
      if (chance(0.6)) a.run(BASICS.move, { ids: [any()], dx: 1, dy: 1 });
    }
    sync();

    const mine = a.doc.clientID;
    const theirs = b.doc.clientID;
    for (let i = 4 + int(6); i > 0; i--) {
      const roll = random();
      if (roll >= 0.75) {
        if (roll < 0.85) sync();
        else if (roll < 0.95) moveByB();
        else b.run(BASICS.undo);
        continue;
      }
      const before = places(a);
      const r0 = a.resolver();
      const hiddenByOther = [...r0.ids()].filter(
        (id) => r0.isDeleted(id) && removers(a, id).has(theirs),
      );
      const outcome = a.run<boolean>(roll < 0.45 ? BASICS.undo : BASICS.redo);
      if (!outcome.ok || !outcome.value) continue;
      const r1 = a.resolver();
      for (const id of hiddenByOther)
        expect(r1.isGone(id), `deleted by the other and back: ${id}`).toBe(true);
      for (const id of before.keys())
        if (r1.isGone(id)) expect([...removers(a, id)], `${id} gone by`).toEqual([mine]);
      if (deletes) continue;
      const after = places(a);
      for (const [id, at] of before) {
        const now = after.get(id);
        if (now === undefined) continue;
        expect(
          Math.abs(now.x - at.x) <= 1e-6 && Math.abs(now.y - at.y) <= 1e-6,
          `${id} moved from ${at.x},${at.y} to ${now.x},${now.y}`,
        ).toBe(true);
      }
    }
    sync();
  });
}

describe("two users, nested containers taken out in one step, and undo", () => {
  for (const deletes of [false, true])
    it(`${deletes ? "nothing deleted by the other comes back, and nothing is hidden by the other's delete" : "nothing moves on the canvas"} (seeds ${SEEDS[0]} to ${SEEDS[SEEDS.length - 1]})`, () => {
      for (const seed of SEEDS) {
        try {
          scenario(seed, deletes);
        } catch (error) {
          throw new Error(`seed ${seed}: ${String(error)}`, { cause: error });
        }
      }
    }, 600_000);
});
