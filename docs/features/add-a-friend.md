---
id: add-a-friend
title: Add a friend
summary: >-
  You and a friend exchange contact cards, and then your nodes trust each other.
  After that, each of you can use the other's services.
parent: trust-store
parents:
  feature: connect
kind: feature
code:
  - gateway/server/src/trust-store/routes.ts
  - gateway/server/src/peer-rpc/routes.ts
  - gateway/client/src/pages/Peers.tsx
  - gateway/client/src/pages/Home.tsx
aliases: [add peer, contact card exchange, invite, handshake, Add a friend]
tags: [system/gateway/trust-store/add-a-friend, feature/connect/add-a-friend]
---

# Add a friend

<!-- idk-plans:progress:start (generated) -->
● 100% (7/7)
<!-- idk-plans:progress:end -->

To connect with a friend, you give each other your contact cards<sup>[?](../glossary.md#contact-card "glossary")</sup>. A contact card says who your node is and where to reach it. You can share it in person as a QR code, or send it as text in any message app. There is no central directory, so this exchange is how your nodes first learn about each other.

When you scan or paste your friend's card, your node sends them an invitation. Your friend sees it as pending and accepts it. Now both nodes trust each other, and each of you can use the other's services. You can block or remove a friend at any time.

<details>
<summary>How it works</summary>

### The journey

1. **Share your card.** The dashboard home page shows your contact card as a QR code, with buttons to copy it or show the JSON ([Home.tsx](../../gateway/client/src/pages/Home.tsx)). The card format is on the [Crypto](../../gateway/server/src/crypto/README.md "crypto") page.
2. **Your friend adds your card.** On the Peers page they scan your QR code with the camera, or paste your card, and add an optional note ([Peers.tsx](../../gateway/client/src/pages/Peers.tsx)).
3. **Their node invites yours.** It checks the card, sends a signed invite, and stores you as `invited`.
4. **You see a pending invite.** The home page shows "N pending". On the Peers page you accept or block.
5. **You accept.** Your node marks the friend `trusted` and sends a signed accept. Their node marks you `trusted`.

```mermaid
sequenceDiagram
  participant A as Alice
  participant AN as Alice's node
  participant BN as Bob's node
  participant B as Bob
  A-->>B: contact card (QR, copy/paste, any channel)
  B-->>A: contact card
  A->>AN: POST /peers {Bob's card, note}
  AN->>BN: POST /peer-rpc/invite {Alice's card, note} (signed, pinned)
  BN->>BN: store Alice as pending_inbound
  BN-->>AN: 200 {ok}
  AN->>AN: store Bob as invited
  B->>BN: POST /peers/:id/accept
  BN->>BN: Alice → trusted
  BN->>AN: POST /peer-rpc/accept {publicKey} (signed, pinned)
  AN->>AN: Bob → trusted
```

<!-- idk-plans:zoom:start (generated) -->
Zoom in: [Peer RPC](../../gateway/server/src/peer-rpc/README.md "peer-rpc")
<!-- idk-plans:zoom:end -->

### Edge cases

- **Both add each other.** If Bob already trusts Alice when her invite arrives, Bob's node answers `{mutual: true}`, and Alice's node stores Bob as `trusted` at once.
- **Invite not delivered.** If Bob's node is not reachable, Alice's node stores Bob as `invite_failed`. Alice can retry from the Peers page.
- **Accept not delivered.** The accept is best effort. Bob already trusts Alice. Alice can press retry: Bob's node answers `{mutual: true}`, and Alice's node moves Bob to `trusted`.
- **Card already known.** Adding a card whose key is already in the trust store gives 409.
- **Bad card.** An invalid card is refused with every validation error listed.

After the exchange, each node keeps the other's address current with signed card updates (see [Identity](../../gateway/server/src/identity/README.md "identity") and [Peer RPC](../../gateway/server/src/peer-rpc/README.md "peer-rpc")). The full status lifecycle is on the [Trust store](../../gateway/server/src/trust-store/README.md "trust-store") page.

### Remote friends

A friend on another network can reach you only at a public endpoint<sup>[?](../glossary.md#public-endpoint "glossary")</sup>. You set it in Settings, or let the node find it. You must also forward the HTTPS peer port (8443, or `IDK_HTTPS_PORT`) on your router. See [Network connectivity](./network-connectivity.md "network-connectivity") and [Cross-network setup](../CROSS_NETWORK_SETUP.md "cross-network-setup").

</details>

<details>
<summary>Why it works this way</summary>

- The exchange happens out of band, between people who know each other. This is what proves that the key belongs to your friend. The signed invite proves only that the sender holds the key in the card.
- Trust must be mutual. An invite alone gives no access: it waits as `pending_inbound` until the owner accepts.

</details>

## Tasks

- [x] Show your contact card as a QR code and copyable JSON ([Home.tsx](../../gateway/client/src/pages/Home.tsx))
- [x] Add a friend by pasting their contact card ([Peers.tsx](../../gateway/client/src/pages/Peers.tsx), `POST /peers`)
- [x] Send a signed invite and store the friend as invited ([trust-store routes](../../gateway/server/src/trust-store/routes.ts) `sendInvite`)
- [x] Show incoming invites and let the owner accept or block them ([Peers.tsx](../../gateway/client/src/pages/Peers.tsx))
- [x] Tell the inviter when you accept, so both sides become trusted ([peer-rpc routes](../../gateway/server/src/peer-rpc/routes.ts) `/peer-rpc/accept`)
- [x] Retry a failed invite ([trust-store routes](../../gateway/server/src/trust-store/routes.ts) `POST /peers/:id/retry`)
- [x] Block, unblock and remove a friend ([Peers.tsx](../../gateway/client/src/pages/Peers.tsx))
