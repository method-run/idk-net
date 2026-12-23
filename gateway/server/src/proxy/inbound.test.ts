import http from 'node:http';
import net from 'node:net';
import { test, expect, vi } from 'vitest';
import Fastify from 'fastify';
import { registerInboundRouter, type InboundCall } from './inbound.js';
import type { TrustStoreDb } from '../db/trust-store-db.js';
import { GOTOSOCIAL_FRIEND_REFUSED_PATHS, type FriendServiceLookup } from '../services/friend-access.js';
import { limitsWith } from './test-helpers.js';
import { LOGGED_PATH_MAX_CHARS, RELAY_MAX_REQUEST_BYTES } from './relay.js';
import { createMockTrustStoreDb } from '../db/test-helpers.js';
import { generateKeyPair, formatPublicKey } from '../crypto/keys.js';
import { signRequest, type SignedHeaders } from '../crypto/signing.js';
import { generateMldsaKeyPair } from '../crypto/node-code.js';

// Every test friend here shares one ML-DSA-87 key; each has its own Ed25519 key.
const TEST_MLDSA = generateMldsaKeyPair();

// Host parsing is covered by ./idknet-host.test.ts.

// A lookup over a fixed list of services that friends may reach, and of apps that are off.
// A service refuses the GoToSocial list unless `refusedPaths` gives its own.
function lookupIn(
  services: Record<string, string>,
  off: string[] = [],
  refusedPaths: Record<string, readonly string[]> = {},
): FriendServiceLookup {
  return async (name) => {
    if (services[name]) {
      return {
        kind: 'open',
        upstreamUrl: services[name],
        refusedPaths: refusedPaths[name] ?? GOTOSOCIAL_FRIEND_REFUSED_PATHS,
      };
    }

    return off.includes(name) ? { kind: 'off' } : { kind: 'none' };
  };
}

