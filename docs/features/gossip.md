---
id: gossip
title: Address updates and gossip
summary: >-
  Your node tells your friends when its address changes, so they can still reach you.
  Later, friends will also ask each other for your new address.
parent: peer-rpc
parents:
  feature: connect
  concern: reachability
kind: feature
code:
  - gateway/server/src/identity/broadcast-card.ts
  - gateway/server/src/peer-rpc/routes.ts
aliases: [gossip protocol, IP update, contact card update, Address updates and gossip]
tags: [system/gateway/peer-rpc/gossip, feature/connect/gossip, concern/reachability/gossip]
---

# Address updates and gossip

<!-- idk-plans:progress:start (generated) -->
◐ 46% (22/47) · 7 dropped
<!-- idk-plans:progress:end -->

Home internet addresses change. When your node's address changes, your friends must learn the new address, or they can not reach your services.

Today your node sends its new contact card to every trusted friend when its address changes. Each friend checks that the update comes from you and saves the new address. A friend who is offline gets the card later: your node tries again until each friend confirms it. The Friends page shows which friends have your latest card.

The gossip part of this feature will add a second way: a friend who can not reach you will ask other friends for your latest signed address. This part is not built yet.

<details>
<summary>How it works</summary>

**What is built: signed contact-card delivery, with retries.** [broadcast-card.ts](../../gateway/server/src/identity/broadcast-card.ts) sends the node's current contact card to each peer with status `trusted` that does not have it yet, as a signed `POST /peer-rpc/contact-card-update` with body `{signedCard}`. Each send goes through the pinned TLS client (the friend's node CA) with an 8-second timeout. Each send signs the card and the request again, so a retry hours later is inside the receiver's time window. The sends run in parallel, one at a time for each peer.

- **Who has the card.** The node hashes its unsigned card (SHA-256 of the card JSON), so a fresh signature does not change the digest. A peer confirms a card when the update gets a 2xx reply. The node then stores that digest on the peer (`trusted_peers.card_confirmed_digest`). Any change to the card (address, CA, name) changes the digest, so every peer is behind again, with no revision number to keep in step. A new peer has no digest, so it gets the card once.
- **Retries.** A loop runs at boot and once a minute (`startCardDeliveryLoop`). It sends to each peer who is behind and due. After a failed send, the node tries again after 1 m, 5 m, 15 m, 1 h, and 4 h, then every 24 h, and keeps the count and the last error on the peer. A send that works clears them. The schedule is in the database, so it survives restarts, and it goes with the peer when you remove the peer.
- **A friend who calls.** When a friend in the schedule calls your public door (the [inbound proxy](../../gateway/server/src/proxy/README.md "proxy")) or sends you their card, the node makes them due, so the next pass, within a minute, sends the card.
- **On the Friends page.** `GET /peers` adds `cardUpToDate` to each peer. Each trusted friend shows "Has your latest card", or "Not yet. Next try at …" with the last error. **Send now** (`POST /peers/:id/send-card`) sends to that friend at once.

Triggers:

- The owner saves a new public endpoint (`PUT /identity/node-url`) or sets or clears Duck DNS ([identity/routes.ts](../../gateway/server/src/identity/routes.ts)). The broadcast runs in the background and does not block the response.
- The connectivity loop sees that the public IPv4 address differs from the address in the node URL. It rewrites the host, broadcasts, and emails the owner ([connectivity-loop.ts](../../gateway/server/src/identity/connectivity-loop.ts)). See [Network connectivity](./network-connectivity.md "network-connectivity").

The receiver ([peer-rpc/routes.ts](../../gateway/server/src/peer-rpc/routes.ts)):

