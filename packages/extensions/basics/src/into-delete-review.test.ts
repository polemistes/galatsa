// SPDX-License-Identifier: GPL-3.0-or-later

// Review of "into a delete: held back" (rule 2b of settleStep in
// packages/core/src/ydoc/track.ts; docs/adr/0001 section 10, docs/adr/0014).
//
// The rule keeps an element in the container an undo would take it out of,
// when the undo would put it under another user's delete. The tests marked
// `it.fails` show what that costs: each states what should hold, and fails
// today. They are marked so that the test run stays green; remove the mark
// when the rule is changed.
//
// 1. The element is kept in a frame, and the frame is then removed by an undo
//    of its creation (the same undo, for a frame put around elements; the
//    next one, for an element moved into a new frame). An undo of a creation
//    removes the frame with what the user sees in it (docs/adr/0001 section
//    10), so the element goes with it, by the undoing user's own mark. The
//    other user's undo of their delete then no longer brings it back, and the
//    undoing user's redo is the only way left.
// 2. A held-back undo can never be done later: after a redo, the undo puts
//    back the value that held it back. The same goes for the older rule,
//    "out of a delete: held back".
// 3. The value that held it back stands in the way of an older undo of the
//    same element, which is skipped (docs/adr/0001 section 13, item 25).
//
// The last group of tests is about the rule after it in settleStep, found on
// the way.

import type { ElementId } from "@galatsa/core";
import { forkDoc, syncDocs, tidyUp } from "@galatsa/core/ydoc";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { BASICS } from "./index.ts";
import { setupBasics } from "./testing.ts";

function pair(clients: readonly [number, number]) {
  const docA = new Y.Doc();
  docA.clientID = clients[0];
  const a = setupBasics({ doc: docA });
  const b = setupBasics({ doc: forkDoc(docA, clients[1]) });
  return { a, b, sync: () => syncDocs(a.doc, b.doc) };
}

const BOTH = [
  [1, 2],
  [2, 1],
] as const;

