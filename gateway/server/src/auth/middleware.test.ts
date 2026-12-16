import { test, expect } from 'vitest';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { requireSession, createDualAuthMiddleware } from './middleware.js';
import { signRequest } from '../crypto/signing.js';
import { generateKeyPairFromSeed, formatPublicKey } from '../crypto/keys.js';
import { generateMldsaKeyPair } from '../crypto/node-code.js';

// Every test peer here shares one ML-DSA-87 key; the Ed25519 key comes from a seed.
const TEST_MLDSA = generateMldsaKeyPair();
import type { TrustStoreDb, PeerStatus } from '../db/trust-store-db.js';

// No trusted devices: these tests use peer signatures and password sessions.
const NO_DEVICES = { isActive: async () => false };
const JWT_SECRET = 'test-secret-minimum-32-characters-long!!';

function createMockTrustStoreDb(peers: Map<string, { nickname: string; status: PeerStatus }>): TrustStoreDb {
  return {
    async getPeerByPublicKey(publicKey: string) {
      const peer = peers.get(publicKey);

      if (!peer) {
        return null;
      }

      return {
        id: '123',
        publicKey,
        nickname: peer.nickname,
        hashDomain: '',
        endpoints: [],
        tlsFingerprint: null,
        tlsCaCertPem: null,
        status: peer.status,
        notes: null,
        addedAt: new Date(),
        lastSeen: null,
        cardConfirmedDigest: null,
        cardNextAttemptAt: null,
        cardFailedAttempts: 0,
        cardLastError: null,
        nodeCode: null,
        mldsaPublicKey: TEST_MLDSA.publicKey,
        nodeCaCertPem: null,
        cardIssuedAt: null,
        statusBeforeBlock: null,
      };
    },
    async listPeers() {
      return [];
    },
    async addPeer() {
      throw new Error('Not implemented');
    },
    async getPeerById() {
      return null;
    },
    async updatePeer() {
      throw new Error('Not implemented');
    },
    async removePeer() {
      throw new Error('Not implemented');
    },
    async getPeerByHashDomain() {
      return null;
    },
    async getPeerByNodeCode() {
      return null;
    },
  };
}

// --- Existing createAuthMiddleware tests ---

test('unauthenticated request to protected route returns 302 to /', async () => {
  const app = Fastify();
  app.register(cookie);
  app.register(jwt, { secret: JWT_SECRET });

  // Register a hook that creates middleware after plugins are loaded
  app.after(() => {
    const middleware = requireSession(app);

    app.get('/protected', { onRequest: middleware }, async () => {
      return { data: 'secret' };
    });
  });

  await app.ready();

  const response = await app.inject({
    method: 'GET',
    url: '/protected',
  });

  await app.close();

  expect(response.statusCode).toBe(302);
  expect(response.headers.location).toBe('/');
});

test('authenticated request passes through middleware', async () => {
  const app = Fastify();
  app.register(cookie);
  app.register(jwt, { secret: JWT_SECRET });

  app.after(() => {
    const middleware = requireSession(app);

    app.get('/protected', { onRequest: middleware }, async () => {
      return { data: 'secret' };
    });
  });

  await app.ready();

  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'GET',
    url: '/protected',
    cookies: { idk_session: token },
  });

  await app.close();

  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ data: 'secret' });
});

test('request with expired token returns 302 to /', async () => {
  const app = Fastify();
  app.register(cookie);
  app.register(jwt, { secret: JWT_SECRET });

  app.after(() => {
    const middleware = requireSession(app);

    app.get('/protected', { onRequest: middleware }, async () => {
      return { data: 'secret' };
    });
  });

  await app.ready();

  const token = app.jwt.sign({ username: 'owner' }, { expiresIn: '1s' });

  // Wait for token to expire
  await new Promise((resolve) => setTimeout(resolve, 1500));

  const response = await app.inject({
    method: 'GET',
    url: '/protected',
    cookies: { idk_session: token },
  });

  await app.close();

  expect(response.statusCode).toBe(302);
  expect(response.headers.location).toBe('/');
});

// --- createDualAuthMiddleware tests ---

