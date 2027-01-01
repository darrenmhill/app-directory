# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

App Directory is a personal portfolio website that auto-fetches GitHub repos from `darrenmhill` and displays them as project cards. It includes a password-protected admin panel for managing project metadata, screenshots, production URLs, and visibility.

## Tech Stack

- **Next.js 16** (App Router, TypeScript, Tailwind CSS v4)
- **Prisma 7** with PostgreSQL (via `@prisma/adapter-pg`)
- **Railway** deployment with `standalone` output

## Commands

```bash
npm run dev          # Start dev server (http://localhost:3000)
npm run build        # Production build
npm run lint         # ESLint
npm test             # Tests (src/lib/__tests__ and tests/; many need a test database)
npx prisma generate  # Regenerate Prisma client after schema changes
npx prisma db push   # Push schema changes to database
```

## Architecture

### Data Flow
- GitHub API → `src/lib/github.ts` (fetch + 5min cache) → `src/lib/github-sync.ts` (upsert to DB)
- Sync runs on-demand (admin button) or auto if stale (>1 hour) on public page load
- New private repos start hidden (`isExcluded`) until shown in the admin panel
- Sync only updates GitHub-sourced fields (`stars`, `language`, `githubUrl`), never overwrites admin-edited fields

### Auth
- Simple password auth via `ADMIN_PASSWORD` env var
- HMAC-signed HttpOnly cookie (`admin_session`), valid for 24 hours and ended by logging out (`src/lib/session-token.ts`)
- Failed logins lock the address for 1 minute, doubling up to 30 (`src/lib/login-rate-limit.ts`)
- `src/middleware.ts` protects `/admin/*` and `/api/admin/*` routes
- Full cookie verification in `src/lib/auth.ts`

### Screenshots
- Stored as binary (`Bytes`) in PostgreSQL to survive Railway's ephemeral filesystem
- Served via `/api/screenshots/[id]` with cache headers
- Source order (`src/lib/screenshot-source.ts`): Screenshot URL, then the admin's own image (`screenshotManual`), then the production URL. Automatic capture never replaces the admin's image, and uploads are refused (409) while a Screenshot URL is set
- The edit page (`src/components/screenshot-input.tsx`) takes a pasted, dropped or chosen image and saves it immediately
- Upload limit: 5MB, PNG/JPEG/WebP only. The browser re-encodes bigger images and other formats as JPEG first

### Contact form
- `/contact` posts to `/api/contact`, which emails `CONTACT_EMAIL` through SMTP. The visitor's address goes in Reply-To, because the mail server's domains reject mail with a forged From
- Each message is saved (`ContactMessage`) before it is emailed, and listed at `/admin/messages`, where it can be deleted. The visitor only sees an error if both fail
- Limits per hour: 5 messages per visitor, 30 emails in total (after that messages are only saved) and 100 messages in total, plus a hidden field that catches bots. An IPv6 /64 network counts as one visitor (`src/lib/client-ip.ts`)
- Cloudflare Turnstile checks each sender is a person when its two keys are set (`src/lib/turnstile.ts`). If Cloudflare can't be reached, messages are refused rather than let through unchecked
- Public endpoints that take JSON read it with `readJson`, which caps the size. `src/middleware.ts` refuses changes sent from other websites

### Key Routes
| Route | Purpose |
|-------|---------|
| `/` | Public project grid (server component) |
| `/contact` | Contact form |
| `/terms`, `/privacy` | General terms and privacy policy, for the site and every app |
| `/admin` | Project management table |
| `/admin/messages` | Messages from the contact form |
| `/admin/projects/[id]` | Edit project details + add a screenshot |
| `/admin/apps/<slug>/plans` | A plan app's plans, prices, trial and self-service limit |
| `/admin/subscriptions` | Plan subscriptions: cancel, send the state again, open in Stripe |
| `<plan app path>/terms`, `/privacy` | A plan app's terms and privacy policy, from its first sale |
| `/api/admin/sync` | Trigger GitHub repo sync |

