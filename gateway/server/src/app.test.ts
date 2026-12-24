import { test, expect, beforeAll, afterAll } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import tls from 'node:tls';
import http from 'node:http';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Fastify, { type FastifyInstance } from 'fastify';
import { buildAdminApp, buildPeerApp, PEER_CONNECTION_TIMEOUT_MS, PEER_REQUEST_TIMEOUT_MS } from './app.js';
import { inboundCallLimits } from './proxy/call-limits.js';
import { createIdentityService, type IdentityDb, type StoredCa } from './identity/service.js';
import {
  createMockTrustStoreDb,
  createMockTrustedDevicesDb,
  createMockEnrollCodesDb,
  createMockServicesDb,
} from './db/test-helpers.js';
import { generateSelfSignedCert } from './crypto/tls-cert.js';

const JWT_SECRET = 'test-secret-minimum-32-characters-long!!';

let upstream: FastifyInstance;
let upstreamUrl: string;
let upstreamCalls = 0;
let sharedStaticDir: string;

function createMockDb() {
  let stored: { username: string; passwordHash: string } | null = null;
  return {
    getCredentials: async () => stored,
    createCredentials: async (username: string, passwordHash: string) => {
      stored = { username, passwordHash };
    },
    updatePassword: async (passwordHash: string) => {
      if (stored) stored.passwordHash = passwordHash;
    },
    _reset: () => {
      stored = null;
    },
  };
}

function createMockIdentityDb(): IdentityDb {
  let stored: any = null;
  let currentCa: StoredCa | null = null;
  let nextCa: StoredCa | null = null;
  let previousCa: StoredCa | null = null;
  return {
    async getIdentity() {
      return stored;
    },
    async setPostQuantumIdentity(data) {
      if (stored) Object.assign(stored, data);
    },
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
        duckdnsAdminHostname: null,
        duckdnsAdminIp: null,
        duckdnsAdminLastSuccessAt: null,
        duckdnsAdminLastError: null,
        connectivityLastCheckedAt: null,
        connectivityLastDetectedIp: null,
        webhookUrlEncrypted: null,
        webhookUrlIv: null,
        webhookLastFiredAt: null,
        webhookLastError: null,
        webhookLastAddress: null,
        webhookLastKind: null,
      };
    },
    async updateNickname(nickname) {
      if (stored) stored.nickname = nickname;
    },
    async updateNodeUrl(nodeUrl) {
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
    async setTrustMode(mode) {
      if (stored) stored.trustMode = mode;
    },
    async getCurrentCa() {
      return currentCa;
    },
    async addCurrentCa(data) {
      currentCa = { id: 'ca-1', role: 'current' as const, ...data, createdAt: new Date() };
    },
    async getNextCa() {
      return nextCa;
    },
    async addNextCa(data) {
      nextCa = { id: 'ca-2', role: 'next' as const, ...data, createdAt: new Date() };
    },
    async deleteNextCa() {
      nextCa = null;
    },
    async getPreviousCa() {
      return previousCa;
    },
    async switchToNextCa(overlap) {
      previousCa = {
        ...currentCa!,
        role: 'previous' as const,
        crossSignedPem: overlap.crossSignedPem,
        overlapEndsAt: overlap.endsAt,
      };
      currentCa = { ...nextCa!, role: 'current' as const };
      nextCa = null;
    },
    async setOverlap(overlap) {
      if (previousCa)
        previousCa = {
          ...previousCa,
          crossSignedPem: overlap.crossSignedPem,
          overlapEndsAt: overlap.endsAt,
          overlapRemindedAt: null,
        };
    },
    async setOverlapReminded(at) {
      if (previousCa) previousCa = { ...previousCa, overlapRemindedAt: at };
    },
    async deletePreviousCa() {
      previousCa = null;
    },
    async setDuckdnsConfig() {},
    async clearDuckdnsConfig() {},
    async recordDuckdnsCheck() {},
    async recordDuckdnsAdminCheck() {},
    async recordConnectivityCheck() {},
    async setWebhookConfig() {},
    async clearWebhookConfig() {},
    async recordWebhookFire() {},
    async setLetsEncryptCert() {},
    async clearLetsEncryptCert() {},
    async recordLetsEncryptError() {},
    async setLetsEncryptWildcardCert() {},
    async recordLetsEncryptWildcardError() {},
  };
}

