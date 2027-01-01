# Stripe payments and licence subscriptions — design

Date: 31 Dec 2026. Status: approved in conversation (renewal model and admin scope); this document waits for final approval.

## Intent

Start sales of app licences through Stripe. InziteAudio is the first app. The same code must sell any app in `src/lib/apps` without Stripe-specific code per app. The admin must be able to see and manage payments in the admin panel.

## Goals

- A customer buys an InziteAudio licence on `/audio/buy` through Stripe-hosted Checkout and gets the key by email.
- The licence is a yearly Stripe subscription. Renewal is **on by default**. The customer can turn it off in the Stripe Customer Portal.
- The licence expiry follows the period Stripe has charged for: expiry = period end + 2 days; `renewsAt` is the exact period end. The margin covers the hour or so between a renewal's period starting and Stripe charging it.
- `/admin/payments` lists all payments for all apps, with refund, "send key again" and a link to Stripe.
- `/admin/licences` shows the renewal state of each licence and can turn renewal off or cancel the subscription.
- A new app goes on sale with: an entry in `src/lib/apps`, a buy page, and a price at `/admin/apps`.

## Non-goals

- Partial refunds from the admin panel (use the Stripe dashboard; the result is recorded).
- Coupons, trials inside Stripe (the app's own trial stays as it is), one-off payments, upgrades between plans.
- Disputes: when the bank takes the money back (`charge.dispute.funds_withdrawn`) the licence is revoked and its billing ends. The admin can restore it.
- Customer accounts or passwords on this site.
- VAT reverse charge for business buyers (tax ID collection): off. One Checkout setting turns it on later.

## Anti-goals (a failure, even if it works)

- Card data touches this server, or the CSP must be relaxed for Stripe scripts.
- A licence key is lost because an email failed and nothing records it.
- A webhook delivered twice, or out of order, makes two licences or extends a licence twice.
- Existing licences made by hand in the admin panel change behaviour.
- The admin page is slow or fails when Stripe is slow or down.

## Constraints

- Next.js 16 App Router, Prisma 7 on PostgreSQL, Railway. Tables change through `migrate.sh` (`prisma db push`) on deploy.
- `issue()` makes the key once and stores only a hash. The plain key exists only in the process that called `issue()`.
- `sendEmail` (`src/lib/mail.ts`) sends only to `CONTACT_EMAIL` now; it must be able to send to a customer.
- `src/middleware.ts` refuses POSTs to `/api/*` with a foreign `Origin`. Stripe webhooks send no `Origin`, so they pass. Same-site form POSTs pass.
- This development container cannot reach `api.stripe.com`. Automated tests use locally signed webhook payloads and a mocked Stripe client. A live check in Stripe test mode is done on Railway.
- `npm test` only runs against a database whose name ends in `_test`.

## Approaches considered

1. **One payment per year, manual renewal** (`mode: payment`). Simplest; fewest failure states; fewer renewals. Not chosen.
2. **Stripe subscription, renewal on by default** (`mode: subscription`). Automatic renewals; the Customer Portal does cancellation, cards and invoices; Stripe sends reminder emails; more webhook events. **Chosen by the owner.**
3. **Stripe Elements on this site** (own payment form). More control of the look, but card scripts on this site, a wider CSP and more PCI scope. Rejected against the anti-goals.

## Design

### Flow for a customer

1. `/audio/buy` shows price, term, number of Macs, and states: the subscription renews every year at that price until cancelled, and can be cancelled at any time. A required checkbox records consent to the start of the digital content and the loss of the 14-day cancellation right.
2. The "Buy" button is a plain HTML form POST to `POST /api/apps/[slug]/checkout`. No client JavaScript is needed. The route answers `303` to the Checkout Session URL.
3. Stripe Checkout collects email and card.
4. Stripe returns the customer to `<path>/buy/thanks`. That page states that the key is on its way by email, and gives the support link. It does not show the key and makes no Stripe call.
5. The webhook makes the licence and emails the key.
6. Each year Stripe charges again; the webhook moves the licence expiry to the new period end plus 2 days. Stripe's own "upcoming renewal" reminder emails are switched on in the Stripe dashboard.
7. The buy and support pages link to the Stripe Customer Portal login link (no-code portal; the customer signs in with a one-time code to their email). There the customer turns renewal off, changes the card, or gets invoices.

### Price text

Owner decision 31 Dec 2026: show the full price for the visitor's country, and let the visitor change the country. (This replaces the earlier "From £9.99" text.)

- Where: the buy page and the landing page (licence paragraph). Both show, for example, "£11.99 a year, including 20% UK VAT", or "£9.99 a year. No VAT." for a country with no VAT, and a "Price for: [country ▾]" menu next to it, with the line "The final price depends on your billing address."
- VAT figure: Stripe Tax Calculation API with the price before VAT and the country, so the shown total agrees with Checkout. Results are kept in server memory for 24 hours per (app, price, country). If Stripe cannot be reached, or the calculation fails for a country: the price before VAT with "VAT is added at checkout". The buy button works in all cases.
- Countries in the menu: United Kingdom, the 27 EU countries, and "Another country" (no VAT calculation; price before VAT with "Tax, if any, is shown at checkout").
- Country order: (1) `?country=XX` in the address, (2) the `country` cookie (preference only, 1 year, `SameSite=Lax`, set by the menu), (3) the region in `Accept-Language` (e.g. `fr-FR` → FR), (4) GB. An IP-based step (Cloudflare `CF-IPCountry`) can go between 2 and 3 later; `apps.inzite.com` is not behind the Cloudflare proxy now (Railway DNS check, 31 Dec 2026), so it is not built.
- The menu works with JavaScript (sets the cookie, refreshes) and without it (a GET form with `?country=`).
- Search-engine data (`landing.tsx`, `Offer`) keeps the price before VAT, with `valueAddedTaxIncluded: false`.
- `/admin/apps`: the price field is labelled "Price before VAT".

### Checkout session (`src/lib/payments/checkout.ts`)

- Refuses an unknown app, or an app whose `pricePence` is null (not on sale): 404.
- Refuses a missing consent checkbox: 400.
- Rate-limited per visitor with the existing sliding limit (same model as the contact form).
- Builds the price from `withTerms(app)` for each session: `currency: gbp`, `unit_amount: pricePence`, `recurring` from `licenceDays` (365 × n → `year`, interval_count n; otherwise `day`). Existing subscribers keep the price they agreed to.
- `metadata` on the session **and** on `subscription_data.metadata`: `app`, `consentAt` (ISO time). Subscription metadata is what later events read.
- VAT (Inzite Ltd is VAT registered; owner decision 31 Dec 2026): `automatic_tax: { enabled: true }`, price `tax_behavior: exclusive` (`pricePence` is the price before VAT; owner decision 31 Dec 2026), a product tax code for electronically supplied software. Stripe Tax finds the buyer's location from the address Checkout collects and calculates UK VAT or the EU country's VAT (OSS). The subscription keeps automatic tax, so renewal invoices are taxed again at that time's rate.
- `success_url` = `<site><path>/buy/thanks`, `cancel_url` = `<site><path>/buy`.

### Webhook (`POST /api/stripe/webhook`, `src/lib/payments/webhook.ts`)

- Reads the raw body (`request.text()`), checks `Stripe-Signature` with `STRIPE_WEBHOOK_SECRET`. Bad signature: 400. Body cap 1 MB.
- Events:
  - `checkout.session.completed` and `invoice.paid` both call one idempotent function, `ensureLicence(subscription)`: `issue({ reference: subscriptionId, ... })`. Whichever event comes first makes the licence; the other finds it. Only the call that receives a non-null key sends the key email. This makes the order of events not matter.
  - `invoice.paid`: upsert a `Payment` row by invoice ID (`kind` = `new` when `billing_reason` is `subscription_create`, else `renewal`); set the licence `expiresAt` to the paid period end plus `RENEWAL_MARGIN_DAYS` (2) (absolute value, not "add 365 days", so a repeated event changes nothing); set `renewsAt` to the exact period end. If the charge already shows a refund, apply `charge.refunded` to the new row, as that event may have come first and found nothing.
  - `invoice.payment_failed`: set the licence renewal state `past_due`. The licence runs to its expiry (paid end + 2 days). No grace period beyond that.
  - `customer.subscription.updated` / `customer.subscription.deleted`: set renewal state (`active`, `cancelling` when `cancel_at_period_end`, `past_due`, `ended`).
  - `charge.refunded`: update `refundedPence` and status on the `Payment`. On a full refund: revoke the licence and cancel the subscription now.
- Answers 200 once the database work is done, also when the key email fails (the failure is recorded; a retry by Stripe could not resend the key, because `issue()` returns no key the second time). Answers 500 only when the database work fails, so that Stripe retries.
- Unknown event types: 200, nothing done.

### Key email

- `sendEmail` gets a `to` parameter (default `CONTACT_EMAIL`, so the contact form stays the same).
- Message: app name, key, how to enter it, number of Macs, renewal date, link to the Customer Portal and support.
- Result goes on the `Payment` row: `keyEmailedAt` or `keyEmailError`.

### Data (`prisma/schema.prisma`)

`Licence`, new optional fields (null for licences made by hand, which keep working as now):
- `stripeCustomerId String?`
- `stripeSubscriptionId String? @unique`
- `renewal String?` — `active` | `cancelling` | `past_due` | `ended`
- `renewsAt DateTime?`

New `Payment`:
- `id` (cuid), `app`, `licenceId` (optional relation), `stripeInvoiceId @unique`, `stripePaymentIntentId?`, `stripeChargeId?`, `email`, `amountPence` (gross, with VAT), `taxPence`, `country` (buyer's tax country), `refundedPence` (default 0), `currency`, `kind` (`new` | `renewal`), `status` (`paid` | `partly_refunded` | `refunded`), `keyEmailedAt?`, `keyEmailError` (default ""), `createdAt`.
- Index on `(app, createdAt)`.

The webhook is the only writer of payment status. Stripe stays the source of truth; the table is a local copy so the admin page needs no Stripe call to list.

### Admin

- Navigation: new "Payments" entry.
- `/admin/payments`: totals per app (this month, all time): gross, VAT, net of VAT and refunds; table newest first, filter by app and status, 50 rows per page. Columns: date, app, email, amount, VAT, country, kind, status, licence (link), key email. The VAT return comes from Stripe Tax reports, not from this page.
  - **Refund (full)** → Stripe Refunds API. The row and licence change when `charge.refunded` arrives, the same path as a refund made in the Stripe dashboard.
  - **Send key again** → `replaceKey()` + key email; the old key stops working. Confirmation text says so.
  - **Open in Stripe** → dashboard link (test-mode path when the secret key is a test key).
- `/admin/licences`: a renewal column (renews on <date> / cancelled, ends <date> / payment failing / ended / manual). Actions for Stripe licences: **Turn off renewal** (`cancel_at_period_end`), **Cancel now** (cancel subscription, revoke licence, no refund).
- `/admin/apps`: for an app with a price, `licenceDays` must map to a Stripe interval; otherwise the save is refused with a clear message.

### Configuration

| Variable | Purpose |
|---|---|
| `STRIPE_SECRET_KEY` | Recommended: a Stripe **restricted key** with write on Checkout Sessions, Subscriptions, Refunds, Tax Calculations; read on Invoices (which covers invoice payments), PaymentIntents, Customers, Charges. Without Tax Calculations the price lines fall back to "VAT is added at checkout"; without PaymentIntents or Charges `invoice.paid` answers 500, so no `Payment` row is recorded and a renewal does not move the expiry. Check in test mode |
| `STRIPE_WEBHOOK_SECRET` | Signs webhook deliveries |
| `STRIPE_PORTAL_LOGIN_URL` | No-code Customer Portal login link from the Stripe dashboard |

Without `STRIPE_SECRET_KEY`, the buy page shows "not on sale yet" as now.

Owner tasks in the Stripe dashboard: make the webhook endpoint for the events above, switch on the Customer Portal (cancel at period end, card update, invoices), switch on upcoming-renewal emails, turn on Smart Retries. For VAT: activate Stripe Tax, set the head-office address, add the UK VAT registration (and the EU OSS registration if Inzite has one), and add the VAT number to invoices.

### Tests

- Unit: price → `recurring` mapping; webhook signature check (signed with `stripe.webhooks.generateTestHeaderString`); each event handler against the `_test` database with a mocked Stripe client: first event makes one licence, repeated and reversed events make no second licence and no second extension, email failure recorded, full refund revokes.
- Manual on Railway in Stripe test mode: one purchase, one renewal (Stripe test clock), one cancellation in the portal, one refund from the admin page.

## Calls made in this document by the designer (owner to check)

- Licence reference is the subscription ID (one licence per subscription for its whole life).
- No grace period after a failed renewal.
- "Cancel now" gives no automatic refund.
- Thanks page does not show the key.
- Prices are before VAT (`tax_behavior: exclusive`), owner decision: net income per sale is the same everywhere; the buyer's total changes with their VAT rate. The pages show the total for the visitor's country (see "Price text"); Checkout charges by billing address.
- Stripe charges for Tax Calculation API calls may apply; the 24-hour cache keeps them few. Owner to check current Stripe Tax pricing.
- No VAT reverse charge for business buyers.
- Builder to confirm against current Stripe documentation: the maximum recurring interval, where the current period end is in the pinned API version (subscription item vs subscription), the event payload fields used, the product tax code, which address fields Checkout must collect for Stripe Tax, and the restricted-key permissions that automatic tax needs.

## Left to the builder

File layout under `src/lib/payments`, the pinned Stripe API version, email wording, table styling consistent with the existing admin pages.

## Legal note (not code)

UK consumer law for digital content and subscriptions (Consumer Contracts Regulations 2013; DMCC Act 2024 subscription rules, start date not confirmed here) and EU OSS VAT apply to the owner. Stripe Tax calculates and collects VAT; it does not file returns unless a filing service is added. The page text above is a minimum, not legal advice.
