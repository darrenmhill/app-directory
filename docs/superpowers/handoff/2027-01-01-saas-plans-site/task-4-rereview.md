# Task 4 re-review: fix rounds 1–2 (f048e23..06d3bcb)

### Finding Verdicts

- **Important 1: Stripe read before the organisation lock, so a stale state could be stored with the highest version.** ADDRESSED.
  - src/lib/plans/webhook.ts:685-687: `syncPlan` now opens the transaction, calls `lockSubscription(tx, subscriptionId)`, and only then calls `api.planSubscription`/`planSchedule`. Every event for one subscription reads Stripe and writes in turn, so an older read can't commit after a newer one.
  - Covered by the test "a slow answer from Stripe overtaken by a newer one never wins" (RED then GREEN in the report).
- **Ruling: keep the older of two live subscriptions by Stripe `created`; the newer is cancelled and refunded.** ADDRESSED, with one race left open (see New 1).
  - stripe.ts:205,252 adds `created`, and webhook.ts:704 compares it.
  - Newer arriving second: stored as a duplicate (state.ts:582-588) and cancelled after commit (webhook.ts:717). Its invoice is refunded in `invoicePaid` (webhook.ts:774).
  - Newer stored first: cancelled, and its recorded payments refunded, inside the transaction (webhook.ts:710-712). It is then ended and marked `duplicateOf` the new row (state.ts:578, 601). The kept subscription's row gets version max+1 and a notice.
  - Ties (same second) keep the one stored first. That is deterministic.
- **Minor 1 ("older" meant "first stored").** ADDRESSED: the choice now uses `created` (webhook.ts:704).
- **Minor 2 (a late event for a duplicate was stored and notified).** ADDRESSED.
  - Duplicates are stored with `duplicateOf` and `version: 0`, and forced to ended (state.ts:582-588). That path returns before `notify`.
  - The `duplicateOf` column is nullable (schema.prisma:137).
  - A subscription first seen already ended, for an organisation with history, gets no notice (state.ts:602). The newest-row check now ignores duplicates (state.ts:615).
- **Minor 3 (`incomplete` counted as live).** ADDRESSED.
  - Stripe `incomplete` maps to `incomplete` (stripe.ts:247), and `syncPlan` returns before any write (webhook.ts:694).
  - The licence mapping `renewalOf` is untouched. One residual is listed under New 3.
- **Minor 4 (a plan refund racing its invoice could reach the licence `chargeRefunded`).** ADDRESSED. I judge the deviation sound.
  - `marks` now routes `charge.refunded` by the `Payment` row (payments/webhook.ts:400-407, 435-441): plan row → plan code, licence row → licence code, no row → nothing (`handleEvent` returns at :451).
  - With no row, the licence `chargeRefunded` already returned with no Stripe call (payments/webhook.ts:~100, `if (!payment) return`). So licence behaviour is identical, and the protected `api.calls == []` test holds.
  - The plan side gets the refund later: `invoicePaid` applies `invoice.refundedPence`, read fresh by `api.invoice` (plans/webhook.ts:776).
  - There is still a small race: the invoice is read, then the refund happens, then the row is created. It existed before this change and is shared with licences (see Out-of-Scope).
- **Minor 5 (default 5 s interactive-transaction timeout).** ADDRESSED: `{ timeout: 20_000 }` (plans/webhook.ts:670, 714). A related residual is listed under New 2.
- **Minor 6 (`Payment.kind` from `billing_reason`).** ADDRESSED.
  - stripe.ts:275-279: `subscription_create` → `new`, `subscription_update` → `change`, otherwise `renewal`.
  - The plan's first paid invoice is `new` (plans/webhook.ts:755, 768).
  - The admin label is at page.tsx:164.
- **Minor 7 (`issued` fixed when the notice is written).** NOT ADDRESSED in code. It is still `Date.now()` in `planState` (state.ts:~51), and the report defers it to Task 6 (report:87). That is acceptable, because the review itself assigned it to Task 6. Ledger it for Task 6.
- **Finding 4a: `Payment.kind` new / change / renewal.** ADDRESSED (as Minor 6 above).
- **Finding 4b: a missing Plan row throws instead of counting 0 users.** ADDRESSED.
  - `findTier` throws for the current tier and the pending tier (state.ts:515-519, 527-528), inside the transaction, so it rolls back and Stripe retries.
  - The duplicate path never calls `notify`, so a duplicate is not blocked by this.

### New Breakage in the Fix Diff

