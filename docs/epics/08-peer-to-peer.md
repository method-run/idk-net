# Epic 8: Peer-to-Peer Requests

**Phase:** 4 - Multi-Node Communication
**Estimated Complexity:** High

---

## Services

**Implements:**
- `@idk-net/peer-client` - HTTP client for signed peer-to-peer requests

**Public APIs Created:**
- `PeerClient.get(path)` - Make signed GET request to peer
- `PeerClient.post(path, body)` - Make signed POST request to peer
- `POST /peers/exchange` - Bidirectional contact card exchange endpoint

**Depends On:**
- `@idk-net/crypto.signRequest()` - To sign outbound requests
- `identity-service.getIdentity()` - To get signing keys
- `identity-service.getPeerByPublicKey()` - To get peer endpoints
- `identity-service.addPeer()` - To store new peers from exchange
- `auth-gateway` - Remote peers validate via their gateways
- `guestbook` - For end-to-end demo (writing to peer's guestbook)

---

## Description

Enable two separate IDK-Net nodes to communicate with each other. This is the integration milestone where all the pieces come together - identity, signing, trust, gateway, and services work end-to-end across network boundaries.

---

## Demo

"Alice and Bob run on separate machines. They exchange contact cards, add each other as peers, and can write in each other's guestbooks."

---

## Stories

### 8.1 Outbound Request Client

**As a** node
**I want** to make authenticated requests to peer nodes
**So that** I can interact with their services

**Tasks:**
- Create `PeerClient` class that makes signed requests
- Accept peer info (endpoints, public key)
- Try endpoints in order (fallback on failure)
- Cache successful endpoint for future requests
- Return typed responses or throw on error

**Acceptance Criteria:**
- [ ] Requests are automatically signed
- [ ] Multiple endpoints are tried on failure
- [ ] Successful endpoint is remembered
- [ ] Timeout after configurable duration
- [ ] Clear error messages for different failures

```typescript
const client = new PeerClient(myIdentity, peer);
const entries = await client.get('/guestbook/entries');
await client.post('/guestbook/entries', { message: 'Hello!', signature: '...' });
```

---

### 8.2 Endpoint Resolution

**As a** node making outbound requests
**I want** to resolve peer endpoints intelligently
**So that** I connect even when IPs change

**Tasks:**
- Implement endpoint resolver that handles:
  - Raw IP addresses
  - Local mDNS names (`.local`)
  - Hostnames (future: DuckDNS)
- Detect local vs remote context
- Prefer local endpoints when on same network

**Acceptance Criteria:**
- [ ] IP addresses resolve directly
- [ ] `.local` addresses resolve via mDNS
- [ ] Connection timeout is reasonable (10s)
- [ ] Unreachable endpoints marked as failed

---

### 8.3 Connection Health Tracking

**As a** node
**I want** to track connection health with peers
**So that** I know who is reachable

**Tasks:**
- Store last successful connection time per peer
- Store which endpoint worked
- Update trust store with `last_seen`
- Show connection status in UI

**Acceptance Criteria:**
- [ ] `last_seen` updated on successful request
- [ ] Working endpoint cached in trust store
- [ ] UI shows "last seen X minutes ago"
- [ ] Stale peers (not seen in days) flagged

---

### 8.4 Bidirectional Contact Exchange API

**As a** node owner
**I want** to exchange contact cards with another node
**So that** we can establish mutual trust

**Tasks:**
- Create `POST /peers/exchange` endpoint
- Accept incoming contact card
- Optionally return own contact card
- Create pending peer record
- Notify owner of pending request

**Acceptance Criteria:**
- [ ] Endpoint accepts valid contact card
- [ ] Creates pending peer record
- [ ] Returns own contact card in response
- [ ] Duplicate submissions handled gracefully
- [ ] Invalid contact cards rejected

**Request:**
```json
{
  "contact_card": {
    "version": 1,
    "nickname": "bob.home",
    "public_key": "ed25519:XYZ...",
    "endpoints": ["192.168.1.100:8080"]
  }
}
```

**Response:**
```json
{
  "status": "pending",
  "my_contact_card": {
    "version": 1,
    "nickname": "alice.home",
    "public_key": "ed25519:ABC...",
    "endpoints": ["192.168.1.50:8080"]
  }
}
```

---

### 8.5 Peer Request Initiation from UI

**As a** node owner
**I want** to initiate contact exchange from the UI
**So that** I can add peers I've met in person

**Tasks:**
- Add "Send Contact Request" button on add peer flow
- After adding peer, offer to send exchange request
- Show request status (sent, accepted, failed)
- Handle case where peer is unreachable

**Acceptance Criteria:**
- [ ] Can paste contact card and send request
- [ ] Request includes my contact card
- [ ] Success shows as pending on both sides
- [ ] Failure shows error with reason
- [ ] Can retry failed requests

---

### 8.6 End-to-End Guestbook Flow

**As a** node owner
**I want** to write in my peer's guestbook
**So that** the whole system works

**Tasks:**
- Wire up "Write to Guestbook" in UI
- Use PeerClient to send signed message
- Handle success (show confirmation)
- Handle failure (show error, offer retry)
- Refresh local guestbook to show outgoing messages (optional)

**Acceptance Criteria:**
- [ ] Message input and send button work
- [ ] Message is signed with my key
- [ ] Request goes through peer's gateway
- [ ] Entry appears in peer's guestbook
- [ ] My UI shows success confirmation

---

### 8.7 Two-Process Local Testing Setup

**As a** developer
**I want** to run two nodes locally
**So that** I can test peer-to-peer without multiple machines

**Tasks:**
- Create docker-compose configuration for two nodes
- Each node gets separate database, ports, identity
- Script to initialize both with test identities
- Script to exchange contact cards between them

**Acceptance Criteria:**
- [ ] `docker compose -f docker-compose.two-nodes.yml up` starts both
- [ ] Node A runs on port 8080, Node B on 8081
- [ ] Separate databases for each node
- [ ] Can manually test exchange flow
- [ ] Integration tests can use this setup

---

### 8.8 Integration Test Suite

**As a** developer
**I want** automated integration tests
**So that** I can verify end-to-end flow works

**Tasks:**
- Create test harness that spins up two nodes
- Test contact exchange flow
- Test guestbook write flow
- Test rejection scenarios (unknown peer, untrusted, etc.)
- Run in CI

**Acceptance Criteria:**
- [ ] Tests run without manual setup
- [ ] Cover happy path: exchange → trust → guestbook
- [ ] Cover error path: unsigned, unknown peer, forbidden
- [ ] Tests clean up after themselves
- [ ] Can run locally and in CI

---

## Technical Notes

### Network Modes

For development and testing:

1. **Same-process mocks** - Unit tests, no network
2. **Two processes, localhost** - Integration tests, loopback
3. **Two containers, Docker network** - Closer to production
4. **Two machines, LAN** - Real mDNS testing
5. **Two machines, WAN** - Real public IP testing

Epic 8 focuses on modes 2-3. Modes 4-5 are Epic 9.

### Connection Retry Strategy

```
Attempt 1: Primary endpoint, 10s timeout
Attempt 2: Secondary endpoint (if available), 10s timeout
Attempt 3: Primary endpoint again, 15s timeout
Give up: Return connection error
```

### Error Categories

| Code | Meaning | User Action |
|------|---------|-------------|
| `PEER_UNREACHABLE` | No endpoint worked | Check if peer is online |
| `SIGNATURE_REJECTED` | Peer rejected our signature | Verify identity correct |
| `NOT_TRUSTED` | Peer hasn't accepted us | Ask peer to accept |
| `SERVICE_FORBIDDEN` | No access to service | Ask peer for permission |

---

## Open Questions

1. **Symmetric trust required?** - MVP: no. Bob can write in Alice's guestbook without Alice being in Bob's trust store. Alice needs Bob in her trust store.
2. **Offline message queue?** - Out of MVP scope. Message fails if peer unreachable.
3. **Connection pooling?** - Not needed for MVP request patterns.
