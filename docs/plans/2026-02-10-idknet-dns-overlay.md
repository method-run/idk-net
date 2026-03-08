# .idknet DNS Overlay Network Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Enable services behind idk-net gateways to address each other via hash-based `.idknet` domains, with the gateway transparently proxying and signing requests.

**Architecture:** Each node gets a canonical domain derived from `sha256(publicKey).hex().slice(0, 8)` (e.g., `3f8a1c2b.idknet`). A CoreDNS container resolves all `*.idknet` to the gateway IP. The gateway inspects the `Host` header to decide whether to proxy outbound (sign + forward to peer) or route inbound (to a local service).

**Tech Stack:** Fastify 5, Drizzle ORM, PostgreSQL, CoreDNS (Docker), Node.js crypto, Vitest

**Design doc:** `docs/plans/2026-02-10-idknet-dns-overlay-design.md`

---

## Task 1: Add `computeHashDomain` utility

Add a pure function that computes the 8-char hex hash domain from a public key string.

**Files:**
- Create: `gateway/server/src/crypto/hash-domain.ts`
- Create: `gateway/server/src/crypto/hash-domain.test.ts`

**Step 1: Write the failing test**

File: `gateway/server/src/crypto/hash-domain.test.ts`

```typescript
import { test, expect } from 'vitest';
import { computeHashDomain } from './hash-domain.js';

test('computeHashDomain returns 8 hex chars', () => {
  const result = computeHashDomain('ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=');
  expect(result).toMatch(/^[0-9a-f]{8}$/);
});

test('computeHashDomain is deterministic', () => {
  const key = 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
  expect(computeHashDomain(key)).toBe(computeHashDomain(key));
});

test('computeHashDomain produces different hashes for different keys', () => {
  const a = computeHashDomain('ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=');
  const b = computeHashDomain('ed25519:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=');
  expect(a).not.toBe(b);
});
```

**Step 2: Run test to verify it fails**

Run: `cd gateway/server && npx vitest run src/crypto/hash-domain.test.ts`
Expected: FAIL — module not found

**Step 3: Write minimal implementation**

File: `gateway/server/src/crypto/hash-domain.ts`

```typescript
import { createHash } from 'crypto';
import { parsePublicKey } from './keys.js';

// Truncated SHA-256 provides ~4 billion values — negligible collision risk for personal networks.
const HASH_DOMAIN_LENGTH = 8;

/**
 * Compute the 8-char hex hash domain from a formatted public key string.
 * This is the node's canonical .idknet identifier, globally unique and stable.
 * Used when generating identity and storing peer hash domains.
 *
 * @complexity O(1)
 */
export function computeHashDomain(formattedPublicKey: string): string {
  const publicKeyBytes = parsePublicKey(formattedPublicKey);
  return createHash('sha256').update(publicKeyBytes).digest('hex').slice(0, HASH_DOMAIN_LENGTH);
}
```

**Step 4: Run test to verify it passes**

Run: `cd gateway/server && npx vitest run src/crypto/hash-domain.test.ts`
Expected: PASS (3 tests)

**Step 5: Commit**

```
feat: add computeHashDomain utility for .idknet canonical domains
```

---

## Task 2: Contact card v2 — update type, creation, and validation

Bump the contact card to version 2, adding the `hash_domain` field. Update `createContactCard` to compute the hash domain. Update `validateContactCard` to support version 2. Drop version 1 support (clean break).

**Files:**
- Modify: `gateway/server/src/crypto/contact-card.ts`
- Modify: `gateway/server/src/crypto/contact-card.test.ts`

**Step 1: Update the tests for v2**

Replace the full test file. Key changes:
- All `version: 1` becomes `version: 2`
- Add `hash_domain` field to valid cards
- Add test for `createContactCard` computing hash domain
- Add validation test for missing/invalid `hash_domain`
- Remove test for version 1 as supported

File: `gateway/server/src/crypto/contact-card.test.ts`

