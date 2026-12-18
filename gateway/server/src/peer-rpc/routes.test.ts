import { test, expect, beforeEach, beforeAll, vi } from 'vitest';
import Fastify from 'fastify';
import { registerPeerRpcRoutes } from './routes.js';
import { createMockTrustStoreDb } from '../db/test-helpers.js';
import { createTestNode, type TestNode } from '../crypto/test-helpers.js';
import { openSignedCard } from '../crypto/contact-card.js';
import type { IdentityService } from '../identity/service.js';
import { NAME_TAKEN_ERROR, OWN_CARD_ERROR } from '../trust-store/invite.js';
import { pinnedRequest } from '../net/pinned-fetch.js';

// A new friend gets our card at once, through pinnedRequest. The mock stands in for their door.
vi.mock('../net/pinned-fetch.js', () => ({ pinnedRequest: vi.fn(async () => ({ status: 200, body: '{"ok":true}' })) }));

let mockDb: ReturnType<typeof createMockTrustStoreDb>;
let self: TestNode;
let friend: TestNode;
let stranger: TestNode;

beforeAll(async () => {
  [self, friend, stranger] = await Promise.all([
    createTestNode({ nickname: 'me' }),
    createTestNode({ nickname: 'friend' }),
    createTestNode({ nickname: 'stranger' }),
  ]);
});

beforeEach(() => {
  mockDb = createMockTrustStoreDb();
  vi.mocked(pinnedRequest).mockClear();
});

// Only the parts of the identity service that the door routes use.
function selfIdentityService(): IdentityService {
  return {
    getIdentity: async () => ({
      nickname: 'me',
      publicKey: self.publicKey,
      nodeUrl: null,
      contactCard: self.card,
      nodeCode: self.nodeCode,
      codeText: self.codeText(),
    }),
    getSignedCard: () => self.signedCard(),
    signRequest: (method: string, path: string, body: string | null) => self.sign(method, path, body),
  } as unknown as IdentityService;
}

async function buildTestApp() {
  const app = Fastify();
  await app.register(async (app) => {
    await registerPeerRpcRoutes(app, mockDb, selfIdentityService());
  });
  await app.ready();
  return app;
}

// What this node stores after its owner scans the friend's code.
async function addScanned(node: TestNode, status: 'invited' | 'trusted' | 'blocked' = 'invited') {
  return mockDb.addPeer({
    nickname: 'scanned',
    publicKey: node.publicKey,
    hashDomain: node.hashDomain,
    endpoints: ['https://198.51.100.1:8443'],
    nodeCode: node.nodeCode,
    mldsaPublicKey: node.mldsaPublicKey,
    nodeCaCertPem: node.card.node_ca,
    cardIssuedAt: new Date('2026-01-01T00:00:00Z'),
    status,
  });
}

async function post(
  app: Awaited<ReturnType<typeof buildTestApp>>,
  path: string,
  from: TestNode,
  body: string,
  signer: TestNode = from,
) {
  const headers = await signer.sign('POST', path, body);
  return app.inject({
    method: 'POST',
    url: path,
    headers: { 'content-type': 'application/json', ...headers },
    payload: body,
  });
}

const inviteBody = async (from: TestNode) => JSON.stringify({ signedCard: await from.signedCard() });

test('GET /peer-rpc/card/<own node code> gives the signed card, which opens with that code', async () => {
  const app = await buildTestApp();
  const response = await app.inject({ method: 'GET', url: `/peer-rpc/card/${self.nodeCode}` });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(await openSignedCard(response.json(), self.nodeCode)).toMatchObject({ ok: true, card: self.card });
});

test('GET /peer-rpc/card gives 404 for any other node code', async () => {
  const app = await buildTestApp();
  const other = await app.inject({ method: 'GET', url: `/peer-rpc/card/${friend.nodeCode}` });
  const bad = await app.inject({ method: 'GET', url: '/peer-rpc/card/nope' });

  await app.close();
  expect(other.statusCode).toBe(404);
  expect(bad.statusCode).toBe(404);
});

test('POST /peer-rpc/invite from a node the owner has not scanned answers "not yet" and stores nothing', async () => {
  const app = await buildTestApp();
  const response = await post(app, '/peer-rpc/invite', stranger, await inviteBody(stranger));

  await app.close();
  expect(response.statusCode).toBe(202);
  expect(response.json()).toEqual({ ok: true, mutual: false });
  expect(mockDb._peers).toHaveLength(0);
});