### App marketing sites
- Static sites for individual apps live in `public/<app>/` (e.g. `public/countsharp/`: home page, support, privacy policy)
- Clean URLs (`/countsharp`, `/countsharp/privacy`, `/countsharp/support`) are rewrites in `next.config.ts`, and the pages are in `src/app/sitemap.ts`
- Pages link with absolute paths (`/countsharp/...`), because Next.js redirects `/countsharp/` to `/countsharp` and relative links would then resolve from `/`
- The App Store listings use these URLs, so keep them stable
- Translations: `es` (Spain), `es-mx`, `fr`, `de`, `it`, `pt-br`, `ja` at `/countsharp/<lang>`, `/countsharp/<lang>/support` and `/countsharp/<lang>/privacy`; English stays at the URLs above. Files are `public/countsharp/<lang>/{index,support,privacy}.html`, sharing `/countsharp/style.css` and `/countsharp/img/`. Two regex rewrites (`:lang(es|es-mx|fr|de|it|pt-br|ja)`) serve them, and `src/app/sitemap.ts` lists every language with hreflang alternates
- Every page (English too) has `<link rel="alternate" hreflang>` for all eight languages plus `x-default` (English), and a language switcher (`nav.lang-switcher`) linking to the same page in each language. Adding a language means updating the rewrites, the sitemap list, and the hreflang block and switcher on every page
- Blackjack and Apple terms follow the App Store listing translations (`store/listing-localizations.json` in the cardcount repo). Translated home pages say the app is in English; translated privacy policies say the English version prevails

## Environment Variables

| Variable | Required | Purpose |
|----------|----------|---------|
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `ADMIN_USERNAME` | Yes | Admin panel user name |
| `ADMIN_PASSWORD` | Yes | Admin panel password |
| `COOKIE_SECRET` | Yes | Signs admin sessions. Changing it logs everyone out |
| `SMTP_HOST`, `SMTP_USER`, `SMTP_PASSWORD` | For the contact form and licence emails | Mailbox all email is sent from |
| `SMTP_PORT` | No | Default 587 (STARTTLS); 465 uses TLS from the start |
| `CONTACT_EMAIL` | For the contact form and licence emails | Where messages go. No email is sent at all without it, to customers too |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | No | Cloudflare Turnstile bot check on the contact, support and lost-key forms. Set both or neither |
| `LICENCE_PRIVATE_KEY` | For licences | Signs the answers to the apps (see below) |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | To sell | A Stripe restricted key, and the webhook endpoint's signing secret. Without both, no app is on sale |
| `KEY_LINK_SECRET` | To sell | Encrypts keys in one-time links. 32 bytes in base64: `openssl rand -base64 32`. Without it no app is on sale |
| `STRIPE_PORTAL_LOGIN_URL` | No | Stripe Customer Portal login link, shown on the buy and support pages and in key emails |
| `GITHUB_TOKEN` | No | GitHub API token (higher rate limits, private repo access) |
| `NEXT_PUBLIC_SITE_TITLE` | No | Site heading (default: "App Directory") |
| `NEXT_PUBLIC_SITE_DESCRIPTION` | No | Meta/OG description for SEO |
| `NEXT_PUBLIC_SITE_URL` | No | Absolute origin for canonical URLs, sitemap, OG (falls back to `RAILWAY_PUBLIC_DOMAIN`) |

## Apps, licences and support

