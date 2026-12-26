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

This page is the plan for hosting social apps that use ActivityPub on your node. Today the node hosts one service, the guestbook. GoToSocial is the reference app, but the design works for any app (Mastodon, PeerTube, Lemmy, or your own server). Each app keeps a permanent name, `<svc>.<hash>.idknet`, where you pick `<svc>` when you add the app in the admin panel.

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

The two hardest, most privileged parts (the federation relay and the Docker-socket orchestrator) wait until the base works. The order of the work is the slice table in "Decisions and findings": the app at home on a computer first, then federation, then the phone. Spike M4.1, the signature harness, early: it is the go/no-go gate for the whole federation bet. M5 is optional and can come after M3. The `.idknet` SANs and `<svc>.<hash>.idknet` routing are shared by owner access and federation, and are built once.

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

- The federation identity is **`<svc>.<hash>.idknet`**, with `<svc>` picked on the setup page. The hash comes from the node's Ed25519 key, so the name is permanent and independent of IP. Handles look like `acct:owner@social.<hash>.idknet`; WebFinger, actor, inbox, and outbox all live under it. The instance's domain setting (`GTS_HOST`, Mastodon `LOCAL_DOMAIN`) is the same name.
- Federation TLS uses the node's personal CA (see [TLS certificates](../../gateway/server/src/tls/README.md "tls")). The internal egress listener serves a leaf for each friend in your friend list, `<friendhash>.idknet` and `*.<friendhash>.idknet`, signed by that CA, and the instance trusts the personal CA (`GET /identity/ca-cert`, installed into the container's trust store). Use per-friend leaves, not one `*.idknet` leaf: a wildcard covers one label, so `*.idknet` does not cover `social.<friendhash>.idknet`. The egress listener signs a leaf only for a friend in your friend list, and drops it when you remove the friend. A blocked friend keeps the leaf, and each call to them gets 403. Do not confuse the two node CAs: friends' gateways pin the ML-DSA-87 `node_ca` from the card; containers and your devices trust the P-384 personal CA.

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
- **The relay today buffers.** It caps a response at 10 MB and gives up after 30 s. It passes the app's headers through, so `Range`, `If-None-Match`, and the rest already cross. Video needs streaming, no total timeout (an idle timeout instead), and pass-through of `Range` (with `206`, `Content-Range`, `Accept-Ranges` back), `If-None-Match`/`ETag`, `If-Modified-Since`, `Accept`, and `Origin`. Build the streaming relay once, for the egress listener and the browser relay (F3, F6).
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

- **F1 — No listener on `.idknet:443`.** Portless AP URLs mean port 443; the outbound hook lives on the peer app on 8443/8080. Fix: an internal egress listener on the service network at `:443`, serving a leaf for each friend in your friend list (see "Identity and certificates"), with the outbound hook and source gating.
- **F2 — Wildcard vs label count.** `parseIdknetHost` accepts 1 or 2 labels; the inbound router requires a service label. A `*.idknet` leaf covers only one label, and our own instance checks SANs fully. The old fix bound federation to the apex `<hash>.idknet`. Service subdomains keep working for peers because the peer hop pins the certificate and ignores SANs. The planned owner routing decision on [Owner access](./owner-access.md "owner-access") reserves the apex for this. The per-friend leaves carry `*.<friendhash>.idknet`, so the label count no longer forces the apex: a service name such as `social.<hash>.idknet` works too (see "Decisions and findings").
- **F3 — The relay dropped what signatures need (fixed).** Both directions now read the body as raw bytes and copy every header the app sent, except hop-by-hop headers and the headers the relay owns on a call between nodes (`Host`, `Content-Length`, `Expect`, `Cookie`, `Forwarded`, `X-Forwarded-*`, `X-Real-IP`, the method-override and URL-rewrite headers, `x-idk-*`, `x-peer-*`). So `Signature`, `Date`, `Digest`, `Accept`, `Content-Type`, and `User-Agent` arrive verbatim, and the body arrives byte for byte. The inbound router forwards with a raw `http.request`, keeps the `Host` the friend asked for, and adds `X-Forwarded-Proto: https`. Both directions answer 400 to a request target that is not a path. See [Proxy](../../gateway/server/src/proxy/README.md "proxy"). The history: outbound sent only `Host`, the node signatures, and `Content-Type`; inbound sent `x-peer-*` and `Content-Type`, and `fetch()` rewrote `Host`; both read the body as a UTF-8 string.
- **F4 — Never through the dual-auth path proxy (fixed).** `createDualAuthMiddleware` ([auth/middleware.ts](../../gateway/server/src/auth/middleware.ts)) re-parses and re-serializes JSON bodies, which breaks `Digest`, and `/<name>/` paths break root URLs. The fix: on the peer door, the `/<svc>/` path proxy answers 404 to any `.idknet` Host. The admin door keeps `.idknet` names for the owner.
- **F5 — Replay collision (fixed).** The replay guard now keys on the ML-DSA-87 signature bytes, which differ for each request, so two identical requests in one second both pass. Nodes sign the same string as before. See [Crypto](../../gateway/server/src/crypto/README.md "crypto"). The history: Ed25519 signatures are deterministic, and the signed payload is still `ts:method:path:bodyHash` (`createSignaturePayload` in [crypto/signing.ts](../../gateway/server/src/crypto/signing.ts)). The replay guard reserves the whole signature string ([crypto/verification.ts](../../gateway/server/src/crypto/verification.ts)). Two identical deliveries in the same second (AP fan-out) collide, and the second is dropped. Fix: a random nonce in the signed payload (or sub-second plus nonce keys in the guard). This changes the node-to-node signing contract; scope it carefully. Video players hit it too, with repeated GETs (see "Browsing a friend's app"). A cheaper fix to check first: since card version 4, every request also carries an ML-DSA-87 signature, and Node signs ML-DSA with fresh randomness, so two identical requests get different ML-DSA signatures. Keying the replay guard on `X-IDK-Signature-PQ` instead of the Ed25519 signature may fix the collision with no change to the signed payload. Check that ML-DSA is strongly unforgeable (an attacker can not make a second valid signature from a seen one) before relying on it.
- **F6 — Buffering and size caps (caps fixed, streaming planned).** Request bodies stop at 1 MB, and responses stop at 10 MB in both directions. The inbound router also gives up on the app after 30 s, and both directions stop the upstream call when the caller hangs up. Without the inbound cap, a hostile or broken app could use up the gateway's memory on a Pi. Both directions still buffer, and media can exceed 10 MB. Streaming both ways is the rest of the fix.
- **F7 — The app's own SSRF guard.** Mastodon and GoToSocial refuse RFC1918 targets, and `.idknet` resolves to `10.10.0.10`. Fix: turn the guard off (`ALLOW_ACCESS_TO_HIDDEN_SERVICE=true` on Mastodon, the equivalent on GoToSocial) **only** under `internal: true` / `egress: peers`. Keep it on under `egress: internet`, or that grant becomes host-LAN SSRF.

