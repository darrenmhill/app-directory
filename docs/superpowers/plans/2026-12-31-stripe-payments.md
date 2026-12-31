# Stripe Payments and Licence Subscriptions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sell yearly, auto-renewing app licences (InziteAudio first) through Stripe Checkout with Stripe Tax, show the VAT-inclusive price for the visitor's country, and manage payments and subscriptions in the admin panel.

**Architecture:** All Stripe access goes through one adapter (`StripeApi` in `src/lib/payments/stripe.ts`) that turns SDK objects into small "facts" types; everything else depends on that interface, so tests use a fake and need no network. The webhook is the only writer of payment state, and its handlers are idempotent (licence keyed by subscription ID, payment keyed by invoice ID, expiry set to an absolute date). Pages read only the local database plus a 24-hour in-memory VAT quote cache.

**Tech Stack:** Next.js 16 App Router, TypeScript, Prisma 7 / PostgreSQL, `stripe` (Node SDK, latest), `node:test` via `tsx`, nodemailer.

**Spec:** `docs/superpowers/specs/2026-12-31-stripe-payments-design.md`, and for Tasks 9–11 `docs/superpowers/specs/2026-12-31-key-links-design.md` (wins where they differ)

## Global Constraints

- Prices: `pricePence` is the price **before VAT**; Checkout `tax_behavior: "exclusive"`, `automatic_tax: { enabled: true }`, `currency: "gbp"`.
- Product tax code: none in code. The owner sets the account's default product tax code in Stripe Tax settings (avoids a guessed code).
- Pin `apiVersion` to the installed SDK's version constant; read field names from the installed SDK's types, never from memory.
- Stripe calls from page rendering: timeout 3 s, no retries (`maxNetworkRetries: 0`). From admin actions and webhooks: SDK defaults.
- No Stripe script or iframe on this site; CSP in `src/middleware.ts` stays as it is.
- Without `STRIPE_SECRET_KEY`, or with `pricePence === null`, an app is not on sale: buy page keeps today's "not on sale yet" text.
- Licences made by hand (no `stripeSubscriptionId`) behave exactly as today.
- A licence key never appears in any email (owner decision 31 Dec 2026). Emails carry one-time links or the key's last 5 characters only.
- DB tests guard on `DATABASE_URL` ending in `_test` (copy the guard from `tests/licensing.test.ts`).
- Copy (exact): price line `£11.99 a year, including 20% VAT` / `£9.99 a year. No VAT.` / `£9.99 a year. VAT is added at checkout.` / `£9.99 a year. Tax, if any, is shown at checkout.`; under it `The final price depends on your billing address.`; menu label `Price for`; last menu entry `Another country`.
- Commit trailer on every commit: the two lines from the session's attribution reminder.

## Test setup (once per machine)

```bash
P=/tmp/claude-0/s/199036402091/scratchpad/pg
/usr/lib/postgresql/16/bin/initdb -D $P -U postgres --auth=trust >/dev/null
/usr/lib/postgresql/16/bin/pg_ctl -D $P -o "-k $P -p 5433" -l $P/log start
createdb -h $P -p 5433 -U postgres app_test
export DATABASE_URL="postgresql://postgres@localhost:5433/app_test?host=$P"
npx prisma generate && npx prisma db push
npm test   # all existing tests pass before Task 1
```

## Review Focus

1. `checkout.session.completed` and `invoice.paid` for one subscription arrive **at the same time** → exactly one licence, exactly one key email (the losing `issue()` hits the unique `reference`; treat P2002 as "exists"). Test in Task 5.
2. An **older** `invoice.paid` arrives after a newer one → `expiresAt` never moves back (`max(existing, periodEnd)`). Test in Task 5.
3. A renewal `invoice.paid` for a licence already **revoked by a refund** → stays revoked. Test in Task 5.
4. A webhook event for a Stripe object with **no or unknown `metadata.app`** (other products on the same Stripe account) → 200, nothing written. Test in Task 5.
5. **Stripe down or slow** while a buy or landing page renders → page still renders within ~3 s with the "VAT is added at checkout" line, and the failure is cached for 5 min only. Test in Task 3.

---

### Task 1: Stripe adapter, dependency and configuration

