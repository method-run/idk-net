# Slice 4: Identity and Peer Trust — Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Give the gateway a cryptographic Ed25519 identity and a trust store for managing peers, with a Settings UI for viewing identity and adding/removing peers.

**Architecture:** The gateway generates an Ed25519 key pair on first boot, encrypts the private key at rest with AES-256-GCM, and stores it in gateway-db. A trust store manages peers (trusted/blocked). New API routes expose identity and peer CRUD. The gateway client gets a Settings page with identity display, QR code, and peer management.

**Tech Stack:** @noble/ed25519, Node.js crypto (AES-256-GCM, scrypt), Drizzle ORM, Fastify 5, React 19, qrcode (client-side QR generation).

---

### Task 1: Install gateway server dependency

**Files:**
- Modify: `gateway/server/package.json`

**Step 1: Install @noble/ed25519**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture && npm install @noble/ed25519 --workspace=@idk-net/gateway
```

**Step 2: Verify package.json**

Run:
```bash
cat gateway/server/package.json
```

Expected: `@noble/ed25519` in dependencies.

**Step 3: Commit**

```bash
git add gateway/server/package.json package-lock.json
git commit -m "feat: add @noble/ed25519 dependency to gateway"
```

---

### Task 2: Ed25519 key generation module

**Files:**
- Create: `gateway/server/src/crypto/keys.ts`
- Create: `gateway/server/src/crypto/keys.test.ts`

Ported from v1 `src/identity/keys.ts`. Generates Ed25519 key pairs and formats public keys as `"ed25519:<base64>"`.

**Step 1: Write the failing tests**

Create `gateway/server/src/crypto/keys.test.ts`:

```typescript
import { test, expect } from 'vitest';
import { generateKeyPair, generateKeyPairFromSeed, formatPublicKey, parsePublicKey } from './keys.js';

test('generateKeyPair produces 32-byte public key and 64-byte private key', async () => {
  const { publicKey, privateKey } = await generateKeyPair();
  expect(publicKey.length).toBe(32);
  expect(privateKey.length).toBe(64);
});

test('generateKeyPairFromSeed is deterministic', async () => {
  const seed = new Uint8Array(32).fill(42);
  const pair1 = await generateKeyPairFromSeed(seed);
  const pair2 = await generateKeyPairFromSeed(seed);
  expect(Buffer.from(pair1.publicKey)).toEqual(Buffer.from(pair2.publicKey));
  expect(Buffer.from(pair1.privateKey)).toEqual(Buffer.from(pair2.privateKey));
});

test('generateKeyPairFromSeed rejects wrong seed length', async () => {
  const badSeed = new Uint8Array(16);
  await expect(generateKeyPairFromSeed(badSeed)).rejects.toThrow('Seed must be 32 bytes');
});

test('formatPublicKey produces ed25519: prefixed string', async () => {
  const { publicKey } = await generateKeyPair();
  const formatted = formatPublicKey(publicKey);
  expect(formatted).toMatch(/^ed25519:.+$/);
});

test('parsePublicKey round-trips with formatPublicKey', async () => {
  const { publicKey } = await generateKeyPair();
  const formatted = formatPublicKey(publicKey);
  const parsed = parsePublicKey(formatted);
  expect(Buffer.from(parsed)).toEqual(Buffer.from(publicKey));
});

test('parsePublicKey rejects invalid prefix', () => {
  expect(() => parsePublicKey('rsa:abc')).toThrow('must start with "ed25519:"');
});

test('parsePublicKey rejects invalid base64', () => {
  expect(() => parsePublicKey('ed25519:!!invalid!!')).toThrow('invalid base64');
});

test('parsePublicKey rejects wrong key length', () => {
  const shortKey = Buffer.from(new Uint8Array(16)).toString('base64');
  expect(() => parsePublicKey(`ed25519:${shortKey}`)).toThrow('must be 32 bytes');
});
```

**Step 2: Run tests to verify they fail**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture/gateway/server && npx vitest run src/crypto/keys.test.ts
```
Expected: FAIL — module not found.

**Step 3: Write the implementation**

Create `gateway/server/src/crypto/keys.ts`:

```typescript
import * as ed from '@noble/ed25519';

export interface KeyPair {
  publicKey: Uint8Array;
  privateKey: Uint8Array;
}

const KEY_PREFIX = 'ed25519:';
// Ed25519 produces 32-byte public keys and uses 32-byte seeds.
const PUBLIC_KEY_SIZE = 32;
const SEED_SIZE = 32;
// Private key is seed concatenated with public key.
const PRIVATE_KEY_SIZE = 64;

/**
 * Generate a new random Ed25519 key pair for node identity.
 * Creates cryptographically secure keys that uniquely identify this node.
 * Used during first-boot identity initialization.
 *
 * @complexity O(1) — elliptic curve scalar multiplication
 */
export async function generateKeyPair(): Promise<KeyPair> {
  const seed = ed.utils.randomSecretKey();
  return generateKeyPairFromSeed(seed);
}

/**
 * Generate a deterministic key pair from a 32-byte seed.
 * Enables reproducible keys for testing — same seed always yields same keys.
 * Used in tests to create predictable identities.
 *
 * @complexity O(1) — elliptic curve scalar multiplication
 */
export async function generateKeyPairFromSeed(seed: Uint8Array): Promise<KeyPair> {
  if (seed.length !== SEED_SIZE) {
    throw new Error(`Seed must be ${SEED_SIZE} bytes`);
  }

  const publicKey = await ed.getPublicKeyAsync(seed);

  const privateKey = new Uint8Array(PRIVATE_KEY_SIZE);
  privateKey.set(seed);
  privateKey.set(publicKey, SEED_SIZE);

  return { publicKey, privateKey };
}

/**
 * Format public key as human-readable string for storage and sharing.
 * Prefix identifies the algorithm, enabling future multi-algorithm support.
 * Used when storing keys in the database or generating contact cards.
 *
 * @complexity O(1)
 */
export function formatPublicKey(publicKey: Uint8Array): string {
  const base64 = Buffer.from(publicKey).toString('base64');
  return `${KEY_PREFIX}${base64}`;
}

/**
 * Parse a formatted public key string back to raw bytes.
 * Validates prefix and base64 encoding to catch malformed keys early.
 * Used when receiving public keys from peers or the database.
 *
 * @complexity O(1)
 */
export function parsePublicKey(formatted: string): Uint8Array {
  if (!formatted.startsWith(KEY_PREFIX)) {
    throw new Error(`Invalid public key format: must start with "${KEY_PREFIX}"`);
  }

  const base64 = formatted.slice(KEY_PREFIX.length);
  let bytes: Uint8Array;

  try {
    bytes = new Uint8Array(Buffer.from(base64, 'base64'));
  } catch {
    throw new Error('Invalid public key: invalid base64 encoding');
  }

  const reEncoded = Buffer.from(bytes).toString('base64');

  if (reEncoded !== base64) {
    throw new Error('Invalid public key: invalid base64 encoding');
  }

  if (bytes.length !== PUBLIC_KEY_SIZE) {
    throw new Error(`Invalid public key: must be ${PUBLIC_KEY_SIZE} bytes`);
  }

  return bytes;
}
```

**Step 4: Run tests to verify they pass**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture/gateway/server && npx vitest run src/crypto/keys.test.ts
```
Expected: 8 tests PASS.

**Step 5: Commit**

```bash
git add gateway/server/src/crypto/keys.ts gateway/server/src/crypto/keys.test.ts
git commit -m "feat: add Ed25519 key generation module"
```

---

### Task 3: Private key encryption module

**Files:**
- Create: `gateway/server/src/crypto/encryption.ts`
- Create: `gateway/server/src/crypto/encryption.test.ts`

Ported from v1 `src/identity/crypto.ts`. AES-256-GCM encryption with scrypt key derivation.

**Step 1: Write the failing tests**

Create `gateway/server/src/crypto/encryption.test.ts`:

```typescript
import { test, expect } from 'vitest';
import { encryptPrivateKey, decryptPrivateKey } from './encryption.js';

