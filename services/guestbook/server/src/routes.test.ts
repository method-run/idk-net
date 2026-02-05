import { test, expect, beforeEach } from 'vitest';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { registerEntryRoutes, type GuestbookDb } from './routes.js';
import { signRequest } from './crypto/signing.js';
import { generateKeyPairFromSeed, formatPublicKey } from './crypto/keys.js';
import type { TrustClient } from './trust-client.js';
import { RAW_BODY } from './app.js';

const JWT_SECRET = 'test-secret-minimum-32-characters-long!!';

function createMockDb(): GuestbookDb & { _entries: Array<{ id: string; author: string; body: string; source: string; peerPublicKey: string | null; createdAt: Date }> } {
  const entries: Array<{ id: string; author: string; body: string; source: string; peerPublicKey: string | null; createdAt: Date }> = [];
  return {
    _entries: entries,
    async getAllEntries() {
      return [...entries].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    },
    async createEntry(author: string, body: string, source: string, peerPublicKey: string | null) {
      const entry = {
        id: crypto.randomUUID(),
        author,
        body,
        source,
        peerPublicKey,
        createdAt: new Date(),
      };
      entries.push(entry);
      return entry;
    },
  };
}

function createMockTrustClient(peers: Map<string, { nickname: string; status: string }>): TrustClient {
  return {
    async getPeerByPublicKey(publicKey: string) {
      const peer = peers.get(publicKey);

      if (!peer) {
        return null;
      }

      return { id: '123', publicKey, ...peer };
    },
  };
}

async function buildTestApp(db: GuestbookDb) {
  const app = Fastify();
  await app.register(cookie);
  await app.register(jwt, { secret: JWT_SECRET });
  await app.register(async (app) => {
    await registerEntryRoutes(app, db, null);
  });
  await app.ready();
  return app;
}

async function buildTestAppWithTrust(db: GuestbookDb, trustClient: TrustClient) {
  const app = Fastify();
  await app.register(cookie);
  await app.register(jwt, { secret: JWT_SECRET });

  // Custom JSON parser that preserves raw body for signature verification.
  app.addContentTypeParser(
    'application/json',
    { parseAs: 'string' },
    (request, payload, done) => {
      request[RAW_BODY] = payload as string;

      try {
        const parsed = payload ? JSON.parse(payload as string) : undefined;
        done(null, parsed);
      } catch (err) {
        done(err as Error, undefined);
      }
    }
  );

  await app.register(async (app) => {
    await registerEntryRoutes(app, db, trustClient);
  });
  await app.ready();
  return app;
}

let mockDb: ReturnType<typeof createMockDb>;

beforeEach(() => {
  mockDb = createMockDb();
});

test('GET /entries without auth returns 401', async () => {
  const app = await buildTestApp(mockDb);

  const response = await app.inject({
    method: 'GET',
    url: '/entries',
  });

  await app.close();
  expect(response.statusCode).toBe(401);
});

test('GET /entries with valid JWT returns entries', async () => {
  const app = await buildTestApp(mockDb);
  const token = app.jwt.sign({ username: 'alice' });

  await mockDb.createEntry('alice', 'Hello world', 'local', null);
  await mockDb.createEntry('bob', 'Hi there', 'local', null);

  const response = await app.inject({
    method: 'GET',
    url: '/entries',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  const body = response.json();
  expect(body).toHaveLength(2);
  expect(body[0]).toHaveProperty('author');
  expect(body[0]).toHaveProperty('body');
  expect(body[0]).toHaveProperty('source');
  expect(body[0]).toHaveProperty('createdAt');
});

test('POST /entries without auth returns 401', async () => {
  const app = await buildTestApp(mockDb);

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    payload: { body: 'Hello' },
  });

  await app.close();
  expect(response.statusCode).toBe(401);
});

test('POST /entries with valid JWT creates entry', async () => {
  const app = await buildTestApp(mockDb);
  const token = app.jwt.sign({ username: 'alice' });

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    cookies: { idk_session: token },
    payload: { body: 'My first entry' },
  });

  await app.close();
  expect(response.statusCode).toBe(201);
  const entry = response.json();
  expect(entry.author).toBe('alice');
  expect(entry.body).toBe('My first entry');
  expect(entry.source).toBe('local');
});

test('POST /entries with empty body returns 400', async () => {
  const app = await buildTestApp(mockDb);
  const token = app.jwt.sign({ username: 'alice' });

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    cookies: { idk_session: token },
    payload: { body: '' },
  });

  await app.close();
  expect(response.statusCode).toBe(400);
});