**Files:**
- Modify: `package.json` (add `stripe`)
- Create: `src/lib/payments/stripe.ts`
- Create: `tests/fake-stripe.ts` (test helper, no tests in it)
- Test: `tests/stripe-facts.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type Renewal = "active" | "cancelling" | "past_due" | "ended";
  export interface SubscriptionFacts { id: string; customerId: string; app: string | null; email: string; renewal: Renewal; periodEnd: Date }
  export interface InvoiceFacts { id: string; subscriptionId: string | null; paymentIntentId: string | null; chargeId: string | null; email: string; amountPence: number; taxPence: number; country: string; currency: string; kind: "new" | "renewal"; periodEnd: Date }
  export interface ChargeFacts { id: string; paymentIntentId: string | null; amountPence: number; refundedPence: number }
  export interface TaxQuote { taxPence: number; ratePercent: number }
  export interface StripeApi {
    event(raw: string, signature: string): Stripe.Event;           // throws on a bad signature
    subscription(id: string): Promise<SubscriptionFacts>;
    invoice(invoice: Stripe.Invoice): Promise<InvoiceFacts>;       // may fetch payment details
    checkout(params: Stripe.Checkout.SessionCreateParams): Promise<string>; // session URL
    tax(pricePence: number, country: string): Promise<TaxQuote>;   // Tax Calculation API
    refund(paymentIntentId: string): Promise<void>;
    stopRenewal(subscriptionId: string): Promise<void>;            // cancel_at_period_end: true
    cancelNow(subscriptionId: string): Promise<void>;
  }
  export function subscriptionFacts(s: Stripe.Subscription): SubscriptionFacts;
  export function chargeFacts(c: Stripe.Charge): ChargeFacts;
  export function stripeApi(): StripeApi | null;                   // null without STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET
  export function dashboardUrl(kind: "payments" | "subscriptions", id: string): string; // "/test/" segment when key starts sk_test_ or rk_test_
  ```
- `tests/fake-stripe.ts` exports `fakeStripe(overrides?: Partial<StripeApi>): StripeApi & { calls: string[] }` that records each call name and returns fixed facts.

- [ ] **Step 1: `npm install stripe`.** Read `node_modules/stripe/types` for the pinned version: where the period end is (subscription item `current_period_end` in recent versions), how an invoice links to its subscription and payment intent, where invoice tax total and customer country are. Write the field paths down in a comment at the top of `stripe.ts`.
- [ ] **Step 2: Write failing tests** in `tests/stripe-facts.test.ts`, with fixture objects typed `as Stripe.Subscription` / `as Stripe.Charge` built from the fields found in step 1:
  - `subscriptionFacts`: `status: "active"` → `active`; `active` + `cancel_at_period_end: true` → `cancelling`; `past_due`, `unpaid`, `incomplete` → `past_due`; `canceled`, `incomplete_expired` → `ended`; `metadata.app` copied, missing → `null`; `periodEnd` equals the period end × 1000 ms.
  - `chargeFacts`: `amount: 1199, amount_refunded: 1199` → `{ amountPence: 1199, refundedPence: 1199 }`.
  - `dashboardUrl("payments", "pi_1")` with `STRIPE_SECRET_KEY=sk_test_x` → `https://dashboard.stripe.com/test/payments/pi_1`; with `sk_live_x` → no `/test`.
- [ ] **Step 3: Run** `npx tsx --test tests/stripe-facts.test.ts` → FAIL (module missing).
- [ ] **Step 4: Implement `stripe.ts`.** `stripeApi()` builds one `Stripe` client per process (module-level). `invoice()` computes `kind` from `billing_reason === "subscription_create"`. `tax()` calls `tax.calculations.create` with one line item (`amount`, `tax_behavior: "exclusive"`, `reference: "price"`) and `customer_details.address.country`, `address_source: "billing"`; `ratePercent` from the first tax breakdown entry.
- [ ] **Step 5: Run** the test → PASS; `npm run lint` clean.
- [ ] **Step 6: Commit** `package.json package-lock.json src/lib/payments/stripe.ts tests/fake-stripe.ts tests/stripe-facts.test.ts` — "Stripe adapter".

### Task 2: Billing interval and the admin price rule

**Files:**
- Create: `src/lib/payments/interval.ts`
- Modify: `src/app/api/admin/apps/route.ts`, `src/app/admin/apps/page.tsx` (label `Price before VAT`)
- Test: `tests/interval.test.ts`

**Interfaces:**
- Produces: `export function recurringFor(licenceDays: number): { interval: "year" | "day"; interval_count: number } | null`

