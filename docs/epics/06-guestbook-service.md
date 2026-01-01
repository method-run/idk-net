# Epic 6: Guestbook Service

**Phase:** 2 - Gateway & Access Control
**Estimated Complexity:** Low

---

## Services

**Implements:**
- `guestbook` - Hello-world demo service

**Public APIs Created:**
- `POST /guestbook/entries` - Submit signed message (requires auth)
- `GET /guestbook/entries` - List entries (requires auth)
- `GET /guestbook/health` - Health check (public)

**Depends On:**
- `@idk-net/crypto.verifySignature()` - To verify message signatures
- `auth-gateway` - Runs behind gateway for peer authentication
- JWT validation (provided by gateway)

---

## Description

Implement the Guestbook - a simple "hello world" service that proves the entire authentication and data exchange flow works. Peers can leave signed messages in each other's guestbooks.

---

## Demo

"Bob writes a message in Alice's guestbook. Alice sees the message with Bob's verified identity. Unsigned or tampered messages are rejected."

---

## Stories

### 6.1 Guestbook Database Schema

**As a** system architect
**I want** a database schema for guestbook entries
**So that** messages are persisted

**Tasks:**
- Create migration for `guestbook_entries` table:
  ```sql
  CREATE TABLE guestbook_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    peer_nickname VARCHAR(255) NOT NULL,
    peer_public_key VARCHAR(255) NOT NULL,
    message TEXT NOT NULL,
    signature VARCHAR(512) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
  );
  CREATE INDEX idx_guestbook_created ON guestbook_entries(created_at DESC);
  ```
- Define TypeScript types

**Acceptance Criteria:**
- [ ] Migration creates table successfully
- [ ] Index supports efficient listing by date
- [ ] No foreign key to trust store (peer may be removed later)

---

### 6.2 Submit Guestbook Entry Endpoint

**As a** peer
**I want** to submit a signed message to a guestbook
**So that** I can leave a message for the owner

**Tasks:**
- Create `POST /guestbook/entries` endpoint
- Accept message and signature in body
- Verify signature matches message content
- Store entry in database
- Extract peer identity from gateway JWT

**Acceptance Criteria:**
- [ ] Valid signed message creates entry
- [ ] Invalid signature returns 400 Bad Request
- [ ] Peer identity extracted from JWT (not body)
- [ ] Returns created entry with ID
- [ ] Message can be any length (reasonable limit: 10KB)

**Request Body:**
```json
{
  "message": "Hello from Bob!",
  "signature": "ed25519:ABC123..."
}
```

**Response:**
```json
{
  "id": "uuid",
  "peer_nickname": "bob.home",
  "message": "Hello from Bob!",
  "created_at": "2025-01-01T12:00:00Z"
}
```

---

### 6.3 Message Signature Verification

**As a** guestbook service
**I want** to verify message signatures
**So that** messages can't be forged

**Tasks:**
- Define what's signed: just the message text
- Verify signature using peer's public key from JWT
- Reject if signature doesn't match
- Store signature for future verification

**Acceptance Criteria:**
- [ ] Signature covers the message text exactly
- [ ] Public key from JWT used for verification
- [ ] Tampering after signing is detected
- [ ] Stored signature allows re-verification later

**Why sign the message separately?**
The request is already signed by the gateway flow, but the message signature is stored permanently. This allows proving who wrote the message even after extracting it from the guestbook.

---

### 6.4 List Guestbook Entries Endpoint

**As a** peer or owner
**I want** to list guestbook entries
**So that** I can read messages

**Tasks:**
- Create `GET /guestbook/entries` endpoint
- Return entries sorted by date (newest first)
- Support pagination (limit, offset)
- Include peer info with each entry

**Acceptance Criteria:**
- [ ] Returns array of entries
- [ ] Default limit is 50
- [ ] Pagination via `limit` and `offset` query params
- [ ] Includes `total` count for UI

**Response:**
```json
{
  "entries": [
    {
      "id": "uuid",
      "peer_nickname": "bob.home",
      "peer_public_key": "ed25519:XYZ...",
      "message": "Hello!",
      "created_at": "2025-01-01T12:00:00Z"
    }
  ],
  "total": 42,
  "limit": 50,
  "offset": 0
}
```

---

### 6.5 Health Check Endpoint

**As an** operator
**I want** a health check endpoint
**So that** I can monitor service status

**Tasks:**
- Create `GET /guestbook/health` endpoint
- Return service status and version
- Check database connectivity
- Configure as public endpoint (no auth required)

**Acceptance Criteria:**
- [ ] Returns 200 when healthy
- [ ] Returns 503 when database unreachable
- [ ] No authentication required
- [ ] Includes service version

**Response:**
```json
{
  "status": "healthy",
  "service": "guestbook",
  "version": "1.0.0"
}
```

---

### 6.6 Guestbook Client (for Making Requests to Peers)

**As a** node owner
**I want** to write in a peer's guestbook
**So that** I can leave them messages

**Tasks:**
- Create client function `writeInPeerGuestbook(peer, message)`
- Sign the message with node's private key
- Send signed request to peer's endpoint
- Handle connection errors gracefully

**Acceptance Criteria:**
- [ ] Signs message with node's private key
- [ ] Sends to peer's known endpoint
- [ ] Tries multiple endpoints on failure
- [ ] Returns success/failure with details

```typescript
async function writeInPeerGuestbook(
  peerPublicKey: string,
  message: string
): Promise<{ success: boolean; entryId?: string; error?: string }>;
```

---

### 6.7 Guestbook Service Container Setup

**As a** developer
**I want** the guestbook service containerized
**So that** it matches production deployment

**Tasks:**
- Add guestbook service to docker-compose.yml
- Configure internal networking
- Set up database connection
- Configure gateway routing to guestbook

**Acceptance Criteria:**
- [ ] Guestbook runs as separate container
- [ ] Gateway proxies to guestbook correctly
- [ ] Database migrations run on startup
- [ ] Health check passes after boot

---

## Technical Notes

### Why Sign Messages Separately?

The request signature (Epic 3) proves the request came from a peer at a point in time. The message signature is stored and proves forever that this specific peer wrote this specific message.

Use cases:
- Exporting guestbook with verifiable authorship
- Proving message integrity if database is compromised
- Future: cross-node message forwarding with preserved signatures

### Message Format

For MVP, messages are plain text. Future considerations:
- Markdown support (render in UI)
- Maximum length enforcement
- Profanity filter (opt-in)
- Media attachments (far future)

### Integration Test Scenario

```
1. Start two nodes (Alice, Bob)
2. Alice and Bob exchange contact cards
3. Alice adds Bob to trust store, marks trusted
4. Bob writes in Alice's guestbook
5. Alice retrieves guestbook, sees Bob's message
6. Verify signature on stored message
```

---

## Open Questions

1. **Delete entries?** - Owner can delete any; peer can delete own? MVP: no delete
2. **Edit entries?** - No, messages are immutable
3. **Entry reactions?** - Out of MVP scope
4. **Notification when new entry?** - Out of MVP scope, but nice to have