The signature harness ([proxy/federation-relay.test.ts](../../gateway/server/src/proxy/federation-relay.test.ts)) runs app A, both real gateways, and app B on localhost. App A signs requests with an RSA HTTP Signature, and app B checks it. The signature survives both gateways: every harness test is green. F3: an inbox POST, a signed GET with a query string, and a body that is not UTF-8 all reach app B byte for byte, and the RSA signature verifies. F4: a bare-name `/<service>/…` POST gets 404 and never reaches the app. F6: gateway B refuses an app response over 10 MB. F2 and F5 pass too: a request to the bare `<hash>.idknet` never reaches an app, and two same inbox POSTs in one second both arrive. The harness also checks that a friend's node gets 403 on sign-in, OAuth, the client API, settings, and metrics, and that gateway B drops the app's `set-cookie`. F1 and F7 need real containers, so the harness does not check them.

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
| Federation TLS | Personal-CA leaf per friend in your friend list; peer hop pinned to the friend's `node_ca` | No public CA; MITM blocked |
| Two signing layers | Ed25519 trust gate; RSA HTTP-Sig app identity; byte-transparent relay | Neither layer forges the other |
| SSRF guard | Off only under `egress: peers` | No host-LAN SSRF |

### Limits and non-goals

- No bridge to the public fediverse; no changes to the social software; not a general web proxy or VPN.
- **Cross-peer references fracture.** If Bob boosts Carol, and Carol is not Alice's peer, Alice cannot fetch Carol. This is correct scoping, but visible.
- **Residual risk.** A compromised instance can still attack peers' social surface at the ActivityPub layer, signed as us, rate-limited and audited. The peer recovers by defederating. It cannot reach other local services, `/internal/*`, the gateway DB, or mint sessions.
- **Peers see logged-out pages** in the first proof of concept (D12, below).

### Slice 1: add GoToSocial from the admin panel (M3)

What you do:

1. On the Services page, you click **Add a service**, and pick GoToSocial.
2. You type the service name (the page suggests `social`). The page shows the app's name, such as `social.5cfb2ca8.idknet`, and says that the name is permanent.
3. You click **Save**. The node adds two services to the table: the app, and its web client. The app's setup page opens. You type your user name there, and the page shows three things to copy:
   - One command for the Mac's hosts file, so the Mac finds both names at the node's home address. The WireGuard tunnel replaces this line later.
   - One command that starts the app and its web client. You run it from the idk-net folder.
   - One command that makes your account. It asks for your password and does not keep it.
4. The page checks the app every 3 seconds while it is open, and shows "Waiting for the app to start". When the app answers, the page shows "Running" and two links: the app, and the web client.
5. You open the web client, sign in with your account, and post.

How it works on the node:

