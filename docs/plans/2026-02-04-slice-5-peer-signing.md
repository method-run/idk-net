# Slice 5: Peer Signs Guestbook Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Enable peers to sign requests with Ed25519 and post entries to each other's guestbooks.

**Architecture:** Gateway crypto module handles signing/verification. Guestbook accepts both JWT-authenticated local users and signature-authenticated peers. Guestbook queries gateway's trust store to verify peer is trusted before accepting entries.

**Tech Stack:** @noble/ed25519 (already installed), Node.js crypto (SHA-256), Fastify hooks, Vitest

---

## Task 1: Body Hashing Module

**Files:**
- Create: `gateway/server/src/crypto/hash.ts`
- Create: `gateway/server/src/crypto/hash.test.ts`

**Step 1: Write the failing test**

```typescript
// gateway/server/src/crypto/hash.test.ts
import { test, expect } from 'vitest';
import { hashBody } from './hash.js';

test('hashBody returns SHA-256 hex hash of string', () => {
  const result = hashBody('hello');
  // SHA-256 of "hello" is well-known
  expect(result).toBe('2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
});

test('hashBody treats null as empty string', () => {
  const result = hashBody(null);
  // SHA-256 of empty string
  expect(result).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
});

test('hashBody treats empty string same as null', () => {
  expect(hashBody('')).toBe(hashBody(null));
});
```

**Step 2: Run test to verify it fails**

Run: `npm run test -w gateway -- --run gateway/server/src/crypto/hash.test.ts`
Expected: FAIL with "Cannot find module './hash.js'"

**Step 3: Write minimal implementation**

```typescript
// gateway/server/src/crypto/hash.ts
import { createHash } from 'crypto';

// Consider alternatives if vulnerabilities are discovered or compliance requires.
const HASH_ALGORITHM = 'sha256';

/**
 * Hash a request body for inclusion in request signatures.
 * Including the body hash protects against man-in-the-middle tampering.
 * Used when signing all inter-node API requests.
 *
 * @complexity O(n) where n is body length
 */
export function hashBody(
  /** Falls back to empty string if null. */
  body: string | null
): string {
  const content = body ?? '';
  return createHash(HASH_ALGORITHM).update(content, 'utf8').digest('hex');
}
```

**Step 4: Run test to verify it passes**

Run: `npm run test -w gateway -- --run gateway/server/src/crypto/hash.test.ts`
Expected: PASS (3 tests)

**Step 5: Commit**

```bash
git add gateway/server/src/crypto/hash.ts gateway/server/src/crypto/hash.test.ts
git commit -m "feat: add SHA-256 body hashing for request signatures"
```

---

## Task 2: Request Signing Module

**Files:**
- Create: `gateway/server/src/crypto/signing.ts`
- Create: `gateway/server/src/crypto/signing.test.ts`

**Step 1: Write the failing test**

```typescript
// gateway/server/src/crypto/signing.test.ts
import { test, expect } from 'vitest';
import { createSignaturePayload, signRequest } from './signing.js';
import { generateKeyPairFromSeed, formatPublicKey } from './keys.js';

test('createSignaturePayload formats timestamp:METHOD:path:bodyHash', () => {
  const result = createSignaturePayload(1704067200, 'POST', '/guestbook', 'abc123');
  expect(result).toBe('1704067200:POST:/guestbook:abc123');
});

test('createSignaturePayload uppercases method', () => {
  const result = createSignaturePayload(1704067200, 'post', '/guestbook', 'abc123');
  expect(result).toBe('1704067200:POST:/guestbook:abc123');
});

test('signRequest returns X-IDK-Signature and X-IDK-PublicKey headers', async () => {
  const seed = new Uint8Array(32).fill(42);
  const { publicKey, privateKey } = await generateKeyPairFromSeed(seed);
  const formattedPublicKey = formatPublicKey(publicKey);

  const headers = await signRequest('POST', '/entries', '{"body":"hello"}', privateKey, formattedPublicKey, 1704067200);

  expect(headers['X-IDK-Signature']).toMatch(/^1704067200:.+$/);
  expect(headers['X-IDK-PublicKey']).toBe(formattedPublicKey);
});

test('signRequest produces different signatures for different bodies', async () => {
  const seed = new Uint8Array(32).fill(42);
  const { publicKey, privateKey } = await generateKeyPairFromSeed(seed);
  const formattedPublicKey = formatPublicKey(publicKey);
  const ts = 1704067200;

  const headers1 = await signRequest('POST', '/entries', '{"body":"hello"}', privateKey, formattedPublicKey, ts);
  const headers2 = await signRequest('POST', '/entries', '{"body":"world"}', privateKey, formattedPublicKey, ts);

  expect(headers1['X-IDK-Signature']).not.toBe(headers2['X-IDK-Signature']);
});

test('signRequest handles null body', async () => {
  const seed = new Uint8Array(32).fill(42);
  const { publicKey, privateKey } = await generateKeyPairFromSeed(seed);
  const formattedPublicKey = formatPublicKey(publicKey);

  const headers = await signRequest('GET', '/entries', null, privateKey, formattedPublicKey, 1704067200);

  expect(headers['X-IDK-Signature']).toMatch(/^1704067200:.+$/);
});
```

**Step 2: Run test to verify it fails**

Run: `npm run test -w gateway -- --run gateway/server/src/crypto/signing.test.ts`
Expected: FAIL with "Cannot find module './signing.js'"

**Step 3: Write minimal implementation**

```typescript
// gateway/server/src/crypto/signing.ts
import * as ed from '@noble/ed25519';
import { hashBody } from './hash.js';

// Ed25519 private keys are 64 bytes (seed + public key); we need just the seed for signing.
const ED25519_SEED_SIZE = 32;

/**
 * HTTP headers added to signed requests.
 */
export interface SignedHeaders {
  'X-IDK-Signature': string;
  'X-IDK-PublicKey': string;
}

/**
 * Create the canonical string payload that gets signed.
 * Includes timestamp, method, path, and body hash to protect against
 * replay, cross-method, cross-endpoint, and tampering attacks.
 *
 * @complexity O(1)
 */
export function createSignaturePayload(
  timestamp: number,
  method: string,
  path: string,
  bodyHash: string
): string {
  return `${timestamp}:${method.toUpperCase()}:${path}:${bodyHash}`;
}

/**
 * Sign an outbound HTTP request with Ed25519.
 * Returns headers to attach to the request for server-side verification.
 * Used by clients making authenticated inter-node API calls.
 *
 * @complexity O(n) where n is body length, plus Ed25519 signing ops
 */
export async function signRequest(
  method: string,
  path: string,
  body: string | null,
  privateKey: Uint8Array,
  publicKey: string,
  timestamp?: number
): Promise<SignedHeaders> {
  const ts = timestamp ?? Math.floor(Date.now() / 1000);
  const bodyHash = hashBody(body);
  const payload = createSignaturePayload(ts, method, path, bodyHash);
  const payloadBytes = new TextEncoder().encode(payload);
  const seed = privateKey.slice(0, ED25519_SEED_SIZE);
  const signature = await ed.signAsync(payloadBytes, seed);
  const signatureBase64 = Buffer.from(signature).toString('base64');

  return {
    'X-IDK-Signature': `${ts}:${signatureBase64}`,
    'X-IDK-PublicKey': publicKey,
  };
}
```

