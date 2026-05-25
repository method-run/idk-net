# Handoff: Current State

## What's implemented

### Core Gateway
- Ed25519 identity generation, encrypted private key storage
- Contact cards (v3) with hash domain, endpoints, TLS fingerprint, SSRF validation; v2 cards still accepted from legacy peers
- Trust store with peer lifecycle: `invited` → `trusted`, `pending_inbound` → `trusted`, `trusted` ↔ `blocked`
- JWT session auth for admin, Ed25519 signature auth for peers
- Self-signed TLS cert generated at first boot; gateway listens on HTTPS port 8443 in parallel to HTTP 8080 (unless `GATEWAY_HTTPS_ENABLED=false`)
- Outbound proxy: signs requests, defaults to HTTPS with fingerprint pinning for v3 peers; plain HTTP fallback for v2 peers
- Inbound router: verifies peer signatures, routes to local services
- Peer RPC: invite/accept handshake
- Admin-configurable public endpoint (stored in DB, overrides NODE_URL env var)
- Optional STUN-based IP detection in Settings UI
- Separate JWT and encryption secrets (backward-compatible fallback)
- `/internal/*` endpoints restricted to Docker network and loopback callers
- Request replay protection (in-memory nonce cache, 5-minute window)

### Admin Dashboard
- TanStack Router at `/admin/` with routes: `/admin/`, `/admin/settings`, `/admin/login`, `/admin/setup`
- First-boot password setup, login/logout
- Settings: nickname, public endpoint (with Detect IP), contact card display + QR + copy, peer management (add/accept/retry/block/unblock/remove)
- User-friendly peer status labels

### Guestbook Service
- Post entries (with 2s rate limiting per author, eviction at 10k entries)
- View local entries with loading/error/empty states
- View peer guestbook entries via route `/peers/:hashDomain`
- Post to peer's guestbook with success feedback and auto-refresh
- Auth via JWT cookie (local) or x-peer-* headers (peer requests)

### Multi-Service Routing
- Dynamic service registration via `serviceMap` (environment-driven, not hardcoded)
- Dual auth middleware (JWT cookie OR Ed25519 peer signature) for all services
- `x-peer-publickey` and `x-peer-nickname` headers injected for verified peers
- Spoofed `x-peer-*` headers stripped before auth

### Infrastructure
- Docker Compose: gateway, guestbook, 2x PostgreSQL, CoreDNS
- Drizzle ORM with numbered SQL migrations (0000–0003)
- Vitest: 197 passing tests (gateway), 30 passing (guestbook)
- TypeScript compiles clean for all 4 projects

## Documentation

- **[README.md](README.md)** — Project overview and quick start
- **[docs/CROSS_NETWORK_SETUP.md](docs/CROSS_NETWORK_SETUP.md)** — Step-by-step guide for two people on different networks
- **[docs/at-a-glance/](docs/at-a-glance/)** — Architecture docs (overview, discovery, auth, routing)
- **[docs/plans/](docs/plans/)** — Mastodon integration design (in progress), DNS overlay design (future)
- **[docs/epics/](docs/epics/)** — Future feature specs (epics 9–13)

## Known issues

None currently. All tests pass.

## Security concerns

- **Gateway-to-gateway traffic is encrypted by default.** Each node generates a self-signed TLS cert at first boot, publishes its SHA-256 fingerprint in its contact card (v3), and listens on port 8443 in addition to 8080. Outbound peer requests pin the stored fingerprint, so v3 peers get TLS without depending on a public CA chain. Pre-Phase-6 nodes (v2 contact cards, no fingerprint) keep working over plain HTTP with a warning logged on each request — see [docs/MIGRATING_TO_HTTPS.md](docs/MIGRATING_TO_HTTPS.md) for the upgrade path.

## What to do next

### In progress: Mastodon integration (branch: `guestbook`)

Design brainstorm is partially complete. See **[docs/plans/2026-03-15-mastodon-integration-design.md](docs/plans/2026-03-15-mastodon-integration-design.md)** for full context, research findings, and decisions made so far.

**Validated so far:** Architecture overview (section 1 of 9). Remaining sections: domain identity & federation routing, internal TLS, orchestrator sidecar, service manifest format, install flow, federation sync, admin UI, Mastodon config & defaults.

**Key decisions made:**
- Domain: `<hash>.idknet` as Mastodon's `LOCAL_DOMAIN`
- Install UX: one-click with resource warning from admin panel
- Docker: orchestrator sidecar (has Docker socket) + per-service manifests in `services/<name>/`
- Federation: `LIMITED_FEDERATION_MODE` + `AUTHORIZED_FETCH`, trust store synced to Mastodon allowlist via Admin API
- Internal TLS: self-signed CA + `*.idknet` wildcard cert so Mastodon can use HTTPS within Docker

**Open questions:**
- Routing: bare `<hash>.idknet` vs `mastodon.<hash>.idknet` for LOCAL_DOMAIN
- MVP scope: SMTP, Elasticsearch, media storage defaults

**Next step:** Continue design brainstorm from section 2 (Domain Identity & Federation Routing).

### Completed: Encrypt peer-to-peer traffic

Implemented on branch `idk-net-encrypt` (six-phase rollout: self-signed cert generation, persistence on identity, contact card v3 with `tls_fingerprint`, HTTPS listener on port 8443, outbound fingerprint pinning, and HTTPS endpoint by default). v2 peers without a fingerprint continue to receive plain HTTP with a warning. Admin migration steps documented in [docs/MIGRATING_TO_HTTPS.md](docs/MIGRATING_TO_HTTPS.md).

### In progress: Cross-network testing
- **Cross-network peering** — Two nodes on different home networks. Follow [docs/CROSS_NETWORK_SETUP.md](docs/CROSS_NETWORK_SETUP.md).
- **Verified:** Two-node peering (Mac + Raspberry Pi 5) over public IPs with port forwarding on the same LAN. Full flow works: contact card exchange, signed invites, mutual trust, guestbook read/write across nodes. This exercises the same public endpoint path as true cross-network peering.
- **Remaining:** True cross-network test (different routers/ISPs). One external tester hit Docker build failures on bare-metal NixOS + ZFS — root cause not yet identified. See `.investigations/` (gitignored) for details. Non-Docker fallback path is documented at [docs/NON_DOCKER_SETUP.md](docs/NON_DOCKER_SETUP.md) — share with testers who hit Docker-specific blockers.
- **Encrypted peer traffic is ready for cross-network testing** alongside the existing peering flow. New deployments default to `https://localhost:8443`; existing deployments follow [docs/MIGRATING_TO_HTTPS.md](docs/MIGRATING_TO_HTTPS.md) to switch over.

### Future polish
- **docker-compose subnet should be env-overridable.** `idknet` network is pinned to `10.10.0.0/24` with static IPs hardcoded. Anyone running a second node on the same host (e.g., local cross-peer testing in a sibling worktree) or with conflicting Docker subnets has to hand-edit the file. Fix: parameterize via `${IDKNET_SUBNET_PREFIX:-10.10.0}` since the DNS service IP needs to be a literal in compose. Low-priority but a frequent papercut for developers.

### Accepted trade-offs
- `SESSION_COOKIE` is defined separately in gateway and guestbook (`'idk_session'`). A shared package for one constant adds more complexity than the duplication warrants. Grep for `idk_session` to find both.