/** A trusted friend in a mock trust store, and signed headers for one request. */
async function signedFriend(
  method: string,
  url: string,
  body: string | null,
  /** A friend from before hash names has none. */
  hashDomain: string | null = 'peer1234',
  nickname = 'test-peer',
) {
  const { publicKey, privateKey } = await generateKeyPair();
  const formattedPublicKey = formatPublicKey(publicKey);
  const trustStoreDb = createMockTrustStoreDb();
  await trustStoreDb.addPeer({
    nickname,
    publicKey: formattedPublicKey,
    hashDomain,
    endpoints: ['http://localhost:9999'],
    mldsaPublicKey: TEST_MLDSA.publicKey,
    status: 'trusted',
  });
  // A signature is good for one request, so sign each call again.
  const signFor = (callUrl: string) =>
    signRequest(method, callUrl, body, {
      ed25519PrivateKey: privateKey,
      ed25519PublicKey: formattedPublicKey,
      mldsaPrivateKeyDer: TEST_MLDSA.privateKeyDer,
    });
  const sign = () => signFor(url);
  return { trustStoreDb, headers: await sign(), sign, signFor, publicKey: formattedPublicKey };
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

test('inbound router passes a friend name with an emoji or a space to the service, percent-encoded', async () => {
  const nickname = 'December 🎄 B';
  const { trustStoreDb, headers } = await signedFriend('POST', '/entries', '{}', 'peer1234', nickname);
  const upstream = Fastify();
  upstream.post('/entries', async (request) => ({ peerNickname: request.headers['x-peer-nickname'] }));
  await upstream.listen({ port: 0 });
  const upstreamPort = (upstream.server.address() as any).port;

  const app = Fastify();
  app.register(registerInboundRouter, {
    ownHashDomain: 'abcd1234',
    lookupService: lookupIn({ guestbook: `http://localhost:${upstreamPort}` }),
    trustStoreDb,
  });
  await app.ready();

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    headers: { Host: 'guestbook.abcd1234.idknet', 'Content-Type': 'application/json', ...headers },
    payload: '{}',
  });

  await app.close();
  await upstream.close();

  expect(response.statusCode).toBe(200);
  expect(response.json().peerNickname).toBe(encodeURIComponent(nickname));
  expect(decodeURIComponent(response.json().peerNickname)).toBe(nickname);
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

/** An app that holds each answer until the test lets it go. */
async function heldUpstream() {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  let calls = 0;
  const upstream = Fastify();
  upstream.get('/*', async () => {
    calls += 1;
    await held;
    return { ok: true };
  });
  await upstream.listen({ port: 0 });
  return {
    url: `http://localhost:${(upstream.server.address() as net.AddressInfo).port}`,
    release,
    calls: () => calls,
    close: () => upstream.close(),
  };
}

test('a friend with too many calls at once gets 503 with Retry-After, and a finished call frees a place', async () => {
  const app$ = await heldUpstream();
  const { trustStoreDb, sign } = await signedFriend('GET', '/inbox', null);
  const app = Fastify();
  app.register(registerInboundRouter, {
    ownHashDomain: 'abcd1234',
    lookupService: lookupIn({ social: app$.url }),
    trustStoreDb,
    limits: limitsWith({ friendCallsAtOnce: 1 }),
  });
  await app.ready();
  const call = async () =>
    app.inject({ method: 'GET', url: '/inbox', headers: { Host: 'social.abcd1234.idknet', ...(await sign()) } });

  const first = call();
  await vi.waitFor(() => expect(app$.calls()).toBe(1));
  const busy = await call();
  expect(busy.statusCode).toBe(503);
  expect(busy.headers['retry-after']).toBe('1');

  app$.release();
  expect((await first).statusCode).toBe(200);
  expect((await call()).statusCode).toBe(200);
  await app.close();
  await app$.close();
});

test('a friend who sends too many calls in a minute gets 429, with the seconds to wait', async () => {
  const { trustStoreDb, sign } = await signedFriend('GET', '/', null);
  const upstream = Fastify();
  upstream.get('/', async () => ({ ok: true }));
  await upstream.listen({ port: 0 });
  const app = Fastify();
  app.register(registerInboundRouter, {
    ownHashDomain: 'abcd1234',
    lookupService: lookupIn({ social: `http://localhost:${(upstream.server.address() as net.AddressInfo).port}` }),
    trustStoreDb,
    limits: limitsWith({ callsPerMinute: 1, now: () => 0 }),
  });
  await app.ready();
  const call = async () =>
    app.inject({ method: 'GET', url: '/', headers: { Host: 'social.abcd1234.idknet', ...(await sign()) } });

  expect((await call()).statusCode).toBe(200);
  const refused = await call();
  expect(refused.statusCode).toBe(429);
  expect(refused.headers['retry-after']).toBe('60');
  await app.close();
  await upstream.close();
});

// A friend that sends only bad calls meets the minute too. A refused call takes no place.
async function minuteRouter(off: string[] = []) {
  const app$ = await heldUpstream();
  app$.release();
  const { trustStoreDb, signFor } = await signedFriend('GET', '/', null);
  const app = Fastify();
  app.register(registerInboundRouter, {
    ownHashDomain: 'abcd1234',
    lookupService: lookupIn({ social: app$.url }, off),
    trustStoreDb,
    limits: limitsWith({ callsPerMinute: 1, friendCallsAtOnce: 1, now: () => 0 }),
  });
  await app.ready();
  const call = async (name: string, path = '/') =>
    app.inject({ method: 'GET', url: path, headers: { Host: `${name}.abcd1234.idknet`, ...(await signFor(path)) } });
  return { call, close: async () => (await app.close(), await app$.close()) };
}

test.each([
  ['a call for an app that is not open to friends', 'unknown', '/', 404],
  ['a call for a refused path', 'social', '/api/v1/accounts', 403],
])("%s counts in the friend's minute", async (_case, name, path, status) => {
  const router = await minuteRouter();

  expect((await router.call(name, path)).statusCode).toBe(status);
  // The minute holds one call, and the refused call used it.
  expect((await router.call('social')).statusCode).toBe(429);
  await router.close();
});

test('a refused call past the minute gets 429, not its refusal', async () => {
  const router = await minuteRouter();

  expect((await router.call('social')).statusCode).toBe(200);
  const refused = await router.call('social', '/api/v1/accounts');
  expect(refused.statusCode).toBe(429);
  expect(refused.headers['retry-after']).toBe('60');
  await router.close();
});

test("a call for an app that is off gets 503 and does not count in the friend's minute", async () => {
  const router = await minuteRouter(['paused']);

  expect((await router.call('paused')).statusCode).toBe(503);
  // The minute holds one call, so this call gets in only if the 503 did not count.
  expect((await router.call('social')).statusCode).toBe(200);
  await router.close();
});

/** An inbound router on a real port, for tests that hang up. */
async function listeningRouter(options: Parameters<typeof registerInboundRouter>[1]) {
  const app = Fastify();
  app.register(registerInboundRouter, options);
  await app.listen({ port: 0, host: '127.0.0.1' });
  return { app, port: (app.server.address() as net.AddressInfo).port };
}

/** Send a friend's call on its own connection. Answers the status, or null when the test hangs up. */
function rawCall(port: number, host: string, path: string, headers: SignedHeaders) {
  let request!: http.ClientRequest;
  const answer = new Promise<number | null>((resolve) => {
    request = http.get({ host: '127.0.0.1', port, path, agent: false, headers: { ...headers, host } }, (res) => {
      res.resume();
      resolve(res.statusCode ?? null);
    });
    request.on('error', () => resolve(null));
  });
  return { answer, hangUp: () => request.destroy() };
}

test('a friend who hangs up while the router looks up the app frees the place, and the app never gets the call', async () => {
  const app$ = await heldUpstream();
  app$.release();
  const { trustStoreDb, sign } = await signedFriend('GET', '/inbox', null);
  let lookupStarted!: () => void;
  const started = new Promise<void>((resolve) => (lookupStarted = resolve));
  let letLookupGo!: () => void;
  const lookupGate = new Promise<void>((resolve) => (letLookupGo = resolve));
  let lookups = 0;
  const { app, port } = await listeningRouter({
    ownHashDomain: 'abcd1234',
    lookupService: async (name) => {
      lookups += 1;

      if (lookups === 1) {
        lookupStarted();
        await lookupGate;
      }

      return lookupIn({ social: app$.url })(name);
    },
    trustStoreDb,
    limits: limitsWith({ friendCallsAtOnce: 1 }),
  });
  let closed!: () => void;
  const serverSawClose = new Promise<void>((resolve) => (closed = resolve));
  app.server.once('connection', (socket) => socket.once('close', () => closed()));

  const first = rawCall(port, 'social.abcd1234.idknet', '/inbox', await sign());
  await started;
  first.hangUp();
  await serverSawClose;
  letLookupGo();
  expect(await first.answer).toBeNull();

  const second = rawCall(port, 'social.abcd1234.idknet', '/inbox', await sign());
  expect(await second.answer).toBe(200);
  expect(app$.calls()).toBe(1);
  await app.close();
  await app$.close();
});

test('a friend who hangs up while the app answers frees the place', async () => {
  const app$ = await heldUpstream();
  const { trustStoreDb, sign } = await signedFriend('GET', '/inbox', null);
  const limits = limitsWith({ friendCallsAtOnce: 1 });
  const { app, port } = await listeningRouter({
    ownHashDomain: 'abcd1234',
    lookupService: lookupIn({ social: app$.url }),
    trustStoreDb,
    limits,
  });

  const first = rawCall(port, 'social.abcd1234.idknet', '/inbox', await sign());
  await vi.waitFor(() => expect(app$.calls()).toBe(1));
  expect(limits.tryStartCall('peer1234')).toBeNull();
  first.hangUp();

  await vi.waitFor(() => {
    const place = limits.tryStartCall('peer1234');
    expect(place).not.toBeNull();
    place!();
  });
  app$.release();
  await app.close();
  await app$.close();
});

test('a call that gets 429 frees its place at once', async () => {
  const app$ = await heldUpstream();
  app$.release();
  const { trustStoreDb, sign } = await signedFriend('GET', '/', null);
  const limits = limitsWith({ friendCallsAtOnce: 1, callsPerMinute: 1, now: () => 0 });
  const app = Fastify();
  app.register(registerInboundRouter, {
    ownHashDomain: 'abcd1234',
    lookupService: lookupIn({ social: app$.url }),
    trustStoreDb,
    limits,
  });
  await app.ready();
  const call = async () =>
    app.inject({ method: 'GET', url: '/', headers: { Host: 'social.abcd1234.idknet', ...(await sign()) } });

  expect((await call()).statusCode).toBe(200);
  expect((await call()).statusCode).toBe(429);
  expect(limits.tryStartCall('peer1234')).not.toBeNull();
  await app.close();
  await app$.close();
});

test('a call that the app fails, with 502, frees its place', async () => {
  const { trustStoreDb, sign } = await signedFriend('GET', '/', null);
  const limits = limitsWith({ friendCallsAtOnce: 1 });
  const app = Fastify();
  app.register(registerInboundRouter, {
    ownHashDomain: 'abcd1234',
    // Port 9 (discard) refuses the connection.
    lookupService: lookupIn({ social: 'http://127.0.0.1:9' }),
    trustStoreDb,
    limits,
  });
  await app.ready();
  const call = async () =>
    app.inject({ method: 'GET', url: '/', headers: { Host: 'social.abcd1234.idknet', ...(await sign()) } });

  expect((await call()).statusCode).toBe(502);
  expect((await call()).statusCode).toBe(502);
  expect(limits.tryStartCall('peer1234')).not.toBeNull();
  await app.close();
});

test('a call to a refused path takes no place', async () => {
  const app$ = await heldUpstream();
  app$.release();
  const { trustStoreDb, sign } = await signedFriend('GET', '/api/v1/accounts', null);
  const limits = limitsWith({ friendCallsAtOnce: 1 });
  const app = Fastify();
  app.register(registerInboundRouter, {
    ownHashDomain: 'abcd1234',
    lookupService: lookupIn({ social: app$.url }),
    trustStoreDb,
    limits,
  });
  await app.ready();

  const refused = await app.inject({
    method: 'GET',
    url: '/api/v1/accounts',
    headers: { Host: 'social.abcd1234.idknet', ...(await sign()) },
  });
  expect(refused.statusCode).toBe(403);
  expect(limits.tryStartCall('peer1234')).not.toBeNull();
  await app.close();
  await app$.close();
});

test("the router refuses a path on one service's list, and passes the same path to a service without it", async () => {
  const app$ = await heldUpstream();
  app$.release();
  const { trustStoreDb, sign } = await signedFriend('GET', '/api/v1/accounts', null);
  const app = Fastify();
  app.register(registerInboundRouter, {
    ownHashDomain: 'abcd1234',
    lookupService: lookupIn({ social: app$.url, notes: app$.url }, [], { social: ['api'], notes: ['admin'] }),
    trustStoreDb,
  });
  await app.ready();
  const call = async (service: string) =>
    app.inject({
      method: 'GET',
      url: '/api/v1/accounts',
      headers: { Host: `${service}.abcd1234.idknet`, ...(await sign()) },
    });

  expect((await call('social')).statusCode).toBe(403);
  expect((await call('notes')).statusCode).toBe(200);
  expect(app$.calls()).toBe(1);
  await app.close();
  await app$.close();
});

test('a friend with no hash on file is counted by its key', async () => {
  const app$ = await heldUpstream();
  const { trustStoreDb, sign, publicKey } = await signedFriend('GET', '/inbox', null, null);
  const limits = limitsWith({ friendCallsAtOnce: 1 });
  const app = Fastify();
  app.register(registerInboundRouter, {
    ownHashDomain: 'abcd1234',
    lookupService: lookupIn({ social: app$.url }),
    trustStoreDb,
    limits,
  });
  await app.ready();

  const first = app.inject({
    method: 'GET',
    url: '/inbox',
    headers: { Host: 'social.abcd1234.idknet', ...(await sign()) },
  });
  await vi.waitFor(() => expect(app$.calls()).toBe(1));
  expect(limits.tryStartCall(publicKey)).toBeNull();

  app$.release();
  expect((await first).statusCode).toBe(200);
  await app.close();
  await app$.close();
});

/** A router whose log lines the test can read. */
async function loggedRouter(lookupService: FriendServiceLookup, trustStoreDb: TrustStoreDb, limits = limitsWith({})) {
  const lines: InboundCall[] = [];
  const app = Fastify();
  app.register(registerInboundRouter, {
    ownHashDomain: 'abcd1234',
    lookupService,
    trustStoreDb,
    limits,
    logCall: (line) => lines.push(line),
  });
  await app.ready();
  return { app, lines };
}

test('the log has one line for a passed call, with the friend and the path but no query', async () => {
  const { trustStoreDb, sign } = await signedFriend('GET', '/users/alice?page=secret', null);
  const upstream = Fastify();
  upstream.get('/users/alice', async () => ({ ok: true }));
  await upstream.listen({ port: 0 });
  const { app, lines } = await loggedRouter(
    lookupIn({ social: `http://localhost:${(upstream.server.address() as net.AddressInfo).port}` }),
    trustStoreDb,
  );

  const response = await app.inject({
    method: 'GET',
    url: '/users/alice?page=secret',
    headers: { Host: 'social.abcd1234.idknet', ...(await sign()) },
  });
  expect(response.statusCode).toBe(200);
  await vi.waitFor(() => expect(lines).toHaveLength(1));
  expect(lines[0]).toMatchObject({
    friend: 'peer1234',
    service: 'social',
    method: 'GET',
    path: '/users/alice',
    status: 200,
  });
  expect(lines[0].refused).toBeUndefined();
  expect(JSON.stringify(lines)).not.toContain('secret');
  await app.close();
  await upstream.close();
});

test('the log names no friend for a call with no signature', async () => {
  const { trustStoreDb } = await signedFriend('GET', '/', null);
  const { app, lines } = await loggedRouter(lookupIn({ social: 'http://localhost:1' }), trustStoreDb);

  await app.inject({ method: 'GET', url: '/', headers: { Host: 'social.abcd1234.idknet' } });
  await vi.waitFor(() => expect(lines).toHaveLength(1));
  expect(lines[0]).toMatchObject({ friend: null, status: 401, refused: 'unsigned' });
  await app.close();
});

// What breaks for each case. A friend whose signatures pass is named in the line.
interface RefusalCase {
  reason: string;
  status: number;
  friend: string | null;
  url?: string;
  lookupService?: FriendServiceLookup;
  /** Changes the friend's trust store before the call. */
  breakTrust?: (trustStoreDb: ReturnType<typeof createMockTrustStoreDb>) => void;
  /** Signs a call to another path, so the signature does not match. */
  signOtherPath?: boolean;
}

const throwingLookup: FriendServiceLookup = async () => {
  throw new Error('the services table is gone');
};

test.each<RefusalCase>([
  { reason: 'service', status: 404, friend: 'peer1234', lookupService: lookupIn({}) },
  { reason: 'service-off', status: 503, friend: 'peer1234', lookupService: lookupIn({}, ['social']) },
  { reason: 'lookup', status: 503, friend: 'peer1234', lookupService: throwingLookup },
  { reason: 'path', status: 403, friend: 'peer1234', url: '/api/v1/accounts' },
  { reason: 'signature', status: 401, friend: null, signOtherPath: true },
  {
    reason: 'unknown',
    status: 401,
    friend: null,
    breakTrust: (db) => db._peers.splice(0),
  },
  {
    reason: 'untrusted',
    status: 403,
    friend: 'peer1234',
    breakTrust: (db) => (db._peers[0].status = 'blocked'),
  },
  {
    reason: 'error',
    status: 500,
    friend: null,
    breakTrust: (db) =>
      (db.getPeerByPublicKey = async () => {
        throw new Error('the database is gone');
      }),
  },
])('the log gives the reason "$reason" for a refused call', async (refusal) => {
  const url = refusal.url ?? '/';
  const { trustStoreDb, sign } = await signedFriend('GET', refusal.signOtherPath ? '/other' : url, null);
  refusal.breakTrust?.(trustStoreDb);
  const { app, lines } = await loggedRouter(
    refusal.lookupService ?? lookupIn({ social: 'http://localhost:1' }),
    trustStoreDb,
  );

  const response = await app.inject({
    method: 'GET',
    url,
    headers: { Host: 'social.abcd1234.idknet', ...(await sign()) },
  });
  expect(response.statusCode).toBe(refusal.status);
  await vi.waitFor(() => expect(lines).toHaveLength(1));
  expect(lines[0]).toEqual(
    expect.objectContaining({ friend: refusal.friend, status: refusal.status, refused: refusal.reason }),
  );
  await app.close();
});

test('the log names a friend with no hash on file by its key when the friend is not trusted', async () => {
  const { trustStoreDb, sign, publicKey } = await signedFriend('GET', '/', null, null);
  trustStoreDb._peers[0].status = 'blocked';
  const { app, lines } = await loggedRouter(lookupIn({ social: 'http://localhost:1' }), trustStoreDb);

  await app.inject({ method: 'GET', url: '/', headers: { Host: 'social.abcd1234.idknet', ...(await sign()) } });
  await vi.waitFor(() => expect(lines).toHaveLength(1));
  expect(lines[0]).toMatchObject({ friend: publicKey, status: 403, refused: 'untrusted' });
  await app.close();
});

test('the log gives the reason "body" for a body over the limit, and names no friend', async () => {
  const { trustStoreDb } = await signedFriend('POST', '/inbox', null);
  const { app, lines } = await loggedRouter(lookupIn({ social: 'http://localhost:1' }), trustStoreDb);

  const response = await app.inject({
    method: 'POST',
    url: '/inbox',
    headers: { Host: 'social.abcd1234.idknet', 'content-type': 'application/octet-stream' },
    payload: Buffer.alloc(RELAY_MAX_REQUEST_BYTES + 1),
  });
  expect(response.statusCode).toBe(413);
  await vi.waitFor(() => expect(lines).toHaveLength(1));
  expect(lines[0]).toMatchObject({ friend: null, status: 413, refused: 'body' });
  await app.close();
});

test('the log gives the reason "target" for a request target that is not a path', async () => {
  const { app, lines } = await loggedRouter(lookupIn({ social: 'http://localhost:1' }), createMockTrustStoreDb());
  await app.listen({ port: 0, host: '127.0.0.1' });
  const { port } = app.server.address() as net.AddressInfo;

  await new Promise<void>((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1', () => {
      socket.end('GET http://evil.example/ HTTP/1.1\r\nHost: social.abcd1234.idknet\r\nConnection: close\r\n\r\n');
    });
    socket.on('data', () => {});
    socket.on('end', () => resolve());
    socket.on('error', reject);
  });
  await vi.waitFor(() => expect(lines).toHaveLength(1));
  expect(lines[0]).toMatchObject({ friend: null, status: 400, refused: 'target' });
  await app.close();
});

