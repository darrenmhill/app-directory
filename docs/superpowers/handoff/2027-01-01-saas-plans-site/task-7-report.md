# Task 7: Admin

## Implemented
- `/admin/apps/<slug>/plans`: app settings (self-service limit, trial days 0-730) and every editable Plan field; add a plan, edit a plan. Says a changed price is for new subscriptions only. Every kind "plan" app is linked from `/admin/apps`.
- `/admin/subscriptions` (new nav item): app filter, 50 a page, organisation, email, tier, interval, seats, status, renews, pending change, unsent notices, Stripe link. Actions: Cancel at period end, Cancel now, Send state again.
- `/admin/payments`: the "Licence" column is now "Licence or plan" (tier, interval, organisation, link to Subscriptions); the refund question for a plan payment says the plan goes on. The app filter and New/Renewal/Change kinds were already there and work for plan payments (covered by a test).
- `src/lib/plans/admin.ts` (validation and actions), routes under `/api/admin/apps/[slug]/plans[/[id]]` and `/api/admin/subscriptions[/[id]]`.
- `StripeApi.renameProduct`; `planProductName` shared with `ensurePlanProducts`.
- `planApps()` / `findPlanApp()` in `src/lib/apps`.
- CLAUDE.md: two Key Routes rows.

## Decisions to check
1. The brief says "server actions"; the existing admin uses client pages with `/api/admin/*` routes (middleware + CSRF + `verifyAdmin`), so I followed that, as the controller asked.
2. A plan's tier can't be changed after it is made (subscriptions and Stripe metadata refer to it; changing it would break the webhook). There is no delete: take it off sale.
3. Cancel at period end releases a waiting subscription schedule first, because Stripe rejects `cancel_at_period_end` on a scheduled subscription (from my knowledge of Stripe, not verified here). The confirm text says the waiting change is dropped.
4. Send state again is refused (409) for a subscription that is not the organisation's current one (an old ended one or a second one), matching recordPlan's rule that only the current one tells the app.
5. Renaming a plan whose Stripe product exists is refused (503) when Stripe is not set up.

## Testing
- RED: `npx tsx --test tests/plans-admin.test.ts` failed with `Cannot find module '../src/app/api/admin/apps/[slug]/plans/route'` (nothing implemented yet).
- GREEN: same command, 16/16 pass.
- Full suite: `npm test` 333/333 pass (317 before). `tsc --noEmit` clean; `npm run lint` 0 errors (8 warnings, all in untouched files); `npm run build` passes.
- Browser (Chrome via Playwright, `next start` on the test database): logged in, added and edited a plan, values stored correctly in pence, Subscriptions page empty state loads, no console errors. The subscriptions table with rows and the payments plan column were not looked at in a browser.

## Concerns
- Changing a plan's included users does not notify existing subscribers (nothing of the subscription changes). Send state again reuses the version, so PE-CC drops it if it already has that version. The plans page says it arrives with the next subscription change.
- Verify in Stripe test mode: a subscription with a waiting change may also not be cancellable from the Customer Portal (Stripe restricts scheduled subscriptions there).
- Not mine and left uncommitted: `docs/superpowers/handoff/...` (modified progress.md and untracked task files). Not pushed.

## Fix round 1 (review task-7-review.md)
This replaces the first "Concerns" bullet above (changed included users not notified).

- Important: saving a changed `includedUsers` or `maxUsers` now writes, in the same transaction as the plan, a `PlanNotice` with the unchanged version for each live, non-duplicate subscription on the plan. This includes ones waiting to move to it (`pendingTier`), whose pending seats change. Each is written under the organisation's lock and dated after it, so it is the newest of its version in the outbox. `PlanSubscription` is not written. If a state can't be made (missing tier), the plan is not saved (500). Page text corrected.
- Minor 1: a save that would leave a live subscription above `maxUsers` (current or waiting seats) is refused with 409 and the count, before Stripe is asked to rename.
- Minor 2: `currentSubscription` / `liveSubscription` take an optional `db`; `sendState` reads through its transaction.
- Minor 3: a non-number in a plan field is sent as typed, so the server refuses it instead of reading "not offered".
- Minor 4: subscriptions table with rows, payments plan column, both confirm texts, a seats change and the above-most refusal checked in Chrome against seeded test data.
- Own concern: the Subscriptions page now says under its heading that "Cancel at period end" first drops a waiting change (the confirm text also says so).

Tests (`DATABASE_URL=...app_test`):
- RED: `npx tsx --test tests/plans-admin.test.ts`: 16 pass, 5 new fail.
- GREEN: same command, 21/21.
- `npm test` 338/338; `npx tsc --noEmit` clean; `npm run lint` 0 errors (8 earlier warnings); `npm run build` compiled.

Remaining edge cases, not handled: a subscription first stored while a save is committing could get a notice with the old seats (Send state again fixes it); with more than one server instance, an older same-version notice already in flight could arrive after the newer one.

## Fix round 2 (re-review task-7-rereview.md)
1. The above-most check now runs inside the save's transaction, after taking each affected organisation's lock (the webhook's lock) and reading again. A save is refused only if it takes some live subscription further above `maxUsers` (current or waiting seats). So raising or keeping `maxUsers` with the same `includedUsers`, or any improvement, always saves.
   - Judgment to check: the instruction's "a save that raises maxUsers or does not lower it is never refused" is not followed literally when `includedUsers` is raised: that pushes subscriptions further above the most, so it is still refused (as in round 1). To follow it literally, refuse only when `maxUsers` is lowered.
   - A checkout opened before the save and paid after it can still be stored above the new most: the webhook must record what was paid. Such a subscription no longer blocks later saves that don't make it worse.
2. Chose rename back on a failed save (not rename after commit), which keeps the binding rule "Stripe first; a Stripe failure leaves the DB unchanged". The rename now happens inside the transaction, after the refusal check (a refused save never calls Stripe). If the save then fails, the product gets the stored name again, best effort; a failure is logged with the name to set by hand. Cost: the organisation locks are held for that one Stripe call (bounded by `UNDER_LOCK`).

Tests: RED 21 pass / 3 new fail; GREEN `tests/plans-admin.test.ts` 24/24; `npm test` 341/341; `npx tsc --noEmit` clean; lint 0 errors (8 earlier warnings); `npm run build` compiled.
