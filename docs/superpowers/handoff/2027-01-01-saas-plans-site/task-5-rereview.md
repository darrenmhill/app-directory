# Task 5 re-review, fix round 1 (ce11b3d..160e68a)

### Finding Verdicts

- **(1) One plan API limit per app shared by all five secret-protected routes** — ADDRESSED. `planApiLimit` is one `SlidingLimit(60, 60_000)` on `globalThis` (`src/lib/plans/api-auth.ts`, new export after `ACCOUNT_PATTERN`), keyed by `app.slug` in `planCaller` (`limit.allow(app.slug)`, counted only after the secret matches). All five routes use it (`plan-checkout`, `plan-change`, `plan-seats`, `plan-portal`, `plan/route.ts`); `git grep "SlidingLimit("` under `src/app/api/apps` at 160e68a finds only the licence `checkout`, `lost-key` and the public per-visitor `plans` limit. Test "the plan API's endpoints share one limit per app" spreads 60 POSTs over four routes, then GET plan gets 429.
- **(2) Unchanged tier+interval keeps its billed unit price; tier/interval change takes current prices; put-back restores exactly** — ADDRESSED. `planItemFacts` now returns `prices: { base, extra }` from the expanded `price.unit_amount` / `price.product` (`src/lib/payments/stripe.ts` `itemPrice`), for both the subscription and the schedule's waiting phase. `itemsFor` (`src/lib/plans/change.ts`) reuses `{ productId, unitAmount }` only when a billed choice has the same tier and interval; otherwise, and for a first extra item, it takes `priceFor` now. Immediate part is priced against `facts.prices`; the scheduled part against the re-read subscription, then the waiting phase; the put-back uses only `pending.prices`, and the current phase of a `from_subscription` schedule copies the (unchanged, since the update failed) subscription. Tests: seats up/down after a price change keep 1800/450; first extra seat at 500; tier and interval changes take 3000/400 and 20000/5000; put-back is `prod_waiting`/1900.
- **(3) After an immediate change the pending part starts at the NEW period end** — ADDRESSED. `const billedNow = now ? await api.planSubscription(facts.id) : facts;` then `schedulePlanChange(..., billedNow.periodEnd)` (`change.ts`, the `if (atPeriodEnd)` block). `planSubscriptionFacts` takes `periodEnd` from `items.data[].current_period_end`, which Stripe moves to the new year end when the interval changes. Test "what still waits after monthly to yearly starts at the end of the paid year" asserts the schedule starts at 2029-01-01.
- **(4a) Log when scheduling fails after a successful immediate change** — ADDRESSED (with a small gap, see New Breakage 2).
- **(4b) Share the account pattern** — ADDRESSED. `ACCOUNT_PATTERN` in `api-auth.ts`, used by `checkout.ts`, `change.ts`, `read.ts`.
- **(4c) Document the "no immediate move to a tier that takes fewer extra seats" refusal** — ADDRESSED. CLAUDE.md Plans section ("So an organisation with extra seats can't move at once …").
- **(4d) `releaseSchedule` without `UNDER_LOCK`** — ADDRESSED. `releaseSchedule(stripe, id, options)` passes them to `release` and the follow-up `retrieve`; the adapter passes `UNDER_LOCK`; test asserts `["subscriptionSchedules.release", "sub_sched_1", {}, UNDER_LOCK]`.

### The implementer's remaining concern (60 s lock transaction can expire after Stripe has made the change → 502, nothing written)

Safe for money and for stored state; not blocking, but worth a small fix.

- The endpoints never write `PlanSubscription`, so a 502 after Stripe changed the subscription loses nothing: `customer.subscription.updated` / `invoice.paid` still record the real state and PE-CC hears it by notice. A 202 would have carried no more information.
- Prisma does not abort the callback at the timeout: the callback runs to completion (its Stripe calls and `ensurePlanProducts`, which uses the global client, still work) and only the commit fails. So the 502 arrives after all Stripe work is done, and a PE-CC retry after the 502 re-reads Stripe: repeating the same move is then a no-op (classify finds no change), never a second proration charge.
- The real hazard is narrower: the advisory lock is released when the transaction expires at 60 s, while the callback is still calling Stripe. A *different* concurrent request for the same subscription arriving in that window can interleave (e.g. read the schedule as already released, then both create/replace it), so a pending downgrade could be lost or overwritten, or the second gets a 502 from Stripe refusing a second schedule. No double charge: each `updatePlanNow` sets an absolute target, so a repeat prorates to zero.
- It is more likely than "worst case sum": `updatePlanNow` (retrieve + update), `schedulePlanChange` (retrieve + create/retrieve + update) and `createProduct` pass no `CallOptions` (`src/lib/payments/stripe.ts` adapter, unchanged by this diff), so each of those calls uses the SDK default 80 s timeout; one slow call alone outlasts the 60 s transaction.
- Recommended fix (small): pass `UNDER_LOCK` to every Stripe call inside `updatePlanNow`, `schedulePlanChange` and `createProduct`, and make the transaction `timeout` at least (calls on the longest path) × `UNDER_LOCK_LONGEST_MS` (~9 calls × 13 s ≈ 120 s), or check the remaining budget before each call as the plan webhook does. Also PE-CC should treat 502 from plan-change/plan-seats as "unknown — wait for the notice", not "nothing happened".

### New Breakage in the Fix Diff

1. Minor — `src/lib/plans/change.ts`, `if (atPeriodEnd)` block: the log line says "the app can ask again", and the original review said a retry reschedules the waiting part. It does not: after the immediate part succeeded, repeating the same request yields `next` = the new current state (the waiting part was in the released schedule, no longer read), so classify returns no change and it answers 202. The waiting downgrade comes back only if the app re-sends it (e.g. `plan-seats` with the lower number). State stays consistent — the webhook clears the pending fields and PE-CC is told — so the customer simply keeps the seats/tier at renewal. Reword the log (e.g. "the waiting change must be asked for again") and, ideally, say in CLAUDE.md that PE-CC should re-send a waiting change that a notice shows has disappeared.
2. Minor — same block: `api.planSubscription(facts.id)` (the re-read) runs before the `try`, so a failure of the re-read after a successful `updatePlanNow` loses the waiting part without the new log line. Move the re-read inside the `try`.

No Critical or Important breakage found: no wrong price (billed amounts reused only for the same tier and interval; new tier/interval at current prices; `price_data` with the reused product ID), no double proration charge, and the pending downgrade is now scheduled at the correct (re-read) period end.

### Out-of-Scope Observations

- `updatePlanNow`, `schedulePlanChange` and `createProduct` in the adapter have no `UNDER_LOCK` options although they run under the change lock (see the concern above).
- Still needs Stripe test mode (from the review, unchanged): `subscriptionSchedules.create({ from_subscription })` on a `cancel_at_period_end` subscription, and reuse of a `not_started` schedule.

### Verdict

**Fix round:** All findings addressed, no new Critical/Important breakage. Two Minor log/ordering nits above; the lock-timeout concern is safe for money and stored state but deserves the small `UNDER_LOCK` + timeout fix before real customers use plan changes.
