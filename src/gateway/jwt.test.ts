import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import Fastify, { FastifyInstance } from 'fastify';
import {
  registerJwt,
  generatePeerJwt,
  createAuthorizationHeader,
  type PeerJwtPayload,
} from './jwt';

describe('gateway JWT', () => {
  let app: FastifyInstance;
  const testSecret = 'test-jwt-secret-at-least-32-chars!';

  beforeAll(async () => {
    app = Fastify();
    await registerJwt(app, { secret: testSecret, expiresInSeconds: 60 });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  describe('generatePeerJwt', () => {
    it('generates a valid JWT', () => {
      const payload: PeerJwtPayload = {
        peer: 'test-peer',
        publicKey: 'ed25519:testkey123',
        service: 'hello-world',
      };

      const token = generatePeerJwt(app, payload);

      expect(token).toBeDefined();
      expect(typeof token).toBe('string');
      expect(token.split('.')).toHaveLength(3); // header.payload.signature
    });

    it('includes payload data in token', () => {
      const payload: PeerJwtPayload = {
        peer: 'alice',
        publicKey: 'ed25519:abc123',
        service: 'guestbook',
      };

      const token = generatePeerJwt(app, payload);

      // Decode payload (middle part)
      const [, payloadB64] = token.split('.');
      const decoded = JSON.parse(Buffer.from(payloadB64, 'base64url').toString());

      expect(decoded.peer).toBe('alice');
      expect(decoded.publicKey).toBe('ed25519:abc123');
      expect(decoded.service).toBe('guestbook');
    });

    it('includes expiration in token', () => {
      const payload: PeerJwtPayload = {
        peer: 'test',
        publicKey: 'ed25519:test',
        service: 'test',
      };

      const token = generatePeerJwt(app, payload);

      const [, payloadB64] = token.split('.');
      const decoded = JSON.parse(Buffer.from(payloadB64, 'base64url').toString());

      expect(decoded.exp).toBeDefined();
      expect(decoded.iat).toBeDefined();
      // Expiration should be ~60 seconds after issued
      expect(decoded.exp - decoded.iat).toBe(60);
    });

    it('can be verified by fastify jwt', async () => {
      const payload: PeerJwtPayload = {
        peer: 'verifiable',
        publicKey: 'ed25519:verify',
        service: 'test',
      };

      const token = generatePeerJwt(app, payload);

      // Verify using the same app's jwt.verify
      const verified = app.jwt.verify(token);

      expect(verified).toMatchObject(payload);
    });
  });

  describe('createAuthorizationHeader', () => {
    it('creates Bearer token header', () => {
      const token = 'my-test-token';
      const header = createAuthorizationHeader(token);

      expect(header).toBe('Bearer my-test-token');
    });
  });

  describe('token verification', () => {
    it('rejects tokens signed with different secret', async () => {
      // Create a new app with different secret
      const otherApp = Fastify();
      await registerJwt(otherApp, { secret: 'different-secret-also-32-chars!' });
      await otherApp.ready();

      const payload: PeerJwtPayload = {
        peer: 'test',
        publicKey: 'ed25519:test',
        service: 'test',
      };

      // Sign with other app
      const token = generatePeerJwt(otherApp, payload);

      // Try to verify with main app - should fail
      expect(() => app.jwt.verify(token)).toThrow();

      await otherApp.close();
    });

    it('rejects expired tokens', async () => {
      // Manually create an expired token by setting exp in the past
      const payload: PeerJwtPayload = {
        peer: 'test',
        publicKey: 'ed25519:test',
        service: 'test',
      };

      // Create a token with exp in the past using sign options override
      const expiredToken = app.jwt.sign(
        { ...payload, exp: Math.floor(Date.now() / 1000) - 60 },
        { expiresIn: undefined } // Don't add another exp
      );

      // Should fail verification due to expiration
      expect(() => app.jwt.verify(expiredToken)).toThrow();
    });
  });
});
