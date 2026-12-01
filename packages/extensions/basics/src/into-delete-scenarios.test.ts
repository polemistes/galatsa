// SPDX-License-Identifier: GPL-3.0-or-later

// Scenarios that reach "into a delete" (settleStep in
// packages/core/src/ydoc/track.ts; docs/adr/0001 section 10): an undo or redo
// that would put what the user sees under another user's delete. The two-user
// test with random commands (concurrent.test.ts) reaches it about once in
// 45 000 undos and redos (seeds 1 to 132, 600 steps, counted in a review);
// these reach it about twice in every three scenarios.
//
// Each scenario is scripted, with random variation: a frame C with a few
// things in it; user A wraps some of them (a frame or a group around them,
// or a move into a new frame); user B deletes C, having seen that; A, not yet
// aware, works on the wrapper, so it and what is in it survive the delete.
// Then both undo and redo, with syncs and a little other work in between.
//
// A second kind of scenario reaches "out of a delete: held back" the same
// way: B deletes the wrapper itself, or one of the things in it, and A does
// not work on the wrapper. A's undos would then take things out of B's
// delete, and are held back, in part or in whole; later undos and redos have
// to cope with what that leaves in the undo history.
//
// Checked at every undo and redo, against the document of the user who makes
// it (as in concurrent.test.ts, rules 2, 3 and 5):
//
// - nothing the other user's delete hides comes back;
// - an element that the user saw and that is gone afterwards is gone by this
//   user's own marks or dissolve only, with no delete of the other user's
//   hiding it as well;
// - no revision entry that still counts is taken away.
//
// And after every sync the two replicas hold the same document.
//
// INTO_DELETE_SEEDS ("1-400" or "1,5,9") changes the run. (Seeds 1 to 15 000
// of both kinds passed when the undo manager last changed; seed 5910 of the
// first kind is the one that found what undo-revisions-review.test.ts is
// about.)

import {
  Resolver,
  lookupFromRecord,
  type ElementId,
  type RandomSource,
} from "@galatsa/core";
import { seededRandom } from "@galatsa/core/testing";
import { forkDoc, roots, syncDocs, toSnapshot } from "@galatsa/core/ydoc";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { BASICS } from "./index.ts";
import {
  envList,
  lostRevisions,
  randomCommands,
  runRandom,
  setupBasics,
  withSeed,
  type BasicsSetup,
  type RandomMemory,
} from "./testing.ts";

const SEEDS = envList(
  "INTO_DELETE_SEEDS",
  Array.from({ length: 40 }, (_, i) => i + 1),
);

/** The clients that wrote the marks hiding an element, and its dissolve. */
function removers(t: BasicsSetup, id: ElementId): Set<number> {
  const r = t.resolver();
  const elements = roots(t.doc).elements;
  const out = new Set<number>();
  for (const { root, action } of r.deleters(id)) {
    const marks = (elements.get(root) as Y.Map<unknown>).get("deleted") as Y.Map<unknown>;
    const item = marks._map.get(action);
    if (item) out.add(item.id.client);
  }
  if (r.isDissolved(id)) {
    const item = (elements.get(id) as Y.Map<unknown>)._map.get("dissolved");
    if (item) out.add(item.id.client);
  }
  return out;
}

/** Runs undo or redo for `me`, and checks it against `other`. */
function checkedHistory(me: BasicsSetup, other: BasicsSetup, command: string): void {
  const mine = me.doc.clientID;
  const theirs = other.doc.clientID;
  const snapshot = toSnapshot(me.doc);
  const before = new Resolver(lookupFromRecord(snapshot.elements));
  const seen = before.drawOrder();
  const hiddenByOther = [...before.ids()].filter(
    (id) => before.isDeleted(id) && removers(me, id).has(theirs),
  );
  const outcome = me.run<boolean>(command);
  if (!outcome.ok || !outcome.value) return;
  const r = me.resolver();
  for (const id of hiddenByOther)
    expect(r.isGone(id), `deleted by the other and back: ${id}`).toBe(true);
  for (const id of seen) {
    if (!r.isGone(id)) continue;
    expect([...removers(me, id)], `${id} gone by`).toEqual([mine]);
  }
  expect(
    lostRevisions(snapshot, toSnapshot(me.doc)),
    "revision entries taken away",
  ).toEqual([]);
}