- `src/lib/apps/index.ts` lists the apps that are sold here. A new licence app: an entry there with `kind: "licence"`, a page in `src/app/apps/<slug>`, an `icon.svg` and a 1000 x 560 `screenshot.jpg` in `public/apps/<slug>`. Web apps sold as plans are `kind: "plan"` (see Plans), so use `licenceApps()` / `findLicenceApp` wherever pages, downloads or keys are assumed
- An app's pages are in `src/app/apps/<slug>` and are reached at its `path` (InziteAudio: `/audio`, `/audio/karaoke`, `/buy`, `/support`, `/download`). To move it to its own address later, add the domain to the same Railway service and set `host` in `src/lib/apps/index.ts`: everything then redirects there. The API stays at `apps.inzite.com/api`, which sold copies of the app call
- Price, trial, licence length and number of computers: defaults in `src/lib/apps`, changed for each app at `/admin/apps`. Read them with `withTerms`
- Releases: `scripts/release.sh` in the app's repo makes a `.dmg` and a `.update`; upload both at `/admin/releases` and publish. The key that signs updates never comes here
- A licence is for **one app**. `src/lib/licensing`: `check` (what an app asks at `POST /api/licence/check`), `release`, `issue` (same `reference` twice makes one licence; the Stripe webhook uses the subscription ID) and `renew` (the admin's Add a year). A licence keeps only a hash of its key (for the one encrypted copy, see Key links).
- Answers are signed (Ed25519) with `LICENCE_PRIVATE_KEY`. Make it once with `npm run licence-key`; the apps hold the public half. **Losing or changing it locks out every app already sold.** Keep a copy somewhere safe.
- Admin: `/admin/licences`, `/admin/payments`, `/admin/support` (from the form at `<path>/support`).
- Releases: upload the `.dmg` and `.update` files that the app's `scripts/release.sh` makes at `/admin/releases`, then publish. The download button and the app's own updates (`GET /api/apps/<slug>/update`) use the newest published one. Files are in the database. The key that signs updates must **never** be on the server.
- Updates are only for computers with a running trial or licence: the app shows its last pass (`Authorization: Bearer`), and `mayUpdate` looks the computer up. Copies up to `lastOpenBuild` show none, so they are given that build at most. Never raise it. The download button stays open to all, since the app itself stops without a licence
- `/admin/downloads`: downloads by day, new ones (website) apart from updates (the app), for every app with a release (`DownloadDay`, `src/lib/downloads.ts`). Numbers only, never who: the privacy policy says so
- `/admin/users`: every computer, its version and its updates (`VersionSeen`), noted when the app checks its trial or licence
- Versions must be like `1.2.3` and higher than every version already uploaded for the app, published or not (`addRelease`; `release.sh` checks the same against the newest published one before building). The build must also rise: `addRelease` refuses one lower than, or the same as, one already uploaded, and `release.sh` (which counts commits) refuses a shallow clone. Major only for a major release, minor for new features, patch for bug fixes. No exception for re-signing a version
- Release notes: each update carries signed notes from the app's `Resources/WhatsNew.txt` (normally `Improvements and fixes.`). For a major release, write notes in the release's box at `/admin/releases` (at most 1,000 characters, plain text, `customNotes`). They are not signed: `GET /api/apps/<slug>/update` returns them with the release's `build`, and the app shows them only for that same signed build. Never describe security fixes; write only "Security improvements."
- `npm test` empties tables: it only runs with a `DATABASE_URL` whose database name ends with `_test`.
- New tables reach the production database through `migrate.sh` on deployment (see Prisma Notes); `start.sh` does not push them.

### Payments

Apps are sold as auto-renewing subscriptions through Stripe-hosted Checkout with Stripe Tax. No Stripe script runs here. Specs: `docs/superpowers/specs/2026-12-31-stripe-payments-design.md` and `…-key-links-design.md` (wins where they differ).

- On sale means: a price, a licence length Stripe can bill (1 to 365 days; 365 is billed as a year), `KEY_LINK_SECRET` and both Stripe secrets. Otherwise the buy page says not on sale yet. `/admin/apps` refuses a priced app with any other length
- `pricePence` is **before VAT**. The buy and landing pages show the total for the visitor's country (`?country=`, then the `country` cookie, then the browser's language, then GB), from Stripe Tax, cached 24 hours (a failure: 5 minutes)
- Flow: the buy page's form (consent box required) → `POST /api/apps/<slug>/checkout` (10 an hour per visitor) → Checkout → `<path>/buy/thanks`, which shows the key once in the browser that bought it. The webhook does the rest
- That needs no email (`src/lib/payments/bought.ts`): the browser keeps a secret in the `__Host-bought` cookie, Stripe gets its hash as `metadata.claim`, and the webhook makes a second delivery link with that hash. The page looks again for a minute while Stripe's event is on its way
- Checkout always turns Stripe's Managed Payments off: Inzite Ltd is the seller, with its own VAT number, terms and refunds
- All Stripe access is in `src/lib/payments/stripe.ts`; tests use `tests/fake-stripe.ts`. A new price applies to new buyers only
- Webhook `POST /api/stripe/webhook` (`src/lib/payments/webhook.ts`) is the only writer of payments. Events may repeat or arrive in any order. It answers 500, so Stripe retries, when the database or a Stripe call fails, not when an email does:
  - `checkout.session.completed`, `invoice.paid`: make the licence once and email a key link; `invoice.paid` also records the `Payment` and moves the expiry on. A Stripe licence expires `RENEWAL_MARGIN_DAYS` (2) after the paid period's end, because Stripe charges a renewal about an hour after its period starts; `renewsAt` is the exact end
  - `invoice.payment_failed`, `customer.subscription.updated`, `customer.subscription.deleted`: renewal state (`active`, `cancelling`, `past_due`, `ended`). No grace period beyond that margin
  - `charge.refunded`: records it. A full refund also revokes the licence and cancels the subscription. One that arrives before its invoice is applied when `invoice.paid` records the payment, which reads the charge's refunded amount
  - So every paid `invoice.paid` makes one more Stripe call after recording the payment: the charge is read again (`api.charge`), because a refund made while the row was being written found no row and was dropped. If that read fails the event answers 500 and Stripe retries it; everything before it is idempotent (the payment isn't recorded twice, the key isn't emailed again)
