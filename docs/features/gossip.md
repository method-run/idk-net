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
◐ 29% (14/47) · 7 dropped
<!-- idk-plans:progress:end -->

Home internet addresses change. When your node's address changes, your friends must learn the new address, or they can not reach your services.

Today your node sends its new contact card to every trusted friend when its address changes. Each friend checks that the update comes from you and saves the new address.

A friend that is offline at that time misses the update. The gossip part of this feature will fix that: the friend will ask other friends for your latest signed address. This part is not built yet.

<details>
<summary>How it works</summary>

**What is built: signed contact-card broadcast.** [broadcast-card.ts](../../gateway/server/src/identity/broadcast-card.ts) sends the node's current contact card to every peer with status `trusted`, as a signed `POST /peer-rpc/contact-card-update`. Each send goes through the pinned TLS client (peer CA, or fingerprint for old cards) with an 8-second timeout per peer. The sends run in parallel. A failed send is logged and counted; there is no retry.

Triggers:

- The owner saves a new public endpoint (`PUT /identity/node-url`) or sets or clears Duck DNS ([identity/routes.ts](../../gateway/server/src/identity/routes.ts)). The broadcast runs in the background and does not block the response.
- The connectivity loop sees that the public IPv4 address differs from the address in the node URL. It rewrites the host, broadcasts, and emails the owner ([connectivity-loop.ts](../../gateway/server/src/identity/connectivity-loop.ts)). See [Network connectivity](./network-connectivity.md "network-connectivity").

The receiver ([peer-rpc/routes.ts](../../gateway/server/src/peer-rpc/routes.ts)):

1. Validates the contact card shape (400 if invalid).
2. Verifies the request signature against the card's `public_key` (401 if invalid). The signature covers method, path, timestamp, and body, so it covers every field of the card. The 300-second time window and the replay guard stop replays.
3. Looks up the peer by public key (404 if unknown). An update can not add a new peer.
4. Accepts only peers with status `trusted` or `invited` (403 otherwise).
5. Rejects a card whose `hash_domain` differs from the stored value (400).
6. Updates nickname, endpoints, TLS fingerprint, and CA certificate. The public key and hash domain never change.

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

**What is planned: retries until each friend has your latest card.** Each change to your card (a new address, a new CA, a new name) raises a card revision number. For each friend, your node stores the revision that the friend last confirmed, and when to try next. A friend confirms a card when the update gets a success reply, so the friend's side does not change. A loop runs once a minute and sends the card to each friend who is behind and due, one send per friend at a time. After a failed send, the node tries again after 1 m, 5 m, 15 m, 1 h, and 4 h, then every 24 h. When a friend who is behind calls your public door, the node tries again at once. The queue is in the database, so it survives restarts. It clears for a friend on success, or when you remove the friend. On the Friends page, each friend shows "has your latest card" or "not yet, next try at …", with a **Send now** button. [Replacing the CA](../../gateway/server/src/tls/README.md "tls") uses the same queue.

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
- [ ] Retry failed notifications with backoff
  - [ ] Raise a card revision number on each change to the card, and store the revision each friend confirmed
  - [ ] Queue failed notifications for retry, with a loop that sends to each friend who is behind and due
  - [ ] Use the backoff intervals
  - [ ] Keep the queue across restarts
  - [ ] Clear an entry on success
  - [ ] Clear entries when a peer is removed
  - [ ] Try again at once when a friend who is behind calls the public door
  - [ ] Show "has your latest card" or "not yet, next try at …" for each friend, with a Send now button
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