```typescript
import { test, expect } from 'vitest';
import { createContactCard, validateContactCard, type ContactCard } from './contact-card.js';

test('createContactCard produces valid v2 structure with hash_domain', () => {
  const card = createContactCard({
    nickname: 'my-node',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
  });

  expect(card.version).toBe(2);
  expect(card.nickname).toBe('my-node');
  expect(card.public_key).toBe('ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=');
  expect(card.endpoints).toEqual([]);
  expect(card.hash_domain).toMatch(/^[0-9a-f]{8}$/);
});

test('createContactCard hash_domain is deterministic', () => {
  const key = 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
  const card1 = createContactCard({ nickname: 'a', publicKey: key });
  const card2 = createContactCard({ nickname: 'b', publicKey: key });
  expect(card1.hash_domain).toBe(card2.hash_domain);
});

test('validateContactCard returns no errors for valid v2 card', () => {
  const card: ContactCard = {
    version: 2,
    nickname: 'test-node',
    public_key: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hash_domain: 'abcd1234',
    endpoints: [],
  };
  expect(validateContactCard(card)).toEqual([]);
});

test('validateContactCard rejects non-object', () => {
  const errors = validateContactCard('not an object');
  expect(errors).toContain('Contact card must be an object');
});

test('validateContactCard rejects missing version', () => {
  const errors = validateContactCard({ nickname: 'x', public_key: 'ed25519:abc', hash_domain: 'abcd1234', endpoints: [] });
  expect(errors.some((e: string) => e.includes('version'))).toBe(true);
});

test('validateContactCard rejects unsupported version', () => {
  const errors = validateContactCard({ version: 1, nickname: 'x', public_key: 'ed25519:abc', hash_domain: 'abcd1234', endpoints: [] });
  expect(errors.some((e: string) => e.includes('Unsupported version'))).toBe(true);
});

test('validateContactCard rejects missing nickname', () => {
  const errors = validateContactCard({ version: 2, public_key: 'ed25519:abc', hash_domain: 'abcd1234', endpoints: [] });
  expect(errors.some((e: string) => e.includes('nickname'))).toBe(true);
});

test('validateContactCard rejects missing public_key', () => {
  const errors = validateContactCard({ version: 2, nickname: 'x', hash_domain: 'abcd1234', endpoints: [] });
  expect(errors.some((e: string) => e.includes('public_key'))).toBe(true);
});

test('validateContactCard rejects invalid public_key prefix', () => {
  const errors = validateContactCard({ version: 2, nickname: 'x', public_key: 'rsa:abc', hash_domain: 'abcd1234', endpoints: [] });
  expect(errors.some((e: string) => e.includes('Invalid public_key format'))).toBe(true);
});

test('validateContactCard rejects missing hash_domain', () => {
  const errors = validateContactCard({ version: 2, nickname: 'x', public_key: 'ed25519:abc', endpoints: [] });
  expect(errors.some((e: string) => e.includes('hash_domain'))).toBe(true);
});

test('validateContactCard rejects invalid hash_domain format', () => {
  const errors = validateContactCard({ version: 2, nickname: 'x', public_key: 'ed25519:abc', hash_domain: 'ZZZZ', endpoints: [] });
  expect(errors.some((e: string) => e.includes('hash_domain'))).toBe(true);
});

test('validateContactCard rejects missing endpoints', () => {
  const errors = validateContactCard({ version: 2, nickname: 'x', public_key: 'ed25519:abc', hash_domain: 'abcd1234' });
  expect(errors.some((e: string) => e.includes('endpoints'))).toBe(true);
});

test('validateContactCard rejects non-array endpoints', () => {
  const errors = validateContactCard({ version: 2, nickname: 'x', public_key: 'ed25519:abc', hash_domain: 'abcd1234', endpoints: 'nope' });
  expect(errors.some((e: string) => e.includes('endpoints must be an array'))).toBe(true);
});

test('validateContactCard collects multiple errors', () => {
  const errors = validateContactCard({});
  expect(errors.length).toBeGreaterThan(1);
});
```

**Step 2: Run tests to verify they fail**

Run: `cd gateway/server && npx vitest run src/crypto/contact-card.test.ts`
Expected: Multiple failures (version 2 not supported, hash_domain missing)

**Step 3: Update the implementation**

File: `gateway/server/src/crypto/contact-card.ts`

```typescript
import { computeHashDomain } from './hash-domain.js';

export interface ContactCard {
  version: 2;
  nickname: string;
  public_key: string;
  hash_domain: string;
  endpoints: string[];
}

// Bump when the card schema changes in a breaking way.
const SUPPORTED_VERSIONS = [2];

// 8 lowercase hex chars (e.g., "3f8a1c2b")
const HASH_DOMAIN_PATTERN = /^[0-9a-f]{8}$/;

/**
 * Create a contact card from the node's identity for sharing with peers.
 * Contact cards are the primary mechanism for peer discovery and trust establishment.
 * Used by the identity API route to build the shareable card.
 *
 * @complexity O(1)
 */
export function createContactCard(identity: { nickname: string; publicKey: string; endpoints?: string[] }): ContactCard {
  return {
    version: 2,
    nickname: identity.nickname,
    public_key: identity.publicKey,
    hash_domain: computeHashDomain(identity.publicKey),
    endpoints: identity.endpoints ?? [],
  };
}

/**
 * Validate a contact card structure before trusting its contents.
 * Collects all errors rather than failing fast — better UX for debugging.
 * Used when receiving contact cards from peers via the add-peer API.
 *
 * @complexity O(1)
 */
export function validateContactCard(card: unknown): string[] {
  const errors: string[] = [];

  if (!card || typeof card !== 'object') {
    errors.push('Contact card must be an object');
    return errors;
  }

  const c = card as Record<string, unknown>;

  if (typeof c.version !== 'number') {
    errors.push('Missing or invalid version');
  } else if (!SUPPORTED_VERSIONS.includes(c.version)) {
    errors.push(`Unsupported version: ${c.version}`);
  }

  if (!c.nickname || typeof c.nickname !== 'string') {
    errors.push('Missing nickname');
  }

  if (!c.public_key || typeof c.public_key !== 'string') {
    errors.push('Missing public_key');
  } else if (!c.public_key.startsWith('ed25519:')) {
    errors.push('Invalid public_key format');
  }

  if (!c.hash_domain || typeof c.hash_domain !== 'string') {
    errors.push('Missing hash_domain');
  } else if (!HASH_DOMAIN_PATTERN.test(c.hash_domain)) {
    errors.push('Invalid hash_domain format: must be 8 lowercase hex chars');
  }

  if (!('endpoints' in c)) {
    errors.push('Missing endpoints');
  } else if (!Array.isArray(c.endpoints)) {
    errors.push('endpoints must be an array');
  }

  return errors;
}
```

