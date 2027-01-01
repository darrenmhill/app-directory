# Task 5 report: change, seats, portal and read endpoints

Status: DONE_WITH_CONCERNS (concerns below are about Stripe behaviour I could not check offline)
Commit: ce11b3d Plans: change, seats, portal, signed state and public plans endpoints

## Implemented

- `src/lib/plans/change.ts`
  - `classify(current, next)`: pure. Each part is judged on its own: tier up by `sortOrder` goes to `now`, otherwise (lower, or a different tier with the *same* `sortOrder`) to `atPeriodEnd`. Month→year goes to `now`, year→month waits. More seats go to `now`, fewer wait.
  - `changePlan(app, account, move, api)`, where `move` is `{ tier, interval }` | `{ extraSeats }`:
    - No live row: 409 `ended` if the organisation has ever subscribed, otherwise 404 `none`. Stripe says ended: 409 `ended`.
    - Current state comes from **Stripe** (`planSubscription` + `planSchedule`), not from the row, so it is never stale. The row is used only to find the subscription ID.
    - **Target = request merged with what is waiting.** The parts the request doesn't name keep their waiting value: plan-seats keeps a waiting tier or interval; plan-change keeps a waiting seat reduction. plan-change names tier and interval, so it replaces those waiting parts (this is how "same plan again" cancels a waiting downgrade).
    - Limits as in Task 3. They are checked on the state after the `now` part *and* on the final state. A new tier must be on sale, but the tier already held need not be (so seats can still change on a withdrawn tier). It must be priced for that interval, self-service, and extra users are allowed only where the plan prices them and within `maxUsers`.
    - **Schedule handling (binding note 1), what I chose:** if anything happens `now` and a schedule exists, the schedule is released first. Then `updatePlanNow` runs, then `schedulePlanChange` is called again for whatever still waits (`atPeriodEnd`). The reason is that a schedule's current phase keeps the old prices, and `schedulePlanChange` copies that phase, which would bring the old items back. If nothing is left waiting, the schedule is simply released: either the new state makes it moot, or the same plan was asked for again. If only an `atPeriodEnd` part exists, `schedulePlanChange` reuses the existing schedule and replaces its waiting phase.
    - If `updatePlanNow` fails after a release, the change that was waiting is put back (`schedulePlanChange` with the old waiting state and its `from`). If that also fails, it is logged. A card failure (`StripeCardError`) answers 402 `payment_failed`, which is a new code; any other failure answers 502 `unavailable`.
    - Only one change at a time per subscription: a transaction holds the advisory lock `plan-change:<subId>` (new `lockPlanChange` in state.ts), with maxWait 10 s and timeout 60 s. It is a separate key from the webhook's locks, and nothing is written in that transaction.
    - Answers `202 { accepted: true }`. It never writes `PlanSubscription` (binding note 6). The test checks that the row is byte-identical afterwards and that no notice was written.
  - `askPlanChange`, `askPlanSeats`, `askPlanPortal`: each does auth, then a zod parse, then the call. A database or Stripe failure answers 502 `unavailable`; with no Stripe the answer is 503 `not_on_sale`. The portal checks `returnUrl` with `isOwnAddress` (now exported from checkout.ts) and uses the current subscription, ended ones too (for their invoices).
- `src/lib/plans/read.ts` (a new file beside change.ts, to keep the read handlers apart):
  - `askPlanState`: `GET plan?account=`. Uses `planCaller` (no body read), answers `{ state, signature }` with `Cache-Control: no-store`, or 404 `none`; a bad or missing account answers 400.
  - `publicPlans`: `GET plans`. It is public: it checks that the app is a plan app (404 otherwise) and applies a rate limit per visitor (`getClientKey`, 60 a minute). It lists only plans `isOnSale`, prices before VAT, with `Cache-Control: public, max-age=300`.
- `src/lib/plans/state.ts`: `stateBody(db, sub)` is the exact notice text and is used by `notify` too. `signState(body)` signs with `signingKey()` and gives base64url. **Task 6 should use `signState`** (binding note 5).
- `src/lib/plans/plans.ts`: `currentSubscription`, which is the live subscription, or else the newest one with `duplicateOf: null`.
- `src/lib/plans/api-auth.ts`: `planCaller` holds the app lookup, secret, bearer check and limit. `planRequest` = `planCaller` + `readJson` (binding note 3, no duplicated logic).
- `src/lib/payments/stripe.ts`: `releaseSchedule`. A `StripeInvalidRequestError` counts as done when the schedule's status is no longer `active`/`not_started`; anything else is thrown (binding note 2).
- Routes: `src/app/api/apps/[slug]/{plan-change,plan-seats,plan-portal,plan,plans}/route.ts`. Each is thin and has its own `SlidingLimit(60, 60_000)`, like plan-checkout.
- CLAUDE.md, Plans section: every new route, its errors, the schedule rule and `signState`.
- Nothing names a specific plan app outside the registry and tests (binding note 7).

## Tests

