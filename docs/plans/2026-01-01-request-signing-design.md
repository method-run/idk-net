# Epic 3: Request Signing & Verification - Design

**Date:** 2026-01-01
**Epic:** 3 - Request Signing & Verification
**Status:** Approved

---

## Overview

This document describes the request signing system that authenticates peer-to-peer communication in IDK-Net. Every request between nodes is signed by the sender's private key and verified by the receiver.

---

## Why Request Signing?

| Component | Purpose |
|-----------|---------|
| **Signature** | Proves the sender owns the private key matching their claimed public key. Prevents impersonation. |
| **Timestamp** | Replay attack prevention. Captured requests can't be reused after the time window expires. |
| **Body hash** | Integrity protection. Ensures the body wasn't modified in transit. Fixed-length regardless of body size. |
| **Method + Path** | Prevents request reuse across endpoints. A signed POST to `/guestbook` can't be replayed as DELETE. |

---

## Signature Format

### Canonical String

The string that gets signed:

```
<timestamp>:<method>:<path>:<body-hash>
```

- **timestamp**: Unix epoch seconds (integer)
- **method**: HTTP method, uppercase (GET, POST, PUT, DELETE)
- **path**: Full path including query string (`/guestbook/entries?limit=10`)
- **body-hash**: SHA-256 hex hash of body, or hash of empty string for no body

### HTTP Headers

Signed requests include two headers:

```
X-IDK-Signature: <timestamp>:<base64-signature>
X-IDK-PublicKey: ed25519:<base64-public-key>
```

### Example

```
Timestamp: 1704067200
Method: POST
Path: /guestbook/entries
Body: {"message":"Hello"}
Body Hash: SHA256(body) = "a1b2c3d4..."

Canonical string: "1704067200:POST:/guestbook/entries:a1b2c3d4..."
Signature: Ed25519 sign with private key → "xyz789..."

Headers:
  X-IDK-Signature: 1704067200:xyz789...
  X-IDK-PublicKey: ed25519:abc123...
```

---

## File Structure

```
src/crypto/
├── README.md              # Threat model and design rationale
├── index.ts               # Module exports
├── hash.ts                # SHA-256 body hashing
├── signing.ts             # signRequest(), createSignaturePayload()
├── verification.ts        # verifySignature(), validateTimestamp()
├── fastify-plugin.ts      # Fastify request verification plugin
├── client.ts              # HTTP client with automatic signing
├── test-helpers.ts        # Test utilities
├── hash.test.ts
├── signing.test.ts
├── verification.test.ts
├── fastify-plugin.test.ts
└── client.test.ts
```

---

## Core Functions

### hash.ts

```typescript
/**
 * Hash request body for signature inclusion.
 *
 * WHY: Including body hash in signature ensures integrity -
 * a modified body invalidates the signature. Using hash instead
 * of raw body keeps signed string fixed-length and avoids
 * canonicalization issues with JSON whitespace.
 */
export function hashBody(body: string | null): string;
```

### signing.ts

```typescript
export interface SignedHeaders {
  'X-IDK-Signature': string;
  'X-IDK-PublicKey': string;
}

/**
 * Sign an outbound HTTP request.
 *
 * WHY: Proves to the receiver that we control the private key
 * matching our public key. The receiver can verify without
 * needing our private key.
 */
export function signRequest(
  method: string,
  path: string,
  body: string | null,
  privateKey: Uint8Array,
  publicKey: string,
  timestamp?: number
): Promise<SignedHeaders>;

/**
 * Create the canonical string that gets signed.
 * Exported for testing and debugging.
 */
export function createSignaturePayload(
  timestamp: number,
  method: string,
  path: string,
  bodyHash: string
): string;
```

### verification.ts

