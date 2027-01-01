# Task 5 re-review, fix round 2 (160e68a..fe5e787)

### Finding Verdicts

- **(1) Lock released at the transaction timeout while Stripe calls still run** — ADDRESSED.
  - Every adapter call made under the change lock now passes `UNDER_LOCK` (`src/lib/payments/stripe.ts`: `updatePlanNow` retrieve + update, `schedulePlanChange` retrieve + schedule retrieve/create + update, `createProduct`; `planSubscription`, `planSchedule`, `releasePlanSchedule` already did). Asserted in `tests/stripe-facts.test.ts` (sent[0]/sent[1] of the update test, sent[0..2] of the schedule test, products.create).
  - `changePlan` receives `unchecked` and uses it only to build `api = checkedInTime(unchecked, deadline(120_000))` (`src/lib/plans/change.ts:110`); the clock starts before `$transaction`, so before `maxWait` and the advisory-lock wait, and runs ahead of Prisma's timer. The check runs synchronously when the wrapper is invoked, i.e. after the arguments (including `await itemsFor(...)`) are evaluated and immediately before the request.
  - Stripe calls in `changePlan`, all through the wrapped `api`, each preceded by the check: (a) `planSubscription` first read [1]; (b) `planSchedule` [1]; (c) `releasePlanSchedule` [2]; (d) `createProduct` ×0–2 via `itemsFor` → `ensurePlanProducts(app, plan, api)` (wrapped `api` is what is passed) [1 each]; (e) `updatePlanNow` [2]; (f) put-back `schedulePlanChange` [3] (+ its `createProduct`s); (g) `planSubscription` re-read [1]; (h) `schedulePlanChange` [3]. `portal` is not on this path. No call reaches `unchecked` directly.
  - Wrapping by `Object.entries` is sound for both implementations: the adapter is an object literal whose methods close over `stripe` (no `this.` in `stripe.ts`), and `fakeStripe` returns a spread plain object; the non-function `calls` field passes through.
  - Webhook: unchanged behaviour. `deadline` moved to `state.ts` with identical logic and the same `MARGIN_MS = 2_000` and `UNDER_LOCK_LONGEST_MS`; `webhook.ts:31,54` still uses `{ timeout: 40_000 }` and `deadline(WHILE_STRIPE_IS_ASKED.timeout)`. Only the message tail changed ("Stripe will send the event again" → "nothing more is asked of Stripe"); `tests/plan-webhook.test.ts:561` matches the unchanged prefix `/Out of time under the locks/`. Report: plan-webhook 38/38, plan-change 28/28, stripe-facts 23/23, `npm test` 300/300, with a RED run for the two new change tests.
  - Can the check throw after Stripe already changed the subscription? Yes, and each case is safe:
    - After (c) release, before (e): the throw happens inside the `updatePlanNow` try, so the put-back (f) is attempted; if (f) itself is out of time it throws inside the inner try and is logged as "lost when an upgrade failed", then 502. Stripe: schedule released, no upgrade, no charge. The webhook (`customer.subscription.updated`) records the truth and the notice tells the app the waiting change is gone. A retry re-reads Stripe and does the upgrade once (absolute targets, no double proration); the waiting part must be re-sent, as CLAUDE.md now says.
    - After (e) succeeded, before (d)/(g)/(h): inside the logged `try` → "must ask for that part again on its own", 502. Webhook records the upgrade; a retry of the same request classifies no change (no schedule left) and answers 202 without calling Stripe to change anything.
    - Before (a): nothing changed (new test "a Stripe call that might not end before the change's lock does is not started": 502, `seen` empty).
  - Since no Stripe call is ever started that could outlast the transaction, the lock can no longer end while Stripe is being asked — the defect is gone.

- **(2) atPeriodEnd log wording + CLAUDE.md note** — ADDRESSED. `change.ts` atPeriodEnd catch now logs "...was not scheduled: the app must ask for that part again on its own"; CLAUDE.md Plans/Changes bullet says repeating the same request changes nothing, the waiting part must be sent again on its own (e.g. `plan-seats` with the lower number), and a 502 from plan-change/plan-seats means "unknown: wait for the notice". Test "a failed read after an upgrade is told as a waiting part not scheduled" asserts the wording.

- **(3) Subscription re-read inside the logged try** — ADDRESSED. `const billedNow = now ? await api.planSubscription(facts.id) : facts;` and `billed` are now the first statements inside the `try` (`change.ts`, atPeriodEnd block); the same test makes the re-read fail after `updatePlanNow` and gets 502 plus the log line, `seen` = `["releasePlanSchedule"]`.

### New Breakage in the Fix Diff

1. Minor — `src/lib/plans/change.ts` `WHILE_CHANGING` comment (and report round 2 item 1): "120 s fits the usual longest path (… 10 requests) with room to spare" is false. 10 × `UNDER_LOCK_LONGEST_MS` (13 s) = 130 s, + 2 s margin = 132 s > 120 s. So on the usual upgrade-plus-waiting path with every request at its worst (timeouts + retry), the last `schedulePlanChange` (3 requests, needs ≤ 79 s elapsed) is refused after the upgrade went through: safe (logged, 502, webhook records it, the app re-sends the waiting part), but it happens earlier than the comment claims. Fix: raise `timeout` to ≥ 135 s (e.g. 150 s; 10 × 13 + 2 + lock/DB slack) or correct the comment. The put-back path (1+1+2+2+3 = 9 requests, 119 s) does fit.
2. Minor — when the check refuses `updatePlanNow` (it was never sent) and then also refuses the put-back, the log says "The change waiting for … was lost when an upgrade failed"; the upgrade didn't fail, it wasn't attempted. Cosmetic; the message is still accurate about the loss.
3. Nit — the report says the webhook's "Out of time under the locks" message "is kept"; only its prefix is. The webhook log now reads "nothing more is asked of Stripe" instead of saying Stripe will resend. No test or behaviour depends on the tail.

No Critical or Important breakage: no Stripe call bypasses the check, no double charge, stored state is only written by the webhook.

### Out-of-Scope Observations

- `createProduct` now uses `UNDER_LOCK` (6 s, one retry) at licence/plan Checkout too, where no lock is held (noted by the implementer). Harmless; a slow Stripe now fails Checkout sooner (502) instead of waiting up to 80 s.
- Still needs Stripe test mode (unchanged): `subscriptionSchedules.create({ from_subscription })` on a `cancel_at_period_end` subscription; reuse of a `not_started` schedule.

### Verdict

**Fix round:** All findings addressed, no new Critical/Important breakage. One Minor worth a one-line fix before release: the 120 s timeout is 12 s short of the 10-request path the comment says it fits.