- [ ] **Step 1: Failing tests:** `recurringFor(365)` → `{ interval: "year", interval_count: 1 }`; `recurringFor(30)` → `{ interval: "day", interval_count: 30 }`; `recurringFor(366)`, `recurringFor(730)`, `recurringFor(0)` → `null`. (Only values Stripe certainly accepts: one year, or 1–365 days. Widen later after a live check.)
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement**; in the apps `PUT`, when `pricePence !== null && recurringFor(licenceDays) === null` answer 400 `{ error: "For an app on sale, a licence must last 1 to 365 days, or exactly a year." }`.
- [ ] **Step 4: Run** → PASS. **Step 5: Commit** — "Licence length must be a Stripe billing interval".

### Task 3: Country choice and VAT quotes

**Files:**
- Create: `src/lib/payments/country.ts`, `src/lib/payments/vat-quote.ts`
- Create: `src/app/apps/inziteaudio/country-price.tsx` (server), `src/app/apps/inziteaudio/country-menu.tsx` (client)
- Modify: `src/app/apps/inziteaudio/landing.tsx` (licence paragraph, `Offer` gets `priceSpecification` with `valueAddedTaxIncluded: false`)
- Test: `tests/country.test.ts`, `tests/vat-quote.test.ts`

**Interfaces:**
- Consumes: `StripeApi.tax` (Task 1).
- Produces:
  ```ts
  export const COUNTRIES: { code: string; name: string }[]; // GB, then the 27 EU members by English name, then { code: "OTHER", name: "Another country" }
  export function pickCountry(p: { query?: string | null; cookie?: string | null; acceptLanguage?: string | null }): string;
  export type Quote = { kind: "vat"; beforePence: number; taxPence: number; ratePercent: number } | { kind: "none" | "unknown" | "other"; beforePence: number };
  export async function quote(app: AppInfo, country: string, api: StripeApi | null, now?: number): Promise<Quote>;
  export function priceLine(q: Quote, days: number): string; // the exact copy in Global Constraints
  ```
- `<CountryPrice app={app} />` reads `searchParams` (passed in), cookie `country`, header `accept-language`; renders `priceLine`, the billing-address line and `<CountryMenu value={code} />`.

- [ ] **Step 1: Failing tests (`country.test.ts`):** query `fr` → `FR` (case-insensitive); query `ZZ` ignored, falls to cookie; cookie `DE` beats `accept-language: fr-FR`; `accept-language: "fr-FR,fr;q=0.9"` → `FR`; `en-US` → `OTHER`; `en` (no region) → `GB`; nothing → `GB`; `COUNTRIES.length === 29`.
- [ ] **Step 2: Failing tests (`vat-quote.test.ts`)** with `fakeStripe`: `tax` → `{ taxPence: 200, ratePercent: 20 }` gives `kind: "vat"`, `priceLine` = `£11.99 a year, including 20% VAT` for `beforePence: 999, days: 365`; `taxPence: 0` → `kind: "none"`; country `OTHER` → `kind: "other"`, no Stripe call; `api === null` → `unknown`; **Review Focus 5:** a `tax` that rejects → `unknown`, second call within 5 min makes no Stripe call, call after 5 min tries again; a success is reused for 24 h then fetched again; two concurrent `quote()` calls for the same key make one Stripe call; a `tax` that never resolves → `unknown` after 3 s (use `now`/fake timers via `mock.timers`).
- [ ] **Step 3: Run both** → FAIL.
- [ ] **Step 4: Implement.** Cache: `Map<string, { at: number; value: Promise<Quote> }>` keyed `${slug}:${pricePence}:${country}`; TTL 24 h for `vat`/`none`, 5 min for `unknown`; the 3 s limit is a `Promise.race` against a timer in `quote()` (independent of the SDK timeout). `pricePence === null` → caller does not render a price.
- [ ] **Step 5: Implement the components.** `CountryMenu`: a `<form method="get">` with `<select name="country">` and a `<noscript><button>Show</button></noscript>`; on change it writes `country=<code>; Max-Age=31536000; Path=/; SameSite=Lax; Secure` and calls `router.refresh()`. Put `<CountryPrice>` in the landing licence paragraph in place of the `price` text.
- [ ] **Step 6: Run** tests → PASS; `npm run build` passes. **Step 7: Commit** — "Prices with VAT for the visitor's country".

### Task 4: Checkout route, buy page and thanks page

