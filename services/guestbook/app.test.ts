import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import Fastify from 'fastify';
import jwt from '@fastify/jwt';
import * as ed from '@noble/ed25519';
import { createGuestbookApp } from './app';
import type { FastifyInstance } from 'fastify';
import { initDatabase, closeDatabase, getDatabase, resetDatabaseState } from '../../src/db/client';
import { guestbookEntries } from '../../src/db/schema/guestbook';

const TEST_SECRET = 'test-jwt-secret-at-least-32-chars!';
const DATABASE_URL = process.env.DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;

interface TestKeyPair {
  publicKey: string;
  privateKey: Uint8Array;
}

/**
 * Generate a test Ed25519 keypair with formatted public key.
 *
 * @complexity O(ed.getPublicKeyAsync)
 */
async function generateTestKeyPair(): Promise<TestKeyPair> {
  const seed = ed.utils.randomSecretKey();
  const publicKeyBytes = await ed.getPublicKeyAsync(seed);
  const publicKey = `ed25519:${Buffer.from(publicKeyBytes).toString('base64')}`;
  const privateKey = new Uint8Array(64);
  privateKey.set(seed);
  privateKey.set(publicKeyBytes, 32);
  return { publicKey, privateKey };
}

/**
 * Sign a message with the given private key.
 *
 * @complexity O(message length + ed.signAsync)
 */
async function signMessage(message: string, privateKey: Uint8Array): Promise<string> {
  const messageBytes = new TextEncoder().encode(message);
  const seed = privateKey.slice(0, 32);
  const signature = await ed.signAsync(messageBytes, seed);
  return `ed25519:${Buffer.from(signature).toString('base64')}`;
}

