> **From the plan header.** Its Global Constraints bind this task. The
> rest is context for the whole plan, not work for this task: your
> requirements are the Task 9 section after the line of dashes.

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
