// SPDX-License-Identifier: GPL-3.0-or-later

// Two users, a wrapper, a delete, undos and redos in any order, and then the
// whole history: redo all, undo all, redo all (docs/adr/0028). Written in a
// review of the undo manager, where it found an element removed for good by a
// step that the history had lost (docs/adr/0001 section 13, item 25, as it
// was) and one forgotten when other work cut the history off.
//
// Each scenario is scripted, with random variation. One user sets up a frame
// C with a few things in it. User A wraps some of them (a frame or a group
// around them, a move into a new frame, or two moves in turn); user B deletes
// the wrapper, one of the things in it, or a container around them; A, not
// yet aware, perhaps works on the wrapper. Then a random run of undos and
// redos by both, with syncs. In two more kinds of scenario, A also does other
// work in the middle (which cuts off what A could redo), or B also moves
// things and puts them in other containers.
//
// At the end B undoes all it did, and A redoes all, undoes all, redoes all
// and undoes all again. Checked each time, against what A saw at that point
// of its history the first time (after its last step; before its first):
//
// - nothing A saw then is gone or missing now, in every kind of scenario;
// - and where only undo and redo happened in between (no other work by A, no
//   moves by B), everything A saw then is in the same container and at the
//   same place on the canvas. Not after the first "redo all", though: a redo
//   that was held back while B's delete stood has left its step on the undo
//   stack, not redone, and it is redone only when it has been undone and
//   redone again (docs/adr/0001 section 13, item 32; seed 6108 of the first
//   kind). From the first "undo all" on, the history is whole.
//
// What may be left over is a frame or group that A made and could not take
// back (docs/adr/0001 section 13, item 29). With B moving things, places and
// containers differ by what B did meanwhile, and are not compared.
//
// And after every sync the two replicas hold the same document.
//
// HISTORY_SEEDS ("1-400" or "1,5,9") changes the run. (Seeds 1 to 10 000 of
// each kind passed when the undo manager last changed.)

import {
  Resolver,
  lookupFromRecord,
  type ElementId,
  type RandomSource,
} from "@galatsa/core";
import { seededRandom } from "@galatsa/core/testing";
import { forkDoc, syncDocs, toSnapshot } from "@galatsa/core/ydoc";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { BASICS } from "./index.ts";
import {
  envList,
  envNumber,
  setupBasics,
  withSeed,
  type BasicsSetup,
} from "./testing.ts";

const SEEDS = envList(
  "HISTORY_SEEDS",
  Array.from({ length: 40 }, (_, i) => i + 1),
);
const LENGTH = envNumber("HISTORY_LENGTH", 10);

/** What else happens in the middle of a scenario. */
type Kind =
  "undo and redo only" | "other work by the first user" | "moves by the other user";

/** What a user sees: the elements drawn, with their containers and places. */
interface Seen {
  readonly r: Resolver;
  readonly ids: ElementId[];
}

function seenBy(t: BasicsSetup): Seen {
  const r = new Resolver(lookupFromRecord(toSnapshot(t.doc).elements));
  return { r, ids: r.drawOrder() };
}

function close(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));
}

/** How what is seen now differs from what was seen then: "kind:element", one for each element seen then. */
function differences(then: Seen, now: Seen): string[] {
  const out: string[] = [];
  for (const id of then.ids) {
    if (now.r.get(id) === undefined) out.push(`missing:${id}`);
    else if (now.r.isGone(id)) out.push(`gone:${id}`);
    else if (now.r.parentOf(id) !== then.r.parentOf(id)) out.push(`container:${id}`);
    else {
      const p = then.r.worldOrigin(id);
      const q = now.r.worldOrigin(id);
      if (!close(p.x, q.x) || !close(p.y, q.y)) out.push(`place:${id}`);
    }
  }
  return out;
}

