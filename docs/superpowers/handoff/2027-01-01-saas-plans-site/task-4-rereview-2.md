# Task 4 re-review: fix round 3 (06d3bcb..222bdf5)

### Finding Verdicts

- **New 1 (Important): a missed refund when the older subscription's takeover runs between the newer one's `syncPlan` commit and its Payment insert.** ADDRESSED.
  - `recordPayment(tx, outcome.id, invoice)` now runs inside `syncPlan`'s transaction, after `lockSubscription` and `lockOrganisation` (plans/webhook.ts:339 in the diff, :352-373).
  - The takeover holds the same organisation lock (diff :306, :325-331). So either:
    - the takeover runs first: P2 is stored with `duplicateOf`, its event returns `duplicate: true`, and `invoicePaid` refunds it (:404);
    - or it runs second: P2's Payment row is committed, and the takeover's `findMany` refunds it (:329-330).
  - The window between commit and insert no longer exists.
  - A repeated refund is safe: `refundPayment` treats `charge_already_refunded` as done.
  - The test runs both orders. As the report says, it could not have failed deterministically on the old code, but the fix removes the window by construction.

- **Pre-existing race: a refund landing between `invoice.paid` reading the invoice and inserting the Payment was never applied (licence and plan).** ADDRESSED.
  - Licence (payments/webhook.ts:98-102):
    - After the insert, `api.charge(chargeId)` is read.
    - If `refundedPence` is higher than the invoice's figure, it goes through the existing `chargeRefunded`.
    - A full refund revokes and cancels. `revoke` is guarded by `isRevoked: false` (licensing/notices.ts:51), so a concurrent `charge.refunded` and this re-read tell the customer only once, and `cancelNow` is idempotent.
  - Plan (diff :408-410):
    - After commit, `max(invoice.refundedPence, charge.refundedPence)` goes through the plan `chargeRefunded`.
    - That path only records the refund, and its `refundedPence: { lt }` guard makes it idempotent.
    - The read is skipped for a 0-pence trial invoice.
  - Error handling: a failing `charges.retrieve` throws, so the event gets a 500 and Stripe retries. On the retry:
    - every step before it is idempotent (`createMany skipDuplicates`, `ensureLicence` by reference);
    - the key is not emailed again (`deliverKey` runs only when a key is made);
    - the plan's `syncPlan` makes no change and writes no second notice.
  - Stripe would only retry for ever if the restricted key cannot read Charges. CLAUDE.md already requires that permission, because `api.invoice` reads the charge. There is no new permanent-failure path.

- **New 2: Stripe calls under the locks must not outlast the 20 s transaction (6 s timeout, 1 retry, plan path only).** ADDRESSED per call.
  - `UNDER_LOCK` reaches the SDK on:
    - `planSubscription`, including the takeover's read of the live subscription (stripe.ts diff :156);
    - `planSchedule` (:179);
    - the takeover's `cancelNow`, on both `cancel` and the fallback `retrieve` (:101, :106, :328);
    - the takeover's `refund` (:118, :330).
  - Those are all the Stripe calls made inside the transaction. `planSubscription` and `planSchedule` are only called from the plan webhook, so licence and request paths keep the SDK defaults.
  - Residual (Minor, below): the limit applies to each call, not to the transaction as a whole.

- **New 3: a never-paid subscription that ends stores nothing, sends nothing, and uses no trial.** ADDRESSED for the never-paid case (diff :311). The check overreaches and drops paid invoices: see New Important A below.

- **New 4: licence invoices keep the new/renewal labels, and the existing licence test assertions are unchanged.** ADDRESSED.
  - `kind: invoice.kind === "change" ? "renewal" : invoice.kind` (payments/webhook.ts:~88).
  - The `tests/webhook.test.ts` diff only adds three tests at the end. `webhook-route.test.ts` is untouched.
  - The fake's new `charge` default answers `refundedPence: 0`, so the existing tests take the same path.

- **New 5: only the first paid invoice is `new`, decided under the organisation lock.** ADDRESSED.
  - `earlier` is counted inside the transaction, after both locks (diff :356, :369).
  - Invoices for one subscription are serialised by the subscription lock, so invoices processed side by side can't both be labelled `new`.
  - `new` no longer depends on `billing_reason`, which covers an upgrade during a trial.

### New Breakage in the Fix Diff

A. **Important: a paid invoice for a subscription that has ended by the time its events are handled is never recorded** (plans/webhook.ts diff :311).
   - The new skip fires when three things hold: no stored row, `facts.status === "ended"`, and no row for the organisation. It doesn't look at `invoice`.
   - Scenario:
     - The site is down or failing deploys. Stripe keeps retrying for up to 3 days.
     - A first-time organisation pays. The subscription is then cancelled at once, for example by the owner in the Stripe dashboard.
     - The delayed `checkout.session.completed` and `invoice.paid` now read the status `ended`, and both return `id: null`.
   - Result:
     - No `Payment` row is written. That is income missing from `/admin/payments`, and the admin has no Refund button for it.
     - A later `charge.refunded` finds no row.
     - `hasSubscribed` stays false, so the organisation can trial again after paying.
   - Nothing repairs it later, because the events all succeeded.
   - Round 2 stored the row and the Payment, so this is a regression from this round.
   - Fix: skip only when no money was paid. Add `&& !(invoice && invoice.amountPence > 0)` to the condition, so that `invoice.paid` stores the ended row and its Payment. Alternatively, check the subscription's latest invoice. Add a test: an `invoice.paid` with 2400 pence for an `ended` subscription of a new organisation records one Payment.

B. **Minor: `UNDER_LOCK` bounds each call, not the transaction.**
   - Each call can take up to ~12 s plus the SDK's retry backoff.
   - The takeover path makes several calls in a row under the lock: `planSubscription` ×2, `planSchedule`, `cancel` (plus `retrieve`), and N `refund`s. The sum can pass 20 s.
   - When it does, Prisma expires the transaction while the callback goes on calling Stripe, as before.
   - No money is lost: `cancelSubscription` and `refundPayment` are idempotent, the rolled-back rows are rewritten on retry, and the retried `refund` answers "already refunded".
   - The stripe-facts test (`timeout × tries < 15 s`) checks only one call. CLAUDE.md's "a slow Stripe fails the transaction cleanly" is true only for one slow call. Consider wording it that way, or checking the time left before the takeover's calls.

C. **Minor: every licence `invoice.paid` now makes one more Stripe call (`charges.retrieve`).**
   - This is a behaviour change only in cost and failure surface. The permission is already required, and a failure retries idempotently (see above).

Licence webhook path, before and after: the only changes are the `change` → `renewal` mapping and the extra charge read, which applies a refund already made in Stripe. Both are in line with the brief, and no existing licence assertion changed.

No double refunds:
- The takeover refunds only rows with `amountPence > refundedPence`.
- The duplicate's own refund runs after commit, once per event, and "already refunded" counts as done.
- `refunds.create({ payment_intent })` refunds only what is left.

### Out-of-Scope Observations

- The report accepts this edge: a trial cancelled before any of its events was handled lets that organisation trial again (report, New 3). Ledger it for the final review.
- Minor 7 (`issued` is set when the notice is written) is still deferred to Task 6.

### Verdict

**Fix round:** Findings remain open:
- New Important A: a paid invoice for a subscription that has already ended, for an organisation with no history, is dropped by the never-paid skip. Fix: require that no paid invoice is present before skipping.

All six findings under review are addressed. Minors B and C do not block.
