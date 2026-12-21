import net from 'node:net';
import { test, expect, vi } from 'vitest';
import Fastify from 'fastify';
import { registerInboundRouter } from './inbound.js';
import type { FriendServiceLookup } from '../services/friend-access.js';
import { createMockTrustStoreDb } from '../db/test-helpers.js';
import { generateKeyPair, formatPublicKey } from '../crypto/keys.js';
import { signRequest } from '../crypto/signing.js';
import { generateMldsaKeyPair } from '../crypto/node-code.js';

// Every test friend here shares one ML-DSA-87 key; each has its own Ed25519 key.
const TEST_MLDSA = generateMldsaKeyPair();

// Host parsing is covered by ./idknet-host.test.ts.

// A lookup over a fixed list of services that friends may reach, and of apps that are off.
function lookupIn(services: Record<string, string>, off: string[] = []): FriendServiceLookup {
  return async (name) => {
    if (services[name]) return { kind: 'open', upstreamUrl: services[name] };

    return off.includes(name) ? { kind: 'off' } : { kind: 'none' };
  };
}

/** A trusted friend in a mock trust store, and signed headers for one request. */
async function signedFriend(method: string, url: string, body: string | null) {
  const { publicKey, privateKey } = await generateKeyPair();
  const formattedPublicKey = formatPublicKey(publicKey);
  const trustStoreDb = createMockTrustStoreDb();
  await trustStoreDb.addPeer({
    nickname: 'test-peer',
    publicKey: formattedPublicKey,
    hashDomain: 'peer1234',
    endpoints: ['http://localhost:9999'],
    mldsaPublicKey: TEST_MLDSA.publicKey,
    status: 'trusted',
  });
  const headers = await signRequest(method, url, body, {
    ed25519PrivateKey: privateKey,
    ed25519PublicKey: formattedPublicKey,
    mldsaPrivateKeyDer: TEST_MLDSA.privateKeyDer,
  });
  return { trustStoreDb, headers };
}

test('inbound router proxies signed request with peer identity headers', async () => {
  const { publicKey, privateKey } = await generateKeyPair();
  const formattedPublicKey = formatPublicKey(publicKey);

  const mockDb = createMockTrustStoreDb();
  await mockDb.addPeer({
    nickname: 'test-peer',
    publicKey: formattedPublicKey,
    hashDomain: 'peer1234',
    endpoints: ['http://localhost:9999'],
    mldsaPublicKey: TEST_MLDSA.publicKey,
    status: 'trusted',
  });

  // Create a fake upstream service
  const upstream = Fastify();
  upstream.post('/entries', async (request) => {
    return {
      ok: true,
      receivedBody: request.body,
      peerPublicKey: request.headers['x-peer-publickey'],
      peerNickname: request.headers['x-peer-nickname'],
    };
  });
  await upstream.listen({ port: 0 });
  const upstreamPort = (upstream.server.address() as any).port;

  const app = Fastify();
  app.register(registerInboundRouter, {
    ownHashDomain: 'abcd1234',
    lookupService: lookupIn({ guestbook: `http://localhost:${upstreamPort}` }),
    trustStoreDb: mockDb,
  });
  await app.ready();

  const body = JSON.stringify({ body: 'Hello from peer' });
  const signedHeaders = await signRequest('POST', '/entries', body, {
    ed25519PrivateKey: privateKey,
    ed25519PublicKey: formattedPublicKey,
    mldsaPrivateKeyDer: TEST_MLDSA.privateKeyDer,
  });

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    headers: {
      Host: 'guestbook.abcd1234.idknet',
      'Content-Type': 'application/json',
      ...signedHeaders,
    },
    payload: body,
  });

  await app.close();
  await upstream.close();

  expect(response.statusCode).toBe(200);
  const result = response.json();
  expect(result.ok).toBe(true);
  expect(result.peerPublicKey).toBe(formattedPublicKey);
  expect(result.peerNickname).toBe('test-peer');
});

