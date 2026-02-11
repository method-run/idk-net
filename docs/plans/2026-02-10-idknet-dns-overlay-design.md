# Design: .idknet DNS Overlay Network

## Goal

Enable third-party federated apps (Mastodon, PeerTube, etc.) running behind idk-net gateways to communicate with each other transparently, without code modifications. Apps use `.idknet` domains to address peer nodes, and the gateway handles peer resolution, request signing, and proxying beneath the application layer.

## Key Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Naming scheme | 8-char hex hash of public key | Globally unique, stable (doesn't change if nickname changes), collision-proof |
| DNS approach | Wildcard `*.idknet` → gateway IP | Stateless DNS, no API integration needed, single static config |
| Service routing | Subdomain-based (`service.hash.idknet`) | Each service gets root-level paths. Standard web pattern. Path-prefix OK for idk-net native apps in the interim. |
| Petnames | UI-only display aliases | Local trust store nicknames don't affect DNS or federation identity |
| TLS (internal) | HTTP within Docker | `.idknet` domains are Docker-internal only. Production TLS is a later concern. |
| Contact card | v2, clean break | Pre-release, no backwards compatibility needed |
| App modifications | Config/env vars only | No code changes to third-party apps. E.g. Mastodon: `LOCAL_DOMAIN`, `LOCAL_HTTPS=false` |

## Naming Scheme

Each node's canonical `.idknet` domain is derived from its Ed25519 public key:

```
sha256(public_key_bytes).hex().slice(0, 8)  →  e.g. "3f8a1c2b"
canonical domain: 3f8a1c2b.idknet
```

- 8 hex chars = 2^32 possible values (~4 billion)
- Birthday paradox: ~65,000 nodes before 50% collision chance
- Negligible risk for personal networks (10-100 peers)

The hash is deterministic from the public key — any node can verify it. It's stored explicitly in the contact card for convenience.

### Petnames vs Canonical Names

The trust store's editable `nickname` field is a **petname** — a local alias for UI display only. It never appears in DNS, federation URLs, or signed data.

The canonical `.idknet` domain is derived from the public key and is the same everywhere. This is what third-party apps (Mastodon) use as their `LOCAL_DOMAIN`.

If Alice has two peers who both call themselves "bob", she renames one locally (petname). The canonical hash domains are different, so there's no conflict in DNS or federation.

## Architecture Overview

```
                         Docker Network (one node)
                    +----------------------------------+
                    |                                  |
                    |  +----------+   +-----------+   |
                    |  | CoreDNS  |   | Mastodon  |   |
                    |  | *.idknet |   | LOCAL_DOMAIN= |
                    |  | → gw IP  |   | mastodon.     |
                    |  +----------+   | 3f8a1c2b.     |
                    |                 | idknet    |   |
                    |  +----------+   +-----+-----+   |
                    |  |Guestbook |         |         |
                    |  | :3001    |         |         |
                    |  +----+-----+   HTTP  |         |
                    |       |         (Docker-internal)|
                    |  +----+---------+-----+-----+   |
                    |  |         Gateway           |   |
                    |  |  - Host routing           |   |
                    |  |  - idk-net signing        |   |
                    |  |  - Trust store            |   |
                    |  |  - Outbound peer proxy    |   |
                    |  +------------+--------------+   |
                    +---------------|------------------+
                                   |
                          Real endpoint (IP:port)
                          idk-net Ed25519 signed
                                   |
                    +---------------|------------------+
                    |  +------------+--------------+   |
                    |  |      Peer's Gateway       |   |
                    |  |  - Verify idk-net sig     |   |
                    |  |  - Route to local service |   |
                    |  +---------------------------+   |
                    +----------------------------------+
```

## Contact Card v2

```json
{
  "version": 2,
  "nickname": "bob",
  "public_key": "ed25519:AAAA...",
  "hash_domain": "3f8a1c2b",
  "endpoints": ["http://203.0.113.5:8080"]
}
```

- `hash_domain`: 8-char hex hash of the public key. Explicitly included so consumers don't need to reimplement the hash.
- `endpoints`: Real network endpoints for gateway-to-gateway communication. The `.idknet` domain is never in endpoints — it's a local overlay, not a routable address.

## DNS Container

A CoreDNS (or dnsmasq) container added to Docker Compose. Configuration is static:

```
*.idknet → <gateway-container-IP>
*        → forward to upstream DNS (8.8.8.8, etc.)
```

