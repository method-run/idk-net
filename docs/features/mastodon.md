---
id: mastodon
title: Federated apps (Mastodon-style social)
summary: >-
  Planned: host a federated social app, such as GoToSocial, on your node.
  Your app will federate only with your trusted peers, never with the open fediverse.
parent: services
parents:
  work: work-federated-apps
  feature: apps
kind: feature
code:
  - gateway/client/src/pages/Services.tsx
aliases: [social, gotosocial, fediverse, peer federation, federated apps, Federated apps (Mastodon-style social)]
tags: [system/services/mastodon, feature/apps/mastodon, work/work-federated-apps/mastodon]
---

# Federated apps (Mastodon-style social)

This page is the plan for hosting social apps that use ActivityPub on your node. Today the node hosts one service, the guestbook. GoToSocial is the reference app, but the design works for any app (Mastodon, PeerTube, Lemmy, or your own server). Each app keeps its permanent identity at your node's `<hash>.idknet` name.

The goal is a private fediverse. Your app can follow, boost, and reply with the apps of your idk-net peers, and with no one else. The network enforces this, not only a setting: the app has no route to any server that is not a trusted peer. When you block a peer, federation with that peer stops in both directions.

You reach your own app from your devices through [owner access](./owner-access.md "owner-access"). The work comes in layers: a shared base (host a service and reach it), then peer federation, then an optional one-click installer.

<details>
<summary>How it works</summary>

### Layers

```mermaid
flowchart LR
  base[Shared base: registry + owner access] --> example[Worked example: GoToSocial]
  example --> fed[Peer federation relay]
  example -.optional.-> orch[One-click orchestrator]
```

The two hardest, most privileged parts (the federation relay and the Docker-socket orchestrator) wait until the base works. Order: M0 → M1 home and M2 road (on [Owner access](./owner-access.md "owner-access")) → M3 real app → M4 federation. Spike M4.1, the signature harness, early: it is the go/no-go gate for the whole federation bet. M5 is optional and can come after M3. The `.idknet` SANs and apex routing are shared by owner access and federation, and are built once.

### The shared foundation (M0)

The [service registry](../../gateway/server/src/services/README.md "service-registry") is the shared foundation: a `services` table that [index.ts](../../gateway/server/src/index.ts) builds its routes from at boot, admin `/services` routes, a device-facing service list that reads the table, a Services page that lists services from it, the dedicated-port door builder `buildServiceDoorApp` (built but bound to no listener), and a boot guard that refuses a default DB password in production. Verify it against real Postgres before M3. Its tasks are on [Service registry](../../gateway/server/src/services/README.md "service-registry"), in the [Hosting apps](../work/hosting-apps.md "work-hosting-apps") stream.

### Runtime choice

| | GoToSocial (reference) | Full Mastodon (advanced, resource-gated) |
|---|---|---|
| Footprint | One Go binary (~40–100 MB) and one Postgres | 5 containers: web (Puma), streaming (Node.js), Sidekiq, Redis, Postgres; 2–4 GB RAM, 30 GB+ disk |
| Runs on a Pi | Yes | Not reliably |
| Clients | Mastodon client API: Tusky, Ivory, Elk work | Native Mastodon UI |
| Federation control | ActivityPub, HTTP Signatures, built-in allowlist federation | `LIMITED_FEDERATION_MODE=true` (allowlist only) and `AUTHORIZED_FETCH=true` (signatures on every request, GETs too); admin API `GET/POST/DELETE /api/v1/admin/domain_allows` |
| Migrations | In-process, single binary; safer to upgrade and roll back | Pre/post-deploy ordering; not cleanly reversible |

Mastodon facts that still hold: images `ghcr.io/mastodon/mastodon` (web and Sidekiq) and `ghcr.io/mastodon/mastodon-streaming` (v4.5.7 at research time); all config in a flat `.env.production`; four generated secrets (`SECRET_KEY_BASE`, `OTP_SECRET`, `VAPID_PRIVATE_KEY`, `VAPID_PUBLIC_KEY`); `LOCAL_DOMAIN` is **permanent** once federation starts; HTTPS is enforced for federation in production. Open for a full-Mastodon profile: SMTP, media storage (local volume or S3-compatible), Elasticsearch.

Both apps run **unmodified** and unaware of idk-net. Each installable app has its own `docker-compose.yml`; the core compose file does not change for third-party apps.

### Identity and certificates