**Step 4: Run tests to verify they pass**

Run: `cd gateway/server && npx vitest run src/crypto/contact-card.test.ts`
Expected: PASS (all tests)

**Step 5: Fix downstream test breakage**

Changing ContactCard to v2 will break tests in other files that use v1 mock contact cards. Update these:

- `gateway/server/src/trust-store/routes.test.ts` — `MOCK_CONTACT_CARD` and `VALID_CONTACT_CARD` constants need `version: 2` and `hash_domain` field
- `gateway/server/src/peer-rpc/routes.test.ts` — any inline contact cards
- `gateway/server/src/app.test.ts` — if it exists and uses contact cards

For each: change `version: 1` to `version: 2` and add `hash_domain: '<compute or hardcode for the test key>'`.

To find the correct hash_domain for test keys, add a temporary test or use the `computeHashDomain` function on each test public key. The exact values don't matter for most tests — they just need to be valid 8-char hex strings.

Run: `cd gateway/server && npx vitest run`
Expected: ALL tests pass

**Step 6: Commit**

```
feat: bump contact card to v2 with hash_domain field
```

---

## Task 3: Add `hashDomain` column to database schema

Add `hashDomain` to both `node_identity` and `trusted_peers` tables. Generate a Drizzle migration. Update the `TrustStoreDb` interface and mock.

**Files:**
- Modify: `gateway/server/src/db/schema.ts`
- Modify: `gateway/server/src/db/trust-store-db.ts`
- Modify: `gateway/server/src/db/test-helpers.ts`
- Create: `gateway/server/drizzle/0002_*.sql` (via drizzle-kit generate)

**Step 1: Update schema**

File: `gateway/server/src/db/schema.ts`

Add to `nodeIdentity` table (after `publicKey` line 27):
```typescript
  hashDomain: varchar('hash_domain', { length: 8 }).notNull().default(''),
```

Add to `trustedPeers` table (after `publicKey` line 43):
```typescript
  hashDomain: varchar('hash_domain', { length: 8 }).notNull().default(''),
```

**Step 2: Generate Drizzle migration**

Run: `cd gateway/server && npx drizzle-kit generate`
Expected: Creates new migration file in `drizzle/` adding `hash_domain` columns

**Step 3: Update TrustStorePeer interface and TrustStoreDb**

File: `gateway/server/src/db/trust-store-db.ts`

Add to `TrustStorePeer` interface (after `publicKey` line 9):
```typescript
  hashDomain: string;
```

Update `addPeer` data param type (line 19) to include `hashDomain`:
```typescript
  addPeer(data: { nickname: string; publicKey: string; hashDomain: string; endpoints: string[]; status?: string; notes?: string | null }): Promise<TrustStorePeer>;
```

Add new method to `TrustStoreDb` interface (after `getPeerByPublicKey` line 23):
```typescript
  getPeerByHashDomain(hashDomain: string): Promise<TrustStorePeer | null>;
```

Add implementation in `createTrustStoreDb` (after the `getPeerByPublicKey` method):
```typescript
    async getPeerByHashDomain(hashDomain) {
      const rows = await db.select().from(trustedPeers).where(eq(trustedPeers.hashDomain, hashDomain)).limit(1);
      return rows[0] ?? null;
    },
```

**Step 4: Update mock TrustStoreDb**

File: `gateway/server/src/db/test-helpers.ts`

Add `hashDomain` to the `TrustStorePeer` construction in `addPeer` (after `publicKey` line 21):
```typescript
        hashDomain: data.hashDomain ?? '',
```

Update the `addPeer` data parameter type to accept optional `hashDomain`:
Check that the mock's `addPeer` data type matches the interface.

Add `getPeerByHashDomain` method (after `getPeerByPublicKey`):
```typescript
    async getPeerByHashDomain(hashDomain) {
      return peers.find((p) => p.hashDomain === hashDomain) ?? null;
    },
```

**Step 5: Fix all callers of `addPeer` that don't pass `hashDomain`**

Search for all calls to `addPeer` and `trustStoreDb.addPeer`. Add `hashDomain` where it's available (from the contact card). For test mocks where hashDomain isn't important, pass an empty string or compute from the test key.

