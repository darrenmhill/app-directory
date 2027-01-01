# Task 4 report: Webhook routing and plan state

Status: DONE_WITH_CONCERNS (the concerns are small; see the end)
Commit: f048e23 Plans: webhook routing by kind and plan subscription state (not pushed)

## What I built

### `src/lib/payments/webhook.ts`: routing
`handleEvent` first works out `{ app, kind }` with `marks(event, api)`:
- checkout session and subscription updated or deleted: `event.data.object.metadata`
- invoice paid or failed: the invoice's copy of its subscription's metadata (`parent.subscription_details.metadata`). If that copy has no `app`, the code asks `api.subscription(id).app`, with kind left null
- charge refunded: a plan `Payment` row matched by the charge or its payment intent (`planPayment`, a database lookup with no Stripe call), which means `plan`. Otherwise null

Which code handles the event:
- `kind === "plan"`, or no kind on a plan app → `handlePlanEvent`. The plan code then checks with Stripe that the subscription is a plan's: `facts.kind === "plan"`, a plan app, and an account, tier and interval all present. If not, it logs and ignores the event. So plan code never acts on a licence subscription.
- A plan app with some other kind, such as `licence` → logged and ignored. This is the spec's rule.
- Anything else → the old switch, unchanged. Licence events without metadata (every fixture in the existing suite) take this path exactly as before. The full refund before its invoice test still has `api.calls == []`, because charge routing only reads the database.

I did not use `planSubscription` to route invoices. The shared fake answers `kind: "plan"` for every ID, which would have sent the existing licence fixtures to the plan code. Adding `kind` to `SubscriptionFacts` would have broken the `deepEqual` in `stripe-facts.test.ts`.

### `src/lib/plans/webhook.ts`: `handlePlanEvent`
- `checkout.session.completed`: only for mode `subscription` with a subscription attached, and `payment_status` `paid` or `no_payment_required` → `syncPlan`
- `customer.subscription.updated`, `invoice.payment_failed` → `syncPlan`
- `customer.subscription.deleted` → `syncPlan` with the status forced to `ended`
- `invoice.paid` → `syncPlan`, then a `Payment` row (`planSubscriptionId`, `kind` from the invoice, `skipDuplicates`) only when `amountPence > 0`. A refund that came before the row is then applied.
- `charge.refunded` → updates the plan `Payment` row: refunds only move forward, giving `partly_refunded` or `refunded`. No cancel, no revoke.
- `syncPlan`: gets fresh `planSubscription` facts, and `planSchedule(scheduleId)` when there is a schedule and the subscription hasn't ended. Then it runs `recordPlan` in `prisma.$transaction`. A duplicate gets `cancelNow`, unless Stripe already shows it ended, and a `console.warn`.

### `src/lib/plans/state.ts`
- `planState(sub, plan, pendingPlan): PlanState` returns the fields in the brief, exactly: `app, account, tier, interval, seats, status, currentPeriodEnd (s), pendingTier, pendingInterval, pendingSeats, pendingFrom (s), version, issued`.
  - `seats = includedUsers + extraSeats`. A tier with no `Plan` row counts 0 included users and logs a warning.
  - `pendingSeats` is the seat count after the waiting change, or null when the count doesn't change.
- `recordPlan(facts, pending, email, tx)`:
  - Takes a transaction-scoped advisory lock on `plan:<app>:<account>` (`pg_advisory_xact_lock(hashtextextended(...))`), so events for one organisation are handled one at a time. I checked the lock matters: with it removed, the side-by-side test fails.
  - Upserts by `stripeSubscriptionId`. Only Stripe-decided state counts as a change: tier, interval, extraSeats, status, currentPeriodEnd and the four pending fields. A change gets `version: { increment: 1 }` and, in the same transaction, a `PlanNotice` with the `planState` JSON as its body and `nextAttemptAt: now`. No change means nothing is written.
  - Email and customer ID are updated quietly when they differ and the new email isn't empty. They are not part of the state sent to the app.
  - The pending fields come from the schedule's next phase, and each is set only when that part differs from now. If nothing differs they are all null, including `pendingFrom`. With no schedule they are cleared.
  - Once stored as ended, a row stays ended, with no pending change, whatever an older Stripe answer says.

