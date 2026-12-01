// SPDX-License-Identifier: GPL-3.0-or-later

// What a review of the changes to held-back undos found (docs/adr/0028;
// holdBack, heldElements and the stack handlers in
// packages/core/src/ydoc/track.ts), as tests. Each states what should hold,
// and fails today (`it.fails`); the controls next to them pass.
//
// 1. An older step undone while a newer one is held back, then all redone and
//    all undone (docs/adr/0001 section 13, item 25). The older step is then
//    not undone: its key is skipped, or the whole step is. The item says that
//    nothing in the document is lost. But the step before "put X into frame
//    F" is usually "make F" (or the same step, for a frame put around X), and
//    undoing that removes F with what the user sees in it: X goes with it,
//    although X was there before F. Only this user's redo brings it back.
//
// 2. A held-back element is kept out of the marks this user's undos write
//    only while the held-back step is in the undo history (heldElements).
//    Any other work clears the redo stack, and the step with it. Undoing the
//    creation of the frame after that lists the element again: the other
//    user's undo of their delete does not bring it back, and a tidy up makes
//    that permanent. Nothing on the screen changes for the undoing user at
//    any of these steps.
//
// 3. The other way round, a held-back redo stays in the undo stack for as
//    long as the session lasts, and its element is left out of every mark an
//    undo or redo of this user writes meanwhile: redoing the user's own
//    delete of the frame it is in does not delete it again.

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

describe("review: an older step undone while a newer one is held back, then all redone and undone", () => {
  for (const clients of BOTH) {
    // B's shape X. A puts a frame around it, and another frame around it
    // inside the first. B deletes the inner frame. A undoes (held back for
    // X), B takes the delete back, A undoes the outer frame (X is on the
    // canvas again). So far all is well. Then A redoes both and undoes both.
    it.fails(
      `X, older than both frames put around it, is still there when both are undone again (clients ${clients.join("/")})`,
      () => {
        const { a, b, sync } = pair(clients);
        const x: ElementId = b.shape(10, 10);
        sync();
        const outer = a.must<ElementId>(BASICS.frame, { ids: [x] });
        const inner = a.must<ElementId>(BASICS.frame, { ids: [x] });
        sync();
        expect(a.resolver().parentOf(inner)).toBe(outer);
        b.must(BASICS.delete, { ids: [inner] });
        sync();
        a.must(BASICS.undo); // the inner frame: held back for X
        sync();
        b.must(BASICS.undo); // the delete
        sync();
        a.must(BASICS.undo); // the outer frame
        sync();
        const r = a.resolver();
        expect([r.isGone(x), r.parentOf(x)]).toEqual([false, null]);
        a.must(BASICS.redo);
        a.must(BASICS.redo);
        sync();
        expect([a.resolver().isGone(x), a.resolver().parentOf(x)]).toEqual([
          false,
          inner,
        ]);
        a.must(BASICS.undo);
        a.must(BASICS.undo);
        sync();
        // Today: X is in the outer frame, and removed with it.
        for (const user of [a, b]) {
          const now = user.resolver();
          expect([now.isGone(x), now.parentOf(x)]).toEqual([false, null]);
        }
      },
    );

    // The same with the steps apart: make F, move X into F, make W, move X
    // into W. The third undo at the end skips "move X into F" and undoes
    // "make F" instead, in one press.
    it.fails(
      `each press undoes one step, and X ends on the canvas (clients ${clients.join("/")})`,
      () => {
        const { a, b, sync } = pair(clients);
        const x: ElementId = b.shape(10, 10);
        sync();
        const f = a.frame(0, 200, 100, 100);
        a.must(BASICS.reparent, { ids: [x], target: f });
        const w = a.frame(200, 0, 100, 100);
        a.must(BASICS.reparent, { ids: [x], target: w });
        sync();
        b.must(BASICS.delete, { ids: [w] });
        sync();
        a.must(BASICS.undo); // into W: held back
        sync();
        b.must(BASICS.undo); // the delete
        sync();
        a.must(BASICS.undo); // making W
        a.must(BASICS.undo); // into F: X goes from W to the canvas
        expect([a.resolver().isGone(x), a.resolver().parentOf(x)]).toEqual([false, null]);
        for (let i = 0; i < 3; i++) a.must(BASICS.redo);
        expect(a.resolver().parentOf(x)).toBe(w);
        a.must(BASICS.undo); // into W
        a.must(BASICS.undo); // making W
        expect(a.resolver().parentOf(x)).toBe(f);
        a.must(BASICS.undo); // into F
        // Today: this press also undoes making F, with X in it.
        const r = a.resolver();
        expect([
          a.undo.undoStack.length,
          r.isGone(f),
          r.isGone(x),
          r.parentOf(x),
        ]).toEqual([1, false, false, null]);
      },
    );
  }
});