1. **Important: a missed refund when the older subscription takes over between the newer one's `syncPlan` commit and its Payment insert** (plans/webhook.ts:731-774 with :711-712).
   - Sequence:
     - `invoice.paid` for the newer subscription P2 runs `syncPlan`. P2 is live and not yet a duplicate, so the result is `duplicate: false`, and the transaction commits.
     - Before P2's `payment.createMany` (:756), `checkout.session.completed` for the older P1 takes the organisation lock. It takes over from P2 and refunds only P2's Payment rows (:711), and there are none yet.
     - P2's `invoicePaid` then inserts the Payment. It does not refund, because `duplicate` is false (:774).
   - Result: P2 is cancelled but its charge is kept. No later event refunds it, because the event succeeded and no other P2 invoice follows.
   - The window is milliseconds. But it is exactly the two-checkouts-at-once case, and it loses customer money.
   - Fix, either of:
     - create the plan Payment row inside `syncPlan`'s transaction, under the locks (pass the invoice facts in);
     - or, after `createMany`, re-read the row's `duplicateOf` and refund when set. A repeat refund is safe now that `charge_already_refunded` counts as done.
   - Add a test: hold P2's `invoicePaid` between `syncPlan` and the insert, while P1 takes over.
2. **Minor: database connections and locks are held across several Stripe calls** (plans/webhook.ts:685-714).
   - The takeover path makes up to three or more Stripe calls while the organisation lock is held: `planSubscription(live)`, `cancelNow`, and N `refund`s (:704-712).
   - Each plan event also holds a pooled connection while Stripe answers. A burst larger than the pg pool could stall page queries for seconds.
   - The Stripe SDK's own timeout (80 s by default, with retries) is longer than the 20 s transaction timeout. After Prisma expires the transaction, the callback can still run `cancelNow`/`refund` and then fail on the database. Retries are idempotent (`cancelSubscription`, and `refundPayment` treating already-refunded as done), so no money is lost.
   - Consider giving the plan Stripe calls a timeout under 20 s.
   - Deadlock check:
     - The lock order is always subscription → organisation (:686, :698). The takeover never takes the other subscription's lock. `recordPlan`'s second organisation lock re-enters the same transaction's lock.
     - Two subscriptions of one organisation each hold their own subscription lock and queue on the organisation lock. Whoever holds the organisation lock waits on no subscription lock. There is no cycle, so no deadlock.
3. **Minor: an incomplete subscription that expires is still stored** (plans/webhook.ts:693-694, state.ts:602).
   - `customer.subscription.deleted` (forced `ended`), or an update to `incomplete_expired` (mapped `ended`), for a never-paid subscription is stored as an `ended` row.
   - For an organisation with no history, `_max.version === null`, so PE-CC gets an `ended` notice for a subscription it never heard of.
   - The row also counts as "had a subscription", so that organisation loses its one trial.
   - This is no worse than before the fix (it was stored as `past_due` then), but Minor 3's "isn't stored until it is paid" doesn't hold for this path.
   - Suggested fix: with no stored row, skip an ended subscription that never had a paid or trialing state. Or, simpler, skip it when the organisation has no row at all.
4. **Minor: licence-visible side effects.**
   - `invoiceFacts` now gives `change` for a licence's `subscription_update` invoice, which was `renewal` before (stripe.ts:277). Licences have no in-place updates today, so this is cosmetic.
   - `refund` treating `charge_already_refunded` as success makes the admin Refund button answer ok instead of 502 for an already-refunded payment (noted in the report). It is harmless, because the webhook updates the row.
5. **Minor: `earlier` count race and trial upgrades** (plans/webhook.ts:755, 768).
   - Two first invoices processed side by side can both be labelled `new`.
   - An upgrade during a trial (the first payment is `subscription_update`) is labelled `change`, not `new`.
   - This is reporting only.

### Out-of-Scope Observations

- Pre-existing and shared with licences: a `charge.refunded` can arrive after `invoice.paid` has read the invoice (refunded 0) but before it inserts the Payment row. The refund then finds no row, and the later insert carries `refundedPence: 0`.
  - For a licence, a full refund in that window is never applied: the licence is not revoked and the subscription is not cancelled.
  - For a plan it is only bookkeeping.
  - Ledger this for the final review.

### Verdict

**Fix round:** Findings remain open:
- New Important 1: a missed refund for a newer duplicate whose `invoice.paid` races the older one's takeover.
- Minor 7 is deferred to Task 6 by design, and does not block.

All other findings are addressed. The lock order has no deadlock, and licence events behave as before except for the cosmetic Minor 4.
