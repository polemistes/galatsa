# 0028 Undo against another user's delete: what is held back, what is recorded, and what the history keeps

- Status: proposed
- Date: 2026-12-01
- Code: `settleStep`, `holdBack`, `release`, `finish`, `placedBy`, the refreshing of marks in `afterTransaction` and the stack handlers of `createUndoManager` in `packages/core/src/ydoc/track.ts`; `DeleteMark.creation` in `packages/core/src/model/types.ts`, read in `model/grammar.ts`, written in `ydoc/ops.ts`, `ydoc/document-ops.ts` and `ydoc/snapshot.ts`; `packages/extensions/basics/src`: `into-delete-review.test.ts`, `undo-revisions-review.test.ts`, `held-back-review.test.ts`, `kept-places-review.test.ts`, `held-back-undo.test.ts`, `into-delete-scenarios.test.ts`, `redo-all-undo-all.test.ts`, `kept-places-scenarios.test.ts`, `concurrent.test.ts`, `lostRevisions` in `testing.ts`

## Context

An undo or redo that changes an element's container is finished by the undo manager before the work tracker judges it ([0001](0001-document-model-and-file-format.md) section 10). Two of its rules are about another user's delete: a change that would take an element _out of_ a delete is held back, and, since [0014](0014-stacking-and-frames.md), so was one that would put a visible element _into_ a delete. Two windows on the same presentation already merge through the storage layer, so these rules are in use before any synchronisation between machines.

A review of the second rule found two ways to lose work and three other errors:

1. **Held back in a frame that the undo then removes.** Undoing a frame put around elements, after another user deleted the container they had been in, kept the elements in the frame, and the same undo removed the frame (its creation taken back, with what the user sees in it): the elements were gone by the undoing user's own mark. The other user's undo of the delete no longer brought them back, and a tidy up made that permanent.
2. **A revision entry deleted by undo or redo.** The stack item of the writes that finish an undo also covered a revision entry that the tracker wrote in between. Undoing or redoing the step later deleted the entry: an element that had survived a delete was hidden by it, or a deleted one came back.
3. **A held-back undo could never be done.** After a redo, the undo put back the value that had held it back.
4. **The next undo skipped a step.** The value that held a key back stood in the way of an older step of the same key (0001 section 13, item 25).
5. **An element jumped.** The rule that keeps an element's place took its place to depend on a position the step wrote, because a container above had once been in the frame the step moved.

A review of the changes that followed found the first one again by three other ways, all ending in "undoing the making of a frame removes it with what the user sees in it":

6. An element held back in a new frame, when other work had cut the held-back step out of the undo history before the frame's creation was undone.
7. An older step undone over a held-back value, then all redone and all undone: the older step's undo was skipped and dropped, and the press went on to the making of the frame, with the element in it.
8. An element that another user had moved out of the new frame and back: Yjs never undoes over another user's later write, so the first user's undo left it in the frame. (This one was there before any of these changes.)

and that an element in its place by chance was moved by what keeps the containers above it (9). Each of the nine has a test that failed before the change that settled it.

## Decision

The rules themselves are in 0001 section 10; this is what changed, and why this way.

### Undoing a creation removes what was created, and nothing else

The mark a record is created with says that it is one (`creation: true`, a new field of the delete mark, in the document and in files). When an undo puts it back, it lists the records that were made with it, with their current revisions: the frame itself, and for a pasted frame what was pasted in it. It no longer lists what the user sees in the frame at that moment. What is in the frame and was not made with it stays where the frame was, as the members of a dissolved group do.

This refines the rule that an undone creation removes the element with what the user sees in it (an approved proposal; the refinement is our choice). For one user alone one thing changes, and it was accepted. The undo history takes out of a frame everything that user put there before it comes to the frame's creation, and what was made in the frame is removed by its own mark, so there the two rules give the same. That was checked: 80 random one-user histories of 400 commands with bursts of undo and redo, then undo all, redo all, undo all, give at every one of 110 698 steps (78 698 of them an undo or redo) the same picture, the same removed records, the same revisions and the same stack sizes as before the change. The same comparison with a tidy up now and then (in a later review) found the difference: a group or frame that was pasted or duplicated with its contents, then dissolved (ungrouped, or removed keeping its contents), then made a place marker by a tidy up. Undoing the paste used to leave the pasted members on the canvas, because the mark listed what the user saw in the container, and the members of a removed container are not seen in it. Now it removes them, with the rest of what was pasted. 14 of 100 histories with tidy ups differed, the five that were looked at all in this way, and all to the better: after undoing everything, the old rule left elements on the canvas in 12 of them, the new one in none. `held-back-undo.test.ts` has the case. With two users, the elements of findings 1, 6, 7 and 8 were all "seen in the frame" without being the frame's: this one rule settles all four, whatever the undo history has kept or lost. An earlier attempt kept a held-back element out of the marks the user's undos write, for as long as the held-back step was in the undo history; that failed when the history was cut (6), and kept an element out of the user's own later delete. It is gone.

