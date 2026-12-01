// SPDX-License-Identifier: GPL-3.0-or-later

// An undo that is held back, and the undo history after it (docs/adr/0001
// section 10, "out of a delete: held back"; holdBack in
// packages/core/src/ydoc/track.ts). A change of container that would take an
// element out of another user's delete is not made. The keys it would have
// changed are then not undone, and stay to be undone: the step can be redone
// and undone again, older steps are not skipped, and the step keeps its name.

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

describe("an undo held back from taking an element out of another user's delete", () => {
  /**
   * A moves X from the canvas into frame G, and then into frame F. B deletes
   * F, having seen that: X is deleted with it.
   */
  function movedTwice(clients: readonly [number, number]) {
    const { a, b, sync } = pair(clients);
    const g = a.frame(0, 200, 100, 100);
    const f = a.frame(200, 0, 100, 100);
    const x = a.shape(0, 0);
    a.must(BASICS.reparent, { ids: [x], target: g });
    a.must(BASICS.reparent, { ids: [x], target: f });
    sync();
    b.must(BASICS.delete, { ids: [f] });
    sync();
    const place = () => {
      sync();
      const r = a.resolver();
      expect(b.resolver().parentOf(x)).toBe(r.parentOf(x));
      return [r.isGone(x), r.parentOf(x)];
    };
    expect(place()).toEqual([true, f]);
    return { a, b, sync, f, g, x, place };
  }

  for (const clients of BOTH) {
    it(`both moves are held back while the delete stands, and can be undone in turn once it is taken back (clients ${clients.join("/")})`, () => {
      const { a, b, f, g, place } = movedTwice(clients);
      // Neither undo may bring X back: it stays in F, deleted.
      a.must(BASICS.undo);
      expect(place()).toEqual([true, f]);
      a.must(BASICS.undo);
      expect(place()).toEqual([true, f]);
      b.must(BASICS.undo);
      expect(place()).toEqual([false, f]);
      // Both steps are there to redo; redoing them changes nothing, as
      // neither was undone.
      a.must(BASICS.redo);
      expect(place()).toEqual([false, f]);
      a.must(BASICS.redo);
      expect(place()).toEqual([false, f]);
      expect(a.host.commands.isEnabled(BASICS.redo, a.env())).toBe(false);
      // And now they are undone, one press each.
      a.must(BASICS.undo);
      expect(place()).toEqual([false, g]);
      a.must(BASICS.undo);
      expect(place()).toEqual([false, null]);
      // The next press takes back making X, and no more.
      a.must(BASICS.undo);
      expect(place()).toEqual([true, null]);
      const r = a.resolver();
      expect([r.isGone(f), r.isGone(g)]).toEqual([false, false]);
      for (let i = 0; i < 3; i++) a.must(BASICS.redo);
      expect(place()).toEqual([false, f]);
    });

    it(`after a held-back undo and the other user's restore, the next undo takes back the older step (clients ${clients.join("/")})`, () => {
      const { a, b, f, g, place } = movedTwice(clients);
      a.must(BASICS.undo);
      expect(place()).toEqual([true, f]);
      b.must(BASICS.undo);
      expect(place()).toEqual([false, f]);
      // The move into G is the next older step: undoing it puts X where it
      // was before that step, on the canvas. The held-back step counts as
      // undone with it (docs/adr/0001 section 10): the history is as if both
      // had been undone in turn.
      a.must(BASICS.undo);
      expect(place()).toEqual([false, null]);
      a.must(BASICS.redo);
      expect(place()).toEqual([false, g]);
      a.must(BASICS.redo);
      expect(place()).toEqual([false, f]);
      expect(a.host.commands.isEnabled(BASICS.redo, a.env())).toBe(false);
      a.must(BASICS.undo);
      expect(place()).toEqual([false, g]);
      a.must(BASICS.undo);
      expect(place()).toEqual([false, null]);
      // The next press takes back making X, and no more.
      const steps = a.undo.undoStack.length;
      a.must(BASICS.undo);
      expect(place()).toEqual([true, null]);
      expect(a.undo.undoStack.length).toBe(steps - 1);
    });

    // X is older than frame N, and in it only because the undo of moving it
    // in was held back. Undoing the creation of N removes N, and nothing
    // that was not made with it.
    for (const more of [false, true])
      it(`an element held back in a frame is not removed with the frame when the frame's creation is undone${more ? ", also when the first user has gone on working" : ""} (clients ${clients.join("/")})`, () => {
        const { a, b, sync } = pair(clients);
        const x = b.shape(10, 10);
        sync();
        const n = a.frame(100, 100, 100, 100);
        a.must(BASICS.reparent, { ids: [x], target: n });
        sync();
        b.must(BASICS.delete, { ids: [n] });
        sync();
        const at = a.resolver().worldOrigin(x);
        const state = () => {
          sync();
          const r = a.resolver();
          expect(b.resolver().isGone(x)).toBe(r.isGone(x));
          expect(r.worldOrigin(x)).toEqual(at);
          return [r.isGone(n), r.isGone(x), r.parentOf(x)];
        };
        a.must(BASICS.undo); // moving X into N: held back
        expect(state()).toEqual([true, true, n]);
        a.must(BASICS.undo); // making N
        expect(state()).toEqual([true, true, n]);
        if (more) a.shape(300, 300);
        // B takes the delete back. N stays removed, by A's undo; X is B's to
        // bring back, and is shown where N was.
        b.must(BASICS.undo);
        expect(state()).toEqual([true, false, n]);
        expect(a.resolver().logicalParentOf(x)).toBe(null);
        if (more) return;
        // A's history still holds both steps.
        a.must(BASICS.redo);
        expect(state()).toEqual([false, false, n]);
        a.must(BASICS.redo);
        expect(state()).toEqual([false, false, n]);
        a.must(BASICS.undo);
        expect(state()).toEqual([false, false, null]);
        a.must(BASICS.undo);
        expect(state()).toEqual([true, false, null]);
      });

    it(`a held-back redo can be done once the delete is taken back (clients ${clients.join("/")})`, () => {
      const { a, b, sync } = pair(clients);
      const f = a.frame(0, 0, 200, 200);
      const x = a.shape(10, 10, 10, 10, f);
      sync();
      a.must(BASICS.reparent, { ids: [x], target: null });
      a.must(BASICS.undo);
      sync();
      b.must(BASICS.delete, { ids: [f] });
      sync();
      const place = () => {
        sync();
        const r = b.resolver();
        return [r.isGone(x), r.parentOf(x)];
      };
      // Redoing the move out of F would bring X back: held back.
      a.must(BASICS.redo);
      expect(place()).toEqual([true, f]);
      b.must(BASICS.undo);
      expect(place()).toEqual([false, f]);
      // The step counts as not redone: undoing it changes nothing, and then
      // it is redone.
      a.must(BASICS.undo);
      expect(place()).toEqual([false, f]);
      a.must(BASICS.redo);
      expect(place()).toEqual([false, null]);
      a.must(BASICS.undo);
      expect(place()).toEqual([false, f]);
    });
  }

  it("a step that is partly held back keeps its name, and the rest of it is undone and redone", () => {
    const { a, b, sync } = pair([1, 2]);
    const x = a.shape(0, 0);
    const y = a.shape(50, 0);
    const g = a.must<ElementId>(BASICS.group, { ids: [x, y] });
    const name = () => {
      const top = a.undo.undoStack[a.undo.undoStack.length - 1];
      return top === undefined ? undefined : JSON.stringify([...top.meta]);
    };
    const named = name();
    const steps = a.undo.undoStack.length;
    sync();
    b.must(BASICS.delete, { ids: [g] });
    const state = () => {
      sync();
      const r = b.resolver();
      return [r.isGone(x), r.isGone(y), r.parentOf(x), r.isDissolved(g)];
    };
    expect(state()).toEqual([true, true, g, false]);
    // The grouping is taken back, but the members stay in the group, deleted.
    a.must(BASICS.undo);
    expect(state()).toEqual([true, true, g, true]);
    expect(a.undo.undoStack.length).toBe(steps - 1);
    a.must(BASICS.redo);
    expect(state()).toEqual([true, true, g, false]);
    expect(a.undo.undoStack.length).toBe(steps);
    expect(name()).toBe(named);
    b.must(BASICS.undo);
    expect(state()).toEqual([false, false, g, false]);
    a.must(BASICS.undo);
    expect(state()).toEqual([false, false, null, true]);
    a.must(BASICS.redo);
    expect(state()).toEqual([false, false, g, false]);
    expect(name()).toBe(named);
  });

  it("a step of which everything is held back still changes stacks, with its name", () => {
    const { a, b, sync } = pair([1, 2]);
    const f = a.frame(200, 0, 100, 100);
    const x = a.shape(0, 0);
    a.must(BASICS.reparent, { ids: [x], target: f });
    const top = () => a.undo.undoStack[a.undo.undoStack.length - 1];
    const named = JSON.stringify([...top()!.meta]);
    const steps = a.undo.undoStack.length;
    sync();
    b.must(BASICS.delete, { ids: [f] });
    sync();
    a.must(BASICS.undo);
    expect(a.undo.undoStack.length).toBe(steps - 1);
    expect(a.undo.redoStack.length).toBe(1);
    // The redo changes nothing in the document.
    const before = Y.encodeStateVector(a.doc);
    a.must(BASICS.redo);
    expect(Y.encodeStateVector(a.doc)).toEqual(before);
    expect(a.undo.undoStack.length).toBe(steps);
    expect(a.undo.redoStack.length).toBe(0);
    expect(JSON.stringify([...top()!.meta])).toBe(named);
    sync();
    b.must(BASICS.undo);
    sync();
    a.must(BASICS.undo);
    sync();
    expect([b.resolver().isGone(x), b.resolver().parentOf(x)]).toEqual([false, null]);
  });
});

