# Handoff: Current State

## What's implemented

### Core Gateway
- Ed25519 identity generation, encrypted private key storage
- Contact cards (v2) with hash domain, endpoints, SSRF validation
- Trust store with peer lifecycle: `invited` → `trusted`, `pending_inbound` → `trusted`, `trusted` ↔ `blocked`
- JWT session auth for admin, Ed25519 signature auth for peers
- Outbound proxy: signs requests, supports both HTTP and HTTPS endpoints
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

### Infrastructure
- Docker Compose: gateway, guestbook, 2x PostgreSQL, CoreDNS
- Drizzle ORM with numbered SQL migrations (0000–0003)
- Vitest: 197 passing tests (gateway), 30 passing (guestbook)
- TypeScript compiles clean for all 4 projects

## Documentation

- **[README.md](README.md)** — Project overview and quick start
- **[docs/CROSS_NETWORK_SETUP.md](docs/CROSS_NETWORK_SETUP.md)** — Step-by-step guide for two people on different networks
- **[docs/at-a-glance/](docs/at-a-glance/)** — Architecture docs (overview, discovery, auth, routing)
- **[docs/plans/](docs/plans/)** — Completed design/plan docs (Slices 10, 11, 12, IA)

## Known issues

None currently. All tests pass.

## What to do next

### Ready for testing
- **Cross-network peering** — Two nodes on different home networks. Follow [docs/CROSS_NETWORK_SETUP.md](docs/CROSS_NETWORK_SETUP.md).

### Planned slices
- **Slice 9:** Multi-service routing (register services beyond guestbook)

### Accepted trade-offs
- `SESSION_COOKIE` is defined separately in gateway and guestbook (`'idk_session'`). A shared package for one constant adds more complexity than the duplication warrants. Grep for `idk_session` to find both.