function scenario(seed: number, deleted: "container" | "wrapper"): void {
  withSeed(seed, () => {
    const docA = new Y.Doc();
    // The order of the client ids decides who wins a concurrent write.
    docA.clientID = seed % 2 === 0 ? 1000 + seed : 3000 + seed;
    const a = setupBasics({ doc: docA });
    const b = setupBasics({ doc: forkDoc(docA, 2000 + seed) });
    const random: RandomSource = seededRandom(seed);
    const memories: [RandomMemory, RandomMemory] = [{}, {}];
    const chance = (p: number) => random() < p;
    const int = (n: number) => Math.floor(random() * n);
    const sync = () => {
      syncDocs(a.doc, b.doc);
      expect(toSnapshot(b.doc)).toEqual(toSnapshot(a.doc));
    };
    /** Up to `max` random commands of the two-user test. */
    const other = (turn: 0 | 1, max: number) => {
      const [me, them] = turn === 0 ? [a, b] : [b, a];
      for (let i = int(max + 1); i > 0; i--) {
        const commands = randomCommands(me, random, memories[turn]);
        const id = commands[0]!.id;
        if (id === BASICS.undo || id === BASICS.redo) checkedHistory(me, them, id);
        else runRandom(me, commands, memories[turn]);
      }
    };

    // A frame C, perhaps in an outer frame, with shapes, frames and groups in it.
    const maker = chance(0.5) ? a : b;
    const outer = chance(0.3) ? maker.frame(0, 0, 900, 900) : null;
    const c = maker.frame(20, 20, 600, 600, outer);
    const members: ElementId[] = [];
    for (let i = 2 + int(3); i > 0; i--) {
      const kind = int(4);
      if (kind < 2) members.push(maker.shape(20 + 40 * i, 20, 10, 10, c));
      else if (kind === 2) {
        const frame = maker.frame(20 + 40 * i, 100, 30, 30, c);
        maker.shape(2, 2, 5, 5, frame);
        members.push(frame);
      } else {
        const first = maker.shape(20 + 40 * i, 200, 10, 10, c);
        const second = maker.shape(20 + 40 * i, 220, 10, 10, c);
        members.push(maker.must<ElementId>(BASICS.group, { ids: [first, second] }));
      }
    }
    sync();
    if (chance(0.3)) other(0, 2);
    if (chance(0.3)) other(1, 2);
    if (chance(0.5)) sync();

    // A wraps some of them.
    const chosen = members.filter(() => chance(0.6));
    if (chosen.length === 0) chosen.push(members[0]!);
    const made = (command: string) => {
      const outcome = a.run<ElementId>(command, { ids: chosen });
      return outcome.ok ? outcome.value : undefined;
    };
    let wrapper: ElementId | undefined;
    const wrap = int(6);
    if (wrap === 0) wrapper = made(BASICS.frame);
    else if (wrap === 1) wrapper = made(BASICS.group);
    else if (wrap === 2) {
      wrapper = a.frame(300, 300, 100, 100, c);
      a.run(BASICS.reparent, { ids: chosen, target: wrapper });
    } else if (wrap === 3) {
      wrapper = a.frame(300, 300, 100, 100, c);
      a.run(BASICS.move, { ids: chosen, dx: 5, dy: 5, target: wrapper });
    } else if (wrap === 4) {
      const group = made(BASICS.group);
      wrapper = a.frame(300, 300, 100, 100, c);
      if (group !== undefined) a.run(BASICS.reparent, { ids: [group], target: wrapper });
    } else {
      wrapper = made(BASICS.frame);
      if (chosen.length > 1) a.run(BASICS.group, { ids: chosen.slice(0, 2) });
    }
    if (wrapper === undefined) return;
    if (chance(0.2)) other(0, 1);
    sync();

    if (deleted === "wrapper") {
      // B deletes the wrapper, or one of the things in it. A, not yet aware,
      // sometimes works on one of those.
      const target = chance(0.6) ? wrapper : chosen[int(chosen.length)]!;
      b.run(BASICS.delete, { ids: [target] });
      if (chance(0.2)) other(1, 1);
      if (chance(0.25))
        a.run(BASICS.move, { ids: [chosen[int(chosen.length)]!], dx: 1, dy: 1 });
      if (chance(0.15)) other(0, 1);
      sync();
    } else {
      // B deletes C, or the frame around it. A, not yet aware, works on the
      // wrapper, and sometimes on something in it.
      b.run(BASICS.delete, { ids: [outer !== null && chance(0.3) ? outer : c] });
      if (chance(0.2)) other(1, 1);
      const work = int(4);
      if (work === 0) a.run(BASICS.move, { ids: [wrapper], dx: 5, dy: 0 });
      else if (work === 1) a.run(BASICS.rename, { id: wrapper, name: "N" });
      else if (work === 2) a.run(BASICS.lock, { ids: [wrapper] });
      else {
        a.run(BASICS.move, { ids: [wrapper], dx: 5, dy: 0 });
        a.run(BASICS.move, { ids: [wrapper], dx: -5, dy: 0 });
      }
      if (chance(0.15)) a.run(BASICS.move, { ids: [chosen[0]!], dx: 1, dy: 1 });
      if (chance(0.15)) other(0, 1);
      sync();
    }

    // Then mostly undo and redo.
    for (let i = 10 + int(25); i > 0; i--) {
      const roll = random();
      if (roll < 0.42) checkedHistory(a, b, BASICS.undo);
      else if (roll < 0.54) checkedHistory(a, b, BASICS.redo);
      else if (roll < 0.66) checkedHistory(b, a, BASICS.undo);
      else if (roll < 0.72) checkedHistory(b, a, BASICS.redo);
      else if (roll < 0.9) sync();
      else other(roll < 0.95 ? 0 : 1, 1);
    }
    sync();
    for (const [me, them] of [
      [a, b],
      [b, a],
    ] as const) {
      while (me.host.commands.isEnabled(BASICS.undo, me.env())) {
        checkedHistory(me, them, BASICS.undo);
        syncDocs(a.doc, b.doc);
      }
    }
    sync();
  });
}

describe("two users, a wrapper, a delete, and undo", () => {
  for (const deleted of ["container", "wrapper"] as const)
    it(`nothing deleted by the other comes back, and nothing is hidden by the other's delete, when the other deletes the ${deleted} (seeds ${SEEDS[0]} to ${SEEDS[SEEDS.length - 1]})`, () => {
      for (const seed of SEEDS) {
        try {
          scenario(seed, deleted);
        } catch (error) {
          throw new Error(`seed ${seed}: ${String(error)}`, { cause: error });
        }
      }
    }, 600_000);
});