- The federation identity is the single-label apex **`<hash>.idknet`**. It comes from the node's Ed25519 key, so it is permanent and independent of IP. Handles look like `acct:owner@<hash>.idknet`; WebFinger, actor, inbox, and outbox all live under it. The instance's domain setting (`GTS_HOST`, Mastodon `LOCAL_DOMAIN`) is `<hash>.idknet`.
- Federation TLS uses the node's personal CA (see [TLS certificates](../../gateway/server/src/tls/README.md "tls")). The internal egress listener serves a leaf for each trusted friend, `<friendhash>.idknet` and `*.<friendhash>.idknet`, signed by that CA, and the instance trusts the personal CA (`GET /identity/ca-cert`, installed into the container's trust store). Use per-friend leaves, not one `*.idknet` leaf: a wildcard covers one label, so `*.idknet` does not cover `social.<friendhash>.idknet`. The egress listener signs a friend's leaf only for a trusted friend, and drops it when the friend is blocked or removed. Do not confuse the two node CAs: friends' gateways pin the ML-DSA-87 `node_ca` from the card; containers and your devices trust the P-384 personal CA.

### Browsing a friend's app through your node (planned, after M4)

Some links in an app take your browser to a friend's instance, not your own. Your devices can not reach a friend's node: its door takes only signed node requests, and your devices do not resolve or trust its names. The plan: your node relays these requests.

1. Your device's DNS (tunnel or LAN) answers every `.idknet` name with your own node.
2. The owner listener answers `social.<friendhash>.idknet` with a per-friend leaf from your personal CA, the same leaf the egress listener uses.
3. Your gateway relays the request to the friend's node as a signed node call, pinned to the friend's `node_ca`.
4. The friend's app sees your node as a logged-out visitor. Links need no rewriting, because the URL stays the friend's real name.

How often each app needs it:

- **PeerTube: always.** The player loads a friend's video, its playlists, and its tracker from the friend's instance. Redundancy (mirroring) does not remove this; PeerTube says redundancy is not a failover system.
- **Mastodon: rarely.** It serves a friend's media from its own cache or its own `media_proxy` URL, and downloads again when the cache is gone. Only "open original page" links go out.
- **GoToSocial: rarely.** It caches a friend's media and fetches it again on demand.
- **Lemmy: one setting.** `image_mode: ProxyAllImages` routes a friend's images through your instance.

Rules and traps:

- **Read only.** Relay only GET, HEAD, and OPTIONS from a browser. Send no cookies, and drop `set-cookie`. You do not sign in to a friend's app through your node.
- **Owner listener only.** Never serve a friend's leaf on the public door. The owner listener has no login, so any device on your LAN could use the relay: one more reason for read only.
- **Never relay `node.<friendhash>.idknet`.** That name is for gateway-to-gateway calls.
- **The relay today buffers.** It caps a response at 10 MB, gives up after 30 s, and forwards only `Host`, the signatures, and `Content-Type`. Video needs streaming, no total timeout (an idle timeout instead), and pass-through of `Range` (with `206`, `Content-Range`, `Accept-Ranges` back), `If-None-Match`/`ETag`, `If-Modified-Since`, `Accept`, and `Origin`. Build the streaming relay once, for the egress listener and the browser relay (F3, F6).
- **No WebSockets.** The relay has no upgrade path. The PeerTube tracker is a WebSocket on the friend's instance, so viewer-to-viewer sharing fails and the player falls back to plain HTTP. Keep it that way: turn P2P off in PeerTube, because WebRTC between viewers goes around both nodes and shows each viewer's IP.
- **What the friend sees:** your node, never your device or its IP. The friend's rules for your node apply (see D12).

### Federation routing

ActivityPub server-to-server traffic is WebFinger (`/.well-known/webfinger`), host-meta, nodeinfo, actor fetches, and inbox/outbox POSTs. Each carries an RSA **HTTP Signature** over `(request-target) host date digest`.

- **Outbound (our instance → peer).** The instance resolves `<peerhash>.idknet` (CoreDNS wildcard → gateway, see [DNS](../../dns/README.md "dns")) and dials it over HTTPS. The outbound proxy ([proxy/outbound.ts](../../gateway/server/src/proxy/outbound.ts)) looks up the peer in the trust store, signs with both node keys (Ed25519 and ML-DSA-87), and forwards pinned to the friend's `node_ca`. It refuses any peer whose status is not `trusted`. This is the peer-scoping gate.
- **Inbound (peer → us).** The inbound router ([proxy/inbound.ts](../../gateway/server/src/proxy/inbound.ts)) verifies both node signatures, checks the caller is a trusted peer, and forwards to the local instance.
- **Two signing layers, never mixed.** The node signatures (Ed25519 and ML-DSA-87) on the relay are the transport and trust gate. The instance's RSA HTTP Signature is the application identity. The relay must carry **both** and be byte-transparent to the inner one: the ingress verifies the peer signature, strips `x-peer-*`, and hands a clean AP request to the instance. **Trap:** "just let AP-signed traffic through" without the peer check would open the ingress to the whole internet.

