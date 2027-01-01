### Spec Compliance

- ✅ Spec compliant (diff 67c87e1..1b858cb)
  - `AppInfo.kind` and the `pecc` entry with neutral licence fields: `src/lib/apps/index.ts:707,738-752`.
  - The four tables and nullable `Payment.planSubscriptionId` with `SetNull` match the brief field for field: `prisma/schema.prisma:156-158,181-257`. Additive only (new tables, one nullable column), so `db push` loses nothing.
  - The six functions have the briefed signatures and behaviour: `src/lib/plans/plans.ts:929-952` (diff lines).
  - Step 1 cases are all tested: `tests/plans.test.ts` (5/5, 6/5, null; price cases; `ended` ignored).
  - CLAUDE.md section, four tables and three env vars: `CLAUDE.md`, "Plans (web apps)".
- ⚠️ Cannot verify from diff (later tasks): licence sessions getting `metadata.kind: "licence"` (plan Task 3) and webhook routing by kind (Task 4). Until Task 4, a `pecc` subscription event is ignored (`src/lib/payments/webhook.ts` `ourSubscription`), which is harmless while nothing can create one.

### Checks run
- Named risk: a missed site that treats `pecc` as a licence app. Grepped `findApp`, `apps[`, `apps.`, `lib/apps` across `src` and `next.config.ts`. The remaining `findApp`/`apps` uses are name lookups, per-licence lookups (no `pecc` licence can be made: `issue` refuses), InziteAudio pages, or `/admin/payments`, where the spec wants plan apps. `/api/apps/[slug]/update` and release download find no `pecc` release, as releases POST refuses it. No missed guard found.
- Brief vs spec on tables: the only difference is `stripeSubscriptionId @unique` (brief) for `@@index` (spec), which is safe on a new table.
- Tests and type check were not re-run; the report's results are taken as given.

### Strengths
- One `licenceApps()` / `findLicenceApp()` pair instead of `kind` checks repeated at each call site (`src/lib/apps/index.ts:770-776`).
- Guards go beyond the brief's named list (support messages, lost key, `issue`, webhook).
- The checkout test stores sellable terms for `pecc` and still expects 404, so it tests the guard itself and not the missing price.
- `plans.ts` is small, with one responsibility.

### Issues

#### Critical (Must Fix)
None.

#### Important (Should Fix)
None.

#### Minor (Nice to Have)
- `src/lib/plans/plans.ts` (comment on `liveSubscription`): "at most one subscription that hasn't ended" is not enforced by the schema. The checkout and webhook tasks must guard concurrent checkouts themselves (review focus: never a second Stripe subscription), or the comment should say it is a rule the callers keep.
- `tests/plans.test.ts`: only the `issue` and checkout guards are tested. Nothing pins `/api/licence/check`, `/release`, `/api/messages`, lost-key, admin terms/licences/releases or the sitemap against a later switch back to `findApp`.
- `CLAUDE.md` "Environment Variables" table: the `PLAN_*` variables appear only in the Plans section. A row or pointer in the table would match the file's style.
- `CLAUDE.md` "Plans (web apps)": the plan API, return-origin check and change messages are described as if built. Confirm this once the later tasks land.

### Assessment

**Task quality:** Approved

**Reasoning:** The schema and helpers match the brief, the migration is additive, and a call-site search found no licence path still open to the plan app. The remaining points are small and none blocks the next task.