test('dual auth: valid signature from trusted peer passes through and sets __verifiedPeer', async () => {
  const seed = new Uint8Array(32).fill(42);
  const { publicKey, privateKey } = await generateKeyPairFromSeed(seed);
  const formattedPublicKey = formatPublicKey(publicKey);
  const peers = new Map([[formattedPublicKey, { nickname: 'alice-node', status: 'trusted' as const }]]);
  const trustStoreDb = createMockTrustStoreDb(peers);

  const app = Fastify();
  app.register(cookie);
  app.register(jwt, { secret: JWT_SECRET });

  app.after(() => {
    const middleware = createDualAuthMiddleware(app, trustStoreDb, NO_DEVICES);

    app.get('/protected', { preHandler: middleware }, async (request) => {
      return { peer: request.__verifiedPeer };
    });
  });

  await app.ready();

  const headers = await signRequest('GET', '/protected', null, {
    ed25519PrivateKey: privateKey,
    ed25519PublicKey: formattedPublicKey,
    mldsaPrivateKeyDer: TEST_MLDSA.privateKeyDer,
  });

  const response = await app.inject({
    method: 'GET',
    url: '/protected',
    headers: {
      'X-IDK-Signature': headers['X-IDK-Signature'],
      'X-IDK-Signature-PQ': headers['X-IDK-Signature-PQ'],
      'X-IDK-PublicKey': headers['X-IDK-PublicKey'],
    },
  });

  await app.close();

  expect(response.statusCode).toBe(200);
  const body = response.json();
  expect(body.peer.publicKey).toBe(formattedPublicKey);
  expect(body.peer.nickname).toBe('alice-node');
});

test('dual auth: a signature from an unknown peer returns 401 (no ML-DSA key on file)', async () => {
  const seed = new Uint8Array(32).fill(43);
  const { publicKey, privateKey } = await generateKeyPairFromSeed(seed);
  const formattedPublicKey = formatPublicKey(publicKey);
  const trustStoreDb = createMockTrustStoreDb(new Map());

  const app = Fastify();
  app.register(cookie);
  app.register(jwt, { secret: JWT_SECRET });

  app.after(() => {
    const middleware = createDualAuthMiddleware(app, trustStoreDb, NO_DEVICES);

    app.get('/protected', { preHandler: middleware }, async () => {
      return { data: 'secret' };
    });
  });

  await app.ready();

  const headers = await signRequest('GET', '/protected', null, {
    ed25519PrivateKey: privateKey,
    ed25519PublicKey: formattedPublicKey,
    mldsaPrivateKeyDer: TEST_MLDSA.privateKeyDer,
  });

  const response = await app.inject({
    method: 'GET',
    url: '/protected',
    headers: {
      'X-IDK-Signature': headers['X-IDK-Signature'],
      'X-IDK-Signature-PQ': headers['X-IDK-Signature-PQ'],
      'X-IDK-PublicKey': headers['X-IDK-PublicKey'],
    },
  });

  await app.close();

  expect(response.statusCode).toBe(401);
  expect(response.json().error).toBe('Invalid signature');
});

test('dual auth: valid signature from blocked peer returns 403', async () => {
  const seed = new Uint8Array(32).fill(44);
  const { publicKey, privateKey } = await generateKeyPairFromSeed(seed);
  const formattedPublicKey = formatPublicKey(publicKey);
  const peers = new Map([[formattedPublicKey, { nickname: 'blocked-node', status: 'blocked' as const }]]);
  const trustStoreDb = createMockTrustStoreDb(peers);

  const app = Fastify();
  app.register(cookie);
  app.register(jwt, { secret: JWT_SECRET });

  app.after(() => {
    const middleware = createDualAuthMiddleware(app, trustStoreDb, NO_DEVICES);

    app.get('/protected', { preHandler: middleware }, async () => {
      return { data: 'secret' };
    });
  });

  await app.ready();

  const headers = await signRequest('GET', '/protected', null, {
    ed25519PrivateKey: privateKey,
    ed25519PublicKey: formattedPublicKey,
    mldsaPrivateKeyDer: TEST_MLDSA.privateKeyDer,
  });

  const response = await app.inject({
    method: 'GET',
    url: '/protected',
    headers: {
      'X-IDK-Signature': headers['X-IDK-Signature'],
      'X-IDK-Signature-PQ': headers['X-IDK-Signature-PQ'],
      'X-IDK-PublicKey': headers['X-IDK-PublicKey'],
    },
  });

  await app.close();

  expect(response.statusCode).toBe(403);
  expect(response.json().error).toBe('Peer not trusted');
});

test('dual auth: invalid signature returns 401', async () => {
  const trustStoreDb = createMockTrustStoreDb(new Map());

  const app = Fastify();
  app.register(cookie);
  app.register(jwt, { secret: JWT_SECRET });

  app.after(() => {
    const middleware = createDualAuthMiddleware(app, trustStoreDb, NO_DEVICES);

    app.get('/protected', { preHandler: middleware }, async () => {
      return { data: 'secret' };
    });
  });

  await app.ready();

  const response = await app.inject({
    method: 'GET',
    url: '/protected',
    headers: {
      'X-IDK-Signature': 'invalid-signature',
      'X-IDK-PublicKey': 'ed25519:invalid',
    },
  });

  await app.close();

  expect(response.statusCode).toBe(401);
});

