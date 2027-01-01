# Task 4 review: Webhook routing and plan state (75bcf42..f048e23)

Reviewed from the review package alone, in one pass. Outside the diff I checked three named risks only: (1) the licence `chargeRefunded` (src/lib/payments/webhook.ts:96-118), to see what it does with refunds that now reach it with no plan `Payment` row. (2) `planSubscriptionFacts`/`renewalOf` (src/lib/payments/stripe.ts:68-120), to see how Stripe statuses map to plan `status`. (3) A grep for app names in the new src files: none found.

### Spec Compliance

- ✅ Spec compliant, with two recorded deviations, both acceptable:
  - `recordPlan(facts, pending, email, tx): Promise<string | null>` replaces `(facts, email, tx): Promise<void>` (src/lib/plans/state.ts:107). The schedule is a Stripe call, so it belongs outside the transaction, and the `null` return is how duplicates are reported. Later tasks that call `recordPlan` need this signature.
  - A duplicate subscription is "first stored" rather than "older" (see Minor 1).
  - Every brief item is present:
    - routing before the licence switch (src/lib/payments/webhook.ts:153-161)
    - trial checkout `no_payment_required` → a `trialing` row (src/lib/plans/webhook.ts:96-98)
    - deleted → `ended` (:113)
    - `invoice.paid` Payment only when `amountPence > 0` (:50)
    - a refund never cancels (:71-79)
    - pending fields from `planSchedule(scheduleId)`, cleared with no schedule (state.ts:57-76, plans/webhook.ts:30)
    - version increment and `PlanNotice` in one transaction (state.ts:137-139)
- ✅ Controller rulings: the body is stored unsigned (state.ts:86-87). The duplicate is cancelled, its payment refunded once (guarded by `amountPence > refundedPence`, plans/webhook.ts:46) and a warning logged. It is not stored. I judge not storing it sound: it keeps a stray `ended` notice from ever reaching PE-CC. The cost is that the refunded duplicate has no `Payment` row, so it appears only in the log and Stripe. No specific plan app is named in src.
- ✅ Extras in the report, each judged:
  - Versions carry on across an account's subscriptions (state.ts:118-119): needed, because PE-CC drops lower versions. Keep.
  - Only the current subscription sends notices (state.ts:132-136): needed, so that a late event for the old subscription can't lock out one taken again. Keep.
  - The per-organisation advisory lock (state.ts:109): keep. See Important 1 for what it does not cover.
- ✅ `tests/webhook.test.ts` is untouched by the diff.
- ⚠️ Cannot verify from the diff: the full-suite result (247/247) and the clean `tsc`/`eslint` are the implementer's report only. I ran nothing.

### Strengths

- The routing is conservative. Plan code re-checks with Stripe (`checked`, plans/webhook.ts:13-15), so a forged or mis-marked `kind: "plan"` is ignored. A plan app marked otherwise is logged and ignored (payments/webhook.ts:156-159). Unmarked licence events keep the old path, and charge routing is database-only, so `api.calls == []` still holds for licence refunds.
- Change detection compares only the Stripe-decided state (state.ts:58-77, 123). Email and customer updates are "quiet" and never bump the version. That matches "version rises once per real change".
- The guards are correct: ended stays ended (state.ts:114), pending is cleared when ended (:60), and a duplicate refund never repeats (plans/webhook.ts:46).
- The tests cover the brief's Review Focus against a real database:
  - the same event twice
  - `updated` before `completed`
  - 5×5 concurrent events
  - trial with no 0-pence Payment
  - schedule pending parts
  - duplicates, paid and trial
  - resubscribing
  - cross-kind ignore
  - failure propagation

### Issues

#### Critical (Must Fix)

None.

#### Important (Should Fix)

