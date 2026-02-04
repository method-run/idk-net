# Slice 3: Guestbook Stores and Displays Entries — Design

**Goal:** Make the guestbook a real service with its own database, API, and React UI.

**Demo:** Log in, navigate to `/guestbook`, see entries page (empty). Submit an entry via a form. See it appear. Refresh, it persists.

## Guestbook Server

- **Database:** Drizzle ORM + `postgres` driver, connecting to guestbook-db. `guestbook_entries` table: `id` (uuid), `author` (varchar, from JWT), `body` (text), `source` (varchar, default `'local'`), `created_at` (timestamp with timezone).
- **Migrations:** Run on startup before listening, same pattern as gateway.
- **buildApp factory:** Takes `GuestbookOptions { databaseUrl, jwtSecret, staticDir }`.
- **JWT validation:** Registers `@fastify/jwt`, verifies `Authorization: Bearer` header on API routes. Defense in depth — gateway already gates access.
- **API routes:**
  - `GET /entries` — all entries ordered by `created_at` desc. Requires valid JWT.
  - `POST /entries` — creates entry. Reads `username` from JWT, sets `source: 'local'`. Body: `{ body: string }`. Requires valid JWT.
  - `GET /` — serves React client static files (no JWT required).

## Guestbook Client

- Vite + React at `services/guestbook/client/`, mirroring gateway client pattern.
- Single `App.tsx`: fetches `GET /entries` on mount, displays list (newest first), form to submit new entries via `POST /entries`.
- No login UI — gateway handles auth. On 401 from API, show error.
- Calls `/entries` (relative path — browser sees everything under `/guestbook/*` via gateway proxy).

## Docker and Wiring

- **docker-compose.yml:** Add `DATABASE_URL` and `JWT_SECRET` to guestbook environment.
- **Guestbook Dockerfile:** Grow to 3-stage (client-build, server-build, production). Copy drizzle migrations.
- **Gateway:** No changes. Proxy already forwards `/guestbook/*`.

## Entry Schema

```
guestbook_entries
├── id: uuid (pk, defaultRandom)
├── author: varchar(255, notNull) — from JWT username
├── body: text (notNull)
├── source: varchar(255, notNull, default 'local') — 'local' now, peer public key in Slice 5
└── created_at: timestamp with timezone (notNull, defaultNow)
```

## Testing

- **Unit tests:** buildApp with real JWT for API routes. GET/POST /entries, 401 for unauthenticated.
- **E2e Playwright:** After login, navigate to /guestbook, see entries UI, submit entry, see it persist.
- **Global setup:** Truncate `guestbook_entries` alongside `owner_credentials`.
