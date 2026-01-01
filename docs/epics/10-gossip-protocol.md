# Epic 10: Gossip Protocol

**Phase:** 4 - Multi-Node Communication
**Estimated Complexity:** Medium

---

## Services

**Implements:**
- `identity-service` - Gossip protocol features (extends Epic 4)

**Public APIs Created:**
- `POST /peer-updates` - Receive IP update from peer
- `GET /peer-updates/:publicKey` - Query for peer's latest update (gossip)
- `identity-service.broadcastIpUpdate()` - Push update to all trusted peers
- `identity-service.queryPeerUpdate(publicKey)` - Query mutual friends for peer update

**Depends On:**
- `@idk-net/crypto.signRequest()` - To sign update messages
- `@idk-net/peer-client` - To send updates to peers and query for updates
- `identity-service.listPeers()` - To get list of peers to notify
- `identity-service.getPeerByPublicKey()` - To update peer endpoints
- `identity-service.updatePeer()` - To store new endpoints
- `network-service.onIpChange()` - To trigger update broadcast

---

## Description

Implement the gossip protocol that propagates IP address updates through the peer network. When a node's IP changes, it notifies known peers directly. For peers that were offline, the gossip protocol allows them to query mutual friends for updates.

---

## Demo

"Alice's IP changes. Bob receives the update immediately. Carol was offline but learns Alice's new IP by querying Bob when she comes online."

---

## Stories

### 10.1 IP Update Message Format

**As a** system architect
**I want** a well-defined IP update message format
**So that** nodes can communicate changes reliably

**Tasks:**
- Define IP update message schema
- Include: public key, new endpoints, timestamp, signature
- Version the format for future compatibility
- Document in API spec

**Acceptance Criteria:**
- [ ] Format is documented
- [ ] All required fields defined
- [ ] Signature covers all mutable fields
- [ ] Timestamp prevents replay

**Message Format:**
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

---

### 10.2 Create and Sign IP Update

**As a** node whose IP changed
**I want** to create a signed update message
**So that** peers can verify the update is authentic

**Tasks:**
- Create function to generate IP update message
- Sign with node's private key
- Store locally (own latest update)
- Trigger on IP change detection (from Epic 9)

**Acceptance Criteria:**
- [ ] Message includes all required fields
- [ ] Signature is valid and verifiable
- [ ] Stored for later retrieval
- [ ] Old updates replaced by new

---

### 10.3 Direct Push to Online Peers

**As a** node whose IP changed
**I want** to notify all trusted peers immediately
**So that** they can update their records

**Tasks:**
- Implement push notification to all trusted peers
- Send to each peer's known endpoints
- Track success/failure per peer
- Don't wait for all to complete (async)

**Acceptance Criteria:**
- [ ] Update sent to all peers with `allow_sharing: true`
- [ ] Uses PeerClient for authenticated requests
- [ ] Tracks which peers were notified successfully
- [ ] Continues even if some fail

---

### 10.4 Receive and Process IP Update

**As a** node receiving an IP update
**I want** to validate and store the update
**So that** I have current endpoint info for the peer

**Tasks:**
- Create `POST /peer-updates` endpoint
- Verify signature against stored public key
- Verify timestamp is newer than stored
- Update trust store with new endpoints
- Return acknowledgment

**Acceptance Criteria:**
- [ ] Valid updates accepted
- [ ] Invalid signatures rejected
- [ ] Stale updates (older timestamp) rejected
- [ ] Unknown public keys rejected
- [ ] Trust store updated with new endpoints

---

### 10.5 Retry with Exponential Backoff

**As a** node with unreachable peers
**I want** to retry failed notifications
**So that** peers eventually get the update

**Tasks:**
- Implement retry queue for failed notifications
- Use exponential backoff: 1m, 5m, 15m, 1h, 4h, 24h
- Cap at 24h (daily retry)
- Remove from queue on success or peer removal
- Persist queue across restarts

**Acceptance Criteria:**
- [ ] Failed notifications queued for retry
- [ ] Backoff intervals respected
- [ ] Queue persists across restarts
- [ ] Success clears from queue
- [ ] Peer removal clears from queue

---

### 10.6 Store Peer Updates for Gossip

**As a** node receiving updates from peers
**I want** to store them for gossip queries
**So that** other peers can discover updates through me

