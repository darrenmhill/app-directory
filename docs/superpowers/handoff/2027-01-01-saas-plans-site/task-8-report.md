# Task 8: terms and privacy pages for plan apps

## Implemented (commit d886015, not pushed)
- One route each for every `kind: "plan"` app: `src/app/plans/[slug]/{terms,privacy}/page.tsx`, reached by rewrites (`planRewrites` in `src/lib/apps`, added in `next.config.ts`) at `<app path>/terms|privacy` AND `/apps/<slug>/terms|privacy`.
- `src/components/plan-legal/{terms,privacy}.tsx`, filled from AppInfo, Plan, PlanApp; shared layout and metadata in `plan-legal/page.tsx` (own "Last changed on" date, 1 January 2027).
- `src/lib/plans/legal.ts`: 404 until a plan of the app is on sale; sitemap entries only then (also left out if the database is unavailable).
- CLAUDE.md: route row and one Plans bullet.

## Judgement calls
- Two addresses: the brief says `<app path>` (`/pecc`), but the spec and the PE-CC plan (sign-up links `{BILLING_URL}/apps/pecc/terms`) say `/apps/<slug>`. Both serve; canonical and sitemap use `<app path>`.
- `COMPANY` is imported from `src/app/apps/inziteaudio/legal-page` (the exact sentence, not retyped). Task 9 replaces it.
- The InziteAudio `LegalPage` uses InziteAudio's colours and terms date, so there is a small plan layout rather than a change to that file.
- Only plans on sale are listed; a plan that is not self-service shows "by agreement", no price.
- The privacy page also carries rights/ICO, legal bases and recipients (copied in style from InziteAudio) so that it stands alone; Task 9 moves them.
- One added sentence under Cancelling: "This does not take away any right the law gives you." No liability or law clauses (Task 9).

## TDD evidence
- RED: `DATABASE_URL=...app_test npx tsx --test tests/legal.test.ts` before the pages existed: `Error: Cannot find module '../src/app/plans/[slug]/privacy/page'` (expected: not written yet). This shows the file could not load, not each assertion failing on its own.
- GREEN: same command: 10 tests, 10 pass.

## Verification
- `npm test`: 349/349 pass. `npx tsc --noEmit`: clean. `npm run lint`: 0 errors, 8 warnings, none in this task's files that the output showed.
- `npm run build`, then `next start` against a temporary database (dropped afterwards): all four plan addresses 404 with no plan, 200 with one; sitemap lists the two `/pecc` pages then; title and canonical correct; `/audio/terms` unchanged.

## Concerns for the owner / lawyer (drafts)
- The privacy page covers subscription and billing only. It says nothing about the data people put INTO the plan app (accounts, names, content, any AI or third-party processing), because this repo doesn't know it. PE-CC links to this as its privacy policy, so that has to be added before the first sale.
- Terms likewise have no acceptable-use, liability or law clauses until Task 9.
- The 30/7-day emails, the lock and the 90-day deletion are promises the app (PE-CC) must keep; nothing on this site does them.
- The price-rise clause promises 30 days' email; no feature here sends it yet (price rises for existing subscriptions are parked).