- **The services table.** The app and the client are rows with a new exposure, `host`: you reach the service at `<svc>.<hash>.idknet`, not at a path. The client's row is `<svc>-web`. The node reads `host` rows from the table on each request, so a new service works with no restart. The status is not stored: the page asks the gateway, and the gateway asks the app.
- **The app.** `services/gotosocial/docker-compose.yml` ships with idk-net. It pins the images by digest, and uses SQLite in a named volume, a memory limit, a health check, and an upload limit of 8 MiB, below the relay's 10 MB cap. The app trusts only the gateway's address as its proxy. The command sets every value inline: the service name, the app's name, and the apps network.
- **The web client.** Phanpy ships no container image, so the same compose file builds a small one: a pinned static web server with the pinned Phanpy release, checked against its hash. The setup page's link to the client fills in the app's name at sign-in. Phanpy's translate button calls Phanpy's own translation server, so the button is an outside service: do not use it if that matters to you.
- **The apps network.** The core compose file adds a network for apps, with `internal: true`, so an app has no way out to the internet. The gateway joins it at a fixed address. The app's compose file joins the same network by name, with the aliases `app-<svc>` and `app-<svc>-web`. So the gateway reaches the app at `http://app-<svc>:8080` with no manual step. The `app-` prefix keeps an app's name apart from the node's own containers.
- **Port 443.** The core compose file publishes port 443 to the admin door. Like port 8444, it is for your home network only: never forward it on your router. This holds in the private mode. In the easy mode, D16 and D18 on [Owner access](./owner-access.md "owner-access") add a separate public apps door that answers only app names on the router's port 443; the admin door's port stays unforwarded. `IDK_APPS_HTTPS_PORT` sets the port: if another program on the computer uses 443, set another port, and the node still starts. Apps write their links with no port, so an app that you keep needs 443. The admin app also answers on this port for every other name. Docker Desktop on a Mac opens port 443 only for the Mac itself until you turn on "Allow privileged port forwarding to external machines"; the Quick Start in the README says so.
- **The compose project.** The setup page's commands use the project `<apps network>-<svc>`, such as `idk-apps-social`. The app's volumes carry this name. If you change `IDK_APPS_NETWORK` later, the start command uses a new project, and the app's data is not found.
- **Routing on the admin door.** A request for one of your own `host` services goes to that service, and every other request goes to the admin app as before. The request keeps its Host, its cookies (the gateway removes only its own session cookie), and its body as a stream, with no size limit, and websockets pass through. The gateway adds `X-Forwarded-For` and `X-Forwarded-Proto: https`. idk-net asks for no sign-in here: the app has its own.
- **Rate limits.** GoToSocial limits each caller's address, but with Docker Desktop every request reaches it from one address, such as 10.10.0.1. It would count all your devices as one caller, and warn about its proxy setting on every page. In slice 1, only you reach the app, through the admin door, which is for your home network and tunnel. So the app skips its limit for private addresses (`GTS_ADVANCED_RATE_LIMIT_EXCEPTIONS`). The cost: a device on your home network can try the app's password with no limit, because the gateway's sign-in limit covers only the node's own sign-in. If you forward port 443 or 8444 on the router, the internet gets no limit too, so never forward them. A friend's request reaches the app from the gateway's private address too, so the app can not tell friends apart. The gateway limits each friend instead, so the exception stays for your own devices (see [Proxy](../../gateway/server/src/proxy/README.md "proxy"), the inbound step "Limit each friend").
- **The Services page.** The app and its web client show as one row, with an Open link for each. Turn off and Remove act on both.
- **Remove.** Remove on the Services page keeps the containers and the data. The remove command on the setup page deletes them, with the web client's image. A second command takes the two names out of the hosts file, and keeps the old file as `/etc/hosts.bak`.
- **Friends.** Friends' nodes reach a service that is on, and that is on a path (`path`) or has its own name and talks to friends (`host` with egress `peers`, such as GoToSocial). Every other service is closed to friends: a web client, such as Phanpy, a `dedicated-port` service, and any kind added later. When you turn the app off, a friend's call gets 503 with `Retry-After: 30`, not 404: GoToSocial tries a 5xx again later, but drops a post after a 4xx. The `/<name>/` path proxy does not serve a `host` app.
- **Blocking a friend.** After you block a friend on your node, GoToSocial still shows their old posts and the follows. You can unfollow and block them in the app.
- **The certificate.** The admin door already serves `*.<hash>.idknet` under your personal CA, so the browser trusts both names with no change.

### Slice 2: keep the app's data safe

The app's setup page shows two more commands. You run them on the node's computer.

- **Back up.** The command stops the app for a few seconds and packs its storage into one file in the current folder, named `<svc>-YYYY-MM-DD-HHMMSS.tar.gz`. The storage holds the SQLite database (accounts, posts, keys) and the media. The command writes a `.part` file and keeps it only when the copy works, so a failed backup says "Backup failed." and leaves no file. It starts the app again in every case. With Docker Desktop, run it in a folder under your home folder, so Docker can use it. Keep the file somewhere other than the node's computer.
- **Restore.** In the folder that holds your backups, the command puts back this app's newest backup, by the date in its name. Other apps' backups never match. With no backup, it says so and changes nothing. It checks that the file can be read, then deletes everything the app has now, unpacks the file, and starts the app again. After a loss, run the start command first, so the container exists.

