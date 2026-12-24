import { pino } from 'pino';
import { test, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { registerTrustStoreAdminRoutes, registerTrustStoreInternalRoutes } from './routes.js';
import type { IdentityService } from '../identity/service.js';
import { createMockTrustStoreDb } from '../db/test-helpers.js';
import type { ContactCard } from '../crypto/contact-card.js';
import { createTestNode, type TestNode } from '../crypto/test-helpers.js';
import { pinnedRequest } from '../net/pinned-fetch.js';
import {
  NAME_TAKEN_ERROR,
  NOT_A_CODE_ERROR,
  OWN_CARD_ERROR,
  completePendingFriend,
  hashDomainClash,
} from './invite.js';
import { cardDigest } from '../identity/broadcast-card.js';

vi.mock('../net/pinned-fetch.js', () => ({
  pinnedRequest: vi.fn(),
}));

const JWT_SECRET = 'test-secret-minimum-32-characters-long!!';

const MOCK_CONTACT_CARD: ContactCard = {
  version: 4,
  nickname: 'my-node',
  public_key: 'ed25519:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=',
  mldsa_public_key: 'mldsa87:mock',
  hash_domain: 'abcd1234',
  endpoints: ['http://localhost:9999'],
  node_ca: 'node CA',
};
const OWN_NODE_CODE = 'o'.repeat(64);

function createMockIdentityService(): IdentityService {
  return {
    async ensureIdentity() {},
    async getIdentity() {
      return {
        nickname: 'my-node',
        publicKey: MOCK_CONTACT_CARD.public_key,
        nodeUrl: null,
        contactCard: MOCK_CONTACT_CARD,
        nodeCode: OWN_NODE_CODE,
        codeText: `IDK4:${OWN_NODE_CODE};http://localhost:9999;my-node`,
      };
    },
    async getTlsCert() {
      return null;
    },
    async ensureCustomCa() {},
    async signFriendLeaf() {
      return null;
    },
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
      return {
        hasCert: false,
        names: [],
        notAfter: null,
        lastAttemptAt: null,
        lastError: null,
        wildcard: { names: [], notAfter: null, lastAttemptAt: null, lastError: null },
      };
    },
    async saveLetsEncryptCert() {},
    async getLetsEncryptWildcardCert() {
      return null;
    },
    async saveLetsEncryptWildcardCert() {},
    async recordLetsEncryptWildcardError() {},
    async getPublicAppDomain() {
      return null;
    },
    async getEasyModeConfig() {
      return null;
    },
    async clearLetsEncryptCert() {},
    async recordLetsEncryptError() {},
    async updateNickname() {},
    async updateNodeUrl() {},
    async signRequest() {
      return { 'X-IDK-Signature': 'mock', 'X-IDK-PublicKey': 'mock', 'X-IDK-Signature-PQ': 'mock' };
    },
    async getSignedCard() {
      return { version: 4 as const, payload: '{}', sig_ed25519: 'e', sig_mldsa87: 'm' };
    },
    async getNodeTls() {
      return null;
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

let friend: TestNode;
let stranger: TestNode;

beforeAll(async () => {
  [friend, stranger] = await Promise.all([
    createTestNode({ nickname: 'alice', endpoints: ['https://203.0.113.20:8443'] }),
    createTestNode({ nickname: 'mallory' }),
  ]);
});

// The friend's door: it gives `cardFrom`'s card to the card fetch, and answers the invite.
function friendDoor(invite: { status: number; body: string } | Error, cardFrom: () => TestNode = () => friend) {
  vi.mocked(pinnedRequest).mockReset();
  vi.mocked(pinnedRequest).mockImplementation(async (options) => {
    if (options.method === 'GET') return { status: 200, body: JSON.stringify(await cardFrom().signedCard()) };
    if (invite instanceof Error) throw invite;
    return invite;
  });
}

const NOT_YET = { status: 202, body: '{"ok":true,"mutual":false}' };
const MUTUAL = { status: 200, body: '{"ok":true,"mutual":true}' };

async function postCode(app: Awaited<ReturnType<typeof buildTestApp>>, code: unknown) {
  const token = app.jwt.sign({ username: 'owner' });
  return app.inject({ method: 'POST', url: '/peers', cookies: { idk_session: token }, payload: { code } });
}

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

test('POST /peers fetches the card, checks it, stores the friend as invited after "not yet"', async () => {
  friendDoor(NOT_YET);
  const app = await buildTestApp();
  const response = await postCode(app, `Add me on idk-net: ${friend.codeText()}`);

  await app.close();
  expect(response.statusCode).toBe(201);
  expect(response.json()).toMatchObject({
    nickname: 'alice',
    status: 'invited',
    nodeCode: friend.nodeCode,
    publicKey: friend.publicKey,
    mldsaPublicKey: friend.mldsaPublicKey,
    nodeCaCertPem: friend.card.node_ca,
    endpoints: ['https://203.0.113.20:8443'],
  });

  const [fetchCall, inviteCall] = vi.mocked(pinnedRequest).mock.calls.map((c) => c[0]);

  expect(fetchCall).toMatchObject({ method: 'GET', unverified: true });
  expect(fetchCall.url.toString()).toBe(`https://203.0.113.20:8443/peer-rpc/card/${friend.nodeCode}`);
  expect(inviteCall).toMatchObject({ method: 'POST', nodeCaPem: friend.card.node_ca, hashDomain: friend.hashDomain });
  expect(JSON.parse(inviteCall.body!)).toEqual({ signedCard: await mockIdentityService.getSignedCard() });
});

test('POST /peers makes the friend trusted when their node answers mutual, and sends them our card at once', async () => {
  friendDoor(MUTUAL);
  const app = await buildTestApp();
  const response = await postCode(app, friend.codeText());

  expect(response.statusCode).toBe(201);
  expect(response.json().status).toBe('trusted');

  // Card fetch, invite, then our card, without waiting for the minute pass.
  await vi.waitFor(() => expect(vi.mocked(pinnedRequest)).toHaveBeenCalledTimes(3));
  await app.close();
  expect(vi.mocked(pinnedRequest).mock.calls[2][0].url.toString()).toBe(
    'https://203.0.113.20:8443/peer-rpc/contact-card-update',
  );
});

test('POST /peers sends no card when the friend has not added us yet', async () => {
  friendDoor(NOT_YET);
  const app = await buildTestApp();
  await postCode(app, friend.codeText());
  await new Promise((resolve) => setTimeout(resolve, 50));
  await app.close();

  expect(vi.mocked(pinnedRequest)).toHaveBeenCalledTimes(2);
});

test('POST /peers keeps the friend as invite_failed when the invite fails after the card fetch', async () => {
  friendDoor(new Error('Connection reset'));
  const app = await buildTestApp();
  const response = await postCode(app, friend.codeText());

  await app.close();
  expect(response.statusCode).toBe(201);
  expect(response.json().status).toBe('invite_failed');
});

test("POST /peers keeps the code as card_pending when the friend's node can not be reached", async () => {
  vi.mocked(pinnedRequest).mockReset();
  vi.mocked(pinnedRequest).mockRejectedValue(new Error('Connection refused'));
  const app = await buildTestApp();
  const response = await postCode(app, friend.codeText());

  await app.close();
  expect(response.statusCode).toBe(201);
  expect(response.json()).toMatchObject({ status: 'card_pending', nickname: 'alice', publicKey: null });
  expect(mockDb._peers).toHaveLength(1);
  expect(mockDb._peers[0]).toMatchObject({
    nodeCode: friend.nodeCode,
    endpoints: ['https://203.0.113.20:8443'],
    hashDomain: null,
    cardLastError: expect.stringContaining('Could not reach'),
  });
});

test('POST /peers keeps only the code when the card does not match it', async () => {
  friendDoor(MUTUAL, () => stranger);
  const app = await buildTestApp();
  const response = await postCode(app, friend.codeText());

  await app.close();
  expect(response.statusCode).toBe(201);
  expect(mockDb._peers[0]).toMatchObject({
    status: 'card_pending',
    publicKey: null,
    mldsaPublicKey: null,
    nodeCaCertPem: null,
    cardLastError: expect.stringContaining('does not match'),
  });
  expect(vi.mocked(pinnedRequest)).toHaveBeenCalledTimes(1);
});

test('scanning a card_pending friend again takes the new address and adds them at once', async () => {
  vi.mocked(pinnedRequest).mockReset();
  vi.mocked(pinnedRequest).mockRejectedValue(new Error('Connection refused'));
  const app = await buildTestApp();
  await postCode(app, friend.codeText('https://203.0.113.99:8443'));

  friendDoor(NOT_YET);
  const response = await postCode(app, friend.codeText());

  await app.close();
  expect(response.statusCode).toBe(201);
  expect(mockDb._peers).toHaveLength(1);
  expect(mockDb._peers[0]).toMatchObject({
    status: 'invited',
    publicKey: friend.card.public_key,
    hashDomain: friend.card.hash_domain,
    nodeCaCertPem: friend.card.node_ca,
    cardLastError: null,
  });
});

test('Block refuses a card_pending friend, so unblock can not trust a friend with no card', async () => {
  vi.mocked(pinnedRequest).mockReset();
  vi.mocked(pinnedRequest).mockRejectedValue(new Error('Connection refused'));
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });
  const added = (await postCode(app, friend.codeText())).json();
  const response = await app.inject({
    method: 'POST',
    url: `/peers/${added.id}/block`,
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(400);
});

test('POST /peers refuses text with no code', async () => {
  vi.mocked(pinnedRequest).mockReset();
  const app = await buildTestApp();
  const response = await postCode(app, 'hello there');

  await app.close();
  expect(response.statusCode).toBe(400);
  expect(response.json().error).toBe(NOT_A_CODE_ERROR);
  expect(pinnedRequest).not.toHaveBeenCalled();
});

test('POST /peers refuses a code with a private address, and calls nothing', async () => {
  vi.mocked(pinnedRequest).mockReset();
  const app = await buildTestApp();
  const response = await postCode(app, friend.codeText('https://169.254.169.254:8443'));

  await app.close();
  expect(response.statusCode).toBe(400);
  expect(response.json().error).toContain('private/internal');
  expect(pinnedRequest).not.toHaveBeenCalled();
});

test('POST /peers refuses a friend you already added', async () => {
  friendDoor(NOT_YET);
  const app = await buildTestApp();

  await postCode(app, friend.codeText());
  const response = await postCode(app, friend.codeText());

  await app.close();
  expect(response.statusCode).toBe(409);
  expect(mockDb._peers).toHaveLength(1);
});

test("POST /peers refuses a friend whose node name is another friend's, and saves nothing", async () => {
  friendDoor(NOT_YET);
  await mockDb.addPeer({
    nickname: 'bob',
    publicKey: stranger.publicKey,
    hashDomain: friend.hashDomain,
    endpoints: [],
    status: 'trusted',
  });
  const app = await buildTestApp();
  const response = await postCode(app, friend.codeText());

  await app.close();
  expect(response.statusCode).toBe(409);
  expect(response.json().error).toContain(`${friend.hashDomain}.idknet`);
  expect(response.json().error).toContain("bob's node");
  expect(mockDb._peers).toHaveLength(1);
});

test('POST /peers answers 409, not 500, when another save takes the name at the same moment', async () => {
  friendDoor(NOT_YET);
  await mockDb.addPeer({
    nickname: 'bob',
    publicKey: stranger.publicKey,
    hashDomain: friend.hashDomain,
    endpoints: [],
    status: 'trusted',
  });
  // The check runs before bob is saved; the index refuses the save.
  vi.spyOn(mockDb, 'getPeerByHashDomain').mockResolvedValueOnce(null);
  const app = await buildTestApp();
  const response = await postCode(app, friend.codeText());

  await app.close();
  expect(response.statusCode).toBe(409);
  expect(response.json().error).toBe(NAME_TAKEN_ERROR);
  expect(mockDb._peers).toHaveLength(1);
});

test('completePendingFriend refuses a card whose node name is taken, and keeps the friend card_pending', async () => {
  friendDoor(NOT_YET);
  await mockDb.addPeer({
    nickname: 'bob',
    publicKey: stranger.publicKey,
    hashDomain: friend.hashDomain,
    endpoints: [],
    status: 'trusted',
  });
  const pending = await mockDb.addPeer({
    nickname: 'scanned',
    publicKey: null,
    hashDomain: null,
    endpoints: ['https://198.51.100.1:8443'],
    nodeCode: friend.nodeCode,
    status: 'card_pending',
  });
  const deps = { trustStoreDb: mockDb, identityService: createMockIdentityService(), log: pino({ level: 'silent' }) };
  const result = await completePendingFriend(deps, pending, friend.card, new Date());

  expect(result).toMatchObject({ ok: false });
  expect(!result.ok && result.error).toContain("bob's node");
  expect(mockDb._peers.find((p) => p.id === pending.id)).toMatchObject({ status: 'card_pending', hashDomain: null });
  expect(pinnedRequest).not.toHaveBeenCalled();
});

test('hashDomainClash names the holder, refuses your own name, and lets a friend keep its own', async () => {
  const peer = await mockDb.addPeer({
    nickname: 'bob',
    publicKey: stranger.publicKey,
    hashDomain: 'feedf00d',
    endpoints: [],
    status: 'trusted',
  });
  const deps = { trustStoreDb: mockDb, identityService: createMockIdentityService() };

  expect(await hashDomainClash(deps, 'feedf00d')).toContain("bob's node");
  expect(await hashDomainClash(deps, 'feedf00d', peer.id)).toBeNull();
  expect(await hashDomainClash(deps, MOCK_CONTACT_CARD.hash_domain)).toContain('your own node');
  expect(await hashDomainClash(deps, '0badcafe')).toBeNull();
});

test("POST /peers refuses your own node's code, and sends nothing", async () => {
  vi.mocked(pinnedRequest).mockReset();
  const app = await buildTestApp();
  const response = await postCode(app, `IDK4:${OWN_NODE_CODE};https://203.0.113.9:8443;my-node`);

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

test('POST /peers/:id/retry sets status to invited on success', async () => {
  vi.mocked(pinnedRequest).mockResolvedValueOnce({ status: 200, body: '{"ok":true}' });
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const peer = await mockDb.addPeer({
    nickname: 'failed-peer',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://localhost:9999'],
    nodeCaCertPem: 'node CA',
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
    nodeCaCertPem: 'node CA',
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
    nodeCaCertPem: 'node CA',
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
    nodeCaCertPem: 'node CA',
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

test('POST /peers/:id/retry refuses a friend who answered "not yet"', async () => {
  vi.mocked(pinnedRequest).mockReset();
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const peer = await mockDb.addPeer({
    nickname: 'invited-peer',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://localhost:9999'],
    nodeCaCertPem: 'node CA',
    status: 'invited',
  });

  const response = await app.inject({
    method: 'POST',
    url: `/peers/${peer.id}/retry`,
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(400);
  expect(vi.mocked(pinnedRequest)).not.toHaveBeenCalled();
});

test('a failed Retry keeps its place in the schedule and returns the error', async () => {
  vi.mocked(pinnedRequest).mockRejectedValueOnce(new Error('Connection refused'));
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const peer = await mockDb.addPeer({
    nickname: 'failed-peer',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://localhost:9999'],
    nodeCaCertPem: 'node CA',
    status: 'invite_failed',
  });

  const response = await app.inject({
    method: 'POST',
    url: `/peers/${peer.id}/retry`,
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(502);
  expect(response.json().cardLastError).toBe('Connection refused');
  expect(mockDb._peers[0].cardFailedAttempts).toBe(1);
  expect(mockDb._peers[0].cardNextAttemptAt).not.toBeNull();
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
    nodeCaCertPem: 'node CA',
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
    nodeCaCertPem: 'node CA',
    status: 'invite_failed',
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
    nodeCaCertPem: 'node CA',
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

test('POST /peers/:id/block blocks a friend who is still invited', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const peer = await mockDb.addPeer({
    nickname: 'invited-peer',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://localhost:9999'],
    nodeCaCertPem: 'node CA',
    status: 'invited',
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

test('POST /peers/:id/block returns 400 for already blocked peer', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const peer = await mockDb.addPeer({
    nickname: 'blocked-peer',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://localhost:9999'],
    nodeCaCertPem: 'node CA',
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

test.each(['trusted', 'invited'] as const)(
  'block, then unblock, gives a %s friend back the same status',
  async (before) => {
    const app = await buildTestApp();
    const token = app.jwt.sign({ username: 'owner' });
    const peer = await mockDb.addPeer({
      nickname: 'friend',
      publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
      hashDomain: 'abcd1234',
      endpoints: ['http://localhost:9999'],
      nodeCaCertPem: 'node CA',
      status: before,
    });
    const post = (action: string) =>
      app.inject({ method: 'POST', url: `/peers/${peer.id}/${action}`, cookies: { idk_session: token } });

    await post('block');
    expect(mockDb._peers[0].status).toBe('blocked');

    const response = await post('unblock');

    await app.close();
    expect(response.json()).toEqual({ ok: true, status: before });
    expect(mockDb._peers[0]).toMatchObject({ status: before, statusBeforeBlock: null });
  },
);

test('POST /peers/:id/unblock returns 400 for non-blocked peer', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const peer = await mockDb.addPeer({
    nickname: 'trusted-peer',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://localhost:9999'],
    nodeCaCertPem: 'node CA',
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
    status: 'invite_failed',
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
    nodeCaCertPem: 'node CA',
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

test("a retry pins the friend's node CA and asks for their <hash>.idknet name", async () => {
  vi.mocked(pinnedRequest).mockReset();
  vi.mocked(pinnedRequest).mockResolvedValue(NOT_YET);
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });
  const failed = await mockDb.addPeer({
    nickname: 'failed-peer',
    publicKey: 'ed25519:EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE=',
    hashDomain: 'eeee1234',
    endpoints: ['https://203.0.113.30:8443'],
    nodeCaCertPem: 'eeee node CA',
    status: 'invite_failed',
  });

  await app.inject({ method: 'POST', url: `/peers/${failed.id}/retry`, cookies: { idk_session: token } });
  await app.close();

  expect(vi.mocked(pinnedRequest).mock.calls[0][0]).toMatchObject({
    nodeCaPem: 'eeee node CA',
    hashDomain: 'eeee1234',
  });
});
