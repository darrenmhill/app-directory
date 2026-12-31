# Release notes for app updates — short design

Date: 31 Dec 2026. Repositories: `darrenmhill/app-directory` (site) and `darrenmhill/InziteAudio` (app).

## Intent

By default an update shows generic notes. For a major feature release the owner writes the notes in the admin panel, before or after publishing. Notes never give specifics of security fixes.

## Today

`release.sh` → `scripts/update-key.swift` signs `Resources/WhatsNew.txt` into the update manifest. The app shows `Update.notes` from the signed manifest only (`UpdateBar`, `LicenceViews.swift`, max 4 lines, plain `Text`). The site stores the same text in `Release.notes` and shows it at `/admin/releases`.

## Approaches

- **A. Server notes override the signed generic text (chosen by the owner).** Edits at any time; no new credential; the update archive is still signature-checked. Risk: a compromised server can change the displayed text. Same trust model as Sparkle's release notes.
- B. Notes written in the admin panel, downloaded by `release.sh` and signed. Every word signed, but needs an admin token on the Mac and allows no edit after signing. Not chosen.

## Design

Site:
- `Release` gets `customNotes String @default("")`. Empty = the generic, signed text is used.
- `/admin/releases`: a "Release notes" text box per release, empty by default, with the hint "Leave empty for the standard notes. Do not describe security fixes; write only “Security improvements.”" Saved with `PATCH /api/admin/releases/[id]` `{ customNotes }`; trimmed; max 1,000 characters; plain text.
- `GET /api/apps/[slug]/update` answers `{ manifest, build, notes }`, where `build` and `notes` belong to the same newest published release as `manifest`; `notes` is `customNotes`, or `null` when empty.

App:
- `Resources/WhatsNew.txt` = `Improvements and fixes.` (the generic text that is signed; owner may change the wording).
- `Updater.look`: decodes the optional `build` and `notes`. It uses `notes` only when `build` equals the signed `update.build`, the text is not empty, and it is at most 1,000 characters; otherwise the signed notes. All other checks (signature, app, build, system) stay as they are.
- `UpdateBar` shows the text as plain `Text(String)` (no Markdown, no links), up to 4 lines as now.
- Copies already sold ignore the new fields and show the signed text.
- Tests in `UpdaterTests.swift`: server notes used for the same build; ignored for another build, when empty, when over 1,000 characters, and when the manifest fails its signature.

## Constraints and limits

- The security rule for custom notes is the owner's review; the code cannot detect a security detail.
- The app change is built and tested on the owner's Mac (this container cannot build a Mac app).
- 1,000 characters can be more than 4 lines; the bar shows the first 4 (as now).

## Left to the builder

Admin box layout in the style of the existing releases page; Swift naming.

## Version checks (owner decision 31 Dec 2026)

Policy: `MAJOR.MINOR.PATCH`. Major only for a major release (stay `1.x.x` until then); minor for new features (patch back to 0); patch for bug fixes. The choice between minor and patch stays the owner's; the code checks form and order only.

- **Admin upload** (`addRelease` in `src/lib/releases.ts`): refuse when the manifest version is not `^\d+\.\d+\.\d+$` (no leading zeros except `0`), with "The version must be like 1.2.3."; refuse when it is not higher (numeric compare, part by part) than the highest version already uploaded for the app, published or not, with "Version <v> is not higher than <newest>."
- **`release.sh`** (InziteAudio repo): before building, read `CFBundleShortVersionString`; stop with the same two messages when it is not `MAJOR.MINOR.PATCH`, or not higher than the newest version the site has (`GET /api/apps/inziteaudio/update` gives the newest **published** one; the admin upload check covers unpublished uploads). If the site cannot be reached, warn and continue, since the upload check still applies.