- `tests/plan-change.test.ts` (21 tests):
  - the classify table: tier up and down, month↔year, seats up and down, tier up + year→month split, tier down + seats up, no change;
  - auth, 503, bad bodies, 404 none, 409 ended (row and Stripe);
  - upgrade (exact items and metadata, no writes), month→year prices, downgrade schedule, tier up + year→month;
  - release on same plan, no-op without a schedule;
  - a waiting seat reduction is kept after an upgrade (release → update → schedule again), and a moot pending change is released;
  - card declined → 402 with the waiting change put back, and a Stripe failure → 502;
  - not on sale / Contact us refusals, and seats on a tier no longer on sale;
  - seats up, seats down, seats too many, and seats with a waiting tier;
  - portal: none, ended, bad return URL, failure;
  - signed state: verified with the public key, exact fields, newest non-duplicate after it ends;
  - public plans: fields, cache header, 404 for a licence app, 429.
- `tests/stripe-facts.test.ts`: added a test that a schedule already released counts as done, and only then.

### TDD evidence
- RED: `DATABASE_URL=… npx tsx --test tests/plan-change.test.ts` → `Error: Cannot find module '../src/lib/plans/change'`, `not ok 1`. This was expected, because the modules did not exist yet.
- GREEN: same command → `# pass 21  # fail 0`.
- The release test was written after the change. I proved it RED by temporarily restoring the old `release` body (`not ok 23 - releasing a schedule already released counts as done`), then GREEN again (`# pass 23`).
- Full suite: `DATABASE_URL="postgresql://postgres@localhost:5433/app_test?host=/var/tmp/pgtest" npm test` → `# tests 293  # pass 293  # fail 0`. `npx tsc --noEmit` is clean; `eslint src tests` shows only 8 existing warnings in unrelated files; `npm run build` lists the five new routes.

## Concerns / open
1. **Stripe behaviour not checked in test mode.** I assume that updating the items of a subscription attached to a schedule is allowed, though I release the schedule first anyway. I also assume that `schedulePlanChange` on a subscription with `cancel_at_period_end` (status `cancelling`) may be refused by Stripe; if so, that answers 502. I did not forbid changes while cancelling, because the brief doesn't say to. Please confirm both in test mode.
2. **Prices on an unrelated change.** `updatePlanNow` and `schedulePlanChange` always send the plan's *current* prices. If the admin changes a price, a seat change would also move the base item to the new price, which goes against the spec's "existing subscriptions keep their price" (the price-rise work is parked). It makes no difference while prices are unchanged.
3. **Cannot switch in one step.** The check on the state after the `now` part means an organisation with extra seats can't upgrade at once to a tier without extra-user prices (or one where they'd be over `maxUsers`). It gets `contact_us` until the seats have actually gone down. That is conservative, but it is a real edge case.
4. **Limits are per route.** Each route has its own 60/min limit per app, as plan-checkout already does. The constraint "60 a minute per app" is therefore per endpoint, not across all of them.
5. **Lost waiting change.** If `schedulePlanChange` fails after a successful `now` update, the waiting part is lost (logged, 502). The webhook then records the true state.
6. **The portal goes to the newest ended subscription's customer.** That is fine for one customer per organisation.

## Fix round 1 (commit below)

### What changed
1. **One limit per app (Important 1).** `planApiLimit` in `src/lib/plans/api-auth.ts` is one `SlidingLimit(60, 60_000)` keyed by app slug. It is kept on `globalThis`, so it is shared however the routes are bundled. It is used by all five routes: plan-checkout, plan-change, plan-seats, plan-portal and GET plan. The public `GET plans` keeps its own separate limit per visitor (60 a minute), because it has no secret. New test: 60 POSTs spread across the four POST routes, then GET plan answers 429.
2. **Billed prices kept (Important 2).**
   - The adapter now exposes `prices: { base, extra }` as `{ productId, unitAmount } | null` on `PlanSubscriptionFacts` and `PlanScheduleFacts`. It is read from the expanded `price.unit_amount` and `price.product` in `planItemFacts`. The field is optional in the type: fakes that omit it are priced as the plan is now.
   - `itemsFor` now takes a list of choices Stripe already bills. For a choice with the same tier and interval as one of them, each item keeps its product and unit amount. Otherwise it takes the plan's current prices, and a first extra seat also takes the current price.
   - The immediate part is priced against the current subscription. The scheduled part is priced against the state after the upgrade (as read again from Stripe), then against the waiting state.
   - The put-back after a refused card is priced only from the waiting phase's own prices, so it restores exactly what was there.
   - New tests cover four cases: a seat change after a price change keeps 1800/450, both up and down; a first extra seat takes the current price; a tier or interval change takes new prices for both items; the put-back is exact.
3. **Period end read again (Important 3).** When there is a part now and a part later, the subscription is read again after `updatePlanNow`, and the rebuilt schedule starts at the new `periodEnd`. New test: monthly with 2 extra seats waiting to go to 0, then yearly; the schedule starts at the end of the paid year (2029-01-01), not the old month end.
4. **Minors:**
   - If scheduling fails after a successful immediate change, it is now logged before the 502.
   - `ACCOUNT_PATTERN` is shared by checkout, change and read.
   - CLAUDE.md now documents the "can't move at once to a tier that takes fewer extra seats" rule, and also the price rule, the shared limit and the period end read again.
   - `releaseSchedule` now takes `CallOptions`, and the adapter passes `UNDER_LOCK` to both `release` and the `retrieve` that follows.
   - The review's two "cannot verify from diff" items still need Stripe test mode: `from_subscription` on a subscription that is cancelling, and a `not_started` schedule.