test('POST /peer-rpc/invite from a scanned node makes it trusted, with the card it sent', async () => {
  const app = await buildTestApp();
  const peer = await addScanned(friend);
  const response = await post(app, '/peer-rpc/invite', friend, await inviteBody(friend));

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ ok: true, mutual: true });
  expect(mockDb._peers[0]).toMatchObject({
    id: peer.id,
    status: 'trusted',
    nickname: 'friend',
    endpoints: friend.card.endpoints,
  });
});

test('POST /peer-rpc/invite completes a friend you scanned while their node was offline, keys and all', async () => {
  const app = await buildTestApp();
  const peer = await mockDb.addPeer({
    nickname: 'scanned',
    publicKey: null,
    hashDomain: null,
    endpoints: ['https://198.51.100.1:8443'],
    nodeCode: friend.nodeCode,
    status: 'card_pending',
  });
  const response = await post(app, '/peer-rpc/invite', friend, await inviteBody(friend));

  await app.close();
  expect(response.json()).toEqual({ ok: true, mutual: true });
  expect(mockDb._peers[0]).toMatchObject({
    id: peer.id,
    status: 'trusted',
    publicKey: friend.publicKey,
    hashDomain: friend.hashDomain,
    mldsaPublicKey: friend.mldsaPublicKey,
    nodeCaCertPem: friend.card.node_ca,
    endpoints: friend.card.endpoints,
  });
});

test("POST /peer-rpc/invite refuses to finish a card_pending friend whose node name is another friend's", async () => {
  const app = await buildTestApp();
  await mockDb.addPeer({
    nickname: 'bob',
    publicKey: stranger.publicKey,
    hashDomain: friend.hashDomain,
    endpoints: [],
    status: 'trusted',
  });
  await mockDb.addPeer({
    nickname: 'scanned',
    publicKey: null,
    hashDomain: null,
    endpoints: ['https://198.51.100.1:8443'],
    nodeCode: friend.nodeCode,
    status: 'card_pending',
  });
  const response = await post(app, '/peer-rpc/invite', friend, await inviteBody(friend));

  await app.close();
  expect(response.statusCode).toBe(409);
  // The friend's node reads no nickname: "bob" stays on this node.
  expect(response.json().error).toBe(NAME_TAKEN_ERROR);
  expect(mockDb._peers.find((p) => p.nickname === 'scanned')).toMatchObject({
    status: 'card_pending',
    hashDomain: null,
  });
});

test('POST /peer-rpc/invite from another node leaves a card_pending friend alone', async () => {
  const app = await buildTestApp();
  await mockDb.addPeer({
    nickname: 'scanned',
    publicKey: null,
    hashDomain: null,
    endpoints: ['https://198.51.100.1:8443'],
    nodeCode: friend.nodeCode,
    status: 'card_pending',
  });
  const response = await post(app, '/peer-rpc/invite', stranger, await inviteBody(stranger));

  await app.close();
  expect(response.statusCode).toBe(202);
  expect(mockDb._peers[0]).toMatchObject({ status: 'card_pending', publicKey: null });
});

test('POST /peer-rpc/invite that makes the friendship mutual sends our card to the friend at once', async () => {
  const app = await buildTestApp();
  const peer = await addScanned(friend);
  await post(app, '/peer-rpc/invite', friend, await inviteBody(friend));

  await vi.waitFor(() => expect(mockDb._peers[0].cardConfirmedDigest).not.toBeNull());
  await app.close();

  const call = vi.mocked(pinnedRequest).mock.calls[0][0];

  // The address from the card that came with the invite.
  expect(call.url.toString()).toBe('https://203.0.113.1:8443/peer-rpc/contact-card-update');
  expect(call).toMatchObject({ nodeCaPem: friend.card.node_ca, hashDomain: friend.hashDomain });
  expect(mockDb._peers[0].id).toBe(peer.id);
});

test('POST /peer-rpc/invite from a trusted friend answers mutual again', async () => {
  const app = await buildTestApp();
  await addScanned(friend, 'trusted');
  const response = await post(app, '/peer-rpc/invite', friend, await inviteBody(friend));

  await app.close();
  expect(response.json()).toEqual({ ok: true, mutual: true });
});