## Decisions you asked for

1. **Duplicate live subscription: not stored.** If no row exists for this subscription but the organisation already has a live one, `recordPlan` writes nothing and returns null.
   - `syncPlan` then calls `cancelNow`.
   - On `invoice.paid` for it, `api.refund(paymentIntentId)` is called only while `amountPence > refundedPence` (which Stripe reports fresh), so a repeated event never asks for a second refund. That matters because Stripe refuses to refund a charge twice, and the event would then be retried for three days.
   - "Older" means the first one stored here.
   - Why not store it as `ended`: an ended row for that account could send a `status: ended` notice for the organisation and lock it in PE-CC. Skipping it keeps PE-CC's picture clean.
   - The cost: the duplicate's payment and refund have no `Payment` row, only the log line and Stripe's dashboard.
2. **Signature: signed at send time (Task 6).** Only the body is stored, in `PlanNotice.body`, which has no signature column. So there is no schema change, signing stays in one place, and Ed25519 is deterministic over the exact stored text.

## Beyond the brief (please check)

- **Versions carry on across an organisation's subscriptions.** A new `PlanSubscription` starts at (the highest version of that account's rows) + 1, not 1. Otherwise, after cancelling and subscribing again, PE-CC would drop the new subscription's notices as older than what it already has.
- **Only the current subscription sends notices.** The current one is the live row, or else the newest. A late event for an old ended subscription updates its row with no version change and no notice, so it can never lock an organisation that has subscribed again. The test "subscribing again after the end" covers this.
- **`recordPlan` signature.** It takes `pending` as a second parameter and returns `string | null` (the row ID, or null for a duplicate) instead of `void`. The schedule is a Stripe call, so it is made before the transaction, not inside it.

## Tests

`tests/plan-webhook.test.ts`, 22 tests, all against the real test database:
- trial checkout: one row, `trialing`, one notice with the full state, no licence
- email fallback; unpaid or one-off checkouts do nothing
- the same event twice; `updated` before `completed`
- events side by side (5 rounds of 5 events at once): 1 row, 1 notice, 1 payment
- more seats: version +1, notice with the new `seats`
- pending fields from the schedule: tier, seats only, interval; cleared when there is no schedule; a no-op schedule is no change
- `invoice.paid`: 0 pence gives no Payment, a paid one gives exactly one, with `planSubscriptionId` set and `licenceId` null
- `payment_failed` gives `past_due`; `deleted` gives `ended` with a notice, and ended stays ended
- a plan refund (partial, full, older) is recorded without cancelling; a refund before its invoice is applied
- duplicates, paid and trial: cancelled and refunded, never stored, no second refund
- subscribing again: versions 1–3, then 4; a late old event sends nothing
- an invoice without its metadata copy is routed through `subscription().app`
- kind `licence` on a plan app, and kind `plan` on a licence app: ignored
- no account: ignored; a Stripe or database failure throws
- unit test of `planState`

### TDD evidence
- RED: `DATABASE_URL=… npx tsx --test tests/plan-webhook.test.ts` failed with `Error: Cannot find module '../src/lib/plans/state'`. That was expected: the module didn't exist yet.
- GREEN: the same command gives `# pass 22  # fail 0`, with nothing else in the output. Logging tests mock `console.warn`.
- Full suite: `DATABASE_URL="postgresql://postgres@localhost:5433/app_test?host=/var/tmp/pgtest" npm test` gives `# tests 247  # pass 247  # fail 0`. `tests/webhook.test.ts` and `tests/webhook-route.test.ts` are untouched and green.
- `npx tsc --noEmit` and `npx eslint` on the changed files: clean.

## Files
- Created: `src/lib/plans/state.ts`, `src/lib/plans/webhook.ts`, `tests/plan-webhook.test.ts`
- Modified: `src/lib/payments/webhook.ts` (routing added before the old switch, which is otherwise unchanged), `CLAUDE.md` (Plans section: routing, plan events, versions and notices, payments, duplicates)

