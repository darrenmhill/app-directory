# Task 9 review (d886015..63f380b)

### Spec Compliance

- ❌ Issues found:
  - The general privacy policy's "Who else sees it" (src/app/privacy/page.tsx:292) says "**Only** the companies that run our service for us: Stripe, Railway, Cloudflare, and our email provider". The PE-CC privacy page links to it, wins only where it differs, and names no recipients of its own. Task 9 also widened the PE-CC page to "about PE-CC and your subscription to it" (src/components/plan-legal/privacy.tsx:442) and added PE-CC's own data (src/lib/apps/index.ts:549-557), so that "Only" now covers PE-CC's data and is untrue. This breaks the global constraint. See Critical 1.
  - Lost meaning: the app pages no longer say how they themselves are changed. The InziteAudio privacy page's "If we change this policy, the new one will be here with its date." and the plan privacy page's copy of it now live only on /privacy, where "this policy" means the general one (src/app/privacy/page.tsx:295). See Minor 1.
- ⚠️ Cannot verify from diff:
  - Whether PE-CC's production deployment has each provider below turned on. Only the owner can confirm that.
  - Whether CLAUDE.md's plan-app route row, from Task 8, still matches.

### Sentence-by-sentence check (old InziteAudio terms and privacy → where each is now)

- Terms intro, the company sentence: now the general intro, word for word. "you agree to them" became "you agree to both". OK.
- "If something goes wrong": both carve-out sentences and "Beyond that…" are in the general terms word for word. The £50 cap stays on the app page, with a new lead sentence tying it to the general carve-out. OK.
- "Changes and law": the change sentence stays whole on the app page. Its first half and both law sentences are in the general terms. OK.
- Privacy intro, "COMPANY, is responsible…": in the general intro. OK.
- Payments: "Your card details go to Stripe and never reach this site." and the Stripe privacy link are in the general page word for word. OK.
- Messages: split into "…use it to answer you" (general) and "We also use what you write to us to improve the app." (app). "It also reaches us by email." is in the general page. Same meaning. OK.
- The website: the hosting and providers sentence, the Turnstile sentence and "no advertising or analytics cookies" are in the general page. "We count downloads…" and the light/dark sentence stay on the app page. OK.
- "Why we may use it" and "How long we keep it": split. The clauses are unchanged. OK.
- "Who else sees it": moved, and "Stripe for payments" added. For InziteAudio this is truer than before. OK for InziteAudio, not for PE-CC (Critical 1).
- "Your rights": word for word. The link moved from `${home}/support` to `/contact`, with the same meaning. OK.
- "Changes" (privacy): see Minor 1.

### Strengths

- The split is careful and close to word for word.
- `COMPANY` is moved to a neutral module (src/lib/company.ts), so plan pages no longer import from an InziteAudio file.
- `generalPage` handles apps on their own host (src/lib/apps/index.ts:581), and a test covers it (tests/legal.test.ts:768).
- `TERMS_DATE` is moved to 2027-01-01 (src/lib/apps/legal.ts:601). The download dialog and the accept box name the general terms too (first-opening.tsx:115, terms/page.tsx:234).
- `privacyAppData` is rendered only when set, and tested both ways (tests/legal.test.ts:755).
- No invented liability cap for plan apps. No plan app is named outside the registry and tests.
- The implementer's report lists its own legal gaps honestly.

### Issues

#### Critical (Must Fix)

1. **src/app/privacy/page.tsx:292 with src/components/plan-legal/privacy.tsx:434-456: untrue statement about where PE-CC data goes.**
   - PE-CC sends data to outside services, checked in /home/user/peoriginator:
     - `grep -rli anthropic src`: draft-letter and accounts routes, jobs/worker, credentials.ts.
     - `ORG_CRED_KEYS` in src/lib/settings.ts:38.
     - `RESEND_API_KEY`.
   - The services:
     - Anthropic, which gets company and people research and letter drafts.
     - Brave Search.
     - Beauhurst.
     - OpenCorporates.
     - Crunchbase.
     - Creditsafe.
     - Companies House.
     - CRO (Ireland).
     - An Ollama or search proxy, which may be the organisation's own.
     - Resend for email.
   - PE-CC's page only says "PE-CC uses AI models…" (index.ts:557). So the general "Only Stripe, Railway, Cloudflare, email provider" stands for it, and is false.
   - How an app should declare its own processors:
     - Make the app data structured and require recipients whenever data is declared, for example `privacy?: { holds: string[]; sharedWith: string[] }` on `AppInfo`, with named companies and what each gets.
     - Render `sharedWith` as the app page's own "Who else sees it", which then wins.
     - Reword the general sentence so it isn't exhaustive for apps: for this site and payments, only Stripe, Railway, Cloudflare and our email provider; each app's policy names any others that app uses.
   - Add tests:
     - The PE-CC policy renders every `sharedWith` entry.
     - Every plan app that declares data declares recipients.
   - The owner must confirm which providers are live in production, and PE-CC's own hosting. List none that aren't.

#### Important (Should Fix)

1. **src/app/privacy/page.tsx:286 with index.ts:553-555: for PE-CC, the controller and lawful-basis statements are untrue or missing.**
   - The policy says Inzite "is responsible for this information". It now covers data organisations put in about third parties (contacts, advisers, directors), where Inzite is more likely a processor.
   - "Why we may use it" gives no basis for processing data about people who are not customers: research on founders and directors from public registers and the web.
   - No retention is given for that research beyond the 90 days after a lock.
   - The page states these as fact. At the least, the app's entry needs its own basis and retention lines, or the page must not claim to cover this data until the lawyer settles it.
   - This is flagged for legal review in the report, but it is text now published.

#### Minor (Nice to Have)

1. src/app/privacy/page.tsx:295 and src/app/terms/page.tsx:351: "this policy" and "these terms" now mean the general page only. The app privacy pages and the plan terms say nothing about their own changes. Fix by writing "If we change this policy or an app's, the new one will be there with its date", or by keeping a one-line Changes section on each app page.
2. tests/legal.test.ts:717: `"never reach this site and"` appears on no page, so its `lacks` check can never fail. Use `"Your card details go to Stripe and never reach this site."`, the old InziteAudio sentence.
3. src/app/privacy/page.tsx:289: the heading "Messages and emails" says nothing about the emails we send (key links, notices, plan emails). The brief listed "emails".
4. src/app/privacy/page.tsx:286 says the policy covers "every app we sell here". The static CountSharp and RealmQuest policies don't link it. This is noted in the report, and is harmless while those apps aren't sold here.

### Assessment

**Task quality:** Needs fixes

**Reasoning:** The split is faithful and well tested. But the general privacy page's exhaustive "Only …" list is now inherited by PE-CC's policy, which covers data sent to Anthropic and several data providers. That makes a published privacy statement untrue, against the global constraint.
