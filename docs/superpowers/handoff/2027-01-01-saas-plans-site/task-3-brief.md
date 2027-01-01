> **From the plan header.** Its Global Constraints bind this task. The
> rest is context for the whole plan, not work for this task: your
> requirements are the Task 3 section after the line of dashes.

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