const TEST_SECRET = 'test-secret-minimum-32-characters-long!!';

test('encrypt then decrypt round-trips correctly', () => {
  const privateKey = new Uint8Array(64).fill(42);
  const encrypted = encryptPrivateKey(privateKey, TEST_SECRET);

  expect(encrypted).toHaveProperty('encrypted');
  expect(encrypted).toHaveProperty('iv');
  expect(typeof encrypted.encrypted).toBe('string');
  expect(typeof encrypted.iv).toBe('string');

  const decrypted = decryptPrivateKey(encrypted, TEST_SECRET);
  expect(Buffer.from(decrypted)).toEqual(Buffer.from(privateKey));
});

test('encrypting same key twice produces different ciphertext', () => {
  const privateKey = new Uint8Array(64).fill(42);
  const enc1 = encryptPrivateKey(privateKey, TEST_SECRET);
  const enc2 = encryptPrivateKey(privateKey, TEST_SECRET);
  expect(enc1.encrypted).not.toBe(enc2.encrypted);
  expect(enc1.iv).not.toBe(enc2.iv);
});

test('decryption with wrong secret throws', () => {
  const privateKey = new Uint8Array(64).fill(42);
  const encrypted = encryptPrivateKey(privateKey, TEST_SECRET);
  expect(() => decryptPrivateKey(encrypted, 'wrong-secret-that-is-also-long-enough!!')).toThrow();
});
```

**Step 2: Run tests to verify they fail**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture/gateway/server && npx vitest run src/crypto/encryption.test.ts
```
Expected: FAIL — module not found.

**Step 3: Write the implementation**

Create `gateway/server/src/crypto/encryption.ts`:

```typescript
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';

// Fixed salt ensures consistent key derivation across restarts.
const SALT = 'idk-net-identity-v1';
// AES-256 requires 256-bit (32-byte) keys.
const KEY_LENGTH = 32;
// GCM recommends 96-bit (12-byte) IVs for optimal security.
const IV_LENGTH = 12;
// GCM authentication tag — 128 bits is the maximum and recommended size.
const AUTH_TAG_LENGTH = 16;

export interface EncryptedData {
  encrypted: string;
  iv: string;
}

/**
 * Derive an encryption key from a server secret using scrypt.
 *
 * @complexity O(scrypt) — intentionally slow for key derivation
 */
function deriveKey(secret: string): Buffer {
  return scryptSync(secret, SALT, KEY_LENGTH);
}

/**
 * Encrypt a private key for secure database storage.
 * Uses AES-256-GCM with random IV — ensures encrypted output differs each time.
 * Used when storing the node's Ed25519 private key in gateway-db.
 *
 * @complexity O(scrypt + aes)
 */
export function encryptPrivateKey(privateKey: Uint8Array, secret: string): EncryptedData {
  const key = deriveKey(secret);
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(privateKey), cipher.final(), cipher.getAuthTag()]);

  return {
    encrypted: encrypted.toString('base64'),
    iv: iv.toString('base64'),
  };
}

/**
 * Decrypt a private key retrieved from database storage.
 * Authenticates ciphertext — throws if secret is wrong or data tampered.
 * Used when loading the node's Ed25519 private key from gateway-db.
 *
 * @complexity O(scrypt + aes)
 */
export function decryptPrivateKey(encryptedData: EncryptedData, secret: string): Uint8Array {
  const key = deriveKey(secret);
  const iv = Buffer.from(encryptedData.iv, 'base64');
  const encrypted = Buffer.from(encryptedData.encrypted, 'base64');

  const authTag = encrypted.subarray(encrypted.length - AUTH_TAG_LENGTH);
  const ciphertext = encrypted.subarray(0, encrypted.length - AUTH_TAG_LENGTH);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);

  return new Uint8Array(decrypted);
}
```

**Step 4: Run tests to verify they pass**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture/gateway/server && npx vitest run src/crypto/encryption.test.ts
```
Expected: 3 tests PASS.

**Step 5: Commit**

```bash
git add gateway/server/src/crypto/encryption.ts gateway/server/src/crypto/encryption.test.ts
git commit -m "feat: add AES-256-GCM private key encryption module"
```

---

### Task 4: Contact card module

**Files:**
- Create: `gateway/server/src/crypto/contact-card.ts`
- Create: `gateway/server/src/crypto/contact-card.test.ts`

Ported from v1 `src/identity/contact-card.ts`. Simplified for Slice 4 — no optional fields (email, tls_fingerprint, share_id) yet.

**Step 1: Write the failing tests**

Create `gateway/server/src/crypto/contact-card.test.ts`:

```typescript
import { test, expect } from 'vitest';
import { createContactCard, validateContactCard, type ContactCard } from './contact-card.js';

test('createContactCard produces valid structure', () => {
  const card = createContactCard({
    nickname: 'my-node',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
  });

  expect(card.version).toBe(1);
  expect(card.nickname).toBe('my-node');
  expect(card.public_key).toBe('ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=');
  expect(card.endpoints).toEqual([]);
});

test('validateContactCard returns no errors for valid card', () => {
  const card: ContactCard = {
    version: 1,
    nickname: 'test-node',
    public_key: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    endpoints: [],
  };
  expect(validateContactCard(card)).toEqual([]);
});

test('validateContactCard rejects non-object', () => {
  const errors = validateContactCard('not an object');
  expect(errors).toContain('Contact card must be an object');
});

test('validateContactCard rejects missing version', () => {
  const errors = validateContactCard({ nickname: 'x', public_key: 'ed25519:abc', endpoints: [] });
  expect(errors.some((e: string) => e.includes('version'))).toBe(true);
});

test('validateContactCard rejects unsupported version', () => {
  const errors = validateContactCard({ version: 99, nickname: 'x', public_key: 'ed25519:abc', endpoints: [] });
  expect(errors.some((e: string) => e.includes('Unsupported version'))).toBe(true);
});

test('validateContactCard rejects missing nickname', () => {
  const errors = validateContactCard({ version: 1, public_key: 'ed25519:abc', endpoints: [] });
  expect(errors.some((e: string) => e.includes('nickname'))).toBe(true);
});

test('validateContactCard rejects missing public_key', () => {
  const errors = validateContactCard({ version: 1, nickname: 'x', endpoints: [] });
  expect(errors.some((e: string) => e.includes('public_key'))).toBe(true);
});

test('validateContactCard rejects invalid public_key prefix', () => {
  const errors = validateContactCard({ version: 1, nickname: 'x', public_key: 'rsa:abc', endpoints: [] });
  expect(errors.some((e: string) => e.includes('Invalid public_key format'))).toBe(true);
});

test('validateContactCard rejects missing endpoints', () => {
  const errors = validateContactCard({ version: 1, nickname: 'x', public_key: 'ed25519:abc' });
  expect(errors.some((e: string) => e.includes('endpoints'))).toBe(true);
});

test('validateContactCard rejects non-array endpoints', () => {
  const errors = validateContactCard({ version: 1, nickname: 'x', public_key: 'ed25519:abc', endpoints: 'nope' });
  expect(errors.some((e: string) => e.includes('endpoints must be an array'))).toBe(true);
});

test('validateContactCard collects multiple errors', () => {
  const errors = validateContactCard({});
  expect(errors.length).toBeGreaterThan(1);
});
```

**Step 2: Run tests to verify they fail**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture/gateway/server && npx vitest run src/crypto/contact-card.test.ts
```
Expected: FAIL — module not found.

