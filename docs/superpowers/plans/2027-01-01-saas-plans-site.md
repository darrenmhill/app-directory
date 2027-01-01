# SaaS plans — site (billing) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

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

### Task 2: Stripe access for plans

**Files:**
- Modify: `src/lib/payments/stripe.ts`, `tests/fake-stripe.ts`
- Test: `tests/stripe-facts.test.ts`

**Interfaces:**
- Produces `PlanSubscriptionFacts { id; customerId; app: string | null; kind: string | null; account: string | null; email; status: "trialing" | "active" | "cancelling" | "past_due" | "ended"; tier: string | null; interval: "month" | "year" | null; extraSeats: number; periodEnd: Date; scheduleId: string | null }` from `planSubscriptionFacts(s: Stripe.Subscription)`: tier from `metadata.tier`; interval from the base item's `price.recurring.interval`; extraSeats = quantity of the item whose `price.metadata.role === "extra"` (0 if none); status like `renewalOf` plus `trialing`.
- Adds to `StripeApi`:
  - `planSubscription(id: string): Promise<PlanSubscriptionFacts>`
  - `updatePlanNow(id: string, items: PlanItems, metadata: Record<string, string>): Promise<void>` — `subscriptions.update` with `items` (replace both items' `price_data`), `proration_behavior: "always_invoice"`, `payment_behavior: "error_if_incomplete"`.
  - `schedulePlanChange(id: string, items: PlanItems, metadata, from: Date): Promise<void>` — create a schedule `from_subscription` if `scheduleId` is null, then set phases `[current until period end, next with items]`.
  - `releasePlanSchedule(scheduleId: string): Promise<void>` — cancels a pending change.
  - `portal(customerId: string, returnUrl: string): Promise<string>` — billing portal session URL.
- `PlanItems = { base: Stripe price_data for the plan; extra?: { price_data; quantity } }`; the extra item's `price_data.product_data.metadata.role = "extra"` and the same on the price via `metadata` is not possible inline — so mark the item by `metadata: { role: "extra" }` on the subscription item, and read that in `planSubscriptionFacts`.

- [ ] **Step 1:** Failing tests for `planSubscriptionFacts`: trialing; cancel_at_period_end → cancelling; extra item quantity 2 → 2; no extra item → 0; missing metadata → nulls.
- [ ] **Step 2–4:** Implement; extend `fake-stripe.ts` to record `updatePlanNow`, `schedulePlanChange`, `releasePlanSchedule`, `portal` calls; tests pass.
- [ ] **Step 5:** CLAUDE.md Stripe checklist: restricted key gets Subscription Schedules (write) and Customer Portal sessions (write). Commit.

### Task 3: Plan API authentication and checkout

**Files:**
- Create: `src/lib/plans/api-auth.ts`, `src/lib/plans/checkout.ts`, `src/app/api/apps/[slug]/plan-checkout/route.ts`
- Modify: `src/lib/payments/checkout.ts` (licence sessions get `metadata.kind: "licence"` and `subscription_data.metadata.kind`)
- Test: `tests/plan-checkout.test.ts`, `tests/checkout.test.ts`

**Interfaces:**
- Produces `planRequest(request: Request, slug: string, limit: SlidingLimit): Promise<{ app: AppInfo; body: unknown } | Response>` — kind check (404 for non-plan apps), env secret (503), bearer (401), rate limit (429), `readJson` (400/413).
- Produces `planCheckoutParams(app, plan, settings, input: { account; email; interval; extraSeats; returnUrl }, consentAt: Date): Stripe.Checkout.SessionCreateParams` — `mode: "subscription"`, `automatic_tax`, `customer_email`, `billing_address_collection: "required"`, `line_items`: base (quantity 1) + extra (quantity `extraSeats`, only if > 0), `subscription_data: { metadata: { app, kind: "plan", account, tier }, trial_period_days: settings.trialDays || undefined }`, `metadata` same, `consent_collection`/custom text as the licence session (same wording), `success_url`/`cancel_url` = `returnUrl` with `?billing=done` / `?billing=cancelled`, `client_reference_id: account`.
- Route `POST /api/apps/[slug]/plan-checkout` body `{ account: string (1–64, [A-Za-z0-9_-]), email, tier, interval: "month"|"year", extraSeats?: int ≥ 0, returnUrl }` → `200 { url }`; `400 { error: "bad_request" | "bad_return_url" }`; `404 { error: "no_such_plan" }` (not on sale or interval not offered); `403 { error: "contact_us" }` (not self-service, or seats above limits); `409 { error: "already_subscribed" }`; `503 { error: "not_on_sale" }` (no Stripe or no plan secret).

- [ ] **Step 1:** Failing tests: each status above; params snapshot (metadata kind plan, trial days when set and absent when 0, no extra item when 0, tax on); wrong bearer with a right-length string → 401; licence params now carry `kind: "licence"`.
- [ ] **Step 2–4:** Implement; `npm test` green (existing checkout tests updated only for the added metadata).
- [ ] **Step 5:** Commit.

### Task 4: Webhook routing and plan state

**Files:**
- Create: `src/lib/plans/webhook.ts`, `src/lib/plans/state.ts`
- Modify: `src/lib/payments/webhook.ts`
- Test: `tests/plan-webhook.test.ts`, `tests/webhook.test.ts` (unchanged, must stay green)

**Interfaces:**
- Produces `planState(sub: PlanSubscription, plan: Plan | null, pendingPlan: Plan | null): PlanState` where `PlanState = { app; account; tier; interval; seats; status; currentPeriodEnd: number (seconds); pendingTier: string | null; pendingInterval; pendingSeats: number | null; pendingFrom: number | null; version; issued: number }`.
- Produces `recordPlan(facts: PlanSubscriptionFacts, email: string, tx): Promise<void>` — upsert by `stripeSubscriptionId`; if any field of the stored row differs, write it, `version: { increment: 1 }`, and in the same transaction create a `PlanNotice` with the signed body for the new state (`nextAttemptAt: now`). No change → nothing written.
- `handleEvent` in `src/lib/payments/webhook.ts`: before the licence handlers, resolve `kind` (session/subscription metadata; invoice → its subscription's facts; charge → its invoice's subscription). `kind === "plan"` → `handlePlanEvent(event, api)`; else the existing code, unchanged.
- `handlePlanEvent`:
  - `checkout.session.completed` with `payment_status` `"paid"` or `"no_payment_required"` → `recordPlan(await api.planSubscription(id))`.
  - `customer.subscription.updated` / `.deleted`, `invoice.payment_failed` → `recordPlan` from fresh facts (deleted → status `ended`).
  - `invoice.paid` → `recordPlan`, then `Payment` row (`planSubscriptionId`, kind `new`/`renewal`) only when `amountPence > 0`.
  - `charge.refunded` → updates the `Payment` row as today; a full refund does **not** cancel the plan (owner may cancel in admin).
  - Pending fields: read from the schedule's next phase when `scheduleId` is set; cleared when no schedule.

- [ ] **Step 1:** Failing tests (fake Stripe): trial checkout → one row, `trialing`, one notice; same event twice → one row, one notice; `updated` before `completed` → one row; seat increase → version +1, notice with `seats` new; `invoice.paid` 0 pence → no Payment; `deleted` → `ended`, notice; a licence-kind event still makes a licence (existing suite).
- [ ] **Step 2–4:** Implement; whole suite green.
- [ ] **Step 5:** Commit.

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

### Task 6: Outbox sender

**Files:**
- Create: `src/lib/plans/outbox.ts`, `src/instrumentation.ts` (or extend if present)
- Test: `tests/plan-outbox.test.ts`

**Interfaces:**
- `sendDue(now: Date, post: (url: string, body: string, signature: string) => Promise<number>): Promise<{ sent: number; failed: number }>` — takes up to 50 rows `sentAt IS NULL AND nextAttemptAt <= now` with `FOR UPDATE SKIP LOCKED`; for each account sends only its highest `version` and marks its older unsent rows sent (superseded); 2xx → `sentAt`; else `attempts+1`, `nextAttemptAt = now + min(60s·2^attempts, 1h)`, `lastError`; a row older than 3 days is left unsent and flagged `lastError: "gave up"`.
- A timer started from `instrumentation.ts` (Node runtime only) calls `sendDue` every 30 s; `fetch` with a 10 s timeout, `redirect: "error"`.

- [ ] **Step 1:** Failing tests: success; 500 then retry time doubles; cap 1 h; two versions for one account → one POST with the newer; give-up after 3 days; two concurrent `sendDue` calls never send a row twice.
- [ ] **Step 2–4:** Implement; green.
- [ ] **Step 5:** Commit.

### Task 7: Admin

**Files:**
- Create: `src/app/admin/apps/[slug]/plans/page.tsx` (+ server actions), `src/app/admin/subscriptions/page.tsx`
- Modify: `src/app/admin/apps/page.tsx` (link for plan apps), `src/app/admin/payments/page.tsx` (plan payments, app filter), admin nav, `src/lib/payments/admin.ts`
- Test: `tests/plans-admin.test.ts`

**Interfaces:**
- Plans page: per app `selfServeMaxUsers`, `trialDays`; per plan every `Plan` field; validation: integers ≥ 0, `includedUsers ≥ 1`, `maxUsers` null or ≥ `includedUsers`, at least one price when `isOnSale`, tier slug `^[a-z0-9-]{1,32}$`. Changing a price affects new subscriptions only (page says so).
- Subscriptions page: app, account, email, tier, interval, seats, status, renews, pending change, link (`dashboardUrl("subscriptions", id)`), unsent notices count; actions Cancel at period end (`stopRenewal`), Cancel now (`cancelNow`), Send state again (new notice with the current `version`).

- [ ] **Step 1:** Failing tests for the validation function and the actions (fake Stripe).
- [ ] **Step 2–4:** Implement; `npm run build` passes.
- [ ] **Step 5:** CLAUDE.md Key Routes table: both pages. Commit.

### Task 8: Terms and privacy pages (unpublished until on sale)

**Files:**
- Create: `src/components/plan-legal/{terms,privacy}.tsx` (shared, filled from `AppInfo`, `Plan`, `PlanApp`), served for every `kind: "plan"` app at `<app path>/terms` and `<app path>/privacy` through one dynamic route (e.g. `src/app/plans/[slug]/{terms,privacy}/page.tsx` plus rewrites from the app's `path`); nothing names a specific app
- Modify: `src/app/sitemap.ts` (listed only when a PE-CC plan `isOnSale`)
- Test: `tests/legal.test.ts`

**Interfaces:**
- Both pages answer 404 until at least one PE-CC plan `isOnSale` (so they go live with the first sale, per the spec).
- Terms text covers every clause in the spec's Terms list, written in the InziteAudio terms' style, prices read from `Plan` and `PlanApp` (included users, extra-user price, trial days, 90-day deletion, 30/7-day emails). Privacy names Stripe as payment processor and the 90-day deletion after a lock.

- [ ] **Step 1:** Failing tests: 404 with no plan on sale; 200 with one; terms contain "90 days", "pro rata", "at the end of the paid period", the trial sentence only when `trialDays > 0`; privacy contains "Stripe".
- [ ] **Step 2–4:** Implement; green.
- [ ] **Step 5:** Commit.

### Task 9: General Inzite terms and privacy, app-specific parts

Owner (1 Jan 2027): "There should be general terms and privacy agreements for Inzite and also app specific ones."

**Files:**
- Create: `src/app/terms/page.tsx`, `src/app/privacy/page.tsx` (general, for every app and the site)
- Modify: `src/app/apps/inziteaudio/terms/page.tsx`, `src/app/apps/inziteaudio/privacy/page.tsx`, the shared plan-app pages from Task 8, `src/app/sitemap.ts`, site footer, CLAUDE.md
- Test: `tests/legal.test.ts`

**Interfaces / content:**
- General terms: who we are (the company sentence already on the InziteAudio terms, moved verbatim: name, England and Wales, number 09266996, address), how to contact us, consumer rights and the limits of liability, changes, law (England and Wales; consumers keep their local protection) — moved from the InziteAudio terms, not rewritten. States that each app's own terms add to these and win where they differ.
- General privacy: who is responsible (the company), the website and contact form, payments (Stripe as payment processor; Stripe Tax for VAT), emails, who else sees it (Railway, Cloudflare, the email provider, Stripe), the legal bases, rights, the ICO, changes — moved from the InziteAudio privacy page where the text is general.
- App pages keep only what belongs to that app (InziteAudio: what the app sends, licences, trial record, key links, the country cookie, renewal and price; plan apps: plans, seats, pro rata, lock and 90-day deletion). Each app page opens with one line linking the general page ("These terms add to Inzite's general terms.").
- Every sentence removed from an app page exists in the general page, word for word or with only "InziteAudio" made general. The review compares them.
- Texts remain drafts for the owner's lawyer; each page shows its date.

- [ ] Step 1: failing tests — `/terms` and `/privacy` answer 200 and contain the company number; each app page links the general page; the general privacy names Stripe; the InziteAudio pages no longer contain the moved sections.
- [ ] Step 2–4: implement; `npm test`, `npm run build` green.
- [ ] Step 5: CLAUDE.md: where the general and the app legal pages are and which text goes where. Commit.
