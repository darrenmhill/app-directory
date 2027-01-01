# SaaS plans (PE-CC first) — design

Date: 1 Jan 2027. Repositories: `darrenmhill/app-directory` (this site, billing) and `darrenmhill/PEOriginator` (PE-CC, the app).

## Intent

This site already sells desktop-app licences through Stripe. It must also sell **plans** for web apps that have their own accounts, starting with PE-CC. A PE-CC customer is an **organisation**. Its plan is a **tier** with a number of included users and, where the plan allows, a price per extra user; the user limit is set here and overrides PE-CC's own `seats` quota. Each plan is billed **monthly or yearly**. The organisation can move between tiers and between monthly and yearly at any time; the shortest period is one month and changes are **pro rata**.

## Goals

- One place for all billing: this site runs Checkout, the webhook, and `/admin/payments` for every app, licences and plans alike.
- PE-CC keeps owning what a tier grants (features, quotas, enforcement). Billing sets which tier an organisation is on, its user limit, and until when.
- Stripe does the pro rata arithmetic; neither service computes money.

## Non-goals

- Usage-based billing (AI spend, runs) — PE-CC's quotas stay limits, not charges.
- Coupons and discounts (parked feature).
- Self-serve Enterprise: it is "Contact us" (owner, 1 Jan 2027).

## Anti-goals

- An organisation charged for a tier it did not get, or given a tier it did not pay for, for longer than a retry window.
- A downgrade that deletes or hides an organisation's data. (PE-CC's rule stays: a smaller tier keeps what it has and cannot add.)
- This site needing PE-CC's user accounts, or PE-CC needing Stripe keys.

## Approaches

- **1. This site runs billing for all apps; PE-CC is told of changes (chosen by the owner).** One Stripe integration, one admin. Costs: two services must agree; a change reaching PE-CC can be delayed while PE-CC is down (retried, and PE-CC can ask).
- 2. PE-CC runs its own Checkout and webhook. Simpler coupling, but billing built twice and admin split. Not chosen.

## Owner decisions (1 Jan 2027)

- Approach 1.
- Reusable (owner, 1 Jan 2027): the plan model (tiers, seats, monthly/yearly) and the licence model (InziteAudio) are both general: any future app is one registry entry of either kind plus its settings in admin. PE-CC is the first plan app, not a special case.
- PE-CC is a normal SaaS application (owner, 1 Jan 2027): no licence key, nothing to enter. Access is the account's sign-in and the organisation's billing state. Each organisation's admin manages it in PE-CC's **Billing** settings (`/org/billing`): plan, monthly or yearly, seats, card and invoices (the last through the Stripe portal).
- A plan's price covers its included users; extra users are priced per user (see Extra users). (This replaces the earlier "tier = user band at a flat price".)
- Upgrade (higher tier, or monthly → yearly): **at once**, Stripe charges the pro rata difference for the time left (`proration_behavior: always_invoice`).
- Downgrade (lower tier, or yearly → monthly): **at the end of the paid period**, no refund or credit. The current tier stays until then.
- Self-service (owner, 1 Jan 2027): individuals and small companies sign up, choose a plan and pay fully online. The limit is set in this site's admin, not in code: each plan app has `selfServeMaxUsers` (default 5), and each plan has its own `maxUsers`. A plan whose `maxUsers` is above the limit, or is unlimited, is "Contact us". This site is the source of truth for a plan's commercial terms (name, prices, trial, user limit, self-serve); the signed state carries `seats`, which PE-CC applies as the organisation's user limit over its tier's own `seats`. PE-CC stays the owner of every other feature and quota.
- Trial (owner, 1 Jan 2027): optional. Each plan app has `trialDays` (0 = none), set in admin here. With a trial, Checkout takes the card and Stripe charges after the trial (`trial_period_days`); PE-CC gets `status: trialing` and gives the tier during it. Cancelling in the trial costs nothing.
- Self sign-up is new work in PE-CC: sign-up page (name, email, password), email confirmation before anything else, a one-person organisation, then plan choice and Checkout, back logged in. Rate-limited and behind Turnstile. Colleagues are added by the org admin up to the plan's user limit.
- Extra users (owner, 1 Jan 2027): a plan may have a cost per extra user, set in admin here for each plan (`extraUserMonthlyPence`, `extraUserYearlyPence`, before VAT; null = the plan takes no extra users). A plan's price covers its `includedUsers`; each extra user is billed on top. In Stripe: one subscription with two items, the plan (quantity 1) and extra users (quantity = extra seats), both inline `price_data`. Adding seats follows the upgrade rule (at once, pro rata charge for the time left); removing seats follows the downgrade rule (at the end of the paid period). The signed state carries `seats` = includedUsers + extra seats.
- Seats (owner, 1 Jan 2027): bought explicitly. The org admin buys extra seats; adding a member with no free seat asks "Add a user for £X + VAT, charged pro rata now?". Removing a member never reduces seats; the admin reduces them, effective at the end of the paid period. Each plan has a maximum total of users (`maxUsers`, included + extra); above it is "Contact us". The self-service limit counts the same total. This site owns the user limit: the signed state's `seats` overrides the tier's own `seats` quota in PE-CC.
- Enterprise is not sold here. PE-CC shows "Contact us" (PE-CC's existing `/demo-requests` or the site's contact form) and a platform admin sets the tier by hand. This site never sends a tier for an organisation that has no `PlanSubscription`, so a hand-set Enterprise tier is never overwritten; a subscription that is bought later for that organisation does take over.
- After a mid-month upgrade, PE-CC gives the new tier's **full** monthly quotas at once; what was used this month counts against them.