test('dual auth: no signature headers falls back to JWT cookie', async () => {
  const trustStoreDb = createMockTrustStoreDb(new Map());

  const app = Fastify();
  app.register(cookie);
  app.register(jwt, { secret: JWT_SECRET });

  app.after(() => {
    const middleware = createDualAuthMiddleware(app, trustStoreDb, NO_DEVICES);

    app.get('/protected', { preHandler: middleware }, async () => {
      return { data: 'secret' };
    });
  });

  await app.ready();

  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'GET',
    url: '/protected',
    cookies: { idk_session: token },
  });

  await app.close();

  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ data: 'secret' });
});

test('dual auth: no signature and no JWT redirects to /', async () => {
  const trustStoreDb = createMockTrustStoreDb(new Map());

  const app = Fastify();
  app.register(cookie);
  app.register(jwt, { secret: JWT_SECRET });

  app.after(() => {
    const middleware = createDualAuthMiddleware(app, trustStoreDb, NO_DEVICES);

    app.get('/protected', { preHandler: middleware }, async () => {
      return { data: 'secret' };
    });
  });

  await app.ready();

  const response = await app.inject({
    method: 'GET',
    url: '/protected',
  });

  await app.close();

  expect(response.statusCode).toBe(302);
  expect(response.headers.location).toBe('/');
});

test('dual auth: signed POST with stream body (proxy scenario) verifies and preserves body', async () => {
  const seed = new Uint8Array(32).fill(42);
  const { publicKey, privateKey } = await generateKeyPairFromSeed(seed);
  const formattedPublicKey = formatPublicKey(publicKey);
  const peers = new Map([[formattedPublicKey, { nickname: 'alice-node', status: 'trusted' as const }]]);
  const trustStoreDb = createMockTrustStoreDb(peers);
  const bodyString = JSON.stringify({ body: 'Hello from peer!' });

  const app = Fastify();
  app.register(cookie);
  app.register(jwt, { secret: JWT_SECRET });

  app.after(() => {
    // Simulate @fastify/http-proxy's content-type parser: body = raw stream
    app.addContentTypeParser('application/json', (_req, payload, done) => {
      done(null, payload);
    });

    const middleware = createDualAuthMiddleware(app, trustStoreDb, NO_DEVICES);

    app.post('/entries', { preHandler: middleware }, async (request) => {
      return { peer: request.__verifiedPeer, body: request.body };
    });
  });

  await app.ready();

  const headers = await signRequest('POST', '/entries', bodyString, {
    ed25519PrivateKey: privateKey,
    ed25519PublicKey: formattedPublicKey,
    mldsaPrivateKeyDer: TEST_MLDSA.privateKeyDer,
  });

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    headers: {
      'Content-Type': 'application/json',
      'X-IDK-Signature': headers['X-IDK-Signature'],
      'X-IDK-Signature-PQ': headers['X-IDK-Signature-PQ'],
      'X-IDK-PublicKey': headers['X-IDK-PublicKey'],
    },
    payload: bodyString,
  });

  await app.close();

  expect(response.statusCode).toBe(200);
  const result = response.json();
  expect(result.peer.publicKey).toBe(formattedPublicKey);
  expect(result.peer.nickname).toBe('alice-node');
  // Body should be parsed so reply-from can re-serialize without double-encoding
  expect(result.body).toEqual({ body: 'Hello from peer!' });
});

test('dual auth: a trusted peer without the ML-DSA-87 signature gets 401', async () => {
  const seed = new Uint8Array(32).fill(7);
  const { publicKey, privateKey } = await generateKeyPairFromSeed(seed);
  const formattedPublicKey = formatPublicKey(publicKey);
  const peers = new Map([[formattedPublicKey, { nickname: 'alice-node', status: 'trusted' as const }]]);
  const trustStoreDb = createMockTrustStoreDb(peers);
  const app = Fastify();
  await app.register(cookie);
  await app.register(jwt, { secret: JWT_SECRET, cookie: { cookieName: 'idk_session', signed: false } });
  app.after(() => {
    app.get('/protected', { preHandler: createDualAuthMiddleware(app, trustStoreDb, NO_DEVICES) }, async () => ({
      ok: true,
    }));
  });
  await app.ready();

  const headers = await signRequest('GET', '/protected', null, {
    ed25519PrivateKey: privateKey,
    ed25519PublicKey: formattedPublicKey,
    mldsaPrivateKeyDer: TEST_MLDSA.privateKeyDer,
  });
  const response = await app.inject({
    method: 'GET',
    url: '/protected',
    headers: { 'X-IDK-Signature': headers['X-IDK-Signature'], 'X-IDK-PublicKey': headers['X-IDK-PublicKey'] },
  });

  await app.close();
  expect(response.statusCode).toBe(401);
});