test('the log cuts a long path, so a caller can not write a long line', async () => {
  const { app, lines } = await loggedRouter(lookupIn({}), createMockTrustStoreDb());
  const long = `/${'a'.repeat(LOGGED_PATH_MAX_CHARS * 4)}`;

  await app.inject({ method: 'GET', url: `${long}?q=1`, headers: { Host: 'social.abcd1234.idknet' } });
  await vi.waitFor(() => expect(lines).toHaveLength(1));
  expect(lines[0].path).toBe(long.slice(0, LOGGED_PATH_MAX_CHARS));
  await app.close();
});

/** A router with the default call line, on a Fastify log that the test can read. */
async function streamLoggedRouter(
  lookupService: FriendServiceLookup,
  trustStoreDb: TrustStoreDb,
  logCall?: (call: InboundCall) => void,
) {
  const lines: Record<string, unknown>[] = [];
  const stream = { write: (line: string) => lines.push(JSON.parse(line)) };
  const app = Fastify({ logger: { level: 'info', stream }, disableRequestLogging: true });
  app.register(registerInboundRouter, { ownHashDomain: 'abcd1234', lookupService, trustStoreDb, logCall });
  await app.ready();
  return { app, lines };
}

test("the call line carries the request's id, so it joins the request's other lines", async () => {
  const { app, lines } = await streamLoggedRouter(lookupIn({}), createMockTrustStoreDb());

  await app.inject({ method: 'GET', url: '/', headers: { Host: 'social.abcd1234.idknet' } });
  await vi.waitFor(() => expect(lines).toHaveLength(1));
  expect(lines[0]).toMatchObject({ level: 30, msg: 'inbound router: call', inbound: { refused: 'unsigned' } });
  expect(lines[0].reqId).toBeDefined();
  await app.close();
});

