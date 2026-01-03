# Epic 4: Trust Store

**Phase:** 1 - Core Primitives
**Estimated Complexity:** Medium

---

## Services

**Implements:**
- `identity-service` - Trust store functionality (extends Epic 2)

**Public APIs Created:**
- `identity-service.addPeer(contactCard, options)` - Add peer from contact card
- `identity-service.getPeerByPublicKey(publicKey)` - Lookup peer by public key
- `identity-service.listPeers(filters)` - List peers with optional filters
- `identity-service.updatePeer(publicKey, updates)` - Update peer status/permissions
- `identity-service.removePeer(publicKey)` - Remove peer from trust store
- `identity-service.canAccessService(publicKey, serviceName)` - Check service permission

**Depends On:**
- `identity-service` foundation from Epic 2 (database schema patterns)

---

## Description

Implement the trust store that tracks known peers and their permissions. This is the authorization database - it answers "do I know this peer?" and "what can they access?"

---

## Demo

"I can add a peer by their contact card, see them in the trust store, and configure what services they can access."

---

## Stories

### 4.1 Trust Store Schema

**As a** system architect
**I want** a database schema for the trust store
**So that** peer data is persisted and queryable

**Tasks:**
- Create migration for `trusted_peers` table:
  ```sql
  CREATE TABLE trusted_peers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nickname VARCHAR(255) NOT NULL,
    public_key VARCHAR(255) NOT NULL UNIQUE,
    endpoints JSONB NOT NULL DEFAULT '[]',
    email VARCHAR(255),
    access_policy VARCHAR(50) NOT NULL DEFAULT 'allow_all',
    service_exceptions JSONB NOT NULL DEFAULT '[]',
    allow_sharing BOOLEAN NOT NULL DEFAULT true,
    status VARCHAR(50) NOT NULL DEFAULT 'pending',
    notes TEXT,
    added_at TIMESTAMP NOT NULL DEFAULT NOW(),
    last_seen TIMESTAMP
  );
  CREATE INDEX idx_peers_public_key ON trusted_peers(public_key);
  CREATE INDEX idx_peers_status ON trusted_peers(status);
  ```
- Define TypeScript types matching schema
- Add validation for access_policy enum values

**Acceptance Criteria:**
- [ ] Migration creates table successfully
- [ ] TypeScript types match DB schema
- [ ] Indexes exist for common queries
- [ ] `public_key` has unique constraint

---

### 4.2 Add Peer from Contact Card

**As a** node owner
**I want** to add a peer from their contact card
**So that** I can establish trust with them

**Tasks:**
- Implement `addPeer(contactCard, options?)` function
- Parse and validate contact card
- Check for duplicate public key
- Store in database with initial status

**Acceptance Criteria:**
- [ ] Valid contact card creates peer record
- [ ] Duplicate public key returns error (not creates duplicate)
- [ ] Status defaults to 'pending'
- [ ] Optional notes can be provided

```typescript
interface AddPeerOptions {
  notes?: string;
  status?: 'pending' | 'trusted';
  accessPolicy?: 'allow_all' | 'allow_specific';
}
```

---

### 4.3 Peer Lookup by Public Key

**As a** auth gateway
**I want** to look up peers by public key
**So that** I can verify if a request comes from a known peer

**Tasks:**
- Implement `getPeerByPublicKey(publicKey)` function
- Return full peer record or null
- Optimize for frequent lookups (this is called on every request)

**Acceptance Criteria:**
- [ ] Returns peer record if exists
- [ ] Returns null if not found
- [ ] Query uses index (efficient)
- [ ] Works with full `ed25519:...` format

---

### 4.4 List and Filter Peers

**As a** node owner
**I want** to list all peers with filters
**So that** I can manage my trust relationships

**Tasks:**
- Implement `listPeers(filters?)` function
- Support filtering by status (pending, trusted, blocked)
- Support pagination for large peer lists
- Return count alongside results

**Acceptance Criteria:**
- [ ] Returns all peers when no filter
- [ ] Filters by status correctly
- [ ] Pagination works (limit, offset)
- [ ] Includes total count for UI pagination

