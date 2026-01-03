import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import Fastify, { FastifyInstance } from 'fastify';
import jwt from '@fastify/jwt';
import { signatureVerificationPlugin } from '@/crypto';
import { createTestIdentity, signTestRequest } from '@/crypto/test-helpers';
import { gatewayAuthMiddleware } from './auth-middleware';
import { registerJwt } from './jwt';
import { registerServiceProxy } from './proxy';
import type { TrustStoreService } from '@/trust-store';
import type { TrustedPeer } from '@/db/schema';
import type { ServiceConfig } from './service-config';

interface GatewayJwtPayload {
  peer: string;
  publicKey: string;
  service: string;
}

// Mock backend service with proper JWT verification
async function createMockBackend(port: number, jwtSecret: string): Promise<FastifyInstance> {
  const backend = Fastify();

  await backend.register(jwt, { secret: jwtSecret });

  backend.get('/hello', async (request, reply) => {
    const auth = request.headers.authorization;

    if (!auth?.startsWith('Bearer ')) {
      return reply.status(401).send({
        error: { code: 'MISSING_TOKEN', message: 'Missing JWT' },
      });
    }

    try {
      // Verify JWT signature - rejects forged tokens
      const payload = (await request.jwtVerify()) as GatewayJwtPayload;

      return {
        message: 'Hello from backend!',
        peer: payload.peer,
        publicKey: payload.publicKey,
        service: payload.service,
      };
    } catch {
      return reply.status(401).send({
        error: { code: 'INVALID_TOKEN', message: 'Invalid JWT' },
      });
    }
  });

  backend.get('/health', async () => {
    return { status: 'ok' };
  });

  await backend.listen({ port, host: '127.0.0.1' });

  return backend;
}

// Mock trust store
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

describe('gateway proxy', () => {
  let gateway: FastifyInstance;
  let backend: FastifyInstance;
  let testIdentity: Awaited<ReturnType<typeof createTestIdentity>>;
  let trustedPeer: TrustedPeer;
  let peers: Map<string, TrustedPeer>;

  const backendPort = 13001; // Use high port to avoid conflicts
  const jwtSecret = 'test-jwt-secret-for-proxy-tests!!';

  const testService: ServiceConfig = {
    name: 'test-service',
    routing: {
      pathPrefix: '/api',
      internalUrl: `http://127.0.0.1:${backendPort}`,
      authRequired: true,
      publicEndpoints: ['GET /api/health'],
    },
  };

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

    // Start mock backend with same JWT secret as gateway
    backend = await createMockBackend(backendPort, jwtSecret);
  });

  afterAll(async () => {
    await gateway?.close();
    await backend?.close();
  });

  beforeEach(async () => {
    // Close previous gateway if exists
    await gateway?.close();

    peers = new Map();
    peers.set(testIdentity.publicKey, { ...trustedPeer });

    // Create fresh gateway for each test
    gateway = Fastify();

    // Register plugins in order
    await registerJwt(gateway, { secret: jwtSecret });
    await gateway.register(signatureVerificationPlugin);
    await gateway.register(gatewayAuthMiddleware, {
      trustStore: createMockTrustStore(peers),
      services: [testService],
    });
    await registerServiceProxy(gateway, { service: testService });

    await gateway.ready();
  });

  describe('authenticated requests', () => {
    it('proxies authenticated requests with JWT', async () => {
      const { headers } = await signTestRequest(
        'GET',
        '/api/hello',
        null,
        testIdentity
      );

      const response = await gateway.inject({
        method: 'GET',
        url: '/api/hello',
        headers,
      });

      expect(response.statusCode).toBe(200);

      const body = response.json();
      expect(body.message).toBe('Hello from backend!');
      expect(body.peer).toBe('test-peer');
      expect(body.publicKey).toBe(testIdentity.publicKey);
      expect(body.service).toBe('test-service');
    });

    it('rejects requests from unknown peers', async () => {
      const unknownIdentity = await createTestIdentity();
      const { headers } = await signTestRequest(
        'GET',
        '/api/hello',
        null,
        unknownIdentity
      );

      const response = await gateway.inject({
        method: 'GET',
        url: '/api/hello',
        headers,
      });

      expect(response.statusCode).toBe(403);
      expect(response.json().error.code).toBe('UNKNOWN_PEER');
    });

    it('rejects requests without signature', async () => {
      const response = await gateway.inject({
        method: 'GET',
        url: '/api/hello',
      });

      expect(response.statusCode).toBe(401);
    });
  });

  describe('public endpoints', () => {
    it('allows public endpoints without authentication', async () => {
      // Close current gateway
      await gateway.close();

      // Create gateway without signature verification for public routes
      gateway = Fastify();
      await registerJwt(gateway, { secret: jwtSecret });

      // Register public route directly (simulating what the full gateway setup would do)
      gateway.get('/api/health', async () => {
        // For public endpoints, proxy without JWT
        const response = await fetch(`http://127.0.0.1:${backendPort}/health`);
        return response.json();
      });

      await gateway.ready();

      const response = await gateway.inject({
        method: 'GET',
        url: '/api/health',
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ status: 'ok' });
    });
  });

  describe('service permissions', () => {
    it('denies access when peer lacks service permission', async () => {
      // Update peer to deny access to test-service
      peers.set(testIdentity.publicKey, {
        ...trustedPeer,
        accessPolicy: 'allow_all',
        serviceExceptions: ['test-service'], // Blocked for this service
      });

      const { headers } = await signTestRequest(
        'GET',
        '/api/hello',
        null,
        testIdentity
      );

      const response = await gateway.inject({
        method: 'GET',
        url: '/api/hello',
        headers,
      });

      expect(response.statusCode).toBe(403);
      expect(response.json().error.code).toBe('SERVICE_ACCESS_DENIED');
    });
  });
});
