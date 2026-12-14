import { test, expect, beforeEach, afterEach, vi } from 'vitest';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { registerTrustStoreAdminRoutes, registerTrustStoreInternalRoutes } from './routes.js';
import type { IdentityService } from '../identity/service.js';
import { createMockTrustStoreDb } from '../db/test-helpers.js';
import type { ContactCard } from '../crypto/contact-card.js';
import { computeHashDomain } from '../crypto/hash-domain.js';
import { pinnedRequest } from '../net/pinned-fetch.js';
import { OWN_CARD_ERROR } from './invite.js';
import { cardDigest } from '../identity/broadcast-card.js';

vi.mock('../net/pinned-fetch.js', () => ({
  pinnedRequest: vi.fn(),
}));

const JWT_SECRET = 'test-secret-minimum-32-characters-long!!';

const MOCK_CONTACT_CARD: ContactCard = {
  version: 2,
  nickname: 'my-node',
  public_key: 'ed25519:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=',
  hash_domain: 'abcd1234',
  endpoints: ['http://localhost:9999'],
};

function createMockIdentityService(): IdentityService {
  return {
    async ensureIdentity() {},
    async getIdentity() {
      return {
        nickname: 'my-node',
        publicKey: MOCK_CONTACT_CARD.public_key,
        nodeUrl: null,
        contactCard: MOCK_CONTACT_CARD,
      };
    },
    async getTlsCert() {
      return null;
    },
    async ensureCustomCa() {},
    async ensureServingCert() {
      return false;
    },
    async getCustomCaCert() {
      return null;
    },
    async prepareNextCa() {
      throw new Error('not used');
    },
    async getNextCaInfo() {
      return null;
    },
    async getNextCaCert() {
      return null;
    },
    async cancelNextCa() {},
    async switchToNextCa() {
      throw new Error('not used');
    },
    async getCaOverlap() {
      return null;
    },
    async extendCaOverlap() {
      throw new Error('not used');
    },
    async endCaOverlap() {},
    async markCaOverlapReminded() {},
    async getCaInfo() {
      return null;
    },
    async getTrustMode() {
      return 'private' as const;
    },
    async setTrustMode() {},
    async getDuckdnsConfig() {
      return null;
    },
    async getDuckdnsStatus() {
      return null;
    },
    async setDuckdnsConfig() {},
    async clearDuckdnsConfig() {},
    async recordDuckdnsCheck() {},
    async recordDuckdnsAdminCheck() {},
    async getConnectivityState() {
      return null;
    },
    async recordConnectivityCheck() {},
    async getWebhookState() {
      return { url: null, lastFiredAt: null, lastError: null, lastAddress: null, lastKind: null };
    },
    async setWebhookUrl() {},
    async clearWebhookConfig() {},
    async recordWebhookFire() {},
    async testWebhook() {
      return { ok: true };
    },
    async getLetsEncryptCert() {
      return null;
    },
    async getLetsEncryptStatus() {
      return { hasCert: false, names: [], notAfter: null, lastAttemptAt: null, lastError: null };
    },
    async saveLetsEncryptCert() {},
    async clearLetsEncryptCert() {},
    async recordLetsEncryptError() {},
    async updateNickname() {},
    async updateNodeUrl() {},
    async signRequest() {
      return { 'X-IDK-Signature': 'mock', 'X-IDK-PublicKey': 'mock' };
    },
  };
}

let mockDb: ReturnType<typeof createMockTrustStoreDb>;
let mockIdentityService: IdentityService;

beforeEach(() => {
  mockDb = createMockTrustStoreDb();
  mockIdentityService = createMockIdentityService();
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function buildTestApp() {
  const app = Fastify();
  await app.register(cookie);
  await app.register(jwt, { secret: JWT_SECRET });
  await app.register(async (app) => {
    await registerTrustStoreInternalRoutes(app, mockDb);
    await registerTrustStoreAdminRoutes(app, mockDb, mockIdentityService);
  });
  await app.ready();
  return app;
}

const VALID_CONTACT_CARD = {
  version: 2,
  nickname: 'alice',
  public_key: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
  hash_domain: computeHashDomain('ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='),
  endpoints: ['http://alice-node.example.com:8080'],
};

test('GET /peers without auth returns 401', async () => {
  const app = await buildTestApp();
  const response = await app.inject({ method: 'GET', url: '/peers' });
  await app.close();
  expect(response.statusCode).toBe(401);
});

test('GET /peers with auth returns empty list', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'GET',
    url: '/peers',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual([]);
});

test('POST /peers sets status to invited when invite succeeds', async () => {
  vi.mocked(pinnedRequest).mockResolvedValueOnce({ status: 200, body: '{"ok":true}' });
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'POST',
    url: '/peers',
    cookies: { idk_session: token },
    payload: { contactCard: VALID_CONTACT_CARD },
  });

  await app.close();
  expect(response.statusCode).toBe(201);
  const peer = response.json();
  expect(peer.nickname).toBe('alice');
  expect(peer.status).toBe('invited');
});