describeDb('guestbook service (requires database)', () => {
  let app: FastifyInstance;
  let jwtSigner: FastifyInstance;
  let testKeyPair: TestKeyPair;

  beforeAll(async () => {
    resetDatabaseState();
    initDatabase({ connectionString: DATABASE_URL! });
    testKeyPair = await generateTestKeyPair();

    app = await createGuestbookApp({
      jwtSecret: TEST_SECRET,
      databaseUrl: DATABASE_URL!,
    });
    await app.ready();

    jwtSigner = Fastify();
    await jwtSigner.register(jwt, { secret: TEST_SECRET });
    await jwtSigner.ready();
  });

  beforeEach(async () => {
    const db = getDatabase();
    await db.delete(guestbookEntries);
  });

  afterAll(async () => {
    await app.close();
    await jwtSigner.close();
    await closeDatabase();
  });

  describe('GET /health', () => {
    it('returns healthy status when database is connected', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/health',
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        status: 'healthy',
        service: 'guestbook',
        version: '1.0.0',
      });
    });
  });

  describe('POST /entries', () => {
    it('rejects requests without JWT', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/entries',
        payload: { message: 'Hello', signature: 'ed25519:abc' },
      });

      expect(response.statusCode).toBe(401);
      expect(response.json().error.code).toBe('MISSING_TOKEN');
    });

    it('rejects requests with invalid JWT', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/entries',
        headers: { authorization: 'Bearer invalid-jwt' },
        payload: { message: 'Hello', signature: 'ed25519:abc' },
      });

      expect(response.statusCode).toBe(401);
      expect(response.json().error.code).toBe('INVALID_TOKEN');
    });

    it('rejects expired JWTs', async () => {
      const expiredToken = jwtSigner.jwt.sign(
        {
          peer: 'test-peer',
          publicKey: testKeyPair.publicKey,
          service: 'guestbook',
          exp: Math.floor(Date.now() / 1000) - 60,
        },
        { expiresIn: undefined }
      );

      const response = await app.inject({
        method: 'POST',
        url: '/entries',
        headers: { authorization: `Bearer ${expiredToken}` },
        payload: { message: 'Hello', signature: 'ed25519:abc' },
      });

      expect(response.statusCode).toBe(401);
      expect(response.json().error.code).toBe('TOKEN_EXPIRED');
    });

    it('rejects requests with missing message', async () => {
      const token = jwtSigner.jwt.sign({
        peer: 'test-peer',
        publicKey: testKeyPair.publicKey,
        service: 'guestbook',
      });

      const response = await app.inject({
        method: 'POST',
        url: '/entries',
        headers: { authorization: `Bearer ${token}` },
        payload: { signature: 'ed25519:abc' },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('INVALID_MESSAGE');
    });

    it('rejects requests with missing signature', async () => {
      const token = jwtSigner.jwt.sign({
        peer: 'test-peer',
        publicKey: testKeyPair.publicKey,
        service: 'guestbook',
      });

      const response = await app.inject({
        method: 'POST',
        url: '/entries',
        headers: { authorization: `Bearer ${token}` },
        payload: { message: 'Hello' },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('INVALID_SIGNATURE');
    });

    it('rejects requests with invalid signature format', async () => {
      const token = jwtSigner.jwt.sign({
        peer: 'test-peer',
        publicKey: testKeyPair.publicKey,
        service: 'guestbook',
      });

      const response = await app.inject({
        method: 'POST',
        url: '/entries',
        headers: { authorization: `Bearer ${token}` },
        payload: { message: 'Hello', signature: 'not-ed25519:abc' },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('INVALID_SIGNATURE');
    });

    it('rejects requests with signature from wrong key', async () => {
      const wrongKeyPair = await generateTestKeyPair();
      const message = 'Hello from test!';
      const signature = await signMessage(message, wrongKeyPair.privateKey);

      const token = jwtSigner.jwt.sign({
        peer: 'test-peer',
        publicKey: testKeyPair.publicKey,
        service: 'guestbook',
      });

      const response = await app.inject({
        method: 'POST',
        url: '/entries',
        headers: { authorization: `Bearer ${token}` },
        payload: { message, signature },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('INVALID_SIGNATURE');
    });

    it('rejects tampered messages', async () => {
      const message = 'Hello from test!';
      const signature = await signMessage(message, testKeyPair.privateKey);

      const token = jwtSigner.jwt.sign({
        peer: 'test-peer',
        publicKey: testKeyPair.publicKey,
        service: 'guestbook',
      });

      const response = await app.inject({
        method: 'POST',
        url: '/entries',
        headers: { authorization: `Bearer ${token}` },
        payload: { message: 'Tampered message!', signature },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('INVALID_SIGNATURE');
    });

    it('accepts valid signed messages and creates entry', async () => {
      const message = 'Hello from test!';
      const signature = await signMessage(message, testKeyPair.privateKey);

      const token = jwtSigner.jwt.sign({
        peer: 'test-peer',
        publicKey: testKeyPair.publicKey,
        service: 'guestbook',
      });

      const response = await app.inject({
        method: 'POST',
        url: '/entries',
        headers: { authorization: `Bearer ${token}` },
        payload: { message, signature },
      });

      expect(response.statusCode).toBe(201);
      const body = response.json();
      expect(body.id).toBeDefined();
      expect(body.peer_nickname).toBe('test-peer');
      expect(body.message).toBe(message);
      expect(body.created_at).toBeDefined();
    });

    it('rejects messages exceeding size limit', async () => {
      const message = 'x'.repeat(10 * 1024 + 1);
      const signature = await signMessage(message, testKeyPair.privateKey);

      const token = jwtSigner.jwt.sign({
        peer: 'test-peer',
        publicKey: testKeyPair.publicKey,
        service: 'guestbook',
      });

      const response = await app.inject({
        method: 'POST',
        url: '/entries',
        headers: { authorization: `Bearer ${token}` },
        payload: { message, signature },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('INVALID_MESSAGE');
    });
  });

  describe('GET /entries', () => {
    it('rejects requests without JWT', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/entries',
      });

      expect(response.statusCode).toBe(401);
      expect(response.json().error.code).toBe('MISSING_TOKEN');
    });

    it('returns empty list when no entries', async () => {
      const token = jwtSigner.jwt.sign({
        peer: 'test-peer',
        publicKey: testKeyPair.publicKey,
        service: 'guestbook',
      });

      const response = await app.inject({
        method: 'GET',
        url: '/entries',
        headers: { authorization: `Bearer ${token}` },
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.entries).toEqual([]);
      expect(body.total).toBe(0);
      expect(body.limit).toBe(50);
      expect(body.offset).toBe(0);
    });

    it('returns entries with correct format', async () => {
      const message = 'Hello from test!';
      const signature = await signMessage(message, testKeyPair.privateKey);

      const createToken = jwtSigner.jwt.sign({
        peer: 'test-peer',
        publicKey: testKeyPair.publicKey,
        service: 'guestbook',
      });

      await app.inject({
        method: 'POST',
        url: '/entries',
        headers: { authorization: `Bearer ${createToken}` },
        payload: { message, signature },
      });

      const listToken = jwtSigner.jwt.sign({
        peer: 'viewer',
        publicKey: testKeyPair.publicKey,
        service: 'guestbook',
      });

      const response = await app.inject({
        method: 'GET',
        url: '/entries',
        headers: { authorization: `Bearer ${listToken}` },
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.entries).toHaveLength(1);
      expect(body.entries[0]).toMatchObject({
        peer_nickname: 'test-peer',
        peer_public_key: testKeyPair.publicKey,
        message: message,
      });
      expect(body.entries[0].id).toBeDefined();
      expect(body.entries[0].created_at).toBeDefined();
      expect(body.total).toBe(1);
    });

    it('supports pagination with limit and offset', async () => {
      const token = jwtSigner.jwt.sign({
        peer: 'test-peer',
        publicKey: testKeyPair.publicKey,
        service: 'guestbook',
      });

      for (let i = 0; i < 5; i++) {
        const message = `Message ${i}`;
        const signature = await signMessage(message, testKeyPair.privateKey);
        await app.inject({
          method: 'POST',
          url: '/entries',
          headers: { authorization: `Bearer ${token}` },
          payload: { message, signature },
        });
      }

      const response = await app.inject({
        method: 'GET',
        url: '/entries?limit=2&offset=1',
        headers: { authorization: `Bearer ${token}` },
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.entries).toHaveLength(2);
      expect(body.total).toBe(5);
      expect(body.limit).toBe(2);
      expect(body.offset).toBe(1);
    });

    it('returns entries newest first', async () => {
      const token = jwtSigner.jwt.sign({
        peer: 'test-peer',
        publicKey: testKeyPair.publicKey,
        service: 'guestbook',
      });

      for (let i = 0; i < 3; i++) {
        const message = `Message ${i}`;
        const signature = await signMessage(message, testKeyPair.privateKey);
        await app.inject({
          method: 'POST',
          url: '/entries',
          headers: { authorization: `Bearer ${token}` },
          payload: { message, signature },
        });
      }

      const response = await app.inject({
        method: 'GET',
        url: '/entries',
        headers: { authorization: `Bearer ${token}` },
      });

      const body = response.json();
      expect(body.entries[0].message).toBe('Message 2');
      expect(body.entries[2].message).toBe('Message 0');
    });

    it('clamps limit to maximum of 100', async () => {
      const token = jwtSigner.jwt.sign({
        peer: 'test-peer',
        publicKey: testKeyPair.publicKey,
        service: 'guestbook',
      });

      const response = await app.inject({
        method: 'GET',
        url: '/entries?limit=500',
        headers: { authorization: `Bearer ${token}` },
      });

      expect(response.statusCode).toBe(200);
      expect(response.json().limit).toBe(100);
    });
  });
});