**Tasks:**
- Store received IP updates (if peer has `allow_sharing: true`)
- Keep only latest update per peer
- Include signature for verification
- Expire old updates (30 days?)

**Acceptance Criteria:**
- [ ] Updates from sharing-enabled peers stored
- [ ] Only latest per peer kept
- [ ] Signature preserved
- [ ] Expired updates cleaned up

---

### 10.7 Gossip Query Endpoint

**As a** node looking for a peer's new IP
**I want** to query mutual friends
**So that** I can reconnect with peers who moved

**Tasks:**
- Create `GET /peer-updates/:publicKey` endpoint
- Look up stored update for requested public key
- Return update if found and peer allows sharing
- Return 404 if not found or not shareable

**Acceptance Criteria:**
- [ ] Returns update if available and shareable
- [ ] Returns 404 if not found
- [ ] Returns 404 if peer's `allow_sharing` is false
- [ ] Requires authentication (only trusted peers can query)

**Response:**
```json
{
  "nickname": "alice.home",
  "public_key": "ed25519:ABC...",
  "endpoints": ["203.0.113.99:8080"],
  "timestamp": 1704067200,
  "signature": "ed25519:..."
}
```

---

### 10.8 Query Mutual Peers for Updates

**As a** node that can't reach a peer
**I want** to query other peers for updates
**So that** I can find the peer's new address

**Tasks:**
- When peer unreachable, query mutual friends
- Try up to 3 mutual peers
- Verify signature on received update
- Update trust store if valid and newer

**Acceptance Criteria:**
- [ ] Triggers on connection failure to known peer
- [ ] Queries peers who might know
- [ ] Validates signature against known public key
- [ ] Rejects stale updates
- [ ] Updates local endpoints on success

---

### 10.9 Sharing Consent Management

**As a** node owner
**I want** to control whether my updates can be shared
**So that** I have privacy control

**Tasks:**
- Expose `allow_sharing` in peer management UI
- Default to true (opt-out)
- Explain what sharing means
- Respect setting in gossip queries

**Acceptance Criteria:**
- [ ] Toggle in peer settings
- [ ] Clear explanation of what it controls
- [ ] Default is enabled
- [ ] Disabling prevents gossip sharing

---

### 10.10 Manual Notification Fallback

**As a** node owner
**I want** to manually notify peers when automated methods fail
**So that** I can recover from network issues

**Tasks:**
- Show list of peers not yet notified
- "Send notification" action for peers with email
- Template email with new endpoint info
- Mark peer as notified (manually)

**Acceptance Criteria:**
- [ ] UI shows unreachable peers after IP change
- [ ] "Notify via email" button for peers with email
- [ ] Email template is clear and helpful
- [ ] Can mark as "notified manually"

---

## Technical Notes

### Update Propagation Flow

```
Alice's IP Changes
       │
       ▼
┌─────────────────┐
│ Create signed   │
│ update message  │
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│ Push to all     │──── Success ──→ Peer updates store
│ online peers    │
└────────┬────────┘
         │ Failure
         ▼
┌─────────────────┐
│ Add to retry    │
│ queue (backoff) │
└────────┬────────┘
         │
         ▼ (later)
┌─────────────────┐
│ Retry until     │
│ success         │
└─────────────────┘

Meanwhile, Carol comes online:
┌─────────────────┐
│ Try to reach    │──── Failure
│ Alice           │
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│ Query mutual    │
│ friend (Bob)    │
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│ Receive Alice's │
│ signed update   │
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│ Verify and      │
│ update store    │
└─────────────────┘
```

### Privacy Considerations

- Gossip reveals social graph (who knows whom)
- Acceptable because queries are authenticated (only trusted peers)
- `allow_sharing` gives explicit control
- Consider: should gossip queries be rate-limited?

### Consistency

Updates are eventually consistent:
- No central authority
- Peers may have stale info temporarily
- Timestamps ensure newest wins
- Signatures prevent forgery

---

## Open Questions

1. **How long to keep updates?** - Suggest 30 days; old updates unlikely useful
2. **Rate limiting on gossip queries?** - Low priority; add if abused
3. **Update versioning?** - Timestamp is sufficient for MVP
4. **Mutual peer discovery?** - How to know who might have info? Query all trusted peers.