**Files:**
- Create: `src/lib/payments/checkout.ts`, `src/app/api/apps/[slug]/checkout/route.ts`, `src/app/apps/inziteaudio/buy/thanks/page.tsx`
- Modify: `src/lib/apps/index.ts` (`pages` gets `"/buy/thanks"`), `src/app/apps/inziteaudio/buy/page.tsx`, `tests/hosts.test.ts`
- Test: `tests/checkout.test.ts`

**Interfaces:**
- Consumes: `recurringFor` (Task 2), `StripeApi.checkout` (Task 1), `CountryPrice` (Task 3).
- Produces: `export function checkoutParams(app: AppInfo, consentAt: Date): Stripe.Checkout.SessionCreateParams` and `export async function startCheckout(request: Request, slug: string, api: StripeApi | null, limit: SlidingLimit): Promise<Response>` (the route calls it with `stripeApi()` and a module-level `new SlidingLimit(10, HOUR)`).

- [ ] **Step 1: Failing tests:**
  - `checkoutParams(inziteaudio with pricePence 999, t)`: `mode === "subscription"`; one line item, `quantity: 1`, `price_data` `{ currency: "gbp", unit_amount: 999, tax_behavior: "exclusive", recurring: { interval: "year", interval_count: 1 } }`; `automatic_tax.enabled === true`; `billing_address_collection === "required"`; `metadata` and `subscription_data.metadata` both `{ app: "inziteaudio", consentAt: t.toISOString() }`; `success_url === appUrl(app) + "/buy/thanks"`, `cancel_url === appUrl(app) + "/buy"`.
  - `startCheckout` (form body `consent=yes`, content type `application/x-www-form-urlencoded`): good request → 303 to the fake's URL; no consent → 303 to `<path>/buy?problem=consent`; unknown slug or `pricePence: null` → 404; `api === null` → 303 `?problem=unavailable`; 11th request from one client key in an hour → 303 `?problem=busy`; body over 2 KB → 413; JSON content type → 415; `checkout` rejects → 303 `?problem=unavailable`.
  - `hosts.test.ts`: rewrite for `/audio/buy/thanks` exists.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** Buy page: when on sale, `<CountryPrice>`, the renewal statement (`Renews every year at this price until you cancel. You can cancel at any time.`), a required checkbox `name="consent" value="yes"` with label `I want InziteAudio now, and I understand I then lose the 14-day right to cancel.`, and a `<form method="post" action="/api/apps/inziteaudio/checkout">` with a `Buy` button; `?problem=` shows one of: `consent` → `Please tick the box to continue.`, `busy` → `Too many tries. Please wait an hour.`, `unavailable` → `Payments aren’t working right now. Please try again later.` Thanks page: `Thank you. Your key is on its way by email.` plus the support link. Add a `Manage your subscription` link to `STRIPE_PORTAL_LOGIN_URL` on the buy page when that variable is set.
- [ ] **Step 4: Run** → PASS; `npm run build`. **Step 5: Commit** — "Buy through Stripe Checkout".

### Task 5: Schema, key email and webhook handlers

**Files:**
- Modify: `prisma/schema.prisma`, `src/lib/mail.ts`, `src/lib/licensing/index.ts` (P2002 on `reference` inside `issue()` → return existing `{ id, key: null }`)
- Create: `src/lib/payments/key-email.ts`, `src/lib/payments/webhook.ts`
- Test: `tests/webhook.test.ts`

**Interfaces:**
- Consumes: Task 1 facts and `StripeApi`; `issue`, `replaceKey` from licensing.
- Produces:
  ```ts
  // schema: Licence + stripeCustomerId String?, stripeSubscriptionId String? @unique, renewal String?, renewsAt DateTime?, keyEmailedAt DateTime?, keyEmailError String @default("")
  // schema: model Payment { id cuid; app; licenceId String? (relation, onDelete SetNull); stripeInvoiceId String @unique; stripePaymentIntentId String?; stripeChargeId String?; email; amountPence Int; taxPence Int; country String; refundedPence Int @default(0); currency; kind String; status String @default("paid"); createdAt DateTime @default(now()); @@index([app, createdAt]) }
  export type SendKey = (to: string, mail: KeyMail) => Promise<void>;
  export interface KeyMail { appName: string; key: string; maxDevices: number; renewsAt: Date | null; portalUrl: string | null; supportUrl: string }
  export function keyEmail(m: KeyMail, address: { from: string; to: string }): Mail.Options;
  export async function deliverKey(licenceId: string, key: string, send: SendKey): Promise<boolean>; // records keyEmailedAt or keyEmailError
  export async function handleEvent(event: Stripe.Event, api: StripeApi, send: SendKey): Promise<void>;
  ```