test('inbound router rejects invalid signature', async () => {
  const mockDb = createMockTrustStoreDb();

  const app = Fastify();
  app.register(registerInboundRouter, {
    ownHashDomain: 'abcd1234',
    lookupService: lookupIn({ guestbook: 'http://localhost:9999' }),
    trustStoreDb: mockDb,
  });
  await app.ready();

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    headers: {
      Host: 'guestbook.abcd1234.idknet',
      'Content-Type': 'application/json',
      'X-IDK-Signature': '12345:invalidsignature',
      'X-IDK-PublicKey': 'ed25519:0000000000000000000000000000000000000000000000000000000000000000',
    },
    payload: JSON.stringify({ body: 'Hello' }),
  });

  await app.close();

  expect(response.statusCode).toBe(401);
});

test('inbound router skips non-own hash domain', async () => {
  const mockDb = createMockTrustStoreDb();

  const app = Fastify();
  app.register(registerInboundRouter, {
    ownHashDomain: 'abcd1234',
    lookupService: lookupIn({ guestbook: 'http://localhost:9999' }),
    trustStoreDb: mockDb,
  });

  // Add a fallback route
  app.get('/test', async () => ({ fallback: true }));

  await app.ready();

  const response = await app.inject({
    method: 'GET',
    url: '/test',
    headers: { Host: 'guestbook.other1234.idknet' },
  });

  await app.close();

  // Should pass through (outbound proxy would handle this, but it's not registered here)
  expect(response.statusCode).toBe(200);
  expect(response.json().fallback).toBe(true);
});

test('inbound router rejects request without signature headers', async () => {
  const mockDb = createMockTrustStoreDb();

  const app = Fastify();
  app.register(registerInboundRouter, {
    ownHashDomain: 'abcd1234',
    lookupService: lookupIn({ guestbook: 'http://localhost:9999' }),
    trustStoreDb: mockDb,
  });
  await app.ready();

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    headers: {
      Host: 'guestbook.abcd1234.idknet',
      'Content-Type': 'application/json',
    },
    payload: JSON.stringify({ body: 'Hello' }),
  });

  await app.close();

  expect(response.statusCode).toBe(401);
  expect(response.json().error).toBe('Missing peer signature');
});

test('a caller with no signature can not learn which services you run', async () => {
  const lookupService = vi.fn(lookupIn({ guestbook: 'http://localhost:9999' }));
  const app = Fastify();
  app.register(registerInboundRouter, {
    ownHashDomain: 'abcd1234',
    lookupService,
    trustStoreDb: createMockTrustStoreDb(),
  });
  await app.ready();

  const known = await app.inject({ method: 'GET', url: '/', headers: { Host: 'guestbook.abcd1234.idknet' } });
  const unknown = await app.inject({ method: 'GET', url: '/', headers: { Host: 'unknown.abcd1234.idknet' } });
  await app.close();

  expect([known.statusCode, unknown.statusCode]).toEqual([401, 401]);
  expect(lookupService).not.toHaveBeenCalled();
});

test('a friend who asks for a service that is not open to friends gets 404', async () => {
  const { trustStoreDb, headers } = await signedFriend('GET', '/', null);
  const app = Fastify();
  app.register(registerInboundRouter, {
    ownHashDomain: 'abcd1234',
    lookupService: lookupIn({ guestbook: 'http://localhost:9999' }),
    trustStoreDb,
  });
  await app.ready();

  const response = await app.inject({
    method: 'GET',
    url: '/',
    headers: { Host: 'unknown.abcd1234.idknet', ...headers },
  });
  await app.close();

  expect(response.statusCode).toBe(404);
  expect(response.json().error).toBe('No service named unknown is open to friends');
});

test('a friend reaches an app with its own name, with Host as the friend sent it', async () => {
  const upstream = Fastify();
  upstream.get('/users/bao', async (request) => ({
    host: request.headers.host,
    proto: request.headers['x-forwarded-proto'],
  }));
  await upstream.listen({ port: 0 });
  const { trustStoreDb, headers } = await signedFriend('GET', '/users/bao', null);
  const app = Fastify();
  app.register(registerInboundRouter, {
    ownHashDomain: 'abcd1234',
    lookupService: lookupIn({ social: `http://localhost:${(upstream.server.address() as net.AddressInfo).port}` }),
    trustStoreDb,
  });
  await app.ready();

  const response = await app.inject({
    method: 'GET',
    url: '/users/bao',
    headers: { Host: 'social.abcd1234.idknet', ...headers },
  });
  await app.close();
  await upstream.close();

  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ host: 'social.abcd1234.idknet', proto: 'https' });
});