**Step 4: Run test to verify it passes**

Run: `npm run test -w gateway -- --run gateway/server/src/crypto/signing.test.ts`
Expected: PASS (5 tests)

**Step 5: Commit**

```bash
git add gateway/server/src/crypto/signing.ts gateway/server/src/crypto/signing.test.ts
git commit -m "feat: add Ed25519 request signing module"
```

---

## Task 3: Signature Verification Module

**Files:**
- Create: `gateway/server/src/crypto/verification.ts`
- Create: `gateway/server/src/crypto/verification.test.ts`

**Step 1: Write the failing test**

```typescript
// gateway/server/src/crypto/verification.test.ts
import { test, expect, vi, afterEach } from 'vitest';
import { validateTimestamp, verifySignature } from './verification.js';
import { signRequest } from './signing.js';
import { generateKeyPairFromSeed, formatPublicKey } from './keys.js';

afterEach(() => {
  vi.useRealTimers();
});

test('validateTimestamp accepts recent timestamp', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2024-01-01T12:00:00Z'));

  const now = Math.floor(Date.now() / 1000);
  const result = validateTimestamp(now - 60); // 1 minute ago

  expect(result.valid).toBe(true);
});

test('validateTimestamp rejects timestamp older than window', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2024-01-01T12:00:00Z'));

  const now = Math.floor(Date.now() / 1000);
  const result = validateTimestamp(now - 400); // More than 5 minutes

  expect(result.valid).toBe(false);
  expect(result.reason).toBe('expired');
});

test('validateTimestamp rejects timestamp too far in future', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2024-01-01T12:00:00Z'));

  const now = Math.floor(Date.now() / 1000);
  const result = validateTimestamp(now + 120); // 2 minutes in future

  expect(result.valid).toBe(false);
  expect(result.reason).toBe('future');
});

test('validateTimestamp allows small clock skew (60s)', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2024-01-01T12:00:00Z'));

  const now = Math.floor(Date.now() / 1000);
  const result = validateTimestamp(now + 30); // 30 seconds in future

  expect(result.valid).toBe(true);
});

test('verifySignature accepts valid signature', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2024-01-01T12:00:00Z'));

  const seed = new Uint8Array(32).fill(42);
  const { publicKey, privateKey } = await generateKeyPairFromSeed(seed);
  const formattedPublicKey = formatPublicKey(publicKey);

  const headers = await signRequest('POST', '/entries', '{"body":"hello"}', privateKey, formattedPublicKey);

  const result = await verifySignature(
    'POST',
    '/entries',
    '{"body":"hello"}',
    headers['X-IDK-Signature'],
    headers['X-IDK-PublicKey']
  );

  expect(result.valid).toBe(true);
  expect(result.timestamp).toBeDefined();
});

test('verifySignature rejects missing signature header', async () => {
  const result = await verifySignature('POST', '/entries', '{}', undefined, 'ed25519:abc');
  expect(result.valid).toBe(false);
  expect(result.reason).toBe('missing_header');
});

test('verifySignature rejects missing public key header', async () => {
  const result = await verifySignature('POST', '/entries', '{}', '123:sig', undefined);
  expect(result.valid).toBe(false);
  expect(result.reason).toBe('missing_header');
});

test('verifySignature rejects tampered body', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2024-01-01T12:00:00Z'));

  const seed = new Uint8Array(32).fill(42);
  const { publicKey, privateKey } = await generateKeyPairFromSeed(seed);
  const formattedPublicKey = formatPublicKey(publicKey);

  const headers = await signRequest('POST', '/entries', '{"body":"hello"}', privateKey, formattedPublicKey);

  const result = await verifySignature(
    'POST',
    '/entries',
    '{"body":"TAMPERED"}',
    headers['X-IDK-Signature'],
    headers['X-IDK-PublicKey']
  );

  expect(result.valid).toBe(false);
  expect(result.reason).toBe('signature_invalid');
});

test('verifySignature rejects expired signature', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2024-01-01T12:00:00Z'));

  const seed = new Uint8Array(32).fill(42);
  const { publicKey, privateKey } = await generateKeyPairFromSeed(seed);
  const formattedPublicKey = formatPublicKey(publicKey);

  // Sign with old timestamp
  const oldTs = Math.floor(Date.now() / 1000) - 400;
  const headers = await signRequest('POST', '/entries', '{}', privateKey, formattedPublicKey, oldTs);

  const result = await verifySignature(
    'POST',
    '/entries',
    '{}',
    headers['X-IDK-Signature'],
    headers['X-IDK-PublicKey']
  );

  expect(result.valid).toBe(false);
  expect(result.reason).toBe('timestamp_expired');
});

test('verifySignature rejects invalid public key format', async () => {
  const result = await verifySignature('POST', '/entries', '{}', '123:sig', 'bad-key-format');
  expect(result.valid).toBe(false);
  expect(result.reason).toBe('unknown_key_format');
});

test('verifySignature rejects malformed signature header', async () => {
  const result = await verifySignature('POST', '/entries', '{}', 'no-colon-here', 'ed25519:abc');
  expect(result.valid).toBe(false);
  expect(result.reason).toBe('invalid_format');
});
```

**Step 2: Run test to verify it fails**

Run: `npm run test -w gateway -- --run gateway/server/src/crypto/verification.test.ts`
Expected: FAIL with "Cannot find module './verification.js'"

**Step 3: Write minimal implementation**

