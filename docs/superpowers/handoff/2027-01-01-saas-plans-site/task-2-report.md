# Task 2 report: Stripe access for plans

**Status: DONE_WITH_CONCERNS.** Commit `7a7c6d0` (not pushed).

## First pass: NEEDS_CONTEXT (resolved)
In stripe 23.4.0, `SubscriptionUpdateParams.Item.PriceData` (Subscriptions.d.ts:2514) and the schedule phase `Item.PriceData` (SubscriptionSchedules.d.ts:1382/1500/2134/2252) take only `product: string`. They have no `product_data`. Both accept item `metadata`. The coordinator ruled for option B with stored IDs, and this task implements that.

## What I implemented
- **Schema:** two nullable columns, `Plan.stripeProductId String?` and `PlanApp.extraProductId String?`. I ran `prisma generate` and `db push` on the test database (`app_test`), with no data loss.
- **`src/lib/payments/stripe.ts`:**
  - New types: `PlanSubscriptionFacts`, `PlanScheduleFacts`, `PlanItems` (exactly as the ruling gives it), `PlanStatus`, `PlanInterval`.
  - `planSubscriptionFacts(s)` reads the role as `item.metadata.role ?? price.product.metadata.role`.
    - Base item: the one with role `base`. Its `price.recurring.interval` gives the interval.
    - Extra seats: the quantity of the `extra` item, or 0 if there is none.
    - Status: `renewalOf`, plus `trialing` when Stripe says trialing and the subscription is not cancelling. A trial with a planned cancel reads `cancelling`.
    - Other fields: `tier`, `account` and `kind` come from metadata, `scheduleId` from `s.schedule`.
  - A shared `priceData` helper builds `{ currency: "gbp", product, unit_amount, recurring: { interval }, tax_behavior: "exclusive" }`, the same `tax_behavior` the licence checkout uses. Items always carry `metadata: { role }`, and no extra item is ever made with quantity 0.
  - New `StripeApi` methods, in the adapter (renamed `stripeAdapter` and exported so tests can call it with a recording client):
    - `planSubscription(id)`: retrieve with `expand: ["items.data.price.product", "customer"]`. The existing `subscription()` expands only `customer`.
    - `updatePlanNow(id, items, metadata)`: fresh retrieve (products expanded). Reuses the base and extra item IDs, adds an extra item if none exists, and sends `{ id, deleted: true }` for the extra item when its quantity is 0 or it is left out. Uses `always_invoice` and `error_if_incomplete`.
    - `schedulePlanChange(id, items, metadata, from)`: retrieve the subscription. Create a schedule with `{ from_subscription }` if `schedule` is null, otherwise retrieve it. Then update the schedule with `end_behavior: "release"`, `proration_behavior: "none"` and two phases:
      - the current phase, rebuilt from the schedule's phase matching `current_phase.start_date`: price IDs, quantities, item metadata, phase metadata, and `trial_end` if set. It gets `end_date = from`.
      - the next phase, with `start_date = from`, `duration: { interval, interval_count: 1 }`, `metadata` (tier etc.) and the new items.
      - Both phases set `automatic_tax: { enabled: true }`. A change already waiting is replaced.
    - `planSchedule(scheduleId)`: retrieve with `expand: ["phases.items.price.product"]`. Returns null unless the status is `active` or `not_started` and some phase starts at or after `current_phase.end_date`. Otherwise gives `{ tier: phase.metadata.tier ?? null, interval, extraSeats, from }`.
    - `releasePlanSchedule`: `subscriptionSchedules.release`.
    - `portal`: `billingPortal.sessions.create({ customer, return_url })` → its `url`.
    - `createProduct`: `products.create({ name, metadata })` → its `id`.
- **`src/lib/plans/products.ts`, `ensurePlanProducts(app, plan, api)`:**
  - Reads the stored ID fresh. If there is none, it makes the product (`${appName} ${plan.name}`, `{ app, tier, role: "base" }`), stores it with a conditional `updateMany` (only where the column is still null), and reads the stored value back.
  - The extra product (`${appName} extra user`, `{ app, role: "extra" }`) is handled the same way, once per app, and only if the plan has either extra-user price.
  - The `PlanApp` row is created with defaults if missing, via upsert with an empty update.
  - A comment says two racing calls can leave one unused product in Stripe.
- **`tests/fake-stripe.ts`:** the new methods are added, and their names are recorded in `calls` as before. `createProduct` answers `prod_1`, `prod_2`, …
- **CLAUDE.md:**
  - The restricted-key checklist now includes write on Subscription Schedules, Customer Portal sessions and Products.
  - `PlanApp` now lists `extraProductId`.
  - New bullets cover Stripe products and the plan `StripeApi` methods.

## Tests (TDD)
- **RED:** `npx tsx --test tests/stripe-facts.test.ts` gave 10 failures: `planSubscriptionFacts is not a function` and `stripeAdapter is not a function`. This was expected because neither existed yet. `npx tsx --test tests/plans.test.ts` failed with `Cannot find module '../src/lib/plans/products'`, also expected.
- **GREEN:** `stripe-facts.test.ts` passes 17/17 and `plans.test.ts` passes 9/9.
- **Coverage:** trialing, cancelling (including during a trial), extra quantity 2 → 2, no extra item → 0, the item's mark winning over the product's, missing metadata → nulls, and the exact parameters sent for every new adapter method (add, replace and delete of the extra item; new vs reused schedule; a kept trial; the pending-change read and its null cases). For products: made once, the extra product once per app, a plan with no extra price gets none, and two callers at once get the same IDs.
- **Full suite:** `DATABASE_URL=…app_test… npm test` passes 208/208. `tsc --noEmit` is clean. ESLint has 0 errors; its 8 warnings were already there, in files this task didn't touch.

## Concerns
1. **Nothing here has run against real Stripe.** The schedule behaviour is checked only against the SDK types and my understanding of Stripe:
   - whether a `from_subscription` schedule's current phase can be rebuilt this way (price IDs, `start_date`, `trial_end`);
   - whether `duration` plus `release` carries on the next phase's items;
   - whether the expand depth `phases.items.price.product` is accepted.
   Please try it in test mode before going live.
2. **`updatePlanNow` on a subscription that has a schedule:** the schedule's next phase would still apply at the period's end. The later task that calls both must release the schedule or reschedule it.
3. **`releasePlanSchedule` is not idempotent.** It throws if the schedule was already released. I left it as a plain call; the caller can decide.
4. **Product names:** the base product's name is fixed when it is made. Renaming it when a tier is renamed is a later task, per the ruling.

## Files changed
- `prisma/schema.prisma`
- `src/lib/payments/stripe.ts`
- `src/lib/plans/products.ts` (new)
- `tests/fake-stripe.ts`
- `tests/stripe-facts.test.ts`
- `tests/plans.test.ts`
- `CLAUDE.md`