How it works: each command runs a short-lived copy of the app's own image as root, with the app's storage mounted (`--volumes-from`). The image already has `tar`, so nothing else is pulled, and root keeps each file's owner in the backup.

Limits:

- **A backup works only for the same name.** The app's keys and every post carry `<svc>.<hash>.idknet`. The hash comes from the node key, and [Backup and restore](./backup-restore.md "backup-restore") for the node key is not built yet. If you lose the node key, a backup of the app can not bring the app back under the old name.
- **Restore replaces everything** the app has now, including posts made after the backup.
- **No schedule.** You run the backup by hand. The one-click installer (M5) can run it on a schedule.

### Slice 5: the app reaches friends, and nothing else

Today the app can reach nothing outside the apps network. The network is `internal: true`, so it has no route out, and Docker's own name lookup knows only container names. Slice 5 opens one way out: to your friends' apps, through the gateway. After slice 5, a check in the app's container shows that `https://social.<friendhash>.idknet/` answers and `https://example.com/` does not.

How it works:

- **Name lookup.** A second DNS container, `apps-dns`, sits on the apps network only, at `<base>.2`. It answers every `.idknet` name with the gateway's apps address (`<base>.10`), and refuses every other name. It has no forward, so an app can not use it to send a lookup out. The app's compose file sets `dns: <base>.2`, and the start command carries the address (`IDK_DNS_IP`). Docker still answers container names first. Docker gives apps addresses from `<base>.128` up, so `.2` and `.10` stay free for the node. The app's containers also drop the right to make raw packets (`NET_RAW`).
- **Updating a node to this layout.** The apps network must be made again once, with the new address range. Stop each app (`docker stop`), take the gateway off the network (`docker network disconnect <apps network> <project>-gateway-1`), remove the network (`docker network rm <apps network>`), start the node (`docker compose up -d --build`), and run each app's start command again.
- **The egress door.** The gateway listens on `<base>.10:443`, on the apps network only. The port is not published on the computer. For each name, it shows a certificate for that friend (`<friendhash>.idknet` and `*.<friendhash>.idknet`), signed by the node's CA. The gateway makes it at first use and keeps it in memory. A name with no friend gets no certificate, so the connection fails.
- **The app trusts the node's CA.** The gateway writes the CA certificate, and nothing else, to a volume of its own (`<apps network>-ca`). The app mounts it read-only and points both `SSL_CERT_FILE` and `SSL_CERT_DIR` at it, so it trusts that CA and no other. With only `SSL_CERT_FILE`, Go also reads the public roots in `/etc/ssl/certs`. Once you prepare a new CA, the file holds both. Restart the app after you prepare a new CA, so it trusts both before you switch (see [TLS certificates](../../gateway/server/src/tls/README.md "tls")).
- **Who may send.** The gateway takes a call only from a registered app with `egress: peers` that is on. It knows the caller by its address: the app's container name (`app-<name>`) must give exactly one address, inside the apps' range (`<base>.128` up), and it must be the caller's. The door checks this when the connection opens, before TLS, so a container that is not an app can not learn which friends have a certificate. It checks again on each request. The target must be a trusted friend. A friend you blocked gets 403, so the app drops the call and does not send it again after the unblock. A call to your own hash is refused; your own app is reached by its container name. The friend's node decides which of its apps the call reaches.
- **The relay.** An accepted call goes to the friend through the outbound relay that already exists: signed by the node, pinned to the friend's node CA, byte for byte (F3).
- **The app's own guard (F7).** GoToSocial refuses private addresses. `GTS_HTTP_CLIENT_ALLOW_IPS` allows the gateway's apps address, and only that.
- **Limits.** Only 4 calls to one friend may run at once, and 16 through the whole door (else 503). GoToSocial's own limit for each name is 4 too, so it never gets the 503. Each app may send 600 calls a minute (else 429). The gateway logs every call through the door when it ends: the app, the friend, the method, the path with no query, the status or "aborted", why the door refused it, and the time.
- **No lookup leaks out.** The door looks up a stopped app's name (`app-<name>`) too. Docker sends a name it does not know to the node's DNS, and that DNS forwards to public DNS. So the node's DNS answers every one-label name itself: "no such name".

Build order, one pull request each:

1. Name lookup on the apps network, and `dns:` in the app's compose file.
2. The CA volume and `SSL_CERT_FILE`.
3. The egress door, the caller check, `egress: peers` on the GoToSocial row, and F7.
4. The limits and the log.
5. The check from inside the app's container, on node A against node B.

### The orchestrator (M5, deferred)

The gateway is the brain (DB, registry, `ENCRYPTION_SECRET`); an opt-in sidecar is the hands and holds the Docker socket the gateway must never touch.