describe("an undo that would put what the user sees under another user's delete", () => {
  // A puts a frame N around X, which is in frame C, and moves N. B deletes C,
  // having seen the frame but not the move, so N and X survive. A undoes the
  // move and the frame, before or after receiving the delete.
  for (const aware of [false, true])
    for (const clients of BOTH)
      it(`gives the same whether the undo is made ${aware ? "after" : "before"} the delete arrives (clients ${clients.join("/")})`, () => {
        const { a, b, sync } = pair(clients);
        const c = a.frame(0, 0, 500, 500);
        const x = a.shape(10, 10, 10, 10, c);
        sync();
        const n = a.must<ElementId>(BASICS.frame, { ids: [x] });
        sync();
        b.must(BASICS.delete, { ids: [c] });
        a.must(BASICS.move, { ids: [n], dx: 5, dy: 0 });
        if (aware) sync();
        a.must(BASICS.undo);
        a.must(BASICS.undo);
        sync();
        for (const user of [a, b]) {
          const r = user.resolver();
          expect([r.isGone(c), r.isGone(n), r.isGone(x), r.parentOf(x)]).toEqual([
            true,
            true,
            false,
            c,
          ]);
        }
        b.must(BASICS.undo);
        sync();
        for (const user of [a, b]) {
          const r = user.resolver();
          expect([r.isGone(c), r.isGone(x), r.logicalParentOf(x)]).toEqual([
            false,
            false,
            c,
          ]);
        }
      });

  // The undo is done, and its work is recorded on what it would hide.
  it("keeps a group and its members, in the deleted container's place, and the other user's undo gives the container back with them", () => {
    for (const clients of BOTH) {
      const { a, b, sync } = pair(clients);
      const c = a.frame(0, 0, 500, 500);
      const n = a.frame(100, 100, 200, 200, c);
      const x = a.shape(10, 10, 10, 10, c);
      const y = a.shape(40, 10, 10, 10, c);
      const g = a.must<ElementId>(BASICS.group, { ids: [x, y] });
      a.must(BASICS.reparent, { ids: [g], target: n });
      sync();
      b.must(BASICS.delete, { ids: [c] });
      a.must(BASICS.rename, { id: n, name: "N" });
      sync();
      const at = a.resolver().worldOrigin(x);
      a.must(BASICS.undo); // the name
      a.must(BASICS.undo); // the group into N
      sync();
      for (const user of [a, b]) {
        const r = user.resolver();
        expect([r.isGone(c), r.isGone(g), r.isGone(x), r.isGone(y)]).toEqual([
          true,
          false,
          false,
          false,
        ]);
        expect([r.parentOf(g), r.parentOf(x), r.logicalParentOf(g)]).toEqual([
          c,
          g,
          null,
        ]);
        expect(r.worldOrigin(x)).toEqual(at);
      }
      b.must(BASICS.undo);
      sync();
      for (const user of [a, b]) {
        const r = user.resolver();
        expect([r.isGone(c), r.isGone(g), r.isGone(x)]).toEqual([false, false, false]);
        expect(r.logicalParentOf(g)).toBe(c);
      }
    }
  });
});

