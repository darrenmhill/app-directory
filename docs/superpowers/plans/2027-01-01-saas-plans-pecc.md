# SaaS plans — PE-CC (app) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Target repository:** `darrenmhill/PEOriginator` (PE-CC), new branch `claude/billing`. Read its `CLAUDE.md` first; its rules (tenant scope, entitlements at the point of growth, tests with vitest, `scripts/test-tenant-boundary.ts`) bind every task.

**Goal:** PE-CC is billed as a normal SaaS application: self sign-up, a **Billing** settings page for each organisation's admin (plan, monthly/yearly, seats, card and invoices), tier and user limit set from signed messages of the billing site, and a lock with deletion after 90 days when the subscription ends. **No licence key anywhere.**

**Architecture:** PE-CC never talks to Stripe. Its server calls the billing site (`BILLING_URL`, default `https://apps.inzite.com`) with a shared secret, and receives signed state at `POST /api/billing/notify`. A new `Billing` row per organisation stores the last accepted state; applying it sets `Organisation.tierId`, the `seats` override and `status`. The existing `status !== "ACTIVE"` gates (request context, worker, sweeps) keep locked organisations from running anything; a new narrow exception lets a locked organisation's members reach only the billing page.

**Tech Stack:** Next.js 15, React 19, Prisma + PostgreSQL (`prisma migrate`), vitest, `node:crypto` Ed25519.

**Spec:** `app-directory/docs/superpowers/specs/2027-01-01-saas-plans-design.md` (binding). Site half: `app-directory/docs/superpowers/plans/2027-01-01-saas-plans-site.md` — its endpoints and `PlanState` are the contract.

## Global Constraints