test('POST /peer-rpc/invite from a blocked node answers "not yet" and keeps it blocked', async () => {
  const app = await buildTestApp();
  await addScanned(friend, 'blocked');
  const response = await post(app, '/peer-rpc/invite', friend, await inviteBody(friend));

  await app.close();
  expect(response.statusCode).toBe(202);
  expect(mockDb._peers[0].status).toBe('blocked');
});

test('POST /peer-rpc/invite signed by another node gives 401, and the friend stays invited', async () => {
  const app = await buildTestApp();
  await addScanned(friend);
  const response = await post(app, '/peer-rpc/invite', friend, await inviteBody(friend), stranger);

  await app.close();
  expect(response.statusCode).toBe(401);
  expect(mockDb._peers[0].status).toBe('invited');
});

test('POST /peer-rpc/invite with no ML-DSA-87 signature gives 401', async () => {
  const app = await buildTestApp();
  await addScanned(friend);
  const body = await inviteBody(friend);
  const { 'X-IDK-Signature-PQ': _dropped, ...headers } = await friend.sign('POST', '/peer-rpc/invite', body);
  const response = await app.inject({
    method: 'POST',
    url: '/peer-rpc/invite',
    headers: { 'content-type': 'application/json', ...headers },
    payload: body,
  });

  await app.close();
  expect(response.statusCode).toBe(401);
  expect(mockDb._peers[0].status).toBe('invited');
});

test('POST /peer-rpc/invite with a bad card gives 400', async () => {
  const app = await buildTestApp();
  const response = await post(app, '/peer-rpc/invite', friend, JSON.stringify({ signedCard: { version: 3 } }));

  await app.close();
  expect(response.statusCode).toBe(400);
});

test("POST /peer-rpc/invite with this node's own card gives 400", async () => {
  const app = await buildTestApp();
  const response = await post(app, '/peer-rpc/invite', self, await inviteBody(self));

  await app.close();
  expect(response.statusCode).toBe(400);
  expect(response.json().error).toBe(OWN_CARD_ERROR);
});

test('POST /peer-rpc/contact-card-update from a friend stores the newer card', async () => {
  const app = await buildTestApp();
  await addScanned(friend, 'trusted');
  const issuedAt = new Date('2026-06-01T00:00:00Z');
  const body = JSON.stringify({
    signedCard: await friend.signedCard({ nickname: 'renamed', endpoints: ['https://198.51.100.9:8443'] }, issuedAt),
  });
  const response = await post(app, '/peer-rpc/contact-card-update', friend, body);

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(mockDb._peers[0]).toMatchObject({
    nickname: 'renamed',
    endpoints: ['https://198.51.100.9:8443'],
    cardIssuedAt: issuedAt,
  });
});

test('POST /peer-rpc/contact-card-update with an older card confirms it but keeps the stored card', async () => {
  const app = await buildTestApp();
  await addScanned(friend, 'trusted');
  const body = JSON.stringify({
    signedCard: await friend.signedCard({ endpoints: ['https://198.51.100.9:8443'] }, new Date('2025-01-01T00:00:00Z')),
  });
  const response = await post(app, '/peer-rpc/contact-card-update', friend, body);

  await app.close();
  expect(response.json()).toEqual({ ok: true, stale: true });
  expect(mockDb._peers[0].endpoints).toEqual(['https://198.51.100.1:8443']);
});

test('POST /peer-rpc/contact-card-update gives 404 for a stranger, 403 for a blocked node, 401 for a bad signature', async () => {
  const app = await buildTestApp();
  const unknown = await post(app, '/peer-rpc/contact-card-update', stranger, await inviteBody(stranger));

  await addScanned(friend, 'blocked');
  const blocked = await post(app, '/peer-rpc/contact-card-update', friend, await inviteBody(friend));

  mockDb._peers[0].status = 'trusted';
  const forged = await post(app, '/peer-rpc/contact-card-update', friend, await inviteBody(friend), stranger);

  await app.close();
  expect(unknown.statusCode).toBe(404);
  expect(blocked.statusCode).toBe(403);
  expect(forged.statusCode).toBe(401);
});