test('a call line that throws does not end the gateway, and the router logs a warning', async () => {
  const { app, lines } = await streamLoggedRouter(lookupIn({}), createMockTrustStoreDb(), () => {
    throw new Error('the log is gone');
  });

  const response = await app.inject({ method: 'GET', url: '/', headers: { Host: 'social.abcd1234.idknet' } });
  expect(response.statusCode).toBe(401);
  await vi.waitFor(() => expect(lines).toHaveLength(1));
  expect(lines[0]).toMatchObject({ level: 40, msg: 'inbound router: could not log a call' });
  await app.close();
});

test('an app that fails gets a warning that names the friend', async () => {
  const { trustStoreDb, sign } = await signedFriend('GET', '/', null);
  const { app, lines } = await streamLoggedRouter(lookupIn({ social: 'http://127.0.0.1:9' }), trustStoreDb);

  const response = await app.inject({
    method: 'GET',
    url: '/',
    headers: { Host: 'social.abcd1234.idknet', ...(await sign()) },
  });
  expect(response.statusCode).toBe(502);
  await vi.waitFor(() => expect(lines).toHaveLength(2));
  expect(lines[0]).toMatchObject({ level: 40, friend: 'peer1234', service: 'social' });
  await app.close();
});

test('a friend who hangs up while the app answers gets no warning: the app did not fail', async () => {
  const held = await heldUpstream();
  const { trustStoreDb, sign } = await signedFriend('GET', '/', null);
  const { app, lines } = await streamLoggedRouter(lookupIn({ social: held.url }), trustStoreDb);
  await app.listen({ port: 0, host: '127.0.0.1' });
  const port = (app.server.address() as net.AddressInfo).port;

  const request = http.get({
    host: '127.0.0.1',
    port,
    path: '/',
    headers: { host: 'social.abcd1234.idknet', ...(await sign()) },
  });
  request.on('error', () => {});
  await vi.waitFor(() => expect(held.calls()).toBe(1));
  request.destroy();
  await vi.waitFor(() => expect(lines.some((line) => line.msg === 'inbound router: call')).toBe(true));
  // The relay's error comes after the hang-up; give it a turn to log.
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(lines.filter((line) => line.level === 40)).toEqual([]);
  held.release();
  await app.close();
  await held.close();
});

