---
id: trust-store
title: Trust store
summary: >-
  Keeps the list of peers that you know, with their public keys and their status.
  Only trusted peers can use your services.
parent: gateway
parents:
  concern: security.peer-auth
  feature: connect.add-a-friend
kind: module
code:
  - gateway/server/src/trust-store/
  - gateway/server/src/db/trust-store-db.ts
aliases: [peers, trusted peers, peer list, peer lifecycle, Trust store]
tags: [system/gateway/trust-store, feature/connect/add-a-friend/trust-store, concern/security/peer-auth/trust-store]
---

# Trust store

<!-- idk-plans:progress:start (generated) -->
● 100% (9/9)
<!-- idk-plans:progress:end -->

The trust store is your node's list of peers. Each entry has the peer's public key, nickname, address and status. When a request comes from another node, the gateway checks the trust store. If the peer is not trusted, the gateway refuses the request.

You manage the list from the admin dashboard. You can add a friend from their contact card, accept an invitation, block a peer, unblock it, or remove it. The steps of adding a friend are on the [Add a friend](../../../../docs/features/add-a-friend.md "add-a-friend") page.

```mermaid
flowchart TD
  trust_store[Trust store] --> add_a_friend[Add a friend]
  trust_store -->|sends invites via| peer_rpc[Peer RPC]
  proxy[Proxy] -->|looks up peers in| trust_store
```

<!-- idk-plans:zoom:start (generated) -->
Zoom in: [Add a friend](../../../../docs/features/add-a-friend.md "add-a-friend") · [Peer RPC](../peer-rpc/README.md "peer-rpc") · [Proxy](../proxy/README.md "proxy")
<!-- idk-plans:zoom:end -->

<!-- idk-plans:children:start (generated) -->
- [Add a friend](../../../../docs/features/add-a-friend.md "add-a-friend"): You and a friend exchange contact cards, and then your nodes trust each other. After that, each of you can use the other's services. ● 100% (7/7)
<!-- idk-plans:children:end -->

<details>
<summary>How it works</summary>

### Peer record

The `trusted_peers` table ([schema.ts](../db/schema.ts), [trust-store-db.ts](../db/trust-store-db.ts)) has: `id`, `nickname`, `public_key` (unique), `hash_domain`, `endpoints`, `status`, `notes`, `added_at`, `last_seen`, `tls_fingerprint`, and `tls_ca_cert_pem`.

### Peer lifecycle

```mermaid
stateDiagram-v2
  [*] --> invited: you add a card, invite delivered
  [*] --> invite_failed: you add a card, invite not delivered
  [*] --> trusted: you add a card, peer already trusts you (mutual)
  [*] --> pending_inbound: a peer's invite arrives
  invite_failed --> invited: retry
  invited --> trusted: peer accepts, or retry finds mutual
  pending_inbound --> trusted: you accept
  pending_inbound --> blocked: you block
  trusted --> blocked: you block
  blocked --> trusted: you unblock
```

Any peer can be removed (`DELETE`). After removal, you must exchange contact cards again to reconnect.

### Admin routes

[routes.ts](routes.ts) `registerTrustStoreAdminRoutes`, on the admin listener. Every route needs an owner session (`requireSessionJson`, see [Owner authentication](../auth/README.md "owner-auth")).

| Route                                | Effect                                                                                                                                                                                                                                                          |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /peers`                         | List all peers, each with `cardUpToDate`: whether the peer confirmed your current contact card.                                                                                                                                                                 |
| `POST /peers` `{contactCard, note?}` | Validate the card ([Crypto](../crypto/README.md "crypto")), reject your own node's card (400) and a known public key (409), send a signed invite, store the peer with the result status. The road screen's invite runs the same steps ([invite.ts](invite.ts)). |
| `PUT /peers/:id`                     | Change the local nickname or notes.                                                                                                                                                                                                                             |
| `POST /peers/:id/accept`             | `pending_inbound` → `trusted`, then send a signed accept to the peer (best effort).                                                                                                                                                                             |
| `POST /peers/:id/retry`              | Resend the invite for `invite_failed` or `invited`. 502 if it fails again.                                                                                                                                                                                      |
| `POST /peers/:id/block`              | `trusted` or `pending_inbound` → `blocked`.                                                                                                                                                                                                                     |
| `POST /peers/:id/unblock`            | `blocked` → `trusted`.                                                                                                                                                                                                                                          |
| `POST /peers/:id/send-card`          | Send your current card to a `trusted` peer now, outside the retry schedule. 502 with the error if the send fails.                                                                                                                                               |
| `DELETE /peers/:id`                  | Remove the peer.                                                                                                                                                                                                                                                |

Outgoing invites and accepts are signed with the node's key ([Identity](../identity/README.md "identity")) and sent with `pinnedRequest` ([Network helpers](../net/README.md "net")), which pins the peer's CA, or its TLS fingerprint, from its card. The receiving side is on the [Peer RPC](../peer-rpc/README.md "peer-rpc") page.

### Internal routes

`registerTrustStoreInternalRoutes`, on the peer listener. Only callers on loopback or the Docker network may use them (see [Security](../../../../docs/concerns/security.md "security")). They need no other auth. Sibling services use them to look up peers.

| Route                               | Returns                                                                                                   |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `GET /internal/peers/:publicKey`    | `id`, `nickname`, `publicKey`, `status`; 404 if unknown.                                                  |
| `GET /internal/resolve/:hashDomain` | `endpoint`, `publicKey`, `nickname` of a trusted peer; 403 if not trusted, 404 if unknown or no endpoint. |
| `GET /internal/peers`               | Nickname, hash domain and status of all trusted peers.                                                    |

</details>

## Tasks

- [x] Require an owner session for all trust-store changes over HTTP ([routes.ts](routes.ts), `requireSessionJson` on `/peers/*`)
- [x] Send the invite to the friend's node from the road screen too, with the same code as the Peers page ([invite.ts](invite.ts))