### TDD
- RED (adapter): `npx tsx --test tests/stripe-facts.test.ts` → `not ok 10 … tier, interval and extra seats`, `not ok 21 … pending change is read`, `not ok 22 … released` (`# fail 3`). The prices and `UNDER_LOCK` did not exist yet.
- RED (change): `npx tsx --test tests/plan-change.test.ts` → `not ok 22 …keeps what the subscription is billed at`, `not ok 24 …put back…exactly`, `not ok 25 …end of the paid year`, `not ok 26 …share one limit` (`# pass 22 # fail 4`). Test 23 (a new tier or interval takes the new prices) already passed; it guards against a regression.
- GREEN: every command below was run with `DATABASE_URL="postgresql://postgres@localhost:5433/app_test?host=/var/tmp/pgtest"`.
  - `npx tsx --test tests/plan-change.test.ts` → `# pass 26 # fail 0`
  - `npx tsx --test tests/plan-checkout.test.ts` → `# pass 17 # fail 0`
  - `npx tsx --test tests/stripe-facts.test.ts` → `# pass 23 # fail 0`
  - `npm test` → `# tests 298 # pass 298 # fail 0`
  - `npx tsc --noEmit -p .` is clean. `npx eslint src tests` shows the same 8 warnings as before, all in unrelated files. `npm run build` → `✓ Compiled successfully`.

### Still open
- Stripe test mode: a schedule on a subscription that is cancelling; a `not_started` schedule.
- The lock transaction still has a 60 s timeout. Stripe calls made under it can, in the worst case, add up to more than that. If that happens, the answer is 502 even though Stripe made the change; nothing is written either way, and asking again reads Stripe and does nothing more.

## Fix round 2

### What changed
1. **Lock never outlived (Important).**
   - The webhook's `deadline` helper (with `MARGIN_MS`) has moved from `src/lib/plans/webhook.ts` to `src/lib/plans/state.ts` as an export. The webhook now imports it, so there is one copy, and its "Out of time under the locks" message is kept.
   - `changePlan` wraps the Stripe API (`checkedInTime`) so that `inTime(n)` runs before every call, where `n` is the number of requests the call makes: `updatePlanNow` 2, `schedulePlanChange` 3, `releasePlanSchedule` 2, anything else 1. That includes `createProduct` via `ensurePlanProducts`, and the put-back.
   - The clock starts before the transaction does. The transaction is now `WHILE_CHANGING = { maxWait: 10 s, timeout: 120 s }`, which fits the usual longest path of 10 requests × 13 s. A path that must also make products stops before its next call rather than overrun.
   - In the adapter, `updatePlanNow` (retrieve, update), `schedulePlanChange` (retrieve, create or retrieve, update) and `createProduct` now pass `UNDER_LOCK`. `releasePlanSchedule` already did. The stripe-facts tests assert the options.
2. **Log wording (Minor 1).** The log now says the app must ask for that part again on its own. CLAUDE.md adds that repeating the same request changes nothing, that the waiting part must be sent again as its own request (e.g. `plan-seats` with the lower number), and that a 502 from plan-change or plan-seats means unknown: wait for the notice.
3. **Re-read inside the try (Minor 2).** The re-read after an upgrade is now inside the logged `try`.

### Tests
- New: "a Stripe call that might not end before the change's lock does is not started". It uses `mock.timers` on `Date`; the first read takes 110 s, the answer is 502, and no change call is made.
- New: "a failed read after an upgrade is told as a waiting part not scheduled". The answer is 502, and the new log line appears.
- RED: with the previous `change.ts` (`git stash push src/lib/plans/change.ts`), `npx tsx --test tests/plan-change.test.ts` gave `not ok 27`, `not ok 28` (`# pass 26 # fail 2`). The stripe-facts option assertions failed before the adapter change (`not ok 18, 20, 22`).
- GREEN: every command below was run with `DATABASE_URL="postgresql://postgres@localhost:5433/app_test?host=/var/tmp/pgtest"`.
  - `npx tsx --test tests/plan-change.test.ts` → `# pass 28 # fail 0`
  - `tests/plan-webhook.test.ts` → `# pass 38 # fail 0`
  - `tests/stripe-facts.test.ts` → `# pass 23 # fail 0`
  - `npm test` → `# tests 300 # pass 300 # fail 0`
  - `npx tsc --noEmit -p .` is clean. eslint shows the same 8 existing warnings as before, in unrelated files. `npm run build` → `✓ Compiled successfully`.

### Still open
- Stripe test mode: a schedule on a subscription that is cancelling; a `not_started` schedule.
- Checkout's `createProduct` (not under a lock) now also has `UNDER_LOCK`, which means 6 s with one retry instead of the SDK's default 80 s. This seems harmless.
