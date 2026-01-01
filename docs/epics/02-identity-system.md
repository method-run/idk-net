# Epic 2: Identity System

**Phase:** 1 - Core Primitives
**Estimated Complexity:** Low

---

## Services

**Implements:**
- `identity-service` - Core identity management

**Public APIs Created:**
- `identity-service.createIdentity(nickname)` - Generate and store node identity
- `identity-service.getIdentity()` - Retrieve current node identity
- `identity-service.getContactCard()` - Generate shareable contact card

**Depends On:**
- Infrastructure from Epic 1 (database, TypeScript setup)

---

## Description

Implement the cryptographic identity that makes each IDK-Net node unique. This includes generating Ed25519 key pairs, storing them securely, and creating the contact card format for sharing with peers.

---

## Demo

"I can run a command that generates a new identity and prints a contact card I could share."

---

## Stories

### 2.1 Ed25519 Key Pair Generation

**As a** node
**I want** to generate a cryptographic key pair
**So that** I have a unique, verifiable identity

**Tasks:**
- Choose Ed25519 library (`@noble/ed25519` recommended - pure JS, audited)
- Create `Identity` module with `generateKeyPair()` function
- Return public key in consistent format (`ed25519:base64...`)
- Ensure private key never logged or exposed

**Acceptance Criteria:**
- [ ] `generateKeyPair()` returns `{ publicKey, privateKey }`
- [ ] Public key is 32 bytes, encoded as base64
- [ ] Key format matches design: `ed25519:ABC123...`
- [ ] Same seed produces same key pair (deterministic for testing)

---

### 2.2 Identity Storage

**As a** node
**I want** to persist my identity across restarts
**So that** peers can always recognize me

**Tasks:**
- Create database schema for identity:
  ```sql
  CREATE TABLE node_identity (
    id SERIAL PRIMARY KEY,
    nickname VARCHAR(255) NOT NULL,
    public_key VARCHAR(255) NOT NULL UNIQUE,
    private_key_encrypted BYTEA NOT NULL,
    created_at TIMESTAMP DEFAULT NOW()
  );
  ```
- Implement `getIdentity()` - returns current identity or null
- Implement `createIdentity(nickname)` - generates and stores
- Encrypt private key at rest (derive key from server secret)

**Acceptance Criteria:**
- [ ] Identity survives server restart
- [ ] Private key is encrypted in database
- [ ] Only one identity per node (enforced by schema)
- [ ] `getIdentity()` returns null if no identity exists

---

### 2.3 Contact Card Generation

**As a** node owner
**I want** to generate a contact card
**So that** I can share my identity with peers

**Tasks:**
- Define `ContactCard` TypeScript interface matching design spec
- Implement `generateContactCard()` function
- Include: version, nickname, public_key, endpoints
- Output as JSON string (for QR encoding later)

**Acceptance Criteria:**
- [ ] Contact card matches spec format exactly
- [ ] Endpoints array populated from config
- [ ] Version field is `1`
- [ ] JSON is valid and parseable

**Contact Card Format:**
```json
{
  "version": 1,
  "nickname": "alice.home",
  "public_key": "ed25519:ABC123...",
  "endpoints": ["192.168.1.50:8080", "alice-server.local"]
}
```

---

### 2.4 Contact Card Parsing & Validation

**As a** node
**I want** to parse and validate incoming contact cards
**So that** I can safely add new peers

**Tasks:**
- Implement `parseContactCard(json: string)` function
- Validate all required fields present
- Validate public key format
- Validate version compatibility
- Return typed `ContactCard` object or throw

**Acceptance Criteria:**
- [ ] Valid contact cards parse successfully
- [ ] Missing required fields throw descriptive error
- [ ] Invalid public key format throws error
- [ ] Future version numbers handled gracefully (warn, not reject)

---

### 2.5 Identity API Endpoints

**As a** developer
**I want** API endpoints for identity operations
**So that** the UI can interact with identity system

**Tasks:**
- `GET /identity` - returns public identity info (public, no auth)
- `POST /identity` - creates identity (first-boot only, requires owner auth later)
- `GET /identity/contact-card` - returns full contact card JSON

**Acceptance Criteria:**
- [ ] `GET /identity` returns 404 if no identity, 200 with public info if exists
- [ ] `POST /identity` creates identity with provided nickname
- [ ] `POST /identity` returns 409 if identity already exists
- [ ] `GET /identity/contact-card` returns JSON suitable for QR encoding

---

## Technical Notes

### Cryptography Library

Recommend `@noble/ed25519`:
- Pure JavaScript (no native dependencies)
- Audited by security firm
- Deterministic signatures (important for testing)
- Small bundle size

```typescript
import * as ed from '@noble/ed25519';

const privateKey = ed.utils.randomPrivateKey();
const publicKey = await ed.getPublicKeyAsync(privateKey);
```

### Private Key Encryption

For MVP, use a simple approach:
- Derive encryption key from `SERVER_SECRET` env var
- Use AES-256-GCM for encryption
- Store IV alongside ciphertext

Future improvement: Hardware security module or passphrase-derived key.

### Endpoint Detection

For MVP, endpoints come from config:
- `PUBLIC_IP` env var (if set)
- `LOCAL_HOSTNAME` (default: `idk-net.local`)
- Gateway port

Later: automatic public IP detection.

---

## Open Questions

1. **Nickname validation rules?** - Suggest: alphanumeric + dots, max 64 chars
2. **Key rotation?** - Out of MVP scope, but schema should accommodate
3. **Multiple identities?** - No, one identity per node for MVP
