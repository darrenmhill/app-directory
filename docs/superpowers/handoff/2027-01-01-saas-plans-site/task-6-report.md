# Task 6: Outbox sender — report

**Status:** DONE. Commit `a83a76e` (not pushed).

## What I built

- `src/lib/plans/outbox.ts`
  - `sendDue(now, post)` → `{ sent, failed }`.
    1. It picks the apps that have due notices and checks each one's URL. Apps with no valid URL aren't taken at all, so they can't fill the 50-row batch and hold up another app's notices. This was a bug I found in self-review; a test covers it.
    2. A short transaction takes an advisory lock, so claims happen one run at a time. It then reads up to 50 due rows (`sentAt IS NULL AND nextAttemptAt <= now AND lastError IS DISTINCT FROM 'gave up'`) `FOR UPDATE SKIP LOCKED`.
    3. For each organisation it locks all unsent rows, highest `version` first:
       - The older rows are marked `sentAt = now` with `lastError: "superseded by version N"`.
       - If the newest row is due: older than 3 days means `lastError: "gave up"`, left unsent and logged. Otherwise it is claimed by setting `nextAttemptAt = now + 60 s` (a lease).
    4. After the transaction commits, the claimed rows are sent in parallel.
       - 2xx: `sentAt = now`, `lastError = null`.
       - Anything else, or an error thrown: `attempts + 1`, `nextAttemptAt = now + min(60 s·2^attemptsBefore, 1 h)`, `lastError` set to `HTTP <status>` or the error message.
       - The failure update is written only while `sentAt` is still null, so it never overwrites a row another run has just superseded.
  - `issue()` (binding note 1): the body is the stored JSON with `issued` set to the send time, in seconds. All other fields and the key order are unchanged, so the format is the same as `stateBody`/GET plan. It is signed with `signState` at send time.
  - `webhookUrl()` (binding note 2): reads `PLAN_WEBHOOK_URL_<SLUG>` through `planEnv`. Only `https:` is accepted, or `http:` when `NODE_ENV === "test"`. If the URL is missing or invalid, the rows stay untouched and uncounted, and each run logs one warning per app that names the exact variable.
  - `postNotice`: `fetch` POST with `Content-Type: application/json`, `X-Inzite-Signature`, `redirect: "error"` and `AbortSignal.timeout(10_000)`. It answers the status.
  - `startOutbox()`: a `setTimeout` chain. Each run starts 30 s after the previous one ends, so runs never overlap. The timer is `unref`'d and started once per process (a `globalThis` flag).
- `src/instrumentation.ts` (new): `register()` calls `startOutbox()` only when `NEXT_RUNTIME === "nodejs"`, and not when `NEXT_PHASE === "phase-production-build"` or `NODE_ENV === "test"`. I followed `node_modules/next/dist/docs/app/{api-reference/file-conventions,guides}/instrumentation.md`: the file goes in `src/`, and `register` is called once per server start. The Node-only code is loaded with a dynamic import inside the runtime check, the pattern the docs recommend.
- `src/lib/plans/api-auth.ts`: `planEnv` also takes `PLAN_WEBHOOK_URL`. I added `planEnvName` so the log can name the variable.
- `CLAUDE.md` (Plans section): the URL rule for `PLAN_WEBHOOK_URL_<SLUG>`, and a new Outbox bullet covering the timer, the claim, superseding, the POST (the exact body with `X-Inzite-Signature`, `issued` at send time, no redirects, 10 s), the retry rule and giving up.

**Superseded, and why `lastError`:** I didn't add a column. `db push` would allow a nullable one, but the row already records everything needed. `sentAt` set means it's done, and the text says which version replaced it. The app drops older versions anyway.

**Giving up** goes by `createdAt` (when the notice was written), measured against `now`. It happens only when a send would otherwise be attempted, so rows for an app with no URL are never given up: once the URL is set, the newest state goes out. A newer notice for the organisation is still sent after an older one was given up.

## Tests: `tests/plan-outbox.test.ts` (17 tests)

- Success: the body equals the stored one except `issued = now`, with the same key order. The signature verifies with the public key, the stored body is kept, and the row is never sent again.
- Not yet due.
- A 500 is retried after 1 minute, then 2 (and not before).
- A thrown error counts as a failure and records its message.
- The wait is capped at 1 h (attempts 6 → 7).
- Two versions for one account give one POST with the newer; the older is superseded; another account is unaffected.
- An older due notice is superseded by a newer one still waiting for its retry.
- Give-up after 3 days: left unsent, marked "gave up", logged once, never retried. A newer notice is still sent afterwards.
- No URL: nothing sent or counted, one log; once the URL is set, the newest goes.
- An app without a URL never holds up another app (60 rows for the other app ahead of it).
- https only: http is refused in production and accepted in test, and an invalid URL is refused.
- Two concurrent `sendDue` calls: 20 accounts, each posted exactly once.
- At most 50 rows a run.
- `retryWait` values.
- `postNotice` against a local http server: the method, content type, signature header, exact body and status.
- `postNotice` rejects a 307 and never follows it.

## TDD evidence

- **RED:** `DATABASE_URL=… npx tsx --test tests/plan-outbox.test.ts` failed with `Error: Cannot find module '../src/lib/plans/outbox'`, as expected because the module didn't exist yet.
- **GREEN:** the same command gave `# pass 13 # fail 0`, then 17/17 after adding the postNotice and starvation tests.
- **The concurrency test really guards the claim:** with the 60 s lease removed (`data: {}`), it fails (`not ok 12 - two runs side by side never send a notice twice`).
- **The starvation test catches the bug:** against the code before the fix it fails (`not ok 11 - an app without a URL never holds up another app's notices`), and it passes after.

## Verification

- `DATABASE_URL="postgresql://postgres@localhost:5433/app_test?host=/var/tmp/pgtest" npm test`: `# tests 317 # pass 317 # fail 0`, and the outbox's output is pristine (its warnings are mocked in the tests).
- `npx eslint` on the changed files: clean. `npx tsc --noEmit`: clean. `npm run build`: exit 0.
- **The built server:** with a temporary log (since removed), `node .next/standalone/server.js` printed `register nodejs undefined production` once at start. With one due notice and no URL, the log `[Plans] Notices to pecc wait: PLAN_WEBHOOK_URL_PECC is not set` appeared after about 30 s, so the timer runs. `register` was not called during `next build` (no log line); the `NEXT_PHASE` guard stays in case prerendering ever calls it. The outbox code is not in the middleware (edge) bundle.

## Files

- `src/lib/plans/outbox.ts` (new)
- `src/instrumentation.ts` (new)
- `tests/plan-outbox.test.ts` (new)
- `src/lib/plans/api-auth.ts`
- `CLAUDE.md`

## Concerns / notes

- Delivery is at-least-once. If a run dies mid-send, the claimed row is sent again after its 60 s lease. A run can also send v2 at the same moment as another run's in-flight v1, so the app may see v1 after v2. Both are fine because PE-CC drops older or equal versions, but PE-CC must be idempotent on `version`.
- `planState` still sets `issued` when the notice row is written. That stored value is now ignored, because the outbox overwrites it at send time; GET plan sets it at read time as before.
- While an app has due notices but no URL, the 30 s timer logs one warning per run. That is intended ("log once per run"), but it will be noisy in production until the URL is set.
- Notices are given up after 3 days without a send. The app recovers through its daily reconcile (GET plan), as the spec intends.
