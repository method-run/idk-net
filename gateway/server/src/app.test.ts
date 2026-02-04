import { test, expect, beforeAll, afterAll } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Fastify, { type FastifyInstance } from 'fastify';
import { buildApp } from './app.js';
import { createIdentityService, type IdentityDb } from './identity/service.js';
import type { TrustStoreDb, TrustStorePeer } from './db/trust-store-db.js';

const JWT_SECRET = 'test-secret-minimum-32-characters-long!!';

let upstream: FastifyInstance;
let upstreamUrl: string;
let sharedStaticDir: string;

function createMockDb() {
  let stored: { username: string; passwordHash: string } | null = null;
  return {
    getCredentials: async () => stored,
    createCredentials: async (username: string, passwordHash: string) => {
      stored = { username, passwordHash };
    },
    _reset: () => { stored = null; },
  };
}

function createMockIdentityDb(): IdentityDb {
  let stored: any = null;
  return {
    async getIdentity() { return stored; },
    async createIdentity(data) { stored = { ...data }; },
    async updateNickname(nickname) {
      if (stored) stored.nickname = nickname;
    },
  };
}

function createMockTrustStoreDb(): TrustStoreDb {
  const peers: TrustStorePeer[] = [];
  return {
    async listPeers() { return peers; },
    async addPeer(data) {
      const peer: TrustStorePeer = { id: crypto.randomUUID(), ...data, status: 'trusted', notes: null, addedAt: new Date(), lastSeen: null };
      peers.push(peer);
      return peer;
    },
    async updatePeer(id, data) {
      const peer = peers.find(p => p.id === id);

      if (!peer) return null;

      Object.assign(peer, data);
      return peer;
    },
    async removePeer(id) {
      const idx = peers.findIndex(p => p.id === id);

      if (idx === -1) return false;

      peers.splice(idx, 1);
      return true;
    },
    async getPeerByPublicKey(pk) { return peers.find(p => p.publicKey === pk) ?? null; },
  };
}

beforeAll(async () => {
  upstream = Fastify();
  upstream.get('/', async () => ({ message: 'Hello from Guestbook' }));
  upstreamUrl = await upstream.listen({ port: 0 });
  sharedStaticDir = await mkdtemp(join(tmpdir(), 'gateway-static-'));
});

afterAll(async () => {
  await upstream.close();
  await rm(sharedStaticDir, { recursive: true });
});

test('GET /guestbook without auth returns 302 to /login', async () => {
  const app = buildApp({
    guestbookUrl: upstreamUrl,
    staticDir: sharedStaticDir,
    jwtSecret: JWT_SECRET,
    authDb: createMockDb(),
    identityService: createIdentityService({ db: createMockIdentityDb(), encryptionSecret: JWT_SECRET }),
    trustStoreDb: createMockTrustStoreDb(),
  });

  const response = await app.inject({
    method: 'GET',
    url: '/guestbook',
  });

  await app.close();

  expect(response.statusCode).toBe(302);
  expect(response.headers.location).toBe('/login');
});

test('GET /guestbook with valid session proxies to guestbook service', async () => {
  const app = buildApp({
    guestbookUrl: upstreamUrl,
    staticDir: sharedStaticDir,
    jwtSecret: JWT_SECRET,
    authDb: createMockDb(),
    identityService: createIdentityService({ db: createMockIdentityDb(), encryptionSecret: JWT_SECRET }),
    trustStoreDb: createMockTrustStoreDb(),
  });

  await app.ready();

  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'GET',
    url: '/guestbook',
    cookies: { idk_session: token },
  });

  await app.close();

  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ message: 'Hello from Guestbook' });
});

test('GET / serves static index.html without auth', async () => {
  const staticDir = await mkdtemp(join(tmpdir(), 'gateway-static-'));
  await writeFile(join(staticDir, 'index.html'), '<h1>IDK-Net</h1>');

  const app = buildApp({
    guestbookUrl: upstreamUrl,
    staticDir,
    jwtSecret: JWT_SECRET,
    authDb: createMockDb(),
    identityService: createIdentityService({ db: createMockIdentityDb(), encryptionSecret: JWT_SECRET }),
    trustStoreDb: createMockTrustStoreDb(),
  });

  const response = await app.inject({
    method: 'GET',
    url: '/',
  });

  await app.close();
  await rm(staticDir, { recursive: true });

  expect(response.statusCode).toBe(200);
  expect(response.body).toContain('IDK-Net');
});

test('GET /auth/status is accessible without auth', async () => {
  const app = buildApp({
    guestbookUrl: upstreamUrl,
    staticDir: sharedStaticDir,
    jwtSecret: JWT_SECRET,
    authDb: createMockDb(),
    identityService: createIdentityService({ db: createMockIdentityDb(), encryptionSecret: JWT_SECRET }),
    trustStoreDb: createMockTrustStoreDb(),
  });

  const response = await app.inject({
    method: 'GET',
    url: '/auth/status',
  });

  await app.close();

  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ setup: false, loggedIn: false });
});

test('GET /identity with auth returns identity', async () => {
  const identityDb = createMockIdentityDb();
  const identityService = createIdentityService({ db: identityDb, encryptionSecret: JWT_SECRET });
  await identityService.ensureIdentity();

  const app = buildApp({
    guestbookUrl: upstreamUrl,
    staticDir: sharedStaticDir,
    jwtSecret: JWT_SECRET,
    authDb: createMockDb(),
    identityService,
    trustStoreDb: createMockTrustStoreDb(),
  });

  await app.ready();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'GET',
    url: '/identity',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json().publicKey).toMatch(/^ed25519:/);
});

test('GET /peers with auth returns empty list', async () => {
  const app = buildApp({
    guestbookUrl: upstreamUrl,
    staticDir: sharedStaticDir,
    jwtSecret: JWT_SECRET,
    authDb: createMockDb(),
    identityService: createIdentityService({ db: createMockIdentityDb(), encryptionSecret: JWT_SECRET }),
    trustStoreDb: createMockTrustStoreDb(),
  });

  await app.ready();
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
