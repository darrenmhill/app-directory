# Task 3 review: plan API authentication and checkout (e510d58..431e36e)

### Spec Compliance

- ✅ Spec compliant (brief as amended by the controller's rulings).
  - `planRequest` (src/lib/plans/api-auth.ts:156-172): non-plan app 404 (172 `app?.kind !== "plan"`, `__proto__` tested, tests/plan-checkout.test.ts:391-397), missing/empty secret 503 (160-161), Bearer compared with `timingSafeEqual` on SHA-256 digests (153, 163-165), 429 per app via `SlidingLimit` (168), `readJson(request, 8_192)` (146, 170). No cookies, no CORS headers.
  - Env names derived from slug, non-alphanumerics → `_` (api-auth.ts:149). No plan app named in `src/` outside the registry; `pecc` appears only in tests and CLAUDE.md.
  - `planCheckoutParams` (src/lib/plans/checkout.ts:204-239): subscription mode, `automatic_tax`, `customer_email`, `billing_address_collection: "required"`, base item qty 1 + extra item only when `extraSeats > 0` (215-218), `metadata`/`subscription_data.metadata` with `app, kind: "plan", account, tier, consentAt` (221, 234-235), `trial_period_days: trialDays || undefined` (235), `success_url`/`cancel_url` with `billing=done|cancelled` preserving existing query (222-226; tested at test:512, 530-531), `client_reference_id: account`.
  - Ruling: `price_data` uses `product` from `ensurePlanProducts` via the one exported `priceData` builder (src/lib/payments/stripe.ts:121-129, checkout.ts:184, 215-217); no `product_data`. Reuses `StripeApi.checkout` (checkout.ts:271).
  - Ruling: `consent: z.literal(true)` required (checkout.ts:198; `undefined`/`false`/`"yes"` → 400 at test:447), time passed as `consentAt`. The licence session has no `consent_collection`/custom text (checked `git show 431e36e:src/lib/payments/checkout.ts`), so none here is correct.
  - Statuses: 400 bad_request/bad_return_url, 404 no_such_plan (unknown tier, interval not offered, not on sale — test:463-471), 403 contact_us (not self-service; seats above maxUsers; extra not priced — test:473-490), 409 already_subscribed (past_due blocks, ended allows — test:492-500), 503 not_on_sale (no Stripe, no secret), 200 `{ url }`.
  - Seats rule: `includedUsers + extraSeats > maxUsers` → contact_us after `isSelfService` guarantees `maxUsers <= selfServeMaxUsers` (checkout.ts:265-266), so the total can never exceed `selfServeMaxUsers`. Boundary tested with a non-default limit (test:485-490).
  - `returnUrl` exact origin (checkout.ts:242-245); tested against other host, scheme, port, suffix-domain, relative, `javascript:` and unset env (test:454-461).
  - Licence sessions carry `kind: "licence"` on session and subscription (src/lib/payments/checkout.ts:95); the only existing-test change is that metadata line (tests/checkout.test.ts:318-319).
  - Step 1 test list present: wrong secret of the right length → 401 (test:416), params snapshot (test:510-533), trial absent at 0 / present when set (test:535-547), no extra item at 0.
- ⚠️ Cannot verify from diff:
  - Named risk: a `kind: "plan"` session for a registered app reaching licence webhook code. Checked `webhook.ts` at HEAD: it resolves `findLicenceApp(sub.app)` (line 54), so plan events are not issued licences. Full routing by `metadata.kind` is Task 4's; controller should confirm there.
  - Two Checkout sessions opened for one organisation before either is paid can both complete (409 only sees webhook-written rows). Flagged by the implementer; belongs to the webhook task's decision.
  - Trial once per account: excluded by ruling (later fix).

### Strengths

- Rate limit counted only after the secret is verified (api-auth.ts:167-168), so an outsider cannot exhaust an app's quota; tested (test:425-430).
- Validation is strict and complete before any Stripe or product call; every refusal test asserts `api.calls` is empty.
- The Task 2 race fix in `ensurePlanProducts` (src/lib/plans/products.ts:293-295: `createMany` + `skipDuplicates`, then read) is correct and minimal; the report gives the failing test that exposed it.
- Tests drive the real route function against a real test database and the fake Stripe, not mocks of internal modules.

### Issues

#### Critical (Must Fix)
None.

#### Important (Should Fix)
None.

#### Minor (Nice to Have)
- src/lib/plans/checkout.ts:259-267 — `findPlan`, `planSettings` and `liveSubscription` run outside the `try`, so a database failure there is an unhandled throw (Next's bare 500) rather than the documented `{ error: "unavailable" }`; only failures inside `ensurePlanProducts`/`checkout` become 502. Either widen the `try` or accept a bare 500 and say so in CLAUDE.md (which currently says 502 means "Stripe failed").
- src/lib/plans/checkout.ts:265 — `plan.maxUsers!` is evaluated before `isSelfService` has ruled out `null`; the result is still refused on 266, but reordering (self-service check first, then seats) reads correctly without the non-null assertion.
- src/lib/plans/checkout.ts:265 — extra seats asked for when the plan prices no extra users for that interval answer 403 `contact_us`; arguably 404 `no_such_plan` ("not offered by that interval") or 400. Fine if PE-CC is told; CLAUDE.md covers it only as "too many users".
- src/lib/plans/products.ts:293-295 — a Task 2 file changed in Task 3 (out of brief's file list). Justified bug fix; noted for the controller's tracking only.
- src/lib/plans/checkout.ts:244 — `PLAN_APP_ORIGIN_<SLUG>` with a trailing slash or path silently refuses every request with `bad_return_url`. Documented in CLAUDE.md; normalising with `new URL(origin).origin` would remove the footgun.

### Assessment

**Task quality:** Approved

**Reasoning:** Auth, validation, seat limits, return-origin check and params match the brief and rulings, with focused tests on each status and edge case; remaining points are error-mapping and readability polish.
