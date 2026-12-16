---
id: gateway
title: Gateway
summary: The front door of your node. It proves who you are, decides who may come in, and sends each request to the right place.
parent: idk-net
kind: module
order: 2
code: [gateway/]
tags: [system/gateway]
---
# Gateway

<!-- idk-plans:progress:start (generated) -->
◐ 56% (245/431) · 17 deferred · 43 dropped
<!-- idk-plans:progress:end -->

Every request to or from your node goes through the gateway. It holds your identity and the list of people you trust. It checks each request from a friend's node, and it signs each request that your node sends. You manage it in the admin dashboard.

```mermaid
flowchart LR
  admin_dashboard[Admin dashboard] --> owner_auth[Owner sign-in]
  admin_dashboard --> trust_store[Trust store]
  peer_rpc[Peer RPC] --> trust_store
  proxy[Proxy] --> crypto[Signing and keys]
  identity[Identity] --> crypto
  identity --> net[Network helpers]
```

<!-- idk-plans:zoom:start (generated) -->
Zoom in: [Admin dashboard](./client/README.md "admin-dashboard") · [Owner authentication](./server/src/auth/README.md "owner-auth") · [Trust store](./server/src/trust-store/README.md "trust-store") · [Peer RPC](./server/src/peer-rpc/README.md "peer-rpc") · [Proxy](./server/src/proxy/README.md "proxy") · [Crypto](./server/src/crypto/README.md "crypto") · [Identity](./server/src/identity/README.md "identity") · [Network helpers](./server/src/net/README.md "net")
<!-- idk-plans:zoom:end -->

<!-- idk-plans:children:start (generated) -->
- [Admin dashboard](./client/README.md "admin-dashboard"): The web app where you manage your node. You add friends, open your services, and change settings here. ◐ 61% (47/76) · 9 dropped
- [Admin door](../docs/features/admin-door.md "admin-door"): The admin dashboard and the owner login get their own port, 8444, that only your home network can reach. ● 100% (3/3)
- [Crypto](./server/src/crypto/README.md "crypto"): Holds the cryptographic building blocks of your node. It signs and checks requests, defines the contact card, and encrypts secrets at rest. ◐ 83% (10/12) · 2 deferred · 1 dropped
- [Identity](./server/src/identity/README.md "identity"): Gives your node its own key pairs, its name on the network, and its node code. It also builds and signs the contact card that friends' nodes fetch. ◐ 2% (1/48)
- [Network helpers](./server/src/net/README.md "net"): Helps friends reach your node from a home internet connection. It finds your public address, keeps a Duck DNS name current, and makes safe outbound requests. ◐ 56% (29/51) · 3 deferred · 10 dropped
- [Notifications](./server/src/notification/README.md "notifications"): Emails you when your public address changes, when Let's Encrypt renewal fails, and before the old CA stops working. ● 100% (1/1)
- [Owner authentication](./server/src/auth/README.md "owner-auth"): Lets you, the owner, log in to your node with a password. It also lets services accept either your login or a trusted peer's signature. ◐ 41% (17/41) · 10 deferred · 6 dropped
- [Peer RPC](./server/src/peer-rpc/README.md "peer-rpc"): Receives messages that other nodes send to your node: card fetches, invites, and new contact cards. Each invite and card must carry valid signatures from both node keys. ◐ 54% (30/55) · 7 dropped
- [Proxy](./server/src/proxy/README.md "proxy"): Carries requests between your services and your friends' services. It signs requests that go out and checks requests that come in. ◐ 10% (3/29)
- [Service registry](./server/src/services/README.md "service-registry"): Keeps the list of services that your node offers. The gateway uses the list to send each request to the right service and to show your services in the app. ◐ 75% (6/8) · 1 deferred
- [TLS certificates](./server/src/tls/README.md "tls"): Encrypts the traffic between your node, your friends' nodes, and your devices. Your node runs its own small certificate authorities, so it needs no outside service. ◐ 88% (55/62) · 1 deferred · 3 dropped
- [Trust store](./server/src/trust-store/README.md "trust-store"): Keeps the list of peers that you know, with their public keys and their status. Only trusted peers can use your services. ● 100% (25/25) · 5 dropped
- [Trusted devices](./server/src/device-rpc/README.md "trusted-devices"): Lets your phone manage your node and open your services when you are away from home. You enroll the phone one time at home, and it then signs each request. ◐ 90% (18/20) · 2 dropped
<!-- idk-plans:children:end -->

<details>
<summary>How it works</summary>

The gateway is one Node.js process with three listeners:

| Port | Listener | Who uses it |
|---|---|---|
| 8080 | HTTP | The home network, and legacy peers. Set `GATEWAY_HTTPS_ENABLED=false` to run with this listener only. |
| 8443 | HTTPS, peer listener | Friends' nodes. This is the port to forward. |
| 8444 | HTTPS, admin listener | You, on the home network only. Do not forward it. See [Admin door](../docs/features/admin-door.md "admin-door"). |

`buildPeerApp` and `buildAdminApp` in [app.ts](server/src/app.ts) build the two apps from shared parts, and [index.ts](server/src/index.ts) starts each on its listeners. The service map comes from the environment (`GUESTBOOK_URL`); a [Service registry](./server/src/services/README.md "service-registry") is planned. [internal-guard.ts](server/src/internal-guard.ts) keeps `/internal` endpoints for services on the Docker network. [secrets.ts](server/src/secrets.ts) loads or makes the session and encryption secrets at boot.

The gateway's database is PostgreSQL through Drizzle. The schema and data access are in [server/src/db](server/src/db/). Migrations run at boot.

</details>