Flow: Alice's instance → HTTPS → Alice's gateway (TLS ends, Ed25519 signs) → Bob's gateway (Ed25519 verified) → Bob's instance.

### Fixes the relay needs (F1–F7)

Each is a defect in today's path, checked against the code.

- **F1 — No listener on `.idknet:443`.** Portless AP URLs mean port 443; the outbound hook lives on the peer app on 8443/8080. Fix: an internal egress listener on the service network at `:443`, serving the `*.idknet` leaf, with the outbound hook and source gating.
- **F2 — Wildcard vs label count.** `parseIdknetHost` accepts 1 or 2 labels; the inbound router requires a service label. A `*.idknet` leaf covers only one label, and our own instance checks SANs fully. Fix: bind federation to the apex `<hash>.idknet` and route the apex to a configured federation upstream. Service subdomains keep working for peers because the peer hop pins the certificate and ignores SANs. The planned owner routing decision on [Owner access](./owner-access.md "owner-access") reserves the apex for this.
- **F3 — The relay drops what signatures need.** Outbound sends only `Host`, the idk-net signed headers, and `Content-Type`; inbound forwards `x-peer-*` and `Content-Type` and lets `fetch()` rewrite `Host`. Request bodies are collected as UTF-8 strings ([proxy/body.ts](../../gateway/server/src/proxy/body.ts)). Fix: a federation-transparent relay that keeps `Host = <hash>.idknet`, passes `Signature`, `Date`, `Digest`, `Accept`, `Content-Type`, `User-Agent` verbatim, forwards the raw body byte-intact, adds `X-Forwarded-Proto: https`, and still strips `idk_session` and hop-by-hop headers. Use a raw `http.request`, not `fetch`, inbound.
- **F4 — Never through the dual-auth path proxy.** `createDualAuthMiddleware` ([auth/middleware.ts](../../gateway/server/src/auth/middleware.ts)) re-parses and re-serializes JSON bodies, which breaks `Digest`, and `/<name>/` paths break root URLs. Fix: a guard so a federation Host never falls into the `/<svc>/` path.
- **F5 — Replay collision (fixed).** The replay guard now keys on the ML-DSA-87 signature bytes, which differ for each request, so two identical requests in one second both pass. Nodes sign the same string as before. See [Crypto](../../gateway/server/src/crypto/README.md "crypto"). The history: Ed25519 signatures are deterministic, and the signed payload is still `ts:method:path:bodyHash` (`createSignaturePayload` in [crypto/signing.ts](../../gateway/server/src/crypto/signing.ts)). The replay guard reserves the whole signature string ([crypto/verification.ts](../../gateway/server/src/crypto/verification.ts)). Two identical deliveries in the same second (AP fan-out) collide, and the second is dropped. Fix: a random nonce in the signed payload (or sub-second plus nonce keys in the guard). This changes the node-to-node signing contract; scope it carefully. Video players hit it too, with repeated GETs (see "Browsing a friend's app"). A cheaper fix to check first: since card version 4, every request also carries an ML-DSA-87 signature, and Node signs ML-DSA with fresh randomness, so two identical requests get different ML-DSA signatures. Keying the replay guard on `X-IDK-Signature-PQ` instead of the Ed25519 signature may fix the collision with no change to the signed payload. Check that ML-DSA is strongly unforgeable (an attacker can not make a second valid signature from a seen one) before relying on it.
- **F6 — Buffering and size caps.** Outbound caps peer responses at 10 MB and buffers; request bodies are capped at 1 MB; the inbound response from the local service is buffered with **no cap** (`arrayBuffer()` in inbound.ts), a hostile-peer OOM risk on a Pi. Media can exceed 10 MB. Fix: stream both ways for federation; meanwhile add an inbound cap and timeout.
- **F7 — The app's own SSRF guard.** Mastodon and GoToSocial refuse RFC1918 targets, and `.idknet` resolves to `10.10.0.10`. Fix: turn the guard off (`ALLOW_ACCESS_TO_HIDDEN_SERVICE=true` on Mastodon, the equivalent on GoToSocial) **only** under `internal: true` / `egress: peers`. Keep it on under `egress: internet`, or that grant becomes host-LAN SSRF.