All service containers use this DNS server via Docker's `dns:` config. The DNS server has no state and no API integration — it doesn't need to know which peers exist.

## Gateway Routing (Host Header)

The gateway inspects the `Host` header to determine request intent:

| Host header pattern | Meaning | Action |
|---|---|---|
| `<service>.<my-hash>.idknet` | Inbound: peer (or local service) requesting my service | Route to local service by subdomain |
| `<my-hash>.idknet` | Inbound: gateway API/UI | Existing gateway routes |
| `<service>.<peer-hash>.idknet` | Outbound: local service requesting a peer's service | Proxy to peer (sign + forward) |
| `<peer-hash>.idknet` | Outbound: local service requesting peer's gateway | Proxy to peer (sign + forward) |
| Anything else | Normal request (browser, external) | Existing behavior |

### Outbound Proxy Flow

1. Local service (e.g., Mastodon) makes HTTP request to `mastodon.3f8a1c2b.idknet`
2. DNS resolves to gateway's Docker IP
3. Gateway receives request, extracts `3f8a1c2b` from Host header
4. Looks up peer by `hash_domain` in trust store
5. Verifies peer status is `trusted`
6. Signs request with idk-net Ed25519 (`identityService.signRequest()`)
7. Forwards to peer's real endpoint, **preserving the original Host header**
8. Peer's gateway verifies signature, routes to their local service
9. Response flows back through both gateways

### Inbound Routing

When a signed request arrives at the gateway's real endpoint:
1. Dual-auth middleware verifies the idk-net Ed25519 signature (existing)
2. Gateway checks the `Host` header (e.g., `mastodon.3f8a1c2b.idknet`)
3. Recognizes `3f8a1c2b` as own hash domain
4. Extracts service name (`mastodon`) from subdomain
5. Proxies to the corresponding local service container

## Signing Coexistence

idk-net Ed25519 signing and application-level signing (e.g., ActivityPub HTTP Signatures) coexist as separate layers:

| Layer | Headers | Purpose |
|-------|---------|---------|
| idk-net | `X-IDK-Signature`, `X-IDK-PublicKey` | Gateway-to-gateway authentication |
| ActivityPub | `Signature`, `Digest` | App-to-app federation authentication |

The `Host` header (e.g., `mastodon.3f8a1c2b.idknet`) is preserved end-to-end through both gateways. Since ActivityPub HTTP Signatures include the `host` in signed data, and the host is never rewritten, both signature layers remain valid.

## TLS Strategy

**Now (development):** HTTP within Docker. `.idknet` domains are Docker-internal. Third-party apps configured for HTTP federation (e.g., Mastodon `LOCAL_HTTPS=false`).

**Later (production):** Custom CA with wildcard cert for `*.idknet`. All service containers configured to trust the CA. Gateway terminates TLS for `.idknet` traffic within Docker. Real endpoint TLS (Let's Encrypt, etc.) is separate and independent.

## Database Changes

### `node_identity` table
- Add `hashDomain` column (8-char hex string, computed at identity creation)

### `trusted_peers` table
- Add `hashDomain` column (8-char hex string, from contact card v2)
- Index on `hashDomain` for fast lookup during proxy routing

## Implementation Slices

1. **Contact card v2 + hash domain generation**: Extend identity service to compute and store hash domain. Update contact card format and validation.
2. **Trust store hash_domain storage**: Add column, store peer hash domains on add. New internal lookup endpoint.
3. **DNS container**: Add CoreDNS to Docker Compose with wildcard `.idknet` config. Configure service containers to use it.
4. **Outbound proxy plugin**: New Fastify plugin for Host-header routing. Sign and forward requests to peers.
5. **Inbound Host routing**: Extend existing routing to recognize `.idknet` Host headers and route to correct local service.
6. **Validation**: One node's guestbook writes to another node's guestbook via `guestbook.<hash>.idknet`.

## Why Not Alternatives

| Alternative | Why not |
|---|---|
| GNS (GNU Name System) | Per-viewer names are fundamentally incompatible with ActivityPub's globally-consistent domain model |
| URL rewriting (petname domains) | Breaks HTTP Signatures (signed Host header), requires MITM body rewriting of JSON-LD, fragile against protocol changes |
| Forward HTTP proxy | HTTPS CONNECT tunneling prevents inspection/modification of requests |
| Gateway ActivityPub bridge | Enormous engineering effort (reimplementing half of Mastodon) |
| Nickname as domain (no hash) | Name collisions break federation identity. Hash ensures global uniqueness. |
