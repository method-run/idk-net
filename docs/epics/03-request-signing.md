# Epic 3: Request Signing & Verification

**Phase:** 1 - Core Primitives
**Estimated Complexity:** Medium

---

## Services

**Implements:**
- `@idk-net/crypto` - Shared cryptography library

**Public APIs Created:**
- `@idk-net/crypto.signRequest(method, path, body, privateKey)` - Sign an outbound request
- `@idk-net/crypto.verifySignature(request, publicKey)` - Verify an inbound request signature
- `@idk-net/crypto.hashBody(body)` - Compute canonical body hash

**Depends On:**
- `identity-service.getIdentity()` - To retrieve private key for signing

---

## Description

Implement the cryptographic request signing that authenticates peer-to-peer communication. This is the core security mechanism - every request between nodes is signed by the sender's private key and verified by the receiver.

---

## Demo

"I can sign a request on one process and verify the signature on another. Invalid or tampered signatures are rejected."

---

## Stories

### 3.1 Define Signature Format

**As a** system architect
**I want** a well-defined signature format
**So that** all nodes sign and verify consistently

**Tasks:**
- Define the canonical string format for signing:
  ```
  <timestamp>:<method>:<path>:<body-hash>
  ```
- Document how body hash is computed (SHA-256, hex encoding)
- Document timestamp format (Unix epoch seconds)
- Define header format: `X-IDK-Signature: <timestamp>:<signature>`

**Acceptance Criteria:**
- [ ] Format is documented and unambiguous
- [ ] Empty body produces consistent hash (hash of empty string)
- [ ] Examples provided for common cases (GET, POST with body)

**Example:**
```
Timestamp: 1704067200
Method: POST
Path: /guestbook/entries
Body: {"message":"Hello"}
Body Hash: SHA256(body) = "a1b2c3..."

Sign string: "1704067200:POST:/guestbook/entries:a1b2c3..."
Signature: Ed25519 sign with private key
Header: X-IDK-Signature: 1704067200:abc123signature...
```

---

### 3.2 Request Signing Function

**As a** node making outbound requests
**I want** to sign my requests
**So that** the receiving node can verify I am who I claim

**Tasks:**
- Implement `signRequest(request, privateKey)` function
- Accept: method, path, body, timestamp
- Return signature as base64 string
- Create helper to add headers to fetch/axios request

**Acceptance Criteria:**
- [ ] Function produces valid Ed25519 signatures
- [ ] Same inputs produce same signature (deterministic)
- [ ] Works for GET (no body), POST (with body)
- [ ] Timestamp defaults to current time if not provided

```typescript
interface SignedRequest {
  headers: {
    'X-IDK-Signature': string;
    'X-IDK-PublicKey': string;
  };
}

function signRequest(
  method: string,
  path: string,
  body: string | null,
  privateKey: Uint8Array,
  publicKey: string,
  timestamp?: number
): SignedRequest;
```

---

### 3.3 Signature Verification Function

**As a** node receiving requests
**I want** to verify request signatures
**So that** I can trust the sender's identity

**Tasks:**
- Implement `verifySignature(request, publicKey)` function
- Extract signature and timestamp from headers
- Recompute the signed string from request
- Verify Ed25519 signature against public key

**Acceptance Criteria:**
- [ ] Valid signatures return `true`
- [ ] Invalid signatures return `false` (don't throw)
- [ ] Tampered body causes verification failure
- [ ] Tampered path causes verification failure
- [ ] Wrong public key causes verification failure

---

### 3.4 Timestamp Validation (Replay Prevention)

**As a** node receiving requests
**I want** to reject stale signatures
**So that** captured requests can't be replayed

**Tasks:**
- Add timestamp validation to verification
- Configure acceptable time window (default: 5 minutes)
- Reject requests outside window
- Handle clock skew gracefully

**Acceptance Criteria:**
- [ ] Requests within time window are accepted
- [ ] Requests older than window are rejected
- [ ] Requests from the future (> 1 minute ahead) are rejected
- [ ] Time window is configurable via env var

---

### 3.5 Fastify Request Verification Plugin

**As a** developer
**I want** a Fastify plugin for signature verification
**So that** I can easily protect endpoints

**Tasks:**
- Create Fastify plugin that extracts and verifies signatures
- Add request decorator with verified identity info
- Make verification optional per-route (for public endpoints)
- Return 401 for missing/invalid signatures

**Acceptance Criteria:**
- [ ] Plugin can be registered on Fastify app
- [ ] Protected routes get `request.peer` with verified identity
- [ ] Unprotected routes skip verification
- [ ] Clear error messages for different failure modes:
  - Missing signature header
  - Invalid signature format
  - Signature verification failed
  - Timestamp expired

```typescript
// Route handler after verification
fastify.post('/guestbook', async (request) => {
  const peer = request.peer; // { publicKey, timestamp }
  // peer is guaranteed to be verified
});
```

---

### 3.6 HTTP Client with Automatic Signing

**As a** node making requests to peers
**I want** an HTTP client that automatically signs requests
**So that** I don't have to manually add signatures everywhere

**Tasks:**
- Create wrapper around fetch/axios that signs requests
- Accept identity (public + private key) on construction
- Automatically add signature headers to all requests
- Handle JSON body serialization consistently

**Acceptance Criteria:**
- [ ] Client automatically signs all requests
- [ ] JSON bodies are serialized consistently (deterministic)
- [ ] Client works with GET, POST, PUT, DELETE
- [ ] Can be used in tests with test identities

```typescript
const client = createSignedClient(identity);
await client.post('http://peer:8080/guestbook', { message: 'Hello' });
// Request automatically includes X-IDK-Signature and X-IDK-PublicKey
```

---

## Technical Notes

### Canonical JSON for Body Hash

To ensure consistent body hashes, serialize JSON canonically:
- Sort object keys alphabetically
- No whitespace
- Use `JSON.stringify()` with sorted keys or a canonical JSON library

```typescript
function canonicalJson(obj: unknown): string {
  return JSON.stringify(obj, Object.keys(obj).sort());
}
```

### Security Considerations

1. **Constant-time comparison** - Use crypto library's secure compare for signatures
2. **Don't log private keys** - Mask or exclude from logs
3. **Timing attacks** - Signature verification should be constant-time (Ed25519 is by default)
4. **Header injection** - Validate header format strictly

### Testing Strategy

Create test helpers:
- `createTestIdentity()` - generates identity for tests
- `signTestRequest()` - creates signed request
- `createExpiredSignature()` - for replay attack tests
- `createTamperedSignature()` - for integrity tests

---

## Open Questions

1. **Body hash for non-JSON?** - MVP only handles JSON; document this limitation
2. **Query parameters in signature?** - Recommend yes, include full path with query
3. **Case sensitivity of method?** - Uppercase always (GET, POST, etc.)
4. **Request ID for idempotency?** - Out of MVP scope, but could add later