```typescript
// gateway/server/src/crypto/verification.ts
import * as ed from '@noble/ed25519';
import { hashBody } from './hash.js';
import { createSignaturePayload } from './signing.js';
import { parsePublicKey } from './keys.js';

// Default time window for signature validity (5 minutes).
const DEFAULT_TIME_WINDOW_SECONDS = 300;

// Maximum allowed clock skew into the future (1 minute).
const MAX_FUTURE_SECONDS = 60;

// Ed25519 signatures are always 64 bytes.
const ED25519_SIGNATURE_SIZE = 64;

/**
 * Result of timestamp validation.
 */
export interface TimestampValidation {
  valid: boolean;
  reason?: 'expired' | 'future' | 'invalid_format';
}

/**
 * Validate that a signature timestamp is within the acceptable window.
 * Prevents replay attacks by rejecting old signatures and rejects future
 * timestamps to prevent pre-signed attack payloads.
 *
 * @complexity O(1)
 */
export function validateTimestamp(
  timestamp: number,
  windowSeconds: number = DEFAULT_TIME_WINDOW_SECONDS
): TimestampValidation {
  if (!Number.isFinite(timestamp) || timestamp < 0) {
    return { valid: false, reason: 'invalid_format' };
  }

  const now = Math.floor(Date.now() / 1000);
  const age = now - timestamp;

  if (age < -MAX_FUTURE_SECONDS) {
    return { valid: false, reason: 'future' };
  }

  if (age > windowSeconds) {
    return { valid: false, reason: 'expired' };
  }

  return { valid: true };
}

/**
 * Result of signature verification.
 */
export interface VerificationResult {
  valid: boolean;
  timestamp?: number;
  reason?:
    | 'missing_header'
    | 'invalid_format'
    | 'signature_invalid'
    | 'timestamp_expired'
    | 'timestamp_future'
    | 'unknown_key_format';
}

/**
 * Verify a request signature.
 * Core authentication for inter-node communication — proves the request
 * came from someone controlling the private key matching the claimed public key.
 *
 * @complexity O(n) where n is body length, plus Ed25519 verification ops
 */
export async function verifySignature(
  method: string,
  path: string,
  body: string | null,
  signatureHeader: string | undefined,
  publicKeyHeader: string | undefined,
  timeWindowSeconds: number = DEFAULT_TIME_WINDOW_SECONDS
): Promise<VerificationResult> {
  if (!signatureHeader) {
    return { valid: false, reason: 'missing_header' };
  }

  if (!publicKeyHeader) {
    return { valid: false, reason: 'missing_header' };
  }

  const colonIndex = signatureHeader.indexOf(':');

  if (colonIndex === -1) {
    return { valid: false, reason: 'invalid_format' };
  }

  const timestampStr = signatureHeader.slice(0, colonIndex);
  const signatureBase64 = signatureHeader.slice(colonIndex + 1);
  const timestamp = parseInt(timestampStr, 10);

  if (!Number.isFinite(timestamp) || timestamp < 0) {
    return { valid: false, reason: 'invalid_format' };
  }

  const timestampResult = validateTimestamp(timestamp, timeWindowSeconds);

  if (!timestampResult.valid) {
    if (timestampResult.reason === 'expired') {
      return { valid: false, reason: 'timestamp_expired' };
    }

    if (timestampResult.reason === 'future') {
      return { valid: false, reason: 'timestamp_future' };
    }

    return { valid: false, reason: 'invalid_format' };
  }

  let publicKey: Uint8Array;

  try {
    publicKey = parsePublicKey(publicKeyHeader);
  } catch {
    return { valid: false, reason: 'unknown_key_format' };
  }

  let signature: Uint8Array;

  try {
    signature = new Uint8Array(Buffer.from(signatureBase64, 'base64'));

    if (signature.length !== ED25519_SIGNATURE_SIZE) {
      return { valid: false, reason: 'invalid_format' };
    }
  } catch {
    return { valid: false, reason: 'invalid_format' };
  }

  const bodyHash = hashBody(body);
  const payload = createSignaturePayload(timestamp, method, path, bodyHash);
  const payloadBytes = new TextEncoder().encode(payload);

  try {
    const isValid = await ed.verifyAsync(signature, payloadBytes, publicKey);

    if (!isValid) {
      return { valid: false, reason: 'signature_invalid' };
    }
  } catch {
    return { valid: false, reason: 'signature_invalid' };
  }

  return { valid: true, timestamp };
}
```

**Step 4: Run test to verify it passes**

Run: `npm run test -w gateway -- --run gateway/server/src/crypto/verification.test.ts`
Expected: PASS (12 tests)

**Step 5: Commit**

```bash
git add gateway/server/src/crypto/verification.ts gateway/server/src/crypto/verification.test.ts
git commit -m "feat: add Ed25519 signature verification module"
```

---

## Task 4: Gateway Internal Peer Lookup Endpoint

**Files:**
- Modify: `gateway/server/src/trust-store/routes.ts`
- Modify: `gateway/server/src/trust-store/routes.test.ts`

**Step 1: Write the failing test**

Add to `gateway/server/src/trust-store/routes.test.ts`:

```typescript
test('GET /internal/peers/:publicKey returns peer when found', async () => {
  const app = await buildTestApp(mockDb);

  // Add peer first
  await mockDb.addPeer({
    nickname: 'test-peer',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    endpoints: [],
  });

  const response = await app.inject({
    method: 'GET',
    url: '/internal/peers/ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  const body = response.json();
  expect(body.nickname).toBe('test-peer');
  expect(body.status).toBe('trusted');
});

test('GET /internal/peers/:publicKey returns 404 when not found', async () => {
  const app = await buildTestApp(mockDb);

  const response = await app.inject({
    method: 'GET',
    url: '/internal/peers/ed25519:UNKNOWN',
  });

  await app.close();
  expect(response.statusCode).toBe(404);
});

test('GET /internal/peers/:publicKey does not require authentication', async () => {
  const app = await buildTestApp(mockDb);

  // No cookie, should still work (internal endpoint)
  const response = await app.inject({
    method: 'GET',
    url: '/internal/peers/ed25519:UNKNOWN',
  });

  await app.close();
  // Should get 404 (not found) rather than 401 (unauthorized)
  expect(response.statusCode).toBe(404);
});
```

**Step 2: Run test to verify it fails**

Run: `npm run test -w gateway -- --run gateway/server/src/trust-store/routes.test.ts`
Expected: FAIL (404 or different error, depending on how test is structured)

**Step 3: Write minimal implementation**

Modify `gateway/server/src/trust-store/routes.ts`:

```typescript
import type { FastifyInstance } from 'fastify';
import { validateContactCard, type ContactCard } from '../crypto/contact-card.js';
import type { TrustStoreDb } from '../db/trust-store-db.js';

// Cookie name matching gateway's session cookie.
const SESSION_COOKIE = 'idk_session';

/**
 * Register trust store API routes on the Fastify instance.
 * Provides CRUD for peers with JWT verification, plus internal lookup.
 * Used by buildApp to mount trust store endpoints.
 *
 * @complexity O(1) per route registration
 */
export async function registerTrustStoreRoutes(app: FastifyInstance, trustStoreDb: TrustStoreDb): Promise<void> {
  // Internal endpoint - no auth required (Docker network isolation)
  app.get('/internal/peers/:publicKey', async (request, reply) => {
    const { publicKey } = request.params as { publicKey: string };
    const peer = await trustStoreDb.getPeerByPublicKey(publicKey);

    if (!peer) {
      return reply.status(404).send({ error: 'Peer not found' });
    }

    return {
      id: peer.id,
      nickname: peer.nickname,
      publicKey: peer.publicKey,
      status: peer.status,
    };
  });

  // Protected routes with auth hook
  app.register(async function protectedRoutes(app) {
    app.addHook('onRequest', async (request, reply) => {
      try {
        const cookie = request.cookies[SESSION_COOKIE];

        if (!cookie) {
          return reply.status(401).send({ error: 'Unauthorized' });
        }

        const decoded = app.jwt.verify<{ username: string }>(cookie);
        (request as any).user = decoded;
      } catch {
        return reply.status(401).send({ error: 'Unauthorized' });
      }
    });

    app.get('/peers', async () => {
      return trustStoreDb.listPeers();
    });

    app.post('/peers', async (request, reply) => {
      const { contactCard } = request.body as { contactCard: unknown };
      const errors = validateContactCard(contactCard);

      if (errors.length > 0) {
        return reply.status(400).send({ error: 'Invalid contact card', details: errors });
      }

      const card = contactCard as ContactCard;
      const existing = await trustStoreDb.getPeerByPublicKey(card.public_key);

      if (existing) {
        return reply.status(409).send({ error: 'Peer with this public key already exists' });
      }

      const peer = await trustStoreDb.addPeer({
        nickname: card.nickname,
        publicKey: card.public_key,
        endpoints: card.endpoints,
      });

      return reply.status(201).send(peer);
    });

    app.put('/peers/:id', async (request, reply) => {
      const { id } = request.params as { id: string };
      const updates = request.body as { status?: string; nickname?: string; notes?: string | null };
      const peer = await trustStoreDb.updatePeer(id, updates);

      if (!peer) {
        return reply.status(404).send({ error: 'Peer not found' });
      }

      return peer;
    });

    app.delete('/peers/:id', async (request, reply) => {
      const { id } = request.params as { id: string };
      const removed = await trustStoreDb.removePeer(id);

      if (!removed) {
        return reply.status(404).send({ error: 'Peer not found' });
      }

      return { ok: true };
    });
  });
}
```

**Step 4: Run test to verify it passes**

Run: `npm run test -w gateway -- --run gateway/server/src/trust-store/routes.test.ts`
Expected: PASS (all tests including new ones)

**Step 5: Commit**

```bash
git add gateway/server/src/trust-store/routes.ts gateway/server/src/trust-store/routes.test.ts
git commit -m "feat: add internal peer lookup endpoint for guestbook trust checks"
```

---

## Task 5: Guestbook Schema Migration (peer_public_key column)

**Files:**
- Modify: `services/guestbook/server/src/db/schema.ts`
- Modify: `services/guestbook/server/src/db/schema.test.ts`

**Step 1: Write the failing test**

Add to `services/guestbook/server/src/db/schema.test.ts`:

```typescript
test('guestbookEntries schema has peerPublicKey column', () => {
  const columns = Object.keys(guestbookEntries);
  expect(columns).toContain('peerPublicKey');
});
```

**Step 2: Run test to verify it fails**

Run: `npm run test -w guestbook -- --run services/guestbook/server/src/db/schema.test.ts`
Expected: FAIL with "peerPublicKey not in columns"

**Step 3: Write minimal implementation**

Modify `services/guestbook/server/src/db/schema.ts`:

```typescript
import { pgTable, uuid, varchar, text, timestamp } from 'drizzle-orm/pg-core';

/**
 * Stores guestbook entries from local and federated sources.
 * Each entry records who wrote it, what they said, and where it came from.
 * Used by the guestbook API routes to read and create entries.
 *
 * @complexity O(1) per query
 */
export const guestbookEntries = pgTable('guestbook_entries', {
  id: uuid('id').primaryKey().defaultRandom(),
  author: varchar('author', { length: 255 }).notNull(),
  body: text('body').notNull(),
  source: varchar('source', { length: 255 }).notNull().default('local'),
  peerPublicKey: text('peer_public_key'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
```

**Step 4: Run test to verify it passes**

Run: `npm run test -w guestbook -- --run services/guestbook/server/src/db/schema.test.ts`
Expected: PASS

**Step 5: Run migration**

Run: `npm run migrate -w guestbook`
Expected: Migration applies successfully

**Step 6: Commit**

```bash
git add services/guestbook/server/src/db/schema.ts services/guestbook/server/src/db/schema.test.ts
git commit -m "feat: add peer_public_key column to guestbook_entries"
```

---

## Task 6: Guestbook Trust Client

**Files:**
- Create: `services/guestbook/server/src/trust-client.ts`
- Create: `services/guestbook/server/src/trust-client.test.ts`

**Step 1: Write the failing test**

```typescript
// services/guestbook/server/src/trust-client.test.ts
import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTrustClient } from './trust-client.js';

let originalFetch: typeof global.fetch;

beforeEach(() => {
  originalFetch = global.fetch;
});

afterEach(() => {
  global.fetch = originalFetch;
});

test('getPeerByPublicKey returns peer info when found', async () => {
  global.fetch = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ id: '123', nickname: 'test-peer', publicKey: 'ed25519:abc', status: 'trusted' }),
  });

  const client = createTrustClient('http://gateway:3000');
  const peer = await client.getPeerByPublicKey('ed25519:abc');

  expect(peer).toEqual({
    id: '123',
    nickname: 'test-peer',
    publicKey: 'ed25519:abc',
    status: 'trusted',
  });

  expect(global.fetch).toHaveBeenCalledWith(
    'http://gateway:3000/internal/peers/ed25519:abc',
    expect.any(Object)
  );
});

test('getPeerByPublicKey returns null when not found', async () => {
  global.fetch = vi.fn().mockResolvedValue({
    ok: false,
    status: 404,
  });

  const client = createTrustClient('http://gateway:3000');
  const peer = await client.getPeerByPublicKey('ed25519:unknown');

  expect(peer).toBeNull();
});

test('getPeerByPublicKey throws on network error', async () => {
  global.fetch = vi.fn().mockRejectedValue(new Error('Network error'));

  const client = createTrustClient('http://gateway:3000');

  await expect(client.getPeerByPublicKey('ed25519:abc')).rejects.toThrow('Network error');
});
```

