---
id: add-a-friend
title: Add a friend
summary: >-
  You and a friend scan each other's QR codes, and then your nodes trust each other.
  After that, each of you can use the other's services.
parent: trust-store
parents:
  feature: connect
kind: feature
code:
  - gateway/server/src/trust-store/routes.ts
  - gateway/server/src/trust-store/invite.ts
  - gateway/server/src/peer-rpc/routes.ts
  - gateway/client/src/pages/AddFriend.tsx
  - gateway/client/src/pages/MyCode.tsx
  - gateway/client/src/pages/Peers.tsx
  - gateway/client/src/pages/Home.tsx
aliases: [add peer, contact card exchange, invite, handshake, scan each other, Add a friend]
tags: [system/gateway/trust-store/add-a-friend, feature/connect/add-a-friend]
---

# Add a friend

To connect with a friend, you scan each other's QR codes. Your QR code holds your node code<sup>[?](../glossary.md#node-code "glossary")</sup>, your node's address, and your nickname. Your friend's node uses them to fetch your contact card<sup>[?](../glossary.md#contact-card "glossary")</sup> and to check that the card is really yours. There is no central directory, so this exchange is how your nodes first learn about each other.

Both of you must scan. When both scans are done, both nodes trust each other, and each of you can use the other's services. A friend who is far away sends you their code as text in any message app, and you send yours back. Your node fetches your friend's card at once. If your friend's node is offline, your node keeps the code and fetches the card later. You can block or remove a friend at any time.

<details>
<summary>How it works</summary>

### In person: scan each other

One person shows a QR code, and the other person scans it. Then they change places.