- `sendEmail(make, to = CONTACT_EMAIL)` — `make` receives `{ from, to }`; contact form unchanged.
- Plan call (differs from spec wording): key-email state is stored on `Licence`, not `Payment`, because the licence can exist before its first payment row; the payments table shows it through the relation.

- [ ] **Step 1: Failing tests** (DB, fake Stripe, `send` recorder). Each uses subscription `sub_1`, app `inziteaudio`, period end `2028-01-01`:
  - `checkout.session.completed` then `invoice.paid` → 1 licence (`reference: "sub_1"`, `expiresAt` 2028-01-01, `renewal: "active"`, `renewsAt` 2028-01-01), 1 payment (`kind: "new"`, `taxPence`, `country` from facts), 1 email to the facts email.
  - Reverse order → same result; same event twice → same result.
  - **Review Focus 1:** both events through `Promise.all` → 1 licence, 1 email.
  - **Review Focus 2:** renewal `invoice.paid` (period end 2029-01-01) then the first `invoice.paid` again → `expiresAt` stays 2029-01-01; 2 payments.
  - **Review Focus 3:** `charge.refunded` full → licence `isRevoked: true`, `renewal: "ended"`, payment `status: "refunded"`, fake recorded `cancelNow`; then renewal `invoice.paid` → still revoked.
  - Partial refund (500 of 1199) → `partly_refunded`, licence not revoked, no `cancelNow`.
  - **Review Focus 4:** subscription with `app: null` or `app: "nothing"` → no licence, no payment, no email, no throw.
  - `send` rejects → licence exists, `keyEmailedAt: null`, `keyEmailError` non-empty, `handleEvent` resolves.
  - `customer.subscription.updated` with `cancel_at_period_end` → `renewal: "cancelling"`; `customer.subscription.deleted` → `ended`; `invoice.payment_failed` → `past_due`; unknown event type → nothing.
  - `keyEmail` text contains the key, `2 Macs`, the renewal date in `en-GB` long form, and the portal URL when given.
- [ ] **Step 2: Run** → FAIL. **Step 3: `npx prisma generate && npx prisma db push`** on the test DB.
- [ ] **Step 4: Implement.** One internal `ensureLicence(sub: SubscriptionFacts, send)` used by both events; after `issue()`, update the Stripe fields and `expiresAt = max(current, periodEnd)` (for a just-created licence, `periodEnd`); call `deliverKey` only when `issue()` returned a key. Payment upsert by `stripeInvoiceId` with an empty `update`. Refund status: `refundedPence >= amountPence` → `refunded`, `> 0` → `partly_refunded`. Errors from `cancelNow` on an already ended subscription are logged, not thrown.
- [ ] **Step 5: Run** → PASS (and `tests/licensing.test.ts` still passes). **Step 6: Commit** — "Stripe webhook makes and renews licences".

### Task 6: Webhook route

**Files:**
- Create: `src/app/api/stripe/webhook/route.ts`
- Test: `tests/webhook-route.test.ts`

**Interfaces:**
- Consumes: `stripeApi()`, `handleEvent`, `sendEmail` + `keyEmail`.
- Produces: `export async function receive(request: Request, api: StripeApi | null, handle: typeof handleEvent): Promise<Response>`; `POST` calls it.

- [ ] **Step 1: Failing tests** using a real `Stripe` instance's `webhooks.generateTestHeaderString({ payload, secret })` inside a test `StripeApi.event`: valid signature → 200 and `handle` called once; bad or missing `Stripe-Signature` → 400, `handle` not called; body over 1 MB → 413; `api === null` → 503; `handle` throws → 500.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** — read the raw body with a byte cap (same counting approach as `readJson`, without JSON parsing or the content-type check). **Step 4: Run** → PASS. **Step 5: Commit** — "Webhook endpoint".

### Task 7: Admin payments

**Files:**
- Create: `src/lib/payments/admin.ts`, `src/app/api/admin/payments/route.ts`, `src/app/api/admin/payments/[id]/route.ts`, `src/app/admin/payments/page.tsx`
- Modify: `src/app/admin/layout.tsx` (nav entry `["/admin/payments", "Payments"]` after Licences)
- Test: `tests/payments-admin.test.ts`