## Design

### Plans on this site

- `src/lib/apps/index.ts`: an app gets `kind: "licence" | "plan"`. PE-CC is a `plan` app (slug `pecc`).
- New table `Plan`: `app`, `tier` (PE-CC's tier slug), `name`, `includedUsers`, `maxUsers` (total including extras; null = unlimited, always Contact us), `extraUserMonthlyPence`, `extraUserYearlyPence`, `monthlyPence`, `yearlyPence` (both before VAT; null = not offered), `sortOrder`, `isOnSale`. Edited at `/admin/apps/<slug>/plans`. A changed price applies to new subscriptions and to existing ones at their next renewal only if the owner presses "Apply to existing" (parked with the price-rise feature; until then existing subscriptions keep their price).
- New table `PlanSubscription`: `app`, `account` (PE-CC's organisation ID), `email` (the buyer), `stripeCustomerId`, `stripeSubscriptionId` (`@@index`), `tier`, `interval` (`month` | `year`), `extraSeats`, `status` (`trialing` | `active` | `cancelling` | `past_due` | `ended`), `currentPeriodEnd`, `pendingTier`, `pendingInterval`, `pendingExtraSeats`, `pendingFrom`, `lockedAt`, `version`, `updatedAt`. One live row per (`app`, `account`). `Payment` rows (existing table) link to it as they link to licences.

### Buying (from inside PE-CC)

1. An org admin in PE-CC opens `/org/subscription` and chooses a tier and monthly or yearly.
2. PE-CC's server calls `POST /api/apps/pecc/plan-checkout` on this site with `{ account, email, tier, interval, returnUrl }`, authenticated with the app's secret (`Authorization: Bearer`, one secret per plan app, env `PLAN_SECRET_PECC`, compared in constant time).
3. This site makes a Checkout session (`mode: subscription`, Stripe Tax, inline `price_data` for that tier and interval, `metadata: { app, account, tier }`, the same consent wording as today) and answers `{ url }`. PE-CC sends the browser there.
4. After payment Stripe returns the browser to `returnUrl` (must be on the app's registered origin). The webhook is the only writer.

### Changing plan

- PE-CC's page offers the allowed moves and calls `POST /api/apps/pecc/plan-change` `{ account, tier, interval }` (same auth).
  - **Upgrade:** this site updates the Stripe subscription item to the new price with `proration_behavior: always_invoice` (charged now). PE-CC is told once `invoice.paid` confirms it.
  - **Downgrade:** this site schedules it for `currentPeriodEnd` with a Stripe subscription schedule; `pendingTier`/`pendingInterval`/`pendingFrom` are set so PE-CC can show "Moves to Starter on 1 Feb". Cancelling a pending downgrade is `plan-change` back to the current tier.
  - What counts as an upgrade: a higher tier by `sortOrder`, or the same tier monthly → yearly. Tier up and yearly → monthly together: treated as an upgrade of the tier now and the interval change at period end (two steps, both shown).
- Cancel and card changes: the Stripe Customer Portal (cancel at period end). PE-CC links to it through `POST /api/apps/pecc/plan-portal` → `{ url }`.
- Seats: `POST /api/apps/pecc/plan-seats` `{ account, extraSeats }` (same auth). More seats: at once, pro rata (`always_invoice`); fewer: at the end of the paid period (schedule, `pendingExtraSeats`). Refused above the plan's `maxUsers`.
- A downgrade, or fewer seats, below the organisation's current members is allowed (PE-CC's rule: keeps what it has, cannot add). PE-CC shows a warning before confirming.

### Telling PE-CC

- Whenever a `PlanSubscription` changes, this site POSTs to PE-CC's `PLAN_WEBHOOK_URL` (env, per app) the state `{ account, tier, interval, seats, status, currentPeriodEnd, pendingTier, pendingInterval, pendingSeats, pendingFrom, version }`, signed with Ed25519 (`LICENCE_PRIVATE_KEY`, the key the apps already trust; PE-CC holds the public half). `version` rises with each change so an older message never overwrites a newer one.
- Sent from a table-backed outbox (`PlanNotice`: payload, attempts, nextAttemptAt, sentAt), retried with backoff (1 min doubling to 1 h, for 3 days), so a PE-CC outage delays but never loses a change. The webhook writes the outbox row in the same transaction as the subscription change.
- PE-CC can also ask `GET /api/apps/pecc/plan?account=…` (same auth) for the same signed state, used on its `/org/subscription` page and by a daily reconcile.

### In PE-CC

- Verifies the signature and `version`, then sets `Organisation.tierId` to the tier with that slug and keeps `currentPeriodEnd`, `status` and the pending change for display.
- No fallback to `demo` (owner, 1 Jan 2027): the demo account is for the demo area only and may end at any time; no paying organisation is ever moved to it. `status: ended`, or `past_due` beyond the period end → the organisation is **locked** (owner, 1 Jan 2027):
  - Members can still sign in and see only a page saying the subscription has ended. An org admin also sees a button to pay again, which unlocks everything at once; other members see "Ask your administrator".
  - Data is kept and hidden. Nothing runs for the organisation: no runs, sweeps or discovery, so no platform AI or Companies House spend.
  - The organisation's data is deleted **90 days** after the lock. The org admin is emailed 30 days and 7 days before. Paying again before then cancels the deletion. A self-service organisation starts on a paid plan or its trial; it never starts without one.
- `/org/subscription` shows the plan, renewal date, pending change, and the buttons above. `/admin/tiers` is unchanged, except that a tier sold on this site shows its price (read from this site).
- Monthly quotas: unchanged (calendar month); after an upgrade the new tier's full quota applies at once.

### Routing Stripe events

- Every Checkout session and subscription this site makes carries `metadata.app` and `metadata.kind` (`licence` | `plan`). The webhook sends `plan` events to the plan handlers and never makes a licence for them; an event for a `plan` app without `kind: plan` is ignored and logged.

### Admin on this site

- `/admin/payments` lists plan payments beside licence payments, filtered by app.
- `/admin/subscriptions` (new): each `PlanSubscription` with app, organisation ID, tier, interval, status, renews, pending change, link to Stripe; actions Cancel at period end and Cancel now (no refund).

## Security

- Plan APIs: per-app secret, constant-time compare, JSON capped with `readJson`, rate-limited per app; never reachable from a browser (no cookies, no CORS).
- `returnUrl` only on the app's registered origin (no open redirect).
- Messages to PE-CC signed; PE-CC refuses unsigned, wrongly signed, or older-`version` messages.
- No card data on either service (Stripe-hosted).

## Constraints

- `prisma db push` safety: new tables only; no new unique constraint on existing tables.
- Stripe API version stays `2026-12-16.endive`; prices stay inline (`price_data`), as for licences, so no Prices permission; new restricted-key permission: Subscription Schedules (write), and Subscriptions (write) already covers item updates — to be confirmed in test mode.
- Terms (owner, 1 Jan 2027: "make sure terms are updated"). PE-CC has no terms or privacy page today. The build adds both, at `/apps/pecc/terms` and `/apps/pecc/privacy` on this site (as for InziteAudio), linked from PE-CC's sign-up, plan and footer, with the same consent box at Checkout. They are published in the same release that puts the first plan on sale, not before. The terms must state:
  - Plans, included users and the price per extra user; prices before VAT, VAT added for the customer's country.
  - Monthly or yearly, renewing automatically until cancelled; the shortest period is one month.
  - Upgrades and added users apply at once and are charged pro rata for the time left; downgrades, removed users and yearly → monthly apply at the end of the paid period, with no refund or credit.
  - The trial, when a plan has one: the card is charged when it ends unless cancelled before.
  - Price rises: an email at least 30 days before the next renewal; turn renewal off to avoid paying (as the InziteAudio terms).
  - Non-payment or end of subscription: the organisation is locked (members see only the subscription page; nothing runs); its data is deleted **90 days** after the lock, with emails to the org admin 30 and 7 days before; paying again before then restores access and cancels the deletion.
  - Cancelling: at the end of the paid period, through the customer portal.
  - Enterprise and more users than self-service allows: by agreement ("Contact us").
  The privacy page states the 90-day deletion after a lock, and names Stripe as payment processor. Both texts are drafts for the owner's lawyer.

## Open questions (owner)

None for PE-CC billing.

## Left to the builder

Table and route naming, the admin page layouts, the outbox runner (in-process timer vs. on each request), PE-CC's UI layout.