- While renewal is `active`, the app's pass carries `renews` (`renewsAt` in seconds), so the app shows "Renews on" rather than warning that the licence ends
- Events for other products on the Stripe account (no known `metadata.app`) are ignored
- Admin: `/admin/payments` has totals, a full refund, Send key again (makes a **new** key) and links to Stripe. `/admin/licences` has Turn off renewal and Cancel now (stops the licence, no refund). Revoke alone does **not** stop Stripe billing
- Whether the key email went is on the licence (`keyEmailedAt`, `keyEmailError`)

### Partner codes

- Spec: `docs/superpowers/specs/2027-01-01-partner-codes-design.md`. `/admin/partners` makes codes; `src/lib/payments/partners.ts` works out what is owed; `/partner/<token>` is the partner's own page
- Partners earn on a buyer's **first payment only**. The share is fixed at checkout, in pence before VAT, as `metadata.partnerShare`, and owed after 30 days
- `/admin/offers` makes an `Offer` (`src/lib/payments/offers.ts`): a code with a first payment from `FIRST_PAYMENTS` (free, £1… with UK VAT), at most `maxUses` buyers, an optional last day (London), and `renews` or not (the webhook then stops renewal). Nobody earns. Each use is an `OfferPlace`; `offerCheckout` ends the oldest unpaid Checkout when all places are taken, so never more than `maxUses` can pay. Coupons by hand: `first-payment-100` for free, else `first-payment-minus-<pence off>` (GBP, `once`), which depend on the app's price: **after a change of price make them again**, or these codes say that payments aren't working. `codes.ts` (`findCode`) is what a code of either kind does
- Discounts are Stripe coupons `first-payment-<percent>` (duration `once`), made by hand in Stripe for each of `DISCOUNTS` in `partner-terms.ts`. Checkout fails for a percentage without its coupon
- Nothing here sends money: Mark as paid only notes a payout made in Stripe's dashboard
- Partners give Stripe their bank details from their own page (`payout-setup.ts`). The Stripe key needs write access to recipient accounts and account links. Once Stripe can pay a partner, only the admin can let them change that

### Key links

- **A licence key is never sent by email.** Emails carry a one-time link to `<app>/key/<token>`, where a button shows the key once (looking does nothing, as mail scanners open links). Notices name only its last 5 characters
- Delivery links (purchase, thank-you page, Send key again, admin New key) work for 72 hours and hold the key encrypted with `KEY_LINK_SECRET` until it is shown or replaced (an expired, unopened one keeps it). Only the token's hash is stored
- Admin New key and Send key again also show the admin the link, to pass on when an email doesn't arrive
- Losing or changing `KEY_LINK_SECRET` only breaks delivery links not yet opened: use New key to send another. Licences and keys already shown go on working
- Without it: nothing is on sale, lost-key requests are refused, New key and Send key again keep the old key and answer 503, and a purchase that still arrives records the failed email
- Lost key: the form at `<path>/support` → `POST /api/apps/<slug>/lost-key` (3 an hour per address and per visitor, the same answer for any address) emails a 1-hour link for each live licence. Its button makes the new key
- Every new key ends the old one, earlier links and all activations. A Mac can go on with an old or revoked key offline for up to `OFFLINE_DAYS` (14)
- The customer is told when a key is revoked, restored or reissued (`src/lib/licensing/notices.ts`, logged in `LicenceNotice`). A failed notice never blocks the action. Customer emails set Reply-To to `CONTACT_EMAIL`
- A licence made by hand in the admin panel still shows its key to the admin once, with no email
- Link tokens are part of the request path, so they may appear in Railway's HTTP logs: anyone who can read those could open a link nobody has opened yet, while it still works

