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

The trust store is your node's list of peers. Each entry has the peer's public key, nickname, address and status. When a request comes from another node, the gateway checks the trust store. If the peer is not trusted, the gateway refuses the request.

You manage the list from the admin dashboard. You can add a friend from their code, retry an invite, block a peer, unblock it, or remove it. The steps of adding a friend are on the [Add a friend](../../../../docs/features/add-a-friend.md "add-a-friend") page.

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
- [Add a friend](../../../../docs/features/add-a-friend.md "add-a-friend"): You and a friend scan each other's QR codes, and then your nodes trust each other. After that, each of you can use the other's services.
<!-- idk-plans:children:end -->

<details>
<summary>How it works</summary>

### Peer record

The `trusted_peers` table ([schema.ts](../db/schema.ts), [trust-store-db.ts](../db/trust-store-db.ts)) has: `id`, `nickname`, `public_key` (unique), `hash_domain`, `endpoints`, `status`, `notes`, `added_at`, and `last_seen`. From the friend's card version 4, it also has `node_code` (unique), `mldsa_public_key`, `node_ca_cert_pem`, and `card_issued_at`. A `card_pending` friend has no `public_key` and no `hash_domain` until the card arrives, so both may be null (migration `0027_scan_while_offline.sql`). `hash_domain` is unique when it is set (migration `0031_unique_friend_hash.sql`).

**One name for each friend.** The node name `<hash>.idknet` is only 8 hex characters, so a node can make a key with a chosen hash in minutes, and then answer for another friend's apps. When a friend's card is saved for the first time, `hashDomainClash` ([invite.ts](invite.ts)) refuses the friend if the name is your own node's name or another friend's. You read whose name it is; the friend's node reads only that the name is taken, so your nicknames stay on your node. This runs when you add a friend by code, when a friend you added while their node was offline gets their card, and when that friend's invite arrives first. The unique index is the backstop: if two saves pass the check at the same moment, the second gets the same refusal, not an error. The card delivery columns are on [Address updates and gossip](../../../../docs/features/gossip.md "gossip").

The move to card version 4 deletes every row (migration `0026_post_quantum_identity.sql`). Older friends have no node code and no ML-DSA-87 key, so each owner swaps codes with each friend again.

### Peer lifecycle

```mermaid
stateDiagram-v2
  [*] --> invited: you add a code, the friend answers "not yet"
  [*] --> invite_failed: you add a code, the invite gets no answer
  [*] --> trusted: you add a code, the friend already added you (mutual)
  [*] --> card_pending: you add a code, the friend's node does not give its card
  card_pending --> invited: the loop fetches the card, the friend answers "not yet"
  card_pending --> invite_failed: the loop fetches the card, the invite gets no answer
  card_pending --> trusted: the friend's invite arrives with their card, or the loop finds mutual
  invite_failed --> invited: retry, "not yet"
  invite_failed --> trusted: retry, mutual
  invited --> trusted: the friend's invite arrives
  invited --> blocked: you block
  trusted --> blocked: you block
  blocked --> trusted: you unblock a friend who was trusted
  blocked --> invited: you unblock a friend who was invited
```

A friend's invite never adds a row. It only moves a friend that you added from `invited` to `trusted`. Any peer can be removed (`DELETE`). After removal, you must swap codes again to reconnect.

### Admin routes

[routes.ts](routes.ts) `registerTrustStoreAdminRoutes`, on the admin listener. Every route needs an owner session (`requireSessionJson`, see [Owner authentication](../auth/README.md "owner-auth")).

| Route                         | Effect                                                                                                                                                                                                                                                                                                                                          |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /peers`                  | List all peers, each with `cardUpToDate`: whether the peer confirmed your current contact card.                                                                                                                                                                                                                                                 |
| `POST /peers` `{code, note?}` | Read the code text (400 when there is none), refuse your own node code (400) and a known node code or key (409). Fetch the friend's card and check it against the node code. When that fails, store only the code as `card_pending`, with the reason in `card_last_error` (201); a new scan of a `card_pending` code takes its new address and tries again. Store the friend as `invited`, send a signed invite, and keep the result status (201). The road screen's invite runs the same steps ([invite.ts](invite.ts)). |
| `PUT /peers/:id`              | Change the local nickname or notes.                                                                                                                                                                                                                                                                                                             |
| `POST /peers/:id/retry`       | Send the invite again now, for `invite_failed` only. A failure keeps its place in the retry schedule: 502 with the error and the next try.                                                                                                                                                                                                                                                                      |
| `POST /peers/:id/block`       | `trusted` or `invited` → `blocked`. The node keeps the status from before the block.                                                                                                                                                                                                                                                                                                             |
| `POST /peers/:id/unblock`            | `blocked` → the status from before the block, `trusted` or `invited`. A friend who never added you stays `invited`.                                                                                                                                                                                                                                          |
| `POST /peers/:id/send-card`          | Send your current card to a `trusted` peer now, outside the retry schedule. 502 with the error if the send fails.                                                                                                                                               |
| `DELETE /peers/:id`                  | Remove the peer.                                                                                                                                                                                                                                                |

The card fetch has no certificate check, because the node code checks the card. Outgoing invites are signed with both node keys ([Identity](../identity/README.md "identity")) and sent with `pinnedRequest` ([Network helpers](../net/README.md "net")), which pins the friend's node CA from the card. The receiving side is on the [Peer RPC](../peer-rpc/README.md "peer-rpc") page.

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
- [x] Send the invite to the friend's node from the road screen too, with the same code as the Friends page ([invite.ts](invite.ts))
- [x] Unblock gives back the status from before the block, so an invited friend does not become trusted ([routes.ts](routes.ts))
- [ ] Refuse a new friend whose hash equals the hash of a friend already in the store. The hash is 8 hex characters, and an app's permanent name is built from it (see [Federated apps (Mastodon-style social)](../../../../docs/features/mastodon.md "mastodon"))
