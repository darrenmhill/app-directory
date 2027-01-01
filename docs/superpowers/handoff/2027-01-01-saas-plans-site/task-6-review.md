# Task 6 review — Outbox sender (325134c..a83a76e)

### Spec Compliance

- ✅ Spec compliant.
  - `sendDue(now, post)` → `{ sent, failed }`; up to 50 rows, `sentAt IS NULL AND nextAttemptAt <= now`, `FOR UPDATE SKIP LOCKED` (src/lib/plans/outbox.ts:203-215).
  - Highest version per account sent, older unsent rows marked `sentAt` + `lastError: "superseded by version N"` (outbox.ts:225-238).
  - 2xx → `sentAt` (outbox.ts:271-274); else `attempts+1`, `nextAttemptAt = now + min(60 s·2^attempts, 1 h)`, `lastError` (outbox.ts:157, 280-283). Matches GLOBAL "1 min doubling to 1 h".
  - Give-up after 3 days: left unsent, `lastError: "gave up"`, logged (outbox.ts:240-244).
  - Ruling `issued` at send time, other fields and key order kept (outbox.ts:174-176). The stored body always holds `issued` (state.ts:52, written by `stateBody` in `notify`, state.ts:131-135), so parse/stringify keeps its position: same text as GET plan apart from the value. Signed with the shared `signState` (outbox.ts:270; state.ts:129). Header `X-Inzite-Signature` (outbox.ts:295).
  - Ruling on URLs: `PLAN_WEBHOOK_URL_<SLUG>` via `planEnv` (api-auth.ts:113-116, outbox.ts:160-171). No URL → rows untouched and uncounted, and the app is not even selected, so it cannot starve other apps (outbox.ts:206-207).
  - https only, http only when `NODE_ENV=test` (outbox.ts:169); `redirect: "error"` and a 10 s timeout (outbox.ts:297-298).
  - `src/instrumentation.ts`: Node runtime only, skipped in the build phase and in tests, dynamic import (instrumentation.ts:5-7). 30 s `setTimeout` chain with no overlap, guarded once per process by `globalThis` (outbox.ts:308-323).
  - No plan app named outside the registry and tests: outbox.ts and instrumentation.ts are slug-generic (checked the diff; only tests and the CLAUDE.md prose say `pecc`).
  - CLAUDE.md documents the variable, the outbox, the POST format, retries and giving up (diff lines 68-73).
  - Tests cover every brief case (tests/plan-outbox.test.ts: success 386, doubling 416, cap 449, two versions 458, give-up 489, concurrency 570), plus more.
- ⚠️ Cannot verify from diff: the implementer's own run showed the timer firing in the standalone build and not during `next build`. I did not re-run it.

### Strengths

- The claim and the send are separate. The lock is held only for the short claim transaction, and the POSTs happen after commit. Claims are serialised by `pg_advisory_xact_lock`, and a 60 s lease is set on each claimed row (outbox.ts:209-249). The implementer showed that the concurrency test fails without the lease.
- The failure update only runs while `sentAt IS NULL` (outbox.ts:280-281), so a superseded or already-sent row is never reopened.
- The starvation fix (apps without a URL are filtered out before the LIMIT) has a regression test (test:541).
- `postNotice` is tested against a real local server, including that a 307 is not followed (test:608-634).

### Review Focus checks

- **PE-CC down for hours.** Notices pile up, and each run supersedes every unsent older row for the account and sends only the newest, once it is due (outbox.ts:231-246). Backoff is capped at 1 h. Because `issued` is stamped at send time, a notice that waited up to 3 days is never refused by PE-CC's "issued older than 3 d + 1 h" rule. I checked that rule in docs/superpowers/plans/2027-01-01-saas-plans-pecc.md:20. Only the newest is needed, so "in order" reduces to "newest wins". That is correct given PE-CC's `version <= Billing.version` → 200 (same line).
- **SSRF.** The URL comes only from the owner's env, is https-only, and redirects are refused (outbox.ts:169, 297). DNS to a private address is not checked. That is acceptable because no attacker controls the value. No finding.
- **Lease expiring during a POST.** The lease is 60 s, starting at run start. The claim transaction can take at most 30 s, so the worst case still leaves about 30 s, more than the 10 s fetch timeout. A crashed run re-sends after 60 s; a duplicate is possible across processes. PE-CC answers 200 to `version <= Billing.version` (pecc plan:20), so duplicates are harmless. Acceptable.
- **Timer starting twice in dev hot reload.** The `globalThis.planOutboxStarted` flag survives module re-evaluation within the process (outbox.ts:309-311), and `register` runs once per server start. No double timer.

### Issues

#### Critical (Must Fix)
None.

#### Important (Should Fix)
None.

#### Minor (Nice to Have)

1. **tests/plan-outbox.test.ts:352-355: the fixture body doesn't have the real `stateBody` shape.** It uses `seats` and `pendingSeats`; state.ts:26 has `extraSeats` and `pendingExtraSeats`. The "same format as GET plan" guarantee therefore rests on reasoning, not a test. Add one test that writes a notice through `notify`/`stateBody` and checks that the posted body equals it except `issued`.
2. **tests/plan-outbox.test.ts:379: `env.NODE_ENV = nodeEnv` stores the string `"undefined"` when `nodeEnv` is undefined.** That leaks into later tests in the file. Delete the key when it is undefined instead.
3. **outbox.ts:206 and the final updates (272, 280) have no timeout.** If one of these hangs (for example, the pool is exhausted), the `setTimeout` chain stops for the life of the process. Consider a watchdog, or at least a log, for a run that hasn't ended after several minutes.
4. **outbox.ts:222-223: the URL is checked again inside the transaction.** `ready` already filtered those apps out, so this `continue` is dead code. Harmless.
5. **outbox.ts:271-277: a DB failure on the success update is caught as a send failure.** It is then recorded as an attempt, and if the DB is still down that update throws too. The outcome is at-least-once, which is acceptable, but the notice is sent again. A comment would help.

### Assessment

**Task quality:** Approved

**Reasoning:** The claim/lease/advisory-lock design sends each newest version once per run, and duplicates are safe given PE-CC's version check. All the rulings are met with file:line evidence. The remaining items are test-fidelity and robustness polish.
