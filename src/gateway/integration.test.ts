import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import Fastify, { FastifyInstance } from 'fastify';
import jwt from '@fastify/jwt';
import { createGateway } from './create-gateway';
import { createTestIdentity, signTestRequest } from '@/crypto/test-helpers';
import type { TrustStoreService } from '@/trust-store';
import type { TrustedPeer } from '@/db/schema';
import type { ServiceConfig } from './service-config';

interface GatewayJwtPayload {
  peer: string;
  publicKey: string;
  service: string;
}

/**
 * Create a mock hello-world backend for integration testing.
 * Properly verifies JWTs from the gateway, just like the real service would.
 */
async function createMockHelloWorld(port: number, jwtSecret: string): Promise<FastifyInstance> {
  const app = Fastify();

  // Register JWT plugin for verification
  await app.register(jwt, { secret: jwtSecret });

  app.get('/hello', async (request, reply) => {
    const auth = request.headers.authorization;

    if (!auth?.startsWith('Bearer ')) {
      return reply.status(401).send({
        error: { code: 'MISSING_TOKEN', message: 'Missing JWT from gateway' },
      });
    }

    try {
      // Verify JWT signature and expiration - rejects forged/expired tokens
      const payload = (await request.jwtVerify()) as GatewayJwtPayload;

      return {
        message: 'Hello, world!',
        peer: payload.peer,
        publicKey: payload.publicKey,
      };
    } catch (err) {
      const error = err as Error;

      if (error.message.includes('expired')) {
        return reply.status(401).send({
          error: { code: 'TOKEN_EXPIRED', message: 'JWT has expired' },
        });
      }

      return reply.status(401).send({
        error: { code: 'INVALID_TOKEN', message: 'Invalid or tampered JWT' },
      });
    }
  });

  app.get('/health', async () => {
    return { status: 'ok', service: 'hello-world' };
  });

  return app;
}

// Mock trust store for integration tests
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

      return peer.accessPolicy === 'allow_all' ? !isException : isException;
    },
    async updateLastSeen() {},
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

