import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import Fastify, { FastifyInstance } from 'fastify';
import { signatureVerificationPlugin } from '@/crypto';
import { gatewayAuthMiddleware } from './auth-middleware';
import type { TrustStoreService } from '@/trust-store';
import type { TrustedPeer } from '@/db/schema';
import type { ServiceConfig } from './service-config';
import { createTestIdentity, signTestRequest } from '@/crypto/test-helpers';

// Mock trust store for testing
function createMockTrustStore(peers: Map<string, TrustedPeer>): TrustStoreService {
  return {
    async getPeerByPublicKey(publicKey: string) {
      return peers.get(publicKey) ?? null;
    },
    async canAccessService(publicKey: string, serviceName: string) {
      const peer = peers.get(publicKey);

      if (!peer || peer.status !== 'trusted') {
        return false;
      }

      const isException = peer.serviceExceptions.includes(serviceName);

      if (peer.accessPolicy === 'allow_all') {
        return !isException;
      } else {
        return isException;
      }
    },
    async updateLastSeen() {
      // No-op for tests
    },
    // Unused methods for this test
    async addPeer() {
      throw new Error('Not implemented');
    },
    async listPeers() {
      throw new Error('Not implemented');
    },
    async updatePeer() {
      throw new Error('Not implemented');
    },
    async removePeer() {
      throw new Error('Not implemented');
    },
  };
}

const testServices: ServiceConfig[] = [
  {
    name: 'hello-world',
    routing: {
      pathPrefix: '/hello-world',
      internalUrl: 'http://localhost:3001',
      authRequired: true,
      publicEndpoints: ['GET /hello-world/health'],
    },
  },
  {
    name: 'public-service',
    routing: {
      pathPrefix: '/public',
      internalUrl: 'http://localhost:3002',
      authRequired: false,
      publicEndpoints: [],
    },
  },
];

