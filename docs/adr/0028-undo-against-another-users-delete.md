# 0028 Undo against another user's delete: what is held back, what is recorded, and what the history keeps

- Status: proposed
- Date: 2026-12-01
- Code: `settleStep`, `holdBack`, `finish`, `heldElements`, `placedBy` and the stack handlers of `createUndoManager` in `packages/core/src/ydoc/track.ts`; `packages/extensions/basics/src`: `into-delete-review.test.ts`, `undo-revisions-review.test.ts`, `held-back-undo.test.ts`, `into-delete-scenarios.test.ts`, `concurrent.test.ts`, `lostRevisions` in `testing.ts`

## Context

An undo or redo that changes an element's container is finished by the undo manager before the work tracker judges it ([0001](0001-document-model-and-file-format.md) section 10). Two of its rules are about another user's delete: a change that would take an element _out of_ a delete is held back, and, since [0014](0014-stacking-and-frames.md), so was one that would put a visible element _into_ a delete. Two windows on the same presentation already merge through the storage layer, so these rules are in use before any synchronisation between machines.

A review of the second rule found two ways to lose work and three other errors. Each has a test that failed before this change.

1. **Held back in a frame that the undo then removes.** Undoing a frame put around elements, after another user deleted the container they had been in, kept the elements in the frame, and the same undo removed the frame (its creation taken back, with what the user sees in it): the elements were gone by the undoing user's own mark. The other user's undo of the delete no longer brought them back, and a tidy up made that permanent.
2. **A revision entry deleted by undo or redo.** The stack item of the writes that finish an undo also covered a revision entry that the tracker wrote in between. Undoing or redoing the step later deleted the entry: an element that had survived a delete was hidden by it, or a deleted one came back.
3. **A held-back undo could never be done.** After a redo, the undo put back the value that had held it back.
4. **The next undo skipped a step.** The value that held a key back stood in the way of an older step of the same key (0001 section 13, item 25).
5. **An element jumped.** The rule that keeps an element's place took its place to depend on a position the step wrote, because a container above had once been in the frame the step moved.

## Decision

The rules themselves are in 0001 section 10; this is what changed, and why this way.

### Into a delete: the change is made, and recorded as work

The undo is made. The topmost elements that the user saw before it and that the delete would hide after it get a new revision, although they are hidden when the tracker judges the undo. The delete did not see that work, so they stay, shown where the deleted container is, which is what happens to an element moved into a container without knowing of its delete (0001 section 5.7). The other user's undo of the delete gives the container back with them in it, and the first user's redo puts the frame or group around them again. Whether the undo is made before or after the delete arrives no longer matters.

The topmost such elements, and not the moved elements above them, because a moved container may itself be deleted (with something in it that survived): giving it a new revision would bring it back. Before the work is recorded, the document is resolved with new revisions for the chosen elements, and everything the step affects must be shown or deleted as before the undo. If it is not (no case is known: counted over 1500 scenarios with 1178 such undos, none needed it), the change is held back as for "out of a delete". The two rules are applied in turn until both hold; before, the second was applied once, and the first was not checked again after it.

### Out of a delete: held back, and the history says so

This rule stays, because the alternative is to bring back what another user deleted. What changed is what a hold leaves in the undo history. A held-back key is treated as not undone:

- the value that holds the key back is linked as the continuation of the value that was there (the link Yjs follows from a value to what it was brought back as), and the link from the value before the step to the value the undo put there for a moment is cleared;
- that write is left out of the stack item the step becomes, so a redo leaves the key alone;
- what the step's stack item has for the held-back keys travels with the step to the other stack (kept beside the stack item, not in its `meta`, which the command layer copies), and is merged into the stack item that a redo of the step makes. When everything a step does was held back, the redo changes nothing and Yjs makes no stack item; the undo manager then puts one on the stack itself.

So redo and then undo does what the undo could not do before, and an older step of the same key is not skipped: undone while the newer one is held back, it moves the element from where it is to where it was before the older step (and is held back in its turn while the delete stands).

Only the changes of container that take something out of the delete are held back: of the moved elements above what would come back, each one whose change alone does it; all of them if it takes several together. Before, every moved element above a finding was held back, also a container that had nothing to do with it (seed 39 of the two-user test, once the other changes had altered its scenario).

