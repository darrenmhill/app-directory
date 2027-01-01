> **From the plan header.** Its Global Constraints bind this task. The
> rest is context for the whole plan, not work for this task: your
> requirements are the Task 1 section after the line of dashes.

# SaaS plans — site (billing) Implementation Plan

**Goal:** This site sells PE-CC plans (tier, included users, extra seats, monthly or yearly, optional trial) through Stripe, and tells PE-CC of every change with a signed, retried message.

**Architecture:** Plan apps sit beside licence apps in `src/lib/apps`. New tables hold plans (commercial terms, edited in admin), one subscription row per organisation, and an outbox of signed notices. PE-CC's server calls four authenticated JSON endpoints (checkout, change, seats, portal) and one read endpoint; the Stripe webhook stays the only writer of subscription state and routes events by `metadata.kind`. Stripe computes all pro rata amounts.

**Tech Stack:** Next.js 16 App Router, TypeScript, Prisma 7 (PrismaPg), PostgreSQL, Stripe SDK (API `2026-12-16.endive`), node:test + tsx, Ed25519 (`node:crypto`).

**Spec:** `docs/superpowers/specs/2027-01-01-saas-plans-design.md` (binding). PE-CC's half: `docs/superpowers/plans/2027-01-01-saas-plans-pecc.md`.

## Global Constraints

- Prices are stored in pence **before VAT**; Stripe Tax adds VAT (`automatic_tax: { enabled: true }`), as for licences. Prices are inline `price_data`; no Stripe Prices are created.
- All Stripe calls go through `src/lib/payments/stripe.ts` (`StripeApi`); tests use `tests/fake-stripe.ts`. No Stripe script runs in a browser.
- The webhook is the only writer of `PlanSubscription`. Handlers are idempotent and order-independent; a database or Stripe failure throws (500, Stripe retries); an outbox or email failure never does.
- Every Checkout session and subscription carries `metadata.app` and `metadata.kind` (`"licence"` | `"plan"`). Licence code never acts on `kind: "plan"`; plan code never acts on anything else. Existing licence sessions get `kind: "licence"`; a licence event without `kind` stays treated as a licence (sessions made before this change).
- Upgrade (higher `sortOrder`, month → year, more seats): `proration_behavior: "always_invoice"`, at once. Downgrade (lower `sortOrder`, year → month, fewer seats): at `currentPeriodEnd` via a subscription schedule, no refund or credit. Tier up + year → month: tier now, interval at period end.
- `seats = includedUsers + extraSeats`, never above `maxUsers` (null = unlimited = Contact us, never sold). A plan is self-service only if `maxUsers !== null && maxUsers <= selfServeMaxUsers`; extra seats that would take the total above `selfServeMaxUsers` are refused with `{ error: "contact_us" }`.
- Plan API auth: `Authorization: Bearer <PLAN_SECRET_<SLUG upper>>`, compared with `timingSafeEqual` on SHA-256 digests; missing env → 503; wrong → 401. JSON via `readJson(request, 8_192)`. 60 requests a minute per app (`SlidingLimit`). No cookies read, no CORS headers.
- `returnUrl` must have exactly the origin in `PLAN_APP_ORIGIN_<SLUG upper>`; otherwise 400.
- Notices: Ed25519 with `LICENCE_PRIVATE_KEY` (`signingKey()` in `src/lib/licensing/pass.ts`), body = JSON state, header `X-Inzite-Signature: <base64url signature of the exact body>`. `version` = `PlanSubscription.version`, incremented in the same transaction as every change. Retries: 1 min doubling to 1 h, stop after 3 days.
- `prisma db push` must not lose data: new tables and new nullable columns only.
- CLAUDE.md documents every new env var, route, table and admin page, in the file's existing style.
- A plan app has no licence keys, activations or key emails: nothing in `src/lib/licensing` runs for it.
- No secret in a commit. Push only to `claude/sweet-curie-r00a06`.

## Review Focus

