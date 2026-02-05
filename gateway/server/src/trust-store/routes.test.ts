import { test, expect, beforeEach } from 'vitest';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { registerTrustStoreRoutes } from './routes.js';
import type { TrustStoreDb, TrustStorePeer } from '../db/trust-store-db.js';

const JWT_SECRET = 'test-secret-minimum-32-characters-long!!';

function createMockDb(): TrustStoreDb & { _peers: TrustStorePeer[] } {
  const peers: TrustStorePeer[] = [];
  return {
    _peers: peers,
    async listPeers() {
      return [...peers].sort((a, b) => b.addedAt.getTime() - a.addedAt.getTime());
    },
    async addPeer(data) {
      const peer: TrustStorePeer = {
        id: crypto.randomUUID(),
        nickname: data.nickname,
        publicKey: data.publicKey,
        endpoints: data.endpoints,
        status: 'trusted',
        notes: null,
        addedAt: new Date(),
        lastSeen: null,
      };
      peers.push(peer);
      return peer;
    },
    async updatePeer(id, data) {
      const peer = peers.find((p) => p.id === id);

      if (!peer) return null;
      if (data.status !== undefined) peer.status = data.status;
      if (data.nickname !== undefined) peer.nickname = data.nickname;
      if (data.notes !== undefined) peer.notes = data.notes;

      return peer;
    },
    async removePeer(id) {
      const idx = peers.findIndex((p) => p.id === id);

      if (idx === -1) return false;

      peers.splice(idx, 1);
      return true;
    },
    async getPeerByPublicKey(publicKey) {
      return peers.find((p) => p.publicKey === publicKey) ?? null;
    },
  };
}

let mockDb: ReturnType<typeof createMockDb>;

beforeEach(() => {
  mockDb = createMockDb();
});

async function buildTestApp() {
  const app = Fastify();
  await app.register(cookie);
  await app.register(jwt, { secret: JWT_SECRET });
  await app.register(async (app) => {
    await registerTrustStoreRoutes(app, mockDb);
  });
  await app.ready();
  return app;
}

const VALID_CONTACT_CARD = {
  version: 1,
  nickname: 'alice',
  public_key: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
  endpoints: ['192.168.1.50:8080'],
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

test('POST /peers adds peer from valid contact card', async () => {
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
  expect(peer.publicKey).toBe('ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=');
  expect(peer.status).toBe('trusted');
});

test('POST /peers rejects invalid contact card', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'POST',
    url: '/peers',
    cookies: { idk_session: token },
    payload: { contactCard: { version: 1, nickname: 'bob' } },
  });

  await app.close();
  expect(response.statusCode).toBe(400);
});

test('POST /peers rejects duplicate public key', async () => {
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

test('PUT /peers/:id updates peer status', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const createResponse = await app.inject({
    method: 'POST',
    url: '/peers',
    cookies: { idk_session: token },
    payload: { contactCard: VALID_CONTACT_CARD },
  });
  const peer = createResponse.json();

  const response = await app.inject({
    method: 'PUT',
    url: `/peers/${peer.id}`,
    cookies: { idk_session: token },
    payload: { status: 'blocked' },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json().status).toBe('blocked');
});

test('PUT /peers/:id returns 404 for unknown id', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'PUT',
    url: '/peers/00000000-0000-0000-0000-000000000000',
    cookies: { idk_session: token },
    payload: { status: 'blocked' },
  });

  await app.close();
  expect(response.statusCode).toBe(404);
});

test('DELETE /peers/:id removes peer', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const createResponse = await app.inject({
    method: 'POST',
    url: '/peers',
    cookies: { idk_session: token },
    payload: { contactCard: VALID_CONTACT_CARD },
  });
  const peer = createResponse.json();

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

test('GET /internal/peers/:publicKey returns peer when found', async () => {
  const app = await buildTestApp();

  // Add peer first
  await mockDb.addPeer({
    nickname: 'test-peer',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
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

  // No cookie, should still work (internal endpoint)
  const response = await app.inject({
    method: 'GET',
    url: '/internal/peers/ed25519:UNKNOWN',
  });

  await app.close();
  // Should get 404 (not found) rather than 401 (unauthorized)
  expect(response.statusCode).toBe(404);
});
