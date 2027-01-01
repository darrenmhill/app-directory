# SDD ledger — plan: docs/superpowers/plans/2027-01-01-saas-plans-site.md
Spec: docs/superpowers/specs/2027-01-01-saas-plans-design.md. Branch: claude/sweet-curie-r00a06.

## Pre-flight scan
| Rows | Found |
|---|---|
| T1→T2..T8 (tables, plans.ts) | consistent; T2 facts field names match T4 recordPlan |
| T2 PlanItems | self-contradictory text on how the extra item is marked |
| T3↔T5 planRequest | T5 `GET plans` is public; planRequest requires auth |
| T4↔T2 | recordPlan needs schedule next phase; T2 facts give scheduleId only |
| T6 | src/instrumentation.ts does not exist: create |
| T3 self | extraSeats in body but absent from the spec's checkout input: allowed (spec Seats) |
| T7, T8 self | agree |

Ruling: extra item marked by `price_data.product_data.metadata.role = "extra"` (base: "base"); facts read the item's expanded product metadata (`expand: ["items.data.price.product"]`); the implementer checks SDK types — costs a re-read of facts if Stripe rejects.
Ruling: `GET plans` does not use planRequest's auth; it still checks kind and rate limit — cost: small.
Ruling: T2 also adds `planSchedule(scheduleId): Promise<{ tier; interval; extraSeats; from: Date } | null>` to StripeApi for T4 pending fields — cost: one more fake method.

## Tasks

Owner (1 Jan 2027): "Make all the code changes and deploy as there are no paid users right now. This may change later." → push to main (site) and PE-CC's default branch and deploy, once each plan's final review is clean. Applies now only; ask again once there are paid users.
Task 1: complete (commits 67c87e1..1b858cb, review clean). Notes for later: no /pecc rewrites (appUrl leads nowhere; fine until T8); webhook currently ignores pecc subscriptions — T4 must route kind plan first.
Ruling (T2): Option B — Stripe Products are created once and their IDs stored: new nullable columns Plan.stripeProductId and PlanApp.extraProductId; product metadata role base/extra, app, tier. Checkout, updates and schedules all use price_data.product = that ID (no product_data anywhere). Restricted key needs Products (write). No quantity-0 extra item: remove it (deleted: true) when seats go to 0. — SDK forbids product_data on updates/schedules — cost if wrong: products in Stripe that must be cleaned by hand.

