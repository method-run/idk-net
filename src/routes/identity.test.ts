import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createApp } from '@/app';
import { createIdentityService } from '@/identity/identity';
import { createTrustStoreService } from '@/trust-store';
import { initDatabase, closeDatabase, getDatabase, resetDatabaseState } from '@/db/client';
import { nodeIdentity, trustedPeers } from '@/db/schema';

// Skip if no DATABASE_URL (unit test environment)
const DATABASE_URL = process.env.DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;

if (!DATABASE_URL) {
  console.warn('No test DB found - skipping identity API tests');
} else {
  console.info('Running identity API tests with DATABASE_URL set');
}

describeDb('Identity API (requires database)', () => {
  let app: FastifyInstance;
  const serverSecret = 'test-server-secret-at-least-32-chars-long!';
  const testEndpoints = ['192.168.1.50:8080', 'test.local'];
  const testOwnerCard = {
    public_key: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    nickname: 'owner-phone',
  };

  beforeAll(async () => {
    resetDatabaseState();
    initDatabase({ connectionString: DATABASE_URL! });
  });

  beforeEach(async () => {
    const db = getDatabase();
    await db.delete(trustedPeers);
    await db.delete(nodeIdentity);

    const identityService = createIdentityService(db, serverSecret);
    const trustStore = createTrustStoreService(db);
    app = await createApp({
      identityService,
      trustStore,
      endpoints: testEndpoints,
    });
  });

  afterEach(async () => {
    if (app) {
      await app.close();
    }
  });

  afterAll(async () => {
    await closeDatabase();
  });

  describe('GET /identity', () => {
    it('returns 404 when no identity exists', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/identity',
      });

      expect(response.statusCode).toBe(404);
      const body = JSON.parse(response.body);
      expect(body.error.code).toBe('NO_IDENTITY');
    });

    it('returns 200 with identity when exists', async () => {
      await app.inject({
        method: 'POST',
        url: '/identity',
        payload: { nickname: 'alice.home', owner_contact_card: testOwnerCard },
      });

      const response = await app.inject({
        method: 'GET',
        url: '/identity',
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.nickname).toBe('alice.home');
      expect(body.public_key).toMatch(/^ed25519:/);
      expect(body.created_at).toBeDefined();
      expect(body.endpoints).toEqual(testEndpoints);
    });

    it('never exposes private key', async () => {
      await app.inject({
        method: 'POST',
        url: '/identity',
        payload: { nickname: 'alice.home', owner_contact_card: testOwnerCard },
      });

      const response = await app.inject({
        method: 'GET',
        url: '/identity',
      });

      const body = JSON.parse(response.body);
      expect(body).not.toHaveProperty('private_key');
      expect(body).not.toHaveProperty('privateKey');
    });
  });

  describe('POST /identity', () => {
    it('creates identity with valid nickname and owner', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/identity',
        payload: { nickname: 'alice.home', owner_contact_card: testOwnerCard },
      });

      expect(response.statusCode).toBe(201);
      const body = JSON.parse(response.body);
      expect(body.nickname).toBe('alice.home');
      expect(body.public_key).toMatch(/^ed25519:/);
    });

    it('registers owner in trust store with owner status', async () => {
      await app.inject({
        method: 'POST',
        url: '/identity',
        payload: { nickname: 'alice.home', owner_contact_card: testOwnerCard },
      });

      const db = getDatabase();
      const [owner] = await db.select().from(trustedPeers);
      expect(owner).toBeDefined();
      expect(owner.status).toBe('owner');
      expect(owner.publicKey).toBe(testOwnerCard.public_key);
      expect(owner.nickname).toBe(testOwnerCard.nickname);
    });

    it('returns 409 if identity exists', async () => {
      await app.inject({
        method: 'POST',
        url: '/identity',
        payload: { nickname: 'alice.home', owner_contact_card: testOwnerCard },
      });

      const response = await app.inject({
        method: 'POST',
        url: '/identity',
        payload: {
          nickname: 'bob.home',
          owner_contact_card: {
            public_key: 'ed25519:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=',
            nickname: 'another-owner',
          },
        },
      });

      expect(response.statusCode).toBe(409);
      const body = JSON.parse(response.body);
      expect(body.error.code).toBe('IDENTITY_EXISTS');
    });

    it('returns 400 for empty nickname', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/identity',
        payload: { nickname: '', owner_contact_card: testOwnerCard },
      });

      expect(response.statusCode).toBe(400);
      const body = JSON.parse(response.body);
      expect(body.error.code).toBe('INVALID_NICKNAME');
    });

    it('returns 400 for invalid nickname characters', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/identity',
        payload: { nickname: 'invalid!@#$', owner_contact_card: testOwnerCard },
      });

      expect(response.statusCode).toBe(400);
    });

    it('returns 400 for missing nickname', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/identity',
        payload: { owner_contact_card: testOwnerCard },
      });

      expect(response.statusCode).toBe(400);
    });

    it('returns 400 for missing owner_contact_card', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/identity',
        payload: { nickname: 'alice.home' },
      });

      expect(response.statusCode).toBe(400);
      const body = JSON.parse(response.body);
      expect(body.error.code).toBe('OWNER_REQUIRED');
    });

    it('returns 400 for owner_contact_card without public_key', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/identity',
        payload: { nickname: 'alice.home', owner_contact_card: { nickname: 'owner' } },
      });

      expect(response.statusCode).toBe(400);
      const body = JSON.parse(response.body);
      expect(body.error.code).toBe('INVALID_OWNER');
    });

    it('returns 400 for owner_contact_card without nickname', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/identity',
        payload: {
          nickname: 'alice.home',
          owner_contact_card: { public_key: 'ed25519:AAAA' },
        },
      });

      expect(response.statusCode).toBe(400);
      const body = JSON.parse(response.body);
      expect(body.error.code).toBe('INVALID_OWNER');
    });
  });

  describe('GET /identity/contact-card', () => {
    it('returns 404 when no identity exists', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/identity/contact-card',
      });

      expect(response.statusCode).toBe(404);
    });

    it('returns complete contact card', async () => {
      await app.inject({
        method: 'POST',
        url: '/identity',
        payload: { nickname: 'alice.home', owner_contact_card: testOwnerCard },
      });

      const response = await app.inject({
        method: 'GET',
        url: '/identity/contact-card',
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.version).toBe(1);
      expect(body.nickname).toBe('alice.home');
      expect(body.public_key).toMatch(/^ed25519:/);
      expect(body.endpoints).toEqual(testEndpoints);
    });

    it('contact card is valid JSON for QR encoding', async () => {
      await app.inject({
        method: 'POST',
        url: '/identity',
        payload: { nickname: 'alice.home', owner_contact_card: testOwnerCard },
      });

      const response = await app.inject({
        method: 'GET',
        url: '/identity/contact-card',
      });

      const body = JSON.parse(response.body);
      const reEncoded = JSON.stringify(body);
      expect(() => JSON.parse(reEncoded)).not.toThrow();
    });
  });
});

// Unit tests that don't require database
describe('Identity Routes (unit tests)', () => {
  it('module exports expected plugin', async () => {
    const { default: identityRoutes } = await import('./identity');
    expect(typeof identityRoutes).toBe('function');
  });
});