describe('gateway integration', () => {
  let gateway: FastifyInstance;
  let helloWorldService: FastifyInstance;
  let testIdentity: Awaited<ReturnType<typeof createTestIdentity>>;
  let peers: Map<string, TrustedPeer>;

  const jwtSecret = 'integration-test-jwt-secret-32ch';
  const helloWorldPort = 13002;

  const helloWorldConfig: ServiceConfig = {
    name: 'hello-world',
    routing: {
      pathPrefix: '/hello-world',
      internalUrl: `http://127.0.0.1:${helloWorldPort}`,
      authRequired: true,
      publicEndpoints: ['GET /hello-world/health'],
    },
  };

  beforeAll(async () => {
    // Create test identity and peer
    testIdentity = await createTestIdentity();
    const trustedPeer: TrustedPeer = {
      id: 'integration-test-peer',
      nickname: 'integration-tester',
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

    peers = new Map();
    peers.set(testIdentity.publicKey, trustedPeer);

    // Start mock hello-world service with same JWT secret as gateway
    helloWorldService = await createMockHelloWorld(helloWorldPort, jwtSecret);
    await helloWorldService.listen({ port: helloWorldPort, host: '127.0.0.1' });

    // Create gateway with hello-world service config
    gateway = await createGateway({
      trustStore: createMockTrustStore(peers),
      jwtSecret,
      services: [helloWorldConfig],
    });
    await gateway.ready();
  });

  afterAll(async () => {
    await gateway?.close();
    await helloWorldService?.close();
  });

  describe('full auth flow', () => {
    it('gateway health check works', async () => {
      const response = await gateway.inject({
        method: 'GET',
        url: '/health',
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ status: 'ok', gateway: true });
    });

    it('public endpoint works without auth', async () => {
      const response = await gateway.inject({
        method: 'GET',
        url: '/hello-world/health',
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ status: 'ok', service: 'hello-world' });
    });

    it('authenticated request proxies to backend with JWT', async () => {
      const { headers } = await signTestRequest('GET', '/hello-world/hello', null, testIdentity);

      const response = await gateway.inject({
        method: 'GET',
        url: '/hello-world/hello',
        headers,
      });

      expect(response.statusCode).toBe(200);

      const body = response.json();
      expect(body.message).toBe('Hello, world!');
      expect(body.peer).toBe('integration-tester');
      expect(body.publicKey).toBe(testIdentity.publicKey);
    });

    it('rejects unsigned requests', async () => {
      const response = await gateway.inject({
        method: 'GET',
        url: '/hello-world/hello',
      });

      expect(response.statusCode).toBe(401);
    });

    it('rejects requests from unknown peers', async () => {
      const unknownIdentity = await createTestIdentity();
      const { headers } = await signTestRequest('GET', '/hello-world/hello', null, unknownIdentity);

      const response = await gateway.inject({
        method: 'GET',
        url: '/hello-world/hello',
        headers,
      });

      expect(response.statusCode).toBe(403);
      expect(response.json().error.code).toBe('FORBIDDEN');
    });

    it('rejects requests to blocked services', async () => {
      // Create a peer with blocked access to hello-world
      const blockedIdentity = await createTestIdentity();
      peers.set(blockedIdentity.publicKey, {
        id: 'blocked-peer',
        nickname: 'blocked-tester',
        publicKey: blockedIdentity.publicKey,
        endpoints: [],
        email: null,
        accessPolicy: 'allow_all',
        serviceExceptions: ['hello-world'], // Blocked
        allowSharing: true,
        status: 'trusted',
        notes: null,
        addedAt: new Date(),
        lastSeen: null,
      });

      const { headers } = await signTestRequest('GET', '/hello-world/hello', null, blockedIdentity);

      const response = await gateway.inject({
        method: 'GET',
        url: '/hello-world/hello',
        headers,
      });

      expect(response.statusCode).toBe(403);
      expect(response.json().error.code).toBe('FORBIDDEN');
    });
  });

  describe('request integrity', () => {
    it('rejects tampered requests', async () => {
      // Sign for one path, request different path
      const { headers } = await signTestRequest(
        'GET',
        '/hello-world/other', // Sign for different path
        null,
        testIdentity
      );

      const response = await gateway.inject({
        method: 'GET',
        url: '/hello-world/hello', // Request different path
        headers,
      });

      // Signature verification should fail
      expect(response.statusCode).toBe(401);
    });

    it('rejects expired signatures', async () => {
      // Import the expired signature helper
      const { createExpiredSignature } = await import('@/crypto/test-helpers');

      const expiredHeaders = await createExpiredSignature(
        'GET',
        '/hello-world/hello',
        null,
        testIdentity,
        600 // 10 minutes ago
      );

      const response = await gateway.inject({
        method: 'GET',
        url: '/hello-world/hello',
        headers: {
          'x-idk-signature': expiredHeaders['X-IDK-Signature'],
          'x-idk-publickey': expiredHeaders['X-IDK-PublicKey'],
        },
      });

      expect(response.statusCode).toBe(401);
      expect(response.json().error).toBe('signature_expired');
    });

    it('rejects replayed requests', async () => {
      // Use fresh identity to avoid nonce collision with other tests
      const replayIdentity = await createTestIdentity();
      peers.set(replayIdentity.publicKey, {
        id: 'replay-test-peer',
        nickname: 'replay-tester',
        publicKey: replayIdentity.publicKey,
        endpoints: [],
        email: null,
        accessPolicy: 'allow_all',
        serviceExceptions: [],
        allowSharing: true,
        status: 'trusted',
        notes: null,
        addedAt: new Date(),
        lastSeen: null,
      });

      const { headers } = await signTestRequest('GET', '/hello-world/hello', null, replayIdentity);

      // First request should succeed
      const response1 = await gateway.inject({
        method: 'GET',
        url: '/hello-world/hello',
        headers,
      });
      expect(response1.statusCode).toBe(200);

      // Same request (replay) should be rejected
      const response2 = await gateway.inject({
        method: 'GET',
        url: '/hello-world/hello',
        headers,
      });
      expect(response2.statusCode).toBe(403);
      expect(response2.json().error.code).toBe('FORBIDDEN');
    });
  });
});