- A `--profile orchestrator` compose service mounts the socket and the repo `services/` directory read-only. It only runs `docker compose -p <apps network>-<name> up` on repo-shipped compose files (the same project name that the setup page's commands use, so an app's volumes carry over) at the digests pinned in `manifest.json`. No shell: an exec-array executor and a service-name allowlist. Auth uses the HMAC pattern planned for the [LAN sidecar](../../services/lan-sidecar/README.md "lan-sidecar") on a dedicated internal network; the port is never published.
- Async jobs: `POST /services/:name/install` returns a job id; `GET /services/:name/status` walks `installing-network → provisioning-db → migrating → creating-account → waiting-health → ready | error:<step>`. Also `up`, `down`, `remove {keepData}`, `logs`, `host-info` (RAM and disk for the resource gate). On failure: compose down, network rm, drop the half-made DB; retry is idempotent.
- Secrets are made once (the manifest's own secret step, for example Mastodon's `rails secret` and VAPID task via `docker run --rm <pinned>`), encrypted with `ENCRYPTION_SECRET`, and reused on recreate, upgrade, and restore.
- First-boot account: the password returns once over HMAC and the UI shows it once, never logged.
- Registry row: `tier: managed`, `exposure: host`, `egress: peers`, the app at `<svc>.<hash>.idknet`. The orchestrator connects the gateway to the service network at install; a boot reconcile pass restores wiring; containers use `restart: unless-stopped`.
- Upgrades are digest bumps in the repo, reviewed like code, never `pull latest`; back up the DB first.
- UI on Services: "Add a managed service" → GoToSocial (default) or Mastodon (with the resource warning) → wizard (owner, identity confirmation, egress) → live progress → one-time credentials → Open; per-row Disable (keep data) and Remove (loud confirm).

</details>

<details>
<summary>Decisions and findings</summary>

A review of the plan found these gaps. Each one has a task below. The owner's decisions are marked **Decided**.

### The app's name

- **The apex holds one app only.** The plan puts the app at the bare `<hash>.idknet`. A node will host more than one federated app (social, video, photos), and only one can have the apex. The gateway's own routes also answer at the apex on the public door. The inbound router, the owner routing, and the signing gate ("only to the caller's own service label") all use a service name already. **Decided:** the app's host and its handle domain are both `<svc>.<hash>.idknet`. The handle gets longer; routing gets simpler, and M4.4 goes away.
- **You pick the service name on the setup page,** and it is part of the permanent name. The page suggests `social`. The signing gate lets an app reach a friend's app only under the same service name, so two friends who pick different names can not federate until that gate changes.
- **The name needs port 443.** The app writes its URLs with no port. So the owner's browser, the app's own calls, and the friend's app all need the name on port 443.
- **A second friend can have the same hash.** The hash is 8 hex characters. A friend can make a key with a chosen hash in minutes, and then answer for another friend's app name. The trust store now refuses a friend whose name is your node's or another friend's, and says whose (see [Trust store](../../gateway/server/src/trust-store/README.md "trust-store")).
- **The name dies with the node key.** A lost node key means a new hash, and the app's name is gone. Lost app data means the same name with new app keys, which friends' apps refuse. [Backup and restore](./backup-restore.md "backup-restore") leaves app data out. Back up both before you keep an account.

### Reaching your own app

- **All apps share one apps network, for now.** The gateway can not join a network of its own for each app without the Docker socket, so every app joins one network with `internal: true`. One app can reach another app there, and can use another app's address. So M4.3 must not trust a caller's address alone to know which app is calling. To reverse: give each app its own network when the orchestrator (M5) can connect the gateway to it.

- **GoToSocial 0.22.6 can hide new posts from your home feed.** GoToSocial keeps each home feed in memory, and fills it at the first read after the app starts. If the feed holds exactly one post then, it drops every new post until the next start (a bug in its timeline cache, fixed upstream in go-structr v0.9.20; see the commit "fix for timeline headPK and tailPK values not always updated"). The posts are saved: your profile page shows them. A backup and a restore restart the app, so a new account, or one restored to one post, can hit it. To fix it, post a second time, then restart the app (`docker restart <container>`). The setup page gives a new account this step, with the command. Move to the first GoToSocial release with the fix: 0.23.0 uses go-structr v0.9.20, and is a release candidate for now.
- **GoToSocial has no timeline page.** Its web pages show a profile and the settings. To read and post, you need a client. A web client on someone else's site is an outside service. **Decided:** the node serves an existing open-source web client, such as Phanpy, at its own name. idk-net writes no client of its own.
- **Android apps may refuse the personal CA.** Android browsers trust a CA you install. Most Android apps do not, unless the app's maker allows it. Check each named client on a real phone before the page promises it.
- **The road needs the tunnel.** The road screen can not open the app, because the app's name is a `.idknet` name. A phone with the [Owner tunnel](../../gateway/server/src/owner-tunnel/README.md "owner-tunnel") on opens the app at its name, at home and on the road. See [Owner access](./owner-access.md "owner-access").

### Federation