Key files to update:
- `gateway/server/src/trust-store/routes.ts` — `addPeer` in POST /peers handler (line 126-132) — get `hashDomain` from the contact card: `card.hash_domain`
- `gateway/server/src/peer-rpc/routes.ts` — `addPeer` in /peer-rpc/invite handler (line 70-76) — get `hashDomain` from the card: `card.hash_domain`
- All test files that call `mockDb.addPeer(...)` — add `hashDomain: ''` or a test value

**Step 6: Run all tests**

Run: `cd gateway/server && npx vitest run`
Expected: ALL tests pass

**Step 7: Commit**

```
feat: add hashDomain column to node_identity and trusted_peers
```

---

## Task 4: Identity service — compute and store hash domain

Update `ensureIdentity` to compute and store the hash domain. Update `getIdentity` to include it in the return value (so the contact card gets it). Update the `IdentityDb` interface.

**Files:**
- Modify: `gateway/server/src/identity/service.ts`
- Modify: `gateway/server/src/db/identity-db.ts`
- Modify: `gateway/server/src/identity/routes.test.ts` (update mocks)

**Step 1: Update IdentityDb interface**

File: `gateway/server/src/identity/service.ts` (lines 6-10)

Add `hashDomain` to `getIdentity` return type:
```typescript
  getIdentity(): Promise<{ nickname: string; publicKey: string; hashDomain: string; privateKeyEncrypted: string; encryptionIv: string } | null>;
```

Add `hashDomain` to `createIdentity` data param:
```typescript
  createIdentity(data: { nickname: string; publicKey: string; hashDomain: string; privateKeyEncrypted: string; encryptionIv: string }): Promise<void>;
```

**Step 2: Update ensureIdentity to compute hashDomain**

File: `gateway/server/src/identity/service.ts` — `ensureIdentity` method (lines 41-56)

After `formatPublicKey` (line 47), add:
```typescript
      const hashDomain = computeHashDomain(formattedPublicKey);
```

Update `createIdentity` call to include `hashDomain`:
```typescript
      await db.createIdentity({
        nickname: DEFAULT_NICKNAME,
        publicKey: formattedPublicKey,
        hashDomain,
        privateKeyEncrypted: encrypted,
        encryptionIv: iv,
      });
```

Add import at top:
```typescript
import { computeHashDomain } from '../crypto/hash-domain.js';
```

**Step 3: Update identity-db.ts**

File: `gateway/server/src/db/identity-db.ts`

The real database adapter must include `hashDomain` in the select and insert queries. Ensure the `createIdentity` values include `hashDomain` and the `getIdentity` select returns it.

**Step 4: Update identity route tests**

File: `gateway/server/src/identity/routes.test.ts`

Update mock `IdentityDb` to include `hashDomain` in the returned identity row.

**Step 5: Run all tests**

Run: `cd gateway/server && npx vitest run`
Expected: ALL tests pass

**Step 6: Commit**

```
feat: compute and store hashDomain in identity service
```

---

## Task 5: Add internal resolve endpoint

Add `GET /internal/resolve/:hashDomain` to the trust store routes. This endpoint returns the peer's endpoint URL for a given hash domain, used by the outbound proxy.

**Files:**
- Modify: `gateway/server/src/trust-store/routes.ts`
- Modify: `gateway/server/src/trust-store/routes.test.ts`

**Step 1: Write the failing tests**

Add to `gateway/server/src/trust-store/routes.test.ts`:

```typescript
test('GET /internal/resolve/:hashDomain returns peer endpoint when found', async () => {
  const app = await buildTestApp();

  await mockDb.addPeer({
    nickname: 'test-peer',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://localhost:9999'],
    status: 'trusted',
  });

  const response = await app.inject({
    method: 'GET',
    url: '/internal/resolve/abcd1234',
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  const body = response.json();
  expect(body.endpoint).toBe('http://localhost:9999');
  expect(body.publicKey).toBe('ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=');
});

test('GET /internal/resolve/:hashDomain returns 404 when not found', async () => {
  const app = await buildTestApp();

  const response = await app.inject({
    method: 'GET',
    url: '/internal/resolve/deadbeef',
  });

  await app.close();
  expect(response.statusCode).toBe(404);
});

test('GET /internal/resolve/:hashDomain returns 403 for non-trusted peer', async () => {
  const app = await buildTestApp();

  await mockDb.addPeer({
    nickname: 'pending-peer',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://localhost:9999'],
    status: 'pending_inbound',
  });

  const response = await app.inject({
    method: 'GET',
    url: '/internal/resolve/abcd1234',
  });

  await app.close();
  expect(response.statusCode).toBe(403);
});

test('GET /internal/resolve/:hashDomain does not require authentication', async () => {
  const app = await buildTestApp();

  const response = await app.inject({
    method: 'GET',
    url: '/internal/resolve/deadbeef',
  });

  await app.close();
  expect(response.statusCode).toBe(404);
});
```