**Step 3: Write the implementation**

Create `gateway/server/src/crypto/contact-card.ts`:

```typescript
export interface ContactCard {
  version: 1;
  nickname: string;
  public_key: string;
  endpoints: string[];
}

const SUPPORTED_VERSIONS = [1];

/**
 * Create a contact card from the node's identity for sharing with peers.
 * Contact cards are the primary mechanism for peer discovery and trust establishment.
 * Used by the identity API route to build the shareable card.
 *
 * @complexity O(1)
 */
export function createContactCard(identity: { nickname: string; publicKey: string }): ContactCard {
  return {
    version: 1,
    nickname: identity.nickname,
    public_key: identity.publicKey,
    endpoints: [],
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

  if (!('endpoints' in c)) {
    errors.push('Missing endpoints');
  } else if (!Array.isArray(c.endpoints)) {
    errors.push('endpoints must be an array');
  }

  return errors;
}
```

**Step 4: Run tests to verify they pass**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture/gateway/server && npx vitest run src/crypto/contact-card.test.ts
```
Expected: 11 tests PASS.

**Step 5: Commit**

```bash
git add gateway/server/src/crypto/contact-card.ts gateway/server/src/crypto/contact-card.test.ts
git commit -m "feat: add contact card creation and validation"
```

---

### Task 5: Database schema and migration

**Files:**
- Modify: `gateway/server/src/db/schema.ts`
- Create: `gateway/server/src/db/schema.test.ts` (update existing)

Add `nodeIdentity` and `trustedPeers` tables to the existing schema file.

**Step 1: Write the failing tests**

The existing `gateway/server/src/db/schema.test.ts` tests `ownerCredentials`. Add tests for the new tables. If the test file doesn't exist, create it. If it exists, add to it.

Create or update `gateway/server/src/db/schema.test.ts`:

```typescript
import { test, expect } from 'vitest';
import { ownerCredentials, nodeIdentity, trustedPeers } from './schema.js';

test('ownerCredentials table has expected columns', () => {
  const columns = Object.keys(ownerCredentials);
  expect(columns).toContain('id');
  expect(columns).toContain('username');
  expect(columns).toContain('passwordHash');
  expect(columns).toContain('createdAt');
});

test('nodeIdentity table has expected columns', () => {
  const columns = Object.keys(nodeIdentity);
  expect(columns).toContain('id');
  expect(columns).toContain('nickname');
  expect(columns).toContain('publicKey');
  expect(columns).toContain('privateKeyEncrypted');
  expect(columns).toContain('encryptionIv');
  expect(columns).toContain('createdAt');
});

test('trustedPeers table has expected columns', () => {
  const columns = Object.keys(trustedPeers);
  expect(columns).toContain('id');
  expect(columns).toContain('nickname');
  expect(columns).toContain('publicKey');
  expect(columns).toContain('endpoints');
  expect(columns).toContain('status');
  expect(columns).toContain('notes');
  expect(columns).toContain('addedAt');
  expect(columns).toContain('lastSeen');
});
```

**Step 2: Run tests to verify they fail**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture/gateway/server && npx vitest run src/db/schema.test.ts
```
Expected: FAIL — `nodeIdentity` and `trustedPeers` not exported.

**Step 3: Add tables to schema.ts**

Add to the existing `gateway/server/src/db/schema.ts` (after the `ownerCredentials` export):

```typescript
import { pgTable, uuid, varchar, text, timestamp, jsonb } from 'drizzle-orm/pg-core';

/**
 * Stores hashed credentials for the node owner.
 * Single-row table for first-boot password setup and login verification.
 * Used by auth routes to validate login attempts.
 *
 * @complexity O(1) per query (single row)
 */
export const ownerCredentials = pgTable('owner_credentials', {
  id: uuid('id').primaryKey().defaultRandom(),
  username: varchar('username', { length: 255 }).notNull().default('owner'),
  passwordHash: varchar('password_hash', { length: 255 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Stores the node's Ed25519 cryptographic identity.
 * Single-row table — key pair generated on first boot.
 * Used by the identity service to sign requests and generate contact cards.
 *
 * @complexity O(1) per query (single row)
 */
export const nodeIdentity = pgTable('node_identity', {
  id: uuid('id').primaryKey().defaultRandom(),
  nickname: varchar('nickname', { length: 64 }).notNull().default('my-node'),
  publicKey: text('public_key').notNull().unique(),
  privateKeyEncrypted: text('private_key_encrypted').notNull(),
  encryptionIv: text('encryption_iv').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Stores peers that the node owner has added to the trust store.
 * Each peer is identified by their Ed25519 public key.
 * Used by the trust store routes for peer CRUD and by auth middleware for access checks (Slice 5).
 *
 * @complexity O(1) per query (indexed on public_key)
 */
export const trustedPeers = pgTable('trusted_peers', {
  id: uuid('id').primaryKey().defaultRandom(),
  nickname: varchar('nickname', { length: 64 }).notNull(),
  publicKey: text('public_key').notNull().unique(),
  endpoints: jsonb('endpoints').notNull().$type<string[]>().default([]),
  status: varchar('status', { length: 20 }).notNull().default('trusted'),
  notes: text('notes'),
  addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
  lastSeen: timestamp('last_seen', { withTimezone: true }),
});
```

Note: Replace the entire file — the import line changes to include `jsonb` and `text`.

**Step 4: Run tests to verify they pass**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture/gateway/server && npx vitest run src/db/schema.test.ts
```
Expected: 3 tests PASS.

**Step 5: Generate migration**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture/gateway/server && npx drizzle-kit generate
```
Expected: New migration file with `CREATE TABLE "node_identity"` and `CREATE TABLE "trusted_peers"`.

**Step 6: Verify migration SQL**

Read the generated migration file and verify it contains both CREATE TABLE statements with expected columns.

**Step 7: Commit**

```bash
git add gateway/server/src/db/schema.ts gateway/server/src/db/schema.test.ts gateway/server/drizzle/
git commit -m "feat: add node_identity and trusted_peers schema and migration"
```

---

### Task 6: Identity service

**Files:**
- Create: `gateway/server/src/identity/service.ts`
- Create: `gateway/server/src/identity/service.test.ts`

The identity service manages the node's key pair. Uses an `IdentityDb` interface for mock-friendly testing.

**Step 1: Write the failing tests**

Create `gateway/server/src/identity/service.test.ts`:

```typescript
import { test, expect, beforeEach } from 'vitest';
import { createIdentityService, type IdentityDb } from './service.js';

const TEST_SECRET = 'test-secret-minimum-32-characters-long!!';

function createMockDb(): IdentityDb & { _stored: any } {
  let stored: { nickname: string; publicKey: string; privateKeyEncrypted: string; encryptionIv: string } | null = null;
  return {
    get _stored() { return stored; },
    async getIdentity() {
      return stored;
    },
    async createIdentity(data) {
      stored = { ...data };
    },
    async updateNickname(nickname: string) {
      if (stored) stored.nickname = nickname;
    },
  };
}

let mockDb: ReturnType<typeof createMockDb>;

beforeEach(() => {
  mockDb = createMockDb();
});

test('ensureIdentity creates identity on first call', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  expect(mockDb._stored).not.toBeNull();
  expect(mockDb._stored.publicKey).toMatch(/^ed25519:/);
  expect(mockDb._stored.privateKeyEncrypted).toBeTruthy();
  expect(mockDb._stored.encryptionIv).toBeTruthy();
});

test('ensureIdentity does not overwrite existing identity', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  const firstKey = mockDb._stored.publicKey;
  await service.ensureIdentity();
  expect(mockDb._stored.publicKey).toBe(firstKey);
});

test('getIdentity returns public identity and contact card', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  const identity = await service.getIdentity();
  expect(identity).not.toBeNull();
  expect(identity!.nickname).toBe('my-node');
  expect(identity!.publicKey).toMatch(/^ed25519:/);
  expect(identity!.contactCard.version).toBe(1);
  expect(identity!.contactCard.public_key).toBe(identity!.publicKey);
});

test('getIdentity returns null when no identity exists', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  const identity = await service.getIdentity();
  expect(identity).toBeNull();
});

test('updateNickname changes the nickname', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  await service.updateNickname('new-name');
  expect(mockDb._stored.nickname).toBe('new-name');
});
```

