# idk-net Architecture

A decentralized, access-controlled personal network. Every person runs a **node**;
nodes reach each other directly by exchanging signed **contact cards** — there is no
central directory or server.

For the narrative walkthroughs, see [docs/at-a-glance/](docs/at-a-glance/). This file
is the high-level map.

## Repository layout (npm workspaces)

```
gateway/
  server/    # Fastify + TypeScript: identity, trust store, peer-RPC, proxy, auth, crypto, net, notifications
  client/    # React 19 + TanStack Router admin dashboard (served at /admin/)
services/
  guestbook/
    server/  # First hosted service — its own Fastify API and its own database
    client/  # Guestbook UI
dns/         # CoreDNS config for intra-Docker .idknet resolution
docs/        # Architecture, setup guides, design plans, reviews
```

> Note: only `gateway/server` and `services/guestbook/server` are npm workspaces
> (see root `package.json`). The two clients are installed and built separately
> (they have their own `package-lock.json`). Root `npm test`/`npm run build` cover
> the servers; `npm run typecheck`/`npm run lint` cover all four.

## Runtime (Docker Compose)

Five containers: `gateway`, `gateway-db` (Postgres), `guestbook`, `guestbook-db`
(Postgres), and `dns` (CoreDNS). Each service brings its **own database** — the
guestbook never touches the gateway's schema. An opt-in `upnp` sidecar exists behind
a compose profile.

The gateway is the only container that exposes ports to the outside: **8080** (HTTP
admin/LAN) and **8443** (HTTPS, internet-facing peer traffic). Services are reachable
only through the gateway on the internal Docker network.

## Identity & trust

- **Identity** = an Ed25519 key pair generated on first boot; the private key is
  encrypted at rest (AES-256-GCM). A node's `hash_domain` (first 8 hex of SHA-256 of
  its public key) is its name on the network: `<hash>.idknet`.
- **Trust store** = a peer table with an explicit lifecycle: `invited` → `trusted`,
  `pending_inbound` → `trusted`, `trusted` ↔ `blocked`, `invite_failed`.
- **Contact card** = signed JSON carrying `{public_key, hash_domain, endpoints,
  tls_fingerprint}`. Adding a peer sends a signed invite; acceptance is mutual and
  signed both ways.

## Authentication (three paths)

| Caller | Proof | Scope |
| --- | --- | --- |
| Owner (admin) | `idk_session` cookie (JWT), password login | Full admin |
| Peer node | Ed25519 signature on the request | Peer-RPC + signed service traffic |
| Local user → service | session cookie forwarded through the proxy | The service |

Secrets: the session-signing secret (`JWT_SECRET`, supplied as `IDK_JWT_SECRET` in
docker-compose) and the at-rest encryption secret (`ENCRYPTION_SECRET` /
`IDK_ENCRYPTION_SECRET`) are **separate roles** — an admin session never exposes the
private keys, and a session-layer compromise must not decrypt them. The node refuses
to boot with a missing/default/weak secret; a fresh node can generate strong ones.

## Request routing (two transparent proxies)

- **Outbound** (`proxy/outbound.ts`): a local service addresses
  `guestbook.<peer-hash>.idknet`; the gateway intercepts it, signs it with Ed25519,
  and forwards to the peer's real endpoint over HTTPS with the peer's TLS cert
  **pinned by fingerprint** (no public CA needed).
- **Inbound** (`proxy/inbound.ts`): a signed request to `guestbook.<own-hash>.idknet`
  is signature-verified, stamped with `x-peer-*` identity headers, and handed to the
  local service container. Spoofed `x-peer-*` headers are stripped first.

## Reachability (all strictly optional)

Self-hosting from a residential connection is handled by opt-in helpers, none required
for the system to work: admin-set public endpoint, Duck DNS dynamic DNS, STUN-based IP
detection, UPnP port forwarding, and webhook/email alerts on address changes. See
[docs/CROSS_NETWORK_SETUP.md](docs/CROSS_NETWORK_SETUP.md) and
[docs/TUNNEL_OPTIONS.md](docs/TUNNEL_OPTIONS.md).

## Tech stack

TypeScript, Fastify 5, React 19 + TanStack Router, PostgreSQL + Drizzle ORM, Ed25519
(`@noble/ed25519`), self-signed TLS (`@peculiar/x509`), argon2id passwords, Docker
Compose, CoreDNS, Vitest.
