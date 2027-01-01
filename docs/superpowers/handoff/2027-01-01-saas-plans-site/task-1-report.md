# Task 1 report: registry, tables, plan settings

Status: DONE_WITH_CONCERNS. Commit `1b858cb` "Plans: plan app registry, tables and plan settings" (not pushed).

## Done
- `src/lib/apps/index.ts`: `AppInfo.kind`, the `pecc` entry (neutral licence fields), `licenceApps()`, `findLicenceApp()`.
- Plan app kept out of: home page app list, sitemap, next.config routes, admin apps terms (GET/PUT), admin licences (API and selects), admin releases (POST and select), admin overview, licence check and release, support form (`/api/messages`), lost-key, checkout, `issue()`, webhook `ourSubscription`.
- `prisma/schema.prisma`: `PlanApp`, `Plan`, `PlanSubscription`, `PlanNotice`, nullable `Payment.planSubscriptionId` (`onDelete: SetNull`).
- `src/lib/plans/plans.ts`: `planSettings`, `listPlans`, `findPlan`, `isSelfService`, `priceFor`, `liveSubscription`.
- CLAUDE.md: "Plans (web apps)" section and the app-list line.
- `tests/plans.test.ts`: 7 tests.

## TDD
`export DATABASE_URL="postgresql://postgres@localhost:5433/app_test?host=/var/tmp/pgtest"`

RED, `npx tsx --test tests/plans.test.ts` before the code:
`Error: Cannot find module '../src/lib/plans/plans'` ... `not ok 1 - tests/plans.test.ts`

The first run after the code failed 7/7 in the `beforeEach` hook because Postgres was not running (`P1001: Can't reach database server`). Started it with `pg_ctl`.

GREEN, after `npx prisma db push` ("Your database is now in sync", no `--accept-data-loss`):
- `npx tsx --test tests/plans.test.ts`: `# tests 7  # pass 7  # fail 0`
- `npm test`: `# tests 196  # pass 196  # fail 0`
- `npx tsc --noEmit`: exit 0
- `npm run lint`: `8 problems (0 errors, 8 warnings)`

## Files
CLAUDE.md, next.config.ts, prisma/schema.prisma, src/lib/apps/index.ts, src/lib/plans/plans.ts (new), tests/plans.test.ts (new), src/app/page.tsx, src/app/sitemap.ts, src/app/admin/{licences,releases}/page.tsx, src/app/api/admin/{apps,licences,overview,releases}/route.ts, src/app/api/apps/[slug]/lost-key/route.ts, src/app/api/licence/{check,release}/route.ts, src/app/api/messages/route.ts, src/lib/licensing/index.ts, src/lib/payments/{checkout,webhook}.ts

## Concerns / notes for later tasks
- `next.config.ts` makes no `/pecc` rewrites, so later `/apps/pecc/terms` and `/privacy` pages are served at those addresses, as the spec names them. It also means `apps.pecc.path` (`/pecc`) leads nowhere yet; don't link to `appUrl(apps.pecc)`.
- `/admin/payments` (filter and API) still includes PE-CC on purpose: the spec lists plan payments there.
- The webhook now treats a subscription with `metadata.app = pecc` as not a licence and ignores it. The task that routes by `metadata.kind` must add the plan branch before this.
- The update and release-download endpoints are unchanged: no release can be uploaded for `pecc`, so it answers as an unknown slug does.
- `PlanSubscription.stripeSubscriptionId` is `@unique` (brief), where the spec says `@@index`; the table is new, so `db push` is safe.
- The `pecc` tagline ("Plans for PE-CC, a web app") is a placeholder; nothing shows it now.
- `next build` was not run.