1. **Alice shows her code.** She opens the road screen<sup>[?](../glossary.md#road-screen "glossary")</sup> on her phone. After it signs in, it shows her QR code under "My code". The dashboard home page shows the same code.
2. **Bob scans it.** He taps "Scan their code" and scans Alice's QR code. His phone asks "Add Alice at \<address\>?", and he taps "Add friend". His phone then says "Now show Alice your code" and shows his QR code.
3. **Alice scans Bob.** She taps "Scan their code", scans Bob's QR code, and taps "Add friend".
4. **Alice's phone shows the result.** It says "You and Bob are friends". Bob's node trusts Alice at the same moment, with no more taps.

A phone on the road completes a friendship alone. The friend is trusted as soon as both scans are done. Nobody has to go home and accept anything.

### Far away: swap code text

1. **Alice shares her code.** She taps "Share my code". The phone's share sheet opens with text such as `Add me on idk-net: IDK4:<node code>;<address>;<nickname>`. A browser with no share sheet copies the same text. The text is about 130 characters. She sends it in any message app.
2. **Bob pastes it.** He pastes the message in "Add a friend" and taps "Add friend". The paste box finds the `IDK4:` part inside a longer message. His node fetches Alice's card and checks it. His screen then says "Now send Alice your code", with his code and the same Share button below.
3. **Alice pastes Bob's code.** Her screen says "You and Bob are friends".

A code that comes by message is only as trustworthy as the channel that carried it. Somebody who can change the message can put in their own code.

A link can not open your friend's app. You do not know the address of their app, and a web app can claim a link type only in Chrome. So the swap is copy and paste.

A friend on another network can reach you only at a public endpoint<sup>[?](../glossary.md#public-endpoint "glossary")</sup>, so that is the address in your code. You set it in Settings, or let the node find it. You must also forward the HTTPS peer port (8443, or `IDK_HTTPS_PORT`) on your router. See [Network connectivity](./network-connectivity.md "network-connectivity") and [Cross-network setup](../CROSS_NETWORK_SETUP.md "cross-network-setup").

### The code

The QR code and the shared text hold the same code:

```
IDK4:<node code>;<address>;<nickname>
```

- The **node code** is the SHA-384 hash of a fixed label, your node's Ed25519 public key, and its ML-DSA-87 public key. It is 48 bytes, written as 64 base64url characters. It is public, and it does not expire.
- The **address** is where your friend's node finds your public door.
- The **nickname** is the name that your friend's phone shows before their node has your card.

The whole code is about 120 to 140 bytes, so the QR code is small and easy to scan. The full contact card is about 21 KB, because it holds an ML-DSA-87 public key and signature, so it travels over the network and not in the QR code. The card format is on the [Crypto](../../gateway/server/src/crypto/README.md "crypto") page.

### What your phone does

Your phone sends the scanned or pasted code text to your own node as `{code}`, with the signed `POST /device-rpc/peer-invite` (see [Trusted devices](../../gateway/server/src/device-rpc/README.md "trusted-devices")). It never talks to your friend's node. At home, the dashboard sends `{code, note?}` with `POST /peers`. Both routes run the same steps ([invite.ts](../../gateway/server/src/trust-store/invite.ts)).

Your phone gets your own code text in the sign-in reply, and shows your QR code after it signs in. The screens are on the [Mobile app (PWA)](./mobile-pwa.md "mobile-pwa") page.

### What your node does

After you scan or paste a friend's code, your node does these steps:

1. **Read.** It finds the code in the text. Text with no code gets 400 ("not an idk-net code"). Your own node code gets 400. A node code or a key that the trust store already has gets 409.
2. **Fetch.** It asks the friend's door for the card: `GET <address>/peer-rpc/card/<node code>`. A door answers only for its own node code, so a stranger who knows only the address gets no card (404). The connection uses the hybrid key exchange. The fetch needs no certificate check, because the next step checks the card itself.
3. **Check.** The SHA-384 hash of the label and the two public keys in the card must equal the node code, and both signatures on the card must be valid. If the friend's node can not be reached, or the card does not match, your node keeps only the code: the node code, the address, and the nickname, as `card_pending`. It stores nothing from a card that does not match. The card delivery loop fetches the card again on the retry schedule, and then goes on with step 4.
4. **Store.** It stores the friend as `invited`, with the node code and every field of the card.
5. **Invite.** It pins the friend's `node_ca` from the card (see [TLS certificates](../../gateway/server/src/tls/README.md "tls")). It connects with the friend's `node.<hash>.idknet` name and sends `POST /peer-rpc/invite` with its own signed card, and both request signatures.
6. **Answer.** The friend's door accepts an invite only from a node code that its owner scanned or pasted, which it holds as `invited`, `invite_failed`, or `card_pending`. For a `card_pending` friend, the door stores the keys from the card in the invite, because they match the node code. If it holds the node code, it makes your node `trusted` and answers `{mutual: true}`, and your node makes the friend `trusted`. If not, it answers "not yet" (202) and stores nothing, and your node keeps the friend as `invited`. If the door gives no answer or an error, your node marks the friend `invite_failed`. When the friendship becomes mutual, each node sends its card to the other at once, so both Friends pages show "Has your latest card" in seconds, not at the next minute pass.
7. **Retry.** The card delivery loop retries an `invite_failed` or a `card_pending` friend on its own. Retry on the Friends page tries now (`POST /peers/:id/retry`).

```mermaid
sequenceDiagram
  participant B as Bob
  participant BN as Bob's node
  participant AN as Alice's node
  participant A as Alice
  A-->>B: Alice's code (QR code or text)
  B->>BN: POST /device-rpc/peer-invite {Alice's code}
  BN->>AN: GET /peer-rpc/card/<Alice's node code>
  AN-->>BN: Alice's card
  BN->>BN: check the card against the node code
  BN->>BN: store Alice as invited
  BN->>AN: POST /peer-rpc/invite {Bob's card} (both signatures, node_ca pinned)
  AN-->>BN: 202 not yet
  B-->>A: Bob's code (QR code or text)
  A->>AN: POST /device-rpc/peer-invite {Bob's code}
  AN->>BN: GET /peer-rpc/card/<Bob's node code>
  BN-->>AN: Bob's card
  AN->>AN: check the card against the node code
  AN->>AN: store Bob as invited
  AN->>BN: POST /peer-rpc/invite {Alice's card} (both signatures, node_ca pinned)
  BN->>BN: Alice → trusted
  BN-->>AN: 200 {mutual: true}
  AN->>AN: Bob → trusted
```

<!-- idk-plans:zoom:start (generated) -->
Zoom in: [Peer RPC](../../gateway/server/src/peer-rpc/README.md "peer-rpc")
<!-- idk-plans:zoom:end -->

### Edge cases

- **Your friend's node is offline when you scan.** Your node can not fetch the card, so it keeps the code as `card_pending` and fetches the card later, on the same delays as an invite. The Friends page shows "Waiting for \<name\>'s node". When your friend adds you first, their invite carries their card, and your door completes the friendship from it.
- **The code holds an old address.** Your friend's IP changed after their phone saved the code. Your node keeps trying the old address. The friendship still completes when your friend adds you, because their invite brings their card. Or scan or paste a fresh code: your node takes the new address and tries at once.
- **Your friend's node goes offline after the card fetch.** The invite gets no answer, so your node keeps the friend as `invite_failed` and sends the invite again later. It tries after 1 minute, 5 minutes, 15 minutes, 1 hour, 4 hours, and then once a day, until the friend's node answers. The Friends page shows "Waiting for \<name\>'s node" and the time of the next try. Retry sends it now.
- **Your friend's node answers "not yet".** Your node does not send the invite again. The friend's own invite ends the wait, when they add you.
- **Your phone can not reach your node.** The road screen shows your code from the last sign-in, marked "Offline copy, saved \<date\>". If your home address changed since then, the copy holds the old address. A friend's code that you add is held on the phone, under "Saved codes" on the road screen's Friends page. The phone sends it to your node at the next sign-in, and shows your node's answer. When the app signs in twice in a row, as it does when it opens, it still sends each code once and shows each answer.
- **Only one of you scans.** Bob scans Alice, but Alice does not scan Bob. Alice's door answers "not yet" and stores nothing. Bob's node keeps Alice as `invited`, and neither node gives any access. The friendship completes when Alice scans or pastes Bob's code.
- **Someone sends an invite, and you did not scan their code.** Your door refuses it and stores nothing. There is no list of waiting invites, and no Accept button.
- **Someone sends you a code in a message.** Nothing happens until you paste it. Paste it only when you trust the channel and the sender.
- **The card does not match the code.** Your node keeps no part of that card. It keeps the code as `card_pending`, shows the error on the Friends page, and tries again later. This happens when somebody on the path changed the card, or when the address now belongs to a different node.
- **Not a code.** The scanner and the paste box refuse text with no `IDK4:` part, and say so.
- **Your own code.** Your node refuses it (400).
- **Code already known.** Adding a node code or a key that is already in the trust store gives 409. A `card_pending` friend is the exception: a new scan updates the address and tries at once.

After the exchange, each node keeps the other's address current with signed card updates (see [Identity](../../gateway/server/src/identity/README.md "identity") and [Peer RPC](../../gateway/server/src/peer-rpc/README.md "peer-rpc")). A card update changes the stored card only when its `issued_at` is higher, so an old card can not replace a new one. The full status lifecycle is on the [Trust store](../../gateway/server/src/trust-store/README.md "trust-store") page.

</details>

<details>
<summary>Why it works this way</summary>

- **The exchange happens out of band, between people who know each other.** This is what proves that the node code belongs to your friend. The signatures prove only that the sender holds the keys in the card.
- **The QR code holds a hash, not the keys.** A card with an ML-DSA-87 key does not fit in a QR code. The node code fits, and it binds both public keys. So a card that comes over the network is as trustworthy as the code that you scanned. The reasons for two keys are on the [Security](../concerns/security.md "security") page.
- **Both people scan.** Trust must be mutual, and each person shows it with their own scan. So a door has no use for an invite from a node that its owner did not scan. A stranger who knows your address can not put anything on your node.
- **No one-way invites.** A list of waiting invites is a place where strangers can write. It also asks you to decide about a name with no proof of who sent it. A friend far away swaps code text both ways instead.
- **No clickable link.** See "Far away" above.

### What an attacker can do

| Attack | Result |
|---|---|
| Somebody on the path changes the card while your node fetches it | The card fails the check against the node code. Your node stops |
| Somebody records the traffic now and has a quantum computer later | The recorded traffic stays sealed, because every connection uses a hybrid key exchange |
| Somebody with a quantum computer forges an Ed25519 or a P-384 signature | It is not enough. The node code binds the ML-DSA-87 key, a door needs both signatures, and calls between nodes check `node_ca` |
| Somebody who knows your address sends fake invites | Your door refuses them and stores nothing. There is no pending list to fill |
| Somebody photographs your QR code | They get a public node code only. Your door refuses their invites, because you did not scan them |
| Somebody changes a code that travels in a message | Your node befriends the wrong node. A code sent by message is only as trustworthy as the channel |
| Somebody has your lost phone | The phone holds no node keys. But an unlocked phone can add a friend by scanning. Revoke the phone, and remove the friend |

One part is not fixed: the door between your phone and your own node keeps its P-384 certificate until browsers accept post-quantum certificates. See [Security](../concerns/security.md "security").

</details>

## Tasks

- [-] Show your contact card as a QR code and copyable JSON ([Home.tsx](../../gateway/client/src/pages/Home.tsx)) (the QR code and the shared text hold the code text instead)
- [-] Add a friend by pasting their contact card ([Peers.tsx](../../gateway/client/src/pages/Peers.tsx), `POST /peers`) (a card with both keys is about 21 KB; you paste the code text instead)
- [x] Send a signed invite and store the friend as invited ([trust-store routes](../../gateway/server/src/trust-store/routes.ts) `sendInvite`)
- [-] Show incoming invites and let the owner accept or block them ([Peers.tsx](../../gateway/client/src/pages/Peers.tsx)) (one-way invites go away; a door refuses an invite from a node that its owner did not scan)
- [-] Tell the inviter when you accept, so both sides become trusted ([peer-rpc routes](../../gateway/server/src/peer-rpc/routes.ts) `/peer-rpc/accept`) (nobody accepts; the second invite gets the "mutual" answer)
- [x] Retry a failed invite ([trust-store routes](../../gateway/server/src/trust-store/routes.ts) `POST /peers/:id/retry`)
- [x] Block, unblock and remove a friend ([Peers.tsx](../../gateway/client/src/pages/Peers.tsx))
- [x] Scan each other in person (the phone screens are on [Mobile app (PWA)](./mobile-pwa.md "mobile-pwa"))
  - [x] Show your code as a small QR code, `IDK4:<node code>;<address>;<nickname>`, on the dashboard home page and on the road screen ([MyCode.tsx](../../gateway/client/src/pages/MyCode.tsx))
  - [x] After a scan, say "Now show \<name\> your code" and show your QR code ([AddFriend.tsx](../../gateway/client/src/pages/AddFriend.tsx))
  - [x] Show "You and \<name\> are friends" when the friend already added you
- [x] Swap code text with a friend who is far away
  - [x] "Share my code" opens the share sheet with the code text, or copies it, on the road screen and on the dashboard
  - [x] The paste box in "Add a friend" finds the `IDK4:` part inside a longer message, and refuses text with no code
  - [x] After a paste, say "Now send \<name\> your code", with the same Share button
- [x] Your node fetches, checks, and invites
  - [x] `POST /peers` and `POST /device-rpc/peer-invite` take the code text, not a card ([Trusted devices](../../gateway/server/src/device-rpc/README.md "trusted-devices"))
  - [x] Fetch the card, check it against the node code, and stop with an error when the friend's node can not be reached or the card does not match. Store nothing then ([invite.ts](../../gateway/server/src/trust-store/invite.ts), [Crypto](../../gateway/server/src/crypto/README.md "crypto"))
  - [x] Store the friend as `invited` with every field of the checked card
  - [x] Pin the friend's `node_ca` and send the invite with your signed card and both request signatures ([TLS certificates](../../gateway/server/src/tls/README.md "tls"))
  - [x] Keep the friend as `invited` after "not yet", mark them `invite_failed` after no answer, and let the owner retry from the Friends page
  - [x] Retry an invite that got no answer in the background, on the card retry schedule, and show "Waiting for \<name\>'s node" meanwhile ([broadcast-card.ts](../../gateway/server/src/identity/broadcast-card.ts))
  - [-] Retry an invite after "not yet" (a retry only gets "not yet" again; the friend's own invite ends the wait)
  - [x] Accept a scan while the friend's node is offline: store the node code and the address, and fetch the card later ([invite.ts](../../gateway/server/src/trust-store/invite.ts), [broadcast-card.ts](../../gateway/server/src/identity/broadcast-card.ts))
  - [x] Complete a friendship from the friend's invite when your node holds only their code ([Peer RPC](../../gateway/server/src/peer-rpc/README.md "peer-rpc"))
- [x] Your door accepts an invite only from a node code that you scanned or pasted ([Peer RPC](../../gateway/server/src/peer-rpc/README.md "peer-rpc"))
- [x] Remove the `pending_inbound` status, the list of incoming invites, the Accept button, and `/peer-rpc/accept` ([Trust store](../../gateway/server/src/trust-store/README.md "trust-store"))
- [x] When the friendship becomes mutual, each node sends its card to the other at once, not at the next minute pass ([broadcast-card.ts](../../gateway/server/src/identity/broadcast-card.ts) `sendCardSoon`)
- [x] Start every node with an empty friend list after the move to card version 4, because older friends have no node code. Each owner swaps codes with each friend again ([0026_post_quantum_identity.sql](../../gateway/server/drizzle/0026_post_quantum_identity.sql))
- [x] Keep your code text on the phone, and hold a friend's code when the phone can not reach your node ([Mobile app (PWA)](./mobile-pwa.md "mobile-pwa"))
- [x] Change the setup guides to the new flow ([Getting started](../GETTING_STARTED.md "getting-started"), [Cross-network setup](../CROSS_NETWORK_SETUP.md "cross-network-setup"), [Two nodes on one machine](../TWO_NODES_ONE_MACHINE.md "two-nodes-one-machine"))
- [ ] Change the end-to-end test "add and remove a peer" to the new flow. It pastes a JSON contact card, which the Friends page no longer takes ([smoke.spec.ts](../../e2e/smoke.spec.ts))