**Interfaces:**
- Consumes: `StripeApi.refund`, `replaceKey`, `deliverKey`, `dashboardUrl`.
- Produces:
  ```ts
  export interface Totals { app: string; period: "month" | "all"; grossPence: number; vatPence: number; netPence: number }
  export function netOf(p: { amountPence: number; taxPence: number; refundedPence: number }): { grossPence: number; vatPence: number; netPence: number };
  export async function listPayments(q: { app?: string; status?: string; page: number }): Promise<{ rows: PaymentRow[]; count: number; totals: Totals[] }>; // 50 per page, newest first; PaymentRow includes licence { id, keyEnd, keyEmailedAt, keyEmailError } and `stripeUrl`
  ```
  `POST /api/admin/payments/[id]` body `{ action: "refund" }` → `api.refund(paymentIntentId)` (no local change; the webhook records it) or `{ action: "send-key" }` → `replaceKey` + `deliverKey`, answers `{ ok, emailed }`.
- `netOf` formula (exact): `gross = amount − refunded`; `net = round(gross × (amount − tax) / amount)`; `vat = gross − net`; `amount === 0` → all zero.

- [ ] **Step 1: Failing tests:** `netOf({1199, 200, 0})` → `{1199, 200, 999}`; `netOf({1199, 200, 1199})` → zeros; totals split by app and month (payments in Dec 2026 and Jan 2027, `now` in Jan 2027); filters by app and status; page 2 skips 50; routes without the admin cookie → 401; refund with no payment intent → 409; `send-key` changes `keyHash` and calls `send`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** lib and routes (`verifyAdmin` first, zod for bodies, as in `api/admin/licences/[id]`). **Step 4: Page** in the style of `src/app/admin/licences/page.tsx`: totals cards, filters, table with the spec's columns, `window.confirm` before Refund (`Refund £11.99 to x@y? The licence stops working.`) and Send key again (`Make a new key for x@y? The old key stops working.`), `Open in Stripe` link with `rel="noopener noreferrer"`.
- [ ] **Step 5: Run** → PASS; `npm run build`. **Step 6: Commit** — "Payments in the admin panel".

### Task 8: Subscription state and actions on licences

**Files:**
- Modify: `src/app/api/admin/licences/[id]/route.ts`, `src/app/admin/licences/page.tsx`
- Test: `tests/licences-admin.test.ts`

**Interfaces:**
- Consumes: `StripeApi.stopRenewal`, `StripeApi.cancelNow`.
- Produces: new actions `{ action: "stop-renewal" }` (Stripe call only; the webhook records the state) and `{ action: "cancel-now" }` (Stripe call, then local `isRevoked: true`, `renewal: "ended"`). Both answer 409 for a licence without `stripeSubscriptionId`; 503 without Stripe.
- Renewal column text: `active` → `Renews <date>`; `cancelling` → `Cancelled, ends <date>`; `past_due` → `Payment failing`; `ended` → `Ended`; `null` → `Manual`.

- [ ] **Step 1: Failing tests** for the two actions (fake Stripe, DB): calls recorded, local state as above, 409 for a manual licence. **Step 2: Run** → FAIL. **Step 3: Implement** route and page (buttons only for Stripe licences, with `window.confirm`; `Cancel now` text: `Cancel now? The licence stops working today and nothing is refunded.`). **Step 4: Run** → PASS. **Step 5: Commit** — "Renewal state and subscription actions on licences".

### Task 9: Key links and reissue (library)

Spec: `docs/superpowers/specs/2026-12-31-key-links-design.md` (wins over the first spec where they differ).

**Files:**
- Modify: `prisma/schema.prisma` (model `KeyLink`, model `LicenceNotice`)
- Create: `src/lib/licensing/key-link.ts`
- Test: `tests/key-link.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // model KeyLink { id cuid; licenceId (relation, onDelete Cascade); purpose String /* "deliver" | "lost" */; tokenHash String @unique; keyCipher String? ; expiresAt DateTime; usedAt DateTime?; createdAt DateTime @default(now()); @@index([licenceId]) }
  // model LicenceNotice { id cuid; licenceId (relation, onDelete Cascade); kind String /* "revoked" | "restored" | "reissued" */; keyEnd String; sentAt DateTime?; error String @default(""); createdAt DateTime @default(now()); @@index([licenceId, createdAt]) }
  export const DELIVER_HOURS = 72, LOST_HOURS = 1;
  export async function makeLink(licenceId: string, purpose: "deliver" | "lost", key?: string, now?: Date): Promise<string>; // returns the raw token; "deliver" requires key (stored encrypted)
  export type LinkView = { state: "ready"; purpose: "deliver" | "lost"; appName: string; keyEnd: string } | { state: "gone" };
  export async function viewLink(token: string, now?: Date): Promise<LinkView>;   // read-only
  export async function spendLink(token: string, now?: Date): Promise<{ key: string; licenceId: string; oldKeyEnd: string | null } | null>; // atomic; null = gone/revoked
  export async function reissue(licenceId: string): Promise<{ key: string; oldKeyEnd: string }>; // replaceKey + delete all activations, in one transaction
  export function sealKey(key: string, linkId: string): string;  export function openKey(sealed: string, linkId: string): string; // AES-256-GCM, KEY_LINK_SECRET
  ```
