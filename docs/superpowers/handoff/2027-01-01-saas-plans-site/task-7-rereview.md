# Task 7 re-review, fix round 1 (7a8c2fa..2ff7c41)

### Finding Verdicts

- **Important: a change of includedUsers/maxUsers notifies every live subscription** — ADDRESSED. src/lib/plans/admin.ts:95-112: plan update and one PlanNotice per live subscription in one transaction, under each organisation's lock, current `sub.version`, PlanSubscription not written; called only when either field differs (:129, :146-151). Page text corrected (plans/page.tsx:124). Tests cover rows unchanged, versions, ended/duplicate/other app excluded, price/name change silent, rollback on failure.
- **Minor 1: maxUsers lowered below live seats** — ADDRESSED. admin.ts:82-89, :130-135: 409 with the count, before the Stripe rename; also covers raised includedUsers and waiting seats.
- **Minor 2: currentSubscription read outside the transaction** — ADDRESSED. plans.ts:27-33, admin.ts:227.
- **Minor 3: non-number silently meant "not offered"** — ADDRESSED. plans/page.tsx:16-17 sends it as typed; the zod schema refuses a string.
- **Minor 4: table with rows and payments plan column not checked in a browser** — ADDRESSED per the report's claim (Chrome, seeded data); not verifiable from the diff.
- **"Cancel at period end" page warning** — ADDRESSED. subscriptions/page.tsx:78 (the confirm text already said it).

### Implementer's choices

- Notices also to subscriptions waiting to move to the edited plan: correct. Their `pendingSeats` is computed from this plan's includedUsers (state.ts:41), so what the app holds would otherwise be wrong.
- 409 when a live subscription would be left above maxUsers: correct. It keeps the "never above maxUsers" constraint and refuses before anything changes, including in Stripe.

### New Breakage in the Fix Diff

No Critical or Important.

- Minor: admin.ts:130-135 — the above-most check runs outside the transaction and the organisation locks, so a seat change stored (or a checkout completed) around the save can still leave a subscription above maxUsers. Once one is above, any further users change that doesn't clear it is refused, even one that improves it.
- Minor: admin.ts:137-155 — a rename saved together with a users change: if `storeUsers` fails, Stripe keeps the new product name while the message says the plan was not saved. Saving again puts them in step.

### Out-of-Scope Observations

None.

### Checks run

- Lock order: webhook.ts:70 and sendState take one organisation lock each; saves take several in (account, id) order. No deadlock cycle found.
- outbox.ts orders by version then createdAt, so the plan-change notice (dated after the lock) is the one sent among equal versions. Known same-version ordering issue not re-reported.
- Tests not re-run; the fix report names tests/plans-admin.test.ts with RED 5 failing, GREEN 21/21, full suite 338/338, and the five added tests match the diff.

### Verdict

**Fix round:** All findings addressed, no new Critical/Important breakage.