beforeAll(async () => {
  upstream = Fastify();
  // Counts every call that reaches the app, so a test can show that a refused call never did.
  upstream.addHook('onRequest', async () => {
    upstreamCalls += 1;
  });
  upstream.get('/', async () => ({ message: 'Hello from Guestbook' }));
  upstreamUrl = await upstream.listen({ port: 0 });
  sharedStaticDir = await mkdtemp(join(tmpdir(), 'gateway-static-'));
});

afterAll(async () => {
  await upstream.close();
  await rm(sharedStaticDir, { recursive: true });
});

test('GET /guestbook without auth returns 302 to /', async () => {
  const app = buildAdminApp({
    staticDir: sharedStaticDir,
    jwtSecret: JWT_SECRET,
    authDb: createMockDb(),
    identityService: createIdentityService({ db: createMockIdentityDb(), encryptionSecret: JWT_SECRET }),
    trustStoreDb: createMockTrustStoreDb(),
    trustedDevicesDb: createMockTrustedDevicesDb(),
    enrollCodesDb: createMockEnrollCodesDb(),
    servicesDb: createMockServicesDb(),
    serviceMap: { guestbook: upstreamUrl },
  });

  const response = await app.inject({
    method: 'GET',
    url: '/guestbook',
  });

  await app.close();

  expect(response.statusCode).toBe(302);
  expect(response.headers.location).toBe('/');
});

