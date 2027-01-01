# Task 2 review: Stripe access for plans (1b858cb..7a7c6d0, ignoring docs-only 5aa3c63)

### Spec Compliance

- ✅ Spec compliant (brief as amended by the Rulings on lines 15, 17, 23 and 26 of progress.md):
  - `PlanSubscriptionFacts` has exactly the brief's fields, in `src/lib/payments/stripe.ts` (diff l.~263). `planSubscriptionFacts` reads `tier`, `kind` and `account` from metadata. Status is `renewalOf` plus `trialing`. Role is `item.metadata.role ?? product.metadata.role` (`roleOf`), as Ruling 23 requires. Extra seats are the extra item's quantity, or 0.
  - The `StripeApi` additions are all there. `planSubscription` expands `items.data.price.product`. `updatePlanNow` uses `always_invoice` and `error_if_incomplete`. `schedulePlanChange` creates from `from_subscription` when there is no schedule, and otherwise gives two phases. `releasePlanSchedule`, `portal`, `planSchedule` (Ruling 17) and `createProduct` (Ruling 23) are also added.
  - Ruling 23, Option B:
    - The new columns are nullable, `Plan.stripeProductId` and `PlanApp.extraProductId` (schema hunk), so `db push` loses no data.
    - `priceData` uses `product: productId`. No `product_data` appears anywhere.
    - There is no extra item at quantity 0: `phaseItems` skips it, and `updatePlanNow` sends `{ id, deleted: true }`.
    - `ensurePlanProducts` does a conditional `updateMany` and then reads back (`src/lib/plans/products.ts:22-35`).
  - Global constraints:
    - Prices are pence before VAT: `tax_behavior: "exclusive"`, and `automatic_tax` is set on both schedule phases.
    - All Stripe access stays in `stripe.ts`.
    - Upgrade is at once and downgrade is through the schedule with `proration_behavior: "none"`.
    - Nothing in `src/` names `pecc`. It appears only in tests and in CLAUDE.md prose.
    - No secret is in the diff.
  - Tests and docs:
    - `tests/fake-stripe.ts` has every new method, and each is recorded in `calls`.
    - Brief Step 1 cases are all covered in `tests/stripe-facts.test.ts`: trialing, cancelling, extra 2 → 2, none → 0, nulls.
    - The CLAUDE.md restricted-key line adds Subscription Schedules, Customer Portal sessions and Products (write).
- ⚠️ Cannot verify from the diff. The controller should have these checked once in Stripe test mode. The implementer has also raised them.
  - (a) `schedulePlanChange` rebuilds the current phase with `price: <id>` of prices Stripe made inline from `price_data`. Stripe may refuse inline or inactive prices in a phase update. If it does, rebuild the current phase with `price_data` and the stored product IDs.
  - (b) `end_behavior: "release"` after a `duration` phase keeps the new items.
  - (c) The expand depth `phases.items.price.product` is 4 levels, which should be within Stripe's limit.

### Strengths
- The parameter shapes were checked against the SDK, and I confirmed one: in `SubscriptionSchedules.d.ts:1684-1727`, update `Phase` has `duration` and `end_date` as mutually exclusive options, plus `start_date`, `trial_end` and `metadata`. Phase `metadata` merges into the subscription when the phase starts, so setting `tier` there is right.
- `updatePlanNow` reads the item IDs fresh, so repeating a change never adds a second base or extra item. The add, replace and delete of the extra item are each tested against the exact parameters sent (`tests/stripe-facts.test.ts`, "a change now…" tests).
- The `recorder` Stripe stub checks what is actually sent to the SDK, not mocks of our own code. The new `stripeAdapter` export is small and documented.
- `ensurePlanProducts` is tested for making each product once, once per app, with no product for a plan that takes no extra users, and for two concurrent callers (`tests/plans.test.ts` last two tests).
- A trial with a cancellation reads `cancelling`, which is the right call, and it is tested.

### Issues

#### Critical (Must Fix)
None.

#### Important (Should Fix)
None.

#### Minor (Nice to Have)
- `src/lib/payments/stripe.ts` `planSubscriptionFacts` (periodEnd line): `Math.max(...[])` with no items gives `Invalid Date`. The test "without its metadata" passes `items: { data: [] }` and never asserts `periodEnd`. This is inherited from `subscriptionFacts`, and a real plan subscription always has items.
- `updatePlanNow` on a subscription that has a schedule leaves the waiting phase in place (report concern 2). The later change task must release or rewrite the schedule first, so the controller should carry this to T4/T5's brief.
- `planSchedule` returns null for a `not_started` schedule, because `current_phase` is null. Plan subscriptions only get schedules through `from_subscription`, which are always `active`, so this is harmless. The `not_started` branch is dead code.
- `releasePlanSchedule` throws on a schedule that was already released (report concern 3). The caller should treat `resource_missing` and already-released as success, in the same way `cancelSubscription` does.

### Assessment

**Task quality:** Approved

**Reasoning:** The Option B ruling is implemented faithfully: nothing uses `product_data`, IDs are stored with a race-tolerant write, and no extra item is left at quantity 0. The parameter-level tests are precise. The remaining risk is Stripe's real behaviour with schedules, which only a test-mode run can settle.
