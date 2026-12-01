// SPDX-License-Identifier: GPL-3.0-or-later

// An undo or redo must not change a revision (docs/adr/0001 section 10,
// "Undo never writes a revision"). A review found that it did, after an undo
// or redo that the undo manager had to finish (settleStep in
// packages/core/src/ydoc/track.ts: a filled hole, a change of container held
// back, a rebase that keeps a place).
//
// The finishing writes and the recording of the work are transactions started
// while the undo's own transaction ends. Yjs gives the undo manager, as what a
// finishing transaction inserted, everything written until that transaction
// itself ends, and by then the work tracker has written too. So the stack
// item of the finishing writes, which is joined to the step, also covered a
// revision entry that the tracker made: the entry of a session's first work
// on a record, or the one that replaces a used-up counter (the 9th unit of
// work on a record, then every 64th). Undoing or redoing the step later
// deleted that entry, and the record had an older revision again. The undo
// manager now joins to the step only what the finishing transactions wrote
// themselves.
//
// Each test states what should hold, and failed before that. Found by
// into-delete-scenarios.test.ts with seed 5910.

import type { ElementId } from "@galatsa/core";
import { forkDoc, syncDocs } from "@galatsa/core/ydoc";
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

describe("review: an undo or redo leaves revisions alone", () => {
  // A's units of work on X: making it, six moves, the grouping, and the undo
  // of the grouping, which is the ninth and gets a new revision entry. The
  // undo is finished with a rebase (B moved the group), so its redo covered
  // that entry, and deleted it.
  it("a redo after receiving the other user's delete leaves the element deleted", () => {
    const { a, b, sync } = pair([1, 2]);
    const x = a.shape(0, 0);
    const y = a.shape(50, 0);
    for (let i = 0; i < 6; i++) a.must(BASICS.move, { ids: [x], dx: 1, dy: 0 });
    const g = a.must<ElementId>(BASICS.group, { ids: [x, y] });
    sync();
    b.must(BASICS.move, { ids: [g], dx: 100, dy: 0 });
    sync();
    a.must(BASICS.undo);
    sync();
    // B deletes X, having seen all of that.
    b.must(BASICS.delete, { ids: [x] });
    sync();
    expect(a.resolver().isGone(x)).toBe(true);
    const before = a.element(x).rev;
    // A redoes the grouping: work done knowingly on a deleted element, which
    // does not bring it back (section 5.5), and changes no revision.
    a.must(BASICS.redo);
    sync();
    expect(a.element(x).rev).toEqual(before);
    for (const user of [a, b]) expect(user.resolver().isGone(x)).toBe(true);
  });

  // B makes frame C with R in it, and deletes C. A, not yet aware, works on R
  // eight times, so R survives the delete. A's undo of the last of them is the
  // ninth unit of work on R; it is finished by filling a hole (B moved M at
  // the same time, and A's write won: A has the higher client id), so its redo
  // covered R's new revision entry. The redo deleted the entry: R had the
  // revision B's delete saw, and was hidden by it.
  it("a redo does not hide an element by a delete that it had survived", () => {
    const { a, b, sync } = pair([2, 1]);
    const c = b.frame(0, 0, 500, 500);
    const f2 = b.frame(600, 0, 100, 100);
    const r = b.shape(10, 10, 10, 10, c);
    const m = b.shape(700, 300);
    sync();
    b.must(BASICS.delete, { ids: [c] });
    b.must(BASICS.reparent, { ids: [m], target: f2 });
    for (let i = 0; i < 7; i++) a.must(BASICS.move, { ids: [r], dx: 1, dy: 0 });
    a.must(BASICS.move, { ids: [r, m], dx: 10, dy: 0, target: c });
    sync();
    // R survives: A worked on it without knowing of the delete.
    for (const user of [a, b]) expect(user.resolver().isGone(r)).toBe(false);
    a.must(BASICS.undo);
    sync();
    for (const user of [a, b]) expect(user.resolver().isGone(r)).toBe(false);
    a.must(BASICS.redo);
    sync();
    for (const user of [a, b]) expect(user.resolver().isGone(r)).toBe(false);
  });
});