test('the log gives the reason "busy" and "rate" for calls over the limits', async () => {
  const held = await heldUpstream();
  const { trustStoreDb, sign } = await signedFriend('GET', '/', null);
  const { app, lines } = await loggedRouter(
    lookupIn({ social: held.url }),
    trustStoreDb,
    limitsWith({ friendCallsAtOnce: 1, callsPerMinute: 1, now: () => 0 }),
  );
  const call = async () =>
    app.inject({ method: 'GET', url: '/', headers: { Host: 'social.abcd1234.idknet', ...(await sign()) } });

  const first = call();
  await vi.waitFor(() => expect(held.calls()).toBe(1));
  await call();
  held.release();
  await first;
  await call();
  await vi.waitFor(() => expect(lines).toHaveLength(3));
  expect(lines.map((line) => line.refused)).toEqual(['busy', undefined, 'rate']);
  await app.close();
  await held.close();
});

test('the log marks a call aborted when the friend hangs up before the answer', async () => {
  const held = await heldUpstream();
  const { trustStoreDb, sign } = await signedFriend('GET', '/', null);
  const { app, lines } = await loggedRouter(lookupIn({ social: held.url }), trustStoreDb);
  await app.listen({ port: 0 });
  const port = (app.server.address() as net.AddressInfo).port;

  const request = http.get({ port, path: '/', headers: { host: 'social.abcd1234.idknet', ...(await sign()) } });
  request.on('error', () => {});
  await vi.waitFor(() => expect(held.calls()).toBe(1));
  request.destroy();
  await vi.waitFor(() => expect(lines).toHaveLength(1));
  expect(lines[0]).toMatchObject({ friend: 'peer1234', status: null, aborted: true });
  held.release();
  await app.close();
  await held.close();
});
