// SPDX-License-Identifier: GPL-3.0-or-later

// What a review of "kept places, from the top down" found (settleStep rule 3
// in packages/core/src/ydoc/track.ts; docs/adr/0001 section 13, item 26;
// docs/adr/0028), as a test that failed then, and its control.
//
// An undo that puts an element back into a container, and that container back
// into another, keeps both where they are on the canvas: the container's
// place first, the element's against that. But which elements need their
// place kept was worked out once, on the document as the undo left it, before
// any place was kept. An element that happened to be in place at that moment
// (the other user's moves cancel for it) got nothing, and was then moved by
// what kept the containers above it. Now what has moved is found again after
// each round of kept places.
//
// The step here is made with core operations, as one step that takes a frame,
// a frame in it and a shape in that out of their containers (the built-in
// commands reach this only when another user has meanwhile put one of the
// elements inside another).

import type { ElementId } from "@galatsa/core";
import { forkDoc, reparent, syncDocs } from "@galatsa/core/ydoc";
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

describe("review: an undo keeps nested places also when one of them is in place by chance", () => {
  /**
   * Frame F holds frame P, which holds frame Q, which holds shape E. A moves
   * P, Q and E into frame G, as one step. B, not yet aware, moves G and Q (as
   * B sees them: G on the canvas, Q in P). Then A undoes the step. Returns
   * where P, Q and E are on the canvas before and after the undo.
   */
  function undone(clients: readonly [number, number], together: boolean) {
    const { a, b, sync } = pair(clients);
    const f = a.frame(0, 0, 800, 800);
    const p = a.frame(50, 50, 600, 600, f);
    const q = a.frame(30, 30, 400, 400, p);
    const e = a.shape(20, 20, 10, 10, q);
    const g = a.frame(900, 0, 300, 300);
    sync();
    a.undo.clear();
    a.undo.group(() => {
      for (const id of [p, q, e]) reparent(a.doc, id, g);
    });
    if (together) b.must(BASICS.move, { ids: [g, q], dx: 70, dy: 35 });
    else {
      b.must(BASICS.move, { ids: [g], dx: 70, dy: 35 });
      b.must(BASICS.move, { ids: [q], dx: 10, dy: 15 });
    }
    sync();
    const at = () => [p, q, e].map((id: ElementId) => a.resolver().worldOrigin(id));
    const before = at();
    a.must(BASICS.undo);
    const r = a.resolver();
    expect([r.parentOf(p), r.parentOf(q), r.parentOf(e)]).toEqual([f, p, q]);
    return { before, after: at() };
  }

  for (const clients of BOTH) {
    it(`control: the other user moved G and Q by different amounts (clients ${clients.join("/")})`, () => {
      const { before, after } = undone(clients, false);
      expect(after).toEqual(before);
    });

    // B moved G and Q in one move, so by the same amount. With that, E is
    // where it was before any place is kept, and is then moved with Q.
    it(`the other user moved G and Q together (clients ${clients.join("/")})`, () => {
      const { before, after } = undone(clients, true);
      expect(after).toEqual(before);
    });
  }
});
