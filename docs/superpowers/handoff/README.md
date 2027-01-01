# Handoff — 1 Jan 2027

Where the payments work stands, for the next session. Read this first, then `CLAUDE.md`.

## Deployed (main, Railway)

- Stripe licences for InziteAudio, key links, lost key, notices, release notes, version checks (all earlier work).
- Buy page `#buy` anchor and the corrected renewal text (`0af838b`).

## On `claude/sweet-curie-r00a06`, pushed, NOT deployed

- `55e2529`: a licence pass carries `renews` while renewal is active (the app shows "Renews on"). Safe to deploy alone.
- SaaS plans, site half: plan `docs/superpowers/plans/2027-01-01-saas-plans-site.md`, spec `docs/superpowers/specs/2027-01-01-saas-plans-design.md`.
  - Tasks 1–5 done and reviewed clean (commits `1b858cb` … `fe5e787`, 300 tests pass).
  - **Next: Task 6 (outbox sender)**, then 7 (admin), 8 (plan-app terms/privacy, shared and generic), 9 (general Inzite terms/privacy + app-specific parts).
  - Then the whole-branch final review on the most capable model, then ONE fix wave that fixes **every** deferred minor (owner: "Fix all"), then deploy.
- Ledger with every ruling, owner decision and deferred minor: `handoff/2027-01-01-saas-plans-site/progress.md`. Task briefs, reports and reviews are beside it. (The working copy of these lives in `.superpowers/sdd/…`, which is git-ignored; copy them back there to resume with the subagent-driven-development skill.)

## Owner authority in force

- "Make all the code changes and deploy as there are no paid users right now. This may change later." and "Keep going and deploy when done": deploy the site (push `main`) once the final review is clean, then PE-CC the same way. Ask again once there are paid users.
- Subagent-driven execution; site first, then PE-CC.

## Still to do after the site

1. PE-CC (`darrenmhill/PEOriginator`, new branch `claude/billing`): plan `docs/superpowers/plans/2027-01-01-saas-plans-pecc.md`. No licence keys; admins manage billing at `/org/billing`; lock + deletion after 90 days; self sign-up. Carry: treat a 502 from plan-change/plan-seats as "unknown, wait for the notice".
2. InziteAudio lifetime licence: spec `docs/superpowers/specs/2027-01-01-lifetime-licence-design.md` (decided; no plan yet). £200 incl. UK VAT = 16667 pence before VAT everywhere; includes major versions; existing subscribers upgrade the same key, no credit.
3. InziteAudio app branch `claude/release-notes` (pushed, never compiled — no Swift here): release notes, version check, `buy#buy`, expired text, "Renews on". Owner runs `swift test` and a build on a Mac, then merges.

## Owner's Stripe go-live checklist (beyond CLAUDE.md's)

- Railway: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `KEY_LINK_SECRET` (not set yet; VAT prices show only once set), and for plans `PLAN_SECRET_<SLUG>`, `PLAN_APP_ORIGIN_<SLUG>`, `PLAN_WEBHOOK_URL_<SLUG>`.
- Restricted key also needs Products (write), Subscription Schedules (write), Customer Portal sessions (write).
- Test mode checks that cannot be done here: schedule rebuilt from a subscription's inline prices; release after a `duration` phase keeps the new items; `phases.items.price.product` expand depth; a schedule on a subscription set to cancel; reuse of a `not_started` schedule; UK VAT on £166.67 rounds to exactly £200.00.
- Legal review of every terms and privacy text.
