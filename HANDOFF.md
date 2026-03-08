# Handoff: Slice 8 — UI QoL (Route-Based Navigation + Node Name)

## What was done

### Slice 8 (this slice): UI QoL

Added TanStack Router to both clients for URL-based navigation that survives refresh. Added node name display in page titles and headings.

| Change | Details |
|--------|---------|
| Gateway client routing | TanStack Router at `/admin/` with routes: `/admin/`, `/admin/settings`, `/admin/login`, `/admin/setup` |
| Guestbook client routing | TanStack Router at `/guestbook/` with single route |
| Node name in titles | Format: `Page — nodename — IDK-Net` (falls back to `Page — IDK-Net`) |
| Node name in headings | Gateway shows nickname in `<h1>`, guestbook shows `nickname's Guestbook` |
| Root redirect | `GET /` → 302 to `/admin/` |
| SPA fallback | Both servers serve `index.html` for unmatched GET paths |
| Shared nav | Gateway root layout has Admin, Settings, Guestbook links + logout |
| AppContext | Gateway client shares auth + identity state via React context |

### Branch migration (also this session)

Promoted `v2-architecture` to `main`. Old code preserved via tags.

| Tag | What it preserves |
|-----|-------------------|
| `v1-archive` | Old main branch (v1 code) |
| `v1-guestbook-wip` | Old guestbook branch (v1 + 2 WIP commits) |

Worktrees (`wt-v2-architecture/`, `wt-peer-test/`) removed. Root directory is now the primary workspace on `main`.

### Key files changed/created (Slice 8)

| File | Change |
|------|--------|
| `gateway/server/src/app.ts` | Static prefix `/admin/`, SPA fallback, root redirect |
| `gateway/server/src/app.test.ts` | Updated static tests, added SPA fallback + redirect tests |
| `gateway/client/vite.config.ts` | `base: '/admin/'` |
| `gateway/client/src/router.tsx` | NEW — TanStack Router route tree |
| `gateway/client/src/context.tsx` | NEW — AppContext (auth + identity + checkAuth) |
| `gateway/client/src/hooks/useTitle.ts` | NEW — Dynamic document.title hook |
| `gateway/client/src/App.tsx` | Rewritten as root layout with nav + Outlet |
| `gateway/client/src/pages/*.tsx` | Migrated from callback props to useNavigate/useAppContext |
| `services/guestbook/server/src/app.ts` | SPA fallback via setNotFoundHandler |
| `services/guestbook/client/src/router.tsx` | NEW — TanStack Router route tree |
| `services/guestbook/client/src/RootLayout.tsx` | NEW — Layout with identity fetch + title |
| `services/guestbook/client/src/main.tsx` | RouterProvider wrapper |

### Test results

- 157 gateway tests pass across 23 suites
- 23 guestbook tests pass across 5 suites
- TypeScript compiles clean for all 4 projects (gateway server/client, guestbook server/client)

## Current state

### Branch and workspace

| Item | Value |
|------|-------|
| Branch | `main` |
| Directory | Root (`/`) — no worktrees |
| Port | 8082 (via docker-compose) |
| Subnet | 10.10.0.0/24 |

### Docker

```bash
docker compose build --no-cache
docker compose up -d --force-recreate
```

Node accessible at http://localhost:8082/admin/

### For Node B testing

Create a fresh worktree when needed:
```bash
git worktree add wt-peer-test -b peer-test main
cd wt-peer-test
# Apply local overrides: different subnet (10.10.1.0/24), port (8083), gateway IP
```

## Review findings

All must-fix and should-fix items from the Slice 6 review are resolved. Remaining backlog:

- **I3:** Separate JWT_SECRET from encryption secret
- **I6:** Document why guestbook re-verifies JWT
- **S1-S10:** Various small improvements (see `docs/plans/2026-03-07-slice-6-review-findings.md`)

## What to do next

### Slice 9: Multi-Service Routing (user priority)

- Register additional services in `serviceMap`
- Service discovery endpoint for peers
- Service-level access control in trust store
- Packaging for easy install/run of third-party services (e.g., Mastodon)

### Slice 10: Guestbook Polish

- View a peer's guestbook entries (currently post-only)
- Loading states, refresh, auto-polling
- Rate limiting on entry creation

### Slice 11: Blocked Peers + Moderation

- `blocked` status in trust store state machine
- Block/unblock UI on Settings page
- Blocked peers rejected at inbound router

### Slice 12: HTTPS + Production Hardening

- HTTPS support in outbound proxy
- Separate JWT_SECRET from encryption secret
- Refuse to start with default secrets
- Replay protection (nonce/request-ID)

### Cross-Network Testing

- Package for easy deployment on another home network
- Instructions for IP/port forwarding configuration
- Coordinate with a friend for real cross-network test