```typescript
export interface VerificationResult {
  valid: boolean;
  timestamp?: number;
  reason?: 'missing_header' | 'invalid_format' | 'signature_invalid' |
           'timestamp_expired' | 'timestamp_future' | 'unknown_key_format';
}

/**
 * Verify an inbound request signature.
 *
 * WHY: Ensures the request came from someone who controls
 * the claimed private key, and hasn't been tampered with.
 */
export function verifySignature(
  method: string,
  path: string,
  body: string | null,
  signatureHeader: string,
  publicKey: string
): Promise<VerificationResult>;

export interface TimestampValidation {
  valid: boolean;
  reason?: 'expired' | 'future' | 'invalid_format';
}

/**
 * Validate signature timestamp is within acceptable window.
 *
 * WHY: Prevents replay attacks. A captured request can't be
 * reused after the time window expires. Future timestamps
 * are also rejected to prevent pre-signing attacks.
 */
export function validateTimestamp(
  timestamp: number,
  windowSeconds?: number
): TimestampValidation;
```

---

## Fastify Plugin

### Registration

```typescript
import { signatureVerificationPlugin } from '@/crypto';

const app = fastify();
app.register(signatureVerificationPlugin, {
  timeWindowSeconds: 300, // optional, default 5 minutes
});
```

### Request Decoration

After verification, `request.peer` contains:

```typescript
interface VerifiedPeer {
  publicKey: string;  // "ed25519:..."
  timestamp: number;  // Unix epoch when request was signed
}
```

### Skipping Verification

Some routes don't need verification (health checks, public endpoints):

```typescript
app.get('/health', {
  config: { skipSignatureVerification: true }
}, handler);
```

### Error Responses

| Condition | Status | Response |
|-----------|--------|----------|
| Missing X-IDK-Signature | 401 | `{ error: "missing_signature" }` |
| Missing X-IDK-PublicKey | 401 | `{ error: "missing_public_key" }` |
| Invalid header format | 401 | `{ error: "invalid_signature_format" }` |
| Signature doesn't verify | 401 | `{ error: "signature_invalid" }` |
| Timestamp too old | 401 | `{ error: "signature_expired" }` |
| Timestamp in future | 401 | `{ error: "signature_future" }` |

---

## HTTP Client

### Usage

```typescript
import { createSignedClient } from '@/crypto';

const client = createSignedClient({
  privateKey: myPrivateKey,
  publicKey: 'ed25519:abc123...',
});

// All requests automatically signed
await client.post('http://peer:3000/guestbook', { message: 'Hello' });
await client.get('http://peer:3000/guestbook/entries');
```

### Deterministic JSON

Bodies are serialized with sorted keys to ensure consistent hashing:

```typescript
// Both produce same hash
client.post(url, { b: 1, a: 2 });
client.post(url, { a: 2, b: 1 });
```

---

## Configuration

| Env Var | Default | Description |
|---------|---------|-------------|
| `SIGNATURE_TIME_WINDOW_SECONDS` | 300 | Seconds before signature expires |

---

## Test Helpers

```typescript
import {
  createTestIdentity,
  createExpiredSignature,
  createTamperedSignature
} from '@/crypto/test-helpers';

// Generate throwaway identity
const { privateKey, publicKey } = await createTestIdentity();

// Test replay attack rejection
const expired = createExpiredSignature(method, path, body, privateKey, publicKey);

// Test integrity check
const tampered = createTamperedSignature(method, path, body, privateKey, publicKey);
```

---

## Security Considerations

1. **Constant-time comparison**: Ed25519 verification is constant-time by default
2. **No private key logging**: Never log or expose private keys
3. **Header injection**: Validate header format strictly before parsing
4. **Clock skew**: 60-second future allowance handles minor drift

---

## Open Questions (Resolved)

| Question | Decision |
|----------|----------|
| Body hash for non-JSON? | MVP only handles JSON; document limitation |
| Query params in signature? | Yes, include full path with query |
| Case sensitivity of method? | Uppercase always (GET, POST, etc.) |
| Request ID for idempotency? | Out of MVP scope |

---

## References

- Epic spec: `docs/epics/03-request-signing.md`
- Ed25519 library: `@noble/ed25519`
- Existing crypto patterns: `src/identity/crypto.ts`
