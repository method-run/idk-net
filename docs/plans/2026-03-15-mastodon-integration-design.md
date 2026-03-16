# Mastodon Integration Design — Sections

## Context

Adding Mastodon as the first installable third-party service on idk-net. Admin installs it from the web UI, Mastodon runs unmodified in its own Docker containers, and the gateway controls federation so only idk-net peers can interact with it.

## Key research findings

### Mastodon deployment
- 5 containers: web (Puma), streaming (Node.js), sidekiq (background jobs), redis, postgres
- Official images: `ghcr.io/mastodon/mastodon:v4.5.7` (web+sidekiq) and `ghcr.io/mastodon/mastodon-streaming:v4.5.7`
- All config via `.env.production` (flat dotenv file)
- Needs 4 generated secrets: SECRET_KEY_BASE, OTP_SECRET, VAPID_PRIVATE_KEY, VAPID_PUBLIC_KEY
- `LOCAL_DOMAIN` is permanent — can't change after federation starts
- Resource requirements: ~2-4GB RAM, 30GB+ disk

### Federation control
- `LIMITED_FEDERATION_MODE=true` — allowlist-only federation (no instance can federate unless explicitly added)
- `AUTHORIZED_FETCH=true` — requires HTTP signatures on ALL requests including GETs
- Admin API for domain allowlist: `GET/POST/DELETE /api/v1/admin/domain_allows` — programmatic control
- Mastodon uses RSA HTTP Signatures for ActivityPub (separate from idk-net's Ed25519)

### idk-net integration points
- Gateway outbound proxy intercepts `Host: *.idknet`, signs with Ed25519, forwards to peer
- Gateway inbound router matches `Host: <service>.<hash>.idknet`, verifies Ed25519, routes to local service
- Services registered via `serviceMap: Record<string, string>` in gateway
- Docker network: `idknet` bridge, subnet `10.10.0.0/24`, CoreDNS at `10.10.0.2`

### HTTPS challenge
- Mastodon enforces HTTPS for all federation traffic in production
- `.idknet` is not a real TLD — no real TLS certs available
- Solution: self-signed CA at first boot, `*.idknet` wildcard cert, mounted into Mastodon containers
- Gateway serves HTTPS internally (within Docker) for `*.idknet` traffic
- This is SEPARATE from the peer-to-peer encryption concern (see `.plans/encrypt-peer-traffic.md`)

## Design sections

- [x] 1. Architecture Overview — **validated**
- [ ] 2. Domain Identity & Federation Routing
- [ ] 3. Internal TLS
- [ ] 4. Orchestrator Sidecar
- [ ] 5. Service Manifest Format
- [ ] 6. Install Flow
- [ ] 7. Federation Sync
- [ ] 8. Admin UI
- [ ] 9. Mastodon Config & Defaults

## Decisions made

- **Domain**: `<hash>.idknet` (permanent, auto-routed, not human-readable but consistent with idk-net identity)
- **Install UX**: one-click with resource warning, sane defaults, configure later
- **Docker orchestration**: orchestrator sidecar (has Docker socket) + service manifests (each service gets its own `services/<name>/docker-compose.yml` + `manifest.json`). Gateway never touches Docker directly.
- **Federation control**: `LIMITED_FEDERATION_MODE` + `AUTHORIZED_FETCH`, gateway syncs trust store → Mastodon domain allowlist via Admin API
- **Mastodon runs unmodified** — unaware of idk-net infrastructure
- **Service isolation**: each installable service has its own compose file. Adding PeerTube later won't affect Mastodon. Core `docker-compose.yml` doesn't change for third-party services.

## Section 1 (validated): Architecture Overview

Three new components:
1. **Orchestrator sidecar** — lightweight container with Docker socket, exposes internal API (install/start/stop/status)
2. **Service manifests** — `services/<name>/` with own `docker-compose.yml` + `manifest.json`
3. **Internal TLS** — self-signed CA, `*.idknet` wildcard cert, gateway serves HTTPS internally

Federation flow: Alice's Mastodon → HTTPS → Alice's gateway (TLS terminated, Ed25519 signed) → HTTP → Bob's gateway (Ed25519 verified) → HTTP → Bob's Mastodon

## Open questions

- How does bare `<hash>.idknet` route to Mastodon vs other services? May need `mastodon.<hash>.idknet` as actual LOCAL_DOMAIN, or use WEB_DOMAIN split
- SMTP: skip for MVP or provide minimal config?
- Media storage: local volume or S3-compatible?
- Elasticsearch: skip for MVP?