- **The app can not look up `.idknet` on a locked network.** The plan gives the app no DNS on its network, but `egress: peers` needs `.idknet` names to resolve to the gateway's address on that network. Recommendation: the DNS container joins the egress network and answers only `.idknet` there, with nothing forwarded.
- **The app's CA file goes stale.** The app trusts the personal CA from a file. When you replace the CA, the app refuses the egress listener, and federation stops with no message to you. Write the file again at each CA switch, and restart the app.
- **Every caller looks like the gateway.** The app limits requests for each address. Your browser and all friends arrive from the gateway's address, so they share one limit. Exempt the gateway's address in the app, and limit each friend at the gateway.
- **A friend's node reaches the whole app.** The inbound router sent every path to the app, so a friend's node could try passwords on the sign-in page and call the client API. D12 treats this as "logged-out pages" only. Recommendation: each service lists the path prefixes that a friend's node must never reach (sign-in, OAuth, client API, settings), and the inbound router refuses them. A short refuse list breaks less than a full allow list. The inbound router refuses the first path segments on the service's own list, and logs each refusal. **Decided:** a refuse list for each service (D13). A GoToSocial app and an app of a kind the node does not know get `auth`, `oauth`, `api`, `settings`, `admin`, and `metrics`; the guestbook gets none.
- **Media stops at the relay's caps.** The relay holds a whole response in memory and stops at 10 MB. A friend's app fetches your media through it. Set the app's upload limit below the cap, so a large upload fails for you at once and not silently for your friends. Stream later, when video needs it.
- **A friend's new address needs no new work.** The app knows only `.idknet` names. The outbound proxy reads the friend's address from the trust store on each call, and signed card updates keep it current. The app retries a failed delivery by itself. Prove it with one test; build nothing.
- **A block stops the network, not the app.** The egress door and the inbound router refuse a blocked friend at once with 403, in both directions. GoToSocial drops a delivery that gets a 4xx, so nothing that either of you posts during the block arrives after the unblock, and a reply to the friend's post fails at once. The app does not know about the block: follows stay, and posts that each node already holds stay. To sync the app's allowlist, the gateway must hold an admin token for the app and speak the app's admin API, which ends "the app is unaware of idk-net". **Decided:** prove the network stop, write the manual step (see "Blocking a friend" in slice 1), and sync the allowlist later (D14).

### Running on a Pi

- **Decided:** GoToSocial uses SQLite. It is one container and one file to back up. Postgres can be an option later.
- Set a memory limit on the container, a memory target in the app, and a short cache time for friends' media.
- The relay holds up to 10 MB for each response in memory. Limit how many relay calls run at once for each friend.

### Slices

Each slice is 1 to 3 days and ends with something you can do.

| Slice | You can now | Needs |
|---|---|---|
| 1 | Add GoToSocial from the admin panel, open it on the Mac, sign in, and post | The setup page, port 443, the Mac resolver file or the tunnel |
| 2 | Lose the app's data and get it back | A tested backup runbook |
| 3 | See a test show whether an app's signature survives two gateways | M4.1 |
| 4 | Run the same test green against the real relay | M4.2 |
| 5 | See, from inside the app's container, that a friend's name answers and the open internet does not | M4.3 |
| 6 | Follow a friend on another node, and boost and reply both ways | M4.5 |
| 7 | Block a friend and see federation stop in both directions | M4.5 |
| 8 | Post from your phone, at home and on the road | The tunnel on [Owner access](./owner-access.md "owner-access") |

Slices 3 to 7 need no phone, and slice 8 needs no federation. You can do slice 8 at any point after slice 1.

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
- **D13 — A refuse list for each service.** Each service keeps the first path segments that friends' nodes can not reach, in the services table. Null means the default for its kind, which the node works out when it reads the row, so a better default reaches every service that has no list of its own. A stored list is your choice. Every kind gets the GoToSocial list today, so an app that the node does not know is safe; the guestbook stores an empty list. This narrows D12: friends still reach logged-out pages, but not the sign-in, client API, settings, or admin pages. A full allow list breaks more, and no gate lets a friend's node try passwords. *Reverse:* cheap; drop the column and go back to one list.
- **D14 — A block stops the network now, and the app's allowlist sync comes later.** The egress door and the inbound router refuse a blocked friend with 403 in both directions. A live test on two nodes showed it in both directions. Your replies, posts, and fetches to the blocked friend got 403 in a few milliseconds, each one once, and nothing you sent during the block arrived after the unblock. You unfollow and block the friend in the app yourself if you want the old posts and follows gone. A sync needs an admin token for the app in the gateway and the app's admin API, so the gateway is no longer unaware of the app. *Reverse:* cheap; the sync is additive.
- **D1 — Close the DB-credential hole first.** A container on the shared bridge could `psql` the gateway DB as `idk:idk` and write the trust store. The first M0 task is a boot guard that refuses the default password in production. The gateway DB now also has its own network, shared only with the gateway, and no host port (see [Services](../../services/README.md "services")). *Reverse:* expensive and pointless.
- **D2 — The registry is the source of truth.** Every layer needs one place that declares services. *Reverse:* expensive once the other layers depend on it.
- **D3 and D9** (the owner-only port door) and **D11** (resolution-first) live on [Owner access](./owner-access.md "owner-access").
- **D16, D17, and D18** live on [Owner access](./owner-access.md "owner-access"). In the easy mode, each app gets a public name under your Duck DNS name (D16). Each node tells its friends its trust mode, and you can stop social federation with a friend's node in the easy mode, and keep the guestbook and the messenger (D17). In the easy mode, the admin page stays on the home network, and one trust at the bare Duck DNS name gives you the road screen and your apps on the road, with no tunnel (D18).
- **D10 — The epic lands on main only after the pre-merge review.** The owner drives merges; each increment needs the pre-merge multi-agent review and live verification first. *Reverse:* cheap.
- **Superseded:** the March 2026 orchestrator-first design (its "Increment 1" built the sidecar first); the three approach trees and their overlap analysis (`5a37317`, folded into the roadmap, tag `mastodon-roadmap-v1`); the federation design's door origin-bridge for abroad use (replaced by [Owner access](./owner-access.md "owner-access")).

