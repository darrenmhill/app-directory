> **From the plan header.** Its Global Constraints bind this task. The
> rest is context for the whole plan, not work for this task: your
> requirements are the Task 5 section after the line of dashes.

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
- Reusable (owner, 1 Jan 2027): both the licence model and the plan model serve any future app. Nothing outside the `apps` registry entry and tests names a specific plan app; routes take `[slug]`, env vars are per slug.
- No secret in a commit. Push only to `claude/sweet-curie-r00a06`.

## Review Focus

- A trial Checkout completes with `payment_status: "no_payment_required"`; the subscription must still be created (status `trialing`), and no `Payment` row with 0 pence is shown as income.
- The same `checkout.session.completed` and `invoice.paid` arriving twice, or `customer.subscription.updated` before `checkout.session.completed`: exactly one `PlanSubscription`, the newest state wins, `version` rises once per real change.
- An organisation that already has a live subscription asks for checkout again: refused (`409 { error: "already_subscribed" }`), never a second Stripe subscription.
- PE-CC down for hours: notices pile up, are retried in order per account, and only the newest is needed (PE-CC drops older `version`s).
- A licence event (InziteAudio) after this change behaves exactly as before — the full existing webhook suite stays green unchanged.

---

### Task 5: Change, seats, portal and read endpoints

**Files:**
- Create: `src/lib/plans/change.ts`, routes `src/app/api/apps/[slug]/plan-change/route.ts`, `plan-seats/route.ts`, `plan-portal/route.ts`, `plan/route.ts`, `plans/route.ts`
- Test: `tests/plan-change.test.ts`

**Interfaces:**
- `classify(current: { plan: Plan; interval; extraSeats }, next: { plan: Plan; interval; extraSeats }): { now: Partial<next> | null; atPeriodEnd: Partial<next> | null }` — pure; implements the Global Constraints rules (tier by `sortOrder`, interval, seats independently; each part goes to `now` if it is an upgrade, else `atPeriodEnd`).
- `changePlan(app, account, next, api): Promise<Response>` — 404 no live subscription; 409 `{ error: "ended" }` if ended; limits as in Task 3; same as current with a pending schedule → release it (cancels a pending downgrade); `now` → `updatePlanNow`; `atPeriodEnd` → `schedulePlanChange(…, currentPeriodEnd)`. Answers `202 { accepted: true }`; state reaches PE-CC through the webhook and notice, never in this answer.
- `POST plan-change { account, tier, interval }`, `POST plan-seats { account, extraSeats }` → both through `changePlan`.
- `POST plan-portal { account, returnUrl }` → `200 { url }`.
- `GET plans` (public, no auth, `Cache-Control: public, max-age=300`) → `{ selfServeMaxUsers, trialDays, plans: [{ tier, name, includedUsers, maxUsers, monthlyPence, yearlyPence, extraUserMonthlyPence, extraUserYearlyPence, selfService }] }`, only plans `isOnSale`; prices before VAT.
- `GET plan?account=…` → `200 { state: <signed PlanState body as string>, signature }` or `404 { error: "none" }`; same auth.

- [ ] **Step 1:** Failing tests for `classify` (table: tier up; tier down; month→year; year→month; seats up; seats down; tier up + year→month split), and each route's statuses with the fake.
- [ ] **Step 2–4:** Implement; green.
- [ ] **Step 5:** Commit.