**Step 2: Run tests to verify they fail**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture/gateway/server && npx vitest run src/identity/service.test.ts
```
Expected: FAIL — module not found.

**Step 3: Write the implementation**

Create `gateway/server/src/identity/service.ts`:

```typescript
import { generateKeyPair, formatPublicKey } from '../crypto/keys.js';
import { encryptPrivateKey } from '../crypto/encryption.js';
import { createContactCard, type ContactCard } from '../crypto/contact-card.js';

export interface IdentityDb {
  getIdentity(): Promise<{ nickname: string; publicKey: string; privateKeyEncrypted: string; encryptionIv: string } | null>;
  createIdentity(data: { nickname: string; publicKey: string; privateKeyEncrypted: string; encryptionIv: string }): Promise<void>;
  updateNickname(nickname: string): Promise<void>;
}

export interface PublicIdentity {
  nickname: string;
  publicKey: string;
  contactCard: ContactCard;
}

export interface IdentityService {
  ensureIdentity(): Promise<void>;
  getIdentity(): Promise<PublicIdentity | null>;
  updateNickname(nickname: string): Promise<void>;
}

/**
 * Create the identity service for managing the node's Ed25519 key pair.
 * Generates a key pair on first boot and encrypts the private key at rest.
 * Used by the gateway entry point and identity API routes.
 *
 * @complexity O(1)
 */
export function createIdentityService(options: { db: IdentityDb; encryptionSecret: string }): IdentityService {
  const { db, encryptionSecret } = options;

  return {
    async ensureIdentity() {
      const existing = await db.getIdentity();

      if (existing) return;

      const { publicKey, privateKey } = await generateKeyPair();
      const formattedPublicKey = formatPublicKey(publicKey);
      const { encrypted, iv } = encryptPrivateKey(privateKey, encryptionSecret);

      await db.createIdentity({
        nickname: 'my-node',
        publicKey: formattedPublicKey,
        privateKeyEncrypted: encrypted,
        encryptionIv: iv,
      });
    },

    async getIdentity() {
      const row = await db.getIdentity();

      if (!row) return null;

      const contactCard = createContactCard({
        nickname: row.nickname,
        publicKey: row.publicKey,
      });

      return {
        nickname: row.nickname,
        publicKey: row.publicKey,
        contactCard,
      };
    },

    async updateNickname(nickname: string) {
      await db.updateNickname(nickname);
    },
  };
}
```

**Step 4: Run tests to verify they pass**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture/gateway/server && npx vitest run src/identity/service.test.ts
```
Expected: 5 tests PASS.

**Step 5: Commit**

```bash
git add gateway/server/src/identity/service.ts gateway/server/src/identity/service.test.ts
git commit -m "feat: add identity service with key generation and contact card"
```

---

### Task 7: Identity and trust store DB adapters

**Files:**
- Create: `gateway/server/src/db/identity-db.ts`
- Create: `gateway/server/src/db/identity-db.test.ts`
- Create: `gateway/server/src/db/trust-store-db.ts`
- Create: `gateway/server/src/db/trust-store-db.test.ts`

Drizzle-backed adapters implementing the `IdentityDb` and `TrustStoreDb` interfaces.

**Step 1: Write the failing identity-db test**

Create `gateway/server/src/db/identity-db.test.ts`:

```typescript
import { test, expect } from 'vitest';
import { createIdentityDb } from './identity-db.js';

test('createIdentityDb returns object with expected methods', () => {
  const fakeDb = {} as any;
  const identityDb = createIdentityDb(fakeDb);
  expect(typeof identityDb.getIdentity).toBe('function');
  expect(typeof identityDb.createIdentity).toBe('function');
  expect(typeof identityDb.updateNickname).toBe('function');
});
```

**Step 2: Run test, verify it fails**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture/gateway/server && npx vitest run src/db/identity-db.test.ts
```

**Step 3: Write identity-db adapter**

Create `gateway/server/src/db/identity-db.ts`:

```typescript
import { eq } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { nodeIdentity } from './schema.js';
import type { IdentityDb } from '../identity/service.js';
import type * as schema from './schema.js';

/**
 * Create a Drizzle-backed IdentityDb adapter.
 * Translates the IdentityDb interface into Drizzle ORM queries.
 * Used by the entry point to wire the real database into the identity service.
 *
 * @complexity O(1)
 */
export function createIdentityDb(db: PostgresJsDatabase<typeof schema>): IdentityDb {
  return {
    async getIdentity() {
      const rows = await db.select().from(nodeIdentity).limit(1);

      if (rows.length === 0) return null;

      return {
        nickname: rows[0].nickname,
        publicKey: rows[0].publicKey,
        privateKeyEncrypted: rows[0].privateKeyEncrypted,
        encryptionIv: rows[0].encryptionIv,
      };
    },

    async createIdentity(data) {
      await db.insert(nodeIdentity).values(data);
    },

    async updateNickname(nickname: string) {
      const rows = await db.select({ id: nodeIdentity.id }).from(nodeIdentity).limit(1);

      if (rows.length > 0) {
        await db.update(nodeIdentity).set({ nickname }).where(eq(nodeIdentity.id, rows[0].id));
      }
    },
  };
}
```

**Step 4: Run test, verify it passes**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture/gateway/server && npx vitest run src/db/identity-db.test.ts
```

**Step 5: Write the failing trust-store-db test**

Create `gateway/server/src/db/trust-store-db.test.ts`:

```typescript
import { test, expect } from 'vitest';
import { createTrustStoreDb } from './trust-store-db.js';

test('createTrustStoreDb returns object with expected methods', () => {
  const fakeDb = {} as any;
  const trustStoreDb = createTrustStoreDb(fakeDb);
  expect(typeof trustStoreDb.listPeers).toBe('function');
  expect(typeof trustStoreDb.addPeer).toBe('function');
  expect(typeof trustStoreDb.updatePeer).toBe('function');
  expect(typeof trustStoreDb.removePeer).toBe('function');
  expect(typeof trustStoreDb.getPeerByPublicKey).toBe('function');
});
```

**Step 6: Run test, verify it fails**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture/gateway/server && npx vitest run src/db/trust-store-db.test.ts
```

**Step 7: Write trust-store-db adapter**

Create `gateway/server/src/db/trust-store-db.ts`:

```typescript
import { eq, desc } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { trustedPeers } from './schema.js';
import type * as schema from './schema.js';

export interface TrustStorePeer {
  id: string;
  nickname: string;
  publicKey: string;
  endpoints: string[];
  status: string;
  notes: string | null;
  addedAt: Date;
  lastSeen: Date | null;
}

export interface TrustStoreDb {
  listPeers(): Promise<TrustStorePeer[]>;
  addPeer(data: { nickname: string; publicKey: string; endpoints: string[] }): Promise<TrustStorePeer>;
  updatePeer(id: string, data: { status?: string; nickname?: string; notes?: string | null }): Promise<TrustStorePeer | null>;
  removePeer(id: string): Promise<boolean>;
  getPeerByPublicKey(publicKey: string): Promise<TrustStorePeer | null>;
}

