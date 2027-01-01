# Task 9 report: general terms and privacy

## Implemented
- `/terms` and `/privacy` (general), linked from the home page footer and listed in the sitemap.
- InziteAudio and plan-app pages keep only app text, link the general page (absolute URL for an app with its own `host`), and say they win where they differ.
- `COMPANY` moved to `src/lib/company.ts`; page layout to `src/components/legal-page.tsx` (`SiteLegalPage`).
- `AppInfo.privacyAppData`, set for PE-CC, rendered only when set.
- InziteAudio download acceptance (terms page box, download dialog) now names the general terms too.
- `TERMS_DATE` 2026-12-31 -> 2027-01-01, so downloaders accept again.
- CLAUDE.md: new "Terms and privacy" section and route row.

## TDD
- RED: `npx tsx --test --test-concurrency=1 tests/legal.test.ts` -> MODULE_NOT_FOUND (general pages did not exist), 0 pass / 1 fail.
- GREEN: same command, 17/17.
- `npm test`: 356/356. `npm run build`: ok (`/terms`, `/privacy` static). ESLint: 0 errors, 8 warnings (none introduced by this change).
- Not done: no browser check of the pages.

## Where moved text is not word for word (review these)
- Acceptance: "you agree to them" -> "you agree to both".
- "Who else sees it": InziteAudio's version lacked Stripe; the general page uses the plan pages' version, which adds "Stripe for payments, ".
- InziteAudio "Messages" split: general has "...use it to answer you"; app page has new "We also use what you write to us to improve the app."
- Turnstile sentence: general uses InziteAudio's "The form uses..." (plan pages said "The contact form uses...").
- "Why we may use it" and "Messages for as long as..." split from mixed sentences (capitalisation only).
- InziteAudio "Changes and law": the change sentence stays whole on the app page; general has its first half plus the law sentences.
- InziteAudio money cap stays on the app page, with a new lead sentence so that "app page wins" cannot be read as overriding the consumer-rights carve-out.
- InziteAudio privacy "Write to us" (rights) now goes to /contact, not the app's support form.
- New sentences: general intros and precedence; "Stripe Tax works out any VAT for your country."; "Each app's own privacy policy says how long we keep the rest."

## For legal review
1. Plan apps now have the general liability text but NO money cap (the only cap is the licence one).
2. `privacyAppData` for PE-CC (from peoriginator/prisma/schema.prisma only): `src/lib/apps/index.ts`.
3. "Only the companies that run our service... Stripe, Railway, Cloudflare, email provider" now covers PE-CC's own data. The schema shows AI models, a local model server and Companies House; the AI provider(s) are not named as recipients and may make "Only" untrue.
4. PE-CC data put in by organisations about third parties: Inzite may be processor, not controller. The texts say Inzite "is responsible"; no processor terms / DPA, and no lawful basis for data about third parties.
5. PE-CC research also keeps public-register and web-sourced personal data; no retention period stated beyond the 90-day deletion after a lock.
6. CountSharp and RealmQuest static privacy pages do not link the general pages (not in scope), although the general page says it covers every app sold here.

## Other
- `docs/superpowers/plans/2027-01-01-saas-plans-pecc.md` was already modified before this task; left uncommitted. Not pushed.
