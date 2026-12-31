# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

App Directory is a personal portfolio website that auto-fetches GitHub repos from `darrenmhill` and displays them as project cards. It includes a password-protected admin panel for managing project metadata, screenshots, production URLs, and visibility.

## Tech Stack

- **Next.js 16** (App Router, TypeScript, Tailwind CSS v4)
- **Prisma 7** with PostgreSQL (via `@prisma/adapter-pg`)
- **Railway** deployment with `standalone` output

## Commands

```bash
npm run dev          # Start dev server (http://localhost:3000)
npm run build        # Production build
npm run lint         # ESLint
npm test             # Unit tests (src/lib/__tests__)
npx prisma generate  # Regenerate Prisma client after schema changes
npx prisma db push   # Push schema changes to database
```

## Architecture

### Data Flow
- GitHub API → `src/lib/github.ts` (fetch + 5min cache) → `src/lib/github-sync.ts` (upsert to DB)
- Sync runs on-demand (admin button) or auto if stale (>1 hour) on public page load
- New private repos start hidden (`isExcluded`) until shown in the admin panel
- Sync only updates GitHub-sourced fields (`stars`, `language`, `githubUrl`), never overwrites admin-edited fields

### Auth
- Simple password auth via `ADMIN_PASSWORD` env var
- HMAC-signed HttpOnly cookie (`admin_session`), valid for 24 hours and ended by logging out (`src/lib/session-token.ts`)
- Failed logins lock the address for 1 minute, doubling up to 30 (`src/lib/login-rate-limit.ts`)
- `src/middleware.ts` protects `/admin/*` and `/api/admin/*` routes
- Full cookie verification in `src/lib/auth.ts`

### Screenshots
- Stored as binary (`Bytes`) in PostgreSQL to survive Railway's ephemeral filesystem
- Served via `/api/screenshots/[id]` with cache headers
- Source order (`src/lib/screenshot-source.ts`): Screenshot URL, then the admin's own image (`screenshotManual`), then the production URL. Automatic capture never replaces the admin's image, and uploads are refused (409) while a Screenshot URL is set
- The edit page (`src/components/screenshot-input.tsx`) takes a pasted, dropped or chosen image and saves it immediately
- Upload limit: 5MB, PNG/JPEG/WebP only. The browser re-encodes bigger images and other formats as JPEG first

### Contact form
- `/contact` posts to `/api/contact`, which emails `CONTACT_EMAIL` through SMTP. The visitor's address goes in Reply-To, because the mail server's domains reject mail with a forged From
- Each message is saved (`ContactMessage`) before it is emailed, and listed at `/admin/messages`, where it can be deleted. The visitor only sees an error if both fail
- Limits per hour: 5 messages per visitor, 30 emails in total (after that messages are only saved) and 100 messages in total, plus a hidden field that catches bots. An IPv6 /64 network counts as one visitor (`src/lib/client-ip.ts`)
- Cloudflare Turnstile checks each sender is a person when its two keys are set (`src/lib/turnstile.ts`). If Cloudflare can't be reached, messages are refused rather than let through unchecked
- Public endpoints that take JSON read it with `readJson`, which caps the size. `src/middleware.ts` refuses changes sent from other websites

### Key Routes
| Route | Purpose |
|-------|---------|
| `/` | Public project grid (server component) |
| `/contact` | Contact form |
| `/admin` | Project management table |
| `/admin/messages` | Messages from the contact form |
| `/admin/projects/[id]` | Edit project details + add a screenshot |
| `/api/admin/sync` | Trigger GitHub repo sync |

### App marketing sites
- Static sites for individual apps live in `public/<app>/` (e.g. `public/countsharp/`: home page, support, privacy policy)
- Clean URLs (`/countsharp`, `/countsharp/privacy`, `/countsharp/support`) are rewrites in `next.config.ts`, and the pages are in `src/app/sitemap.ts`
- Pages link with absolute paths (`/countsharp/...`), because Next.js redirects `/countsharp/` to `/countsharp` and relative links would then resolve from `/`
- The App Store listings use these URLs, so keep them stable
- Translations: `es` (Spain), `es-mx`, `fr`, `de`, `it`, `pt-br`, `ja` at `/countsharp/<lang>`, `/countsharp/<lang>/support` and `/countsharp/<lang>/privacy`; English stays at the URLs above. Files are `public/countsharp/<lang>/{index,support,privacy}.html`, sharing `/countsharp/style.css` and `/countsharp/img/`. Two regex rewrites (`:lang(es|es-mx|fr|de|it|pt-br|ja)`) serve them, and `src/app/sitemap.ts` lists every language with hreflang alternates
- Every page (English too) has `<link rel="alternate" hreflang>` for all eight languages plus `x-default` (English), and a language switcher (`nav.lang-switcher`) linking to the same page in each language. Adding a language means updating the rewrites, the sitemap list, and the hreflang block and switcher on every page
- Blackjack and Apple terms follow the App Store listing translations (`store/listing-localizations.json` in the cardcount repo). Translated home pages say the app is in English; translated privacy policies say the English version prevails