describe('gateway auth middleware', () => {
  let app: FastifyInstance;
  let testIdentity: Awaited<ReturnType<typeof createTestIdentity>>;
  let trustedPeer: TrustedPeer;
  let peers: Map<string, TrustedPeer>;

  beforeAll(async () => {
    testIdentity = await createTestIdentity();
    trustedPeer = {
      id: 'test-id',
      nickname: 'test-peer',
      publicKey: testIdentity.publicKey,
      endpoints: ['http://localhost:3000'],
      email: null,
      accessPolicy: 'allow_all',
      serviceExceptions: [],
      allowSharing: true,
      status: 'trusted',
      notes: null,
      addedAt: new Date(),
      lastSeen: null,
    };
  });

  beforeEach(async () => {
    peers = new Map();
    peers.set(testIdentity.publicKey, { ...trustedPeer });

    app = Fastify();
    await app.register(signatureVerificationPlugin);
    await app.register(gatewayAuthMiddleware, {
      trustStore: createMockTrustStore(peers),
      services: testServices,
    });

    // Add test routes
    app.get('/hello-world/test', async (request) => {
      return {
        authenticated: !!request.authenticatedPeer,
        peer: request.authenticatedPeer?.nickname,
      };
    });

    // Public endpoint - skips both signature verification and gateway auth
    app.get(
      '/hello-world/health',
      { config: { skipSignatureVerification: true, skipGatewayAuth: true } },
      async () => {
        return { status: 'ok' };
      }
    );

    // Service with auth_required: false - skips auth
    app.get(
      '/public/anything',
      { config: { skipSignatureVerification: true, skipGatewayAuth: true } },
      async () => {
        return { public: true };
      }
    );

    app.get(
      '/internal/route',
      { config: { skipGatewayAuth: true, skipSignatureVerification: true } },
      async () => {
        return { internal: true };
      }
    );

    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('public endpoints', () => {
    it('allows access to public endpoints without auth', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/hello-world/health',
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ status: 'ok' });
    });

    it('allows access to services with auth_required: false', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/public/anything',
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ public: true });
    });

    it('allows access to routes with skipGatewayAuth', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/internal/route',
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ internal: true });
    });
  });

  describe('authenticated requests', () => {
    it('accepts requests from trusted peers', async () => {
      const { headers, body } = await signTestRequest(
        'GET',
        '/hello-world/test',
        null,
        testIdentity
      );

      const response = await app.inject({
        method: 'GET',
        url: '/hello-world/test',
        headers,
        payload: body ?? undefined,
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        authenticated: true,
        peer: 'test-peer',
      });
    });

    it('rejects requests from unknown peers', async () => {
      const unknownIdentity = await createTestIdentity();
      const { headers, body } = await signTestRequest(
        'GET',
        '/hello-world/test',
        null,
        unknownIdentity
      );

      const response = await app.inject({
        method: 'GET',
        url: '/hello-world/test',
        headers,
        payload: body ?? undefined,
      });

      expect(response.statusCode).toBe(403);
      expect(response.json().error.code).toBe('UNKNOWN_PEER');
    });

    it('rejects requests from pending peers', async () => {
      peers.set(testIdentity.publicKey, { ...trustedPeer, status: 'pending' });

      const { headers, body } = await signTestRequest(
        'GET',
        '/hello-world/test',
        null,
        testIdentity
      );

      const response = await app.inject({
        method: 'GET',
        url: '/hello-world/test',
        headers,
        payload: body ?? undefined,
      });

      expect(response.statusCode).toBe(403);
      expect(response.json().error.code).toBe('PEER_NOT_TRUSTED');
    });

    it('rejects requests from blocked peers', async () => {
      peers.set(testIdentity.publicKey, { ...trustedPeer, status: 'blocked' });

      const { headers, body } = await signTestRequest(
        'GET',
        '/hello-world/test',
        null,
        testIdentity
      );

      const response = await app.inject({
        method: 'GET',
        url: '/hello-world/test',
        headers,
        payload: body ?? undefined,
      });

      expect(response.statusCode).toBe(403);
      expect(response.json().error.code).toBe('PEER_NOT_TRUSTED');
    });
  });

  describe('service permissions', () => {
    it('allows access when allow_all policy with no exceptions', async () => {
      const { headers, body } = await signTestRequest(
        'GET',
        '/hello-world/test',
        null,
        testIdentity
      );

      const response = await app.inject({
        method: 'GET',
        url: '/hello-world/test',
        headers,
        payload: body ?? undefined,
      });

      expect(response.statusCode).toBe(200);
    });

    it('denies access when service is in exceptions for allow_all', async () => {
      peers.set(testIdentity.publicKey, {
        ...trustedPeer,
        accessPolicy: 'allow_all',
        serviceExceptions: ['hello-world'],
      });

      const { headers, body } = await signTestRequest(
        'GET',
        '/hello-world/test',
        null,
        testIdentity
      );

      const response = await app.inject({
        method: 'GET',
        url: '/hello-world/test',
        headers,
        payload: body ?? undefined,
      });

      expect(response.statusCode).toBe(403);
      expect(response.json().error.code).toBe('SERVICE_ACCESS_DENIED');
    });

    it('denies access for allow_specific when service not in exceptions', async () => {
      peers.set(testIdentity.publicKey, {
        ...trustedPeer,
        accessPolicy: 'allow_specific',
        serviceExceptions: [], // No services allowed
      });

      const { headers, body } = await signTestRequest(
        'GET',
        '/hello-world/test',
        null,
        testIdentity
      );

      const response = await app.inject({
        method: 'GET',
        url: '/hello-world/test',
        headers,
        payload: body ?? undefined,
      });

      expect(response.statusCode).toBe(403);
      expect(response.json().error.code).toBe('SERVICE_ACCESS_DENIED');
    });

    it('allows access for allow_specific when service is in exceptions', async () => {
      peers.set(testIdentity.publicKey, {
        ...trustedPeer,
        accessPolicy: 'allow_specific',
        serviceExceptions: ['hello-world'],
      });

      const { headers, body } = await signTestRequest(
        'GET',
        '/hello-world/test',
        null,
        testIdentity
      );

      const response = await app.inject({
        method: 'GET',
        url: '/hello-world/test',
        headers,
        payload: body ?? undefined,
      });

      expect(response.statusCode).toBe(200);
    });
  });

  describe('signature verification integration', () => {
    it('rejects requests without signature', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/hello-world/test',
      });

      expect(response.statusCode).toBe(401);
    });

    it('rejects requests with invalid signature', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/hello-world/test',
        headers: {
          'x-idk-signature': 'invalid',
          'x-idk-publickey': testIdentity.publicKey,
        },
      });

      expect(response.statusCode).toBe(401);
    });
  });
});