Why a field, and not a memory of which marks this session made: another replica can put the mark back too (it restores the frame and undoes that), and must then refresh it by the same rule. A reader from before this change does not know the field: it reports it as unknown, and a file that has gone through such a reader and back loses its merge identity (read in the code, not run). The format version is not raised for that, because nothing older has to be supported before the first release (the users' decision).

### Into a delete: the change is made, and recorded as work

The undo is made. The topmost elements that the user saw before it and that the delete would hide after it get a new revision, although they are hidden when the tracker judges the undo. The delete did not see that work, so they stay, shown where the deleted container is, which is what happens to an element moved into a container without knowing of its delete (0001 section 5.7). The other user's undo of the delete gives the container back with them in it, and the first user's redo puts the frame or group around them again. Whether the undo is made before or after the delete arrives no longer matters.

The topmost such elements, and not the moved elements above them, because a moved container may itself be deleted (with something in it that survived): giving it a new revision would bring it back. Before the work is recorded, the document is resolved with new revisions for the chosen elements, and everything the step affects must be shown or deleted as before the undo. If it is not (no case is known: of 2106 such undos counted in the scripted scenarios, and 1175 in the second review, none needed it), the change is held back as for "out of a delete". The two rules are applied in turn until both hold; before, the second was applied once, and the first was not checked again after it.

### Out of a delete: held back, and the history says so

This rule stays, because the alternative is to bring back what another user deleted. What changed is what a hold leaves in the undo history. A held-back key is treated as not undone:

- the value that holds the key back is linked as the continuation of the value that was there (the link Yjs follows from a value to what it was brought back as), and the link from the value before the step to the value the undo put there for a moment is cleared;
- that write is left out of the stack item the step becomes, so a redo leaves the key alone;
- what the step's stack item has for the held-back key travels with the step to the other stack (kept beside the stack item, not in its `meta`, which the command layer copies), and is merged into the stack item that a redo of the step makes. When everything a step does was held back, the redo changes nothing and Yjs makes no stack item; the undo manager then puts one on the stack itself;
- the values the held-back keys' values had replaced are put into the step's stack item as made and taken away, which does nothing when the item is used, but lets an older step's undo pass them.

So redo and then undo does what the undo could not do before.

**An older step undone over a held-back value.** It finds the held-back value where its own would be, and takes the key from there to the value from before the older step. If that too would bring back what is deleted, it is held back in its turn; the key is then held back for both steps, and each keeps its own part. If it is not held back (the other user has restored meanwhile), the element is where undoing both steps in turn would have put it, and the hold is let go (`release`): the links are put back as Yjs left them, the parts no longer travel, and the stack items are given what they would have had, so that each brings back, when redone, what the step after it took away. Redo all and undo all then take one step per press, in order. Without this, the older step's redo took the held-back step's value for its own, its next undo was skipped and dropped, and the press went on to the step before (finding 7). The alternative, to hold the older step back as well, keeps the history in order too, but then undo does nothing, press after press, although the other user has restored.

Only the changes of container that take something out of the delete are held back: of the moved elements above what would come back, each one whose change alone does it; all of them if it takes several together. Before, every moved element above a finding was held back, also a container that had nothing to do with it (seed 39 of the two-user test, once the other changes had altered its scenario).

### What a finishing transaction wrote, and no more

The finishing transactions and the tracker's recording are all started while the undo's transaction ends, and Yjs takes as written by a transaction everything written until that transaction is cleaned up. Each finishing transaction now notes the range of items it writes, and the stack item gets exactly those. The alternative, letting the tracker wait until the finishing transactions are cleaned up, would move the recording out of the batch of transactions it belongs to and leave more time between a change and its revision (0001 section 13, item 6).

### What an element's place depends on, and keeping places from the top down

A position's own space is followed only where the position is converted from it (rule 3 of 0001 section 5.3). A position with a shift for its space in a rebase in effect does not depend on where that space is.

With its exemption gone, the two-user test met 0001 section 13, item 26 (seed 193): an undo that puts an element back into a container, and that container back into another, when both then need a rebase to stay where they are. Each rebase was worked out against the document as the undo left it, so the element's was worked out against a container that the container's own rebase then moved. And which elements need one was found once, so an element that was in place only by chance, until the containers above it were kept, got none (finding 9). Places are now kept in rounds: what has moved is found, the topmost moved elements it depends on get their rebase, and what has moved is found again with those in place. Item 26 is settled.

### The tests

`concurrent.test.ts` (0005 section 12.1): the exemptions of its rule 1 are narrowed to what 0001 section 13 says (a cycle: only when the undo changed the chain of containers above the element; a converted position: only when the undo changed the container or rebase of something it is converted through), the one for item 26 is gone, and their use is counted, printed and bounded at one undo in a thousand. It also prints how many presses rule 4 did not judge because they passed over more steps than it follows. Rule 3 asks that what disappears is gone by the user's own marks alone. Rule 4 (the undo is done) follows a press through the steps it passes over to the one it takes, counts a value as the step's also when it has been written again since (redone, or held back), passes a rebase that the undo wrote anew, and exempts only what would bring back something deleted. A fifth rule, also in the scenarios test: no undo or redo takes away a revision entry that still counts.

`into-delete-scenarios.test.ts` has a second kind of scenario, in which the other user deletes the wrapper, which reaches "out of a delete" in most runs. `redo-all-undo-all.test.ts` (from the second review) ends such scenarios with the whole history: the other user undoes all, the first redoes all, undoes all, redoes all and undoes all, and nothing the first user saw at those points of its history may be gone; where nothing but undo and redo happened in between, it is all in the same containers and places from the first "undo all" on (a redo held back earlier is still to be redone after the first "redo all"). `kept-places-scenarios.test.ts` (also from the second review) takes nested containers and what is in them out in one step, lets the other user move things, and asks that no undo or redo moves anything on the canvas.

## Known limitations

- **The instant between an undo into a delete and its recording** (0001 section 13, item 6): a replica that has the undo but not yet the new revisions does not show the elements until those arrive, and a tidy up there in that instant deletes them. The storage layer hands a window's updates on together; synchronisation between machines has to see to it.
- **A hold still writes.** A held-back undo changes nothing for its user but writes the place keys twice, and so takes part in "the last writer wins" against a change of the same keys that another user makes at the same time. This is for the work on synchronisation.
- **A frame that its maker can no longer take back** (0001 section 13, item 29), **a press that passes over steps** (item 30) and **an undo that another user's later write stands in the way of** (item 31) are Yjs's undo as it is; none of them loses anything now.
- **A held-back redo waits for an undo and a redo** (0001 section 13, item 32): when the other user has taken the delete back, "redo all" does not redo the step, which is on the undo stack already.
- **Places kept in rounds cost a round more.** Undoing a grouping of 1000 elements after the other user moved the group takes about 175 ms where it took about 153 (measured in a review); accepted.
- **Letting go of two holds at once is tested by hand only** (`held-back-undo.test.ts`). The scripted scenarios hold a key back for a second step now and then (224 of 10 512 held-back keys, counted over 2000 seeds of each of the two tests) and let go of one hold (26 times), but never met a third step undone over two.

## Tests

- `into-delete-review.test.ts` and `undo-revisions-review.test.ts`: the first review's 17 cases. `held-back-review.test.ts` and `kept-places-review.test.ts`: the second review's 11, with their controls. Each with the client ids in both orders where the order matters.
- `held-back-undo.test.ts`: two moves held back and undone in turn after the restore; the older step undone over a held-back one, then redone and undone step by step; a held-back redo; a step held back in part, and in whole (the document unchanged by its redo, the step on the stack with its name); an element held back in a frame whose creation is then undone; a group moved into a delete by an undo; the same outcome before and after the delete arrives; what an undone making of a frame leaves (an element the other user moved out and back, elements the other user put in) and takes (what was pasted with a pasted frame).
- `packages/core/src/ydoc/undo-settle.test.ts`: an element and the container it goes back into both keep their place.
- `into-delete-scenarios.test.ts`: seeds 1 to 15 000 of both kinds. `redo-all-undo-all.test.ts`: seeds 1 to 10 000 of its three kinds. `kept-places-scenarios.test.ts`: seeds 1 to 8000 of both kinds. `concurrent.test.ts`: seeds 1 to 900 with 600 steps.

## Alternatives considered

- **Keep holding back "into a delete", and repair what it cost.** The hold itself is what made the outcome depend on timing, and what put the elements in the frame the undo removes.
- **Record the work on the moved elements** (the first review's experiment). Brings back a moved container that was itself deleted.
- **Keep what is held back out of the marks the user's undos write** (tried, see above). Depends on the undo history still holding the held-back step.
- **Let a redo of a held-back step write the key again, and correct the stack item afterwards.** Works for redo and undo, but leaves the older step skipped, and depends on the order in which Yjs goes through the items.
- **Keep the held-back part on the undo stack.** Every later undo would try it again first, and nothing older could be undone while the delete stands.
- **Hold back an older step that meets a held-back value**, instead of undoing it from where the element is. See above.
