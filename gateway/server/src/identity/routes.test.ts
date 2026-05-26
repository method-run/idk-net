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
    duckdnsHostname: string | null;
    duckdnsTokenEncrypted: string | null;
    duckdnsTokenIv: string | null;
    duckdnsLastCheckedAt: Date | null;
    duckdnsLastSuccessAt: Date | null;
    duckdnsLastError: string | null;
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
        duckdnsHostname: null,
        duckdnsTokenEncrypted: null,
        duckdnsTokenIv: null,
        duckdnsLastCheckedAt: null,
        duckdnsLastSuccessAt: null,
        duckdnsLastError: null,
      };
    },
    async updateNickname(nickname: string) {

      if (stored) stored.nickname = nickname;
    },
    async updateNodeUrl(nodeUrl: string) {

      if (stored) stored.nodeUrl = nodeUrl;
    },
    async clearNodeUrl() {
      if (stored) stored.nodeUrl = null;
    },
    async updateTlsCert(data) {
      if (stored) {
        stored.tlsCertPem = data.tlsCertPem;
        stored.tlsKeyEncrypted = data.tlsKeyEncrypted;
        stored.tlsKeyIv = data.tlsKeyIv;
        stored.tlsFingerprint = data.tlsFingerprint;
      }
    },
    async setDuckdnsConfig(data) {
      if (stored) {
        stored.duckdnsHostname = data.hostname;
        stored.duckdnsTokenEncrypted = data.tokenEncrypted;
        stored.duckdnsTokenIv = data.tokenIv;
      }
    },
    async clearDuckdnsConfig() {
      if (stored) {
        stored.duckdnsHostname = null;
        stored.duckdnsTokenEncrypted = null;
        stored.duckdnsTokenIv = null;
        stored.duckdnsLastCheckedAt = null;
        stored.duckdnsLastSuccessAt = null;
        stored.duckdnsLastError = null;
      }
    },
    async recordDuckdnsCheck(data) {
      if (stored) {
        stored.duckdnsLastCheckedAt = data.checkedAt;
        if (data.successAt !== undefined) stored.duckdnsLastSuccessAt = data.successAt;
        stored.duckdnsLastError = data.error ?? null;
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

test('GET /identity/duckdns returns null when unconfigured', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });
  const response = await app.inject({
    method: 'GET',
    url: '/identity/duckdns',
    cookies: { idk_session: token },
  });
  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.body).toBe('null');
});

test('PUT /identity/duckdns saves hostname and (encrypted) token', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });
  const response = await app.inject({
    method: 'PUT',
    url: '/identity/duckdns',
    cookies: { idk_session: token },
    payload: { hostname: 'mynode', token: 'abcdef01-2345-6789-abcd-ef0123456789' },
  });
  await app.close();
  expect(response.statusCode).toBe(200);
  const status = response.json();
  expect(status.hostname).toBe('mynode');
  // Token must never appear in the response.
  expect(JSON.stringify(status)).not.toContain('abcdef01');
});

test('PUT /identity/duckdns rejects malformed hostname', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });
  const response = await app.inject({
    method: 'PUT',
    url: '/identity/duckdns',
    cookies: { idk_session: token },
    payload: { hostname: '-bad', token: 'abcdef01-2345-6789' },
  });
  await app.close();
  expect(response.statusCode).toBe(400);
  expect(response.json().error).toMatch(/hostname/i);
});

test('PUT /identity/duckdns rejects malformed token', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });
  const response = await app.inject({
    method: 'PUT',
    url: '/identity/duckdns',
    cookies: { idk_session: token },
    payload: { hostname: 'mynode', token: 'not a token' },
  });
  await app.close();
  expect(response.statusCode).toBe(400);
  expect(response.json().error).toContain('Token');
});

test('PUT /identity/duckdns rejects when fields are missing', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });
  const response = await app.inject({
    method: 'PUT',
    url: '/identity/duckdns',
    cookies: { idk_session: token },
    payload: { hostname: 'mynode' },
  });
  await app.close();
  expect(response.statusCode).toBe(400);
});

test('DELETE /identity/duckdns clears config and status', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  await app.inject({
    method: 'PUT',
    url: '/identity/duckdns',
    cookies: { idk_session: token },
    payload: { hostname: 'mynode', token: 'abcdef01-2345-6789-abcd-ef0123456789' },
  });

  const deleteResponse = await app.inject({
    method: 'DELETE',
    url: '/identity/duckdns',
    cookies: { idk_session: token },
  });
  expect(deleteResponse.statusCode).toBe(200);

  const statusResponse = await app.inject({
    method: 'GET',
    url: '/identity/duckdns',
    cookies: { idk_session: token },
  });
  await app.close();
  expect(statusResponse.body).toBe('null');
});

test('POST /identity/duckdns/check returns 400 when not configured', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });
  const response = await app.inject({
    method: 'POST',
    url: '/identity/duckdns/check',
    cookies: { idk_session: token },
  });
  await app.close();
  expect(response.statusCode).toBe(400);
});

test('Duck DNS endpoints all require auth', async () => {
  const app = await buildTestApp();
  for (const method of ['GET', 'PUT', 'DELETE'] as const) {
    const response = await app.inject({ method, url: '/identity/duckdns', payload: {} });
    expect(response.statusCode).toBe(401);
  }
  const checkResponse = await app.inject({ method: 'POST', url: '/identity/duckdns/check' });
  expect(checkResponse.statusCode).toBe(401);
  await app.close();
});
