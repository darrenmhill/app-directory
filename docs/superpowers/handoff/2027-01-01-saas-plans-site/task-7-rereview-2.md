# Task 7 re-review, fix round 2 (2ff7c41..ebd1dfa)

### Finding Verdicts

- **Minor 1: above-most check outside the transaction and locks; refused improvements** — ADDRESSED. src/lib/plans/admin.ts: `savePlan` calls `lockedOnTier` inside its transaction (organisation locks, then a second read) before counting; `isWorse` compares the excess before and after, for current and waiting seats separately, so only a change that takes a subscription further above the most is refused. Tests cover the concurrent seat change and the better/worse cases. Raising `includedUsers` so a subscription goes further above is still refused even if `maxUsers` rises by less; that matches "refuses only what gets worse" and the report flags it.
- **Minor 2: rename kept in Stripe when the DB save fails** — ADDRESSED. The rename runs after the refusal check, inside the transaction; on a later failure (`renamed` set) the stored name is put back, and a failure of that is logged with product ID and name to set. The answer stays 500. Test covers both paths.

### Lock order

No deadlock found. The webhook takes subscription, then organisation (webhook.ts:56, :70). The save takes only organisation locks, in (account, id) order, and never a subscription lock, so it cannot close a cycle; two saves use the same order. The Plan row is locked by `tx.plan.update` after all organisation locks, and the webhook only reads plans. `changePlan` holds only its `plan-change:` lock, which the save never takes.

The Stripe rename now runs under the organisation locks (at most about 13 s). Together with a wait for a later organisation's lock, this can make a webhook for an earlier one run out of its 40 s; it then answers 500 and Stripe retries.

### New Breakage in the Fix Diff

No Critical or Important.

- Minor: admin.ts `lockedOnTier` — the second read can return a subscription first stored, or moved onto the tier, while a lock was waited for, whose organisation was never locked. It is counted and noticed, but an event for it can still run alongside the save. Very narrow; "Send state again" corrects a stale notice.

### Checks run

- Read the diff and, for lock order, state.ts, webhook.ts, change.ts, products.ts and stripe.ts.
- Tests not re-run (read-only review; they empty the test database). The report says 24/24 and `npm test` 341/341; the three added tests match the code.

### Verdict

**Fix round:** Both findings addressed, no new Critical/Important breakage.