### Peer-only egress (the keystone)

Today the apps share one `idknet` bridge (`10.10.0.0/24`) with NAT and full internet egress. Each database has its own `internal` network with its one app, so an app can not reach another database. A container dropped on `idknet` still reaches the open internet, so scoping must be built.

- **Topology lock.** The instance runs on `internal: true` networks with no NAT: one for its own DB, one egress network shared only with the gateway. Its only route out is the egress listener, and the outbound proxy relays only to trusted peers. It cannot `curl https://mastodon.social` or resolve non-`.idknet` names. Egress modes: `none` (default without federation), `peers` (adds the gateway route and `.idknet` resolution), `internet` (NAT bridge, loud opt-in, breaks the peer-only property).
- **Close the signing oracle.** The outbound proxy accepts only callers in `INTERNAL_CIDRS` (loopback and the node's Docker network), so the internet can not use it. Within the node it still checks only the destination, so it signs for any local caller. A managed service on its own network is outside `INTERNAL_CIDRS`, so the egress listener must allow it on purpose. On the egress listener: sign only for registered `egress: peers` services, and only to the caller's own service label on the peer. The dedicated network is the real boundary (Docker bridges do not stop L3 spoofing); IP and label checks are defense in depth. Add a per-source rate limit and an audit log of every signed relay.
- **Isolation.** Each managed service gets its own Docker network (service, its DB, the gateway) on a subnet outside `INTERNAL_CIDRS`, so [internal-guard.ts](../../gateway/server/src/internal-guard.ts) rejects `/internal/*` from it. No CoreDNS on the service network by default. Never share `JWT_SECRET`, the identity key, or the CA key with an instance.
- **Trust store = allowlist.** Sync the trust store into the instance allowlist (GoToSocial allowlist federation, or Mastodon `LIMITED_FEDERATION_MODE` + `AUTHORIZED_FETCH` + `domain_allows`). A trusted peer adds `<peerhash>.idknet`; blocking a peer makes the inbound router refuse it **and** removes the allow entry. Moderation becomes "un-trust the peer".

| Boundary | Mechanism | Result |
|---|---|---|
| Egress | `internal: true` networks, gateway-only egress listener, trusted-peer relay, source and service gating | Reaches peers' social surface only |
| Credentials | No shared `JWT_SECRET`, identity, or CA keys; door strips `idk_session` | Instance cannot mint or steal idk-net sessions |
| Data plane | Per-service networks, DB creds off defaults, subnets outside `INTERNAL_CIDRS` | Instance cannot reach the gateway DB or `/internal/*` |
| Federation TLS | Personal-CA leaf per trusted friend; peer hop pinned to the friend's `node_ca` | No public CA; MITM blocked |
| Two signing layers | Ed25519 trust gate; RSA HTTP-Sig app identity; byte-transparent relay | Neither layer forges the other |
| SSRF guard | Off only under `egress: peers` | No host-LAN SSRF |

### Limits and non-goals

- No bridge to the public fediverse; no changes to the social software; not a general web proxy or VPN.
- **Cross-peer references fracture.** If Bob boosts Carol, and Carol is not Alice's peer, Alice cannot fetch Carol. This is correct scoping, but visible.
- **Residual risk.** A compromised instance can still attack peers' social surface at the ActivityPub layer, signed as us, rate-limited and audited. The peer recovers by defederating. It cannot reach other local services, `/internal/*`, the gateway DB, or mint sessions.
- **Peers see logged-out pages** in the first proof of concept (D12, below).

### The worked example (M3)

A "resolution-ready container" serves at `/`, honors `X-Forwarded-*`, and sets its host to `<hash>.idknet`. The example compose pins images by digest, has its own DB and network, uses non-default credentials, resource caps, a healthcheck, and volumes. Until the orchestrator exists, the admin attaches the gateway to the container network by hand. Gotcha: `docker compose up --force-recreate` on the gateway drops that manual attachment.

### The orchestrator (M5, deferred)

The gateway is the brain (DB, registry, `ENCRYPTION_SECRET`); an opt-in sidecar is the hands and holds the Docker socket the gateway must never touch.

- A `--profile orchestrator` compose service mounts the socket and the repo `services/` directory read-only. It only runs `docker compose -p idk-<name> up` on repo-shipped compose files at the digests pinned in `manifest.json`. No shell: an exec-array executor and a service-name allowlist. Auth uses the HMAC pattern planned for the [LAN sidecar](../../services/lan-sidecar/README.md "lan-sidecar") on a dedicated internal network; the port is never published.
- Async jobs: `POST /services/:name/install` returns a job id; `GET /services/:name/status` walks `installing-network → provisioning-db → migrating → creating-account → waiting-health → ready | error:<step>`. Also `up`, `down`, `remove {keepData}`, `logs`, `host-info` (RAM and disk for the resource gate). On failure: compose down, network rm, drop the half-made DB; retry is idempotent.
- Secrets are made once (the manifest's own secret step, for example Mastodon's `rails secret` and VAPID task via `docker run --rm <pinned>`), encrypted with `ENCRYPTION_SECRET`, and reused on recreate, upgrade, and restore.
- First-boot account: the password returns once over HMAC and the UI shows it once, never logged.
- Registry row: `tier: managed`, `exposure: dedicated-port`, `egress: peers`, `app_host = <hash>.idknet`. The orchestrator connects the gateway to the service network at install; a boot reconcile pass restores wiring; containers use `restart: unless-stopped`.
- Upgrades are digest bumps in the repo, reviewed like code, never `pull latest`; back up the DB first.
- UI on Services: "Add a managed service" → GoToSocial (default) or Mastodon (with the resource warning) → wizard (owner, identity confirmation, egress) → live progress → one-time credentials → Open; per-row Disable (keep data) and Remove (loud confirm).

</details>

<details>
<summary>Why it works this way</summary>

Each entry: decision, reason, cost to reverse. Restore point before the build order was chosen: tag `mastodon-approaches-planned` (`5c7b2bc`).

- **D7 — Identity is the permanent `<hash>.idknet` (federation design D1).** Topology scoping is stronger than an app allowlist that a compromised instance could ignore. A DuckDNS "solo" profile (app-layer allowlist, open-fediverse-capable) stays an explicit opt-in. *Reverse:* expensive and irreversible per instance once it federates, because the domain is in every post and actor URL. Ask once, up front.
- **D6 — GoToSocial is the reference runtime (design D2).** Light enough for a Pi, Mastodon API, federates. Full Mastodon is a resource-gated advanced option. *Reverse:* moderate; the base is app-agnostic.
- **Topology lock first, allowlist second (design D3).** Even under a solo profile, keep the egress lock.
- **D4 — Orchestration is root-equivalent.** Docker-socket access is host root, worst on a Pi. This is why bring-your-own-container comes first and the sidecar is deferred. Use our own constrained orchestrator, not a generic socket proxy (design D4), which would still allow arbitrary `run`. *Reverse:* cheap, a stance; not recommended.
- **Prove relay survival with a harness first (design D5).** HTTP-Signature survival is the most likely silent failure, and the harness is the cheapest high-value test. Hence M4.1 as a go/no-go gate. The design's "build the ticket up front" half is superseded by [Owner access](./owner-access.md "owner-access").
- **D5 — Plan three approaches breadth-first.** Planning bring-your-own, federation, and orchestrator in parallel showed that bring-your-own is the shared intersection. *Reverse:* cheap; already paid.
- **D8 — Shared base first, then fork.** The other layers reuse the base, so building it first gives a real demo and defers the riskiest parts. Rejected: orchestrator-first, federation-first, all in parallel. *Reverse:* cheap; re-sequence the top layer.
- **D12 — Defer peer-facing gating (2026-07-25).** The ingress is already peer-gated, so the residual exposure is low: logged-out pages, to a curious or compromised peer. Options later: a peer↔service permission mapping (preferred; no route lists, stops cross-service leakage) or a per-service S2S route allowlist (precise but brittle). *Reverse:* cheap; additive.
- **D1 — Close the DB-credential hole first.** A container on the shared bridge could `psql` the gateway DB as `idk:idk` and write the trust store. The first M0 task is a boot guard that refuses the default password in production. The gateway DB now also has its own network, shared only with the gateway, and no host port (see [Services](../../services/README.md "services")). *Reverse:* expensive and pointless.
- **D2 — The registry is the source of truth.** Every layer needs one place that declares services. *Reverse:* expensive once the other layers depend on it.
- **D3 and D9** (the owner-only port door) and **D11** (resolution-first) live on [Owner access](./owner-access.md "owner-access").
- **D10 — The epic lands on main only after the pre-merge review.** The owner drives merges; each increment needs the pre-merge multi-agent review and live verification first. *Reverse:* cheap.
- **Superseded:** the March 2026 orchestrator-first design (its "Increment 1" built the sidecar first); the three approach trees and their overlap analysis (`5a37317`, folded into the roadmap, tag `mastodon-roadmap-v1`); the federation design's door origin-bridge for abroad use (replaced by [Owner access](./owner-access.md "owner-access")).

</details>

## Tasks

- [ ] Run GoToSocial as a resolution-ready example (M3)
  - [ ] Ship `examples/gotosocial/` compose: digest-pinned, own DB and network, `GTS_HOST=<hash>.idknet`, behind-proxy settings **[H]**
  - [ ] Ship `.env.example` with non-default creds, resource caps, healthcheck, and volumes
  - [ ] Attach the gateway to the container network by hand **[H]**
  - [ ] Document the upstream URL and the `--force-recreate` detach gotcha
  - [ ] Document the resolution-ready container contract
  - [ ] Write the end-to-end runbook: stand up, register, reach at home and on the road, log in **[H]** **[P]**
- [ ] Federate two nodes peer-to-peer (M4)
  - [ ] Prove HTTP Signatures survive the relay (M4.1; spike early as a go/no-go gate)
    - [ ] Add RSA HTTP-Signature fixtures and two-hop byte-diff tests, with a red baseline for each F-break
    - [ ] Prove that two same-second inbox POSTs both verify through the relay (F5; the guard keys on the ML-DSA-87 signature, see [Crypto](../../gateway/server/src/crypto/README.md "crypto"))
  - [ ] Relay federation traffic with both signatures (M4.2)
    - [ ] Pass `Signature`, `Date`, and `Digest` through outbound byte-intact (F3)
    - [ ] Forward inbound without rewriting Host, using raw `http.request` (F3)
    - [ ] Carry both signatures, verify the peer signature at ingress, and strip `x-peer-*` before the instance
    - [ ] Keep the apex out of the dual-auth path proxy (F4) and cap inbound sizes (F6)
    - [ ] Turn the harness green against the real relay
  - [ ] Lock egress to peers only (M4.3)
    - [ ] Serve a per-friend leaf (`<friendhash>.idknet`, `*.<friendhash>.idknet`) on an internal `:443` egress listener (F1)
    - [ ] Gate signing by source and target service, rate-limit per source, and audit-log signed relays
    - [ ] Put each service on `internal: true` networks and set the SSRF posture (F7) **[H]**
    - [ ] Check the isolation on every pull request: an optional CI job that starts the node with Docker and runs `npm run test:isolation`, with checks for the new services ([Security](../concerns/security.md "security"))
  - [ ] Route the apex federation identity (M4.4, F2)
    - [ ] Route bare `<hash>.idknet` from peers to the federation upstream
    - [ ] Make the instance trust the personal CA and serve WebFinger and the actor at the apex **[H]**
  - [ ] Federate two real nodes (M4.5)
    - [ ] Sync the trust store to the instance allowlist and revoke both on block
    - [ ] Show `@alice@A.idknet` following `@bob@B.idknet`, with boosts and replies both ways **[H]**
- [>] Install managed apps with one click (M5, optional)
  - [>] Run a constrained, privileged orchestrator sidecar: HMAC vocabulary, exec-array executor, service allowlist, secret hygiene, isolation **[H]**
  - [>] Define the GoToSocial managed service: pinned digest, manifest, first-boot account, proven isolation **[H]**
  - [>] Drive installs from the gateway: HMAC client, async job state machine with rollback, encrypted secrets, resource gate
  - [>] Manage the lifecycle in the admin UI: wizard, live progress, one-time credentials, Open, disable, remove
- [>] Gate which peers may reach which hosted services (D12; peer↔service mapping preferred over route allowlists)
- [>] Reach apps without a tunnel: the port door with a one-time ticket for authless services
- [>] Reach apps from a plain browser with no tunnel through origin rewriting, a media proxy, or a bundled client (R-a/R-b)
- [>] Offer full Mastodon behind a resource gate
- [>] Stream federation traffic in both directions (full F6)
- [>] Browse friends' apps through your node: a read-only relay with per-friend leaves on the owner listener; PeerTube needs it (see "Browsing a friend's app")
- [>] Sign in to hosted apps with your node (OIDC), removing the double login
- [>] Let native Mastodon apps in through a loudly warned per-service `access_public` opt-in
- [-] Use the F5 nonce in all node-to-node signing (no nonce needed; the guard fix covers every node-to-node call)