describe("review: an undo held back from another user's delete", () => {
  /**
   * A puts a frame N around X and Y, which are in frame C. B deletes C, seeing
   * all of it; A, not yet aware, moves N, so N, X and Y survive the delete. A
   * then undoes the move and the frame.
   */
  function framedInDeleted(clients: readonly [number, number]) {
    const { a, b, sync } = pair(clients);
    const c = a.frame(0, 0, 500, 500);
    const x = a.shape(10, 10, 10, 10, c);
    const y = a.shape(40, 10, 10, 10, c);
    sync();
    const n = a.must<ElementId>(BASICS.frame, { ids: [x, y] });
    sync();
    b.must(BASICS.delete, { ids: [c] });
    a.must(BASICS.move, { ids: [n], dx: 5, dy: 0 });
    sync();
    expect(a.resolver().isGone(x)).toBe(false);
    a.must(BASICS.undo);
    a.must(BASICS.undo);
    sync();
    return { a, b, sync, c, n, x, y };
  }

  for (const clients of BOTH) {
    it.fails(
      `the other user's undo of the delete brings back what an undone frame was around (clients ${clients.join("/")})`,
      () => {
        const { a, b, sync, c, x, y } = framedInDeleted(clients);
        // B takes the delete back: C returns, and what B deleted with it
        // should. X and Y were there before A's frame, and neither user has a
        // delete of them standing.
        b.must(BASICS.undo);
        sync();
        for (const user of [a, b]) {
          const r = user.resolver();
          expect([r.isGone(c), r.isGone(x), r.isGone(y)]).toEqual([false, false, false]);
        }
      },
    );

    it.fails(
      `and still does after the first user has gone on working (no redo left) (clients ${clients.join("/")})`,
      () => {
        const { a, b, sync, c, x, y } = framedInDeleted(clients);
        // Any new step empties A's redo history, the only thing that could
        // bring X and Y back.
        a.shape(300, 300);
        expect(a.host.commands.isEnabled(BASICS.redo, a.env())).toBe(false);
        b.must(BASICS.undo);
        sync();
        for (const user of [a, b]) {
          const r = user.resolver();
          expect([r.isGone(c), r.isGone(x), r.isGone(y)]).toEqual([false, false, false]);
        }
      },
    );
  }

  // A tidy up deletes what is removed from the document for good, on every
  // replica: after it, not even the first user's redo brings X and Y back.
  it.fails(
    "a tidy up by the other user, after both undos, leaves the elements in the document",
    () => {
      const { a, b, sync, c, x, y } = framedInDeleted([1, 2]);
      b.must(BASICS.undo);
      sync();
      tidyUp(b.doc);
      sync();
      a.run(BASICS.redo);
      sync();
      for (const user of [a, b]) {
        const r = user.resolver();
        expect([r.isGone(c), r.get(x) !== undefined, r.get(y) !== undefined]).toEqual([
          false,
          true,
          true,
        ]);
        expect([r.isGone(x), r.isGone(y)]).toEqual([false, false]);
      }
    },
  );

  /**
   * X is in frame C. A makes a frame N in C and moves X into it. B deletes C,
   * seeing all of it; A, not yet aware, moves N, so N and X survive. A undoes
   * the move, then the move of X into N (held back today: X stays in N).
   */
  function movedIntoNewFrame(clients: readonly [number, number]) {
    const { a, b, sync } = pair(clients);
    const c = a.frame(0, 0, 500, 500);
    const x = b.shape(10, 10, 10, 10, null);
    sync();
    b.must(BASICS.reparent, { ids: [x], target: c });
    sync();
    const n = a.frame(100, 100, 100, 100, c);
    a.must(BASICS.reparent, { ids: [x], target: n });
    sync();
    b.must(BASICS.delete, { ids: [c] });
    a.must(BASICS.move, { ids: [n], dx: 5, dy: 0 });
    sync();
    expect(a.resolver().isGone(x)).toBe(false);
    a.must(BASICS.undo);
    a.must(BASICS.undo);
    sync();
    // X is still seen (today in N, where the undo was held back).
    for (const user of [a, b]) {
      const r = user.resolver();
      expect([r.isGone(x), r.isGone(n)]).toEqual([false, false]);
    }
    return { a, b, sync, c, n, x };
  }

  for (const clients of BOTH) {
    it.fails(
      `undoing the creation of a frame keeps an element that was there before, also after a held-back undo of moving it in (clients ${clients.join("/")})`,
      () => {
        const { a, b, sync, c, n, x } = movedIntoNewFrame(clients);
        // B takes the delete back. Nobody's delete stands now.
        b.must(BASICS.undo);
        sync();
        expect(a.resolver().isGone(c)).toBe(false);
        // A's next undo takes back creating N. X is older than N, and B's.
        a.must(BASICS.undo);
        sync();
        for (const user of [a, b]) {
          const r = user.resolver();
          expect([r.isGone(n), r.isGone(x)]).toEqual([true, false]);
        }
      },
    );

    it.fails(
      `the other user's undo of the delete brings back an element held back in a frame whose creation was then undone (clients ${clients.join("/")})`,
      () => {
        const { a, b, sync, c, n, x } = movedIntoNewFrame(clients);
        a.must(BASICS.undo); // creating N
        sync();
        expect(a.resolver().isGone(n)).toBe(true);
        b.must(BASICS.undo); // the delete of C
        sync();
        for (const user of [a, b]) {
          const r = user.resolver();
          expect([r.isGone(c), r.isGone(x)]).toEqual([false, false]);
        }
      },
    );
  }

  /**
   * X is in frame C, and so is frame N. A moves X into N. B deletes C, seeing
   * all of it; A, not yet aware, moves N, so N and X survive. A undoes the
   * move of N, then the move of X into N (held back today). Then B takes the
   * delete back: nothing is deleted any more (and today X is still in N).
   */
  function heldBackThenRestored(clients: readonly [number, number], older: boolean) {
    const { a, b, sync } = pair(clients);
    const c = a.frame(0, 0, 500, 500);
    const n = a.frame(100, 100, 100, 100, c);
    const x = a.shape(10, 10, 10, 10, older ? null : c);
    sync();
    if (older) a.must(BASICS.reparent, { ids: [x], target: c });
    a.must(BASICS.reparent, { ids: [x], target: n });
    sync();
    b.must(BASICS.delete, { ids: [c] });
    a.must(BASICS.move, { ids: [n], dx: 5, dy: 0 });
    sync();
    a.must(BASICS.undo);
    a.must(BASICS.undo);
    sync();
    b.must(BASICS.undo);
    sync();
    const r = a.resolver();
    expect([r.isGone(c), r.isGone(n), r.isGone(x)]).toEqual([false, false, false]);
    return { a, b, sync, c, n, x };
  }

  for (const clients of BOTH) {
    // The value the held-back undo wrote becomes "the value before" of the
    // redo, so the undo after it puts that back and not the container from
    // before the step. The step can never be undone again.
    it.fails(
      `a held-back undo can be done once the delete is taken back: redo, then undo (clients ${clients.join("/")})`,
      () => {
        const { a, sync, c, x } = heldBackThenRestored(clients, false);
        a.must(BASICS.redo);
        a.must(BASICS.undo);
        sync();
        expect(a.resolver().parentOf(x)).toBe(c);
      },
    );

    // docs/adr/0001 section 13, item 25, reached through this rule: the undo
    // of the older step is skipped as empty, and the press goes on to the
    // step before it, here the creation of X.
    it.fails(
      `after a held-back undo, the next undo takes back the next older step and no other (clients ${clients.join("/")})`,
      () => {
        const { a, sync, x } = heldBackThenRestored(clients, true);
        // The next older step moved X from the canvas into C.
        a.must(BASICS.undo);
        sync();
        const r = a.resolver();
        expect([r.isGone(x), r.parentOf(x)]).toEqual([false, null]);
      },
    );
  }

  // The same for the older rule, "out of a delete: held back" (not part of
  // what docs/adr/0014 added, but the same mechanism).
  it.fails(
    "a held-back undo of a move into a deleted frame can be done once the delete is taken back: redo, then undo",
    () => {
      const { a, b, sync } = pair([1, 2]);
      const f = a.frame(100, 0);
      const x = a.shape(0, 0);
      sync();
      b.must(BASICS.reparent, { ids: [x], target: f });
      sync();
      a.must(BASICS.delete, { ids: [f] });
      sync();
      b.must(BASICS.undo); // held back: X stays in F, deleted
      sync();
      a.must(BASICS.undo); // the delete taken back
      sync();
      expect([b.resolver().isGone(x), b.resolver().parentOf(x)]).toEqual([false, f]);
      b.must(BASICS.redo);
      b.must(BASICS.undo);
      sync();
      expect(b.resolver().parentOf(x)).toBe(null);
    },
  );

  // What holds today, and should go on holding: the first user's redo puts
  // the frame back around the elements, seen. (Today it is the only way to
  // get them back.)
  it("the undoing user's redo puts the frame back around the elements", () => {
    const { a, b, sync, n, x, y } = framedInDeleted([1, 2]);
    a.must(BASICS.redo);
    sync();
    for (const user of [a, b]) {
      const r = user.resolver();
      expect([r.isGone(n), r.isGone(x), r.isGone(y)]).toEqual([false, false, false]);
      expect([r.parentOf(x), r.parentOf(y)]).toEqual([n, n]);
    }
  });
});