**What is held back in a container is not removed with it.** A mark that an undo or redo writes (a frame's creation taken back, a delete redone) does not list an element that a held-back undo or redo of the same user keeps where it is, nor what is inside it, while the held-back step is in the undo history. This is finding 1 again, reached through this rule: after a held-back undo of "move X into the new frame N" (the other user deleted N with X in it), undoing the creation of N listed X, and the other user's undo of the delete did not bring X back.

### What a finishing transaction wrote, and no more

The finishing transactions and the tracker's recording are all started while the undo's transaction ends, and Yjs takes as written by a transaction everything written until that transaction is cleaned up. Each finishing transaction now notes the range of items it writes, and the stack item gets exactly those. The alternative, letting the tracker wait until the finishing transactions are cleaned up, would move the recording out of the batch of transactions it belongs to and leave more time between a change and its revision (0001 section 13, item 6).

### What an element's place depends on

A position's own space is followed only where the position is converted from it (rule 3 of 0001 section 5.3). A position with a shift for its space in a rebase in effect does not depend on where that space is.

### Kept places, from the top down

With its exemption gone, the two-user test met 0001 section 13, item 26 (seed 193): an undo that puts an element back into a container, and that container back into another, when both then need a rebase to stay where they are. Each rebase was worked out against the document as the undo left it, so the element's was worked out against a container that the container's own rebase then moved. They are now worked out from the top down, each against the kept places of the containers above it. Item 26 is settled.

### The two-user test

`concurrent.test.ts` (0005 section 12.1): the exemptions of its rule 1 are narrowed to what 0001 section 13 says (a cycle: only when the undo changed the chain of containers above the element; a converted position: only when the undo changed the container or rebase of something it is converted through), the one for item 26 is gone (see below), and their use is counted, printed and bounded. Rule 3 asks that what disappears is gone by the user's own marks alone. Rule 4 passes a rebase that the undo wrote anew, and exempts only what would bring back something deleted. A fifth rule, also in the scenarios test: no undo or redo takes away a revision entry that still counts. The scenarios test has a second kind of scenario, in which the other user deletes the wrapper, which reaches "out of a delete" in most runs.

## Known limitations

- **An older undo after a held-back one, then redone and undone** (0001 section 13, item 25, rewritten): after a held-back undo, the other user's restore, an older undo of the same element, two redos and two undos, the last undo is skipped and its step dropped from the history. Nothing in the document is lost. The remedy is described there.
- **The instant between an undo into a delete and its recording** (0001 section 13, item 6): a replica that has the undo but not yet the new revisions does not show the elements until those arrive.
- **A hold still writes.** A held-back undo changes nothing for its user but writes the place keys twice, and so takes part in "the last writer wins" against a change of the same keys that another user makes at the same time. This is for the work on synchronisation.
- **A frame's creation undone while the frame is deleted by another user** still lists what that user deleted in the frame (what is held back aside), so the other user's undo of the delete does not bring those back until the first user redoes. That is the rule for two deletes of the same thing (0001 section 5.5); whether the undo of a creation should list less is open.

## Tests

- `into-delete-review.test.ts` and `undo-revisions-review.test.ts`: the review's 17 cases, each with the client ids in both orders where the order matters.
- `held-back-undo.test.ts`: two moves held back and undone in turn after the restore; the older step after a held-back one; a held-back redo; a step held back in part, and in whole (the document unchanged by its redo, the step on the stack with its name); an element held back in a frame whose creation is then undone; a group moved into a delete by an undo; the same outcome before and after the delete arrives. `packages/core/src/ydoc/undo-settle.test.ts`: an element and the container it goes back into both keep their place.
- `into-delete-scenarios.test.ts`: seeds 1 to 9500 of both kinds. `concurrent.test.ts`: seeds 1 to 700 with 600 steps.

## Alternatives considered

- **Keep holding back "into a delete", and repair what it cost.** The hold itself is what made the outcome depend on timing, and what put the elements in the frame the undo removes.
- **Record the work on the moved elements** (the review's experiment). Brings back a moved container that was itself deleted.
- **Let a redo of a held-back step write the key again, and correct the stack item afterwards.** Works for redo and undo, but leaves the older step skipped, and depends on the order in which Yjs goes through the items.
- **Keep the held-back part on the undo stack.** Every later undo would try it again first, and nothing older could be undone while the delete stands.
- **Hold back an older step that meets a held-back value**, instead of undoing it from where the element is. The history stays in order, but once the other user has restored, undo does nothing for as many presses as there are held-back steps.