## Environment Variables

| Variable | Required | Purpose |
|----------|----------|---------|
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `ADMIN_USERNAME` | Yes | Admin panel user name |
| `ADMIN_PASSWORD` | Yes | Admin panel password |
| `COOKIE_SECRET` | Yes | Signs admin sessions. Changing it logs everyone out |
| `SMTP_HOST`, `SMTP_USER`, `SMTP_PASSWORD` | For the contact form | Mailbox the form sends from |
| `SMTP_PORT` | No | Default 587 (STARTTLS); 465 uses TLS from the start |
| `CONTACT_EMAIL` | For the contact form | Where messages go |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | No | Cloudflare Turnstile bot check on the contact form. Set both or neither |
| `GITHUB_TOKEN` | No | GitHub API token (higher rate limits, private repo access) |
| `NEXT_PUBLIC_SITE_TITLE` | No | Site heading (default: "App Directory") |
| `NEXT_PUBLIC_SITE_DESCRIPTION` | No | Meta/OG description for SEO |
| `NEXT_PUBLIC_SITE_URL` | No | Absolute origin for canonical URLs, sitemap, OG (falls back to `RAILWAY_PUBLIC_DOMAIN`) |

## Apps, licences and support

- `src/lib/apps/index.ts` lists the apps that are sold here. A new one: an entry there, a page in `src/app/apps/<slug>`, an `icon.svg` in `public/apps/<slug>`.
- An app's pages are in `src/app/apps/<slug>` and are reached at its `path` (InziteAudio: `/audio`, `/audio/karaoke`, `/buy`, `/support`, `/download`). To move it to its own address later, add the domain to the same Railway service and set `host` in `src/lib/apps/index.ts`: everything then redirects there. The API stays at `apps.inzite.com/api`, which sold copies of the app call
- Price, trial, licence length and number of computers: defaults in `src/lib/apps`, changed for each app at `/admin/apps`. Read them with `withTerms`
- Releases: `scripts/release.sh` in the app's repo makes a `.dmg` and a `.update`; upload both at `/admin/releases` and publish. The key that signs updates never comes here
- A licence is for **one app**. `src/lib/licensing`: `check` (what an app asks at `POST /api/licence/check`), `release`, and for a payment webhook `issue` (same `reference` twice makes one licence) and `renew`. Keys are stored only as hashes.
- Answers are signed (Ed25519) with `LICENCE_PRIVATE_KEY`. Make it once with `npm run licence-key`; the apps hold the public half. **Losing or changing it locks out every app already sold.** Keep a copy somewhere safe.
- Admin: `/admin/licences`, `/admin/support` (from the form at `<path>/support`).
- Releases: upload the `.dmg` and `.update` files that the app's `scripts/release.sh` makes at `/admin/releases`, then publish. The download button and the app's own updates (`GET /api/apps/<slug>/update`) use the newest published one. Files are in the database. The key that signs updates must **never** be on the server.
- `npm test` empties tables: it only runs with a `DATABASE_URL` whose database name ends with `_test`.
- New tables need `npx prisma db push` on the production database; `start.sh` does not do it.

## Prisma Notes

- Prisma 7 uses driver adapters — the client is initialized with `PrismaPg` in `src/lib/prisma.ts`
- Generated client lives in `src/generated/prisma/` (gitignored)
- Import from `@/generated/prisma/client`, not `@prisma/client`
- After schema changes: `npx prisma generate && npx prisma db push`
- Each deployment runs `migrate.sh` first (`preDeployCommand` in `railway.toml`): `prisma db push` against the live database. If that would lose data it fails, and the old version stays online
