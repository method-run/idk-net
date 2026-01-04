import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { FastifyInstance } from 'fastify';
import { createGateway } from '@/gateway/create-gateway';
import { createTestIdentity, signTestRequest } from '@/crypto/test-helpers';
import type { TrustStoreService } from '@/trust-store';
import type { TrustedPeer, PeerStatus } from '@/db/schema';
import peerRoutes from './peers';

/**
 * Create a mock trust store for testing.
 */
function createMockTrustStore(): {
  trustStore: TrustStoreService;
  peers: Map<string, TrustedPeer>;
} {
  const peers = new Map<string, TrustedPeer>();

  const trustStore: TrustStoreService = {
    async getPeerByPublicKey(publicKey: string) {
      return peers.get(publicKey) ?? null;
    },
    async canAccessService(publicKey: string, serviceName: string) {
      const peer = peers.get(publicKey);

      if (!peer || (peer.status !== 'trusted' && peer.status !== 'owner')) {
        return false;
      }

      const isException = peer.serviceExceptions.includes(serviceName);
      return peer.accessPolicy === 'allow_all' ? !isException : isException;
    },
    async updateLastSeen() {},
    async addPeer(contactCard, options) {
      const card =
        typeof contactCard === 'string' ? JSON.parse(contactCard) : contactCard;
      const existing = peers.get(card.public_key);

      if (existing) {
        throw new Error('Peer with this public key already exists');
      }

      const peer: TrustedPeer = {
        id: `peer-${Date.now()}`,
        nickname: card.nickname,
        publicKey: card.public_key,
        endpoints: card.endpoints ?? [],
        email: card.email ?? null,
        accessPolicy: 'allow_all',
        serviceExceptions: [],
        allowSharing: true,
        status: (options?.status ?? 'pending') as PeerStatus,
        notes: options?.notes ?? null,
        addedAt: new Date(),
        lastSeen: null,
      };
      peers.set(card.public_key, peer);
      return peer;
    },
    async listPeers(filters) {
      let result = Array.from(peers.values());

      if (filters?.status) {
        result = result.filter((p) => p.status === filters.status);
      }

      const offset = filters?.offset ?? 0;
      const limit = filters?.limit ?? 50;
      return { peers: result.slice(offset, offset + limit), total: result.length };
    },
    async updatePeer(publicKey, updates) {
      const peer = peers.get(publicKey);

      if (!peer) {
        return null;
      }

      const updated = { ...peer, ...updates };
      peers.set(publicKey, updated);
      return updated;
    },
    async removePeer(publicKey) {
      peers.delete(publicKey);
      return true;
    },
  };

  return { trustStore, peers };
}

