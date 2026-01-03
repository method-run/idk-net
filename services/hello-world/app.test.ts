import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import Fastify from 'fastify';
import jwt from '@fastify/jwt';
import { createHelloWorldApp } from './app';
import type { FastifyInstance } from 'fastify';

const TEST_SECRET = 'test-jwt-secret-at-least-32-chars!';

describe('hello-world service', () => {
  let app: FastifyInstance;
  let jwtSigner: FastifyInstance;

  beforeAll(async () => {
    // Create the hello-world app with proper JWT verification
    app = await createHelloWorldApp({ jwtSecret: TEST_SECRET });
    await app.ready();

    // Create a separate Fastify instance just for signing JWTs in tests
    jwtSigner = Fastify();
    await jwtSigner.register(jwt, { secret: TEST_SECRET });
    await jwtSigner.ready();
  });

  afterAll(async () => {
    await app.close();
    await jwtSigner.close();
  });

  describe('GET /health', () => {
    it('returns ok status', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/health',
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        status: 'ok',
        service: 'hello-world',
      });
    });
  });

  describe('GET /hello', () => {
    it('rejects requests without JWT', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/hello',
      });

      expect(response.statusCode).toBe(401);
      expect(response.json().error.code).toBe('MISSING_TOKEN');
    });

    it('rejects requests with malformed JWT', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/hello',
        headers: {
          authorization: 'Bearer not-a-valid-jwt',
        },
      });

      expect(response.statusCode).toBe(401);
      expect(response.json().error.code).toBe('INVALID_TOKEN');
    });

    it('rejects JWTs signed with wrong secret', async () => {
      // Create a JWT with a different secret
      const wrongSecretSigner = Fastify();
      await wrongSecretSigner.register(jwt, { secret: 'wrong-secret-also-32-characters!' });
      await wrongSecretSigner.ready();

      const token = wrongSecretSigner.jwt.sign({
        peer: 'attacker',
        publicKey: 'ed25519:fake',
        service: 'hello-world',
      });

      await wrongSecretSigner.close();

      const response = await app.inject({
        method: 'GET',
        url: '/hello',
        headers: {
          authorization: `Bearer ${token}`,
        },
      });

      expect(response.statusCode).toBe(401);
      expect(response.json().error.code).toBe('INVALID_TOKEN');
    });

    it('rejects expired JWTs', async () => {
      // Create an expired token
      const expiredToken = jwtSigner.jwt.sign(
        {
          peer: 'test-peer',
          publicKey: 'ed25519:testkey123',
          service: 'hello-world',
          exp: Math.floor(Date.now() / 1000) - 60, // Expired 60 seconds ago
        },
        { expiresIn: undefined }
      );

      const response = await app.inject({
        method: 'GET',
        url: '/hello',
        headers: {
          authorization: `Bearer ${expiredToken}`,
        },
      });

      expect(response.statusCode).toBe(401);
      expect(response.json().error.code).toBe('TOKEN_EXPIRED');
    });

    it('accepts requests with valid JWT and returns peer info', async () => {
      // Create a properly signed JWT
      const token = jwtSigner.jwt.sign({
        peer: 'test-peer',
        publicKey: 'ed25519:testkey123',
        service: 'hello-world',
      });

      const response = await app.inject({
        method: 'GET',
        url: '/hello',
        headers: {
          authorization: `Bearer ${token}`,
        },
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        message: 'Hello, world!',
        peer: 'test-peer',
        publicKey: 'ed25519:testkey123',
      });
    });
  });
});