test('a friend who asks for an app that is off gets 503 with Retry-After, so the app tries again later', async () => {
  const { trustStoreDb, headers } = await signedFriend('POST', '/users/bao/inbox', '{}');
  const app = Fastify();
  app.register(registerInboundRouter, {
    ownHashDomain: 'abcd1234',
    lookupService: lookupIn({}, ['social']),
    trustStoreDb,
  });
  await app.ready();

  const response = await app.inject({
    method: 'POST',
    url: '/users/bao/inbox',
    payload: '{}',
    headers: { Host: 'social.abcd1234.idknet', 'content-type': 'application/json', ...headers },
  });
  await app.close();

  expect(response.statusCode).toBe(503);
  expect(response.headers['retry-after']).toBe('30');
});

test('a services table that can not be read gets 503 with Retry-After, and the friend never sees the error', async () => {
  const { trustStoreDb, headers } = await signedFriend('GET', '/', null);
  const app = Fastify();
  app.register(registerInboundRouter, {
    ownHashDomain: 'abcd1234',
    lookupService: async () => {
      throw new Error('connection to 10.0.0.5:5432 refused');
    },
    trustStoreDb,
  });
  await app.ready();

  const response = await app.inject({
    method: 'GET',
    url: '/',
    headers: { Host: 'social.abcd1234.idknet', ...headers },
  });
  await app.close();

  expect(response.statusCode).toBe(503);
  expect(response.headers['retry-after']).toBe('30');
  expect(response.body).not.toContain('5432');
});

test('a call from a friend who waits for a retry of your card makes them due now', async () => {
  const { publicKey, privateKey } = await generateKeyPair();
  const formattedPublicKey = formatPublicKey(publicKey);
  const mockDb = createMockTrustStoreDb();
  const friend = await mockDb.addPeer({
    nickname: 'test-peer',
    publicKey: formattedPublicKey,
    hashDomain: 'peer1234',
    endpoints: ['http://localhost:9999'],
    mldsaPublicKey: TEST_MLDSA.publicKey,
    status: 'trusted',
  });
  friend.cardFailedAttempts = 4;
  friend.cardNextAttemptAt = new Date(Date.now() + 4 * 3_600_000);

  const upstream = Fastify();
  upstream.post('/entries', async () => ({ ok: true }));
  await upstream.listen({ port: 0 });
  const upstreamPort = (upstream.server.address() as any).port;

  const app = Fastify();
  app.register(registerInboundRouter, {
    ownHashDomain: 'abcd1234',
    lookupService: lookupIn({ guestbook: `http://localhost:${upstreamPort}` }),
    trustStoreDb: mockDb,
  });
  await app.ready();

  const body = JSON.stringify({ body: 'Hello from peer' });
  const signedHeaders = await signRequest('POST', '/entries', body, {
    ed25519PrivateKey: privateKey,
    ed25519PublicKey: formattedPublicKey,
    mldsaPrivateKeyDer: TEST_MLDSA.privateKeyDer,
  });
  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    headers: { Host: 'guestbook.abcd1234.idknet', 'Content-Type': 'application/json', ...signedHeaders },
    payload: body,
  });

  await app.close();
  await upstream.close();
  expect(response.statusCode).toBe(200);
  expect(friend.cardNextAttemptAt).toBeNull();
});

test('inbound router answers 400 to a request target that is not a path', async () => {
  const app = Fastify();
  app.register(registerInboundRouter, {
    ownHashDomain: 'abcd1234',
    lookupService: lookupIn({ guestbook: 'http://127.0.0.1:9' }),
    trustStoreDb: createMockTrustStoreDb(),
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const { port } = app.server.address() as { port: number };

  // Absolute form: Node keeps the full URL as the request target.
  const answer = await new Promise<string>((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1', () => {
      socket.end(
        'GET http://evil.example/entries HTTP/1.1\r\nHost: guestbook.abcd1234.idknet\r\nConnection: close\r\n\r\n',
      );
    });
    let data = '';

    socket.on('data', (chunk) => (data += chunk.toString()));
    socket.on('end', () => resolve(data));
    socket.on('error', reject);
  });

  await app.close();

  expect(answer.startsWith('HTTP/1.1 400')).toBe(true);
});