test('POST /peers sets status to trusted when remote already accepted (mutual)', async () => {
  vi.mocked(pinnedRequest).mockResolvedValueOnce({ status: 200, body: '{"ok":true,"mutual":true}' });
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'POST',
    url: '/peers',
    cookies: { idk_session: token },
    payload: { contactCard: VALID_CONTACT_CARD },
  });

  await app.close();
  expect(response.statusCode).toBe(201);
  expect(response.json().status).toBe('trusted');
});

test('POST /peers sets status to invite_failed when request throws', async () => {
  vi.mocked(pinnedRequest).mockRejectedValueOnce(new Error('Connection refused'));
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'POST',
    url: '/peers',
    cookies: { idk_session: token },
    payload: { contactCard: VALID_CONTACT_CARD },
  });

  await app.close();
  expect(response.statusCode).toBe(201);
  expect(response.json().status).toBe('invite_failed');
});

test('POST /peers sets status to invite_failed when no endpoints', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const cardNoEndpoints = { ...VALID_CONTACT_CARD, endpoints: [] };

  const response = await app.inject({
    method: 'POST',
    url: '/peers',
    cookies: { idk_session: token },
    payload: { contactCard: cardNoEndpoints },
  });

  await app.close();
  expect(response.statusCode).toBe(201);
  expect(response.json().status).toBe('invite_failed');
});

test('POST /peers rejects invalid contact card', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'POST',
    url: '/peers',
    cookies: { idk_session: token },
    payload: { contactCard: { version: 2, nickname: 'bob' } },
  });

  await app.close();
  expect(response.statusCode).toBe(400);
});

test('POST /peers rejects duplicate public key', async () => {
  vi.mocked(pinnedRequest).mockResolvedValue({ status: 200, body: '{"ok":true}' });
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  await app.inject({
    method: 'POST',
    url: '/peers',
    cookies: { idk_session: token },
    payload: { contactCard: VALID_CONTACT_CARD },
  });

  const response = await app.inject({
    method: 'POST',
    url: '/peers',
    cookies: { idk_session: token },
    payload: { contactCard: VALID_CONTACT_CARD },
  });

  await app.close();
  expect(response.statusCode).toBe(409);
});

test("POST /peers refuses your own node's card, and sends nothing", async () => {
  vi.mocked(pinnedRequest).mockClear();
  const ownKey = `ed25519:${Buffer.alloc(32, 7).toString('base64')}`;
  const ownCard = {
    ...MOCK_CONTACT_CARD,
    public_key: ownKey,
    hash_domain: computeHashDomain(ownKey),
    endpoints: ['https://203.0.113.9:8443'],
  };
  const identity = await mockIdentityService.getIdentity();
  vi.spyOn(mockIdentityService, 'getIdentity').mockResolvedValue({
    ...identity!,
    publicKey: ownKey,
    contactCard: ownCard,
  });
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'POST',
    url: '/peers',
    cookies: { idk_session: token },
    payload: { contactCard: ownCard },
  });

  await app.close();
  expect(response.statusCode).toBe(400);
  expect(response.json().error).toBe(OWN_CARD_ERROR);
  expect(pinnedRequest).not.toHaveBeenCalled();
  expect(mockDb._peers).toHaveLength(0);
});

test('PUT /peers/:id updates nickname', async () => {
  const peer = await mockDb.addPeer({
    nickname: 'alice',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: [],
  });

  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'PUT',
    url: `/peers/${peer.id}`,
    cookies: { idk_session: token },
    payload: { nickname: 'alice-renamed' },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json().nickname).toBe('alice-renamed');
});

test('PUT /peers/:id does not allow status changes', async () => {
  const peer = await mockDb.addPeer({
    nickname: 'alice',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: [],
    status: 'invited',
  });

  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'PUT',
    url: `/peers/${peer.id}`,
    cookies: { idk_session: token },
    payload: { status: 'trusted' },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json().status).toBe('invited');
});