describe('Peer Routes', () => {
  let gateway: FastifyInstance;
  let ownerIdentity: Awaited<ReturnType<typeof createTestIdentity>>;
  let trustedPeerIdentity: Awaited<ReturnType<typeof createTestIdentity>>;
  let mockStore: ReturnType<typeof createMockTrustStore>;

  const jwtSecret = 'peer-routes-test-secret-32-chars!';

  beforeAll(async () => {
    ownerIdentity = await createTestIdentity();
    trustedPeerIdentity = await createTestIdentity();
  });

  beforeEach(async () => {
    mockStore = createMockTrustStore();

    // Add owner to trust store
    mockStore.peers.set(ownerIdentity.publicKey, {
      id: 'owner-id',
      nickname: 'test-owner',
      publicKey: ownerIdentity.publicKey,
      endpoints: [],
      email: null,
      accessPolicy: 'allow_all',
      serviceExceptions: [],
      allowSharing: true,
      status: 'owner',
      notes: null,
      addedAt: new Date(),
      lastSeen: null,
    });

    // Add regular trusted peer
    mockStore.peers.set(trustedPeerIdentity.publicKey, {
      id: 'trusted-peer-id',
      nickname: 'trusted-peer',
      publicKey: trustedPeerIdentity.publicKey,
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

    // Create gateway
    gateway = await createGateway({
      trustStore: mockStore.trustStore,
      jwtSecret,
      services: [],
    });

    // Register peer routes
    await gateway.register(peerRoutes, { trustStore: mockStore.trustStore });
    await gateway.ready();
  });

  afterAll(async () => {
    await gateway?.close();
  });

  describe('authorization', () => {
    it('returns 401 for unsigned requests', async () => {
      const response = await gateway.inject({
        method: 'GET',
        url: '/peers',
      });

      expect(response.statusCode).toBe(401);
    });

    it('returns 403 for non-owner trusted peer', async () => {
      const { headers } = await signTestRequest('GET', '/peers', null, trustedPeerIdentity);

      const response = await gateway.inject({
        method: 'GET',
        url: '/peers',
        headers,
      });

      expect(response.statusCode).toBe(403);
      expect(response.json().error.code).toBe('OWNER_REQUIRED');
    });

    it('allows owner to access peer routes', async () => {
      const { headers } = await signTestRequest('GET', '/peers', null, ownerIdentity);

      const response = await gateway.inject({
        method: 'GET',
        url: '/peers',
        headers,
      });

      expect(response.statusCode).toBe(200);
    });
  });

  describe('GET /peers', () => {
    it('lists all peers', async () => {
      const { headers } = await signTestRequest('GET', '/peers', null, ownerIdentity);

      const response = await gateway.inject({
        method: 'GET',
        url: '/peers',
        headers,
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.total).toBe(2); // owner + trusted peer
      expect(body.peers).toHaveLength(2);
    });

    it('filters by status', async () => {
      const { headers } = await signTestRequest('GET', '/peers?status=owner', null, ownerIdentity);

      const response = await gateway.inject({
        method: 'GET',
        url: '/peers?status=owner',
        headers,
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.peers).toHaveLength(1);
      expect(body.peers[0].status).toBe('owner');
    });
  });

  describe('POST /peers', () => {
    it('adds a new peer', async () => {
      const newPeer = {
        contact_card: {
          public_key: 'ed25519:NEWPEERKEY123456789012345678901234567890123=',
          nickname: 'new-peer',
          endpoints: ['http://localhost:3000'],
        },
        status: 'trusted',
      };
      const body = JSON.stringify(newPeer);

      const { headers } = await signTestRequest('POST', '/peers', body, ownerIdentity);

      const response = await gateway.inject({
        method: 'POST',
        url: '/peers',
        headers: { ...headers, 'content-type': 'application/json' },
        payload: newPeer,
      });

      expect(response.statusCode).toBe(201);
      const responseBody = response.json();
      expect(responseBody.nickname).toBe('new-peer');
      expect(responseBody.status).toBe('trusted');
    });

    it('returns 400 for missing contact_card', async () => {
      const body = JSON.stringify({});
      const { headers } = await signTestRequest('POST', '/peers', body, ownerIdentity);

      const response = await gateway.inject({
        method: 'POST',
        url: '/peers',
        headers: { ...headers, 'content-type': 'application/json' },
        payload: {},
      });

      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('CONTACT_CARD_REQUIRED');
    });

    it('returns 400 when trying to add owner status', async () => {
      const newPeer = {
        contact_card: {
          public_key: 'ed25519:WOULDBEOWNER123456789012345678901234567890=',
          nickname: 'would-be-owner',
        },
        status: 'owner',
      };
      const body = JSON.stringify(newPeer);
      const { headers } = await signTestRequest('POST', '/peers', body, ownerIdentity);

      const response = await gateway.inject({
        method: 'POST',
        url: '/peers',
        headers: { ...headers, 'content-type': 'application/json' },
        payload: newPeer,
      });

      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('INVALID_STATUS');
    });

    it('returns 409 for duplicate public key', async () => {
      const duplicatePeer = {
        contact_card: {
          public_key: trustedPeerIdentity.publicKey,
          nickname: 'duplicate',
        },
      };
      const body = JSON.stringify(duplicatePeer);
      const { headers } = await signTestRequest('POST', '/peers', body, ownerIdentity);

      const response = await gateway.inject({
        method: 'POST',
        url: '/peers',
        headers: { ...headers, 'content-type': 'application/json' },
        payload: duplicatePeer,
      });

      expect(response.statusCode).toBe(409);
      expect(response.json().error.code).toBe('PEER_EXISTS');
    });
  });

  describe('GET /peers/:publicKey', () => {
    it('returns a specific peer', async () => {
      const url = `/peers/${encodeURIComponent(trustedPeerIdentity.publicKey)}`;
      const { headers } = await signTestRequest('GET', url, null, ownerIdentity);

      const response = await gateway.inject({
        method: 'GET',
        url,
        headers,
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.nickname).toBe('trusted-peer');
      expect(body.public_key).toBe(trustedPeerIdentity.publicKey);
    });

    it('returns 404 for unknown peer', async () => {
      const url = '/peers/ed25519:UNKNOWNPEER123456789012345678901234567890=';
      const { headers } = await signTestRequest('GET', url, null, ownerIdentity);

      const response = await gateway.inject({
        method: 'GET',
        url,
        headers,
      });

      expect(response.statusCode).toBe(404);
      expect(response.json().error.code).toBe('PEER_NOT_FOUND');
    });
  });

  describe('PATCH /peers/:publicKey', () => {
    it('updates peer status', async () => {
      const url = `/peers/${encodeURIComponent(trustedPeerIdentity.publicKey)}`;
      const updates = { status: 'blocked' };
      const body = JSON.stringify(updates);
      const { headers } = await signTestRequest('PATCH', url, body, ownerIdentity);

      const response = await gateway.inject({
        method: 'PATCH',
        url,
        headers: { ...headers, 'content-type': 'application/json' },
        payload: updates,
      });

      expect(response.statusCode).toBe(200);
      const responseBody = response.json();
      expect(responseBody.status).toBe('blocked');
      expect(responseBody.updated).toBe(true);
    });

    it('returns 400 when trying to set owner status', async () => {
      const url = `/peers/${encodeURIComponent(trustedPeerIdentity.publicKey)}`;
      const updates = { status: 'owner' };
      const body = JSON.stringify(updates);
      const { headers } = await signTestRequest('PATCH', url, body, ownerIdentity);

      const response = await gateway.inject({
        method: 'PATCH',
        url,
        headers: { ...headers, 'content-type': 'application/json' },
        payload: updates,
      });

      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('INVALID_STATUS');
    });

    it('returns 404 for unknown peer', async () => {
      const url = '/peers/ed25519:UNKNOWNPEER123456789012345678901234567890=';
      const updates = { status: 'blocked' };
      const body = JSON.stringify(updates);
      const { headers } = await signTestRequest('PATCH', url, body, ownerIdentity);

      const response = await gateway.inject({
        method: 'PATCH',
        url,
        headers: { ...headers, 'content-type': 'application/json' },
        payload: updates,
      });

      expect(response.statusCode).toBe(404);
    });
  });

  describe('DELETE /peers/:publicKey', () => {
    it('removes a peer', async () => {
      const url = `/peers/${encodeURIComponent(trustedPeerIdentity.publicKey)}`;
      const { headers } = await signTestRequest('DELETE', url, null, ownerIdentity);

      const response = await gateway.inject({
        method: 'DELETE',
        url,
        headers,
      });

      expect(response.statusCode).toBe(200);
      expect(response.json().deleted).toBe(true);

      // Verify peer is gone
      expect(mockStore.peers.has(trustedPeerIdentity.publicKey)).toBe(false);
    });

    it('returns 400 when trying to delete owner', async () => {
      const url = `/peers/${encodeURIComponent(ownerIdentity.publicKey)}`;
      const { headers } = await signTestRequest('DELETE', url, null, ownerIdentity);

      const response = await gateway.inject({
        method: 'DELETE',
        url,
        headers,
      });

      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('CANNOT_DELETE_OWNER');
    });

    it('returns 404 for unknown peer', async () => {
      const url = '/peers/ed25519:UNKNOWNPEER123456789012345678901234567890=';
      const { headers } = await signTestRequest('DELETE', url, null, ownerIdentity);

      const response = await gateway.inject({
        method: 'DELETE',
        url,
        headers,
      });

      expect(response.statusCode).toBe(404);
    });
  });
});
