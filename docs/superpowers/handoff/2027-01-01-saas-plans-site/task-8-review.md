# Task 8 review: terms and privacy pages for plan apps (ebd1dfa..d886015)

### Spec Compliance

- ✅ Spec compliant. Every clause in the spec's Terms list (spec lines 109-118) is in `src/components/plan-legal/terms.tsx`:
  - Plans, included users, price per extra user, before VAT, VAT for the customer's country: `terms.tsx:290-299,314`. The prices come from `Plan` through `priceFor` and `isSelfService`, the functions checkout uses (`checkout.ts:84-89`). So the terms show no price that checkout won't sell. A plan that isn't self-service shows "by agreement" with no price (test `legal.test.ts:504`). An extra-user price is shown only where `extraPence !== null` and `maxUsers > includedUsers`, the same rule as checkout's `tooMany`.
  - Monthly or yearly, renews automatically, shortest period one month: `terms.tsx:315`.
  - Upgrades, more seats and month→year at once and pro rata; downgrades, fewer seats and year→month at the end of the paid period with no refund or credit: `terms.tsx:317`. Seats are bought explicitly (removing a member doesn't reduce them): `terms.tsx:317`.
  - Trial shown only when `trialDays > 0`; card charged when it ends unless cancelled; once per organisation: `terms.tsx:305-307`. This matches `checkout.ts` (`hasSubscribed` → 0 trial days). Stripe's default `payment_method_collection` takes the card ("We take your card at the start").
  - Price rise: email at least 30 days before, turn renewal off. The words are identical to the approved InziteAudio terms (`src/app/apps/inziteaudio/terms/page.tsx:21`), per the controller's ruling.
  - Lock, members see only the subscription page, nothing runs, data deleted 90 days after the lock, emails 30 and 7 days before, paying again restores access and cancels the deletion: `terms.tsx:320`.
  - Cancelling at the end of the paid period through the Stripe customer portal: `terms.tsx:319`.
  - Enterprise and more than `selfServeMaxUsers`: by agreement, Contact us: `terms.tsx:321`.
  - Privacy names Stripe as payment processor and the 90-day deletion: `privacy.tsx:261,266`.
- ✅ Controller rulings: shared components filled from AppInfo, Plan and PlanApp. The pages are at `<app path>/terms|privacy` (canonical, `page.tsx:239`) and also at `/apps/<slug>/…` (`apps/index.ts:346-350`). They answer 404 and stay out of the sitemap until a plan is on sale (`legal.ts:12-13,17-18`, `sitemap.ts:193`). They use the section-array pattern. The COMPANY sentence is imported, not retyped (`terms.tsx:282`). The privacy page covers billing only.
- ✅ Global constraints: no plan app is named outside `src/lib/apps/index.ts` and tests (the components take `app.name`/`app.path`; test `legal.test.ts:522-534` proves it with a second app). Prices are shown as "£X + VAT a month/year" (`terms.tsx:294`). CLAUDE.md has a route row (line 43 of the diff) and a Plans bullet naming both addresses.
- ⚠️ Cannot verify from the diff: the 30/7-day emails, the lock and the 90-day deletion are promises only the plan app (PE-CC) can keep. Nothing on this site does them; the PE-CC plan must. The 30-day price-rise email has no sender yet (price rises parked); the implementer's report says so. "Billing page in {app}" (`terms.tsx:317,319`) assumes every plan app has a Billing page; true for PE-CC per spec line 36.

### Statements the software does not (yet) do
- Emails 30 and 7 days before deletion, the lock and the deletion itself (`terms.tsx:320`, `privacy.tsx:266`): PE-CC's job, not this site's.
- Price-rise email 30 days before renewal (`terms.tsx:318`): no feature sends it. Accepted by ruling (same promise as InziteAudio).
- "The contact form uses Cloudflare Turnstile" (`privacy.tsx:263`): true only when both Turnstile keys are set. Copied from InziteAudio.
- Everything else I checked matches the code: what the app sends at checkout and changes (`{account,email,tier,interval,extraSeats}`), what is kept per subscription, and what is kept per payment (Payment fields: email, amountPence, taxPence, currency, country, refundedPence, kind, createdAt, Stripe invoice/PI/charge IDs; `prisma/schema.prisma:126-151`).

### Checks run (named risks)
- Price/limit parity with checkout: read `src/lib/plans/checkout.ts:75-95`. It applies the same `isOnSale`, `priceFor`, `isSelfService` and extra-seat rules. Admin refuses an on-sale plan with no price (`src/lib/plans/admin.ts:35`), so `planLine` can't print an empty price.
- Rewrites shadowing routes: `src/app/apps` holds only `inziteaudio`, `public/` has no `pecc` or `plans`, and licence `routes()` are built only for `licenceApps()`. No collision; `/audio/terms` is unchanged (the report checked this and the existing test still passes).
- Escaping: plan names and app names reach React only as text children or template strings in text (`terms.tsx:299,314`, `page.tsx:220-225`). There is no `dangerouslySetInnerHTML`, so React escapes them.

### Strengths
- Terms reuse checkout's own price helpers (`priceFor`, `isSelfService`), so the terms and what is sold can't drift apart.
- Tests check the exact rendered sentences, including "no price for a Contact-us plan", "a withdrawn plan is not listed", "trial only with trialDays" and "a second plan app with no PE-CC text". They use the real route components and the real `next.config` rewrites.
- The sitemap degrades to empty on a database failure, like the existing date lookup (`sitemap.ts:192-193`).

### Issues

#### Critical (Must Fix)
None.

#### Important (Should Fix)
None.

#### Minor (Nice to Have)
- `src/lib/apps/index.ts:346-350` / `src/lib/plans/legal.ts:391`: `planRewrites` ignores `host`, but the sitemap uses `appUrl(app)`, which becomes `https://<host>` once a plan app has a `host`. It would then list `https://<host>/terms`, which no rewrite serves. Not reachable today (pecc has no host). Either use `${SITE}${app.path}` or give the rewrites a `has` host condition when host support is added.
- `src/app/plans/[slug]/*/page.tsx`: the pages are also reachable directly at `/plans/<slug>/terms` (a third address). The canonical tag covers SEO; harmless.
- `planLegalMetadata` returns a title even when the page then 404s (`page.tsx:233-240`). Cosmetic.
- `privacy.tsx:261`: the list of what is kept with a subscription leaves out the consent time (`consentAt`), which checkout records.
- `terms.tsx:282`, `privacy.tsx:249`: the shared components import `COMPANY` from an app route module (`@/app/apps/inziteaudio/legal-page`). Acceptable until Task 9 replaces it, per the ruling.
- The pages publish on `isOnSale` alone, even if Stripe or the plan secret is missing (checkout would then answer 503 `not_on_sale`). This follows the brief as written.
- Test evidence: RED was a module-not-found error, not individual assertion failures (the report says so itself). Lint reported 8 warnings, which the report says are not in this task's files.

### Assessment

**Task quality:** Approved

**Reasoning:** The terms cover every spec clause and owner decision, and their prices come from the same helpers checkout uses. The 404-until-on-sale gate and the sitemap gating are tested, and no app is named in the shared code. The remaining items are cosmetic, or promises the plan app itself must keep.