describe("steps of one element held back one after the other, and then let go", () => {
  /**
   * A moves X from the canvas into frame G1, then into G2, then into F. B
   * deletes F, having seen that: X is deleted with it. A undoes twice (both
   * held back: X stays in F), and B takes the delete back.
   */
  function heldTwice(clients: readonly [number, number]) {
    const { a, b, sync } = pair(clients);
    const g1 = a.frame(0, 200, 100, 100);
    const g2 = a.frame(0, 400, 100, 100);
    const f = a.frame(200, 0, 100, 100);
    const x = a.shape(0, 0);
    for (const target of [g1, g2, f]) a.must(BASICS.reparent, { ids: [x], target });
    sync();
    b.must(BASICS.delete, { ids: [f] });
    sync();
    const place = () => {
      sync();
      const r = a.resolver();
      expect(b.resolver().parentOf(x)).toBe(r.parentOf(x));
      return [r.isGone(x), r.parentOf(x)];
    };
    a.must(BASICS.undo);
    expect(place()).toEqual([true, f]);
    a.must(BASICS.undo);
    expect(place()).toEqual([true, f]);
    b.must(BASICS.undo);
    expect(place()).toEqual([false, f]);
    return { a, g1, g2, f, place };
  }

  for (const clients of BOTH) {
    it(`a third, older step undone over both takes the element to where it was before it, and the history is in order (clients ${clients.join("/")})`, () => {
      const { a, g1, g2, f, place } = heldTwice(clients);
      const steps = a.undo.undoStack.length;
      // The move into G1: X goes from F to the canvas.
      a.must(BASICS.undo);
      expect(place()).toEqual([false, null]);
      expect(a.undo.undoStack.length).toBe(steps - 1);
      for (const container of [g1, g2, f]) {
        a.must(BASICS.redo);
        expect(place()).toEqual([false, container]);
      }
      expect(a.host.commands.isEnabled(BASICS.redo, a.env())).toBe(false);
      for (const container of [g2, g1, null]) {
        a.must(BASICS.undo);
        expect(place()).toEqual([false, container]);
      }
      expect(a.undo.undoStack.length).toBe(steps - 1);
      for (const container of [g1, g2, f]) {
        a.must(BASICS.redo);
        expect(place()).toEqual([false, container]);
      }
    });

    it(`redone and undone in turn, each press takes one step (clients ${clients.join("/")})`, () => {
      const { a, g1, g2, f, place } = heldTwice(clients);
      a.must(BASICS.redo);
      expect(place()).toEqual([false, f]);
      a.must(BASICS.redo);
      expect(place()).toEqual([false, f]);
      expect(a.host.commands.isEnabled(BASICS.redo, a.env())).toBe(false);
      for (const container of [g2, g1, null]) {
        a.must(BASICS.undo);
        expect(place()).toEqual([false, container]);
      }
    });

    it(`one redone, and then undone again over the other (clients ${clients.join("/")})`, () => {
      const { a, g1, g2, f, place } = heldTwice(clients);
      // The move into G2 is redone (it changes nothing: X is in F), and
      // undone again, over the value that holds the move into F back.
      a.must(BASICS.redo);
      expect(place()).toEqual([false, f]);
      a.must(BASICS.undo);
      expect(place()).toEqual([false, g1]);
      a.must(BASICS.redo);
      expect(place()).toEqual([false, g2]);
      a.must(BASICS.redo);
      expect(place()).toEqual([false, f]);
      for (const container of [g2, g1, null]) {
        a.must(BASICS.undo);
        expect(place()).toEqual([false, container]);
      }
    });
  }
});