/**
 * Create a Drizzle-backed TrustStoreDb adapter.
 * Translates the TrustStoreDb interface into Drizzle ORM queries.
 * Used by the entry point to wire the real database into the trust store routes.
 *
 * @complexity O(1)
 */
export function createTrustStoreDb(db: PostgresJsDatabase<typeof schema>): TrustStoreDb {
  return {
    async listPeers() {
      return db.select().from(trustedPeers).orderBy(desc(trustedPeers.addedAt));
    },

    async addPeer(data) {
      const [peer] = await db.insert(trustedPeers).values(data).returning();
      return peer;
    },

    async updatePeer(id, data) {
      const [peer] = await db
        .update(trustedPeers)
        .set(data)
        .where(eq(trustedPeers.id, id))
        .returning();
      return peer ?? null;
    },

    async removePeer(id) {
      const result = await db.delete(trustedPeers).where(eq(trustedPeers.id, id)).returning();
      return result.length > 0;
    },

    async getPeerByPublicKey(publicKey) {
      const rows = await db.select().from(trustedPeers).where(eq(trustedPeers.publicKey, publicKey)).limit(1);
      return rows[0] ?? null;
    },
  };
}
```

**Step 8: Run test, verify it passes**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture/gateway/server && npx vitest run src/db/trust-store-db.test.ts
```

**Step 9: Run all gateway tests**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture/gateway/server && npx vitest run
```
Expected: All tests pass.

**Step 10: Commit**

```bash
git add gateway/server/src/db/identity-db.ts gateway/server/src/db/identity-db.test.ts gateway/server/src/db/trust-store-db.ts gateway/server/src/db/trust-store-db.test.ts
git commit -m "feat: add Drizzle-backed identity and trust store DB adapters"
```

---

### Task 8: Identity API routes

**Files:**
- Create: `gateway/server/src/identity/routes.ts`
- Create: `gateway/server/src/identity/routes.test.ts`

**Step 1: Write the failing tests**

Create `gateway/server/src/identity/routes.test.ts`:

```typescript
import { test, expect, beforeEach } from 'vitest';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { registerIdentityRoutes } from './routes.js';
import { createIdentityService, type IdentityDb } from './service.js';

const JWT_SECRET = 'test-secret-minimum-32-characters-long!!';

function createMockDb(): IdentityDb {
  let stored: { nickname: string; publicKey: string; privateKeyEncrypted: string; encryptionIv: string } | null = null;
  return {
    async getIdentity() { return stored; },
    async createIdentity(data) { stored = { ...data }; },
    async updateNickname(nickname: string) { if (stored) stored.nickname = nickname; },
  };
}

let mockDb: IdentityDb;
let identityService: ReturnType<typeof createIdentityService>;

beforeEach(async () => {
  mockDb = createMockDb();
  identityService = createIdentityService({ db: mockDb, encryptionSecret: JWT_SECRET });
  await identityService.ensureIdentity();
});

async function buildTestApp() {
  const app = Fastify();
  await app.register(cookie);
  await app.register(jwt, { secret: JWT_SECRET });
  await app.register(async (app) => {
    await registerIdentityRoutes(app, identityService);
  });
  await app.ready();
  return app;
}

test('GET /identity without auth returns 401', async () => {
  const app = await buildTestApp();
  const response = await app.inject({ method: 'GET', url: '/identity' });
  await app.close();
  expect(response.statusCode).toBe(401);
});

test('GET /identity with auth returns identity and contact card', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'GET',
    url: '/identity',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  const body = response.json();
  expect(body.nickname).toBe('my-node');
  expect(body.publicKey).toMatch(/^ed25519:/);
  expect(body.contactCard.version).toBe(1);
});

test('PUT /identity/nickname without auth returns 401', async () => {
  const app = await buildTestApp();
  const response = await app.inject({
    method: 'PUT',
    url: '/identity/nickname',
    payload: { nickname: 'new-name' },
  });
  await app.close();
  expect(response.statusCode).toBe(401);
});

test('PUT /identity/nickname with auth updates nickname', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'PUT',
    url: '/identity/nickname',
    cookies: { idk_session: token },
    payload: { nickname: 'new-name' },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json().ok).toBe(true);
});

test('PUT /identity/nickname with empty nickname returns 400', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'PUT',
    url: '/identity/nickname',
    cookies: { idk_session: token },
    payload: { nickname: '' },
  });

  await app.close();
  expect(response.statusCode).toBe(400);
});
```

**Step 2: Run tests to verify they fail**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture/gateway/server && npx vitest run src/identity/routes.test.ts
```

**Step 3: Write the implementation**

Create `gateway/server/src/identity/routes.ts`:

```typescript
import type { FastifyInstance } from 'fastify';
import type { IdentityService } from './service.js';

// Cookie name matching gateway's session cookie.
const SESSION_COOKIE = 'idk_session';

/**
 * Register identity API routes on the Fastify instance.
 * Provides GET /identity and PUT /identity/nickname with JWT verification.
 * Used by buildApp to mount identity endpoints.
 *
 * @complexity O(1) per route registration
 */
export async function registerIdentityRoutes(app: FastifyInstance, identityService: IdentityService): Promise<void> {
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

  app.get('/identity', async () => {
    return identityService.getIdentity();
  });

  app.put('/identity/nickname', async (request, reply) => {
    const { nickname } = request.body as { nickname: string };

    if (!nickname?.trim()) {
      return reply.status(400).send({ error: 'Nickname is required' });
    }

    await identityService.updateNickname(nickname.trim());

    return { ok: true };
  });
}
```

**Step 4: Run tests to verify they pass**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture/gateway/server && npx vitest run src/identity/routes.test.ts
```
Expected: 5 tests PASS.

**Step 5: Commit**

```bash
git add gateway/server/src/identity/routes.ts gateway/server/src/identity/routes.test.ts
git commit -m "feat: add identity API routes"
```

---

### Task 9: Trust store API routes

**Files:**
- Create: `gateway/server/src/trust-store/routes.ts`
- Create: `gateway/server/src/trust-store/routes.test.ts`

**Step 1: Write the failing tests**

Create `gateway/server/src/trust-store/routes.test.ts`:

```typescript
import { test, expect, beforeEach } from 'vitest';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { registerTrustStoreRoutes } from './routes.js';
import type { TrustStoreDb, TrustStorePeer } from '../db/trust-store-db.js';

const JWT_SECRET = 'test-secret-minimum-32-characters-long!!';

function createMockDb(): TrustStoreDb & { _peers: TrustStorePeer[] } {
  const peers: TrustStorePeer[] = [];
  return {
    _peers: peers,
    async listPeers() {
      return [...peers].sort((a, b) => b.addedAt.getTime() - a.addedAt.getTime());
    },
    async addPeer(data) {
      const peer: TrustStorePeer = {
        id: crypto.randomUUID(),
        nickname: data.nickname,
        publicKey: data.publicKey,
        endpoints: data.endpoints,
        status: 'trusted',
        notes: null,
        addedAt: new Date(),
        lastSeen: null,
      };
      peers.push(peer);
      return peer;
    },
    async updatePeer(id, data) {
      const peer = peers.find((p) => p.id === id);
      if (!peer) return null;
      if (data.status !== undefined) peer.status = data.status;
      if (data.nickname !== undefined) peer.nickname = data.nickname;
      if (data.notes !== undefined) peer.notes = data.notes;
      return peer;
    },
    async removePeer(id) {
      const idx = peers.findIndex((p) => p.id === id);
      if (idx === -1) return false;
      peers.splice(idx, 1);
      return true;
    },
    async getPeerByPublicKey(publicKey) {
      return peers.find((p) => p.publicKey === publicKey) ?? null;
    },
  };
}

let mockDb: ReturnType<typeof createMockDb>;

