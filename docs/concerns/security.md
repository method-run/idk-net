---
id: security
title: Security
summary: >-
  Explains how your node decides who may do what. It covers the three ways to prove
  identity, what a trusted peer may use, and how secrets stay apart.
order: 5
parent: idk-net
kind: concern
aliases: [authentication, how requests are authenticated, permission model, secrets, access control]
tags: [system/security, concern/security]
---

# Security

<!-- idk-plans:progress:start (generated) -->
◐ 45% (5/11)
<!-- idk-plans:progress:end -->

Every request to your node must prove who sent it. There are three kinds of caller. You, the owner, log in with a password. A friend's node signs each request with its key. Your own services reach friends through the gateway, which signs for them. Anyone else can see only a few public pages, such as your contact card.

A friend that you trust can use all of your services. A node that you do not trust can use none of them. Your node keeps its private keys encrypted, and it uses a different secret for logins than for those keys. So a stolen login cannot unlock your keys.

This page is the overview. Each part links to the page that has the details.

<details>
<summary>How it works</summary>

### The three authentication paths

| Caller | Proof | What it may reach | Details |
|---|---|---|---|
| Owner (admin) | Password login, then the `idk_session` cookie (JWT) | Full admin: identity, trust store, settings, and the service proxies | [Owner authentication](../../gateway/server/src/auth/README.md "owner-auth") |
| Peer node | Ed25519 signature on each request (`X-IDK-Signature`, `X-IDK-PublicKey`), key must be `trusted` | Peer RPC and the services | [Crypto](../../gateway/server/src/crypto/README.md "crypto"), [Trust store](../../gateway/server/src/trust-store/README.md "trust-store"), [Proxy](../../gateway/server/src/proxy/README.md "proxy") |
| Local user → service | Session cookie, sent through the service proxy | That service | [Owner authentication](../../gateway/server/src/auth/README.md "owner-auth"), [Proxy](../../gateway/server/src/proxy/README.md "proxy") |

Every owner session has the same scope today. Device-scoped sessions for the owner's phone are planned; see [Trusted devices](../../gateway/server/src/device-rpc/README.md "trusted-devices").

How a peer request is checked, end to end:

```mermaid
sequenceDiagram
  participant Bob as Bob's node
  participant GW as Alice's gateway
  participant S as Alice's service
  Bob->>GW: POST /guestbook/entries + X-IDK-Signature, X-IDK-PublicKey
  GW->>GW: verify timestamp, replay, signature (crypto)
  GW->>GW: public key is a trusted peer? (trust store)
  alt fails
    GW-->>Bob: 401 bad signature / 403 unknown or not trusted
  else passes
    GW->>S: request + x-peer-publickey, x-peer-nickname
    S-->>GW: response
    GW-->>Bob: response
  end
```

<!-- idk-plans:zoom:start (generated) -->
Zoom in: [Gateway](../../gateway/README.md "gateway") · [Guestbook](../../services/guestbook/README.md "guestbook")
<!-- idk-plans:zoom:end -->

| Who | Result |
|---|---|
| Trusted peer | Services and peer RPC |
| Unknown, invited, pending or blocked peer | 403 on services |
| Owner | Full management |
| Anyone | Open endpoints only (listed on [Owner authentication](../../gateway/server/src/auth/README.md "owner-auth")) |

### Peer identity for services

After the gateway checks a peer, it adds `x-peer-publickey` and `x-peer-nickname` headers. Services trust these headers because the gateway verified the peer first. Incoming `x-peer-*` headers are removed before auth runs, so a caller cannot spoof them. The details are on [Proxy](../../gateway/server/src/proxy/README.md "proxy").

### Listeners

The gateway has separate listeners, so the admin surface is not on the internet port:

- Peer listeners: HTTP 8080 and HTTPS 8443. Peer RPC, the inbound and outbound proxy, internal routes, and the service proxies. Forward only 8443 on your router. Peers reach it over HTTPS pinned to the node's own certificate authority.
- Admin listener: HTTPS 8444. Dashboard, owner auth, identity, trust store, settings, and the service proxies. Do not forward this port on your router. The gateway cannot enforce LAN-only itself, because Docker NAT hides the real source address; the deploy configuration does it. See [Admin door](../features/admin-door.md "admin-door").

Services are reachable only through the gateway on the internal Docker network. See [Gateway](../../gateway/README.md "gateway").

### Internal endpoints

Routes under `/internal/*` (see [Trust store](../../gateway/server/src/trust-store/README.md "trust-store")) need no auth, so only internal callers may use them. [internal-guard.ts](../../gateway/server/src/internal-guard.ts) allows loopback (`127.0.0.0/8`, `::1`, IPv4-mapped forms) and the CIDRs in `INTERNAL_CIDRS` (default `10.10.0.0/24`). It excludes each CIDR's gateway address (`.1`), because published-port traffic can arrive from that address under Docker's userland proxy.