</details>

## Tasks

- [x] Decide the app's permanent name: `<svc>.<hash>.idknet` for the host and the handle, with `<svc>` picked on the setup page
- [x] Decide the app's database: SQLite
- [x] Decide the first client: an existing open-source web client that the node serves, plus phone apps that accept the personal CA
- [x] Decide how the setup page starts the app: it shows one command to run, with no Docker socket (slice 1); one-click install with the orchestrator (M5) comes after slice 1
- [x] Decide which paths a friend's node must never reach on a hosted app: a refuse list for each service (recommended), a full allow list, or no gate (D12 as written)
- [x] Decide when a block also cleans the app: prove the network stop and write the manual step now, and sync the app's allowlist later (recommended), or sync from the start
- [/] Open GoToSocial on a computer at home (M3, slice 1)
  - [x] Add the `host` exposure to the services table: reach a service at `<svc>.<hash>.idknet`, read live from the table, and keep it out of the path proxy and friends' routing
  - [x] Route your own `host` services on the admin door: keep the Host and cookies, stream bodies, pass websockets, and remove only the node's session cookie
  - [x] Add an apps network with `internal: true` to the core compose file, with the gateway at a fixed address on it
  - [x] Ship `services/gotosocial/docker-compose.yml`: pinned digests, SQLite in a volume, a memory limit, a health check, the gateway as the only trusted proxy, and an 8 MiB upload limit **[H]**
  - [x] Serve Phanpy from a pinned release in the same compose file, at `<svc>-web.<hash>.idknet` **[H]**
  - [>] Build Phanpy with no outside translation server
  - [x] Answer "is the app up" for a service, so the setup page can show its status
  - [x] Add a service from the admin panel: Services → Add a service → GoToSocial → pick the service name → its own setup page
  - [x] Show the hosts line, the start command, and the account command on the setup page, and check the app every 3 seconds while the page is open
  - [x] Open the app's name on the Mac, sign in through Phanpy, and post **[H]**
  - [x] Show the app and its web client as one row on the Services page, and turn them on and off together
  - [x] Show how to delete the containers, the web client's image, and the hosts lines after you remove the app
  - [x] Skip GoToSocial's rate limit for private addresses, so it does not count all your devices as one caller
  - [ ] Move to the first GoToSocial release that fixes the home feed bug (see "Reaching your own app")
  - [x] Tell a new account on the setup page to post twice, then restart the app, until then
- [x] Keep the app's data safe (slice 2)
  - [x] Write the backup and restore steps for the app's database and media, and run a restore once **[H]**
  - [x] Show the backup and restore commands on the app's setup page
  - [x] Say in the runbook that the app's name dies with the node key, and that the node key has no backup yet (see [Backup and restore](./backup-restore.md "backup-restore"))