## Concerns
- `Payment.kind` for plans comes from `invoiceFacts`: `subscription_create` is `new`, anything else is `renewal`. An upgrade's pro rata invoice, and the first real charge after a trial, are therefore labelled `renewal`.
- `issued` is set when the notice row is written, not when it is sent. Task 6 may want to set it again at send time, which means re-serialising the body.
- `planState` with no `Plan` row counts 0 included users, which under-reports seats. It logs a warning. That only happens if a tier is deleted while subscribed.
- Extra cost on licence traffic: every `charge.refunded` event does one more database lookup, and a licence invoice with no metadata copy costs one more `api.subscription` call.

---

## Fix round 1 (commit 6e3fba3)

### Important 1: Stripe was read before the lock
`syncPlan` (src/lib/plans/webhook.ts) now does all its work in one `prisma.$transaction`, with `{ timeout: 20_000 }` (`WHILE_STRIPE_IS_ASKED`; the comment explains why):
1. `lockSubscription(tx, id)` (advisory lock `plan-subscription:<id>`)
2. `planSubscription`, then `planSchedule`
3. `lockOrganisation(tx, app, account)`
4. the writes

- The subscription lock serialises every event about one subscription, so an answer read before a change can never be stored after it.
- The organisation lock stays for duplicates across subscriptions.
- Lock order is always subscription, then organisation, so there is no deadlock. The other subscription's lock is never taken.
- `recordPlan` takes the organisation lock again, which has no effect inside the same transaction.

### Ruling: keep the older subscription, by Stripe's `created`
- `PlanSubscriptionFacts.created` was added, from `s.created`. `stripe-facts.test.ts` and the fake's default were updated for it.
- When an organisation has no row for this subscription but has a live row for another one, Stripe is asked for the live one's `created`:
  - **The stored one is older or the same age:** this one is the duplicate. Nothing changes from before: not stored, `cancelNow` after the commit, and refunded on `invoice.paid` while `amountPence > refundedPence`.
  - **The stored one is newer:** inside the transaction, before any write, it gets `cancelNow`, and every payment on its row with an intent and something left unrefunded is refunded. Then `recordPlan(..., replacing: rowId)` makes the older subscription take over that row: new `stripeSubscriptionId` and customer, its state, `version +1`, and a notice. The row keeps its ID, so versions carry on. The refunded payments stay linked to the row, so their `charge.refunded` events still route to the plan code.
- `refund` (the new `refundPayment` in stripe.ts) now treats Stripe's `charge_already_refunded` as done. Without that, a takeover whose commit failed after the refund would fail on every retry.
  - Side effect: the admin's Refund button (`src/lib/payments/admin.ts`) now answers ok, not 502, for a payment already fully refunded in Stripe. The row is still updated by the webhook.
- Review Minor 2 (a late event for a cancelled duplicate, once nothing is live, is stored as ended) is now documented in `recordPlan`'s comment. I left the behaviour alone because the organisation has already ended by then.
- Minors 3 (`incomplete` counted as live) and 4 (a plan refund racing its invoice into the licence lookup) are not changed. Both are for the controller to decide.

### Tests
New tests in tests/plan-webhook.test.ts:
- "a slow answer from Stripe overtaken by a newer one never wins": the first `planSubscription` call answers after 300 ms with the old seats. A second event starts 50 ms later and answers with the new seats. The stored row and the last notice must hold the new seats.
- "of two subscriptions for one organisation the older is kept, even when the newer was stored first":
  - the newer subscription `sub_p2` is stored and paid, then the older `sub_p1` completes
  - check: `sub_p2` is cancelled and `pi_p2` refunded; the row keeps its ID and is now `sub_p1`, team, version 2; the notices are starter v1, then team v2
  - the newer one's later events (deleted, paid again already refunded, updated) cancel nothing, refund nothing and write no notice
- The existing duplicate tests now give `sub_p2` a later `created`.

New test in stripe-facts.test.ts: "a refund already made counts as done, and any other failure is thrown".

### Results
RED, before the fix: `DATABASE_URL=… npx tsx --test tests/plan-webhook.test.ts` gave `not ok 16` (older kept: expected `cancelled ["sub_p2"]`, actual `["sub_p1"]`) and `not ok 17` (slow answer: expected extraSeats 1, actual 0). 22 pass, 2 fail.