describe("review: a held-back undo that leaves the undo history", () => {
  /**
   * B's shape X. A makes frame W and moves X into it; B deletes W, having
   * seen that. A undoes the move (held back: X stays in W, deleted).
   */
  function heldInFrame(clients: readonly [number, number]) {
    const { a, b, sync } = pair(clients);
    const x: ElementId = b.shape(10, 10);
    sync();
    const w = a.frame(100, 100, 100, 100);
    a.must(BASICS.reparent, { ids: [x], target: w });
    sync();
    b.must(BASICS.delete, { ids: [w] });
    sync();
    a.must(BASICS.undo);
    expect([a.resolver().isGone(x), a.resolver().parentOf(x)]).toEqual([true, w]);
    return { a, b, sync, w, x };
  }

  for (const clients of BOTH) {
    it(`control: the creation of the frame undone next, the other user's undo of the delete brings X back (clients ${clients.join("/")})`, () => {
      const { a, b, sync, x } = heldInFrame(clients);
      a.must(BASICS.undo); // making W
      sync();
      b.must(BASICS.undo); // the delete
      sync();
      for (const user of [a, b]) expect(user.resolver().isGone(x)).toBe(false);
    });

    // The same, but A does something else in between (and undoes it, to get
    // at the creation of W). W and X are gone on A's screen all the time.
    it.fails(
      `after other work in between, the other user's undo of the delete still brings X back (clients ${clients.join("/")})`,
      () => {
        const { a, b, sync, x } = heldInFrame(clients);
        a.shape(300, 300);
        a.must(BASICS.undo); // that shape
        a.must(BASICS.undo); // making W
        sync();
        b.must(BASICS.undo); // the delete
        sync();
        for (const user of [a, b]) expect(user.resolver().isGone(x)).toBe(false);
      },
    );
  }

  it.fails("and a tidy up after that leaves X in the document", () => {
    const { a, b, sync, x } = heldInFrame([1, 2]);
    a.shape(300, 300);
    a.must(BASICS.undo);
    a.must(BASICS.undo);
    sync();
    b.must(BASICS.undo);
    sync();
    // A goes on working: no redo is left that could bring X back.
    a.shape(400, 400);
    sync();
    tidyUp(b.doc);
    sync();
    for (const user of [a, b]) expect(user.resolver().get(x)).toBeDefined();
  });
});

describe("review: a held-back redo that stays in the undo history", () => {
  for (const clients of BOTH)
    it.fails(
      `redoing the user's own delete of a frame deletes what the delete deleted (clients ${clients.join("/")})`,
      () => {
        const { a, b, sync } = pair(clients);
        const f = a.frame(0, 0, 200, 200);
        const x = a.shape(10, 10, 10, 10, f);
        sync();
        a.must(BASICS.reparent, { ids: [x], target: null });
        a.must(BASICS.undo);
        sync();
        b.must(BASICS.delete, { ids: [f] });
        sync();
        a.must(BASICS.redo); // would bring X back: held back
        b.must(BASICS.undo); // B takes the delete back
        sync();
        expect([a.resolver().isGone(x), a.resolver().parentOf(x)]).toEqual([false, f]);
        // A goes on working, and later deletes F, with X in it.
        a.shape(300, 300);
        a.must(BASICS.delete, { ids: [f] });
        const gone = () => [a.resolver().isGone(f), a.resolver().isGone(x)];
        expect(gone()).toEqual([true, true]);
        a.must(BASICS.undo);
        expect(gone()).toEqual([false, false]);
        a.must(BASICS.redo);
        // Today: F is gone and X is not.
        expect(gone()).toEqual([true, true]);
      },
    );
});