- [/] Federate two nodes peer-to-peer (M4)
  - [x] Test whether HTTP Signatures survive the relay (M4.1, slice 3; the go/no-go gate: not yet, and each break has a fix in M4.2)
    - [x] Add RSA HTTP-Signature fixtures and two-hop byte-diff tests, with a red baseline for each F-break
    - [x] Cover a signed GET with a query string, and a POST with a body that is not UTF-8
    - [x] Prove that two same-second inbox POSTs both verify through the relay (F5; the guard keys on the ML-DSA-87 signature, see [Crypto](../../gateway/server/src/crypto/README.md "crypto"))
  - [/] Relay federation traffic with both signatures (M4.2, slice 4)
    - [x] Pass `Signature`, `Date`, and `Digest` through outbound byte-intact (F3)
    - [x] Forward inbound without rewriting Host, using raw `http.request` (F3)
    - [x] Carry both signatures, verify the peer signature at ingress, and strip `x-peer-*` before the instance
    - [x] Keep the federation name out of the dual-auth path proxy (F4) and cap inbound sizes (F6)
    - [x] Refuse a friend's node on the paths from the path decision (sign-in, OAuth, client API, settings)
    - [x] Keep a refuse list for each service in the services table, with a default for each kind of app, and show it on the Services page
    - [ ] Let the owner change a service's refuse list on the Services page
    - [x] Turn the harness green against the real relay
  - [/] Lock egress to peers only (M4.3, slice 5)
    - [x] Answer `.idknet` names on the apps network with the gateway's address there, and refuse every other name; set `dns:` in the app's compose file
    - [x] Give the app the node's CA as a file on its own volume, and write the file again when you replace the CA
    - [x] Serve a per-friend certificate (`<friendhash>.idknet`, `*.<friendhash>.idknet`) on an egress door at the gateway's apps address, port 443 (F1); sign it again when the CA changes, and send the old CA's copy of the new CA during the overlap, so an app that trusts only the old CA keeps working
    - [x] Take a call only from a registered app with `egress: peers`, known by its container name, to a trusted friend; set `egress: peers` on GoToSocial
    - [x] Allow the gateway's apps address in GoToSocial's own guard (F7)
    - [x] Rate-limit each app's calls out, limit each friend's calls at once, and log every signed call
    - [ ] Give each app its own share of a friend's calls at once, when a second app gets egress: today one app can use all 4 places
    - [x] Set a size limit on each container's log in the compose files: the door can write 600 lines a minute for each app
    - [x] Answer a one-label name in the node's DNS, so a lookup of a stopped app's name (`app-<name>`) never goes out to public DNS
    - [ ] Check the isolation on every pull request: an optional CI job that starts the node with Docker and runs `npm run test:isolation`, with checks for the new services ([Security](../concerns/security.md "security"))
    - [ ] Show from inside the app's container that a friend's name answers and a public name does not **[H]**
  - [-] Route the apex federation identity (M4.4, F2; not needed: the app lives at `<svc>.<hash>.idknet`)
    - [-] Route bare `<hash>.idknet` from peers to the federation upstream
    - [-] Serve WebFinger and the actor at the apex **[H]**
  - [/] Federate two real nodes (M4.5, slices 6 and 7)
    - [x] Route a friend's call for `<svc>.<your hash>.idknet` to an app with egress `peers`; read the services table on each request, and only after the friend's signatures pass
    - [x] Answer 503 with `Retry-After` when the app is off or the services table can not be read, so GoToSocial tries again and keeps the post
    - [x] Refuse a friend's signatures on the `/<name>/` path proxy on both doors, so a friend's node reaches an app only through the inbound router; the path takes only your own session
    - [x] Refuse a second friend whose hash equals a friend's hash (see [Trust store](../../gateway/server/src/trust-store/README.md "trust-store"))
    - [x] Limit each friend's requests to the app at the gateway: 8 at once, 32 from all friends, and 1200 a minute; the app's own limit can not tell friends apart
    - [x] Write one log line for each call through the inbound router, with a `refused` reason, as the egress door does
    - [ ] Set the log level of both doors in one place, with a `LOG_LEVEL` setting
    - [ ] Write the call line of both doors with one shared helper, so the two lines can not drift apart
    - [ ] Split the inbound router's hook into one small step for each check
    - [x] Count refused calls in each friend's minute, so a friend that sends only bad calls meets the limit too
    - [ ] Keep the rule for who may reach what in one place: the inbound router, `owner-host.ts`, the path map in `index.ts`, and the egress door's caller check each have a copy
    - [x] Show `@alice` on node A following `@bob` on node B, with boosts, replies, and favorites both ways **[H]**
    - [x] Show that a photo below the upload limit reaches the friend's timeline **[H]**
    - [x] Show that federation continues after a friend's address changes **[H]**
    - [x] Show that a block stops deliveries and fetches in both directions at once, and write the manual clean-up in the app **[H]**
- [>] Sync the trust store to the app's allowlist, and revoke the entry on block (needs an admin token for the app in the gateway)
- [>] Install managed apps with one click (M5, optional)
  - [>] Run a constrained, privileged orchestrator sidecar: HMAC vocabulary, exec-array executor, service allowlist, secret hygiene, isolation **[H]**
  - [>] Define the GoToSocial managed service: pinned digest, manifest, first-boot account, proven isolation **[H]**
  - [>] Drive installs from the gateway: HMAC client, async job state machine with rollback, encrypted secrets, resource gate
  - [>] Manage the lifecycle in the admin UI: wizard, live progress, one-time credentials, Open, disable, remove
- [>] Gate which peers may reach which hosted services (D12; peer↔service mapping preferred over route allowlists)
- [ ] Let one app reach a friend's app under another service name (the signing gate allows only the same label; needed because each owner picks the name)
- [>] Reach apps without a tunnel: the port door with a one-time ticket for authless services
- [>] Reach apps from a plain browser with no tunnel through origin rewriting, a media proxy, or a bundled client (R-a/R-b)
- [>] Offer Postgres as the database for GoToSocial
- [>] Offer full Mastodon behind a resource gate
- [>] Stream federation traffic in both directions (full F6); video needs it
- [>] Browse friends' apps through your node: a read-only relay with per-friend leaves on the owner listener; PeerTube needs it (see "Browsing a friend's app")
- [>] Sign in to hosted apps with your node (OIDC), removing the double login
- [>] Let native Mastodon apps in through a loudly warned per-service `access_public` opt-in
- [-] Use the F5 nonce in all node-to-node signing (no nonce needed; the guard fix covers every node-to-node call)