1. **src/lib/plans/webhook.ts:23-31 with state.ts:109: Stripe is read before the per-organisation lock, so a stale read can commit last and win.**
   - `syncPlan` fetches `planSubscription` (and `planSchedule`) outside the transaction. The lock only orders the writes, not the reads.
   - Sequence:
     - Event E1 fetches state S1.
     - The subscription changes to S2, for example a seat change through `updatePlanNow`, or `past_due` → `active` after a retry.
     - E2 fetches S2 and commits as version n+1.
     - E1 then takes the lock and commits S1 as version n+2.
   - `changed` is true, so the stale S1 is stored and sent to PE-CC with the highest version. PE-CC keeps it and drops nothing older.
   - No further event corrects it until the next change (possibly the next renewal).
   - Only `ended` is protected. Seats, tier, status and pending can all regress.
   - This is exactly the Review Focus "newest state wins". The concurrency test (tests/plan-webhook.test.ts "events side by side") uses identical facts for every event, so it cannot catch this.
   - Fix: read Stripe after taking the lock. Inside `prisma.$transaction`, take the advisory lock first, keyed by subscription ID or by account from the event metadata, then call `planSubscription`/`planSchedule`, then write. This needs a larger interactive-transaction `timeout`.
   - Test: a fake whose first `planSubscription` call resolves after a second call that returns a newer state. Assert that the stored row and the last notice hold the newer state.

#### Minor (Nice to Have)

1. **state.ts:116-117: "older" is interpreted as "first stored", not as the earlier-created Stripe subscription (the controller's ruling).**
   - Normally they coincide, because a Checkout subscription is created on completion and its events arrive first.
   - Under retries or reordering, the newer one can be kept. If the two Checkouts were for different tiers, the customer keeps the later tier.
   - The money outcome is the same: one kept, one refunded.
   - Either accept this as the ruling's meaning, or compare Stripe `created` (this needs the field in `PlanSubscriptionFacts`, and handling for cancelling an already-stored row).
2. **state.ts:116-120: an event for the duplicate that arrives after the kept subscription has ended gets stored.**
   - Example: a very late retry of the duplicate's `customer.subscription.deleted`.
   - With no live row, it is created as a new `ended` row with version max+1, and PE-CC gets an `ended` notice. The real subscription had already ended, so the harm is small. It is an edge case, worth a comment.
3. **stripe.ts:69-70: an `incomplete` subscription maps to `past_due`, which is live.**
   - An `invoice.payment_failed` on an incomplete first payment creates a live `past_due` row.
   - That row notifies PE-CC and blocks a new checkout with `already_subscribed` until `incomplete_expired` (about 23 hours).
   - Consider ignoring plan subscriptions that are still `incomplete` and have no stored row.
4. **payments/webhook.ts:142-144 with :96-105: a plan refund that is concurrent with its `invoice.paid` can be routed to the licence `chargeRefunded`.**
   - The licence lookup is not filtered by `licenceId`, so it may update the plan Payment's `refundedPence`.
   - The effect is harmless: the same monotonic write, then an early return because there is no licence. But it technically breaks "licence code never acts on plan". Filtering the licence lookup to `licenceId: { not: null }` would close it, but that changes licence code. Leave it unless the controller wants it.
5. **plans/webhook.ts:31: the per-organisation lock runs inside an interactive transaction with Prisma's default `timeout`/`maxWait` (5 s / 2 s).**
   - A burst of events for one organisation can time out and get a 500. Stripe retries, so this is safe, but noisy.
   - This gets worse if Important 1 is fixed by calling Stripe inside the transaction: set explicit values.
6. **plans/webhook.ts:65: `Payment.kind` comes from `billing_reason`.**
   - The first real charge after a trial, and an upgrade's pro-rata invoice, are recorded as `renewal`.
   - This matches the licence behaviour. It is a reporting nuance to note for the admin totals task.
7. **state.ts:51: `issued` is fixed when the notice is written, not when it is sent.** Task 6 should decide whether to re-serialise. It must sign the exact bytes it sends.

### Assessment

**Task quality:** Needs fixes

**Reasoning:** Routing, idempotency, trial handling, duplicates and licence isolation are correct and well tested. However, Stripe facts are read outside the per-organisation lock, so a stale read can commit last with the highest version. That breaks "newest state wins" for every field except `ended`. It should be fixed and tested before later tasks rely on `recordPlan`.