### Permission model

Today the model is simple: a trusted peer can use every service. The UI shows trusted or not trusted. A planned model adds per-service rules for each peer:

```
bob.home:   access_policy: allow_all       service_exceptions: [music]
            → Bob can use everything except music
carol.home: access_policy: allow_specific  service_exceptions: [files, backup]
            → Carol can use only files and backup
```

These fields are not in the database yet.

### Secrets

[secrets.ts](../../gateway/server/src/secrets.ts) resolves two independent secrets at boot:

| Secret | Env var (compose) | Role |
|---|---|---|
| `JWT_SECRET` | `IDK_JWT_SECRET` | Signs owner session JWTs. The guestbook shares it to check the same cookies. |
| `ENCRYPTION_SECRET` | `IDK_ENCRYPTION_SECRET` | Derives the AES key for private keys and tokens at rest ([Crypto](../../gateway/server/src/crypto/README.md "crypto")). |

- Outside dev, the node refuses to boot when a secret is missing, a known default, or shorter than 32 characters. The error says how to make one (`openssl rand -hex 32`). The guestbook must reject the same JWT defaults.
- For each secret the order is: environment variable, then the persisted file (`IDK_SECRETS_FILE`, default `/data/secrets.json`, mode 0600), then a new random 64-hex value. A fresh node gets two independent secrets.
- If only `JWT_SECRET` is set and nothing is persisted, the encryption secret falls back to it. This keeps old deployments working, because their data is already encrypted with that value.
- A secrets file that does not parse stops the boot. Making new secrets would make the encrypted data unreadable.
- In dev (`IDK_DEV=1` or `NODE_ENV` development or test), fixed insecure values are used and nothing is persisted.
- Outside dev, the node refuses to start when the database password is a known default (`idk`, `postgres`, `password`, or empty). Compose falls back to `idk` when `IDK_GATEWAY_DB_PASSWORD` is unset, so set it in `.env`.

</details>

<details>
<summary>Why it works this way</summary>

- **Separate secrets.** An admin session must never expose the private keys. A compromise of the session layer must not be able to decrypt them.
- **Fail closed.** A missing or default JWT secret lets anyone forge an owner session. So the node stops instead of starting in an unsafe state.
- **No central authority.** Trust comes from contact cards that people exchange, not from a directory. Peer traffic is pinned to the fingerprint of each node's own self-signed certificate, so encryption does not depend on a public CA. A per-node CA and Let's Encrypt support are planned in [TLS certificates](../../gateway/server/src/tls/README.md "tls"). Every helper that adds an outside service (Duck DNS, STUN, UPnP, tunnels) is optional and off unless the owner picks it.
- **Tunnels.** A TCP-passthrough tunnel keeps peer encryption end to end. An HTTP-terminating tunnel lets the relay operator read peer traffic; signatures still stop tampering. See [Tunnel options](../TUNNEL_OPTIONS.md "tunnel-options").
- **Careful core.** The project treats security and correctness as real priorities: timestamp windows with future-skew limits, a replay guard, pinned TLS, SSRF checks that reject control characters, spoofed-header stripping, and encryption at rest for each secret.

</details>

## Tasks

- [x] Add rate limits to the gateway (for example 100 requests per minute per IP on public endpoints, higher for authenticated peers) before you expose it to untrusted networks
  - [x] Limit login attempts on the admin door ([login-limiter.ts](../../gateway/server/src/auth/login-limiter.ts))
- [/] Reject weak JWT secrets at boot
  - [x] Require a JWT secret, or generate a strong one ([secrets.ts](../../gateway/server/src/secrets.ts) `loadOrCreateSecrets`)
  - [x] Reject secrets shorter than 32 characters ([secrets.ts](../../gateway/server/src/secrets.ts) `resolveSecret`)
  - [x] Reject known default secrets ([secrets.ts](../../gateway/server/src/secrets.ts) `KNOWN_DEFAULTS`)
  - [ ] Reject low-entropy secrets (all the same character, sequential patterns)
- [ ] Let the owner allow or deny each service for each peer (`access_policy`, `service_exceptions`)
- [x] Refuse a default database password (`idk`, `postgres`, `password`, or empty) outside dev ([secrets.ts](../../gateway/server/src/secrets.ts))
- [ ] Put the gateway database on its own Docker network, so that services can not reach it (see [Federated apps (Mastodon-style social)](../features/mastodon.md "mastodon"))
- [ ] Get ready for post-quantum cryptography
  - [ ] Write down which parts are post-quantum today: TLS key exchange uses hybrid X25519MLKEM768 by default (Node 22 with OpenSSL 3.5), and the signatures (Ed25519 for nodes, P-256 for devices and the CA) do not
  - [ ] Add a check that fails when TLS stops using the hybrid key exchange
  - [ ] Move the signatures to a post-quantum algorithm. Phones wait until browsers support one in WebCrypto