GREEN, after the fix:
- `DATABASE_URL="postgresql://postgres@localhost:5433/app_test?host=/var/tmp/pgtest" npx tsx --test tests/plan-webhook.test.ts`: `# pass 24  # fail 0`
- `DATABASE_URL="postgresql://postgres@localhost:5433/app_test?host=/var/tmp/pgtest" npm test`: `# tests 250  # pass 250  # fail 0`. `tests/webhook.test.ts` and `tests/webhook-route.test.ts` are unchanged.
- `npx tsc --noEmit` and `npx eslint` on the changed files: clean.

Files changed in this round: `src/lib/plans/webhook.ts`, `src/lib/plans/state.ts`, `src/lib/payments/stripe.ts`, `tests/plan-webhook.test.ts`, `tests/stripe-facts.test.ts`, `tests/fake-stripe.ts`, `CLAUDE.md`.

---

## Fix round 2 (commit 06d3bcb)

Every open Minor is closed (Minor 1 was closed in round 1). So are the two concerns from my first report.

### Minor 2: late events for a duplicate, fully fixed
- A duplicate is now **stored**, as `status: ended` with a new nullable column `PlanSubscription.duplicateOf` (the kept row's ID). It gets `version: 0` and never sends a notice. Every later event for it keeps it ended and silent, whatever Stripe says and whenever the event arrives.
- The column is new and nullable, so `db push` loses no data. I pushed it to the test database only.
- `recordPlan(..., second?: { duplicateOf?, replacing? })` replaces round 1's `replacing` row takeover:
  - **The stored one is the newer:** it is cancelled and its payments refunded inside the transaction, then it is ended and marked `duplicateOf` the older one's **new** row. The new row's version is above the old row's.
  - **The newer arrives second:** it is stored as a duplicate straight away.
- Because the row exists:
  - A cancel that failed is retried on the next event: `cancelNow` runs after commit while Stripe doesn't yet say ended.
  - The duplicate's payment is recorded as a `Payment`, then shown as refunded, so the admin panel sees the money go out and back.
- A subscription first seen already `ended`, for an organisation that already has a row, is stored without a notice: PE-CC was already told the last one ended.
- The "current row" rule now ignores duplicate rows. A live stored row is always current.

### Minor 3: `incomplete`
- `PlanStatus` now includes `incomplete`: `planSubscriptionFacts` maps Stripe's `incomplete` to it. `incomplete_expired` is still `ended`. The licence mapping (`renewalOf`) is unchanged.
- `syncPlan` does not store an `incomplete` subscription and returns a null ID, so the subscription:
  - doesn't block checkout (`liveSubscription` stays null)
  - doesn't count in duplicate decisions, and isn't cancelled
  - sends no notice
- The next event after the payment goes through stores it as usual.

### Minor 4: a plan refund racing its invoice
- `charge.refunded` is now routed by the `Payment` it is for, looked up the same way the licence code looks it up (by charge, then by payment intent):
  - a plan payment goes to the plan code
  - a licence payment goes to the licence code
  - **no payment yet: nothing happens**
- The licence code therefore only ever sees an event whose payment is a licence's.
- **Why not the invoice lookup you suggested:**
  - API 2026 charges carry no invoice, so it would take an extra Stripe call for every refund with no row yet.
  - The protected test "a full refund that arrives before its invoice…" asserts `api.calls == []` for exactly that case. Changing that assertion isn't allowed.
  - Doing nothing when there is no row matches what both handlers did in that case anyway, and `invoice.paid` applies the refund from the invoice's `refundedPence`. The fix also sends refunds of licence payments to the licence code as before.

### `Payment.kind` from `billing_reason`
- `invoiceFacts` now maps `billing_reason` (SDK `Stripe.Invoice.BillingReason`): `subscription_create` → `new`, `subscription_update` → `change`, anything else → `renewal`, as before.
- The new type is `PaymentKind = "new" | "renewal" | "change"`.
- In the plan code, the first paid invoice of a subscription is `new` even when Stripe calls it a cycle, which covers the first charge after a trial.
- The admin payments page shows "Change", and the schema comment is updated. Licence payments are unchanged for create and cycle invoices.

### A missing Plan row
- `notify` now throws `Plan <app>/<tier> of Stripe subscription <id> is not in the plans table: add it at /admin/apps` for the current tier or the pending one. The transaction rolls back and Stripe retries.
- `planState` keeps its `Plan | null` signature from the brief, but `recordPlan` never passes null.

### Tests
New in `tests/plan-webhook.test.ts`, 32 tests in all:
- "a second subscription … cancelled, refunded and kept as ended" (rewritten): checks the duplicate row, `duplicateOf`, the Payment shown as `refunded`, and that the app hears only of the kept one
- "a second subscription whose cancel failed is cancelled when Stripe sends the event again"
- "late events for a second subscription, after the kept one has ended, tell the app nothing" (Minor 2)
- "a subscription first seen already ended, for an organisation that has had one, tells the app nothing"
- "the older is kept…" (rewritten for the new model)
- "a trial second subscription…" (updated: 2 rows)
- "an incomplete subscription … is not stored, and blocks nothing"
- "an incomplete subscription is stored once its payment goes through"
- "a refund with no payment recorded yet asks Stripe nothing and changes nothing" (Minor 4)
- "a payment is new, a renewal, or a change…; the first charge after a trial is new"
- "a tier missing from the plans table is an error…" (current tier and pending tier)

New in `tests/stripe-facts.test.ts`:
- the `billing_reason` mapping
- the `incomplete` and `incomplete_expired` statuses

RED: with the tests written before the state and webhook changes, `npx tsx --test tests/plan-webhook.test.ts` gave 23 pass, 9 fail (tests 15, 17, 18, 19, 21, 22, 23, 25, 26). The cancel-retry test and the no-payment refund test already passed: they guard against regressions. I wrote the `stripe-facts` mapping and status changes just before their tests, so those had no RED run.

GREEN:
- `DATABASE_URL="postgresql://postgres@localhost:5433/app_test?host=/var/tmp/pgtest" npx tsx --test tests/plan-webhook.test.ts`: `# pass 32  # fail 0`, no stray output
- `DATABASE_URL="postgresql://postgres@localhost:5433/app_test?host=/var/tmp/pgtest" npm test`: `# tests 259  # pass 259  # fail 0`. `tests/webhook.test.ts` and `tests/webhook-route.test.ts` are unchanged.
- `npx tsc --noEmit` and `npx eslint` on the changed files: clean.

Files changed in this round:
- `prisma/schema.prisma`: `duplicateOf`, and the `Payment.kind` comment
- `src/lib/payments/stripe.ts`: `PaymentKind`, `incomplete`, `billing_reason`
- `src/lib/payments/webhook.ts`: refund routing
- `src/lib/plans/state.ts`
- `src/lib/plans/webhook.ts`
- `src/app/admin/payments/page.tsx`: the "Change" label
- `tests/plan-webhook.test.ts`, `tests/stripe-facts.test.ts`
- `CLAUDE.md`

Deploy note: `duplicateOf` reaches production through `migrate.sh`. It is a nullable column, so nothing is lost.

---

## Fix round 3 (commit 222bdf5)

### New 1 (Important): a missed refund when the takeover interleaves
- The plan `Payment` is now written **inside `syncPlan`'s transaction, under the subscription and organisation locks** (`recordPayment(tx, id, invoice)`).
- The older subscription's takeover takes the organisation lock too, so it now runs either:
  - **before** the newer one's transaction: the newer row is marked `duplicateOf`, its event sees that, and it refunds after commit;
  - or **after** it: the Payment row exists, and the takeover refunds it.
- Test: "a second subscription's payment is refunded however its invoice and the older one's checkout interleave" runs both orders, by making one side's first Stripe read slow. In each, `pi_p2` is refunded exactly once.
- Honest limit: the old window (between `syncPlan`'s commit and the insert) had no Stripe call to pause in. So this test could not have failed deterministically on the old code. It shows both possible orders are right now, and the fix removes the window by construction.

### Refund between reading the invoice and inserting the Payment (both kinds)
- New `StripeApi.charge(id)` (`charges.retrieve` → `ChargeFacts`). The restricted key already reads Charges. The fake's default answers `refundedPence: 0`.
- **Licence** `invoicePaid` now reads the charge again after the existing code. If the refunded amount is higher than the invoice said, it goes through the existing `chargeRefunded`: a full refund revokes and cancels, as before.
- **Plan** `invoicePaid`, after commit (so that a concurrent `charge.refunded` could already see the row): applies `max(invoice.refundedPence, charge.refundedPence)` through the plan refund path. That path records the refund and does not cancel.
- New tests, added without changing any existing assertion:
  - `tests/webhook.test.ts`: "a full refund made while its invoice was being recorded still revokes and cancels" and "a partial refund … is noted on the payment"
  - `tests/plan-webhook.test.ts`: "a refund made while its invoice was being recorded is applied, and the plan goes on"

### New 2: Stripe calls under the locks
- `UNDER_LOCK = { timeout: 6_000, maxNetworkRetries: 1 }` in stripe.ts: two tries of 6 s, well under the 20 s transaction.
- Used by `planSubscription` and `planSchedule`, and by the takeover's `cancelNow` and `refund`, which now take an optional `CallOptions`: the SDK's `RequestOptions` fields `timeout` and `maxNetworkRetries`.
- Licence calls keep the SDK defaults.
- Tests in stripe-facts: the options reach the SDK (and a call without options passes `undefined`), and the time limit fits. The two adapter expectations for `planSubscription` and `planSchedule` now include `UNDER_LOCK`.

### New 3: a never-paid subscription that ends
- With no stored row, when the subscription is ended (deleted, or `incomplete_expired`) and the organisation has no row at all, nothing is stored. So there is no notice, and `hasSubscribed` stays false, which keeps the trial.
- If the organisation has had a subscription, it is stored silently, as in round 2.
- Test: "a subscription never paid for that ends tells the app nothing and uses up no trial".
- Edge I accept: a trial that is cancelled before this site handled any of its events is treated the same way, so that organisation could trial again.

### New 4: licence behaviour
- A licence `Payment.kind` maps `change` → `renewal`, so licences keep today's labels. Test: "a licence payment is new or a renewal, never a change".
- The admin Refund answering ok for a payment already fully refunded is kept, and CLAUDE.md now says so.

### New 5: which payment is `new`
- Decided under the organisation lock from existing Payment rows: `new` only for the subscription's first paid invoice, whatever `billing_reason` says (so an upgrade during a trial is `new`). After that, `billing_reason` decides (`change` or `renewal`).
- Test: "only the first paid invoice is new, even side by side, or when it is an upgrade during a trial".

### Minor 7
Not changed. It belongs to Task 6.

### Evidence
Mutation checks: I broke each fix in turn and the test that covers it went red:
- the licence charge re-read off: the two licence refund tests fail
- the plan charge re-read off: the plan refund test fails
- the never-paid skip off: the New 3 test fails
- the old kind rule back in place: the New 5 test fails

GREEN:
- `DATABASE_URL="postgresql://postgres@localhost:5433/app_test?host=/var/tmp/pgtest" npx tsx --test --test-concurrency=1 tests/plan-webhook.test.ts tests/webhook.test.ts`: `# pass 66  # fail 0`
- `npx tsx --test tests/stripe-facts.test.ts`: `# pass 21  # fail 0`
- `DATABASE_URL="postgresql://postgres@localhost:5433/app_test?host=/var/tmp/pgtest" npm test`: `# tests 268  # pass 268  # fail 0`
- `npx tsc --noEmit`: clean. `eslint` on `src/lib` and the changed tests: no errors, and one warning in the untouched `src/lib/admin-fetch.ts`.
- The existing assertions in `tests/webhook.test.ts` are unchanged; only new tests were added at the end. `tests/webhook-route.test.ts` is untouched.

Files changed in this round:
- `src/lib/payments/stripe.ts`: `CallOptions`, `UNDER_LOCK`, `charge`, options on cancel and refund
- `src/lib/payments/webhook.ts`: licence charge re-read and kind mapping
- `src/lib/plans/webhook.ts`: payment under the locks, re-read, the never-paid skip, first-paid rule
- `tests/fake-stripe.ts`: the `charge` default
- `tests/plan-webhook.test.ts`, `tests/webhook.test.ts` (added tests), `tests/stripe-facts.test.ts`
- `CLAUDE.md`

## Fix round 4 (re-review 2: A, B, C)

### A (Important): a paid invoice for an already-ended subscription of a new organisation was dropped
- `src/lib/plans/webhook.ts` `syncPlan`: the never-paid skip now also needs `!(invoice && invoice.amountPence > 0)`. An `invoice.paid` with money on it stores the subscription as `ended`, records its `Payment` (kind `new`), and `recordPlan` writes one `ended` notice (the organisation has no earlier row, so `_max.version` is null and it notifies). `hasSubscribed` is then true, so no second trial. A delayed `checkout.session.completed` (no invoice) still stores nothing; the invoice stores it.
- New test: "a paid subscription first seen already ended is stored as ended, with its payment, and uses up the trial" (checkout paid → invoice.paid twice → deleted → one ended row, one Payment 2400 `new`, notices `["ended"]`, `hasSubscribed` true; a later `charge.refunded` marks the payment refunded).
- RED before the fix: `npx tsx --test --test-name-pattern="first seen already ended is stored" tests/plan-webhook.test.ts` → `# fail 1`, AssertionError at the rows assertion (actual `[]`, expected `[["ended", null]]`).
- The never-paid test ("a subscription never paid for that ends tells the app nothing and uses up no trial") stays green.

### B (Minor): the time limit was per call, not per transaction
- `src/lib/payments/stripe.ts`: `UNDER_LOCK_LONGEST_MS` = 6 s × 2 tries + 1 s (the SDK waits at most 0.5 s before its one retry: initial delay 0.5 s, checked in `node_modules/stripe/cjs/RequestSender.js` `_getSleepTimeInMS`) = 13 s.
- `src/lib/plans/webhook.ts`: a `deadline` clock started just before `prisma.$transaction` (so before any lock wait; it runs ahead of Prisma's own timer). `inTime(calls)` runs before every Stripe call inside the transaction (`planSubscription` ×2, `planSchedule`, `cancelNow` counted as 2 calls because a refused cancel is followed by a retrieve, and each `refund`). It throws "Out of time under the locks … Stripe will send the event again" when elapsed + calls × 13 s + 2 s margin > the transaction timeout, so the transaction is rolled back before Prisma can expire it mid-call.
- Transaction timeout raised from 20 s to 40 s, so that a takeover's `cancelNow` (26 s worst) can still start up to 12 s in. Plan events are few, so holding the locks longer at worst is fine. A retry after a throw that came after the cancel is safe: cancel and refund count repeats as done.
- CLAUDE.md (plan section) now says what the code does: 40 s transaction, 13 s longest call, the check before each call, and that `cancelNow` counts as two.
- New tests: "a takeover that runs out of time under the locks stops before calling Stripe again, changes nothing, and works when sent again" (mocks `Date.now` to jump 20 s while the stored newer subscription is read: the event throws, nothing is cancelled or refunded, rows are unchanged; sent again it cancels, refunds and ends the newer one); `tests/stripe-facts.test.ts` "the longest call under the locks covers both tries and the SDK's wait between them".
- RED check: with `src` stashed (old code), the takeover test fails (`# fail 1`, AssertionError: the old code cancelled and refunded regardless).

### C (Minor): the extra charge read on every licence invoice.paid
- Kept. CLAUDE.md's Payments section now says each paid `invoice.paid` reads the charge again after recording the payment, why (a refund made while the row was being written found no row), and that a failed read answers 500 and Stripe retries, with everything before it idempotent.

### Evidence (GREEN)
- `DATABASE_URL="postgresql://postgres@localhost:5433/app_test?host=/var/tmp/pgtest" npx tsx --test --test-concurrency=1 tests/plan-webhook.test.ts tests/webhook.test.ts tests/stripe-facts.test.ts` → `# tests 90  # pass 90  # fail 0`
- `DATABASE_URL=… npm test` → `# tests 271  # pass 271  # fail 0  # cancelled 0`
- `npx tsc --noEmit` → clean
- `npm run lint` → `0 errors, 8 warnings`, the same 8 as before this round (none in changed files)
- No existing assertion changed; only tests were added.

Files changed: `src/lib/plans/webhook.ts`, `src/lib/payments/stripe.ts`, `tests/plan-webhook.test.ts`, `tests/stripe-facts.test.ts`, `CLAUDE.md`.