**Step 2: Run tests to verify they fail**

Run: `cd gateway/server && npx vitest run src/trust-store/routes.test.ts`
Expected: FAIL — 404 for unknown route

**Step 3: Add the endpoint**

File: `gateway/server/src/trust-store/routes.ts`

Add after the existing `GET /internal/peers/:publicKey` handler (after line 86), inside `registerTrustStoreRoutes` but before the `protectedRoutes` register:

```typescript
  app.get('/internal/resolve/:hashDomain', async (request, reply) => {
    const { hashDomain } = request.params as { hashDomain: string };
    const peer = await trustStoreDb.getPeerByHashDomain(hashDomain);

    if (!peer) {
      return reply.status(404).send({ error: 'Peer not found' });
    }

    if (peer.status !== 'trusted') {
      return reply.status(403).send({ error: `Peer status is '${peer.status}', not trusted` });
    }

    const endpoint = peer.endpoints[0];

    if (!endpoint) {
      return reply.status(404).send({ error: 'Peer has no endpoints' });
    }

    return { endpoint, publicKey: peer.publicKey, nickname: peer.nickname };
  });
```

**Step 4: Run tests to verify they pass**

Run: `cd gateway/server && npx vitest run src/trust-store/routes.test.ts`
Expected: ALL tests pass

**Step 5: Commit**

```
feat: add internal resolve endpoint for hash domain lookup
```

---

## Task 6: Outbound proxy plugin

Create a Fastify plugin that intercepts requests with `Host: *.idknet`, resolves the peer via the trust store, signs the request, and forwards to the peer's real endpoint.

**Files:**
- Create: `gateway/server/src/proxy/outbound.ts`
- Create: `gateway/server/src/proxy/outbound.test.ts`

**Step 1: Write the failing tests**

File: `gateway/server/src/proxy/outbound.test.ts`

```typescript
import { test, expect, beforeEach, afterEach, vi } from 'vitest';
import Fastify from 'fastify';
import { registerOutboundProxy } from './outbound.js';
import type { IdentityService } from '../identity/service.js';
import { createMockTrustStoreDb } from '../db/test-helpers.js';

let mockDb: ReturnType<typeof createMockTrustStoreDb>;
let mockIdentityService: IdentityService;

beforeEach(() => {
  mockDb = createMockTrustStoreDb();
  mockIdentityService = {
    async ensureIdentity() {},
    async getIdentity() {
      return {
        nickname: 'my-node',
        publicKey: 'ed25519:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=',
        contactCard: {
          version: 2 as const,
          nickname: 'my-node',
          public_key: 'ed25519:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=',
          hash_domain: '00000000',
          endpoints: ['http://localhost:8080'],
        },
      };
    },
    async updateNickname() {},
    async signRequest() {
      return { 'X-IDK-Signature': 'mock-sig', 'X-IDK-PublicKey': 'mock-key' };
    },
  };
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function buildTestApp(ownHashDomain: string) {
  const app = Fastify();
  await app.register(registerOutboundProxy, {
    trustStoreDb: mockDb,
    identityService: mockIdentityService,
    ownHashDomain,
  });
  await app.ready();
  return app;
}

test('proxies request to peer endpoint for *.idknet host', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
    new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } }),
  );

  await mockDb.addPeer({
    nickname: 'bob',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://bob-real-endpoint:8080'],
    status: 'trusted',
  });

  const app = await buildTestApp('99999999');

  const response = await app.inject({
    method: 'GET',
    url: '/some/path',
    headers: { host: 'abcd1234.idknet' },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(globalThis.fetch).toHaveBeenCalledTimes(1);

  const [fetchUrl] = vi.mocked(globalThis.fetch).mock.calls[0];
  expect(fetchUrl).toBe('http://bob-real-endpoint:8080/some/path');
});

test('adds idk-net signing headers when proxying', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
    new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }),
  );

  await mockDb.addPeer({
    nickname: 'bob',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://bob:8080'],
    status: 'trusted',
  });

  const app = await buildTestApp('99999999');

  await app.inject({
    method: 'GET',
    url: '/test',
    headers: { host: 'abcd1234.idknet' },
  });

  await app.close();
  const [, fetchOpts] = vi.mocked(globalThis.fetch).mock.calls[0];
  const headers = (fetchOpts as RequestInit).headers as Record<string, string>;
  expect(headers['X-IDK-Signature']).toBe('mock-sig');
  expect(headers['X-IDK-PublicKey']).toBe('mock-key');
});

test('preserves original Host header when proxying', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
    new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }),
  );

  await mockDb.addPeer({
    nickname: 'bob',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://bob:8080'],
    status: 'trusted',
  });

  const app = await buildTestApp('99999999');

  await app.inject({
    method: 'GET',
    url: '/test',
    headers: { host: 'abcd1234.idknet' },
  });

  await app.close();
  const [, fetchOpts] = vi.mocked(globalThis.fetch).mock.calls[0];
  const headers = (fetchOpts as RequestInit).headers as Record<string, string>;
  expect(headers['Host']).toBe('abcd1234.idknet');
});

test('returns 502 when peer has no endpoints', async () => {
  await mockDb.addPeer({
    nickname: 'bob',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: [],
    status: 'trusted',
  });

  const app = await buildTestApp('99999999');

  const response = await app.inject({
    method: 'GET',
    url: '/test',
    headers: { host: 'abcd1234.idknet' },
  });

  await app.close();
  expect(response.statusCode).toBe(502);
});

test('returns 502 when peer not found', async () => {
  const app = await buildTestApp('99999999');

  const response = await app.inject({
    method: 'GET',
    url: '/test',
    headers: { host: 'deadbeef.idknet' },
  });

  await app.close();
  expect(response.statusCode).toBe(502);
});

test('does not proxy non-.idknet hosts', async () => {
  const app = await buildTestApp('99999999');

  // This should 404 (no routes registered besides the proxy hook)
  const response = await app.inject({
    method: 'GET',
    url: '/test',
    headers: { host: 'example.com' },
  });

  await app.close();
  expect(response.statusCode).toBe(404);
});

test('does not proxy own hash domain', async () => {
  const app = await buildTestApp('abcd1234');

  const response = await app.inject({
    method: 'GET',
    url: '/test',
    headers: { host: 'abcd1234.idknet' },
  });

  await app.close();
  // Should fall through to normal routing (404 since no other routes)
  expect(response.statusCode).toBe(404);
});
```

