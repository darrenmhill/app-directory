# Task 3 report: plan API authentication and checkout

Status: DONE_WITH_CONCERNS. Commit `431e36e` "Plans: plan API authentication and checkout" (not pushed).

## Done
- `src/lib/plans/api-auth.ts`: `planRequest(request, slug, limit)` (404 non-plan app, 503 no secret, 401, 429, then readJson 400/413/415). Also exports `planEnv` and `refuse`.
- `src/lib/plans/checkout.ts`: `planCheckoutParams`, `startPlanCheckout`.
- `src/app/api/apps/[slug]/plan-checkout/route.ts`: 60 a minute per app.
- `src/lib/payments/checkout.ts`: licence metadata has `kind: "licence"` (session and subscription).
- `src/lib/payments/stripe.ts`: `priceData` exported and reused (one builder).
- `src/lib/plans/products.ts` (Task 2 code): fixed a race, see below.
- CLAUDE.md: plan API, route, error codes, `metadata.kind`, origin format.

## For PE-CC (Task 5 of its plan)
- Body: `{ account, email, tier, interval, extraSeats?, returnUrl, consent: true }`. PE-CC must show the consent box before sending `consent: true`.
- The licence consent is on the buy page, not in Stripe: "I want InziteAudio now, and I understand I then lose the 14-day right to cancel." (`required` checkbox). So no `consent_collection` here either. PE-CC needs the same wording with its own name.
- Error codes beyond the brief: 401 `unauthorized`, 404 `not_found` (not a plan app), 429 `busy`, 502 `unavailable` (Stripe or database failure while making the session), 413/415 `bad_request`.

## Signature
`planCheckoutParams(app, plan, settings, input: { account, email, interval, extraSeats, returnUrl }, products: { baseProductId, extraProductId }, consentAt)`: `products` is the added argument (ruling 1). Metadata is `{ app, kind, account, tier, consentAt }`.

## TDD
`export DATABASE_URL="postgresql://postgres@localhost:5433/app_test?host=/var/tmp/pgtest"`

RED, `npx tsx --test --test-concurrency=1 tests/plan-checkout.test.ts tests/checkout.test.ts` before the code:
`Error: Cannot find module '../src/lib/plans/api-auth'`, and `not ok 1 - Checkout is asked for a subscription ...` (no `kind` yet).

First GREEN run: 221/223. (1) My snapshot lacked the `trial_period_days: undefined` key that the brief's expression gives (test fixed). (2) `two callers at once end up with the same products` (tests/plans.test.ts, Task 2) failed with `Unique constraint failed on the fields: (app)` in `ensurePlanProducts`: two concurrent upserts of the `PlanApp` row. It is intermittent, and two checkouts at once would have hit it. Now `createMany` with `skipDuplicates`, then a read. plans.test.ts passed 6 runs in a row (9/9).

GREEN:
- `npm test`: `# tests 223  # pass 223  # fail 0`
- `npx tsc --noEmit`: exit 0
- `npm run lint`: 8 warnings, 0 errors (same count as before this task)
- `npm run build`: succeeded

## Self-review
- No app is named in `src/` outside the registry (grep for "pecc").
- The existing webhook and licence tests pass; the only existing test changed is the licence metadata line.

## Concerns
- Two checkouts for one organisation can both be open before either is paid (`already_subscribed` only sees what the webhook has written). Both could be paid, making two Stripe subscriptions. The webhook task should decide what to do with a second one (e.g. cancel and refund), or accept the risk.
- A trial is given on every new checkout, so an organisation whose subscription ended gets another. Neither the spec nor the brief limits this.
- `PLAN_APP_ORIGIN_<SLUG>` unset or with a trailing slash gives 400 `bad_return_url` for every request.
- `planRequest` always reads a JSON body, so a later GET state endpoint needs it to skip that for GET (or its own entry point).

## Fix report (review round 1). Commit `75bcf42`

1. One trial per (app, account): new `hasSubscribed` in `src/lib/plans/plans.ts` (any `PlanSubscription` row, any status). `startPlanCheckout` then passes `trialDays: 0`. CLAUDE.md says so. This closes the trial concern above.
2. Database failures: the `try` in `startPlanCheckout` now starts before `findPlan`, so plan, settings, subscription, product and Stripe failures all answer 502 `{ error: "unavailable" }` and are logged.

RED, `npx tsx --test tests/plan-checkout.test.ts`: 15 pass, 2 fail (`the trial is given only once`: `7 !== undefined`; `a failure of the database`: `database is down` thrown).

GREEN:
- `npx tsx --test --test-concurrency=1 tests/plan-checkout.test.ts tests/plans.test.ts tests/checkout.test.ts`: 34/34
- `npm test`: `# tests 225  # pass 225  # fail 0`
- `npx tsc --noEmit`: exit 0; `npm run lint`: 0 errors, 8 warnings (unchanged)

Note: the trial is keyed on rows the webhook has written, so two checkouts opened before either is paid can both carry it (same window as the first concern above).
