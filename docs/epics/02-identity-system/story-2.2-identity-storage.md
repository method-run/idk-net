# Story 2.2: Identity Storage

**Epic:** 02 - Identity System
**Estimated Effort:** 1 day

---

## Description

Persist the node's identity (nickname + key pair) in the database with the private key encrypted at rest.

---

## Approach: TDD

1. Write test for schema → Red (migration doesn't exist)
2. Create migration → Green
3. Write test for createIdentity → Red
4. Implement creation → Green
5. Write test for getIdentity → Red
6. Implement retrieval → Green
7. Write test for encryption → verify private key is encrypted

---

## Interface Requirements

```typescript
// src/identity/identity.ts

export interface Identity {
  id: number;
  nickname: string;
  publicKey: string;        // Formatted: "ed25519:..."
  privateKey: Uint8Array;   // Decrypted in memory
  createdAt: Date;
}

export interface IdentityService {
  /**
   * Create the node's identity.
   * Can only be called once - subsequent calls throw.
   */
  createIdentity(nickname: string): Promise<Identity>;

  /**
   * Get the current identity.
   * Returns null if identity hasn't been created yet.
   */
  getIdentity(): Promise<Identity | null>;

  /**
   * Check if identity exists.
   */
  hasIdentity(): Promise<boolean>;
}

export function createIdentityService(db: Database, serverSecret: string): IdentityService;
```

---

## Database Schema

```typescript
// src/db/schema/identity.ts
import { pgTable, serial, text, timestamp, bytea } from 'drizzle-orm/pg-core';

export const nodeIdentity = pgTable('node_identity', {
  id: serial('id').primaryKey(),
  nickname: text('nickname').notNull(),
  publicKey: text('public_key').notNull().unique(),
  privateKeyEncrypted: bytea('private_key_encrypted').notNull(),
  encryptionIv: bytea('encryption_iv').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});
```

---

## Tests (TDD)

```typescript
// src/identity/identity.test.ts
import { createIdentityService, IdentityService } from './identity';
import { initDatabase, closeDatabase, getDatabase } from '@/db/client';

describe('Identity Service', () => {
  let service: IdentityService;
  const serverSecret = 'test-server-secret-32-chars-long';

  beforeAll(async () => {
    initDatabase({ connectionString: process.env.DATABASE_URL! });
  });

  beforeEach(async () => {
    // Clear identity table
    const db = getDatabase();
    await db.delete(nodeIdentity);
    service = createIdentityService(db, serverSecret);
  });

  afterAll(async () => {
    await closeDatabase();
  });

  describe('createIdentity', () => {
    it('creates identity with nickname', async () => {
      const identity = await service.createIdentity('alice.home');

      expect(identity.nickname).toBe('alice.home');
      expect(identity.publicKey).toMatch(/^ed25519:/);
      expect(identity.privateKey).toBeInstanceOf(Uint8Array);
      expect(identity.createdAt).toBeInstanceOf(Date);
    });

    it('throws if identity already exists', async () => {
      await service.createIdentity('alice.home');

      await expect(service.createIdentity('bob.home'))
        .rejects.toThrow('Identity already exists');
    });

    it('validates nickname format', async () => {
      await expect(service.createIdentity(''))
        .rejects.toThrow('Nickname cannot be empty');

      await expect(service.createIdentity('a'.repeat(100)))
        .rejects.toThrow('Nickname too long');

      await expect(service.createIdentity('invalid chars!@#'))
        .rejects.toThrow('Invalid nickname');
    });
  });

  describe('getIdentity', () => {
    it('returns null when no identity exists', async () => {
      const identity = await service.getIdentity();
      expect(identity).toBeNull();
    });

    it('returns identity after creation', async () => {
      await service.createIdentity('alice.home');

      const identity = await service.getIdentity();
      expect(identity).not.toBeNull();
      expect(identity!.nickname).toBe('alice.home');
    });

    it('decrypts private key correctly', async () => {
      const created = await service.createIdentity('alice.home');
      const retrieved = await service.getIdentity();

      // Same private key
      expect(retrieved!.privateKey).toEqual(created.privateKey);
    });
  });

  describe('hasIdentity', () => {
    it('returns false when no identity', async () => {
      expect(await service.hasIdentity()).toBe(false);
    });

    it('returns true after creation', async () => {
      await service.createIdentity('alice.home');
      expect(await service.hasIdentity()).toBe(true);
    });
  });

  describe('encryption', () => {
    it('stores private key encrypted in database', async () => {
      await service.createIdentity('alice.home');

      // Query directly to see raw data
      const db = getDatabase();
      const rows = await db.select().from(nodeIdentity);

      expect(rows).toHaveLength(1);
      // Encrypted bytes should not equal the format of raw private key
      expect(rows[0].privateKeyEncrypted.length).toBeGreaterThan(64);
    });

    it('uses different IV for each encryption', async () => {
      // Create identity, delete, create again
      await service.createIdentity('alice.home');
      const db = getDatabase();
      const [first] = await db.select().from(nodeIdentity);
      await db.delete(nodeIdentity);

      await service.createIdentity('alice.home');
      const [second] = await db.select().from(nodeIdentity);

      // Different IVs (and therefore different ciphertext)
      expect(first.encryptionIv).not.toEqual(second.encryptionIv);
    });
  });
});
```

---

## Implementation Notes

**Encryption:** AES-256-GCM
- Derive key from `SERVER_SECRET` using PBKDF2 or HKDF
- Generate random IV for each encryption
- Store IV alongside ciphertext

```typescript
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'crypto';

function deriveKey(secret: string): Buffer {
  return scryptSync(secret, 'idk-net-identity', 32);
}

function encryptPrivateKey(privateKey: Uint8Array, secret: string): { encrypted: Buffer; iv: Buffer } {
  const key = deriveKey(secret);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);

  const encrypted = Buffer.concat([
    cipher.update(privateKey),
    cipher.final(),
    cipher.getAuthTag(),
  ]);

  return { encrypted, iv };
}
```

**Nickname Validation:**
- Alphanumeric, dots, hyphens, underscores
- 1-64 characters
- Regex: `/^[a-zA-Z0-9._-]{1,64}$/`

---

## Acceptance Criteria

- [ ] `createIdentity()` generates and stores identity
- [ ] `createIdentity()` can only be called once
- [ ] `createIdentity()` validates nickname
- [ ] `getIdentity()` retrieves and decrypts identity
- [ ] Private key is encrypted at rest
- [ ] Different SERVER_SECRET cannot decrypt