// Found with seed 31 of the two-user test (concurrent.test.ts, 600 steps),
// which fails since the random commands got a new entry: not the rule above,
// but the next one in settleStep, "moving it on the canvas: done, keeping the
// place" (docs/adr/0001 section 10).
describe("review: an undone change of container keeps the element's place", () => {
  /**
   * Frame Q was made in frame D and then moved into frame P, so its position
   * is still written in D's space, with a fixed shift for it (rule 1 of
   * section 5.3): where Q is no longer depends on D. M is in Q.
   *
   * A drags M out to the canvas (a move with a target), with or without D
   * selected too. B, not yet aware, moves M, and B's position wins. Then B
   * moves P, and Q with it. A undoes the drag: M goes back into Q. Its
   * position is B's, which the undo does not write, so M should stay where
   * it is, as when undoing a move out of a frame that somebody moved.
   *
   * Client 1 is A: the higher client id wins the two concurrent positions.
   */
  function undoneDragOut(withD: boolean) {
    const { a, b, sync } = pair([1, 2]);
    const d = a.frame(0, 300, 200, 200);
    const q = a.frame(10, 10, 100, 100, d);
    const m = a.shape(5, 5, 10, 10, q);
    const p = a.frame(300, 0, 300, 300);
    a.must(BASICS.reparent, { ids: [q], target: p });
    sync();
    a.must(BASICS.move, { ids: withD ? [m, d] : [m], dx: 10, dy: 0, target: null });
    b.must(BASICS.move, { ids: [m], dx: 0, dy: 20 });
    sync();
    b.must(BASICS.move, { ids: [p], dx: 100, dy: 0 });
    sync();
    const before = a.resolver().worldOrigin(m);
    expect(before).toEqual({ x: 15, y: 335 });
    a.must(BASICS.undo);
    sync();
    for (const user of [a, b]) {
      const r = user.resolver();
      expect([r.parentOf(m), r.worldOrigin(m)]).toEqual([q, before]);
    }
  }

  it("when the step moved nothing else", () => {
    undoneDragOut(false);
  });

  // The step also wrote the position of D. The undo manager takes M's place
  // to depend on it, because Q's position is written in D's space (placedBy
  // in packages/core/src/ydoc/track.ts), and lets M move: M jumps by B's move
  // of P.
  it.fails("also when the step moved a frame that a container above was once in", () => {
    undoneDragOut(true);
  });
});