---

### 4.5 Update Peer Status and Permissions

**As a** node owner
**I want** to update a peer's status and permissions
**So that** I can accept pending requests or change access

**Tasks:**
- Implement `updatePeer(publicKey, updates)` function
- Allow updating: status, accessPolicy, serviceExceptions, notes, allowSharing
- Validate that peer exists
- Update `last_seen` on any update

**Acceptance Criteria:**
- [ ] Can change status from 'pending' to 'trusted'
- [ ] Can update access policy
- [ ] Can add/remove service exceptions
- [ ] Non-existent peer returns error
- [ ] Partial updates work (only update provided fields)

---

### 4.6 Remove Peer

**As a** node owner
**I want** to remove a peer from my trust store
**So that** they can no longer access my services

**Tasks:**
- Implement `removePeer(publicKey)` function
- Hard delete from database (not soft delete for MVP)
- Return success/failure

**Acceptance Criteria:**
- [ ] Peer is deleted from database
- [ ] Subsequent lookups return null
- [ ] Deleting non-existent peer returns success (idempotent)

---

### 4.7 Check Service Access

**As a** auth gateway
**I want** to check if a peer can access a specific service
**So that** I can enforce per-service permissions

**Tasks:**
- Implement `canAccessService(publicKey, serviceName)` function
- Handle both access policies:
  - `allow_all`: access unless service is in exceptions
  - `allow_specific`: access only if service is in exceptions
- Return boolean

**Acceptance Criteria:**
- [ ] `allow_all` with no exceptions: returns true for all services
- [ ] `allow_all` with exceptions: returns false for listed services
- [ ] `allow_specific` with no exceptions: returns false for all services
- [ ] `allow_specific` with exceptions: returns true only for listed services
- [ ] Unknown peer returns false

---

### 4.8 Trust Store API Endpoints *(Deferred to Epic 5)*

> **Note:** This story was deferred to Epic 5 (Auth Gateway). The trust store service layer (Stories 4.1-4.7) is complete; HTTP endpoints will be added when the auth gateway provides owner authentication.

**As a** developer
**I want** API endpoints for trust store operations
**So that** the UI can manage peers

**Tasks:**
- `GET /peers` - list peers (with filters)
- `POST /peers` - add peer from contact card
- `GET /peers/:publicKey` - get single peer
- `PATCH /peers/:publicKey` - update peer
- `DELETE /peers/:publicKey` - remove peer

**Acceptance Criteria:**
- [ ] All endpoints require owner auth (not peer auth)
- [ ] Public key is URL-encoded in path
- [ ] Consistent error responses for not found, validation errors
- [ ] Returns appropriate status codes (201, 200, 204, 404, etc.)

---

## Technical Notes

### Access Policy Logic

```typescript
function canAccessService(peer: Peer, serviceName: string): boolean {
  if (peer.status !== 'trusted') return false;

  const isException = peer.serviceExceptions.includes(serviceName);

  if (peer.accessPolicy === 'allow_all') {
    return !isException; // allowed unless explicitly blocked
  } else {
    return isException; // blocked unless explicitly allowed
  }
}
```

### MVP Simplification

For MVP with only Guestbook service:
- Default all peers to `allow_all` with empty exceptions
- UI shows simple "Trusted" toggle
- Permission granularity comes when more services are added

### Peer Status Flow

```
Contact Card Received
        │
        ▼
    [pending] ←──────────────┐
        │                    │
   Owner reviews             │
        │                    │
   ┌────┴────┐               │
   ▼         ▼               │
[trusted]  [blocked] ────────┘
   │         │          (can unblock)
   │         │
   ▼         ▼
 Access    Access
 granted   denied
```

---

## Open Questions

1. **Peer nickname conflicts?** - Allow duplicates; public key is the real identifier
2. **Blocked vs removed?** - MVP just removes; could add blocked status later
3. **Endpoint updates?** - When peer's IP changes, how to update? (Epic 10 covers this)
4. **Audit log?** - Out of MVP scope, but consider for future