test('PUT /peers/:id returns 404 for unknown id', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'PUT',
    url: '/peers/00000000-0000-0000-0000-000000000000',
    cookies: { idk_session: token },
    payload: { nickname: 'new-name' },
  });

  await app.close();
  expect(response.statusCode).toBe(404);
});

test('DELETE /peers/:id removes peer', async () => {
  const peer = await mockDb.addPeer({
    nickname: 'alice',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: [],
  });

  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'DELETE',
    url: `/peers/${peer.id}`,
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json().ok).toBe(true);
});

test('DELETE /peers/:id returns 404 for unknown id', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'DELETE',
    url: '/peers/00000000-0000-0000-0000-000000000000',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(404);
});

test('GET /internal/peers/:publicKey returns 403 from non-internal IP', async () => {
  const app = await buildTestApp();

  const response = await app.inject({
    method: 'GET',
    url: '/internal/peers/ed25519:AAAA',
    remoteAddress: '203.0.113.50',
  });

  await app.close();
  expect(response.statusCode).toBe(403);
  expect(response.json().error).toContain('Forbidden');
});

test('GET /internal/peers/:publicKey returns peer when found', async () => {
  const app = await buildTestApp();

  await mockDb.addPeer({
    nickname: 'test-peer',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: [],
  });

  const response = await app.inject({
    method: 'GET',
    url: '/internal/peers/ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  const body = response.json();
  expect(body.nickname).toBe('test-peer');
  expect(body.status).toBe('trusted');
});

test('GET /internal/peers/:publicKey returns 404 when not found', async () => {
  const app = await buildTestApp();

  const response = await app.inject({
    method: 'GET',
    url: '/internal/peers/ed25519:UNKNOWN',
  });

  await app.close();
  expect(response.statusCode).toBe(404);
});

test('GET /internal/peers/:publicKey does not require authentication', async () => {
  const app = await buildTestApp();

  const response = await app.inject({
    method: 'GET',
    url: '/internal/peers/ed25519:UNKNOWN',
  });

  await app.close();
  // Should get 404 (not found) rather than 401 (unauthorized)
  expect(response.statusCode).toBe(404);
});

test('POST /peers/:id/accept transitions pending_inbound to trusted', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const peer = await mockDb.addPeer({
    nickname: 'inviter',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: [],
    status: 'pending_inbound',
  });

  const response = await app.inject({
    method: 'POST',
    url: `/peers/${peer.id}/accept`,
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json().ok).toBe(true);
  expect(mockDb._peers[0].status).toBe('trusted');
});

test('POST /peers/:id/accept returns 400 for non-pending_inbound peer', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const peer = await mockDb.addPeer({
    nickname: 'already-trusted',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: [],
    status: 'trusted',
  });

  const response = await app.inject({
    method: 'POST',
    url: `/peers/${peer.id}/accept`,
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(400);
});

test('POST /peers/:id/accept returns 404 for unknown peer', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'POST',
    url: '/peers/00000000-0000-0000-0000-000000000000/accept',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(404);
});

test('POST /peers/:id/retry sets status to invited on success', async () => {
  vi.mocked(pinnedRequest).mockResolvedValueOnce({ status: 200, body: '{"ok":true}' });
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const peer = await mockDb.addPeer({
    nickname: 'failed-peer',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://localhost:9999'],
    status: 'invite_failed',
  });

  const response = await app.inject({
    method: 'POST',
    url: `/peers/${peer.id}/retry`,
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json().status).toBe('invited');
  expect(mockDb._peers[0].status).toBe('invited');
});

test('POST /peers/:id/retry sets status to trusted when mutual', async () => {
  vi.mocked(pinnedRequest).mockResolvedValueOnce({ status: 200, body: '{"ok":true,"mutual":true}' });
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const peer = await mockDb.addPeer({
    nickname: 'failed-peer',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://localhost:9999'],
    status: 'invite_failed',
  });

  const response = await app.inject({
    method: 'POST',
    url: `/peers/${peer.id}/retry`,
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json().status).toBe('trusted');
  expect(mockDb._peers[0].status).toBe('trusted');
});

test('POST /peers/:id/retry returns 502 when request throws', async () => {
  vi.mocked(pinnedRequest).mockRejectedValueOnce(new Error('Connection refused'));
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const peer = await mockDb.addPeer({
    nickname: 'failed-peer',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://localhost:9999'],
    status: 'invite_failed',
  });

  const response = await app.inject({
    method: 'POST',
    url: `/peers/${peer.id}/retry`,
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(502);
});

test('POST /peers/:id/retry returns 400 for non-retryable status', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const peer = await mockDb.addPeer({
    nickname: 'trusted-peer',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://localhost:9999'],
    status: 'trusted',
  });

  const response = await app.inject({
    method: 'POST',
    url: `/peers/${peer.id}/retry`,
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(400);
});

test('POST /peers/:id/retry allows retry from invited status', async () => {
  vi.mocked(pinnedRequest).mockResolvedValueOnce({ status: 200, body: '{"ok":true,"mutual":true}' });
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const peer = await mockDb.addPeer({
    nickname: 'invited-peer',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://localhost:9999'],
    status: 'invited',
  });

  const response = await app.inject({
    method: 'POST',
    url: `/peers/${peer.id}/retry`,
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json().status).toBe('trusted');
  expect(mockDb._peers[0].status).toBe('trusted');
});

test('POST /peers/:id/retry returns 404 for unknown peer', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'POST',
    url: '/peers/00000000-0000-0000-0000-000000000000/retry',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(404);
});

test('POST /peers/:id/accept requires auth', async () => {
  const app = await buildTestApp();

  const response = await app.inject({
    method: 'POST',
    url: '/peers/00000000-0000-0000-0000-000000000000/accept',
  });

  await app.close();
  expect(response.statusCode).toBe(401);
});

test('POST /peers/:id/retry requires auth', async () => {
  const app = await buildTestApp();

  const response = await app.inject({
    method: 'POST',
    url: '/peers/00000000-0000-0000-0000-000000000000/retry',
  });

  await app.close();
  expect(response.statusCode).toBe(401);
});

test('GET /internal/resolve/:hashDomain returns peer endpoint when found', async () => {
  const app = await buildTestApp();

  await mockDb.addPeer({
    nickname: 'test-peer',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://localhost:9999'],
    status: 'trusted',
  });

  const response = await app.inject({
    method: 'GET',
    url: '/internal/resolve/abcd1234',
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  const body = response.json();
  expect(body.endpoint).toBe('http://localhost:9999');
  expect(body.publicKey).toBe('ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=');
});

test('GET /internal/resolve/:hashDomain returns 404 when not found', async () => {
  const app = await buildTestApp();

  const response = await app.inject({
    method: 'GET',
    url: '/internal/resolve/deadbeef',
  });

  await app.close();
  expect(response.statusCode).toBe(404);
});

test('GET /internal/resolve/:hashDomain returns 403 for non-trusted peer', async () => {
  const app = await buildTestApp();

  await mockDb.addPeer({
    nickname: 'pending-peer',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://localhost:9999'],
    status: 'pending_inbound',
  });

  const response = await app.inject({
    method: 'GET',
    url: '/internal/resolve/abcd1234',
  });

  await app.close();
  expect(response.statusCode).toBe(403);
});

test('GET /internal/resolve/:hashDomain does not require authentication', async () => {
  const app = await buildTestApp();

  const response = await app.inject({
    method: 'GET',
    url: '/internal/resolve/deadbeef',
  });

  await app.close();
  // Should get 404 (not found) rather than 401 (unauthorized)
  expect(response.statusCode).toBe(404);
});

// Block/unblock tests

test('POST /peers/:id/block transitions trusted to blocked', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const peer = await mockDb.addPeer({
    nickname: 'trusted-peer',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://localhost:9999'],
    status: 'trusted',
  });

  const response = await app.inject({
    method: 'POST',
    url: `/peers/${peer.id}/block`,
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json().ok).toBe(true);
  expect(mockDb._peers[0].status).toBe('blocked');
});

test('POST /peers/:id/block transitions pending_inbound to blocked', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const peer = await mockDb.addPeer({
    nickname: 'pending-peer',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://localhost:9999'],
    status: 'pending_inbound',
  });

  const response = await app.inject({
    method: 'POST',
    url: `/peers/${peer.id}/block`,
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(mockDb._peers[0].status).toBe('blocked');
});

test('POST /peers/:id/block returns 400 for invited peer', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const peer = await mockDb.addPeer({
    nickname: 'invited-peer',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://localhost:9999'],
    status: 'invited',
  });

  const response = await app.inject({
    method: 'POST',
    url: `/peers/${peer.id}/block`,
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(400);
});

test('POST /peers/:id/block returns 400 for already blocked peer', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const peer = await mockDb.addPeer({
    nickname: 'blocked-peer',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://localhost:9999'],
    status: 'blocked',
  });

  const response = await app.inject({
    method: 'POST',
    url: `/peers/${peer.id}/block`,
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(400);
});

test('POST /peers/:id/block returns 404 for unknown peer', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'POST',
    url: '/peers/00000000-0000-0000-0000-000000000000/block',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(404);
});

test('POST /peers/:id/block requires auth', async () => {
  const app = await buildTestApp();

  const response = await app.inject({
    method: 'POST',
    url: '/peers/00000000-0000-0000-0000-000000000000/block',
  });

  await app.close();
  expect(response.statusCode).toBe(401);
});

test('POST /peers/:id/unblock transitions blocked to trusted', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const peer = await mockDb.addPeer({
    nickname: 'blocked-peer',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://localhost:9999'],
    status: 'blocked',
  });

  const response = await app.inject({
    method: 'POST',
    url: `/peers/${peer.id}/unblock`,
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json().ok).toBe(true);
  expect(mockDb._peers[0].status).toBe('trusted');
});

test('POST /peers/:id/unblock returns 400 for non-blocked peer', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const peer = await mockDb.addPeer({
    nickname: 'trusted-peer',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://localhost:9999'],
    status: 'trusted',
  });

  const response = await app.inject({
    method: 'POST',
    url: `/peers/${peer.id}/unblock`,
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(400);
});

test('POST /peers/:id/unblock returns 404 for unknown peer', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'POST',
    url: '/peers/00000000-0000-0000-0000-000000000000/unblock',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(404);
});

test('POST /peers/:id/unblock requires auth', async () => {
  const app = await buildTestApp();

  const response = await app.inject({
    method: 'POST',
    url: '/peers/00000000-0000-0000-0000-000000000000/unblock',
  });

  await app.close();
  expect(response.statusCode).toBe(401);
});

test('POST /peers stores tls_fingerprint from v3 contact card', async () => {
  vi.mocked(pinnedRequest).mockResolvedValueOnce({ status: 200, body: '{"ok":true}' });
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });
  const fingerprint = 'c'.repeat(64);

  const v3Card = {
    version: 3,
    nickname: 'alice',
    public_key: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hash_domain: VALID_CONTACT_CARD.hash_domain,
    endpoints: ['http://alice-node.example.com:8080'],
    tls_fingerprint: fingerprint,
  };

  const response = await app.inject({
    method: 'POST',
    url: '/peers',
    cookies: { idk_session: token },
    payload: { contactCard: v3Card },
  });

  await app.close();
  expect(response.statusCode).toBe(201);
  expect(mockDb._peers).toHaveLength(1);
  expect(mockDb._peers[0].tlsFingerprint).toBe(fingerprint);
});

test('GET /internal/peers returns only trusted peers', async () => {
  // Add peers with different statuses
  await mockDb.addPeer({
    nickname: 'trusted-peer',
    publicKey: 'ed25519:trusted111111111111111111111111111111111111111=',
    hashDomain: 'aaaa1111',
    endpoints: ['http://example.com:8080'],
    status: 'trusted',
  });
  await mockDb.addPeer({
    nickname: 'invited-peer',
    publicKey: 'ed25519:invited111111111111111111111111111111111111111=',
    hashDomain: 'bbbb2222',
    endpoints: ['http://example.com:8081'],
    status: 'invited',
  });
  await mockDb.addPeer({
    nickname: 'pending-peer',
    publicKey: 'ed25519:pending111111111111111111111111111111111111111=',
    hashDomain: 'cccc3333',
    endpoints: ['http://example.com:8082'],
    status: 'pending_inbound',
  });

  const app = await buildTestApp();

  const response = await app.inject({
    method: 'GET',
    url: '/internal/peers',
  });

  await app.close();

  expect(response.statusCode).toBe(200);
  const peers = response.json();
  expect(peers).toHaveLength(1);
  expect(peers[0].nickname).toBe('trusted-peer');
  expect(peers[0].hashDomain).toBe('aaaa1111');
  expect(peers[0].status).toBe('trusted');
  // Should NOT include sensitive fields
  expect(peers[0].publicKey).toBeUndefined();
  expect(peers[0].endpoints).toBeUndefined();
});

// --- Card status and Send now ---

async function addTrustedFriend() {
  return mockDb.addPeer({
    nickname: 'alice',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://localhost:9999'],
    status: 'trusted',
  });
}

test('GET /peers says whether each friend has your latest card', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });
  const current = await addTrustedFriend();
  current.cardConfirmedDigest = cardDigest(MOCK_CONTACT_CARD);
  const behind = await mockDb.addPeer({
    nickname: 'bob',
    publicKey: 'ed25519:CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC=',
    hashDomain: 'cdef5678',
    endpoints: ['http://localhost:9998'],
    status: 'trusted',
  });
  behind.cardConfirmedDigest = 'an older card';

  const response = await app.inject({ method: 'GET', url: '/peers', cookies: { idk_session: token } });

  await app.close();
  const byName = Object.fromEntries(response.json().map((p: { nickname: string }) => [p.nickname, p]));
  expect(byName.alice.cardUpToDate).toBe(true);
  expect(byName.bob.cardUpToDate).toBe(false);
});

test('POST /peers/:id/send-card sends your card now and reports the result', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });
  const friend = await addTrustedFriend();
  friend.cardFailedAttempts = 3;
  friend.cardNextAttemptAt = new Date(Date.now() + 3_600_000);
  vi.mocked(pinnedRequest).mockResolvedValueOnce({ status: 200, body: '{"ok":true}' });

  const response = await app.inject({
    method: 'POST',
    url: `/peers/${friend.id}/send-card`,
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json()).toMatchObject({ ok: true, cardUpToDate: true, cardLastError: null });
  expect(friend.cardFailedAttempts).toBe(0);
});

test('POST /peers/:id/send-card reports the error when the send fails', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });
  const friend = await addTrustedFriend();
  vi.mocked(pinnedRequest).mockRejectedValueOnce(new Error('Connection refused'));

  const response = await app.inject({
    method: 'POST',
    url: `/peers/${friend.id}/send-card`,
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(502);
  expect(response.json()).toMatchObject({ ok: false, cardUpToDate: false });
  expect(response.json().cardLastError).toContain('Connection refused');
});

test('POST /peers/:id/send-card refuses a friend who is not trusted, and an unknown id', async () => {
  const app = await buildTestApp();
  vi.mocked(pinnedRequest).mockClear();
  const token = app.jwt.sign({ username: 'owner' });
  const blocked = await mockDb.addPeer({
    nickname: 'blocked',
    publicKey: 'ed25519:DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD=',
    hashDomain: 'dddd1234',
    endpoints: ['http://localhost:9997'],
    status: 'blocked',
  });

  const notTrusted = await app.inject({
    method: 'POST',
    url: `/peers/${blocked.id}/send-card`,
    cookies: { idk_session: token },
  });
  const unknown = await app.inject({
    method: 'POST',
    url: '/peers/00000000-0000-0000-0000-000000000000/send-card',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(notTrusted.statusCode).toBe(400);
  expect(unknown.statusCode).toBe(404);
  expect(vi.mocked(pinnedRequest)).not.toHaveBeenCalled();
});

test('POST /peers/:id/send-card requires auth', async () => {
  const app = await buildTestApp();
  const friend = await addTrustedFriend();

  const response = await app.inject({ method: 'POST', url: `/peers/${friend.id}/send-card` });

  await app.close();
  expect(response.statusCode).toBe(401);
});

// --- Calls to a friend's node ask for <hash>.idknet by name ---

test("an invite, a retry, and an accept each ask for the friend's <hash>.idknet name", async () => {
  vi.mocked(pinnedRequest).mockClear();
  vi.mocked(pinnedRequest).mockResolvedValue({ status: 200, body: '{"ok":true}' });
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  await app.inject({
    method: 'POST',
    url: '/peers',
    cookies: { idk_session: token },
    payload: { contactCard: VALID_CONTACT_CARD },
  });
  const failed = await mockDb.addPeer({
    nickname: 'failed-peer',
    publicKey: 'ed25519:EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE=',
    hashDomain: 'eeee1234',
    endpoints: ['http://localhost:9999'],
    status: 'invite_failed',
  });
  await app.inject({ method: 'POST', url: `/peers/${failed.id}/retry`, cookies: { idk_session: token } });
  const inviter = await mockDb.addPeer({
    nickname: 'inviter',
    publicKey: 'ed25519:FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF=',
    hashDomain: 'ffff1234',
    endpoints: ['http://localhost:9998'],
    status: 'pending_inbound',
  });
  await app.inject({ method: 'POST', url: `/peers/${inviter.id}/accept`, cookies: { idk_session: token } });

  await app.close();
  const asked = vi.mocked(pinnedRequest).mock.calls.map((c) => c[0].hashDomain);
  expect(asked).toEqual([VALID_CONTACT_CARD.hash_domain, 'eeee1234', 'ffff1234']);
});