test('GET /guestbook with valid session proxies to guestbook service', async () => {
  const app = buildAdminApp({
    staticDir: sharedStaticDir,
    jwtSecret: JWT_SECRET,
    authDb: createMockDb(),
    identityService: createIdentityService({ db: createMockIdentityDb(), encryptionSecret: JWT_SECRET }),
    trustStoreDb: createMockTrustStoreDb(),
    trustedDevicesDb: createMockTrustedDevicesDb(),
    enrollCodesDb: createMockEnrollCodesDb(),
    servicesDb: createMockServicesDb(),
    serviceMap: { guestbook: upstreamUrl },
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

test('GET /admin/ serves static index.html without auth', async () => {
  const staticDir = await mkdtemp(join(tmpdir(), 'gateway-static-'));
  await writeFile(join(staticDir, 'index.html'), '<h1>IDK-Net</h1>');

  const app = buildAdminApp({
    staticDir,
    jwtSecret: JWT_SECRET,
    authDb: createMockDb(),
    identityService: createIdentityService({ db: createMockIdentityDb(), encryptionSecret: JWT_SECRET }),
    trustStoreDb: createMockTrustStoreDb(),
    trustedDevicesDb: createMockTrustedDevicesDb(),
    enrollCodesDb: createMockEnrollCodesDb(),
    servicesDb: createMockServicesDb(),
    serviceMap: { guestbook: upstreamUrl },
  });

  const response = await app.inject({
    method: 'GET',
    url: '/admin/',
  });

  await app.close();
  await rm(staticDir, { recursive: true });

  expect(response.statusCode).toBe(200);
  expect(response.body).toContain('IDK-Net');
});

test('GET /admin/settings serves index.html (SPA fallback)', async () => {
  const staticDir = await mkdtemp(join(tmpdir(), 'gateway-static-'));
  await writeFile(join(staticDir, 'index.html'), '<h1>IDK-Net</h1>');

  const app = buildAdminApp({
    staticDir,
    jwtSecret: JWT_SECRET,
    authDb: createMockDb(),
    identityService: createIdentityService({ db: createMockIdentityDb(), encryptionSecret: JWT_SECRET }),
    trustStoreDb: createMockTrustStoreDb(),
    trustedDevicesDb: createMockTrustedDevicesDb(),
    enrollCodesDb: createMockEnrollCodesDb(),
    servicesDb: createMockServicesDb(),
    serviceMap: { guestbook: upstreamUrl },
  });

  const response = await app.inject({
    method: 'GET',
    url: '/admin/settings',
  });

  await app.close();
  await rm(staticDir, { recursive: true });

  expect(response.statusCode).toBe(200);
  expect(response.body).toContain('IDK-Net');
});

test('GET / redirects to /admin/', async () => {
  const app = buildAdminApp({
    staticDir: sharedStaticDir,
    jwtSecret: JWT_SECRET,
    authDb: createMockDb(),
    identityService: createIdentityService({ db: createMockIdentityDb(), encryptionSecret: JWT_SECRET }),
    trustStoreDb: createMockTrustStoreDb(),
    trustedDevicesDb: createMockTrustedDevicesDb(),
    enrollCodesDb: createMockEnrollCodesDb(),
    servicesDb: createMockServicesDb(),
    serviceMap: { guestbook: upstreamUrl },
  });

  const response = await app.inject({
    method: 'GET',
    url: '/',
  });

  await app.close();

  expect(response.statusCode).toBe(302);
  expect(response.headers.location).toBe('/admin/');
});

test('GET /admin, with no trailing slash, redirects to /admin/ and keeps the query', async () => {
  const app = buildAdminApp({
    staticDir: sharedStaticDir,
    jwtSecret: JWT_SECRET,
    authDb: createMockDb(),
    identityService: createIdentityService({ db: createMockIdentityDb(), encryptionSecret: JWT_SECRET }),
    trustStoreDb: createMockTrustStoreDb(),
    trustedDevicesDb: createMockTrustedDevicesDb(),
    enrollCodesDb: createMockEnrollCodesDb(),
    servicesDb: createMockServicesDb(),
    serviceMap: { guestbook: upstreamUrl },
  });

  const bare = await app.inject({ method: 'GET', url: '/admin' });
  const withQuery = await app.inject({ method: 'GET', url: '/admin?from=bookmark' });

  await app.close();

  expect(bare.statusCode).toBe(302);
  expect(bare.headers.location).toBe('/admin/');
  expect(withQuery.headers.location).toBe('/admin/?from=bookmark');
});

test('GET /auth/status is accessible without auth', async () => {
  const app = buildAdminApp({
    staticDir: sharedStaticDir,
    jwtSecret: JWT_SECRET,
    authDb: createMockDb(),
    identityService: createIdentityService({ db: createMockIdentityDb(), encryptionSecret: JWT_SECRET }),
    trustStoreDb: createMockTrustStoreDb(),
    trustedDevicesDb: createMockTrustedDevicesDb(),
    enrollCodesDb: createMockEnrollCodesDb(),
    servicesDb: createMockServicesDb(),
    serviceMap: { guestbook: upstreamUrl },
  });

  const response = await app.inject({
    method: 'GET',
    url: '/auth/status',
  });

  await app.close();

  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ setup: false, loggedIn: false, scope: null });
});

test('GET /identity with auth returns identity', async () => {
  const identityDb = createMockIdentityDb();
  const identityService = createIdentityService({ db: identityDb, encryptionSecret: JWT_SECRET });
  await identityService.ensureIdentity();

  const app = buildAdminApp({
    staticDir: sharedStaticDir,
    jwtSecret: JWT_SECRET,
    authDb: createMockDb(),
    identityService,
    trustStoreDb: createMockTrustStoreDb(),
    trustedDevicesDb: createMockTrustedDevicesDb(),
    enrollCodesDb: createMockEnrollCodesDb(),
    servicesDb: createMockServicesDb(),
    serviceMap: { guestbook: upstreamUrl },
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

test('buildApp accepts https option and serves requests', async () => {
  const { certPem, keyPem } = await generateSelfSignedCert({
    commonName: 'test-node',
    validityDays: 30,
  });

  const app = buildAdminApp({
    staticDir: sharedStaticDir,
    jwtSecret: JWT_SECRET,
    authDb: createMockDb(),
    identityService: createIdentityService({ db: createMockIdentityDb(), encryptionSecret: JWT_SECRET }),
    trustStoreDb: createMockTrustStoreDb(),
    trustedDevicesDb: createMockTrustedDevicesDb(),
    enrollCodesDb: createMockEnrollCodesDb(),
    servicesDb: createMockServicesDb(),
    serviceMap: { guestbook: upstreamUrl },
    https: { cert: certPem, key: keyPem },
  });

  expect(app).toBeTruthy();

  const response = await app.inject({
    method: 'GET',
    url: '/auth/status',
  });

  await app.close();

  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ setup: false, loggedIn: false, scope: null });
});

/**
 * Start the admin door over HTTPS, connect one TLS client with the given options, and close.
 * Resolves to the negotiated protocol, or to the error code when the handshake fails.
 *
 * @complexity O(1) plus one handshake
 */
async function connectToDoor(clientOptions: tls.ConnectionOptions): Promise<string | null | undefined> {
  const { certPem, keyPem } = await generateSelfSignedCert({ commonName: 'test-node', validityDays: 30 });
  const app = buildAdminApp({
    staticDir: sharedStaticDir,
    jwtSecret: JWT_SECRET,
    authDb: createMockDb(),
    identityService: createIdentityService({ db: createMockIdentityDb(), encryptionSecret: JWT_SECRET }),
    trustStoreDb: createMockTrustStoreDb(),
    trustedDevicesDb: createMockTrustedDevicesDb(),
    enrollCodesDb: createMockEnrollCodesDb(),
    servicesDb: createMockServicesDb(),
    serviceMap: { guestbook: upstreamUrl },
    https: { cert: certPem, key: keyPem },
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const { port } = app.server.address() as { port: number };

  try {
    return await new Promise((resolve) => {
      const socket = tls.connect({ port, host: '127.0.0.1', rejectUnauthorized: false, ...clientOptions }, () => {
        resolve(socket.getProtocol());
        socket.end();
      });
      socket.on('error', (err: NodeJS.ErrnoException) => resolve(err.code));
    });
  } finally {
    await app.close();
  }
}

// A client that offers only one group connects only if the door has it. These fail if
// the runtime or a TLS option stops offering the hybrid post-quantum key exchange.
test('the HTTPS doors accept the ML-KEM-768 hybrid that browsers use', async () => {
  expect(await connectToDoor({ ecdhCurve: 'X25519MLKEM768' })).toBe('TLSv1.3');
});

test('the HTTPS doors accept the ML-KEM-1024 hybrid that friends use', async () => {
  expect(await connectToDoor({ ecdhCurve: 'SecP384r1MLKEM1024' })).toBe('TLSv1.3');
});

test('the HTTPS doors refuse a caller that offers only classical key exchange', async () => {
  for (const ecdhCurve of ['X25519', 'P-256', 'P-384', 'X25519:P-256:P-384']) {
    expect(await connectToDoor({ ecdhCurve }), ecdhCurve).not.toBe('TLSv1.3');
  }
});

test('the HTTPS doors refuse TLS 1.2', async () => {
  expect(await connectToDoor({ maxVersion: 'TLSv1.2' })).not.toBe('TLSv1.2');
});

test('the admin door answers the CA test with no password session, and checks the device signature itself', async () => {
  const app = buildAdminApp({
    staticDir: sharedStaticDir,
    jwtSecret: JWT_SECRET,
    authDb: createMockDb(),
    identityService: createIdentityService({ db: createMockIdentityDb(), encryptionSecret: JWT_SECRET }),
    trustStoreDb: createMockTrustStoreDb(),
    trustedDevicesDb: createMockTrustedDevicesDb(),
    enrollCodesDb: createMockEnrollCodesDb(),
    servicesDb: createMockServicesDb(),
    serviceMap: { guestbook: upstreamUrl },
  });

  const response = await app.inject({ method: 'POST', url: '/device-rpc/ca-check' });
  await app.close();

  expect(response.statusCode).toBe(401);
  expect(response.json()).toEqual({ error: 'missing device signature headers' });
});

test('GET /identity/ca-cert returns 404 before a personal CA is generated', async () => {
  const app = buildAdminApp({
    staticDir: sharedStaticDir,
    jwtSecret: JWT_SECRET,
    authDb: createMockDb(),
    identityService: createIdentityService({ db: createMockIdentityDb(), encryptionSecret: JWT_SECRET }),
    trustStoreDb: createMockTrustStoreDb(),
    trustedDevicesDb: createMockTrustedDevicesDb(),
    enrollCodesDb: createMockEnrollCodesDb(),
    servicesDb: createMockServicesDb(),
    serviceMap: { guestbook: upstreamUrl },
  });

  const response = await app.inject({ method: 'GET', url: '/identity/ca-cert' });
  await app.close();
  expect(response.statusCode).toBe(404);
});

test('GET /identity/ca-cert serves the CA cert as a download (open, no auth) once generated', async () => {
  const identityService = createIdentityService({ db: createMockIdentityDb(), encryptionSecret: JWT_SECRET });
  await identityService.ensureIdentity();
  await identityService.ensureCustomCa();

  const app = buildAdminApp({
    staticDir: sharedStaticDir,
    jwtSecret: JWT_SECRET,
    authDb: createMockDb(),
    identityService,
    trustStoreDb: createMockTrustStoreDb(),
    trustedDevicesDb: createMockTrustedDevicesDb(),
    enrollCodesDb: createMockEnrollCodesDb(),
    servicesDb: createMockServicesDb(),
    serviceMap: { guestbook: upstreamUrl },
  });

  const response = await app.inject({ method: 'GET', url: '/identity/ca-cert' });
  await app.close();

  expect(response.statusCode).toBe(200);
  expect(response.headers['content-disposition']).toMatch(/filename="idk-net-[0-9a-f]{8}-[a-z0-9-]+-ca\.crt"/);
  expect(response.body).toContain('BEGIN CERTIFICATE');
});

test('GET /peers with auth returns empty list', async () => {
  const app = buildAdminApp({
    staticDir: sharedStaticDir,
    jwtSecret: JWT_SECRET,
    authDb: createMockDb(),
    identityService: createIdentityService({ db: createMockIdentityDb(), encryptionSecret: JWT_SECRET }),
    trustStoreDb: createMockTrustStoreDb(),
    trustedDevicesDb: createMockTrustedDevicesDb(),
    enrollCodesDb: createMockEnrollCodesDb(),
    servicesDb: createMockServicesDb(),
    serviceMap: { guestbook: upstreamUrl },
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

test('the admin door refuses a trusted device session on every admin route', async () => {
  const app = buildAdminApp({
    staticDir: sharedStaticDir,
    jwtSecret: JWT_SECRET,
    authDb: createMockDb(),
    identityService: createIdentityService({ db: createMockIdentityDb(), encryptionSecret: JWT_SECRET }),
    trustStoreDb: createMockTrustStoreDb(),
    trustedDevicesDb: createMockTrustedDevicesDb(),
    enrollCodesDb: createMockEnrollCodesDb(),
    servicesDb: createMockServicesDb(),
    serviceMap: { guestbook: upstreamUrl },
  });

  await app.ready();
  const device = app.jwt.sign({ username: 'owner', scope: 'device', deviceId: 'dev-1' });
  const asDevice = (method: 'GET' | 'PUT', url: string, payload?: object) =>
    app.inject({ method, url, payload, cookies: { idk_session: device } });

  const peers = await asDevice('GET', '/peers');
  const services = await asDevice('GET', '/services');
  const overlap = await asDevice('GET', '/identity/ca/overlap/status');
  const password = await asDevice('PUT', '/auth/password', { password: 'a-new-password' });
  const devices = await asDevice('GET', '/identity/devices');

  await app.close();

  expect([peers, services, overlap, password, devices].map((r) => r.statusCode)).toEqual([401, 401, 401, 401, 401]);
});

function peerAppOptions() {
  return {
    identityService: createIdentityService({ db: createMockIdentityDb(), encryptionSecret: JWT_SECRET }),
    trustStoreDb: createMockTrustStoreDb(),
    trustedDevicesDb: createMockTrustedDevicesDb(),
    servicesDb: createMockServicesDb(),
    ownHashDomain: 'abcd1234',
    serviceMap: {},
    inboundLimits: inboundCallLimits(),
    jwtSecret: JWT_SECRET,
  };
}

function peerApp() {
  return buildPeerApp({ ...peerAppOptions(), logger: false });
}

test("the friends' door ends a request that is not whole in time, so a slow caller can not hold it open", async () => {
  const app = peerApp();
  await app.ready();

  // Fastify sets 0 (no limit) unless it is told otherwise.
  expect(app.server.requestTimeout).toBe(PEER_REQUEST_TIMEOUT_MS);
  await app.close();
});

test("the friends' door closes a quiet connection, so a caller that stops reading loses its place", async () => {
  const app = peerApp();
  await app.ready();

  expect(app.server.timeout).toBe(PEER_CONNECTION_TIMEOUT_MS);
  await app.close();
});

test("the friends' door logs at info, so each friend's call has a line", async () => {
  const app = buildPeerApp(peerAppOptions());
  await app.ready();

  expect(app.log.level).toBe('info');
  await app.close();
});

/** A friends' door at info whose log lines the test can read. */
function loggedPeerApp() {
  const lines: Record<string, unknown>[] = [];
  const stream = { write: (line: string) => lines.push(JSON.parse(line)) };
  const app = buildPeerApp({ ...peerAppOptions(), logger: { level: 'info', stream } });
  return { app, lines };
}

test("the friends' door writes a call line for a friend's call, and no Fastify request lines", async () => {
  const { app, lines } = loggedPeerApp();
  await app.ready();

  const response = await app.inject({
    method: 'GET',
    url: '/users/alice?token=secret',
    headers: { host: 'social.abcd1234.idknet' },
  });
  await app.close();

  expect(response.statusCode).toBe(401);
  expect(lines.map((line) => line.msg)).toEqual(['inbound router: call']);
  expect(lines[0]).toMatchObject({ level: 30, inbound: { refused: 'unsigned', path: '/users/alice' } });
  expect(lines[0].reqId).toBeDefined();
  expect(JSON.stringify(lines)).not.toContain('secret');
});

test("a route that throws on the friends' door answers 500, and logs one error line with no query", async () => {
  const { app, lines } = loggedPeerApp();
  app.get('/boom', async () => {
    throw new Error('the database broke');
  });
  await app.ready();

  const response = await app.inject({ method: 'GET', url: '/boom?token=secret' });
  await app.close();

  expect(response.statusCode).toBe(500);
  expect(response.body).not.toContain('the database broke');

  const errors = lines.filter((line) => line.level === 50);
  expect(errors).toHaveLength(1);
  expect(errors[0]).toMatchObject({ err: { message: 'the database broke' } });
  expect(JSON.stringify(lines)).not.toContain('secret');
});

test("a client error on the friends' door keeps Fastify's status and message, and logs no line at info", async () => {
  const { app, lines } = loggedPeerApp();
  app.post('/form', { schema: { body: { type: 'object', required: ['name'] } } }, async () => ({ ok: true }));
  await app.ready();

  const response = await app.inject({ method: 'POST', url: '/form', payload: {} });
  await app.close();

  expect(response.statusCode).toBe(400);
  expect(response.json().message).toContain('name');
  expect(lines).toEqual([]);
});

test("the friends' door path proxy serves your own session, such as the road screen's Open link", async () => {
  const app = buildPeerApp({ ...peerAppOptions(), logger: false, serviceMap: { guestbook: upstreamUrl } });
  await app.ready();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({ method: 'GET', url: '/guestbook', cookies: { idk_session: token } });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ message: 'Hello from Guestbook' });
});

type DoorKind = 'friends' | 'admin';

function doorWithGuestbook(door: DoorKind) {
  if (door === 'friends')
    return buildPeerApp({ ...peerAppOptions(), logger: false, serviceMap: { guestbook: upstreamUrl } });

  return buildAdminApp({
    staticDir: sharedStaticDir,
    jwtSecret: JWT_SECRET,
    authDb: createMockDb(),
    identityService: createIdentityService({ db: createMockIdentityDb(), encryptionSecret: JWT_SECRET }),
    trustStoreDb: createMockTrustStoreDb(),
    trustedDevicesDb: createMockTrustedDevicesDb(),
    enrollCodesDb: createMockEnrollCodesDb(),
    servicesDb: createMockServicesDb(),
    serviceMap: { guestbook: upstreamUrl },
  });
}

test.each<{ door: DoorKind; headers: Record<string, string>; session: boolean; url: string }>([
  {
    door: 'friends',
    headers: { 'x-idk-signature': 'sig', 'x-idk-publickey': 'ed25519:key' },
    session: false,
    url: '/guestbook',
  },
  { door: 'friends', headers: { 'x-idk-publickey': 'ed25519:key' }, session: true, url: '/guestbook' },
  { door: 'friends', headers: { 'x-idk-signature': '' }, session: true, url: '/guestbook/entries' },
  {
    door: 'admin',
    headers: { 'x-idk-signature': 'sig', 'x-idk-publickey': 'ed25519:key' },
    session: false,
    url: '/guestbook/entries',
  },
])(
  "the $door door path proxy refuses a call with a friend's signature header (session: $session, $url), and the app never sees it",
  async ({ door, headers, session, url }) => {
    const app = doorWithGuestbook(door);
    await app.ready();
    const before = upstreamCalls;
    const cookies = session ? { idk_session: app.jwt.sign({ username: 'owner' }) } : undefined;

    const response = await app.inject({ method: 'GET', url, headers, cookies });

    await app.close();
    expect(response.statusCode).toBe(403);
    expect(response.json().reason).toContain('<service>.<hash>.idknet');
    expect(upstreamCalls).toBe(before);
  },
);

// A `host` app called social, with the public name it got in the easy mode, or none.
function doorWithPublicAppName(door: DoorKind, publicHost: string | null) {
  const servicesDb = createMockServicesDb([
    {
      id: 'social',
      name: 'social',
      tier: 'managed',
      // The owner route can not call a bracketed IPv6 host; the shared app may listen on [::1].
      upstreamUrl: upstreamUrl.replace('[::1]', 'localhost'),
      exposure: 'host',
      egress: 'none',
      app: 'gotosocial',
      partOf: null,
      publicHost,
      friendRefusedPaths: null,
      enabled: true,
      createdAt: new Date(),
    },
  ]);

  if (door === 'friends')
    return buildPeerApp({ ...peerAppOptions(), logger: false, servicesDb, serviceMap: { guestbook: upstreamUrl } });

  return buildAdminApp({
    staticDir: sharedStaticDir,
    jwtSecret: JWT_SECRET,
    authDb: createMockDb(),
    identityService: createIdentityService({ db: createMockIdentityDb(), encryptionSecret: JWT_SECRET }),
    trustStoreDb: createMockTrustStoreDb(),
    trustedDevicesDb: createMockTrustedDevicesDb(),
    enrollCodesDb: createMockEnrollCodesDb(),
    servicesDb,
    serviceMap: {},
    ownHashDomain: 'abcd1234',
  });
}

/** One GET with a chosen Host. fetch sets its own Host, so this uses http.get. */
function getWithHost(
  port: number,
  host: string,
  path = '/',
  cookie?: string,
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port, path, headers: { host, ...(cookie ? { cookie } : {}) } }, (res) => {
        let text = '';
        res.on('data', (chunk) => (text += chunk));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text }));
      })
      .on('error', reject);
  });
}

test.each<{ door: DoorKind; stored: string | null; reaches: boolean }>([
  { door: 'admin', stored: 'social.alice.duckdns.org', reaches: true },
  { door: 'admin', stored: null, reaches: false },
  { door: 'friends', stored: 'social.alice.duckdns.org', reaches: false },
])(
  "the $door door: an app's public name (stored: $stored) reaches the app: $reaches",
  async ({ door, stored, reaches }) => {
    const app = doorWithPublicAppName(door, stored);
    await app.listen({ port: 0, host: '127.0.0.1' });
    const before = upstreamCalls;

    try {
      const { port } = app.server.address() as { port: number };
      const { body } = await getWithHost(port, 'social.alice.duckdns.org');

      if (reaches) expect(JSON.parse(body)).toEqual({ message: 'Hello from Guestbook' });
      else expect(body).not.toContain('Hello from Guestbook');
    } finally {
      await app.close();
    }

    expect(upstreamCalls - before).toBe(reaches ? 1 : 0);
  },
);

test("the friends' door path proxy refuses an app's public name, as it refuses .idknet names", async () => {
  const app = doorWithPublicAppName('friends', 'social.alice.duckdns.org');
  await app.listen({ port: 0, host: '127.0.0.1' });
  const before = upstreamCalls;
  const cookie = `idk_session=${app.jwt.sign({ username: 'owner' })}`;

  try {
    const { port } = app.server.address() as { port: number };

    expect((await getWithHost(port, 'social.alice.duckdns.org', '/guestbook', cookie)).status).toBe(404);
    // The Duck DNS name itself, as the road screen uses it, still works.
    expect((await getWithHost(port, 'alice.duckdns.org', '/guestbook', cookie)).status).toBe(200);
  } finally {
    await app.close();
  }

  expect(upstreamCalls - before).toBe(1);
});

function tunnelAdminApp(caller: () => { onTunnel: boolean; device: { id: string } | null }) {
  return buildAdminApp({
    staticDir: sharedStaticDir,
    jwtSecret: JWT_SECRET,
    authDb: createMockDb(),
    identityService: createIdentityService({ db: createMockIdentityDb(), encryptionSecret: JWT_SECRET }),
    trustStoreDb: createMockTrustStoreDb(),
    trustedDevicesDb: createMockTrustedDevicesDb(),
    enrollCodesDb: createMockEnrollCodesDb(),
    servicesDb: createMockServicesDb(),
    serviceMap: { guestbook: upstreamUrl },
    identifyTunnelDevice: async () => caller(),
  });
}

const ON_PIXEL = { onTunnel: true, device: { id: 'dev-1' } };
const OFF_TUNNEL = { onTunnel: false, device: null };

async function signIn(app: FastifyInstance) {
  await app.inject({ method: 'POST', url: '/auth/setup', payload: { password: 'my-password' } });
  return app.inject({ method: 'POST', url: '/auth/login', payload: { password: 'my-password' } });
}

test('a password sign-in through the tunnel works only through that device, and a revoke ends it', async () => {
  let caller: { onTunnel: boolean; device: { id: string } | null } = ON_PIXEL;
  const app = tunnelAdminApp(() => caller);
  const login = await signIn(app);
  const cookie = login.cookies.find((c) => c.name === 'idk_session')!.value;
  const peers = () => app.inject({ method: 'GET', url: '/peers', cookies: { idk_session: cookie } });
  const status = async () =>
    (await app.inject({ method: 'GET', url: '/auth/status', cookies: { idk_session: cookie } })).json();

  // Through the Pixel's tunnel, the session works, also for a service.
  expect((await peers()).statusCode).toBe(200);
  expect((await app.inject({ method: 'GET', url: '/guestbook/', cookies: { idk_session: cookie } })).statusCode).toBe(
    200,
  );

  // Through another device's tunnel, it does not.
  caller = { onTunnel: true, device: { id: 'dev-2' } };
  expect((await peers()).statusCode).toBe(401);

  // After a revoke, the address names no device.
  caller = { onTunnel: true, device: null };
  expect((await peers()).statusCode).toBe(401);

  // Off the tunnel, on the home network, it does not work, and the status says signed out.
  caller = OFF_TUNNEL;
  expect((await peers()).statusCode).toBe(401);
  expect(await status()).toMatchObject({ loggedIn: false });

  await app.close();

  // The friends' door names no tunnel device, so the cookie does not work there either.
  const peerApp = buildPeerApp({ ...peerAppOptions(), logger: false, serviceMap: { guestbook: upstreamUrl } });
  await peerApp.ready();
  const onFriendsDoor = await peerApp.inject({ method: 'GET', url: '/guestbook', cookies: { idk_session: cookie } });
  await peerApp.close();
  expect(onFriendsDoor.statusCode).toBe(302);
});

test('a sign-in on the home network is not tied to a device, and works on the tunnel too', async () => {
  let caller: { onTunnel: boolean; device: { id: string } | null } = OFF_TUNNEL;
  const app = tunnelAdminApp(() => caller);
  const login = await signIn(app);
  const cookie = login.cookies.find((c) => c.name === 'idk_session')!.value;

  caller = ON_PIXEL;
  const peers = await app.inject({ method: 'GET', url: '/peers', cookies: { idk_session: cookie } });
  await app.close();

  expect(peers.statusCode).toBe(200);
});

test('a sign-in through the tunnel from an address with no active device is refused', async () => {
  const app = tunnelAdminApp(() => ({ onTunnel: true, device: null }));
  const login = await signIn(app);
  await app.close();

  expect(login.statusCode).toBe(403);
  expect(login.cookies.find((c) => c.name === 'idk_session')).toBeUndefined();
});
