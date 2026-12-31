# Release Notes and Version Checks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Updates show generic signed notes by default and the owner's own notes when written in the admin panel; versions must be `MAJOR.MINOR.PATCH` and go up, checked on upload and in `release.sh`.

**Architecture:** The site keeps `Release.customNotes` and returns it beside the signed manifest; the app uses it only for the same build as the signed manifest. Version form and order are checked in `addRelease` (site) and by a Swift script that `release.sh` runs before building (app).

**Tech Stack:** Next.js 16, Prisma 7, zod, node:test (site); Swift 6, Swift Testing, bash (app).

**Spec:** `docs/superpowers/specs/2026-12-31-release-notes-design.md`

## Global Constraints

- Notes never describe security fixes; the hint text says so (owner's review, not code).
- `customNotes`: trimmed, at most 1,000 characters, plain text. Empty = the signed generic notes.
- Generic signed text: `Improvements and fixes.`
- Version: `^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$`. Messages, exact: `The version must be like 1.2.3.` and `Version <v> is not higher than <newest>.`
- No exception for re-signing the same version (owner, 31 Dec 2026).
- The update archive's signature checks in the app stay as they are. Copies already sold must keep working (they ignore new JSON fields).
- The app repo work goes on branch `claude/release-notes` in `darrenmhill/InziteAudio`. It cannot be built here (no Swift on Linux): the owner builds and runs `swift test` on the Mac.
- `prisma db push` must stay safe on the live database: new column has a default.

## Review Focus

1. Existing production releases whose version is not `MAJOR.MINOR.PATCH` (for example `1.0`): the order check must still compare against them without crashing — non-conforming stored versions are skipped when finding the newest.
2. A server answer with `notes` but no `build`, or a `build` of a different release: the app shows the signed notes.
3. Notes with Markdown or a link: shown as plain text, no link becomes clickable.
4. `release.sh` with no network: warns and continues.
5. Saving notes on a published release: allowed; the app sees them at its next look.

---

### Task 1: Version checks on upload (site)

**Files:**
- Modify: `src/lib/releases.ts`, `tests/releases.test.ts` (its `manifest` helper makes `1.<build>`; change to `1.<build>.0`)

**Interfaces:**
- Produces: `export function parseVersion(v: string): [number, number, number] | null`; `export function compareVersions(a: string, b: string): number` (both valid; negative/0/positive).

- [ ] **Step 1: Failing tests:** `parseVersion("1.2.3")` → `[1,2,3]`; `"1.2"`, `"01.2.3"`, `"1.2.3-beta"`, `"v1.2.3"` → null; `compareVersions("1.10.0","1.9.0") > 0`. `addRelease` with version `1.2` → `{ error: "The version must be like 1.2.3." }`; after `1.3.0` is uploaded (unpublished), `1.2.9` → `{ error: "Version 1.2.9 is not higher than 1.3.0." }` and `1.3.0` with a new build → `{ error: "Version 1.3.0 is not higher than 1.3.0." }`; a stored release with version `1.0` (insert directly with prisma) is ignored when finding the newest.
- [ ] **Step 2: Run** `npx tsx --test tests/releases.test.ts` → FAIL.
- [ ] **Step 3: Implement** in `addRelease`, after the "two files" check and before the build check: form check, then newest = highest valid version among all releases of the app.
- [ ] **Step 4: Run** → PASS; `npm test`.
- [ ] **Step 5: Commit** — "Versions must be like 1.2.3 and go up".

### Task 2: Custom notes (site)

**Files:**
- Modify: `prisma/schema.prisma` (`Release.customNotes String @default("")`), `src/app/api/admin/releases/[id]/route.ts`, `src/app/admin/releases/page.tsx`, `src/app/api/apps/[slug]/update/route.ts`, `src/app/api/admin/releases/route.ts` (list includes `customNotes`, if it selects fields)
- Test: `tests/releases.test.ts` (+ route tests in the file's style)

**Interfaces:**
- PATCH body: `{ isPublished: boolean } | { customNotes: string }` (strict; one or the other). `customNotes` trimmed; over 1,000 characters after trimming → 400 `{ error: "Notes can have at most 1,000 characters." }`.
- `GET /api/apps/[slug]/update` → `{ manifest: string | null, build: number | null, notes: string | null }` from the same newest published release; `notes` null when `customNotes` is empty.
- Admin page: a "Release notes" textarea per release (maxLength 1000), empty by default, with the hint `Leave empty for the standard notes. Do not describe security fixes; write only “Security improvements.”`, a Save button, the saved state shown; the signed notes stay shown as "Signed notes".

- [ ] **Step 1: Failing tests:** PATCH saves trimmed notes; 1,001 characters → 400 with the exact text; unauthenticated → 401; update API returns `build` and `notes` of the newest published release, `notes: null` when empty, all three null when none is published.
- [ ] **Step 2: Run** → FAIL. **Step 3:** schema + `npx prisma generate && npx prisma db push` (test DB). **Step 4: Implement.** **Step 5: Run** `npm test`, `npm run build` → PASS. **Step 6: Commit** — "Release notes written in the admin panel".

### Task 3: The app shows the server's notes for the same build (InziteAudio repo)

**Files (in `/home/user/inziteaudio`, branch `claude/release-notes`):**
- Modify: `Sources/InziteAudioCore/Updater.swift`, `Resources/WhatsNew.txt` (= `Improvements and fixes.`), `Tests/InziteAudioCoreTests/UpdaterTests.swift`
- Check: `Sources/InziteAudio/LicenceViews.swift` `UpdateBar` already shows `update.notes` with `Text(String)` and `lineLimit(4)`; change only if it uses `Text(LocalizedStringKey)` or Markdown.

**Interfaces:**
- `struct Answer: Decodable { var manifest: String?; var build: Int?; var notes: String? }`
- `static func notes(signed: Update, build: Int?, server: String?) -> String`: server notes when `build == signed.build`, trimmed non-empty, `count <= 1000`; else `signed.notes`. `look` sets `.available(update)` with `notes` replaced by this result.

- [ ] **Step 1: Tests** (Swift Testing, in the file's style; the `Site.publish` helper gains optional `build:`/`notes:` for the answer): server notes used for the same build; ignored for another build, when empty or whitespace, when 1,001 characters, when `build` is missing; a manifest signed by another key is still refused with server notes present.
- [ ] **Step 2: Implement.** **Step 3:** cannot run here; the report says so. **Step 4: Commit** — "Show the site's release notes for the same build".

### Task 4: Version check in release.sh (InziteAudio repo)

**Files:**
- Create: `scripts/check-version.swift`
- Modify: `scripts/release.sh` (run it right after `version=` is read, before anything is built), `README.md` (release section, if it has one)

**Interfaces:**
- `swift scripts/check-version.swift <version>`: exit 1 with `The version must be like 1.2.3.` for a bad form; fetches `${INZITE_SHOP:-https://apps.inzite.com}/api/apps/inziteaudio/update` (10 s timeout), decodes the manifest's first part (base64url JSON) for `version` without checking its signature (only for this comparison); exit 1 with `Version <v> is not higher than <newest>.` when not higher; prints `Warning: the site can't be reached, so the version wasn't compared. The upload checks it too.` to stderr and exits 0 when unreachable or unreadable; exit 0 when there is no published release.
- Same regex and part-by-part numeric compare as Task 1.

- [ ] **Step 1: Implement.** **Step 2:** cannot run here; give the owner the exact commands to try (`swift scripts/check-version.swift 1.2`, `… 1.0.2`, `… 9.0.0`, and with `INZITE_SHOP=https://example.invalid`). **Step 3: Commit** — "release.sh stops on a version that is not new"; push the branch.

### Task 5: Documentation

**Files:** `CLAUDE.md` (Releases lines: custom notes, version rule), this repo only.

- [ ] **Step 1:** Edit. **Step 2:** `npm run lint`. **Step 3: Commit** — "Document release notes and version checks"; push.