1. Checks the signed card: version 4, valid fields, and both card signatures (400 if invalid).
2. Looks up the friend by the node code of the card's two keys (404 if unknown). An update can not add a new friend.
3. Verifies both request signatures against the card's two keys (401 if invalid). The signatures cover method, path, timestamp, and body, so they cover every field of the card. The 300-second time window and the replay guard stop replays.
4. Accepts only friends with status `trusted` or `invited` (403 otherwise).
5. Confirms a card whose `issued_at` is not newer than the stored one (`{ok: true, stale: true}`), and changes nothing.
6. Updates the nickname, endpoints, `tls_ca`, `node_ca`, and `issued_at`. The node code fixes both public keys and the hash domain, so they never change.

**What is planned: finding a friend of a friend.** The same question, asked for a name you never had, is how you find the person behind a link in a friend's post. Each person sets how far they can be found, and the setting travels in their own contact card: friends only, ask through a friend, or open to friends of friends. A friend answers a question about them only as that setting allows: nothing, "I can introduce you", or the card. With "ask through a friend", your friend passes your card and a note to that person, who sees who asks and who vouches, and decides. Their card stays private until they say yes. A new node starts at "ask through a friend", so a dead end can always be asked about, and every request still needs a yes. Later, the owner of the node in the middle can decline to share one of their peers, and the setting can take a distance greater than two. The picture is on [How it works](../how-it-works.md).

**What is planned: gossip queries.** The epic design adds a store of the latest signed update from each peer that allows sharing, and an authenticated query endpoint. When a node can not reach a peer, it asks up to three other trusted peers for that peer's latest update, verifies the signature against the public key it already has, and keeps it only if it is newer.

```mermaid
sequenceDiagram
  participant A as Alice (address changed)
  participant B as Bob (online)
  participant C as Carol (was offline)
  A->>B: signed contact-card update
  Note over B: verify, save new endpoints
  A--xC: update fails (offline)
  C--xA: later: old address fails
  C->>B: planned: ask for Alice's latest update
  B-->>C: Alice's signed update
  Note over C: verify with Alice's key, keep if newer
```

Planned message format (from the epic, not built):

```json
{
  "type": "ip_update",
  "version": 1,
  "nickname": "alice.home",
  "public_key": "ed25519:ABC...",
  "endpoints": ["203.0.113.99:8080", "alice-server.local"],
  "timestamp": 1704067200,
  "signature": "ed25519:..."
}
```

[Replacing the CA](../../gateway/server/src/tls/README.md "tls") will use the same delivery.

Consistency: updates are eventually consistent. There is no central authority. Peers can hold old data for a while. The newest timestamp wins, and signatures stop forgery.

</details>

<details>
<summary>Why it works this way</summary>

The broadcast reuses the contact card and the normal peer request signature, so it needed no new message format. The node keeps one current contact card, not a history of updates.

Gossip shows who knows whom. The design accepts this because only trusted peers can query, and a per-peer `allow_sharing` setting gives explicit control.

</details>

<details>
<summary>Open questions</summary>

- How long to keep stored updates for gossip? The epic suggests 30 days.
- Rate-limit gossip queries? Low priority; add if abused.
- Which peers to ask? The epic suggests asking all trusted peers.
- Trusted devices are planned (see [Trusted devices](../../gateway/server/src/device-rpc/README.md "trusted-devices")). When a trusted device reports a new public IP, should the node also broadcast the new card to peers?

</details>

## Tasks

- [x] Tell trusted peers when your node's address changes
  - [x] Send the signed contact card to every trusted peer ([broadcast-card.ts](../../gateway/server/src/identity/broadcast-card.ts))
  - [x] Broadcast when the owner changes the public endpoint or Duck DNS ([identity/routes.ts](../../gateway/server/src/identity/routes.ts))
  - [x] Broadcast when the connectivity loop detects a new public IP ([connectivity-loop.ts](../../gateway/server/src/identity/connectivity-loop.ts))
  - [x] Email the owner when the public IP changes ([connectivity-loop.ts](../../gateway/server/src/identity/connectivity-loop.ts))