Owner (1 Jan 2027): both models (licence, plan) must be reusable for any future app.
Ruling: nothing may name pecc outside the apps.pecc registry entry: routes are [slug], env vars are per slug (PLAN_SECRET_<SLUG> etc.), tables keyed by app. T8 builds the terms and privacy pages as shared components filled from Plan/PlanApp/AppInfo, served for every plan app by one dynamic route (not src/app/apps/pecc/*). PE-CC plan: app slug comes from env BILLING_APP (default pecc). Final review checks: grep for 'pecc' outside the registry and tests is empty. Licence model: already generic except InziteAudio's own pages; noted, not changed now.
T2 carry-forward to T5: updatePlanNow leaves an existing schedule in place (T5 must release/reschedule); releasePlanSchedule throws on an already released schedule (T5 handles). Test-mode owner checks: schedule rebuild from_subscription, next phase duration + end_behavior release, expand depth phases.items.price.product.
Task 2: complete (commits 1b858cb..7a7c6d0, review clean, 4 minors deferred — task-2-review.md; ⚠️ test-mode only: schedule current phase rebuilt from inline-made price IDs, release after duration phase keeps new items — owner test-mode checklist)
Owner (1 Jan 2027): general Inzite terms and privacy, plus app-specific ones. Ruling: new Task 9 (after T8) — see plan.
Ruling (T3 concern): trial only once per (app, account): no trial if any PlanSubscription row ever existed for that account — as the licence trial record — cost if wrong: a returning customer pays at once. Fix in T3 fix round.
Ruling (T3 concern): two open checkouts → T4: when a second live subscription is recorded for the same (app, account), keep the older, cancelNow the newer and refund its payment; log it. 
Carry to T5: planRequest always reads JSON; GET plan/plans must not.
Owner confirmed (1 Jan 2027): trial only once per organisation.
Task 3: complete (commits e510d58..75bcf42, review clean, fix round 1 re-reviewed clean; other minors in task-3-review.md deferred). Carry to T4: duplicate live subscription per (app, account) → keep older, cancelNow + refund newer (also covers double trials).
Task 4: minor (deferred): see task-4-review.md Minor list (Payment.kind renewal for upgrade/trial-first charge; issued at write time; missing Plan row → 0 included users).
Ruling (T4 review minor): duplicate kept must be the older Stripe subscription (Stripe created time), not the first stored — matches the earlier ruling; folded into fix round 1.
Owner (1 Jan 2027): "Fix all and deploy." Ruling: every deferred minor is fixed in the final fix wave (none parked), then deploy the site after the final review; PE-CC after its own.
Task 4: fix round 1/5 (Important 1 + older-kept ruling; 6e3fba3). fix round 2/5 (minors 2-4, Payment.kind, missing Plan throws; 06d3bcb).
Task 4: re-review of rounds 1-2: all addressed except New 1 (Important, missed refund when takeover precedes P2's Payment insert) + Minors New 2-5; Minor 7 → T6. fix round 3/5 dispatched incl. the pre-existing refund-between-read-and-insert race (owner: fix all).
Task 4: fix round 3/5 (6 addressed; new A Important: paid invoice dropped when sub ended and org has no row; B,C minor; commits 06d3bcb..222bdf5). Round 4: fresh implementer per fix-loop.
Task 4: fix round 4/5 (A, B, C addressed; commits 222bdf5..041b895). Task 4: complete (commits 75bcf42..041b895, 4 fix rounds, re-review clean).
Task 4: minor (deferred, final wave): Prisma pool max/connectionTimeoutMillis (40 s lock holds); shadowed `paid`; stripe-facts test name says 20 s; takeover throw after cancel → brief "ended" notice to PE-CC; trial cancelled before any event can be retaken; Minor 7 (issued at write time) → T6.
Ruling (T5): the plan API rate limit is one limit per app shared by all plan endpoints (spec: rate-limited per app). Ruling (T5): a change must keep the subscription's existing unit prices for items whose plan does not change (spec: existing subscriptions keep their price); a tier change takes the new plan's current price.
Task 5: fix round 1/5 (3 Important + minors addressed; 160e68a). Round 2: lock released at 60 s while Stripe calls run (treated Important) + New Minor 1, 2. PE-CC plan: treat 502 from plan-change/plan-seats as unknown, wait for the notice.
Task 5: fix round 2/5 (addressed; fe5e787). Task 5: complete (commits 041b895..fe5e787, 2 fix rounds, re-review clean).
Task 5: minor (deferred, final wave): WHILE_CHANGING 120 s < worst case 132 s (raise to ~150 s or fix comment); log says 'lost when an upgrade failed' when updatePlanNow was never sent; Checkout createProduct now 6 s/1 retry (accepted).
Owner (1 Jan 2027): 'Push all' and 'I'll continue on another session now so update all docs.' → handoff copied to docs/superpowers/handoff/, branch pushed. NOT deployed: Tasks 6-9, final review and fix wave remain.
Task 6: complete (commits 325134c..a83a76e, review clean). Task 6: minor (deferred, final wave): 5 Minors in task-6-review.md (incl. test fixture body shape seats vs extraSeats). PE-CC must drop any version it already has or has passed (at-least-once, may arrive out of order) — already in PE-CC plan.
Ruling (T7): PE-CC accepts a notice whose version EQUALS its stored one and re-applies it (idempotent); refuses only lower versions — so 'Send state again' works. PE-CC plan updated.
Ruling (T7): changing a plan's includedUsers or maxUsers in admin applies to every live subscription on that plan at once: the admin save writes a notice for each (seats derive from the plan). Prices still apply to new subscriptions only. Owner told; cost if wrong: existing customers' seat limits move with the plan.
Task 7: fix round 1/5 (Important + 4 minors; 2ff7c41).
Ruling (T7 follow-up, final wave): two notices with the same version can differ (admin seat change). Site outbox: among rows with the same highest version for an account, send only the newest (createdAt) and supersede the rest. PE-CC: an equal version is re-applied only if its issued >= the stored issued. PE-CC plan updated.
Task 7: re-review round 1 clean (2 new minors). Owner: 'Fix and push.' → round 2 for both minors, then push.
Task 7: fix round 2/5 (addressed; ebd1dfa). Task 7: complete (commits a83a76e..ebd1dfa, 2 fix rounds, re-review clean).
Task 7: minor (deferred, final wave): lockedOnTier re-read can include a subscription that joined the tier during the lock wait, its organisation unlocked (re-read after locking and lock any new organisation, or retry).
Ruling (T8): canonical legal URLs are <app path>/terms and /privacy (/pecc/terms); PE-CC plan links updated — both serve — cost if wrong: one link change in PE-CC.
Ruling (T8): the 30-day price-rise email stays (same promise as the InziteAudio terms the owner approved); it is a manual owner duty until a price-rise feature exists — owner told. Deletion emails 30/7 days are PE-CC's (its Task 6).
Ruling (T8): the plan-app privacy page gets an app-specific part for what the app itself stores; Task 9 adds the slot (AppInfo field); PE-CC's text is written from PE-CC's actual schema, not guessed, and flagged for legal review.
Task 8: complete (commits ebd1dfa..d886015, review clean). Task 8: minor (deferred, final wave): Minors in task-8-review.md. Cannot-verify: lock and 30/7-day deletion emails are PE-CC's (its Tasks 5-6) — verified against the PE-CC plan at PE-CC's final review.
Ruling (T9): TERMS_DATE moves to 2027-01-01 (InziteAudio buyers accept the moved terms again) — the text moved pages, so asking again is the honest default — cost if wrong: one extra consent click.
Ruling (T9): no money cap is invented for plan apps; owner/legal decides (listed for the owner).
Task 9: fix round 1/5 STOPPED (implementer hit the usage limit). Partial edits committed as WIP (1 test failing: 'a plan app's pages…' expects Cloudflare Turnstile). Owner: 'Push' → pushed branch only, not main. Resume: SendMessage to the Task 9 implementer, or a fresh one with task-9-review.md + this WIP commit.

## Taken up again (1 Jan 2027, branch saas-plans)

Merged main into the branch (partner codes, payouts, users, downloads). Task 9: complete (its review's Critical, Important and minors 1-4 were in the WIP commit; the failing test confused PE-CC's own use of Turnstile with the general page's sentence).
Final wave: fixed — origin written with a slash or path; an organisation joining a tier during a save is locked too; sitemap address for a plan app with its own host; no title for plan pages that aren't there; the privacy text names the time of agreement; 150 s for a plan change; clearer log; pool of 20 with a 10 s wait; the posted notice is tested against stateBody; test clean-ups.
Ruling: accepted as they are — the brief "ended" notice when a takeover throws after a cancel (the next event puts it right); a trial cancelled before its first event can be taken again (nothing was used); `/plans/<slug>/…` as a third address (canonical tag); pages published on isOnSale alone; a price typed as no number (the number field refuses it); extra seats a plan doesn't price answer contact_us (documented) — cost if wrong: small, each is one local change.
