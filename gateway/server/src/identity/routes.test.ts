import { test, expect, beforeEach } from 'vitest';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { registerIdentityRoutes } from './routes.js';
import { createIdentityService, type IdentityDb } from './service.js';

const JWT_SECRET = 'test-secret-minimum-32-characters-long!!';

function createMockDb(): IdentityDb {
  let stored: {
    nickname: string;
    publicKey: string;
    hashDomain: string;
    privateKeyEncrypted: string;
    encryptionIv: string;
    nodeUrl: string | null;
    tlsCertPem: string | null;
    tlsKeyEncrypted: string | null;
    tlsKeyIv: string | null;
    tlsFingerprint: string | null;
  } | null = null;
  return {
    async getIdentity() { return stored; },
    async createIdentity(data) {
      stored = {
        ...data,
        nodeUrl: null,
        tlsCertPem: null,
        tlsKeyEncrypted: null,
        tlsKeyIv: null,
        tlsFingerprint: null,
      };
    },
    async updateNickname(nickname: string) {

      if (stored) stored.nickname = nickname;
    },
    async updateNodeUrl(nodeUrl: string) {

      if (stored) stored.nodeUrl = nodeUrl;
    },
    async updateTlsCert(data) {
      if (stored) {
        stored.tlsCertPem = data.tlsCertPem;
        stored.tlsKeyEncrypted = data.tlsKeyEncrypted;
        stored.tlsKeyIv = data.tlsKeyIv;
        stored.tlsFingerprint = data.tlsFingerprint;
      }
    },
  };
}

let mockDb: IdentityDb;
let identityService: ReturnType<typeof createIdentityService>;

beforeEach(async () => {
  mockDb = createMockDb();
  identityService = createIdentityService({ db: mockDb, encryptionSecret: JWT_SECRET });
  await identityService.ensureIdentity();
});

async function buildTestApp() {
  const app = Fastify();
  await app.register(cookie);
  await app.register(jwt, { secret: JWT_SECRET });
  await app.register(async (app) => {
    await registerIdentityRoutes(app, identityService);
  });
  await app.ready();
  return app;
}

test('GET /identity without auth returns 401', async () => {
  const app = await buildTestApp();
  const response = await app.inject({ method: 'GET', url: '/identity' });
  await app.close();
  expect(response.statusCode).toBe(401);
});

test('GET /identity with auth returns identity and contact card', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'GET',
    url: '/identity',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  const body = response.json();
  expect(body.nickname).toBe('my-node');
  expect(body.publicKey).toMatch(/^ed25519:/);
  // ensureIdentity backfills a TLS cert, so the contact card emits as v3.
  expect(body.contactCard.version).toBe(3);
});

test('PUT /identity/nickname without auth returns 401', async () => {
  const app = await buildTestApp();

  const response = await app.inject({
    method: 'PUT',
    url: '/identity/nickname',
    payload: { nickname: 'new-name' },
  });

  await app.close();
  expect(response.statusCode).toBe(401);
});

test('PUT /identity/nickname with auth updates nickname', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'PUT',
    url: '/identity/nickname',
    cookies: { idk_session: token },
    payload: { nickname: 'new-name' },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json().ok).toBe(true);
});

test('PUT /identity/nickname with empty nickname returns 400', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'PUT',
    url: '/identity/nickname',
    cookies: { idk_session: token },
    payload: { nickname: '' },
  });

  await app.close();
  expect(response.statusCode).toBe(400);
});

test('PUT /identity/node-url with auth updates node URL', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'PUT',
    url: '/identity/node-url',
    cookies: { idk_session: token },
    payload: { nodeUrl: 'http://203.0.113.45:8080' },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json().ok).toBe(true);
});

test('PUT /identity/node-url reflects in contact card endpoints', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  await app.inject({
    method: 'PUT',
    url: '/identity/node-url',
    cookies: { idk_session: token },
    payload: { nodeUrl: 'http://203.0.113.45:8080' },
  });

  const response = await app.inject({
    method: 'GET',
    url: '/identity',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.json().contactCard.endpoints).toEqual(['http://203.0.113.45:8080']);
});

test('PUT /identity/node-url rejects invalid URL', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'PUT',
    url: '/identity/node-url',
    cookies: { idk_session: token },
    payload: { nodeUrl: 'not-a-url' },
  });

  await app.close();
  expect(response.statusCode).toBe(400);
});

test('PUT /identity/node-url rejects ftp scheme', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'PUT',
    url: '/identity/node-url',
    cookies: { idk_session: token },
    payload: { nodeUrl: 'ftp://example.com' },
  });

  await app.close();
  expect(response.statusCode).toBe(400);
});

test('PUT /identity/node-url without auth returns 401', async () => {
  const app = await buildTestApp();

  const response = await app.inject({
    method: 'PUT',
    url: '/identity/node-url',
    payload: { nodeUrl: 'http://203.0.113.45:8080' },
  });

  await app.close();
  expect(response.statusCode).toBe(401);
});