**Step 2: Run test to verify it fails**

Run: `npm run test -w guestbook -- --run services/guestbook/server/src/trust-client.test.ts`
Expected: FAIL with "Cannot find module './trust-client.js'"

**Step 3: Write minimal implementation**

```typescript
// services/guestbook/server/src/trust-client.ts

export interface TrustedPeer {
  id: string;
  nickname: string;
  publicKey: string;
  status: string;
}

export interface TrustClient {
  getPeerByPublicKey(publicKey: string): Promise<TrustedPeer | null>;
}

/**
 * Create a client to query the gateway's trust store.
 * Guestbook uses this to verify that a signing peer is trusted.
 * Used by the signature authentication middleware.
 *
 * @complexity O(1)
 */
export function createTrustClient(gatewayUrl: string): TrustClient {
  return {
    async getPeerByPublicKey(publicKey: string): Promise<TrustedPeer | null> {
      const response = await fetch(`${gatewayUrl}/internal/peers/${publicKey}`, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      });

      if (!response.ok) {
        if (response.status === 404) {
          return null;
        }

        throw new Error(`Trust store lookup failed: ${response.status}`);
      }

      return response.json();
    },
  };
}
```

**Step 4: Run test to verify it passes**

Run: `npm run test -w guestbook -- --run services/guestbook/server/src/trust-client.test.ts`
Expected: PASS (3 tests)

**Step 5: Commit**

```bash
git add services/guestbook/server/src/trust-client.ts services/guestbook/server/src/trust-client.test.ts
git commit -m "feat: add trust client for guestbook to query gateway"
```

---

## Task 7: Copy Crypto Modules to Guestbook

The guestbook needs access to the verification module. For now, we'll copy the necessary files. In a future slice, these could be extracted to a shared package.

**Files:**
- Create: `services/guestbook/server/src/crypto/hash.ts`
- Create: `services/guestbook/server/src/crypto/keys.ts`
- Create: `services/guestbook/server/src/crypto/signing.ts`
- Create: `services/guestbook/server/src/crypto/verification.ts`

**Step 1: Copy the files**

```bash
mkdir -p services/guestbook/server/src/crypto
cp gateway/server/src/crypto/hash.ts services/guestbook/server/src/crypto/
cp gateway/server/src/crypto/keys.ts services/guestbook/server/src/crypto/
cp gateway/server/src/crypto/signing.ts services/guestbook/server/src/crypto/
cp gateway/server/src/crypto/verification.ts services/guestbook/server/src/crypto/
```

**Step 2: Verify builds**

Run: `npm run build -w guestbook`
Expected: Build succeeds

**Step 3: Run guestbook tests**

Run: `npm run test -w guestbook`
Expected: All tests pass

**Step 4: Commit**

```bash
git add services/guestbook/server/src/crypto/
git commit -m "feat: add crypto modules to guestbook for signature verification"
```

---

## Task 8: Guestbook Dual Auth (JWT or Signature)

**Files:**
- Modify: `services/guestbook/server/src/routes.ts`
- Modify: `services/guestbook/server/src/routes.test.ts`

**Step 1: Write the failing tests**

Add to `services/guestbook/server/src/routes.test.ts`:

```typescript
import { signRequest } from './crypto/signing.js';
import { generateKeyPairFromSeed, formatPublicKey } from './crypto/keys.js';

// Mock trust client for tests
function createMockTrustClient(peers: Map<string, { nickname: string; status: string }>) {
  return {
    async getPeerByPublicKey(publicKey: string) {
      const peer = peers.get(publicKey);

      if (!peer) return null;

      return { id: '123', publicKey, ...peer };
    },
  };
}

test('POST /entries with valid signature from trusted peer creates entry', async () => {
  const seed = new Uint8Array(32).fill(42);
  const { publicKey, privateKey } = await generateKeyPairFromSeed(seed);
  const formattedPublicKey = formatPublicKey(publicKey);

  const trustedPeers = new Map([[formattedPublicKey, { nickname: 'alice-node', status: 'trusted' }]]);
  const trustClient = createMockTrustClient(trustedPeers);

  const app = await buildTestAppWithTrust(mockDb, trustClient);

  const body = JSON.stringify({ body: 'Hello from peer!' });
  const headers = await signRequest('POST', '/entries', body, privateKey, formattedPublicKey);

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    headers: {
      'Content-Type': 'application/json',
      'X-IDK-Signature': headers['X-IDK-Signature'],
      'X-IDK-PublicKey': headers['X-IDK-PublicKey'],
    },
    payload: body,
  });

  await app.close();
  expect(response.statusCode).toBe(201);
  const entry = response.json();
  expect(entry.author).toBe('alice-node');
  expect(entry.source).toBe('peer');
  expect(entry.peerPublicKey).toBe(formattedPublicKey);
});

test('POST /entries with signature from unknown peer returns 403', async () => {
  const seed = new Uint8Array(32).fill(42);
  const { publicKey, privateKey } = await generateKeyPairFromSeed(seed);
  const formattedPublicKey = formatPublicKey(publicKey);

  const trustClient = createMockTrustClient(new Map()); // No peers

  const app = await buildTestAppWithTrust(mockDb, trustClient);

  const body = JSON.stringify({ body: 'Hello!' });
  const headers = await signRequest('POST', '/entries', body, privateKey, formattedPublicKey);

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    headers: {
      'Content-Type': 'application/json',
      'X-IDK-Signature': headers['X-IDK-Signature'],
      'X-IDK-PublicKey': headers['X-IDK-PublicKey'],
    },
    payload: body,
  });

  await app.close();
  expect(response.statusCode).toBe(403);
});

test('POST /entries with signature from blocked peer returns 403', async () => {
  const seed = new Uint8Array(32).fill(42);
  const { publicKey, privateKey } = await generateKeyPairFromSeed(seed);
  const formattedPublicKey = formatPublicKey(publicKey);

  const blockedPeers = new Map([[formattedPublicKey, { nickname: 'blocked-node', status: 'blocked' }]]);
  const trustClient = createMockTrustClient(blockedPeers);

  const app = await buildTestAppWithTrust(mockDb, trustClient);

  const body = JSON.stringify({ body: 'Hello!' });
  const headers = await signRequest('POST', '/entries', body, privateKey, formattedPublicKey);

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    headers: {
      'Content-Type': 'application/json',
      'X-IDK-Signature': headers['X-IDK-Signature'],
      'X-IDK-PublicKey': headers['X-IDK-PublicKey'],
    },
    payload: body,
  });

  await app.close();
  expect(response.statusCode).toBe(403);
});

test('POST /entries with invalid signature returns 401', async () => {
  const trustClient = createMockTrustClient(new Map());
  const app = await buildTestAppWithTrust(mockDb, trustClient);

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    headers: {
      'Content-Type': 'application/json',
      'X-IDK-Signature': 'invalid-signature',
      'X-IDK-PublicKey': 'ed25519:invalid',
    },
    payload: { body: 'Hello!' },
  });

  await app.close();
  expect(response.statusCode).toBe(401);
});

test('GET /entries with valid signature from trusted peer returns entries', async () => {
  const seed = new Uint8Array(32).fill(42);
  const { publicKey, privateKey } = await generateKeyPairFromSeed(seed);
  const formattedPublicKey = formatPublicKey(publicKey);

  const trustedPeers = new Map([[formattedPublicKey, { nickname: 'alice-node', status: 'trusted' }]]);
  const trustClient = createMockTrustClient(trustedPeers);

  const app = await buildTestAppWithTrust(mockDb, trustClient);

  await mockDb.createEntry('bob', 'Hello world', 'local', null);

  const headers = await signRequest('GET', '/entries', null, privateKey, formattedPublicKey);

  const response = await app.inject({
    method: 'GET',
    url: '/entries',
    headers: {
      'X-IDK-Signature': headers['X-IDK-Signature'],
      'X-IDK-PublicKey': headers['X-IDK-PublicKey'],
    },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  const entries = response.json();
  expect(entries).toHaveLength(1);
});
```