function scenario(seed: number, kind: Kind): void {
  withSeed(seed, () => {
    const docA = new Y.Doc();
    // The order of the client ids decides who wins a concurrent write.
    docA.clientID = seed % 2 === 0 ? 1000 + seed : 3000 + seed;
    const a = setupBasics({ doc: docA });
    const b = setupBasics({ doc: forkDoc(docA, 2000 + seed) });
    const random: RandomSource = seededRandom(seed);
    const chance = (p: number) => random() < p;
    const int = (n: number) => Math.floor(random() * n);
    const sync = () => {
      syncDocs(a.doc, b.doc);
      expect(toSnapshot(b.doc)).toEqual(toSnapshot(a.doc));
    };
    const all = (t: BasicsSetup, command: string) => {
      for (
        let guard = 0;
        guard < 50 && t.host.commands.isEnabled(command, t.env());
        guard++
      )
        t.run(command);
    };

    // The setup, by one of them; it is not part of anybody's history.
    const maker = chance(0.5) ? a : b;
    const outer = chance(0.25) ? maker.frame(0, 0, 900, 900) : null;
    const c = maker.frame(20, 20, 600, 600, outer);
    const members: ElementId[] = [];
    for (let i = 2 + int(2); i > 0; i--) {
      const what = int(4);
      if (what < 2) members.push(maker.shape(20 + 40 * i, 20, 10, 10, c));
      else if (what === 2) {
        const frame = maker.frame(20 + 40 * i, 100, 30, 30, c);
        maker.shape(2, 2, 5, 5, frame);
        members.push(frame);
      } else {
        const first = maker.shape(20 + 40 * i, 200, 10, 10, c);
        const second = maker.shape(20 + 40 * i, 220, 10, 10, c);
        members.push(maker.must<ElementId>(BASICS.group, { ids: [first, second] }));
      }
    }
    const z = maker.shape(700, 700);
    sync();
    a.undo.clear();
    b.undo.clear();
    const first = seenBy(a);

    // A wraps some of them.
    const chosen = members.filter(() => chance(0.6));
    if (chosen.length === 0) chosen.push(members[0]!);
    const made = (command: string, ids: readonly ElementId[] = chosen) => {
      const outcome = a.run<ElementId>(command, { ids });
      return outcome.ok ? outcome.value : undefined;
    };
    let wrapper: ElementId | undefined;
    const wrap = int(7);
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
    } else if (wrap === 5) {
      wrapper = made(BASICS.frame);
      if (chosen.length > 1) made(BASICS.group, chosen.slice(0, 2));
    } else {
      // Two moves of the same elements: into a first frame, then into the wrapper.
      const before = a.frame(400, 300, 100, 100, c);
      a.run(BASICS.reparent, { ids: chosen, target: before });
      wrapper = a.frame(300, 300, 100, 100, chance(0.5) ? c : null);
      a.run(BASICS.reparent, { ids: chosen, target: wrapper });
    }
    if (wrapper === undefined) return;
    sync();

    // B deletes something; A, not yet aware, perhaps works on the wrapper.
    const what = int(4);
    const target =
      what === 0
        ? wrapper
        : what === 1
          ? chosen[int(chosen.length)]!
          : what === 2 && outer !== null
            ? outer
            : c;
    b.run(BASICS.delete, { ids: [target] });
    const work = int(5);
    if (work === 0) a.run(BASICS.move, { ids: [wrapper], dx: 5, dy: 0 });
    else if (work === 1) a.run(BASICS.rename, { id: wrapper, name: "N" });
    else if (work === 2) a.run(BASICS.move, { ids: [chosen[0]!], dx: 1, dy: 1 });
    const last = seenBy(a);
    if (chance(0.7)) sync();

    let worked = false;
    for (let i = 3 + int(LENGTH); i > 0; i--) {
      const roll = random();
      if (roll < 0.4) a.run(BASICS.undo);
      else if (roll < 0.6) a.run(BASICS.redo);
      else if (roll < 0.7) b.run(BASICS.undo);
      else if (roll < 0.78) b.run(BASICS.redo);
      else if (kind === "moves by the other user" && roll < 0.86) {
        const pool = [wrapper, c, ...chosen, ...(outer === null ? [] : [outer])];
        const moved = pool[int(pool.length)]!;
        if (chance(0.75))
          b.run(BASICS.move, { ids: [moved], dx: 10 + int(5) * 20, dy: 30 });
        else
          b.run(BASICS.reparent, {
            ids: [moved],
            target: chance(0.5) ? null : pool[int(pool.length)]!,
          });
      } else if (roll < 0.9 || kind !== "other work by the first user") sync();
      else {
        a.run(BASICS.move, { ids: [z], dx: 3, dy: 0 });
        worked = true;
      }
    }

    // After other work, what A can redo no longer leads to what it saw after
    // its last step: what was there before its first step must still be there.
    const exact = kind !== "moves by the other user" && !worked;
    const check = (label: string, then: Seen, whole = true) => {
      const found = differences(worked ? first : then, seenBy(a)).filter(
        (d) => (exact && whole) || d.startsWith("gone") || d.startsWith("missing"),
      );
      expect(found, label).toEqual([]);
    };
    sync();
    all(b, BASICS.undo);
    sync();
    // A redo that was held back earlier is still to be redone after this.
    all(a, BASICS.redo);
    sync();
    check("all redone", last, false);
    all(a, BASICS.undo);
    sync();
    check("all undone", first);
    all(a, BASICS.redo);
    sync();
    check("all redone again", last);
    all(a, BASICS.undo);
    sync();
    check("all undone again", first);
  });
}

describe("two users, a wrapper, a delete, and then the whole history", () => {
  for (const kind of [
    "undo and redo only",
    "other work by the first user",
    "moves by the other user",
  ] as const)
    it(`nothing is gone when all is redone, undone and redone again, with ${kind} in between (seeds ${SEEDS[0]} to ${SEEDS[SEEDS.length - 1]})`, () => {
      for (const seed of SEEDS) {
        try {
          scenario(seed, kind);
        } catch (error) {
          throw new Error(`seed ${seed}: ${String(error)}`, { cause: error });
        }
      }
    }, 600_000);
});