- [x] Define an IP update message format
  - [-] Document a separate update format (the contact card is the update)
  - [-] Define the `ip_update` fields (the contact card fields are used)
  - [x] Sign every field that can change (the request signature covers the body; [peer-rpc/routes.ts](../../gateway/server/src/peer-rpc/routes.ts))
  - [x] Stop replays with a timestamp (signed request timestamp and replay guard)
- [x] Create and sign an IP update
  - [-] Include the `ip_update` fields in the message
  - [x] Make the signature valid and verifiable ([broadcast-card.ts](../../gateway/server/src/identity/broadcast-card.ts))
  - [-] Store the node's own latest update (the node keeps only its current contact card)
  - [-] Replace old updates with new ones
- [x] Push the update to online peers
  - [-] Send to all peers with `allow_sharing: true` (sends to all trusted peers)
  - [x] Use authenticated, pinned peer requests ([broadcast-card.ts](../../gateway/server/src/identity/broadcast-card.ts))
  - [x] Count which peers got the update and log each failure
  - [x] Continue when some peers fail
- [x] Receive and process an IP update
  - [x] Accept valid updates ([peer-rpc/routes.ts](../../gateway/server/src/peer-rpc/routes.ts))
  - [x] Reject invalid signatures
  - [-] Reject updates with an older card timestamp (the request time window and replay guard cover replay)
  - [x] Reject unknown public keys
  - [x] Save the new endpoints in the trust store
- [x] Retry failed notifications with backoff
  - [x] Know which card each friend confirmed: store a digest of the card on the friend, so any change to the card makes friends behind ([broadcast-card.ts](../../gateway/server/src/identity/broadcast-card.ts))
  - [x] Queue failed notifications for retry, with a loop that sends to each friend who is behind and due
  - [x] Use the backoff intervals
  - [x] Keep the queue across restarts
  - [x] Clear an entry on success
  - [x] Clear entries when a peer is removed
  - [x] Try again within a minute when a friend who is behind calls the public door or sends their card ([inbound.ts](../../gateway/server/src/proxy/inbound.ts), [peer-rpc/routes.ts](../../gateway/server/src/peer-rpc/routes.ts))
  - [x] Show "Has your latest card" or "Not yet. Next try at …" for each friend, with a Send now button ([Peers.tsx](../../gateway/client/src/pages/Peers.tsx))
- [ ] Store peer updates for gossip
  - [ ] Store updates from peers that allow sharing
  - [ ] Keep only the latest update per peer
  - [ ] Keep the signature
  - [ ] Remove expired updates
- [ ] Answer gossip queries
  - [ ] Return a stored update when one exists and sharing is allowed
  - [ ] Return 404 when no update exists
  - [ ] Return 404 when the peer does not allow sharing
  - [ ] Answer only authenticated trusted peers
- [ ] Ask mutual peers for a lost peer's address
  - [ ] Start a query when a known peer can not be reached
  - [ ] Ask the peers that might know
  - [ ] Check the signature against the known public key
  - [ ] Reject old updates
  - [ ] Save the new endpoints on success
- [ ] Let each person set how far they can be found
  - [ ] Add a setting to the contact card: friends only, ask through a friend, or open to friends of friends
  - [ ] Start a new node at "ask through a friend"
  - [ ] Show the three choices on the Settings page, in plain words
  - [ ] Answer a friend's question about a peer only as that peer's setting allows: nothing, "I can introduce you", or the card
  - [ ] Pass a friend request and a note through a friend when the setting is "ask through a friend"
- [ ] Later: let the owner decline to share one peer through their node
  - [ ] Show a sharing toggle in peer settings
  - [ ] Explain what sharing controls
  - [ ] Turn sharing on by default
  - [ ] Stop gossip sharing when the toggle is off
- [ ] Notify peers by hand when automatic updates fail
  - [ ] Offer "Notify by email" for peers with an email address
  - [ ] Provide a clear email template
  - [ ] Let the owner mark a peer as notified by hand