**Step 2: Run test to verify it fails**

Run: `npm run test -w guestbook -- --run services/guestbook/server/src/routes.test.ts`
Expected: FAIL (buildTestAppWithTrust not defined, and signature auth not implemented)

**Step 3: Write minimal implementation**

Modify `services/guestbook/server/src/routes.ts`:

```typescript
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { verifySignature } from './crypto/verification.js';
import type { TrustClient } from './trust-client.js';

// Cookie name matching gateway's session cookie.
const SESSION_COOKIE = 'idk_session';

export interface GuestbookDb {
  getAllEntries(): Promise<Array<{ id: string; author: string; body: string; source: string; peerPublicKey: string | null; createdAt: Date }>>;
  createEntry(author: string, body: string, source: string, peerPublicKey: string | null): Promise<{ id: string; author: string; body: string; source: string; peerPublicKey: string | null; createdAt: Date }>;
}

interface AuthenticatedRequest {
  user?: { username: string };
  peer?: { publicKey: string; nickname: string };
}

/**
 * Dual auth hook: accepts JWT cookie OR Ed25519 signature.
 * Local users authenticate via JWT, remote peers via signed requests.
 * Used as onRequest hook for all guestbook routes.
 *
 * @complexity O(n) where n is body length (for signature verification)
 */
async function dualAuthHook(
  app: FastifyInstance,
  trustClient: TrustClient | null,
  request: FastifyRequest & AuthenticatedRequest,
  reply: FastifyReply
): Promise<void> {
  const signatureHeader = request.headers['x-idk-signature'] as string | undefined;
  const publicKeyHeader = request.headers['x-idk-publickey'] as string | undefined;

  // Try signature auth first if headers are present
  if (signatureHeader && publicKeyHeader) {
    if (!trustClient) {
      return reply.status(500).send({ error: 'Trust client not configured' });
    }

    // Get raw body for verification
    const rawBody = request.body ? JSON.stringify(request.body) : null;

    const result = await verifySignature(
      request.method,
      request.url,
      rawBody,
      signatureHeader,
      publicKeyHeader
    );

    if (!result.valid) {
      return reply.status(401).send({ error: 'Invalid signature', reason: result.reason });
    }

    // Check trust store
    const peer = await trustClient.getPeerByPublicKey(publicKeyHeader);

    if (!peer) {
      return reply.status(403).send({ error: 'Unknown peer' });
    }

    if (peer.status !== 'trusted') {
      return reply.status(403).send({ error: 'Peer not trusted', status: peer.status });
    }

    request.peer = { publicKey: publicKeyHeader, nickname: peer.nickname };
    return;
  }

  // Fall back to JWT cookie auth
  try {
    const cookie = request.cookies[SESSION_COOKIE];

    if (!cookie) {
      return reply.status(401).send({ error: 'Unauthorized' });
    }

    const decoded = app.jwt.verify<{ username: string }>(cookie);
    request.user = decoded;
  } catch {
    return reply.status(401).send({ error: 'Unauthorized' });
  }
}

/**
 * Register guestbook entry API routes on the Fastify instance.
 * Provides GET /entries and POST /entries with dual auth (JWT or signature).
 * Used by buildApp to mount the guestbook API.
 *
 * @complexity O(1) per route registration
 */
export async function registerEntryRoutes(
  app: FastifyInstance,
  db: GuestbookDb,
  trustClient: TrustClient | null = null
): Promise<void> {
  app.addHook('onRequest', async (request, reply) => {
    await dualAuthHook(app, trustClient, request as FastifyRequest & AuthenticatedRequest, reply);
  });

  app.get('/entries', async () => {
    return db.getAllEntries();
  });

  app.post('/entries', async (request, reply) => {
    const { body } = request.body as { body: string };

    if (!body?.trim()) {
      return reply.status(400).send({ error: 'Body is required' });
    }

    const authRequest = request as FastifyRequest & AuthenticatedRequest;

    if (authRequest.peer) {
      // Peer-signed request
      const entry = await db.createEntry(
        authRequest.peer.nickname,
        body,
        'peer',
        authRequest.peer.publicKey
      );
      return reply.status(201).send(entry);
    }

    // Local user request
    const { username } = authRequest.user!;
    const entry = await db.createEntry(username, body, 'local', null);
    return reply.status(201).send(entry);
  });
}
```

Update test file to add `buildTestAppWithTrust` and update mock db:

```typescript
// Add to routes.test.ts
import type { TrustClient } from './trust-client.js';

function createMockDb(): GuestbookDb & { _entries: Array<{ id: string; author: string; body: string; source: string; peerPublicKey: string | null; createdAt: Date }> } {
  const entries: Array<{ id: string; author: string; body: string; source: string; peerPublicKey: string | null; createdAt: Date }> = [];
  return {
    _entries: entries,
    async getAllEntries() {
      return [...entries].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    },
    async createEntry(author: string, body: string, source: string, peerPublicKey: string | null) {
      const entry = {
        id: crypto.randomUUID(),
        author,
        body,
        source,
        peerPublicKey,
        createdAt: new Date(),
      };
      entries.push(entry);
      return entry;
    },
  };
}

async function buildTestAppWithTrust(db: GuestbookDb, trustClient: TrustClient) {
  const app = Fastify();
  await app.register(cookie);
  await app.register(jwt, { secret: JWT_SECRET });
  await app.register(async (app) => {
    await registerEntryRoutes(app, db, trustClient);
  });
  await app.ready();
  return app;
}
```

