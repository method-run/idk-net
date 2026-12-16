---
id: peer-rpc
title: Peer RPC
summary: >-
  Receives messages that other nodes send to your node: card fetches, invites, and new
  contact cards. Each invite and card must carry valid signatures from both node keys.
parent: gateway
parents:
  feature: connect.add-a-friend
kind: module
code:
  - gateway/server/src/peer-rpc/
aliases: [invite, card fetch, contact-card update, Peer RPC]
tags: [system/gateway/peer-rpc, feature/connect/add-a-friend/peer-rpc]
---

# Peer RPC

<!-- idk-plans:progress:start (generated) -->
◐ 54% (30/55) · 7 dropped
<!-- idk-plans:progress:end -->

Nodes talk to each other directly. When a friend scans or pastes your code, their node fetches your contact card from your node and sends your node an invite. When your friend's address changes, their node sends you their new contact card. Peer RPC is the part of your node that receives these messages.

Anyone on the internet can send to these endpoints. So each invite and each card update must be signed by both keys in the card that it carries, and the node accepts a change only when it fits the friend's current status.

```mermaid
flowchart TD
  peer_rpc[Peer RPC] --> gossip[Gossip]
  peer_rpc -->|writes| trust_store[Trust store]
  peer_rpc -->|checks signatures with| crypto[Crypto]
```

<!-- idk-plans:zoom:start (generated) -->
Zoom in: [Address updates and gossip](../../../../docs/features/gossip.md "gossip") · [Trust store](../trust-store/README.md "trust-store") · [Crypto](../crypto/README.md "crypto")
<!-- idk-plans:zoom:end -->

<!-- idk-plans:children:start (generated) -->
- [Address updates and gossip](../../../../docs/features/gossip.md "gossip"): Your node tells your friends when its address changes, so they can still reach you. Later, friends will also ask each other for your new address. ◐ 46% (22/47) · 7 dropped
<!-- idk-plans:children:end -->

<details>
<summary>How it works</summary>

[routes.ts](routes.ts) registers one `GET` and two `POST` routes on the peer listener. They need no session. A custom JSON content-type parser keeps the raw request body, because parsing and re-serializing the JSON could change it and break the signatures.

| Route                                | Body           | Result                                                                                                                                                                                                                                                                       |
| ------------------------------------ | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /peer-rpc/card/:nodeCode`       | none           | This node's own node code: 200 with this node's signed card. Every other code: 404, so a stranger who knows only the address gets no card.                                                                                                                                  |
| `POST /peer-rpc/invite`              | `{signedCard}` | Checks the card and the two request signatures by the card's keys. This node's own card: 400. A node code held as `invited`, `invite_failed`, or `card_pending`: set `trusted`, store the newer card fields (and the keys, for `card_pending`), answer 200 `{ok: true, mutual: true}`. Already `trusted`: the same answer. Unknown or `blocked`: 202 `{ok: true, mutual: false}` ("not yet"), and store nothing. |
| `POST /peer-rpc/contact-card-update` | `{signedCard}` | Checks the card. Finds the friend by node code (404 if unknown). Checks the two request signatures by the card's keys. A friend that is not `trusted` or `invited`: 403. An older or the same `issued_at`: 200 `{ok: true, stale: true}`, and nothing changes. A newer card: update the nickname, endpoints, `tls_ca`, `node_ca`, and `issued_at`. |

The card check is `openSignedCard` ([Crypto](../crypto/README.md "crypto")): version 4, valid fields, and both card signatures. The request check is `verifyNodeRequest`, over the raw body: it needs both `X-IDK-Signature` and `X-IDK-Signature-PQ`. An invalid card returns 400 with all validation errors. Bad signatures return 401 with the reason.

The invite is self-proving: the sender signs with both keys in the card that it sends, so the receiver knows the sender holds those keys. It does not prove who the person is. That comes from the node code that the owner scanned or pasted (see [Add a friend](../../../../docs/features/add-a-friend.md "add-a-friend")). The door uses the invite only when its owner holds the same node code.

The sending side is in the [Trust store](../trust-store/README.md "trust-store") (card fetch, invite) and [Identity](../identity/README.md "identity") (card delivery) modules.

</details>

<details>
<summary>Why it works this way</summary>

- A card update cannot add a new friend. An invite cannot add one either. Only the owner adds a friend, by scanning or pasting a code. So a stranger can not put anything on your node.
- The node code fixes both public keys and the hash domain. An update can change only the nickname, the addresses, and the CAs.
- An older card can not replace a newer one, so a recorded card update can not move a friend back to an old address.
- Blocked friends can not change their stored address.

</details>

## Tasks

- [x] Change the routes for the node code flow (the design is on [Add a friend](../../../../docs/features/add-a-friend.md "add-a-friend"))
  - [x] Serve `GET /peer-rpc/card/<node code>`: answer with this node's version 4 card for its own node code only, and give no card for every other code
  - [x] Accept an invite only from a node code that the owner scanned or pasted, stored as `invited`: make the friend `trusted` and answer `{mutual: true}`
  - [x] Complete a `card_pending` friend from the card in their invite, which matches the node code that the owner scanned
  - [x] Answer "not yet" to every other invite, and store nothing
  - [x] Check the invite's card against the sender's node code, with both card signatures ([Crypto](../crypto/README.md "crypto"))
  - [x] Need both request signatures, `X-IDK-Signature` and `X-IDK-Signature-PQ`, on every `POST` route
  - [x] Accept a card update only when its `issued_at` is higher than the stored card's
  - [x] Remove `/peer-rpc/accept` and the `pending_inbound` status ([Trust store](../trust-store/README.md "trust-store"))