**Step 2: Run tests to verify they fail**

Run: `cd gateway/server && npx vitest run src/proxy/outbound.test.ts`
Expected: FAIL — module not found

**Step 3: Implement the outbound proxy**

File: `gateway/server/src/proxy/outbound.ts`

```typescript
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import fp from 'fastify-plugin';
import type { TrustStoreDb } from '../db/trust-store-db.js';
import type { IdentityService } from '../identity/service.js';

const IDKNET_SUFFIX = '.idknet';

interface OutboundProxyOptions {
  trustStoreDb: TrustStoreDb;
  identityService: IdentityService;
  ownHashDomain: string;
}

/**
 * Parse the hash domain from an .idknet Host header.
 * Handles both bare hash (abcd1234.idknet) and service subdomain (svc.abcd1234.idknet).
 * Used by the outbound proxy to identify the target peer.
 *
 * @complexity O(1)
 */
function parseIdknetHost(host: string): { hashDomain: string; service?: string } | null {
  // Strip port if present
  const hostOnly = host.split(':')[0];

  if (!hostOnly.endsWith(IDKNET_SUFFIX)) return null;

  const withoutSuffix = hostOnly.slice(0, -IDKNET_SUFFIX.length);
  const parts = withoutSuffix.split('.');

  if (parts.length === 1) {
    return { hashDomain: parts[0] };
  }

  if (parts.length === 2) {
    return { hashDomain: parts[1], service: parts[0] };
  }

  return null;
}

/**
 * Fastify plugin that intercepts requests with Host: *.idknet headers,
 * resolves the peer, signs the request, and proxies to the peer's real endpoint.
 * Requests to own hash domain pass through for normal inbound routing.
 * Used by the gateway to enable transparent peer-to-peer communication.
 *
 * @complexity O(1) per request plus network round-trip
 */
async function outboundProxyPlugin(app: FastifyInstance, options: OutboundProxyOptions): Promise<void> {
  const { trustStoreDb, identityService, ownHashDomain } = options;

  app.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
    const host = request.headers.host;

    if (!host) return;

    const parsed = parseIdknetHost(host);

    if (!parsed) return;

    // Don't proxy requests to our own hash domain — let them fall through to normal routing
    if (parsed.hashDomain === ownHashDomain) return;

    const peer = await trustStoreDb.getPeerByHashDomain(parsed.hashDomain);

    if (!peer || peer.status !== 'trusted') {
      return reply.status(502).send({ error: 'Peer not found or not trusted' });
    }

    const endpoint = peer.endpoints[0];

    if (!endpoint) {
      return reply.status(502).send({ error: 'Peer has no endpoints' });
    }

    // Read the request body
    let body: string | null = null;

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      const chunks: Buffer[] = [];

      for await (const chunk of request.raw) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }

      body = Buffer.concat(chunks).toString('utf-8');
    }

    // Sign the request
    const signedHeaders = await identityService.signRequest(request.method, request.url, body);

    // Build outbound headers — preserve original Host, add signing
    const outboundHeaders: Record<string, string> = {
      Host: host,
      ...signedHeaders,
    };

    if (request.headers['content-type']) {
      outboundHeaders['Content-Type'] = request.headers['content-type'] as string;
    }

    // Forward to peer's real endpoint
    const targetUrl = `${endpoint}${request.url}`;

    try {
      const peerResponse = await fetch(targetUrl, {
        method: request.method,
        headers: outboundHeaders,
        body,
      });

      reply.status(peerResponse.status);

      for (const [key, value] of peerResponse.headers.entries()) {
        if (key.toLowerCase() !== 'transfer-encoding') {
          reply.header(key, value);
        }
      }

      const responseBody = await peerResponse.text();
      return reply.send(responseBody);
    } catch {
      return reply.status(502).send({ error: 'Failed to reach peer' });
    }
  });
}

export const registerOutboundProxy = fp(outboundProxyPlugin, {
  name: 'outbound-proxy',
});
```

