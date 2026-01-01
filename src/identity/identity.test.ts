import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { createIdentityService, type IdentityService } from './identity';
import { initDatabase, closeDatabase, getDatabase, resetDatabaseState } from '@/db/client';
import { nodeIdentity } from '@/db/schema';

// Skip if no DATABASE_URL (unit test environment)
const DATABASE_URL = process.env.DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;

if (!DATABASE_URL) {
  console.warn('No test DB found - skipping identity API tests');
} else {
  console.info('Running identity API tests with DATABASE_URL set');
}

describeDb('Identity Service (requires database)', () => {
  let service: IdentityService;
  const serverSecret = 'test-server-secret-at-least-32-chars-long!';

  beforeAll(async () => {
    resetDatabaseState();
    initDatabase({ connectionString: DATABASE_URL! });
  });

  beforeEach(async () => {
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
      expect(identity.privateKey.length).toBe(64);
      expect(identity.createdAt).toBeInstanceOf(Date);
    });

    it('throws if identity already exists', async () => {
      await service.createIdentity('alice.home');

      await expect(service.createIdentity('bob.home')).rejects.toThrow('Identity already exists');
    });

    it('validates empty nickname', async () => {
      await expect(service.createIdentity('')).rejects.toThrow('Nickname cannot be empty');
    });

    it('validates nickname too long', async () => {
      await expect(service.createIdentity('a'.repeat(100))).rejects.toThrow('Nickname too long');
    });

    it('validates invalid characters in nickname', async () => {
      await expect(service.createIdentity('invalid chars!@#')).rejects.toThrow('Invalid nickname');
    });

    it('accepts valid nickname formats', async () => {
      // Test various valid formats
      const validNames = [
        'alice',
        'alice.home',
        'alice-server',
        'alice_node',
        'Alice123',
        'my.home.server',
      ];

      for (let i = 0; i < validNames.length; i++) {
        const db = getDatabase();
        await db.delete(nodeIdentity);
        service = createIdentityService(db, serverSecret);

        const identity = await service.createIdentity(validNames[i]);
        expect(identity.nickname).toBe(validNames[i]);
      }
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

      expect(retrieved!.privateKey).toEqual(created.privateKey);
    });

    it('fails with wrong server secret', async () => {
      await service.createIdentity('alice.home');

      // Create service with different secret
      const db = getDatabase();
      const wrongService = createIdentityService(db, 'wrong-secret-different');

      await expect(wrongService.getIdentity()).rejects.toThrow();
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
      const created = await service.createIdentity('alice.home');

      // Query directly to see raw data
      const db = getDatabase();
      const rows = await db.select().from(nodeIdentity);

      expect(rows).toHaveLength(1);

      // Encrypted data should be base64 and longer than raw key
      const encryptedBytes = Buffer.from(rows[0].privateKeyEncrypted, 'base64');
      expect(encryptedBytes.length).toBeGreaterThan(64);

      // Raw encrypted should not contain the plaintext
      expect(rows[0].privateKeyEncrypted).not.toBe(
        Buffer.from(created.privateKey).toString('base64')
      );
    });

    it('uses different IV for each encryption', async () => {
      await service.createIdentity('alice.home');
      const db = getDatabase();
      const [first] = await db.select().from(nodeIdentity);
      await db.delete(nodeIdentity);

      await service.createIdentity('alice.home');
      const [second] = await db.select().from(nodeIdentity);

      expect(first.encryptionIv).not.toBe(second.encryptionIv);
    });
  });
});

// Unit tests that don't require database
describe('Identity Service (unit tests)', () => {
  it('module exports expected interface', async () => {
    const { createIdentityService } = await import('./identity');
    expect(typeof createIdentityService).toBe('function');
  });
});