describe("undoing the making of a frame removes the frame, and nothing that was not made with it", () => {
  for (const clients of BOTH) {
    // Yjs does not undo over another user's later write of the same key, also
    // when that user has taken it back: A's undo cannot move X out again.
    it(`an element the other user moved out of the frame and back stays where the frame was (clients ${clients.join("/")})`, () => {
      const { a, b, sync } = pair(clients);
      const x = b.shape(10, 10);
      sync();
      const n = a.must<ElementId>(BASICS.frame, { ids: [x] });
      sync();
      b.must(BASICS.reparent, { ids: [x], target: null });
      b.must(BASICS.undo);
      sync();
      const at = a.resolver().worldOrigin(x);
      expect(a.resolver().parentOf(x)).toBe(n);
      a.must(BASICS.undo);
      sync();
      for (const user of [a, b]) {
        const r = user.resolver();
        expect([r.isGone(n), r.isGone(x), r.logicalParentOf(x)]).toEqual([
          true,
          false,
          null,
        ]);
        expect(r.worldOrigin(x)).toEqual(at);
      }
      // And the frame is around it again when the making is redone.
      a.must(BASICS.redo);
      sync();
      for (const user of [a, b]) {
        const r = user.resolver();
        expect([r.isGone(n), r.isGone(x), r.parentOf(x)]).toEqual([false, false, n]);
      }
    });

    it(`an element the other user put into the frame stays where the frame was (clients ${clients.join("/")})`, () => {
      const { a, b, sync } = pair(clients);
      const n = a.frame(100, 100, 200, 200);
      sync();
      const x = b.shape(10, 10, 10, 10, n);
      const y = b.shape(400, 400);
      b.must(BASICS.reparent, { ids: [y], target: n });
      sync();
      const at = [a.resolver().worldOrigin(x), a.resolver().worldOrigin(y)];
      // A has seen both in the frame, and undoes making it.
      a.must(BASICS.undo);
      sync();
      for (const user of [a, b]) {
        const r = user.resolver();
        expect([r.isGone(n), r.isGone(x), r.isGone(y)]).toEqual([true, false, false]);
        expect([r.worldOrigin(x), r.worldOrigin(y)]).toEqual(at);
      }
    });
  }

  it("what was pasted in a pasted frame goes with it", () => {
    const { a } = pair([1, 2]);
    const n = a.frame(100, 100, 200, 200);
    a.shape(10, 10, 10, 10, n);
    const seen = () => a.resolver().drawOrder().length;
    expect(seen()).toBe(2);
    const fragment = a.must(BASICS.copy, { ids: [n] });
    a.must(BASICS.paste, { fragment, parent: null, dx: 300, dy: 0 });
    expect(seen()).toBe(4);
    a.must(BASICS.undo);
    expect(seen()).toBe(2);
    a.must(BASICS.redo);
    expect(seen()).toBe(4);
  });

  // The one thing that changed for a user alone. A copy of a group is
  // ungrouped, and a tidy up makes the dissolved group a place marker, which
  // no undo brings back. Undoing the duplication then removes the members of
  // the copy, which were made with it. Before, the mark of the undone
  // duplication listed what the user saw in the group, which for a removed
  // group is nothing, and the members were left on the canvas.
  it("the members of a duplicated group go with it, also after the copy was ungrouped and a tidy up ran", () => {
    const t = setupBasics();
    const x = t.shape(10, 10);
    const y = t.shape(40, 10);
    const g = t.must<ElementId>(BASICS.group, { ids: [x, y] });
    const before = t.resolver().drawOrder();
    expect(before).toHaveLength(3);
    t.must(BASICS.duplicate, { ids: [g] });
    const copy = t
      .resolver()
      .drawOrder()
      .filter((id) => !before.includes(id));
    expect(copy).toHaveLength(3);
    const group = copy.find((id) => t.resolver().parentOf(id) === null)!;
    t.must(BASICS.ungroup, { ids: [group] });
    tidyUp(t.doc);
    t.must(BASICS.undo); // the ungrouping: nothing to see, the group stays removed
    expect(t.resolver().drawOrder()).toHaveLength(5);
    t.must(BASICS.undo); // the duplication
    expect(t.resolver().drawOrder()).toEqual(before);
    t.must(BASICS.redo);
    expect(t.resolver().drawOrder()).toHaveLength(5);
  });
});
