# Handoff: Slice 6 — Browser Peer Guestbook [PRIMARY WORKTREE]

> **This is the primary worktree.** All development happens here. The secondary worktree (`wt-peer-test/`) exists only for running a second Docker node during E2E testing.

## What was done

Implemented Slice 6: a logged-in user can write in a trusted peer's guestbook from the browser. The request flows through the full peer-to-peer signing path — DNS resolves `.idknet` to the local gateway, the outbound proxy signs the request with Ed25519, the receiving gateway's inbound router verifies the signature and routes to the local guestbook service.

### Architecture (request flow)

```
Browser (Node B) → POST /guestbook/entries { body, targetDomain }
  → Guestbook service → fetch(http://guestbook.<targetDomain>.idknet:8080/entries)
    → CoreDNS resolves *.idknet → gateway IP
      → Gateway outbound proxy: signs with Ed25519, forwards to peer endpoint
        → Node A gateway receives request
          → Inbound router: verifies signature, injects x-peer-* headers
            → Guestbook service: creates entry with peer identity
```

### Key files changed/created

| File | Change |
|------|--------|
| `gateway/server/src/proxy/inbound.ts` | NEW — Inbound Host router with Ed25519 verification |
| `gateway/server/src/proxy/inbound.test.ts` | NEW — 8 tests (unit + integration with real signing) |
| `gateway/server/src/proxy/outbound.ts` | Switched from `fetch` to `http.request` (undici drops Host headers) |
| `gateway/server/src/proxy/outbound.test.ts` | Rewritten to use real HTTP capture server (fetch mocks broken) |
| `gateway/server/src/app.ts` | Registers inbound router, passes `trustStoreDb` and `serviceMap` |
| `gateway/server/src/trust-store/routes.ts` | Added `GET /internal/peers` (trusted peers only, limited fields) |
| `services/guestbook/server/src/routes.ts` | Added `targetDomain` forwarding, hash domain validation |
| `services/guestbook/server/src/app.ts` | Added `peerGuestbookUrlOverride` test seam |
| `services/guestbook/client/src/App.tsx` | Peer selector dropdown, success messages |
| `dns/Corefile` | Forward to Docker DNS + public fallback |
| `docker-compose.yml` | Added `extra_hosts` for `host.docker.internal` |

### Test results

- 149 gateway tests pass across 22 suites
- 22 guestbook tests pass across 5 suites
- TypeScript compiles clean (`npx tsc --noEmit`)
- Manual E2E verified: Node B successfully posted to Node A's guestbook

### Commits (this slice)

```
97adf69 fix: verify peer signatures in inbound router, fix outbound proxy tests
d1775d4 fix: use http.request in outbound proxy to preserve Host header
a91565c fix: use gateway port (8080) not service port (3001) for peer guestbook URL
cb7d56d fix: add extra_hosts for host.docker.internal, forward to Docker DNS in Corefile
cdd3c58 feat: add peer selector dropdown to guestbook UI
0fa3bab fix: validate targetDomain format, extract port constant, add 502/400 tests
755f861 feat: guestbook forwards entries to peer when targetDomain specified
c7781a7 feat: add inbound Host router for .idknet service requests
23f9b3a feat: add GET /internal/peers endpoint for service peer discovery
```

## Current state

### Branches and worktrees

Both branches are in sync at commit `97adf69`:

| Worktree | Branch | Port | Subnet | Purpose |
|----------|--------|------|--------|---------|
| `wt-v2-architecture/` | `v2-architecture` | 8082 | 10.10.0.0/24 | Primary (Node A) |
| `wt-peer-test/` | `peer-test` | 8083 | 10.10.1.0/24 | Secondary (Node B) |

### Docker state

Both stacks are running with freshly built images. To rebuild:

```bash
# Node A
cd wt-v2-architecture
docker compose build --no-cache
docker compose up -d --force-recreate

# Node B
cd wt-peer-test
docker compose build --no-cache
docker compose up -d --force-recreate
```

### Keeping branches in sync

```bash
# After committing in wt-v2-architecture:
cd wt-peer-test && git stash push -m "local overrides"
git merge v2-architecture --ff-only
git stash pop

# peer-test has local overrides in dns/idknet.db and docker-compose.yml
# (different subnet, different ports) — these must be preserved via stash
```

## Review findings

A 6-persona code review was conducted. Full findings and consolidated TODO list:

**→ [`docs/plans/2026-03-07-slice-6-review-findings.md`](docs/plans/2026-03-07-slice-6-review-findings.md)**

### Must-fix items (before merge or immediate follow-up)

- **C1:** Inbound router forwards unsigned requests — add 401 rejection
- **I7:** Client `response.json()` can throw on non-JSON errors — add try/catch
- **I8:** Client `fetchEntries` has no error handling — misleading empty state
- **I9:** Textarea missing accessible label (WCAG violation)

## What to do next: feature slices

### Slice 7: Review Fixes + Code Quality (recommended next)

Address the must-fix and should-fix items from the review. Estimated scope:
- Reject unsigned inbound requests (C1)
- Extract shared `collectRequestBody()` utility (C3/I2)
- Client error handling and accessibility fixes (I7-I10)
- Doc comment and type safety cleanup (I4, I5, I11, I12)

### Slice 8: Guestbook Polish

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
- Request body size limits on proxy accumulation
- Replay protection (nonce/request-ID)
