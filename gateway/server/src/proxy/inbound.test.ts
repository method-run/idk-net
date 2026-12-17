import net from 'node:net';
import { test, expect } from 'vitest';
import Fastify from 'fastify';
import { registerInboundRouter } from './inbound.js';
import { createMockTrustStoreDb } from '../db/test-helpers.js';
import { generateKeyPair, formatPublicKey } from '../crypto/keys.js';
import { signRequest } from '../crypto/signing.js';
import { generateMldsaKeyPair } from '../crypto/node-code.js';

// Every test friend here shares one ML-DSA-87 key; each has its own Ed25519 key.
const TEST_MLDSA = generateMldsaKeyPair();

// Host parsing is covered by ./idknet-host.test.ts.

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
    serviceMap: { guestbook: `http://localhost:${upstreamPort}` },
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
    serviceMap: { guestbook: 'http://localhost:9999' },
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
    serviceMap: { guestbook: 'http://localhost:9999' },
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
    serviceMap: { guestbook: 'http://localhost:9999' },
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

test('inbound router returns 502 for unknown service', async () => {
  const mockDb = createMockTrustStoreDb();

  const app = Fastify();
  app.register(registerInboundRouter, {
    ownHashDomain: 'abcd1234',
    serviceMap: { guestbook: 'http://localhost:9999' },
    trustStoreDb: mockDb,
  });

  await app.ready();

  const response = await app.inject({
    method: 'GET',
    url: '/test',
    headers: { Host: 'unknown.abcd1234.idknet' },
  });

  await app.close();

  expect(response.statusCode).toBe(502);
  expect(response.json().error).toBe('Unknown service: unknown');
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
    serviceMap: { guestbook: `http://localhost:${upstreamPort}` },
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
    serviceMap: { guestbook: 'http://127.0.0.1:9' },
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