- No licence key, activation or device check for PE-CC. Access is the account's sign-in plus the organisation's billing state.
- Billing is managed only by the organisation's admins (`OrgRole.ADMIN`, `requireOrgAdmin` / `requireOrgAdminPage`). Members see the plan read-only; a platform admin sees it for any organisation.
- Env: `BILLING_APP` (the app's slug on the billing site, default `pecc`), `BILLING_URL`, `BILLING_SECRET` (= the site's `PLAN_SECRET_PECC`), `BILLING_PUBLIC_KEY` (base64 Ed25519 public key, the half of the site's `LICENCE_PRIVATE_KEY`). Without `BILLING_SECRET` or the key, billing pages say "Billing is not set up" and nothing is sold; organisations set by a platform admin keep working.
- Notify endpoint: verify `X-Inzite-Signature` over the exact raw body before parsing; refuse `app !== "pecc"`, `issued` older than 3 days + 1 h, and any `version < Billing.version` (answer 200 to an older version, so the site stops retrying); an equal version is applied again only if its `issued` is not older than the stored one (store `issued` on `Billing`), so the site's "Send state again" works. Body cap 8 KB.
- Applying state (one transaction, organisation row locked): `tierId` = tier with slug `state.tier` (unknown slug → keep, log, answer 500 so it is retried); `tierOverrides.quotas.seats = state.seats`; recompute `maxConcurrentRuns` as the tier editor does; drop the entitlement cache.
- Status: `trialing`, `active`, `cancelling` → `ACTIVE`; `past_due` → `ACTIVE` until `currentPeriodEnd`, then locked by the daily job; `ended` → `LOCKED` at once. While `past_due`, the site sends the end of what was *paid* as `currentPeriodEnd`, so a failed renewal locks at the next daily job. An organisation with no `Billing` row is never touched (platform-admin and Enterprise organisations).
- Lock: new `OrgStatus.LOCKED`. Members can sign in; every page and API except `/org/billing`, `/api/org/billing/*`, sign-out and the account page answers with the locked page (pages) or `403 { code: "organisation_locked" }` (API). Admins see "Pay again"; others see "Ask your administrator". Nothing runs (existing `ACTIVE` gates). Platform admins still act as today.
- Deletion: 90 days after `lockedAt`, by the existing organisation deletion path (the one `DELETE /api/admin/organisations/[id]` uses), audited as `platform`. Emails to every org admin at lock + 60 days and + 83 days (30 and 7 days before) via `sendMail`; each sent once (recorded on `Billing`). Paying again before deletion sets `ACTIVE` and clears `lockedAt` and the reminder marks.
- Self sign-up: rate limit per address and per IP, Turnstile (`refuseBot`), email confirmation link (hash stored, 24 h, one use) before the account can sign in or pay. Creates the user, a one-person organisation (the user is `ADMIN`) with status `LOCKED` and no plan until Checkout completes; after confirmation the user lands on `/org/billing` to choose a plan (trial or paid).
- Prices and limits are never stored in PE-CC; they are read from the site (`GET {BILLING_URL}/api/apps/pecc/plans`, public, cached 5 min) — see Task 2.
- Every new table carries `organisationId` and is covered by `scripts/test-tenant-boundary.ts`.

## Review Focus

- A notice for an organisation that was deleted, or never existed: 200 and ignored, never a crash or a new organisation.
- Two notices arriving out of order: only the higher `version` is applied.
- An admin removing themselves, or the last admin leaving, while locked: someone must still be able to pay (existing `hasOtherAdmin` rule holds; a platform admin can always act).
- Adding a member when all seats are used: the admin gets the "Add a user for £X + VAT, charged pro rata now?" question; a member cannot buy seats.
- A sign-up with an address that already has an account: same answer as a new one (no account enumeration); the email says "you already have an account".

---

### Task 1: Billing state, notify endpoint, apply

**Files:**
- Modify: `prisma/schema.prisma` (+ migration): `enum OrgStatus { ACTIVE SUSPENDED LOCKED }`; `model Billing { organisationId @id, version Int, tier String, interval String, seats Int, status String, currentPeriodEnd DateTime, pendingTier String?, pendingInterval String?, pendingSeats Int?, pendingFrom DateTime?, lockedAt DateTime?, warned30At DateTime?, warned7At DateTime?, updatedAt }`
- Create: `src/lib/billing/state.ts`, `src/lib/billing/apply.ts`, `src/app/api/billing/notify/route.ts`
- Test: `src/lib/billing/state.test.ts`, `src/lib/billing/apply.test.ts`

**Interfaces:**
- `verifyState(raw: string, signature: string, publicKey: string, now: Date): PlanState | null`
- `applyState(state: PlanState, now: Date): Promise<"applied" | "stale" | "unknown_org">`

- [ ] Step 1: failing tests — good signature; tampered body; wrong app; too old; version stale → `"stale"`; `ended` → `LOCKED` + `lockedAt`; `active` after lock → `ACTIVE`, `lockedAt` cleared; seats override written and `maxConcurrentRuns` recomputed; unknown organisation → `"unknown_org"`.
- [ ] Step 2–4: implement; `npm test`, `npm run lint`, tenant-boundary script green.
- [ ] Step 5: commit.

### Task 2: Billing client

**Files:** Create `src/lib/billing/client.ts`; test `client.test.ts` (fetch stubbed)

**Interfaces:** `checkout(input)`, `changePlan(input)`, `setSeats(input)`, `portal(input)`, `currentState(account)`, `plans()` — each calls the site endpoint of the same name with `Authorization: Bearer BILLING_SECRET`, 10 s timeout, and maps the site's errors (`contact_us`, `already_subscribed`, `no_such_plan`, `not_on_sale`, `ended`) to typed results. `plans()` returns `{ selfServeMaxUsers, trialDays, plans: [{ tier, name, includedUsers, maxUsers, monthlyPence, yearlyPence, extraUserMonthlyPence, extraUserYearlyPence, selfService }] }` and needs the site's public `GET /api/apps/pecc/plans` (add it to the site plan's Task 5 as a public, cached, read-only route).

- [ ] Steps: failing tests per call and error → implement → green → commit.

### Task 3: Billing settings page for the organisation's admin

**Files:** Create `src/app/org/billing/page.tsx`, `src/app/api/org/billing/{checkout,change,seats,portal}/route.ts`; modify `src/app/org/subscription/page.tsx` (redirect to `/org/billing`), the settings navigation.

**Behaviour:**
- Shows the current plan, monthly/yearly, seats used / seats paid, renewal or trial end, pending change ("Moves to Starter on 1 Feb"), prices with "+ VAT" from `plans()`.
- Admin actions: choose a plan and interval (→ Checkout, or change); add or remove seats; "Manage card and invoices" (→ portal); "Contact us" for plans that are not self-service or seats above the limit; cancel a pending downgrade.
- Fewer seats or a lower plan below the current member count: a warning before confirming (members are kept; no one can be added).
- `?billing=done` shows "Payment received — your plan updates in a moment" and polls `currentState` for up to 30 s.
- Members: read-only. Platform admin: read-only for any organisation.

- [ ] Steps: failing route tests (role checks, error mapping) → implement → green → commit.

### Task 4: Seats at the point of growth

**Files:** Modify `src/lib/admin/members.ts` (`addMember` already checks `seats` through `resolveEntitlements`), the add-member UI.

**Behaviour:** when adding would exceed seats and the organisation has a `Billing` row whose plan has an extra-user price, the admin's UI asks "Add a user for £X + VAT, charged pro rata now?"; yes → `setSeats(extra + 1)`, then the add is retried once the new state arrives (poll up to 30 s; otherwise "Seat added — try again in a moment"). Removing a member never changes seats.

- [ ] Steps: failing tests → implement → green → commit.

### Task 5: Lock gate and locked page

**Files:** Modify `src/lib/requestContext.ts` (allow `LOCKED` contexts through, marked `locked: true`), the page and API guards, `src/middleware.ts` if it routes; create `src/app/org/locked/page.tsx`.

**Behaviour:** as Global Constraints. `SUSPENDED` keeps today's behaviour exactly.

- [ ] Steps: failing tests (locked member → only billing reachable; API 403 code; admin sees Pay again; suspended unchanged; worker and sweeps skip `LOCKED` — existing `ACTIVE` filter, add a test) → implement → green (incl. `test:leaks` once) → commit.

### Task 6: Daily billing job — past due, reminders, deletion

**Files:** Create `src/lib/billing/daily.ts`; start it from the existing worker loop (once a day, guarded by a `Setting` lock so only one worker runs it).

**Interfaces:** `runDaily(now: Date, send = sendMail): Promise<{ locked; warned30; warned7; deleted }>` — `past_due` and `currentPeriodEnd < now` → lock; lock + 60 d → 30-day email; + 83 d → 7-day email; + 90 d → delete through the existing deletion path. Also asks the site for `currentState` of every `Billing` row once a day and applies it (reconcile).

- [ ] Steps: failing tests for each boundary (59/60, 82/83, 89/90 days), each email sent once, paid-again cancels → implement → green → commit.

### Task 7: Self sign-up

**Files:** Create `src/app/signup/page.tsx`, `src/app/api/signup/route.ts`, `src/app/api/signup/confirm/route.ts`, `model SignupToken { id, userId, tokenHash @unique, expiresAt, usedAt }`.

**Behaviour:** as Global Constraints. Password rules as the existing password code (`src/lib/auth/passwords.ts`). Links to the terms and privacy pages on the billing site (`{BILLING_URL}/pecc/terms` and `{BILLING_URL}/pecc/privacy` (canonical; `/apps/pecc/…` also serves)) with a required consent box. After confirming: signed in, on `/org/billing`.

- [ ] Steps: failing tests (rate limit, Turnstile refusal, same answer for existing address, token single-use and expiry, organisation created `LOCKED` with the user as `ADMIN`) → implement → green → commit.

### Task 8: Documentation

- [ ] PE-CC `CLAUDE.md`: a Billing section (env vars, routes, state rules, lock and deletion, no licence keys). `.env.example`: the three variables. Commit.
