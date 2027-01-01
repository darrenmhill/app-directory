# Task 5 review (041b895..ce11b3d)

### Spec Compliance

- ❌ Issues found:
  - Controller ruling (a) not met: each route makes its own `SlidingLimit(60, 60_000)` — `src/app/api/apps/[slug]/plan-change/route.ts:84`, `plan-seats/route.ts:118`, `plan-portal/route.ts:101`, `plan/route.ts:134` (diff lines), plus the existing `plan-checkout/route.ts` (checked at ce11b3d). A caller gets 60/min per endpoint, 300/min in all, not one limit per app. (The public `plans` per-visitor limit is a separate, correct thing.)
  - Controller ruling (b) not met: `itemsFor` (`src/lib/plans/change.ts`, diff 337-343) always prices every item from the `Plan` row's current price. After an admin price change, a seat change or interval-only change moves the base item to the new price; the card-failure restore (diff 411) also rebuilds the waiting phase at current prices. `PlanSubscriptionFacts` (stripe.ts:29-34 at ce11b3d) carries no unit amounts, so the fix needs the adapter to expose the existing items' `unit_amount`s and `itemsFor` to reuse them for any item whose plan (tier and interval) doesn't change. The implementer flagged this (report concern 2).
  - Monthly → yearly with a change already waiting schedules the waiting part at the wrong date (change.ts diff 399, 420): `from = facts.periodEnd` is read *before* `updatePlanNow`. Switching the interval resets Stripe's billing anchor, so the yearly period now ends a year later. But `schedulePlanChange` (stripe.ts:320-335 at ce11b3d) ends the current phase at the old monthly end and starts a new yearly phase there with `proration_behavior: "none"`. Example: team monthly, 2 extra seats, waiting to go to 0. The organisation asks for team yearly and pays a full year pro rata now. At the old month end the schedule starts another yearly phase with 0 seats. The seats it paid for end early, and its billing period is re-anchored with no credit. This breaks "downgrade at `currentPeriodEnd`". Fix: after `updatePlanNow`, read the subscription again and use its new `periodEnd`, at least when `now.interval` is set. Add a test for a waiting seat reduction plus month → year.
- ⚠️ Cannot verify from diff: (1) Stripe test-mode behaviour of `subscriptionSchedules.create({ from_subscription })` on a subscription with `cancel_at_period_end` (status `cancelling`). This change allows it, and a refusal would answer 502 on every downgrade while cancelling. (2) Whether `schedulePlanChange` reusing an existing schedule whose `current_phase` is null (not_started) behaves. Controller should check both in test mode.

### Strengths

- `classify` is pure and small, and its table test covers every case in the brief plus tier-down + seats-up and the no-change case (tests diff 720-736).
- The shared auth is split cleanly: `planCaller` (no body read) / `planRequest` = caller + `readJson` (api-auth.ts diff 258-283). GET plan uses `planCaller` with no duplication (read.ts diff 544).
- Ruling on release/rebuild: it releases first when anything happens now, rebuilds what still waits, and puts the waiting change back on a card failure (change.ts diff 400-420). Tests check the exact Stripe call sequences (tests diff 879-912, 958-973).
- `releaseSchedule` treats an already finished schedule as done only on `StripeInvalidRequestError` plus a non-active status, and is tested both ways (stripe.ts diff 198-206; stripe-facts test diff 1073-1086).
- The endpoints never write `PlanSubscription`. The test asserts the row is identical and that no notice was written (tests diff 830-832).
- `signState` / `stateBody` are one shared function used by both `notify` and GET plan (state.ts diff 638-653), ready for Task 6.
- Public `plans`: checks the plan kind, rate-limits per visitor, lists only `isOnSale` plans before VAT with `public, max-age=300`, and reads no bearer (read.ts diff 563-591).
- No specific plan app is named outside tests. The CLAUDE.md entries match the existing style.

### Issues

#### Critical (Must Fix)
None.

#### Important (Should Fix)
1. `src/app/api/apps/[slug]/plan-{change,seats,portal}/route.ts`, `plan/route.ts` (and `plan-checkout/route.ts`): one `SlidingLimit` per route, not one shared per app (ruling a). Fix: export a single `planApiLimit` (for example from `src/lib/plans/api-auth.ts`) and use it in all five routes. Add a test that requests to two endpoints use up the same limit.
2. `src/lib/plans/change.ts` `itemsFor` (diff 337-343): unchanged items are re-priced at the current `Plan` prices (ruling b). It must keep the subscription's existing unit amounts for items whose plan and interval don't change, and take the new plan's current price only on a tier change (and, by the same reasoning, on an interval change). Add tests: an admin price change, then a seat change, keeps the base `unitAmount`; a tier change uses the new price.
3. `src/lib/plans/change.ts` diff 399/420: the waiting part of a change is rescheduled at the period end read before a month → yearly upgrade, which re-anchors billing. See above.

#### Minor (Nice to Have)
- change.ts diff 420: if `schedulePlanChange` fails after a successful `now` update, the waiting downgrade is lost and the answer is 502. A retry from the app re-reads Stripe and reschedules it, so this is recoverable, but the log line at diff 413 covers only the card-failure path. Log it here too.
- The account pattern `/^[A-Za-z0-9_-]{1,64}$/` is written twice (change.ts diff 428, read.ts diff 536) and probably in checkout.ts as well. Share one.
- Report concern 3: the check on the state after the `now` part refuses an upgrade to a tier without extra-user prices while seats are waiting to go down (403 `contact_us`). This is conservative and acceptable, but it isn't documented in CLAUDE.md.
- `releaseSchedule`'s `retrieve` and `release` pass no `UNDER_LOCK` options, although they run inside a 60 s transaction. The Stripe SDK's default timeout (80 s) is longer than the transaction.

### Assessment

**Task quality:** Needs fixes

**Reasoning:** The code is well structured and thoroughly tested against the fake. It misses both new controller rulings: one shared per-app limit, and keeping existing prices. It also schedules a waiting change at a stale period end after a month → yearly upgrade, which bills real customers wrongly.