beforeEach(() => {
  mockDb = createMockDb();
});

async function buildTestApp() {
  const app = Fastify();
  await app.register(cookie);
  await app.register(jwt, { secret: JWT_SECRET });
  await app.register(async (app) => {
    await registerTrustStoreRoutes(app, mockDb);
  });
  await app.ready();
  return app;
}

const VALID_CONTACT_CARD = {
  version: 1,
  nickname: 'alice',
  public_key: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
  endpoints: ['192.168.1.50:8080'],
};

test('GET /peers without auth returns 401', async () => {
  const app = await buildTestApp();
  const response = await app.inject({ method: 'GET', url: '/peers' });
  await app.close();
  expect(response.statusCode).toBe(401);
});

test('GET /peers with auth returns empty list', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'GET',
    url: '/peers',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual([]);
});

test('POST /peers adds peer from valid contact card', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'POST',
    url: '/peers',
    cookies: { idk_session: token },
    payload: { contactCard: VALID_CONTACT_CARD },
  });

  await app.close();
  expect(response.statusCode).toBe(201);
  const peer = response.json();
  expect(peer.nickname).toBe('alice');
  expect(peer.publicKey).toBe('ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=');
  expect(peer.status).toBe('trusted');
});

test('POST /peers rejects invalid contact card', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'POST',
    url: '/peers',
    cookies: { idk_session: token },
    payload: { contactCard: { version: 1, nickname: 'bob' } },
  });

  await app.close();
  expect(response.statusCode).toBe(400);
});

test('POST /peers rejects duplicate public key', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  await app.inject({
    method: 'POST',
    url: '/peers',
    cookies: { idk_session: token },
    payload: { contactCard: VALID_CONTACT_CARD },
  });

  const response = await app.inject({
    method: 'POST',
    url: '/peers',
    cookies: { idk_session: token },
    payload: { contactCard: VALID_CONTACT_CARD },
  });

  await app.close();
  expect(response.statusCode).toBe(409);
});

test('PUT /peers/:id updates peer status', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const createResponse = await app.inject({
    method: 'POST',
    url: '/peers',
    cookies: { idk_session: token },
    payload: { contactCard: VALID_CONTACT_CARD },
  });
  const peer = createResponse.json();

  const response = await app.inject({
    method: 'PUT',
    url: `/peers/${peer.id}`,
    cookies: { idk_session: token },
    payload: { status: 'blocked' },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json().status).toBe('blocked');
});

test('PUT /peers/:id returns 404 for unknown id', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'PUT',
    url: '/peers/00000000-0000-0000-0000-000000000000',
    cookies: { idk_session: token },
    payload: { status: 'blocked' },
  });

  await app.close();
  expect(response.statusCode).toBe(404);
});

test('DELETE /peers/:id removes peer', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const createResponse = await app.inject({
    method: 'POST',
    url: '/peers',
    cookies: { idk_session: token },
    payload: { contactCard: VALID_CONTACT_CARD },
  });
  const peer = createResponse.json();

  const response = await app.inject({
    method: 'DELETE',
    url: `/peers/${peer.id}`,
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json().ok).toBe(true);
});

test('DELETE /peers/:id returns 404 for unknown id', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'DELETE',
    url: '/peers/00000000-0000-0000-0000-000000000000',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(404);
});
```

**Step 2: Run tests to verify they fail**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture/gateway/server && npx vitest run src/trust-store/routes.test.ts
```

**Step 3: Write the implementation**

Create `gateway/server/src/trust-store/routes.ts`:

```typescript
import type { FastifyInstance } from 'fastify';
import { validateContactCard, type ContactCard } from '../crypto/contact-card.js';
import type { TrustStoreDb } from '../db/trust-store-db.js';

// Cookie name matching gateway's session cookie.
const SESSION_COOKIE = 'idk_session';

/**
 * Register trust store API routes on the Fastify instance.
 * Provides CRUD for peers with JWT verification.
 * Used by buildApp to mount trust store endpoints.
 *
 * @complexity O(1) per route registration
 */
export async function registerTrustStoreRoutes(app: FastifyInstance, trustStoreDb: TrustStoreDb): Promise<void> {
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
}
```

**Step 4: Run tests to verify they pass**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture/gateway/server && npx vitest run src/trust-store/routes.test.ts
```
Expected: 10 tests PASS.

**Step 5: Commit**

```bash
git add gateway/server/src/trust-store/routes.ts gateway/server/src/trust-store/routes.test.ts
git commit -m "feat: add trust store API routes"
```

---

### Task 10: Wire identity and trust store into buildApp

**Files:**
- Modify: `gateway/server/src/app.ts`
- Modify: `gateway/server/src/app.test.ts`
- Modify: `gateway/server/src/index.ts`

**Step 1: Update app.test.ts with new tests**

Add tests that verify the new routes are accessible through buildApp. The existing tests use a `createMockDb()` for AuthDb. Add mock identity service and trust store.

Add to the existing test file after the current tests:

```typescript
// At the top, add these imports:
import { createIdentityService, type IdentityDb } from './identity/service.js';
import type { TrustStoreDb, TrustStorePeer } from './db/trust-store-db.js';

// Add mock factories:
function createMockIdentityDb(): IdentityDb {
  let stored: any = null;
  return {
    async getIdentity() { return stored; },
    async createIdentity(data) { stored = { ...data }; },
    async updateNickname(nickname) { if (stored) stored.nickname = nickname; },
  };
}

function createMockTrustStoreDb(): TrustStoreDb {
  const peers: TrustStorePeer[] = [];
  return {
    async listPeers() { return peers; },
    async addPeer(data) {
      const peer: TrustStorePeer = { id: crypto.randomUUID(), ...data, status: 'trusted', notes: null, addedAt: new Date(), lastSeen: null };
      peers.push(peer);
      return peer;
    },
    async updatePeer(id, data) {
      const peer = peers.find(p => p.id === id);
      if (!peer) return null;
      Object.assign(peer, data);
      return peer;
    },
    async removePeer(id) {
      const idx = peers.findIndex(p => p.id === id);
      if (idx === -1) return false;
      peers.splice(idx, 1);
      return true;
    },
    async getPeerByPublicKey(pk) { return peers.find(p => p.publicKey === pk) ?? null; },
  };
}
```

Add new tests:

```typescript
test('GET /identity with auth returns identity', async () => {
  const identityDb = createMockIdentityDb();
  const identityService = createIdentityService({ db: identityDb, encryptionSecret: JWT_SECRET });
  await identityService.ensureIdentity();

  const app = buildApp({
    guestbookUrl: upstreamUrl,
    staticDir: sharedStaticDir,
    jwtSecret: JWT_SECRET,
    authDb: createMockDb(),
    identityService,
    trustStoreDb: createMockTrustStoreDb(),
  });

  await app.ready();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'GET',
    url: '/identity',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json().publicKey).toMatch(/^ed25519:/);
});

test('GET /peers with auth returns empty list', async () => {
  const app = buildApp({
    guestbookUrl: upstreamUrl,
    staticDir: sharedStaticDir,
    jwtSecret: JWT_SECRET,
    authDb: createMockDb(),
    identityService: createIdentityService({ db: createMockIdentityDb(), encryptionSecret: JWT_SECRET }),
    trustStoreDb: createMockTrustStoreDb(),
  });

  await app.ready();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'GET',
    url: '/peers',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual([]);
});
```

**Step 2: Run tests to verify they fail**

The new tests pass `identityService` and `trustStoreDb` to `buildApp`, but `GatewayOptions` doesn't accept those yet.

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture/gateway/server && npx vitest run src/app.test.ts
```

**Step 3: Update buildApp**

Update `gateway/server/src/app.ts` to accept identity service and trust store:

```typescript
import Fastify from 'fastify';
import proxy from '@fastify/http-proxy';
import fastifyStatic from '@fastify/static';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { registerAuthRoutes, type AuthDb } from './auth/routes.js';
import { createAuthMiddleware } from './auth/middleware.js';
import { registerIdentityRoutes } from './identity/routes.js';
import type { IdentityService } from './identity/service.js';
import { registerTrustStoreRoutes } from './trust-store/routes.js';
import type { TrustStoreDb } from './db/trust-store-db.js';

export interface GatewayOptions {
  guestbookUrl: string;
  staticDir: string;
  jwtSecret: string;
  authDb: AuthDb;
  identityService: IdentityService;
  trustStoreDb: TrustStoreDb;
}

/**
 * Build the gateway Fastify app with auth, identity, trust store, static files, and proxy.
 * Factory function separating app construction from server startup.
 * Used by the entry point and tests.
 *
 * @complexity O(1)
 */
export function buildApp(options: GatewayOptions) {
  const app = Fastify();

  app.register(cookie);
  app.register(jwt, { secret: options.jwtSecret });

  app.register(fastifyStatic, {
    root: options.staticDir,
  });

  app.register(async function authPlugin(app) {
    await registerAuthRoutes(app, options.authDb);
  });

  app.register(async function identityPlugin(app) {
    await registerIdentityRoutes(app, options.identityService);
  });

  app.register(async function trustStorePlugin(app) {
    await registerTrustStoreRoutes(app, options.trustStoreDb);
  });

  app.register(async function protectedProxy(app) {
    const middleware = createAuthMiddleware(app);

    app.register(proxy, {
      upstream: options.guestbookUrl,
      prefix: '/guestbook',
      preHandler: middleware,
    });
  });

  return app;
}
```

**Step 4: Update existing tests to pass the new required options**

The existing 4 tests in `app.test.ts` call `buildApp` without `identityService` and `trustStoreDb`. Update them to include these. Every `buildApp({...})` call needs the new fields. Use the mock factories created in Step 1.

For the existing tests, add these to every `buildApp` call:

```typescript
identityService: createIdentityService({ db: createMockIdentityDb(), encryptionSecret: JWT_SECRET }),
trustStoreDb: createMockTrustStoreDb(),
```

**Step 5: Run tests to verify they pass**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture/gateway/server && npx vitest run src/app.test.ts
```
Expected: All tests pass (existing 4 + new 2).

**Step 6: Update index.ts**

Update `gateway/server/src/index.ts` to create identity service and trust store, and call `ensureIdentity()`:

```typescript
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';
import { createDbClient } from './db/client.js';
import { createAuthDb } from './db/auth-db.js';
import { createIdentityDb } from './db/identity-db.js';
import { createTrustStoreDb } from './db/trust-store-db.js';
import { createIdentityService } from './identity/service.js';
import { runMigrations } from './db/migrate.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

const GATEWAY_PORT = parseInt(process.env.GATEWAY_PORT || '8080', 10);
const GUESTBOOK_URL = process.env.GUESTBOOK_URL || 'http://localhost:3001';
const STATIC_DIR = process.env.STATIC_DIR || join(__dirname, '../../client/dist');
const DATABASE_URL = process.env.DATABASE_URL || 'postgres://idk:idk@localhost:5432/idk_gateway';
const JWT_SECRET = process.env.JWT_SECRET || 'change-me-in-production-minimum-32-chars!!';
const HOST = '0.0.0.0';

async function main() {
  console.log('Running database migrations...');
  await runMigrations(DATABASE_URL);
  console.log('Migrations complete.');

  const { db, close: closeDb } = createDbClient(DATABASE_URL);
  const authDb = createAuthDb(db);
  const identityDb = createIdentityDb(db);
  const trustStoreDb = createTrustStoreDb(db);
  const identityService = createIdentityService({ db: identityDb, encryptionSecret: JWT_SECRET });

  console.log('Ensuring node identity...');
  await identityService.ensureIdentity();
  console.log('Identity ready.');

  const app = buildApp({
    guestbookUrl: GUESTBOOK_URL,
    staticDir: STATIC_DIR,
    jwtSecret: JWT_SECRET,
    authDb,
    identityService,
    trustStoreDb,
  });

  app.addHook('onClose', async () => {
    await closeDb();
  });

  app.listen({ port: GATEWAY_PORT, host: HOST }, (err, address) => {

    if (err) {
      app.log.error(err);
      process.exit(1);
    }

    console.log(`Gateway listening at ${address}`);
  });
}

main().catch((err) => {
  console.error('Failed to start gateway:', err);
  process.exit(1);
});
```

**Step 7: Run all gateway tests**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture/gateway/server && npx vitest run
```
Expected: All tests pass.

**Step 8: Commit**

```bash
git add gateway/server/src/app.ts gateway/server/src/app.test.ts gateway/server/src/index.ts
git commit -m "feat: wire identity and trust store into gateway buildApp"
```

---

### Task 11: Install gateway client dependency and update UI

**Files:**
- Modify: `gateway/client/package.json`
- Modify: `gateway/client/src/App.tsx`
- Modify: `gateway/client/src/pages/Dashboard.tsx`
- Create: `gateway/client/src/pages/Settings.tsx`

**Step 1: Install qrcode**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture/gateway/client && npm install qrcode @types/qrcode
```

Note: `qrcode` provides `QRCode.toDataURL()` for generating QR code images client-side.

**Step 2: Update App.tsx**

Add `'settings'` to the Page type and render the Settings component:

```typescript
import { useState, useEffect } from 'react';
import { Setup } from './pages/Setup.tsx';
import { Login } from './pages/Login.tsx';
import { Dashboard } from './pages/Dashboard.tsx';
import { Settings } from './pages/Settings.tsx';

type Page = 'loading' | 'setup' | 'login' | 'dashboard' | 'settings';

export function App() {
  const [page, setPage] = useState<Page>('loading');

  async function checkAuthStatus() {
    const response = await fetch('/auth/status');
    const { setup, loggedIn } = await response.json();

    if (!setup) {
      setPage('setup');
    } else if (!loggedIn) {
      setPage('login');
    } else {
      setPage('dashboard');
    }
  }

  useEffect(() => {
    checkAuthStatus();
  }, []);

  if (page === 'loading') {
    return <main><p>Loading...</p></main>;
  }

  if (page === 'setup') {
    return <Setup onSetupComplete={checkAuthStatus} />;
  }

  if (page === 'login') {
    return <Login onLoginSuccess={checkAuthStatus} />;
  }

  if (page === 'settings') {
    return <Settings onBack={() => setPage('dashboard')} onLogout={checkAuthStatus} />;
  }

  return <Dashboard onLogout={checkAuthStatus} onNavigateSettings={() => setPage('settings')} />;
}
```

**Step 3: Update Dashboard.tsx**

Add Settings navigation:

```typescript
interface DashboardProps {
  onLogout: () => void;
  onNavigateSettings: () => void;
}

export function Dashboard({ onLogout, onNavigateSettings }: DashboardProps) {
  async function handleLogout() {
    await fetch('/auth/logout', { method: 'POST' });
    onLogout();
  }

  return (
    <main>
      <h1>IDK-Net</h1>
      <p>Your personal internet, running at home.</p>
      <nav>
        <a href="/guestbook">Guestbook</a>
        <button onClick={onNavigateSettings}>Settings</button>
      </nav>
      <button onClick={handleLogout}>Log Out</button>
    </main>
  );
}
```

**Step 4: Create Settings.tsx**

Create `gateway/client/src/pages/Settings.tsx`:

```tsx
import { useState, useEffect } from 'react';
import QRCode from 'qrcode';