### Stripe dashboard (owner)

- [ ] Webhook endpoint `https://apps.inzite.com/api/stripe/webhook`, API version `2026-12-16.endive` (`Stripe.API_VERSION` of the installed SDK; change both together), events: `checkout.session.completed`, `invoice.paid`, `invoice.payment_failed`, `customer.subscription.updated`, `customer.subscription.deleted`, `charge.refunded`
- [ ] Restricted key: write on Checkout Sessions, Subscriptions, Refunds, Tax Calculations, and for plans Subscription Schedules, Customer Portal sessions and Products; read on Invoices (which covers invoice payments), PaymentIntents, Customers, Charges. Without Tax Calculations the price lines fall back to "VAT is added at checkout". Without PaymentIntents or Charges `invoice.paid` answers 500: no `Payment` row is recorded and a renewal doesn't move the expiry. Check in test mode
- [ ] Customer Portal: cancel at period end, card update, invoices. Put its login link in `STRIPE_PORTAL_LOGIN_URL`
- [ ] Switch on upcoming-renewal emails and Smart Retries
- [ ] Stripe Tax: activate, set the head-office address, add the UK VAT registration (and EU OSS if Inzite has one), set the default product tax code (the code sets none), and add the VAT number to invoices

## Plans (web apps)

**Before a plan app's first sale, in Stripe:** the website's key needs write access to Products, Subscription Schedules and Customer Portal sessions, and failed payments must end in "cancel the subscription" after the last retry. In test mode, try: a downgrade (the schedule is made from inline prices), cancelling in the portal while a downgrade waits, and an upgrade during a trial.

**Before a plan app's first sale: legal review of its privacy page, including role, lawful basis and retention** (its pages are 404 until a plan is on sale).

A plan app is a web app with its own accounts (PE-CC, slug `pecc`). An organisation subscribes to a tier, with included users and perhaps extra seats, monthly or yearly. It has no licence keys, activations or key emails, and no app pages, downloads or releases here. Spec: `docs/superpowers/specs/2027-01-01-saas-plans-design.md`.

