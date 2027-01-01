# Task 4 re-review: fix round 4 (222bdf5..041b895)

### Finding Verdicts

- **A (Important): a paid invoice for an already-ended subscription of a new organisation was dropped.** ADDRESSED.
  - The skip now needs `!paid`, where `paid = !!invoice && invoice.amountPence > 0` (plans/webhook.ts, diff :206-208).
  - A delayed `invoice.paid` with money stores the row as `ended` through `recordPlan`. `live` is null, because the organisation has no rows. `recordPayment` then writes the Payment in the same transaction; `earlier` is 0, so the kind is `new`.
  - The new test covers this (tests/plan-webhook.test.ts diff :278-295): the checkout stores nothing, `invoice.paid` runs twice and `deleted` once, and the result is one ended row, one Payment of 2400 `new`, notices `["ended"]`, `hasSubscribed` true, and a later refund finds the payment.
  - Never-paid cases still store nothing:
    - a checkout has no invoice;
    - a trial's 0-pence invoice gives `paid` false.
  - The existing never-paid test is unchanged, and the report says it is green.

- **B (Minor): Stripe calls under the locks must fit the transaction's time.** ADDRESSED.
  - `UNDER_LOCK_LONGEST_MS` = 6 s × 2 + 1 s = 13 s (stripe.ts diff :174). That covers the SDK's retry delay of at most 0.5 s.
  - `deadline` starts before `$transaction`, so it counts the wait for a pool connection and for the lock. Because it starts first, it runs ahead of Prisma's own timer.
  - `inTime` runs before every Stripe call made inside the transaction:
    - the first `planSubscription` (:190);
    - `planSchedule` (:200);
    - the takeover's read of the live subscription (:216);
    - `cancelNow`, counted as 2 calls, which matches `cancelSubscription`'s cancel and then retrieve (stripe.ts:197-204);
    - each `refund` (:228).
  - Transaction timeout is 40 s. The check is `elapsed + n×13 s + 2 s > 40 s`, so a cancel can start up to 12 s in, as the comment says.
  - The post-commit `cancelNow` runs outside the transaction and is correctly left unchecked.
  - CLAUDE.md (plan section, diff :165) matches: 40 s, 13 s, 2 s, and `cancelNow` counting as two.
  - The test skews `Date.now` by 20 s. It shows the event throws before any cancel or refund, the rows are unchanged, and the event works when sent again.

- **C (Minor): CLAUDE.md documents the extra charge read on licence `invoice.paid`.** ADDRESSED (CLAUDE.md diff :40). It says what is read, why, and that a failed read gives a 500 and an idempotent retry. This matches the code (`invoicePaid`).

### New Breakage in the Fix Diff

None Critical or Important.

- **Money:**
  - No new double refund. A throw inside the refund loop comes after the cancel and possibly after some refunds. The rollback leaves `refundedPence` as it was, so the retry calls `refund` again, and `refundPayment` counts "already refunded" as done. The retried cancel is idempotent (`resource_missing` or the `canceled` check).
  - No payment is recorded twice: `createMany` uses `skipDuplicates` on `stripeInvoiceId`, and that path is unchanged.
  - No missed refund: the Payment is still written under the organisation lock.
- **Licence behaviour:** unchanged. stripe.ts only adds a constant and a comment, and the licence webhook isn't in this diff.
- **Livelock:** none deterministic. `inTime` throws only when real time has passed:
  - a wait of more than 25 s for the pool or a lock before the first call;
  - more than 12 s of Stripe calls before the cancel.

  At normal Stripe latency (well under 1 s a call) it never fires. It would throw on every retry only while Stripe stays slow at about 4 s or more per call. That is transient, and Stripe retries for 3 days. A retry after a throw that came after the cancel is cheaper, because the cancel is already done.
- **Pool:** src/lib/prisma.ts builds `PrismaPg({ connectionString })` with no pool options, so node-postgres uses its default of `max: 10`.
  - A plan transaction can now hold a connection for up to 40 s (was 20 s). That includes the time spent waiting on another event's lock.
  - One Checkout brings about 3-4 plan events for the same subscription at once. They queue on the subscription lock, each holding a connection.
  - So with a slow Stripe, two or three simultaneous Checkouts could hold most of the 10 connections for up to 40 s. Page queries would wait for a free connection, and the pg default `connectionTimeoutMillis: 0` means they wait rather than fail.
  - This doubles a risk that already existed. It is bounded and only happens when Stripe is degraded, and plan traffic is low (no paid users yet).
  - **Minor.** Consider setting `max`, or `connectionTimeoutMillis`, in src/lib/prisma.ts, or waiting for the lock with `pg_try_advisory_xact_lock` and a retry, before plan traffic grows.
- **Nit:** the inner `const paid = await tx.payment.findMany(...)` in the takeover branch shadows the new outer `paid` boolean (plans/webhook.ts, diff :222 vs :207). It is legal and behaves correctly, but could confuse; rename one of them.
- **Nit:** the stripe-facts test is still named "…fits well within the transaction's 20 seconds" (tests/stripe-facts.test.ts diff :330), but the transaction is now 40 s.

### Out-of-Scope Observations

- The takeover can throw after `cancelNow` succeeds but before the rollback: an `inTime` throw in the refund loop, or a refund error, which could already happen before this round. The newer subscription's `customer.subscription.deleted` can then be handled before the retry. It finds its own row, which is still not ended and has no `duplicateOf`, and records it `ended`. The app is then told "ended" until the retry stores the older subscription above it. The message is wrong only for a short time, and no money is affected. Ledger it for the final review.
- Carried over: a trial cancelled before any of its events was handled can trial again. Minor 7 is deferred to Task 6.

### Verdict

**Fix round:** All findings addressed, no new Critical/Important breakage. Remaining: one Minor (pool size with the 40 s hold) and two nits.