interface Identity {
  nickname: string;
  publicKey: string;
  contactCard: {
    version: number;
    nickname: string;
    public_key: string;
    endpoints: string[];
  };
}

interface Peer {
  id: string;
  nickname: string;
  publicKey: string;
  status: string;
  addedAt: string;
}

interface SettingsProps {
  onBack: () => void;
  onLogout: () => void;
}

export function Settings({ onBack, onLogout }: SettingsProps) {
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [nickname, setNickname] = useState('');
  const [peers, setPeers] = useState<Peer[]>([]);
  const [peerCardJson, setPeerCardJson] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  async function fetchIdentity() {
    const response = await fetch('/identity');

    if (!response.ok) {
      setError('Failed to load identity');
      return;
    }

    const data = await response.json();
    setIdentity(data);
    setNickname(data.nickname);

    const cardJson = JSON.stringify(data.contactCard, null, 2);
    const dataUrl = await QRCode.toDataURL(cardJson);
    setQrDataUrl(dataUrl);
  }

  async function fetchPeers() {
    const response = await fetch('/peers');

    if (response.ok) {
      setPeers(await response.json());
    }
  }

  useEffect(() => {
    fetchIdentity();
    fetchPeers();
  }, []);

  async function handleSaveNickname() {
    setError('');
    const response = await fetch('/identity/nickname', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname }),
    });

    if (!response.ok) {
      setError('Failed to update nickname');
      return;
    }

    await fetchIdentity();
  }

  async function handleCopyCard() {
    if (!identity) return;

    const cardJson = JSON.stringify(identity.contactCard, null, 2);
    await navigator.clipboard.writeText(cardJson);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function handleAddPeer() {
    setError('');

    let contactCard;

    try {
      contactCard = JSON.parse(peerCardJson);
    } catch {
      setError('Invalid JSON');
      return;
    }

    const response = await fetch('/peers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contactCard }),
    });

    if (!response.ok) {
      const data = await response.json();
      setError(data.error || 'Failed to add peer');
      return;
    }

    setPeerCardJson('');
    await fetchPeers();
  }

  async function handleRemovePeer(id: string) {
    await fetch(`/peers/${id}`, { method: 'DELETE' });
    await fetchPeers();
  }

  async function handleLogout() {
    await fetch('/auth/logout', { method: 'POST' });
    onLogout();
  }

  return (
    <main>
      <h1>Settings</h1>
      <button onClick={onBack}>Back to Dashboard</button>
      <button onClick={handleLogout}>Log Out</button>

      {error && <p role="alert">{error}</p>}

      {identity && (
        <section>
          <h2>Node Identity</h2>

          <label htmlFor="nickname">Nickname</label>
          <input
            id="nickname"
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
          />
          <button onClick={handleSaveNickname}>Save Nickname</button>

          <p><strong>Public Key:</strong> <code>{identity.publicKey}</code></p>

          <h3>Contact Card</h3>
          <pre>{JSON.stringify(identity.contactCard, null, 2)}</pre>
          <button onClick={handleCopyCard}>{copied ? 'Copied!' : 'Copy'}</button>

          {qrDataUrl && <img src={qrDataUrl} alt="Contact card QR code" />}
        </section>
      )}

      <section>
        <h2>Peers</h2>

        {peers.length === 0 ? (
          <p>No peers yet.</p>
        ) : (
          <ul>
            {peers.map((peer) => (
              <li key={peer.id}>
                <strong>{peer.nickname}</strong> — {peer.publicKey.slice(0, 20)}... [{peer.status}]
                <button onClick={() => handleRemovePeer(peer.id)}>Remove</button>
              </li>
            ))}
          </ul>
        )}

        <h3>Add Peer</h3>
        <textarea
          id="peer-card"
          value={peerCardJson}
          onChange={(e) => setPeerCardJson(e.target.value)}
          placeholder="Paste contact card JSON..."
        />
        <button onClick={handleAddPeer}>Add Peer</button>
      </section>
    </main>
  );
}
```

**Step 5: Verify client builds**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture/gateway/client && npm run build
```
Expected: Build succeeds.

**Step 6: Commit**

```bash
git add gateway/client/package.json gateway/client/package-lock.json gateway/client/src/App.tsx gateway/client/src/pages/Dashboard.tsx gateway/client/src/pages/Settings.tsx
git commit -m "feat: add Settings page with identity display, QR code, and peer management"
```

---

### Task 12: Update e2e tests and global setup

**Files:**
- Modify: `e2e/global-setup.ts`
- Modify: `e2e/smoke.spec.ts`

**Step 1: Update global setup**

Add `TRUNCATE node_identity, trusted_peers` to `e2e/global-setup.ts`:

```typescript
import { execSync } from 'node:child_process';

/**
 * Playwright global setup: reset databases before all tests.
 * Truncates all application tables so every test run starts clean.
 * Runs once before the entire test suite via playwright.config.ts globalSetup.
 */
export default function globalSetup() {
  execSync(
    'docker compose exec -T gateway-db psql -U idk -d idk_gateway -c "TRUNCATE owner_credentials, node_identity, trusted_peers"',
    { stdio: 'pipe' },
  );
  execSync(
    'docker compose exec -T guestbook-db psql -U idk -d idk_guestbook -c "TRUNCATE guestbook_entries"',
    { stdio: 'pipe' },
  );
}
```

**Step 2: Add Settings and peer e2e tests**

Add to the end of `e2e/smoke.spec.ts`:

```typescript
test.describe('identity and peers', () => {
  test('view identity on settings page', async ({ page }) => {
    await loginAsOwner(page);

    // Navigate to settings
    await page.click('button:has-text("Settings")');
    await expect(page.locator('h1')).toHaveText('Settings');

    // Should see identity info
    await expect(page.locator('code')).toContainText('ed25519:');
    await expect(page.locator('img[alt="Contact card QR code"]')).toBeVisible();
  });

  test('add and remove peer', async ({ page }) => {
    await loginAsOwner(page);
    await page.click('button:has-text("Settings")');

    // Should show no peers
    await expect(page.locator('text=No peers yet')).toBeVisible();

    // Add a peer
    const contactCard = JSON.stringify({
      version: 1,
      nickname: 'test-peer',
      public_key: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
      endpoints: [],
    });

    await page.fill('#peer-card', contactCard);
    await page.click('button:has-text("Add Peer")');

    // Should see the peer
    await expect(page.locator('li')).toHaveCount(1);
    await expect(page.locator('li')).toContainText('test-peer');

    // Remove the peer
    await page.click('button:has-text("Remove")');
    await expect(page.locator('text=No peers yet')).toBeVisible();
  });
});
```

**Step 3: Commit**

```bash
git add e2e/global-setup.ts e2e/smoke.spec.ts
git commit -m "feat: update e2e tests for identity and peer management"
```

---

### Task 13: Docker build and smoke test

**Files:** None (verification only)

**Step 1: Run all unit tests**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture && npm test
```
Expected: All unit tests pass across both workspaces.

**Step 2: Build and start Docker containers**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture && docker compose down -v && docker compose up -d --build --wait
```
Expected: All 4 containers healthy.

**Step 3: Check gateway logs for identity initialization**

Run:
```bash
docker compose logs gateway | head -20
```
Expected: "Running database migrations...", "Migrations complete.", "Ensuring node identity...", "Identity ready.", "Gateway listening at..."

**Step 4: Run e2e tests**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture && npx playwright test
```
Expected: All tests pass (existing 8 + new 2 = 10).

**Step 5: Run e2e tests again for repeatability**

Run:
```bash
cd /Users/pixelbandito/Code/method-run/idk-net/wt-v2-architecture && npx playwright test
```
Expected: All 10 tests pass on second run.

**Step 6: Commit if any fixups were needed**
