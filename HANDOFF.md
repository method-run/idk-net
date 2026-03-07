# Handoff: Slice 7 — Review Fixes + Code Quality [PRIMARY WORKTREE]

> **This is the primary worktree.** All development happens here. The secondary worktree (`wt-peer-test/`) exists only for running a second Docker node during E2E testing.

## What was done

### Slice 6 (previous): Browser Peer Guestbook

A logged-in user can write in a trusted peer's guestbook from the browser. The request flows through the full peer-to-peer signing path — DNS resolves `.idknet` to the local gateway, the outbound proxy signs the request with Ed25519, the receiving gateway's inbound router verifies the signature and routes to the local guestbook service.

### Slice 7 (this slice): Review Fixes + Code Quality

Addressed all must-fix and should-fix items from the 6-persona code review. No new features — hardening, accessibility, code quality, and documentation only.

| Finding | Fix | Commit |
|---------|-----|--------|
| **C1:** Inbound router forwarded unsigned requests | Added `else` branch returning 401 | `14909c9` |
| **I7:** `response.json()` crashes on non-JSON errors | Wrapped in try/catch with fallback | `0f89744` |
| **I8:** `fetchEntries` has no error handling | Added try/catch, error vs empty state | `0f89744` |
| **I9:** Textarea missing accessible label | Added `<label htmlFor="body">` | `880bb02` |
| **I10:** Color-only error/success messages | Added "Error:"/"Success:" text prefixes | `880bb02` |
| **C3/I2:** Body collection duplicated across 3 files | Extracted `collectBody()` utility | `8499c4e` |
| **I1:** No body size limit on proxy accumulation | Added 1MB default limit in `collectBody` | `8499c4e` |
| **I4:** `(request as any).user` bypasses type safety | Added `FastifyJWT.user` augmentation | `3337c33` |
| **I5:** Two proxy paths undocumented | Added routing comment block in `app.ts` | `3337c33` |
| **I11/I12:** Missing/incorrect doc comments | Added to interfaces, fixed `@complexity` | `3337c33` |

### Key files changed/created

| File | Change |
|------|--------|
| `gateway/server/src/proxy/body.ts` | NEW — Shared `collectBody()` with 1MB size limit |
| `gateway/server/src/proxy/body.test.ts` | NEW — 5 tests for body collection |
| `gateway/server/src/proxy/inbound.ts` | Reject unsigned requests (401), use `collectBody` |
| `gateway/server/src/proxy/outbound.ts` | Use `collectBody`, fix `@complexity` annotation |
| `gateway/server/src/auth/middleware.ts` | Use `collectBody`, `FastifyJWT.user` augmentation, doc comment |
| `gateway/server/src/app.ts` | Routing comment block, `GatewayOptions` doc comment |
| `gateway/server/src/trust-store/routes.ts` | Remove `(request as any)` cast |
| `gateway/server/src/identity/routes.ts` | Remove `(request as any)` cast |
| `services/guestbook/server/src/routes.ts` | `GuestbookDb` doc comment |
| `services/guestbook/client/src/App.tsx` | Error handling, accessible label, message prefixes |

### Test results

- 155 gateway tests pass across 23 suites
- 22 guestbook tests pass across 5 suites
- TypeScript compiles clean (`npx tsc --noEmit`) for gateway and guestbook server

### Commits (Slice 7)

```
3337c33 fix: type safety, routing docs, and doc comments (I4, I5, I11, I12)
8499c4e refactor: extract collectRequestBody with 1MB size limit (C3, I2, I1)
880bb02 fix: add accessible label to textarea, text prefixes to messages (I9, I10)
0f89744 fix: add error handling for fetchEntries and response.json (I7, I8)
14909c9 fix: reject unsigned requests in inbound router (C1)
```

## Current state

### Branches and worktrees

| Worktree | Branch | Port | Subnet | Purpose |
|----------|--------|------|--------|---------|
| `wt-v2-architecture/` | `guestbook` | 8082 | 10.10.0.0/24 | Primary (Node A) |
| `wt-peer-test/` | `peer-test` | 8083 | 10.10.1.0/24 | Secondary (Node B) |

### Docker state

Docker stacks may need rebuilding after Slice 7 changes. To rebuild:

```bash
# Node A
cd wt-v2-architecture
docker compose build --no-cache
docker compose up -d --force-recreate

# Node B (sync first)
cd wt-peer-test
git stash push -m "local overrides"
git merge guestbook --ff-only
git stash pop
docker compose build --no-cache
docker compose up -d --force-recreate
```

## Review findings

All must-fix and should-fix items from the Slice 6 review are now resolved. Full findings with updated checklist:

**→ [`docs/plans/2026-03-07-slice-6-review-findings.md`](docs/plans/2026-03-07-slice-6-review-findings.md)**

### Remaining backlog items (nice to have)

- **I3:** Separate JWT_SECRET from encryption secret
- **I6:** Document why guestbook re-verifies JWT
- **S1-S10:** Various small improvements (see findings doc)

## What to do next: feature slices

### Slice 8: Guestbook Polish (recommended next)

- View a peer's guestbook entries (currently you can only post, not read)
- Loading states, refresh button, auto-polling
- Success feedback for local posts
- Rate limiting on entry creation

### Slice 9: Blocked Peers + Moderation

- `blocked` status in trust store state machine
- Block/unblock UI on Settings page
- Blocked peers can't post to your guestbook
- Blocked peer requests rejected at inbound router

### Slice 10: Multi-Service Routing

- Register additional services in `serviceMap` (e.g., a "wall" or "status" service)
- Service discovery endpoint for peers
- Service-level access control in trust store

### Slice 11: HTTPS + Production Hardening

- HTTPS support in outbound proxy (branch on `targetUrl.protocol`)
- Separate JWT_SECRET from encryption secret
- Refuse to start with default secrets
- Replay protection (nonce/request-ID)