Note: This requires the `fastify-plugin` package. Install it:

Run: `cd gateway/server && npm install fastify-plugin`

**Step 4: Run tests to verify they pass**

Run: `cd gateway/server && npx vitest run src/proxy/outbound.test.ts`
Expected: PASS (all tests)

**Step 5: Commit**

```
feat: add outbound proxy plugin for .idknet peer requests
```

---

## Task 7: Wire outbound proxy into gateway app

Register the outbound proxy plugin in `buildApp` and compute `ownHashDomain` at startup.

**Files:**
- Modify: `gateway/server/src/app.ts`
- Modify: `gateway/server/src/index.ts`

**Step 1: Update GatewayOptions**

File: `gateway/server/src/app.ts`

Add `ownHashDomain` to the `GatewayOptions` interface (line 14-21):

```typescript
export interface GatewayOptions {
  guestbookUrl: string;
  staticDir: string;
  jwtSecret: string;
  authDb: AuthDb;
  identityService: IdentityService;
  trustStoreDb: TrustStoreDb;
  ownHashDomain: string;
}
```

**Step 2: Register the outbound proxy plugin**

File: `gateway/server/src/app.ts`

Add import at top:
```typescript
import { registerOutboundProxy } from './proxy/outbound.js';
```

Register the plugin *before* other route registrations (after the static files plugin, before auth routes) so the onRequest hook fires first:

```typescript
  app.register(registerOutboundProxy, {
    trustStoreDb: options.trustStoreDb,
    identityService: options.identityService,
    ownHashDomain: options.ownHashDomain,
  });
```

**Step 3: Compute ownHashDomain at startup**

File: `gateway/server/src/index.ts`

Add import:
```typescript
import { computeHashDomain } from './crypto/hash-domain.js';
```

After `identityService.ensureIdentity()` (line 33), compute the hash domain:

```typescript
  const identity = await identityService.getIdentity();
  const ownHashDomain = identity ? computeHashDomain(identity.publicKey) : '';
  console.log(`Node hash domain: ${ownHashDomain}.idknet`);
```

Pass it to `buildApp`:
```typescript
  const app = buildApp({
    guestbookUrl: GUESTBOOK_URL,
    staticDir: STATIC_DIR,
    jwtSecret: JWT_SECRET,
    authDb,
    identityService,
    trustStoreDb,
    ownHashDomain,
  });
```

**Step 4: Update app tests (if any use buildApp)**

Any tests that call `buildApp` will need to pass `ownHashDomain: ''` or a test value.

**Step 5: Run all tests**

Run: `cd gateway/server && npx vitest run`
Expected: ALL tests pass

**Step 6: Commit**

```
feat: wire outbound proxy into gateway app
```

---

## Task 8: Add CoreDNS container to Docker Compose

Add a CoreDNS container with a wildcard `*.idknet` rule. Configure other services to use it as their DNS server.

**Files:**
- Modify: `docker-compose.yml`
- Create: `dns/Corefile`
- Create: `dns/idknet.db`

**Step 1: Create CoreDNS configuration**

File: `dns/Corefile`

```
idknet {
    file /etc/coredns/idknet.db
    log
}

. {
    forward . 8.8.8.8 8.8.4.4
    log
}
```

File: `dns/idknet.db`

```
$ORIGIN idknet.
@       IN SOA  ns.idknet. admin.idknet. 1 3600 300 604800 60
        IN NS   ns.idknet.
ns      IN A    172.20.0.2

; Wildcard: all *.idknet resolves to the gateway container
*       IN A    172.20.0.10
@       IN A    172.20.0.10
```

Note: The IP `172.20.0.10` must match the gateway's static IP in the Docker network. We'll assign static IPs in the compose file.

**Step 2: Update docker-compose.yml**

Add a custom network with a fixed subnet, the DNS service, static IPs, and `dns:` config on service containers:

```yaml
services:
  dns:
    image: coredns/coredns:1.12.0
    volumes:
      - ./dns/Corefile:/etc/coredns/Corefile:ro
      - ./dns/idknet.db:/etc/coredns/idknet.db:ro
    command: ["-conf", "/etc/coredns/Corefile"]
    networks:
      idknet:
        ipv4_address: 172.20.0.2

  gateway:
    build:
      context: .
      dockerfile: gateway/Dockerfile
    ports:
      - "${IDK_PORT:-8080}:8080"
    environment:
      - GUESTBOOK_URL=http://guestbook:3001
      - GATEWAY_PORT=8080
      - NODE_URL=${IDK_NODE_URL:-http://host.docker.internal:${IDK_PORT:-8080}}
      - DATABASE_URL=postgres://idk:${IDK_GATEWAY_DB_PASSWORD:-idk}@gateway-db:5432/${IDK_GATEWAY_DB:-idk_gateway}
      - JWT_SECRET=${IDK_JWT_SECRET:-change-me-in-production-minimum-32-chars}
    depends_on:
      gateway-db:
        condition: service_healthy
      dns:
        condition: service_started
    dns:
      - 172.20.0.2
    networks:
      idknet:
        ipv4_address: 172.20.0.10

  gateway-db:
    image: postgres:16-alpine
    environment:
      - POSTGRES_USER=idk
      - POSTGRES_PASSWORD=${IDK_GATEWAY_DB_PASSWORD:-idk}
      - POSTGRES_DB=${IDK_GATEWAY_DB:-idk_gateway}
    volumes:
      - gateway_postgres_data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U idk"]
      interval: 5s
      timeout: 5s
      retries: 5
    networks:
      idknet:

  guestbook:
    build:
      context: .
      dockerfile: services/guestbook/Dockerfile
    environment:
      - GUESTBOOK_PORT=3001
      - DATABASE_URL=postgres://idk:${IDK_GUESTBOOK_DB_PASSWORD:-idk}@guestbook-db:5432/${IDK_GUESTBOOK_DB:-idk_guestbook}
      - JWT_SECRET=${IDK_JWT_SECRET:-change-me-in-production-minimum-32-chars}
    depends_on:
      guestbook-db:
        condition: service_healthy
      dns:
        condition: service_started
    dns:
      - 172.20.0.2
    networks:
      idknet:

  guestbook-db:
    image: postgres:16-alpine
    environment:
      - POSTGRES_USER=idk
      - POSTGRES_PASSWORD=${IDK_GUESTBOOK_DB_PASSWORD:-idk}
      - POSTGRES_DB=${IDK_GUESTBOOK_DB:-idk_guestbook}
    volumes:
      - guestbook_postgres_data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U idk"]
      interval: 5s
      timeout: 5s
      retries: 5
    networks:
      idknet:

networks:
  idknet:
    driver: bridge
    ipam:
      config:
        - subnet: 172.20.0.0/24

volumes:
  gateway_postgres_data:
  guestbook_postgres_data:
```

**Step 3: Verify DNS resolution**

Run: `docker compose up -d dns gateway gateway-db`
Then: `docker compose exec gateway nslookup anything.idknet 172.20.0.2`
Expected: Resolves to `172.20.0.10`

**Step 4: Commit**

```
feat: add CoreDNS container with wildcard .idknet resolution
```

---

## Task 9: End-to-end validation

Test the full flow: one node's guestbook writes to another node's guestbook via `<hash>.idknet`.

**Step 1: Start two node instances**

Use two Docker Compose projects (as described in HANDOFF.md):

```bash
# Node A
cd wt-v2-architecture
docker compose -p idk-a up --build -d

# Node B (from peer-test worktree, synced to same code)
cd ../wt-peer-test
docker compose -p idk-b up --build -d
```

**Step 2: Set up accounts and exchange contact cards**

1. Set up accounts on both nodes via browser
2. Get Node A's contact card: `GET /identity` — note the `hash_domain` field
3. On Node B, add Node A as a peer (paste contact card)
4. On Node A, accept the inbound invite

**Step 3: Test DNS resolution inside Docker**

```bash
docker compose -p idk-a exec gateway nslookup <node-b-hash>.idknet
```

Expected: Resolves to `172.20.0.10` (gateway IP within idk-a's network)

**Step 4: Test outbound proxy**

From inside Node A's guestbook container (or via curl from gateway):

```bash
docker compose -p idk-a exec gateway \
  curl -v http://<node-b-hash>.idknet/guestbook/entries
```

This should:
1. DNS resolve to the local gateway
2. Gateway sees it's a peer hash domain → outbound proxy
3. Signs the request, forwards to Node B's real endpoint
4. Node B's gateway verifies signature, proxies to guestbook
5. Returns guestbook entries

**Step 5: Document results and commit**

```
test: validate end-to-end .idknet DNS overlay with two nodes
```

---

## Task Summary

| # | Task | Files | Tests |
|---|------|-------|-------|
| 1 | `computeHashDomain` utility | 2 new | 3 |
| 2 | Contact card v2 | 2 modified | ~13 |
| 3 | Database schema + migration | 4 modified, 1 generated | existing pass |
| 4 | Identity service hash domain | 3 modified | existing pass |
| 5 | Internal resolve endpoint | 2 modified | 4 new |
| 6 | Outbound proxy plugin | 2 new, 1 package | 7 |
| 7 | Wire proxy into app | 2 modified | existing pass |
| 8 | CoreDNS container | 3 new/modified | manual DNS test |
| 9 | E2E validation | 0 | manual integration |
