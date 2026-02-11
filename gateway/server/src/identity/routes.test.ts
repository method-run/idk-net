import { test, expect, beforeEach } from 'vitest';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { registerIdentityRoutes } from './routes.js';
import { createIdentityService, type IdentityDb } from './service.js';

const JWT_SECRET = 'test-secret-minimum-32-characters-long!!';

function createMockDb(): IdentityDb {
  let stored: { nickname: string; publicKey: string; hashDomain: string; privateKeyEncrypted: string; encryptionIv: string } | null = null;
  return {
    async getIdentity() { return stored; },
    async createIdentity(data) { stored = { ...data }; },
    async updateNickname(nickname: string) {

      if (stored) stored.nickname = nickname;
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
  expect(body.contactCard.version).toBe(2);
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
