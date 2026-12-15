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
◐ 55% (10/18) · 2 blocked · 1 dropped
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

### Doors

A door<sup>[?](../glossary.md#door "glossary")</sup> is a place where your node answers connections from outside. Each door has its own port and its own rules, so the admin pages are not on the internet port:

- **Public door:** HTTPS 8443, plus plain HTTP 8080. Friends' nodes and your phone on the road come in here. It serves peer RPC, the inbound and outbound proxy, internal routes, and the service proxies. Forward only 8443 on your router. Friends' nodes check this door against your personal CA<sup>[?](../glossary.md#certificate-and-personal-ca "glossary")</sup>, which they get from your contact card.
- **Admin door:** HTTPS 8444. Your browsers at home come in here. It serves the dashboard, owner sign-in, identity, the trust store, settings, and the service proxies. Do not forward this port on your router.
- **Service doors:** one port for each service, for you only. They are planned; the node does not open them yet. The gateway cannot enforce LAN-only itself, because Docker NAT hides the real source address; the deploy configuration does it. See [Admin door](../features/admin-door.md "admin-door").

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

### Post-quantum cryptography

A large enough quantum computer would break today's public-key cryptography. idk-net is ready for this in some parts, and not yet in others.

A connection to a door has four steps. Post-quantum work changes each step in a different way:

1. **Key exchange.** The caller lists the key exchanges it accepts, and the door picks one. Together they make a secret that seals the connection. This step proves nobody's identity.
2. **The door's certificate.** The certificate is the door's proof that it is really your node, and not an impostor. The door shows it, and the caller checks it against a personal CA that it trusts. A friend's node uses the CA from your contact card. Your phone and laptop use the CA that you installed. If the check fails, the caller hangs up.
3. **The caller's credential.** The caller proves who it is. A friend's node signs each request with its node key. Your phone signs with its device key. At the admin door, you use your password, and then a session cookie.
4. **The door's check.** The door checks the credential against its own lists: your friends, your trusted devices, and your owner password.

**Key exchange words.** A *classical* key exchange, such as X25519, P-256, or P-384, is one that a large quantum computer could break. A *hybrid* key exchange runs a classical key exchange and ML-KEM together, and mixes the two results. An attacker must break both. ML-KEM comes in two strengths: 768, which browsers use, and 1024.

**Two sides, two sets of rules.** Each connection has a caller and a door:

- **Calls to a friend's node.** Your node is the caller. It offers only `SecP384r1MLKEM1024`, with no fallback. If the friend's door cannot use it, the connection fails before any data moves.
- **The doors.** Your node is the door. The doors accept both hybrids first, and classical as a fallback. The public door takes calls from friends' nodes and from your phone on the road. The admin door and the service doors take your browsers. All the doors have the same rules.

So a call between two current idk-net nodes always uses `SecP384r1MLKEM1024`. But the public door still accepts a classical call from a browser, or from an old or changed node. The public door cannot tell a node from a browser during the key exchange.

**What needs the classical fallback.** Every current mainstream browser offers `X25519MLKEM768`: Chrome and Edge 131 (November 2024), Firefox 132 on a computer (October 2024) and 145 on Android (November 2025), and Safari on iOS 26 and macOS 26 (September 2025). On an iPhone, every browser uses Apple's network code, so the iPhone needs iOS 26. Tools need OpenSSL 3.5 (April 2025) or newer. The `curl` that comes with macOS uses LibreSSL and cannot use a hybrid. Homebrew's `curl` can.

| Part | Algorithm | Post-quantum |
|---|---|---|
| TLS key exchange on calls to a friend's node | Hybrid only: `SecP384r1MLKEM1024` (P-384 plus ML-KEM-1024) | Yes |
| TLS key exchange on the doors | Hybrid first: friends' nodes use `SecP384r1MLKEM1024`, and browsers use `X25519MLKEM768`. Classical X25519, P-256, and P-384 stay as a fallback | Yes, for current browsers |
| Private keys and tokens at rest | AES-256-GCM | Yes |
| Owner sessions | HMAC (JWT) | Yes |
| Node identity and request signatures | Ed25519 | No |
| Device keys | P-256 | No |
| The personal CA and the door certificates it signs | P-384 for new nodes. A node made before keeps P-256 until you replace its CA | No |

- The TLS rules are in one file, [policy.ts](../../gateway/server/src/tls/policy.ts): TLS 1.3 only, and the key exchange groups for the doors and for calls to a friend's node. They need OpenSSL 3.5 or newer. Check your runtime with `node -p process.versions.openssl`.
- Your node cannot call a friend's node on an older runtime or an older idk-net, because the call offers only `SecP384r1MLKEM1024`.
- Tests fail if a door stops accepting either hybrid or accepts TLS 1.2 ([app.test.ts](../../gateway/server/src/app.test.ts)), and if calls to a friend's node stop offering ML-KEM-1024, or accept a friend's door that has only ML-KEM-768, only classical, or only TLS 1.2 ([pinned-fetch.test.ts](../../gateway/server/src/net/pinned-fetch.test.ts)).
- Keys carry their type (`ed25519:…`), and contact cards have a version, so a new signature algorithm can come in a new card version.

**What we can do, and what waits.** The goal is the NSA advisory "Immediate Actions to Push Toward Post-Quantum" (December 2026) and the CNSA 2.0 levels: ML-KEM-1024 for key exchange, and ML-DSA-87 for signatures. The hybrid key exchanges come from RFC 10024.

- **On calls to a friend's node, we reach CNSA 2.0 for key exchange.** Both ends run idk-net, so we choose the algorithms. OpenSSL 3.5 has the hybrid `SecP384r1MLKEM1024`, but does not offer it by default, so both ends must ask for it. Node 24 has ML-DSA; Node 22 does not. The Docker images run Node 24.
- **On the doors, browsers set the limit.** Current browsers offer `X25519MLKEM768`, and we can require it. A browser that does not offer a stronger option cannot use one. When the doors require hybrid, the public door also refuses a classical call from an old or changed node.
- **The node's signatures can move now, with a design pass.** An ML-DSA-87 public key is about 2.6 KB in text, so it does not fit in the contact card's QR code with the rest of the card. Adding a friend needs a new design.
- **Phone keys wait for browsers.** A phone makes its key with WebCrypto in the browser. Chrome has ML-DSA in WebCrypto, Firefox plans it, and Safari has only said that it intends to add it. On an iPhone, Safari sets the limit. The risk until then is small: a phone's public key is kept only on your own node, and the session after sign-in uses HMAC.
- **Post-quantum certificates wait for browsers.** The personal CA and the TLS certificates can move only when browsers accept post-quantum certificates from a CA that you install. Chrome's path for public certificates is Merkle Tree Certificates, not large ML-DSA certificates, and it is not yet known how a personal CA fits in.
- **P-384 is not a quantum fix.** The advisory asks for P-384 as an interim step, but a quantum computer breaks P-384 as easily as P-256. Each device must install the new CA again, so the move is cheapest now, while there are few nodes and devices.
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
- [/] Get ready for post-quantum cryptography
  - [x] Write down which parts are post-quantum today: TLS key exchange uses hybrid X25519MLKEM768 by default (Node 22 with OpenSSL 3.5), and the signatures (Ed25519 for nodes, P-256 for devices and the CA) do not
  - [x] Add a check that fails when TLS stops using the hybrid key exchange
  - [x] Require TLS 1.3 on the doors and on calls to a friend's node
  - [-] Log each connection that uses a classical-only key exchange (Node does not tell a door which key exchange the caller used)
  - [x] On calls to a friend's node, offer only the hybrid SecP384r1MLKEM1024
  - [ ] On the doors, refuse a key exchange that is not hybrid, after a test shows that your phone and laptop browsers connect with hybrid only. Test on a node with hybrid-only doors; a page that loads passes. For a quick check of one door, use Homebrew's `curl` with `--curves X25519MLKEM768`, which prints `000` when the door refuses
  - [x] Move the Docker images to Node 24, which has ML-DSA. The images run Node 24 with OpenSSL 3.5. CI still tests on Node 22 and 24, because a developer's machine may run Node 22
  - [ ] Sign as a node with Ed25519 and ML-DSA-87 together, in a new contact card version
    - [ ] Design how to add a friend when the keys no longer fit in a QR code
  - [ ] Move the device keys from P-256 to ML-DSA #blocked waiting for ML-DSA in WebCrypto in Safari (Chrome has it; Firefox plans it)
  - [ ] Move the personal CA and the TLS certificates to post-quantum signatures #blocked waiting for browsers to accept post-quantum certificates from a CA you install. Chrome's public path is Merkle Tree Certificates, targeted for 2027
  - [ ] Move the personal CA and the TLS keys from P-256 to P-384, while there are few nodes and devices to move. New CAs use P-384, and an existing node moves when the owner replaces its CA (see [TLS certificates](../../gateway/server/src/tls/README.md "tls"))