- `spendLink` for "deliver" returns the decrypted key and sets `keyCipher` to null; for "lost" it calls `reissue` and returns the new key with `oldKeyEnd`. Both set `usedAt`. "gone" = unknown token, used, expired, or licence revoked.

- [ ] **Step 1: Failing tests:** `sealKey`/`openKey` round-trip; `openKey` with another link ID or a changed byte throws; without `KEY_LINK_SECRET` `sealKey` throws `KEY_LINK_SECRET is not set`. DB: deliver link → `viewLink` ready (no change to the row), `spendLink` returns the key once, second `spendLink` null, `keyCipher` null after use; expired (`now` past 72 h) → gone; lost link (1 h) → `spendLink` returns a new key that `check()` accepts, the old key gets `unknown-key`, activations count 0, `oldKeyEnd` = old last 5; revoked licence → gone; two concurrent `spendLink` on one token → exactly one non-null; stored `tokenHash` is not the token.
- [ ] **Step 2: Run** → FAIL. **Step 3:** schema + `npx prisma generate && npx prisma db push` (test DB). **Step 4: Implement.** **Step 5: Run** → PASS; full `npm test`. **Step 6: Commit** — "One-time key links".

### Task 10: Emails carry links, never keys; licence notices

**Files:**
- Modify: `src/lib/payments/key-email.ts`, `src/lib/payments/admin.ts`, `src/app/api/admin/licences/[id]/route.ts`, `src/lib/payments/webhook.ts`, `src/app/admin/licences/page.tsx`, `src/app/admin/payments/page.tsx`, existing tests that assert the key is in the email
- Create: `src/lib/licensing/notices.ts`
- Test: `tests/notices.test.ts` (+ updates to `tests/webhook.test.ts`, `tests/payments-admin.test.ts`)

**Interfaces:**
- Consumes: Task 9 `makeLink`, `reissue`.
- Produces:
  ```ts
  export type Mailer = (to: string, mail: { subject: string; text: string }) => Promise<void>; // SendKey becomes an alias of Mailer
  export const mailer: Mailer;   // replaces mailKey, built on sendEmail(make, to)
  // deliverKey(licenceId, key, send) keeps its signature: makes a "deliver" link and emails the link; the text never contains the key
  export async function notify(licenceId: string, kind: "revoked" | "restored" | "reissued", keyEnd: string, send: Mailer): Promise<boolean>; // logs a LicenceNotice; never throws
  export async function reissueAndSend(licenceId: string, send: Mailer): Promise<boolean>; // reissue + deliverKey(new) + notify("reissued", oldKeyEnd); returns whether the link email went
  ```
- Copy (exact, `<app>` = app name, `ABCDE` = key end): delivery subject `Your <app> licence`, body opens `Your <app> licence is ready. Open this link to see your key. It works once, within 72 hours:` then the link; revoked / restored / reissued texts exactly as in the key-links spec, rule 5. Subjects: `Your <app> key has been stopped`, `Your <app> key works again`, `A new <app> key was made`.
- Wiring: admin Revoke → `notify("revoked")`; Restore → `notify("restored")`; full refund (webhook) and Cancel now → `notify("revoked")` once (only when the licence was not revoked before); payments "Send key again" and licences "New key" → `reissueAndSend` (the licences route no longer returns `key`; the page shows "A new key was made and a link was emailed to <email>." or the failure text). A notice failure never changes the action's answer. Without `KEY_LINK_SECRET` the app is not on sale: `startCheckout` answers 404 and the buy page shows "not on sale yet" (extend the existing on-sale check; add a test in `tests/checkout.test.ts`).