test('GET /entries returns entries in descending order', async () => {
  const app = await buildTestApp(mockDb);
  const token = app.jwt.sign({ username: 'alice' });

  await mockDb.createEntry('alice', 'First', 'local', null);
  await new Promise((resolve) => setTimeout(resolve, 10));
  await mockDb.createEntry('bob', 'Second', 'local', null);

  const response = await app.inject({
    method: 'GET',
    url: '/entries',
    cookies: { idk_session: token },
  });

  await app.close();
  const body = response.json();
  expect(body[0].body).toBe('Second');
  expect(body[1].body).toBe('First');
});

// Signature-based authentication tests

test('POST /entries with valid signature from trusted peer creates entry', async () => {
  const seed = new Uint8Array(32).fill(42);
  const { publicKey, privateKey } = await generateKeyPairFromSeed(seed);
  const formattedPublicKey = formatPublicKey(publicKey);
  const trustedPeers = new Map([[formattedPublicKey, { nickname: 'alice-node', status: 'trusted' }]]);
  const trustClient = createMockTrustClient(trustedPeers);
  const app = await buildTestAppWithTrust(mockDb, trustClient);
  const body = JSON.stringify({ body: 'Hello from peer!' });
  const headers = await signRequest('POST', '/entries', body, privateKey, formattedPublicKey);

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    headers: {
      'Content-Type': 'application/json',
      'X-IDK-Signature': headers['X-IDK-Signature'],
      'X-IDK-PublicKey': headers['X-IDK-PublicKey'],
    },
    payload: body,
  });

  await app.close();
  expect(response.statusCode).toBe(201);
  const entry = response.json();
  expect(entry.author).toBe('alice-node');
  expect(entry.source).toBe('peer');
  expect(entry.peerPublicKey).toBe(formattedPublicKey);
});

test('POST /entries with signature from unknown peer returns 403', async () => {
  const seed = new Uint8Array(32).fill(42);
  const { publicKey, privateKey } = await generateKeyPairFromSeed(seed);
  const formattedPublicKey = formatPublicKey(publicKey);
  const trustClient = createMockTrustClient(new Map());
  const app = await buildTestAppWithTrust(mockDb, trustClient);
  const body = JSON.stringify({ body: 'Hello!' });
  const headers = await signRequest('POST', '/entries', body, privateKey, formattedPublicKey);

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    headers: {
      'Content-Type': 'application/json',
      'X-IDK-Signature': headers['X-IDK-Signature'],
      'X-IDK-PublicKey': headers['X-IDK-PublicKey'],
    },
    payload: body,
  });

  await app.close();
  expect(response.statusCode).toBe(403);
});

test('POST /entries with signature from blocked peer returns 403', async () => {
  const seed = new Uint8Array(32).fill(42);
  const { publicKey, privateKey } = await generateKeyPairFromSeed(seed);
  const formattedPublicKey = formatPublicKey(publicKey);
  const blockedPeers = new Map([[formattedPublicKey, { nickname: 'blocked-node', status: 'blocked' }]]);
  const trustClient = createMockTrustClient(blockedPeers);
  const app = await buildTestAppWithTrust(mockDb, trustClient);
  const body = JSON.stringify({ body: 'Hello!' });
  const headers = await signRequest('POST', '/entries', body, privateKey, formattedPublicKey);

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    headers: {
      'Content-Type': 'application/json',
      'X-IDK-Signature': headers['X-IDK-Signature'],
      'X-IDK-PublicKey': headers['X-IDK-PublicKey'],
    },
    payload: body,
  });

  await app.close();
  expect(response.statusCode).toBe(403);
});

test('POST /entries with invalid signature returns 401', async () => {
  const trustClient = createMockTrustClient(new Map());
  const app = await buildTestAppWithTrust(mockDb, trustClient);

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    headers: {
      'Content-Type': 'application/json',
      'X-IDK-Signature': 'invalid-signature',
      'X-IDK-PublicKey': 'ed25519:invalid',
    },
    payload: { body: 'Hello!' },
  });

  await app.close();
  expect(response.statusCode).toBe(401);
});

test('GET /entries with valid signature from trusted peer returns entries', async () => {
  const seed = new Uint8Array(32).fill(42);
  const { publicKey, privateKey } = await generateKeyPairFromSeed(seed);
  const formattedPublicKey = formatPublicKey(publicKey);
  const trustedPeers = new Map([[formattedPublicKey, { nickname: 'alice-node', status: 'trusted' }]]);
  const trustClient = createMockTrustClient(trustedPeers);
  const app = await buildTestAppWithTrust(mockDb, trustClient);

  await mockDb.createEntry('bob', 'Hello world', 'local', null);

  const headers = await signRequest('GET', '/entries', null, privateKey, formattedPublicKey);

  const response = await app.inject({
    method: 'GET',
    url: '/entries',
    headers: {
      'X-IDK-Signature': headers['X-IDK-Signature'],
      'X-IDK-PublicKey': headers['X-IDK-PublicKey'],
    },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  const entries = response.json();
  expect(entries).toHaveLength(1);
});
