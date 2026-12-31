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
npx prisma generate  # Regenerate Prisma client after schema changes
npx prisma db push   # Push schema changes to database
```

## Architecture

### Data Flow
- GitHub API → `src/lib/github.ts` (fetch + 5min cache) → `src/lib/github-sync.ts` (upsert to DB)
- Sync runs on-demand (admin button) or auto if stale (>1 hour) on public page load
- Sync only updates GitHub-sourced fields (`stars`, `language`, `githubUrl`), never overwrites admin-edited fields

### Auth
- Simple password auth via `ADMIN_PASSWORD` env var
- HMAC-signed HttpOnly cookie (`admin_session`)
- `src/middleware.ts` protects `/admin/*` and `/api/admin/*` routes
- Full cookie verification in `src/lib/auth.ts`

### Screenshots
- Stored as binary (`Bytes`) in PostgreSQL to survive Railway's ephemeral filesystem
- Served via `/api/screenshots/[id]` with cache headers
- Upload limit: 5MB, PNG/JPEG/WebP only

### Key Routes
| Route | Purpose |
|-------|---------|
| `/` | Public project grid (server component) |
| `/admin` | Project management table |
| `/admin/projects/[id]` | Edit project details + upload screenshot |
| `/api/admin/sync` | Trigger GitHub repo sync |

## Environment Variables

| Variable | Required | Purpose |
|----------|----------|---------|
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `ADMIN_PASSWORD` | Yes | Admin panel password |
| `GITHUB_TOKEN` | No | GitHub API token (higher rate limits, private repo access) |
| `NEXT_PUBLIC_SITE_TITLE` | No | Site heading (default: "App Directory") |
| `NEXT_PUBLIC_SITE_DESCRIPTION` | No | Meta/OG description for SEO |
| `NEXT_PUBLIC_SITE_URL` | No | Absolute origin for canonical URLs, sitemap, OG (falls back to `RAILWAY_PUBLIC_DOMAIN`) |

## Apps, licences and support

- `src/lib/apps/index.ts` lists the apps that are sold here. A new one: an entry there, a page in `src/app/apps/<slug>`, an `icon.svg` in `public/apps/<slug>`.
- An app can have its own address (`host`, such as `audio.inzite.com`): there its pages are `/`, `/buy`, `/support` and `/download`. The domain has to be added to the same Railway service.
- A licence is for **one app**. `src/lib/licensing`: `check` (what an app asks at `POST /api/licence/check`), `release`, and for a payment webhook `issue` (same `reference` twice makes one licence) and `renew`. Keys are stored only as hashes.
- Answers are signed (Ed25519) with `LICENCE_PRIVATE_KEY`. Make it once with `npm run licence-key`; the apps hold the public half. **Losing or changing it locks out every app already sold.** Keep a copy somewhere safe.
- Admin: `/admin/licences`, `/admin/messages` (from the form at `/apps/<slug>/support`).
- Releases: upload the `.dmg` and `.update` files that the app's `scripts/release.sh` makes at `/admin/releases`, then publish. The download button and the app's own updates (`GET /api/apps/<slug>/update`) use the newest published one. Files are in the database. The key that signs updates must **never** be on the server.
- `npm test` empties tables: it only runs with a `DATABASE_URL` whose database name ends with `_test`.
- New tables need `npx prisma db push` on the production database; `start.sh` does not do it.

## Prisma Notes

- Prisma 7 uses driver adapters — the client is initialized with `PrismaPg` in `src/lib/prisma.ts`
- Generated client lives in `src/generated/prisma/` (gitignored)
- Import from `@/generated/prisma/client`, not `@prisma/client`
- After schema changes: `npx prisma generate && npx prisma db push`