- [ ] **Step 1: Failing tests:** delivery email text contains `/key/` link and **not** the key (assert with the real key string); notice texts exact; `notify` failure → `LicenceNotice` with error, returns false; `reissueAndSend` → old key `unknown-key`, activations 0, one link email, one reissued notice with the old key end; full refund twice → one revoked notice; manual licence revoke → notice sent.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement + update existing tests.** **Step 4: Run** full `npm test`, `npm run build` → PASS. **Step 5: Commit** — "Emails send links, not keys, and notices for key changes".

### Task 11: Key page and lost-key form

**Files:**
- Create: `src/app/apps/inziteaudio/key/[token]/page.tsx`, `src/app/apps/inziteaudio/key/[token]/actions.ts` (Server Action), `src/app/api/apps/[slug]/lost-key/route.ts`, `src/lib/licensing/lost-key.ts`, `src/components/lost-key-form.tsx`
- Modify: `src/lib/apps/index.ts` (`routes()`: rewrite and redirect for `<path>/key/:token` → `/apps/<slug>/key/:token`, both host modes), `src/app/apps/inziteaudio/support/page.tsx`, `src/middleware.ts` only if needed for `Referrer-Policy: no-referrer` on `/key/` pages, `tests/hosts.test.ts`
- Test: `tests/lost-key.test.ts`

**Interfaces:**
- Consumes: `viewLink`, `spendLink`, `makeLink`, `notify`, `mailer`, `readJson`, `SlidingLimit`, `getClientKey`, `passesTurnstile`.
- Produces: `export async function requestLostKey(request: Request, deps: { send: Mailer; perEmail: SlidingLimit; perVisitor: SlidingLimit; turnstileSecret?: string }): Promise<Response>`; the route calls it with module-level `new SlidingLimit(3, HOUR)` ×2 and `mailer`.
- Page copy (exact): ready deliver — heading `Your InziteAudio key`, button `Show my key`; ready lost — heading `Make a new key`, text `Your old key ending in ABCDE will stop working, and your Macs will need the new key.`, button `Make my new key`; shown — the key in a monospace box with a Copy button and `Keep it safe. This page won't show it again.`; gone — `This link has already been used or has expired.` + link `Ask for a new key` → `<path>/support#lost-key`. Lost-key form: label `Email address on the licence`, button `Send me a link`, answer `If a licence uses this address, we have sent it a link.`
- Lost-key email: subject `Your new <app> key link`; body `Someone asked for a new <app> key. If it was you, open the link for your licence within 1 hour. If it was not you, ignore this email; nothing changes.` then one line per licence `<app>, key ending in ABCDE: <link>`.

- [ ] **Step 1: Failing tests:** `requestLostKey`: unknown address → 200 same answer, no email; known → one email with one link per active licence, none for revoked or expired ones; 4th request for one address in an hour → same 200 answer, no email; 4th from one visitor → 429 `Too many requests. Please try again in an hour.`; Turnstile failure → 400 (when a secret is set); non-JSON → 415. `hosts.test.ts`: `/audio/key/abc` rewrites to `/apps/inziteaudio/key/abc`. GET of the page changes nothing (call `viewLink` twice, then `spendLink` still works).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** Page: `export const dynamic = "force-dynamic"`, metadata `robots: { index: false }`, response header `Cache-Control: no-store`; the Server Action returns the key to a client component state, never in the URL. **Step 4: Run** `npm test`, `npm run build` → PASS. **Step 5: Commit** — "Key page and lost-key requests".

### Task 12: Support link, documentation and final check

**Files:**
- Modify: `src/app/apps/inziteaudio/support/page.tsx` (help entry `How do I stop my subscription or change my card?` → portal link when `STRIPE_PORTAL_LOGIN_URL` is set), `CLAUDE.md` (Payments section: flow, webhook events, key links and lost-key flow, `KEY_LINK_SECRET` (make with `openssl rand -base64 32`), the webhook endpoint's API version (`Stripe.API_VERSION` of the installed SDK), env vars `STRIPE_SECRET_KEY` (a restricted key, permissions as in the spec), `STRIPE_WEBHOOK_SECRET`, `STRIPE_PORTAL_LOGIN_URL`, owner dashboard tasks from the spec incl. default tax code)

- [ ] **Step 1:** Edit both files. **Step 2: Run** `npm test`, `npm run lint`, `npm run build` → all pass; paste the summary lines in the task report. **Step 3: Commit** — "Payments documentation". **Step 4:** Push the branch.

Live test-mode checks (owner, on Railway, after deploy): one purchase, one renewal with a Stripe test clock, one cancellation in the portal, one refund from `/admin/payments`, and the price line for GB, FR and "Another country".
