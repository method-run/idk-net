---
id: peer-rpc
title: Peer RPC
summary: >-
  Receives messages that other nodes send to your node: invitations, acceptances, and
  new contact cards. Each message must carry a valid signature.
parent: gateway
parents:
  feature: connect.add-a-friend
kind: module
code:
  - gateway/server/src/peer-rpc/
aliases: [invite, accept, contact-card update, Peer RPC]
tags: [system/gateway/peer-rpc, feature/connect/add-a-friend/peer-rpc]
---

# Peer RPC

<!-- idk-plans:progress:start (generated) -->
◐ 46% (22/47) · 7 dropped
<!-- idk-plans:progress:end -->

Nodes talk to each other directly. When a friend adds your contact card, their node sends your node an invitation. When you accept, your node tells theirs. When a friend's address changes, their node sends you their new contact card. Peer RPC is the part of your node that receives these messages.

Anyone on the internet can send to these endpoints. So each message must be signed by the key that it claims to come from, and the node accepts a change only when it fits the peer's current status.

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

[routes.ts](routes.ts) registers three `POST` routes on the peer listener. They need no session. Each route checks the signature itself with `verifySignature` ([Crypto](../crypto/README.md "crypto")), over the raw request body. A custom JSON content-type parser keeps the raw bytes, because parsing and re-serializing the JSON could change them and break the signature.

| Route                           | Body                   | Signature checked against | Result                                                                                                                                                                                      |
| ------------------------------- | ---------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/peer-rpc/invite`              | `{contactCard, note?}` | `public_key` in the card  | Validates the card. This node's own key: 400, because a node never befriends itself. New key: store as `pending_inbound` (200). Already `trusted`: 200 `{mutual: true}`. Other status: 409. |
| `/peer-rpc/accept`              | `{publicKey}`          | `publicKey` in the body   | Peer must exist (404) and be `invited` (400). Sets `trusted`.                                                                                                                               |
| `/peer-rpc/contact-card-update` | `{contactCard}`        | `public_key` in the card  | Peer must exist (404) and be `trusted` or `invited` (403). `hash_domain` must equal the stored value (400). Updates nickname, endpoints, TLS fingerprint and CA.                            |

Bad signatures return 401 with the reason from `verifySignature`. Invalid cards return 400 with all validation errors.

The invite is self-proving: the sender signs with the key in the card that it sends, so the receiver knows the sender holds that key. It does not prove who the person is; that comes from the out-of-band card exchange (see [Add a friend](../../../../docs/features/add-a-friend.md "add-a-friend")).

The sending side is in the [Trust store](../trust-store/README.md "trust-store") (invite, accept) and [Identity](../identity/README.md "identity") (card broadcast) modules.

</details>

<details>
<summary>Why it works this way</summary>

- A card update cannot add a new peer. Only `/peer-rpc/invite` can do that, and an invite lands as `pending_inbound` until you accept it.
- The public key and hash domain identify the peer and never change through an update. A different hash domain for the same key means a broken or hostile sender.
- Blocked and pending peers cannot change their stored address.

</details>