- A trial Checkout completes with `payment_status: "no_payment_required"`; the subscription must still be created (status `trialing`), and no `Payment` row with 0 pence is shown as income.
- The same `checkout.session.completed` and `invoice.paid` arriving twice, or `customer.subscription.updated` before `checkout.session.completed`: exactly one `PlanSubscription`, the newest state wins, `version` rises once per real change.
- An organisation that already has a live subscription asks for checkout again: refused (`409 { error: "already_subscribed" }`), never a second Stripe subscription.
- PE-CC down for hours: notices pile up, are retried in order per account, and only the newest is needed (PE-CC drops older `version`s).
- A licence event (InziteAudio) after this change behaves exactly as before — the full existing webhook suite stays green unchanged.

---

### Task 1: Registry, tables, plan settings

**Files:**
- Modify: `src/lib/apps/index.ts`, `prisma/schema.prisma`, `CLAUDE.md`
- Create: `src/lib/plans/plans.ts`
- Test: `tests/plans.test.ts`

**Interfaces:**
- Produces: `AppInfo.kind: "licence" | "plan"` (InziteAudio `"licence"`); `apps.pecc = { slug: "pecc", name: "PE-CC", kind: "plan", path: "/pecc", … }` (licence-only fields keep neutral values; `keyPrefix: ""`).
- Produces tables:
  - `PlanApp { app @id, selfServeMaxUsers Int @default(5), trialDays Int @default(0), updatedAt }`
  - `Plan { id, app, tier, name, includedUsers Int, maxUsers Int?, monthlyPence Int?, yearlyPence Int?, extraUserMonthlyPence Int?, extraUserYearlyPence Int?, sortOrder Int, isOnSale Boolean @default(false), @@unique([app, tier]) }`
  - `PlanSubscription { id, app, account, email, stripeCustomerId, stripeSubscriptionId @unique, tier, interval, extraSeats Int @default(0), status, currentPeriodEnd DateTime, pendingTier String?, pendingInterval String?, pendingExtraSeats Int?, pendingFrom DateTime?, lockedAt DateTime?, version Int @default(1), createdAt, updatedAt, @@index([app, account]) }`
  - `PlanNotice { id, app, account, version Int, body String, attempts Int @default(0), nextAttemptAt DateTime, sentAt DateTime?, lastError String?, createdAt, @@index([sentAt, nextAttemptAt]) }`
  - `Payment.planSubscriptionId String?` with relation `onDelete: SetNull`.
- Produces in `src/lib/plans/plans.ts`: `planSettings(app: string): Promise<{ selfServeMaxUsers: number; trialDays: number }>`, `listPlans(app: string): Promise<Plan[]>` (by `sortOrder`), `findPlan(app: string, tier: string): Promise<Plan | null>`, `isSelfService(plan: Plan, settings): boolean`, `priceFor(plan: Plan, interval: "month" | "year"): { basePence: number; extraPence: number | null } | null` (null when that interval is not offered), `liveSubscription(app: string, account: string): Promise<PlanSubscription | null>` (status not `ended`).

- [ ] **Step 1: Write failing tests** `isSelfService`: maxUsers 5 / limit 5 → true; 6 / 5 → false; null → false. `priceFor`: yearly null → null; monthly 2000, extra 500 → `{ basePence: 2000, extraPence: 500 }`; extra null → `extraPence: null`. `liveSubscription` ignores `ended` rows (DB test, `_test` database).
- [ ] **Step 2:** Run `npm test` — the new tests fail.
- [ ] **Step 3:** Add `kind`, the `pecc` entry, the schema, and `src/lib/plans/plans.ts`. Every place that lists sellable apps (`/admin/apps`, sitemap, landing routes, `findApp` callers for licences, `/api/licence/check`) skips `kind: "plan"` — grep `apps)` and `findApp(` and add the guard where a licence is assumed.
- [ ] **Step 4:** `npx prisma generate && npx prisma db push` on the test DB; `npm test`, `npx tsc --noEmit` pass.
- [ ] **Step 5:** CLAUDE.md: a "Plans (web apps)" section: what a plan app is, the four tables, env vars `PLAN_SECRET_<SLUG>`, `PLAN_APP_ORIGIN_<SLUG>`, `PLAN_WEBHOOK_URL_<SLUG>`. Commit.

