import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createApp } from '@/app';
import { createIdentityService } from '@/identity/identity';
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

describeDb('Identity API (requires database)', () => {
  let app: FastifyInstance;
  const serverSecret = 'test-server-secret-at-least-32-chars-long!';
  const testEndpoints = ['192.168.1.50:8080', 'test.local'];

  beforeAll(async () => {
    resetDatabaseState();
    initDatabase({ connectionString: DATABASE_URL! });
  });

  beforeEach(async () => {
    const db = getDatabase();
    await db.delete(nodeIdentity);

    const identityService = createIdentityService(db, serverSecret);
    app = await createApp({
      identityService,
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
        payload: { nickname: 'alice.home' },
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
        payload: { nickname: 'alice.home' },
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
    it('creates identity with valid nickname', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/identity',
        payload: { nickname: 'alice.home' },
      });

      expect(response.statusCode).toBe(201);
      const body = JSON.parse(response.body);
      expect(body.nickname).toBe('alice.home');
      expect(body.public_key).toMatch(/^ed25519:/);
    });

    it('returns 409 if identity exists', async () => {
      await app.inject({
        method: 'POST',
        url: '/identity',
        payload: { nickname: 'alice.home' },
      });

      const response = await app.inject({
        method: 'POST',
        url: '/identity',
        payload: { nickname: 'bob.home' },
      });

      expect(response.statusCode).toBe(409);
      const body = JSON.parse(response.body);
      expect(body.error.code).toBe('IDENTITY_EXISTS');
    });

    it('returns 400 for empty nickname', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/identity',
        payload: { nickname: '' },
      });

      expect(response.statusCode).toBe(400);
      const body = JSON.parse(response.body);
      expect(body.error.code).toBe('INVALID_NICKNAME');
    });

    it('returns 400 for invalid nickname characters', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/identity',
        payload: { nickname: 'invalid!@#$' },
      });

      expect(response.statusCode).toBe(400);
    });

    it('returns 400 for missing nickname', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/identity',
        payload: {},
      });

      expect(response.statusCode).toBe(400);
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
        payload: { nickname: 'alice.home' },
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
        payload: { nickname: 'alice.home' },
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