- `PlanApp`: per app, `selfServeMaxUsers` (default 5), `trialDays` (default 0, no trial) and `extraProductId`
- `Plan`: one tier: `includedUsers`, `maxUsers` (total; null = unlimited), monthly and yearly prices and prices per extra user in pence **before VAT** (null = not offered), `sortOrder`, `isOnSale`. It is self-service only if `maxUsers` is set and within `selfServeMaxUsers`; otherwise "Contact us"
- `PlanSubscription`: one organisation's subscription (`account` is its ID in the app), with any change waiting for the period's end. `duplicateOf` marks a second one that was cancelled. Its payments are `Payment` rows with `planSubscriptionId`
- `PlanNotice`: outbox of messages to the app about a subscription (see Outbox below)
- `src/lib/plans/plans.ts`: settings, plans, prices and the live (not `ended`) subscription
- Plan API: a plan app's own server calls it (`src/lib/plans/api-auth.ts`, `planRequest`): `Authorization: Bearer <PLAN_SECRET_<SLUG>>`, a JSON body of at most 8 KB, 60 requests a minute per app across all its plan endpoints (`planApiLimit`). No cookies, no CORS. Errors are `{ "error": "<code>" }`
- `POST /api/apps/<slug>/plan-checkout` (`src/lib/plans/checkout.ts`): body `{ account, email, tier, interval: "month"|"year", extraSeats?, returnUrl, consent: true }` → `{ url }` of a Checkout page. The app shows the consent box and sends `consent: true`; the time is kept as `consentAt`. The plan app's `trialDays` are given only to an organisation that has never had a subscription (any `PlanSubscription` row counts, ended too). It returns to `returnUrl` with `?billing=done` or `?billing=cancelled`. Errors: 400 `bad_request` / `bad_return_url`, 401 `unauthorized`, 403 `contact_us` (not self-service, or too many users), 404 `no_such_plan` (not on sale, or not by that interval), 409 `already_subscribed`, 429 `busy`, 502 `unavailable` (Stripe or the database failed), 503 `not_on_sale` (no Stripe or no plan secret)
- Changes (`src/lib/plans/change.ts`, `changePlan`), same auth. They only ask Stripe and answer `202 { accepted: true }`: the webhook stores what Stripe then says and the app is told by notice, never in the answer. One change at a time per subscription: a lock held in a transaction (150 s) while Stripe is asked. Each Stripe call under it has `UNDER_LOCK`, and none is started unless its longest time still fits (`deadline` in `state.ts`, shared with the webhook), so the lock never ends while Stripe is still being asked
  - `POST /api/apps/<slug>/plan-change` `{ account, tier, interval }` and `POST /api/apps/<slug>/plan-seats` `{ account, extraSeats }`. Whatever the request doesn't name keeps what is waiting: a seat change keeps a waiting tier or interval, a plan change keeps waiting fewer seats
  - `classify` splits each move: a higher tier (by `sortOrder`), monthly → yearly and more seats are at once (`updatePlanNow`, pro rata); a lower tier (or another with the same `sortOrder`), yearly → monthly and fewer seats wait for the period's end (`schedulePlanChange`), with no refund. Both at once: the upgrade now, the rest scheduled
  - A schedule keeps the current phase's prices, so when anything changes at once the schedule is released first and made again for what still waits, from the period's end read again after the upgrade (monthly → yearly moves it to the end of the paid year); if the card can't pay, the change that was waiting is put back exactly, at its own prices. If scheduling what waits fails after the immediate part went through (502, logged), asking the same again changes nothing: the waiting part must be sent again as its own request (e.g. `plan-seats` with the lower number). The app sees from the notice that the waiting change has gone. A 502 from plan-change or plan-seats means "unknown: wait for the notice", not "nothing happened" Nothing left waiting releases the schedule: the same plan again cancels a waiting downgrade. `releasePlanSchedule` counts one already released as done
  - Prices: an item keeps what Stripe bills it at while its tier and interval stay the same (`PlanSubscriptionFacts.prices`, so an admin price change reaches existing subscriptions only through another tier or interval); another tier or interval, or a first extra seat, takes the plan's price now
  - Checked as at Checkout, both the plan after the upgrade and the plan at the period's end: a new tier must be on sale (the one held needn't be still), by that interval; extra users only where the plan prices them, within `maxUsers`. So an organisation with extra seats can't move at once to a tier that takes fewer (or none), even with fewer seats waiting: `contact_us` until the seats have gone
  - Errors: 400 `bad_request`, 402 `payment_failed` (the card was refused for an upgrade, or an earlier payment is still owed), 403 `contact_us`, 404 `none` (never subscribed) / `no_such_plan`, 409 `ended` / `cancelling` (a change for the period's end, when it ends then anyway: resume the renewal in the portal first), 502 `unavailable`, 503 `not_on_sale`, and the auth errors
- `POST /api/apps/<slug>/plan-portal` `{ account, returnUrl }` → `{ url }` of a Customer Portal session (card, invoices, cancel at period end), for the current subscription, ended too. `returnUrl` as for Checkout. Errors: `bad_return_url`, 404 `none`, 502 `unavailable`
- `GET /api/apps/<slug>/plan?account=…` (`src/lib/plans/read.ts`), same auth, no body: `{ state, signature }`, where `state` is the exact text a notice carries for the current subscription (the live one, or else the newest that isn't a second), and `signature` its Ed25519 signature in base64url (`signState` in `state.ts`, which the outbox uses too). 404 `none`
- `GET /api/apps/<slug>/plans`, public (no auth, 60 a minute per visitor, `Cache-Control: public, max-age=300`): `{ selfServeMaxUsers, trialDays, plans: [{ tier, name, includedUsers, maxUsers, monthlyPence, yearlyPence, extraUserMonthlyPence, extraUserYearlyPence, selfService }] }`, only plans on sale, prices before VAT
- Terms and privacy (`src/components/plan-legal`, `src/lib/plans/legal.ts`): one page each for every plan app, at `<app path>/terms` and `/privacy` and at `/apps/<slug>/terms` and `/privacy` (rewrites to `src/app/plans/[slug]`, `planRewrites`). The terms list the plans on sale, their prices and the trial from the database. Both answer 404, and are left out of the sitemap, until a plan of the app is on sale. Change `CHANGED` in `plan-legal/page.tsx` when their words change. They are drafts for the owner's lawyer
- Stripe sessions and subscriptions carry `metadata.app` and `metadata.kind` (`licence` or `plan`). A licence one made before this has no `kind`
- Webhook routing (`handleEvent`): the event's `kind` is read first, from the session's or subscription's metadata, an invoice's copy of its subscription's (else the subscription's `app`), or, for a refund, the `Payment` it is for. Plan events go to `src/lib/plans/webhook.ts` and never reach the licence code; an event for a plan app marked otherwise is ignored and logged
- Plan events (`handlePlanEvent`) each ask Stripe for the subscription as it is now and store it with `recordPlan` (`src/lib/plans/state.ts`), under locks per subscription and organisation: checkout completed (`paid`, or `no_payment_required` for a trial), subscription updated or deleted (deleted is `ended`), payment failed, invoice paid. The waiting change is read from the subscription's schedule; each pending field is set only when that part changes. Ended stays ended
- When what the app is told changes, `version` rises by one and a `PlanNotice` with the new state (`planState`) is written in the same transaction; nothing else changes nothing. Versions carry on across an organisation's subscriptions (a new one starts above the old one's), and only its current subscription (the live one, or else the newest) sends notices. The body is stored; it is signed when sent
- `invoice.paid` records a `Payment` (with `planSubscriptionId`) only when something was paid: a trial's 0 pence invoice isn't income. `Payment.kind`: `new` for a plan's first paid invoice (whatever Stripe's reason: after a trial it is a cycle's, an upgrade during one an update's), then `change` (`billing_reason` `subscription_update`: an upgrade or added seats, pro rata) or `renewal`. Licence payments stay `new` or `renewal`. A refund is recorded on the payment but does not end the plan: cancel it in the admin panel
- `charge.refunded` goes by the `Payment` it is for: a plan's to the plan code, a licence's to the licence code. With no payment recorded yet it does nothing (no Stripe call); `invoice.paid` applies the refund when it records the payment: from the invoice, and then from the charge read again (`api.charge`), which catches a refund made while the row was being written. For a licence, a full refund found that way still revokes and cancels
- Each plan event locks its subscription, then asks Stripe, then locks the organisation, all in one transaction (40 s timeout), so an answer read before a change is never stored after it. `invoice.paid` writes its `Payment` in the same transaction. Each Stripe call under the locks gives up after 6 s, one retry (`UNDER_LOCK` in `stripe.ts`: at most `UNDER_LOCK_LONGEST_MS`, 13 s). A takeover (below) makes several calls in a row, so before each call the webhook checks that its longest time plus 2 s still fits in the transaction (a `cancelNow` counts as two calls); if not it throws before calling, nothing is stored, and Stripe sends the event again. Calls already made (a cancel, a refund) count as done when repeated
- Of two live subscriptions for the same organisation (two Checkouts opened before either was paid) the older by Stripe's `created` is kept. The newer is cancelled at once, its payments are recorded and refunded, and it is stored as `ended` with `duplicateOf` (the kept row's ID), whatever Stripe says of it later; the app never hears of it, and a warning is logged. If the newer was stored first, it is ended and marked so, and the older gets a new row above its version. `refund` counts a payment already refunded as done, so the admin panel's Refund also answers ok for a payment already fully refunded in Stripe (the row changes when the webhook says so)
- A subscription whose first payment hasn't gone through (Stripe `incomplete`) isn't stored, so it blocks no checkout: it is stored once it is paid (`incomplete_expired` is `ended`). One first seen already ended is stored without a notice if the organisation has had a subscription. If it hasn't, it is stored only from an `invoice.paid` with money on it: as `ended`, with its `Payment`, and the app is told it ended (it was paid for, so the trial is used). Otherwise it isn't stored at all (never paid for: it tells the app nothing and uses up no trial)
- A tier missing from the `Plan` table is an error (Stripe tries again, and the log says which): the app would otherwise be told the wrong number of users
- Stripe products (`src/lib/plans/products.ts`, `ensurePlanProducts`): Stripe can't make a product when a subscription is changed, only at Checkout, so each plan is billed under its own product (`Plan.stripeProductId`, metadata `role: "base"`) and extra users under one per app (`PlanApp.extraProductId`, `role: "extra"`), made on first use. Items also carry `metadata.role`; the extra item exists only with at least one extra seat
- `StripeApi` for plans: `planSubscription`, `updatePlanNow` (at once, `always_invoice`, fails if the card can't pay), `schedulePlanChange` (at the period's end through a subscription schedule, which is released after; the next phase's `metadata` carries the tier), `planSchedule` (the waiting change), `releasePlanSchedule`, `portal`, `createProduct`
- Variables, one of each per plan app, `<SLUG>` in capitals (`PECC`):
  - `PLAN_SECRET_<SLUG>`: the secret the app's server sends to the plan API (`Authorization: Bearer`)
  - `PLAN_APP_ORIGIN_<SLUG>`: the app's origin (`https://host`), the only place Checkout may return to
  - `PLAN_WEBHOOK_URL_<SLUG>`: where the app is told of changes (`https://` only; `http://` only when `NODE_ENV` is `test`). Without it the app's notices wait, unsent and uncounted, and each run logs that once
- Outbox (`src/lib/plans/outbox.ts`, `sendDue`): started from `src/instrumentation.ts` (Node runtime only, never in `next build` or tests), a run every 30 s, each 30 s after the last one ended, so runs never overlap
  - Each run takes up to 50 due notices (`sentAt` null, `nextAttemptAt` passed) with `FOR UPDATE SKIP LOCKED`, in a short transaction that runs one at a time (advisory lock), and claims each for 60 s while it is sent, so two runs never send the same notice. Apps without a URL aren't taken, so they never hold up another app's
  - For each organisation only its highest unsent `version` is sent. Older unsent ones are marked sent with `lastError: "superseded by version N"` (no new column: the app drops older versions anyway, and the newest holds everything)
  - The POST: the stored body with `issued` set to the time it is sent (everything else as stored, so the app, which refuses `issued` older than 3 days and 1 hour, never refuses a notice that waited), `Content-Type: application/json` and `X-Inzite-Signature: <base64url Ed25519 signature of the exact body>` (`signState`, the same text and signature as the `plan` read), `redirect: "error"`, 10 s timeout
  - A 2xx answer marks it sent. Anything else, or no answer: `attempts` + 1, `lastError` (`HTTP 500`, or the error), tried again after 1 minute, doubling with each attempt, at most 1 hour. A notice first written more than 3 days ago is not sent again and is marked `lastError: "gave up"` (logged); a newer one for the organisation is still sent, and the app can read the state

## Terms and privacy

- General pages: `src/app/terms` and `src/app/privacy` hold what is true for every app and the site: who Inzite is (`COMPANY` in `src/lib/company.ts`), contact, liability, law, changes, payments and Stripe, messages, the website, who else sees it, rights
- App pages hold **only app-specific text** (InziteAudio: `src/app/apps/inziteaudio/{terms,privacy}`; plan apps: `src/components/plan-legal`). Each opens by saying it adds to the general page, linking it (`generalPage`, absolute for an app with its own `host`), and wins where they differ. Never copy a general clause into an app page
- `privacy: { holds, sharedWith }` on a plan app's entry in `src/lib/apps` is what the app stores about people and every outside service its code sends data to; its privacy policy shows both. Write them from the app's code, and change them when it adds a service. The general list of recipients is for this site only
- State no legal role, lawful basis or retention period that nobody has decided
- Dates shown: `TERMS_DATE` (`src/lib/apps/legal.ts`) for InziteAudio, `CHANGED` in `src/components/legal-page.tsx` for the general and plan pages. A change to the general terms changes `TERMS_DATE` too, so downloaders accept them again
- The texts are drafts for the owner's lawyer

## Prisma Notes

- Prisma 7 uses driver adapters — the client is initialized with `PrismaPg` in `src/lib/prisma.ts`
- Generated client lives in `src/generated/prisma/` (gitignored)
- Import from `@/generated/prisma/client`, not `@prisma/client`
- After schema changes: `npx prisma generate && npx prisma db push`
- Each deployment runs `migrate.sh` first (`preDeployCommand` in `railway.toml`): `prisma db push` against the live database. If that would lose data it fails, and the old version stays online