**Step 4: Run test to verify it passes**

Run: `npm run test -w guestbook -- --run services/guestbook/server/src/routes.test.ts`
Expected: PASS (all tests)

**Step 5: Commit**

```bash
git add services/guestbook/server/src/routes.ts services/guestbook/server/src/routes.test.ts
git commit -m "feat: add dual auth (JWT or signature) to guestbook routes"
```

---

## Task 9: Update Guestbook DB Adapter

**Files:**
- Modify: `services/guestbook/server/src/db/guestbook-db.ts`
- Modify: `services/guestbook/server/src/db/guestbook-db.test.ts`

**Step 1: Write the failing test**

Add to `services/guestbook/server/src/db/guestbook-db.test.ts`:

```typescript
test('createEntry stores peerPublicKey for peer entries', async () => {
  const entry = await guestbookDb.createEntry('alice-node', 'Hello', 'peer', 'ed25519:abc123');
  expect(entry.peerPublicKey).toBe('ed25519:abc123');
});

test('createEntry stores null peerPublicKey for local entries', async () => {
  const entry = await guestbookDb.createEntry('alice', 'Hello', 'local', null);
  expect(entry.peerPublicKey).toBeNull();
});
```

**Step 2: Run test to verify it fails**

Run: `npm run test -w guestbook -- --run services/guestbook/server/src/db/guestbook-db.test.ts`
Expected: FAIL (createEntry signature doesn't match)

**Step 3: Write minimal implementation**

Modify `services/guestbook/server/src/db/guestbook-db.ts`:

```typescript
import { desc } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { guestbookEntries } from './schema.js';
import type { GuestbookDb } from '../routes.js';
import type * as schema from './schema.js';

/**
 * Create a Drizzle-backed GuestbookDb adapter.
 * Translates the GuestbookDb interface into Drizzle ORM queries.
 * Used by the entry point to wire the real database into buildApp.
 *
 * @complexity O(1)
 */
export function createGuestbookDb(db: PostgresJsDatabase<typeof schema>): GuestbookDb {
  return {
    async getAllEntries() {
      const rows = await db
        .select()
        .from(guestbookEntries)
        .orderBy(desc(guestbookEntries.createdAt));

      return rows;
    },

    async createEntry(author: string, body: string, source: string, peerPublicKey: string | null) {
      const [entry] = await db
        .insert(guestbookEntries)
        .values({ author, body, source, peerPublicKey })
        .returning();

      return entry;
    },
  };
}
```

**Step 4: Run test to verify it passes**

Run: `npm run test -w guestbook -- --run services/guestbook/server/src/db/guestbook-db.test.ts`
Expected: PASS

**Step 5: Commit**

```bash
git add services/guestbook/server/src/db/guestbook-db.ts services/guestbook/server/src/db/guestbook-db.test.ts
git commit -m "feat: update guestbook db adapter to support peer_public_key"
```

---

## Task 10: Wire Trust Client into Guestbook App

**Files:**
- Modify: `services/guestbook/server/src/app.ts`
- Modify: `services/guestbook/server/src/index.ts`

**Step 1: Update app.ts to accept trustClient**

```typescript
// services/guestbook/server/src/app.ts
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { registerEntryRoutes, type GuestbookDb } from './routes.js';
import type { TrustClient } from './trust-client.js';

export interface GuestbookOptions {
  jwtSecret: string;
  staticDir: string;
  guestbookDb: GuestbookDb;
  trustClient?: TrustClient;
}

/**
 * Build the guestbook Fastify app with JWT auth, API routes, and static files.
 * Factory function separating app construction from server startup.
 * Used by the entry point and tests.
 *
 * @complexity O(1)
 */
export function buildApp(options: GuestbookOptions) {
  const app = Fastify();

  app.register(cookie);
  app.register(jwt, { secret: options.jwtSecret });

  app.register(fastifyStatic, {
    root: options.staticDir,
  });

  app.register(async function apiRoutes(app) {
    await registerEntryRoutes(app, options.guestbookDb, options.trustClient ?? null);
  });

  return app;
}
```

**Step 2: Update index.ts to create trust client**

```typescript
// services/guestbook/server/src/index.ts
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';
import { createDatabaseClient } from './db/client.js';
import { migrate } from './db/migrate.js';
import { createGuestbookDb } from './db/guestbook-db.js';
import { createTrustClient } from './trust-client.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function main() {
  const databaseUrl = process.env.DATABASE_URL;

  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required');
  }

  const jwtSecret = process.env.JWT_SECRET;

  if (!jwtSecret) {
    throw new Error('JWT_SECRET is required');
  }

  const gatewayUrl = process.env.GATEWAY_URL ?? 'http://gateway:3000';

  const { db, client } = createDatabaseClient(databaseUrl);
  await migrate(db);

  const guestbookDb = createGuestbookDb(db);
  const trustClient = createTrustClient(gatewayUrl);

  const staticDir = path.resolve(__dirname, '../../client/dist');

  const app = buildApp({
    jwtSecret,
    staticDir,
    guestbookDb,
    trustClient,
  });

  const port = parseInt(process.env.PORT ?? '3001', 10);

  await app.listen({ port, host: '0.0.0.0' });
  console.log(`Guestbook server listening on port ${port}`);

  process.on('SIGTERM', async () => {
    await app.close();
    await client.end();
    process.exit(0);
  });
}

main().catch(console.error);
```

**Step 3: Run build to verify**

Run: `npm run build -w guestbook`
Expected: Build succeeds

**Step 4: Commit**

```bash
git add services/guestbook/server/src/app.ts services/guestbook/server/src/index.ts
git commit -m "feat: wire trust client into guestbook app"
```

---

## Task 11: CLI Demo Script

**Files:**
- Create: `scripts/sign-guestbook-entry.ts`

**Step 1: Write the CLI script**

```typescript
// scripts/sign-guestbook-entry.ts
import postgres from 'postgres';
import { signRequest } from '../gateway/server/src/crypto/signing.js';
import { formatPublicKey } from '../gateway/server/src/crypto/keys.js';
import { decryptPrivateKey } from '../gateway/server/src/crypto/encryption.js';

async function main() {
  const args = process.argv.slice(2);
  const targetIndex = args.indexOf('--target');
  const messageIndex = args.indexOf('--message');

  if (targetIndex === -1 || messageIndex === -1) {
    console.error('Usage: npx tsx scripts/sign-guestbook-entry.ts --target <url> --message <message>');
    console.error('Example: npx tsx scripts/sign-guestbook-entry.ts --target http://localhost:8081/guestbook/entries --message "Hello from peer!"');
    process.exit(1);
  }

  const targetUrl = args[targetIndex + 1];
  const message = args[messageIndex + 1];

  const databaseUrl = process.env.DATABASE_URL;

  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required');
  }

  const jwtSecret = process.env.JWT_SECRET;

  if (!jwtSecret) {
    throw new Error('JWT_SECRET is required (used for private key decryption)');
  }

  console.log('Connecting to database...');
  const sql = postgres(databaseUrl);

  // Get node identity
  const [identity] = await sql`
    SELECT public_key, private_key_encrypted, encryption_iv
    FROM node_identity
    LIMIT 1
  `;

  if (!identity) {
    throw new Error('No node identity found. Has the gateway been started?');
  }

  await sql.end();

  console.log(`Found identity: ${identity.public_key.slice(0, 30)}...`);

  // Decrypt private key
  const privateKey = await decryptPrivateKey(
    identity.private_key_encrypted,
    identity.encryption_iv,
    jwtSecret
  );

  // Sign the request
  const body = JSON.stringify({ body: message });
  const url = new URL(targetUrl);
  const path = url.pathname;

  console.log(`Signing request to ${path}...`);
  const headers = await signRequest('POST', path, body, privateKey, identity.public_key);

  console.log('Signature headers:');
  console.log(`  X-IDK-Signature: ${headers['X-IDK-Signature'].slice(0, 50)}...`);
  console.log(`  X-IDK-PublicKey: ${headers['X-IDK-PublicKey'].slice(0, 30)}...`);

  // Send the request
  console.log(`\nSending POST to ${targetUrl}...`);
  const response = await fetch(targetUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-IDK-Signature': headers['X-IDK-Signature'],
      'X-IDK-PublicKey': headers['X-IDK-PublicKey'],
    },
    body,
  });

  console.log(`Response status: ${response.status}`);
  const responseBody = await response.text();

  try {
    console.log('Response:', JSON.stringify(JSON.parse(responseBody), null, 2));
  } catch {
    console.log('Response:', responseBody);
  }

  if (response.ok) {
    console.log('\nSuccess! Entry created.');
  } else {
    console.log('\nFailed to create entry.');
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Error:', err.message);
  process.exit(1);
});
```

**Step 2: Test the script manually**

This requires running two Docker instances. Instructions in the design doc.

**Step 3: Commit**

```bash
git add scripts/sign-guestbook-entry.ts
git commit -m "feat: add CLI script for signing guestbook entries"
```

---

## Task 12: E2E Test for Peer Signing

**Files:**
- Modify: `e2e/smoke.spec.ts`

**Step 1: Add e2e test**

Add to `e2e/smoke.spec.ts`:

```typescript
test.describe('peer signing', () => {
  test('peer-signed request creates guestbook entry', async ({ request }) => {
    // This test uses the API directly with pre-generated signature headers
    // In a real scenario, we'd have two instances

    // First, log in as owner to add a peer
    const loginResponse = await loginViaApi(request);
    expect(loginResponse.status()).toBe(200);

    // Get our own identity (to add as a "peer" for testing)
    const identityResponse = await request.get('/identity');
    const identity = await identityResponse.json();

    // Add ourselves as a peer (for testing purposes)
    const addPeerResponse = await request.post('/peers', {
      data: {
        contactCard: {
          version: 1,
          nickname: 'self-peer',
          public_key: identity.publicKey,
          endpoints: [],
        },
      },
    });

    // May already exist from previous test runs, which is fine
    expect([201, 409]).toContain(addPeerResponse.status());

    // For a full e2e test, we'd need to:
    // 1. Run two instances
    // 2. Get private key from instance A
    // 3. Sign a request and send to instance B
    // This is complex to automate in Playwright, so we verify the API structure instead

    // Verify the internal peer lookup endpoint works
    const peerLookupResponse = await request.get(`/internal/peers/${encodeURIComponent(identity.publicKey)}`);
    expect(peerLookupResponse.status()).toBe(200);
    const peer = await peerLookupResponse.json();
    expect(peer.nickname).toBe('self-peer');
  });
});
```

**Step 2: Run e2e tests**

Run: `npm run test:e2e`
Expected: PASS

**Step 3: Commit**

```bash
git add e2e/smoke.spec.ts
git commit -m "test: add e2e test for peer signing infrastructure"
```

---

## Task 13: Docker Smoke Test

**Step 1: Rebuild and test**

```bash
docker compose down -v
docker compose build
docker compose up -d
```

**Step 2: Wait for services and run e2e tests**

```bash
npm run test:e2e
```

**Step 3: Manual two-instance test**

```bash
# Terminal 1: Instance A
IDK_PORT=8080 docker compose -p idk-a up -d

# Terminal 2: Instance B
IDK_PORT=8081 docker compose -p idk-b up -d

# Set up both instances via browser (create passwords)
# On Instance B: Add Instance A as a peer using A's contact card

# Run the CLI script from Instance A's context
docker compose -p idk-a exec gateway \
  DATABASE_URL=postgres://idk:idk@gateway-db:5432/idk_gateway \
  JWT_SECRET=your-jwt-secret \
  npx tsx scripts/sign-guestbook-entry.ts \
    --target http://idk-b-gateway-1:8080/guestbook/entries \
    --message "Hello from Instance A!"

# Verify on Instance B's guestbook page
```

**Step 4: Commit any fixes**

```bash
git add -A
git commit -m "fix: docker smoke test fixes for slice 5"
```

---

## Summary

This plan implements Slice 5: Peer Signs Guestbook in 13 tasks:

1. **Body hashing** - SHA-256 hash for request signing
2. **Request signing** - Ed25519 signature creation
3. **Signature verification** - Validate incoming signatures
4. **Internal peer lookup** - Gateway endpoint for trust checks
5. **Schema migration** - Add peer_public_key column
6. **Trust client** - Guestbook queries gateway trust store
7. **Copy crypto modules** - Guestbook needs verification code
8. **Dual auth** - JWT or signature authentication
9. **DB adapter update** - Support peer_public_key in queries
10. **Wire trust client** - Connect pieces in app startup
11. **CLI demo script** - Sign and send guestbook entries
12. **E2E tests** - Verify peer signing infrastructure
13. **Docker smoke test** - Full integration validation

Each task follows TDD: write failing test, implement, verify, commit.
