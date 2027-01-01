# Task 7 review (a83a76e..7a8c2fa)

### Spec Compliance

- ❌ Issues found:
  - **Missing (new controller ruling):** changing a plan's `includedUsers` or `maxUsers` does not write a notice for each live subscription on that plan. `savePlan` (src/lib/plans/admin.ts:778-796) only renames in Stripe and runs `prisma.plan.update`; no `planNotice` is created. The page says the opposite of the ruling: src/app/admin/apps/[slug]/plans/page.tsx:189 ("A change to included users reaches an organisation with its next subscription change"). The implementer's report names this as a concern (report "Concerns" 1).
  - ✅ Everything else in the brief: plans page with app settings (`selfServeMaxUsers`, `trialDays`) and every Plan field (page.tsx:114-170); "new subscriptions only" under the price fields (page.tsx:162); subscriptions page with app, organisation, email, tier, interval, seats, status, renews, pending change, unsent notices, Stripe link via `dashboardUrl("subscriptions", id)` (subscriptions/page.tsx:432-462, admin.ts:821); Cancel at period end / Cancel now / Send state again (admin.ts:831-875); Send state again writes a PlanNotice with the current `version` and never writes PlanSubscription (admin.ts:861-875, test plans-admin.test.ts:1137-1148); the rename goes to Stripe first and a failure leaves the DB unchanged (admin.ts:785-794, tests :1066-1088); payments show plan payments with tier/interval/organisation, and the existing app filter and New/Renewal/Change kinds cover them (payments/page.tsx:309-315, payments/admin.ts:630-633, test :1177-1186); every `kind: "plan"` app is linked via `planApps()` and nothing outside the registry/tests names a plan app (apps/page.tsx:235-240, apps/index.ts:596-602); nav item (layout.tsx:260); CLAUDE.md Key Routes rows (CLAUDE.md diff :45-46).
  - Client pages + `/api/admin/*` routes instead of server actions: matches the codebase's admin pattern (accepted per controller ruling).
- ⚠️ Cannot verify from diff: how a notice for an `includedUsers`/`maxUsers` change should be versioned. PE-CC drops notices whose `version` it already has (plan Review Focus), so a notice under the current `PlanSubscription.version` — as "Send state again" does — would be dropped, and the seats change would never arrive. Giving it a new version means writing `PlanSubscription.version` outside the webhook, which conflicts with "the webhook is the only writer of PlanSubscription". The controller must rule which (e.g. bump `version` in the same transaction as the plan save, as a named exception) before the fix.

### Checks run

- Admin and cross-site protection of new routes: src/middleware.ts:54-58 refuses any non-GET `/api/*` with a foreign Origin, :67-78 needs the cookie for `/api/admin/*`; every new handler also calls `verifyAdmin()` first (plans/route.ts:517, plans/[id]/route.ts:496, subscriptions/route.ts:576, subscriptions/[id]/route.ts:552). Test :1188-1201 shows all six answer 401 and write nothing without the cookie.
- Body reading: `request.json().catch(() => null)` matches the other admin routes (api/admin/apps/route.ts:23, releases, support); `readJson` is required for public endpoints only.
- Validation (admin.ts:721-741): integers via `z.int`, all ≥ 0; `includedUsers` 1..100000; `maxUsers` null or ≥ `includedUsers` (:734); tier `^[a-z0-9-]{1,32}$` (:723); at least one of monthly/yearly when `isOnSale` (:735); string numbers rejected. Test :1018-1035 covers each bound.
- XSS: no `dangerouslySetInnerHTML` in the new pages; organisation, email, tier and name render as React text. No email is rendered in this task.
- `stateBody` (src/lib/plans/state.ts:37) computes `seats` from `plan.includedUsers`, so an `includedUsers` change does change what PE-CC should hold — this confirms the missing-notice finding is a real state gap, not just wording.

### Strengths

- Rename-first ordering with a clear 502/503 and the DB untouched, tested including "name still old while Stripe is being asked" (test :1066-1076).
- `actOnPlanSubscription` never writes PlanSubscription; the test compares the whole row before/after (:1105, :1147).
- Releasing a waiting schedule before `stopRenewal`, and saying so in both the confirm text and the error message (admin.ts:842-852, subscriptions/page.tsx:456).
- `sendState` takes the organisation lock and refuses a non-current subscription (409), matching how `recordPlan` decides who the app is told of (test :1150-1159).
- Tier made immutable after creation (admin.ts:781, readOnly input) — avoids breaking Stripe metadata and subscriptions.
- `planProductName` shared between `ensurePlanProducts` and the rename, so names can't drift (products.ts:890, 907).

### Issues

#### Critical (Must Fix)
None.

#### Important (Should Fix)
1. **src/lib/plans/admin.ts:778-796 — saving a changed `includedUsers` or `maxUsers` writes no notices** (controller ruling not met). Fix: when either differs from `stored`, in one transaction with the plan update, lock each live subscription's organisation on that `(app, tier)` and create a `planNotice` with `stateBody(tx, sub)` for each; the version question above must be ruled first. Test: a plan with two live subscriptions and one ended → change `includedUsers` → two notices with the new `seats`; change only the price → none. Also replace the text at src/app/admin/apps/[slug]/plans/page.tsx:189.

#### Minor (Nice to Have)
1. src/lib/plans/admin.ts:726 / :778 — `maxUsers` can be lowered below the seats of live subscriptions (e.g. 10 included + 5 extra, maxUsers set to 12), leaving them above `maxUsers`, which the global constraint says never happens. Refuse it, or at least warn with the count of affected subscriptions.
2. src/lib/plans/admin.ts:866 — `currentSubscription` reads through the global `prisma`, not `tx`, inside the transaction. Safe because the organisation lock serialises writers, but reading via `tx` would be clearer.
3. src/app/admin/apps/[slug]/plans/page.tsx:82 — `pence("abc")` yields `NaN`, serialised as `null` in JSON, so a typed non-number silently means "not offered". The `type="number"` input makes this unlikely.
4. Report: the subscriptions table with rows and the payments plan column were not checked in a browser (report "Testing"); worth a look before release.

### Assessment

**Task quality:** Needs fixes

**Reasoning:** The pages, routes, validation and Stripe-first rename are well built, protected and tested, but the new ruling — a change to `includedUsers`/`maxUsers` notifies every live subscription on the plan — is not implemented, and its versioning needs a controller decision because a same-version notice would be dropped by PE-CC.
