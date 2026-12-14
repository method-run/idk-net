import { test, expect, beforeEach } from 'vitest';
import Fastify from 'fastify';
import http from 'node:http';
import https from 'node:https';
import { registerOutboundProxy, _test } from './outbound.js';
import type { IdentityService } from '../identity/service.js';
import { createMockTrustStoreDb } from '../db/test-helpers.js';
import { generateSelfSignedCert, computeCertFingerprint } from '../crypto/tls-cert.js';
import { DOOR_TLS_OPTIONS } from '../tls/policy.js';

let mockDb: ReturnType<typeof createMockTrustStoreDb>;
let mockIdentityService: IdentityService;

beforeEach(() => {
  mockDb = createMockTrustStoreDb();
  mockIdentityService = {
    async ensureIdentity() {},
    async ensureCustomCa() {},
    async ensureServingCert() {
      return false;
    },
    async getCustomCaCert() {
      return null;
    },
    async prepareNextCa() {
      throw new Error('not used');
    },
    async getNextCaInfo() {
      return null;
    },
    async getNextCaCert() {
      return null;
    },
    async cancelNextCa() {},
    async switchToNextCa() {
      throw new Error('not used');
    },
    async getCaOverlap() {
      return null;
    },
    async extendCaOverlap() {
      throw new Error('not used');
    },
    async endCaOverlap() {},
    async markCaOverlapReminded() {},
    async getCaInfo() {
      return null;
    },
    async getTrustMode() {
      return 'private' as const;
    },
    async setTrustMode() {},
    async getIdentity() {
      return {
        nickname: 'my-node',
        publicKey: 'ed25519:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=',
        nodeUrl: null,
        contactCard: {
          version: 2 as const,
          nickname: 'my-node',
          public_key: 'ed25519:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=',
          hash_domain: '00000000',
          endpoints: ['http://localhost:8080'],
        },
      };
    },
    async getTlsCert() {
      return null;
    },
    async getDuckdnsConfig() {
      return null;
    },
    async getDuckdnsStatus() {
      return null;
    },
    async setDuckdnsConfig() {},
    async clearDuckdnsConfig() {},
    async recordDuckdnsCheck() {},
    async recordDuckdnsAdminCheck() {},
    async getConnectivityState() {
      return null;
    },
    async recordConnectivityCheck() {},
    async getWebhookState() {
      return { url: null, lastFiredAt: null, lastError: null, lastAddress: null, lastKind: null };
    },
    async setWebhookUrl() {},
    async clearWebhookConfig() {},
    async recordWebhookFire() {},
    async testWebhook() {
      return { ok: true };
    },
    async getLetsEncryptCert() {
      return null;
    },
    async getLetsEncryptStatus() {
      return { hasCert: false, names: [], notAfter: null, lastAttemptAt: null, lastError: null };
    },
    async saveLetsEncryptCert() {},
    async clearLetsEncryptCert() {},
    async recordLetsEncryptError() {},
    async updateNickname() {},
    async updateNodeUrl() {},
    async signRequest() {
      return { 'X-IDK-Signature': 'mock-sig', 'X-IDK-PublicKey': 'mock-key' };
    },
  };
});

async function buildTestApp(ownHashDomain: string) {
  const app = Fastify();
  await app.register(registerOutboundProxy, {
    trustStoreDb: mockDb,
    identityService: mockIdentityService,
    ownHashDomain,
  });
  await app.ready();
  return app;
}

interface CapturedRequest {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: string;
  /** The name the caller asked for (TLS SNI), on the HTTPS server only. */
  servername?: string | false | null;
}

/**
 * Create a minimal HTTP server that captures request details and responds with JSON.
 * Returns the server, port, and captured request info after the first request.
 *
 * @complexity O(1)
 */
function createCaptureServer(): Promise<{
  server: http.Server;
  port: number;
  getCapture: () => CapturedRequest | null;
  waitForRequest: () => Promise<CapturedRequest>;
}> {
  return new Promise((resolve) => {
    let captured: CapturedRequest | null = null;
    let resolveRequest: ((val: CapturedRequest) => void) | null = null;
    const requestPromise = new Promise<CapturedRequest>((res) => {
      resolveRequest = res;
    });

    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        captured = {
          method: req.method ?? 'GET',
          url: req.url ?? '/',
          headers: req.headers,
          body: Buffer.concat(chunks).toString('utf-8'),
        };

        if (resolveRequest) resolveRequest(captured);

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      });
    });

    server.listen(0, () => {
      const port = (server.address() as any).port;
      resolve({
        server,
        port,
        getCapture: () => captured,
        waitForRequest: () => requestPromise,
      });
    });
  });
}

/**
 * Like createCaptureServer, but serves HTTPS with a caller-supplied cert.
 * Lets the outbound proxy exercise TLS fingerprint pinning end-to-end.
 *
 * @complexity O(1)
 */
function createHttpsCaptureServer(
  certPem: string,
  keyPem: string,
): Promise<{
  server: https.Server;
  port: number;
  getCapture: () => CapturedRequest | null;
  waitForRequest: () => Promise<CapturedRequest>;
}> {
  return new Promise((resolve) => {
    let captured: CapturedRequest | null = null;
    let resolveRequest: ((val: CapturedRequest) => void) | null = null;
    const requestPromise = new Promise<CapturedRequest>((res) => {
      resolveRequest = res;
    });

    const server = https.createServer({ ...DOOR_TLS_OPTIONS, cert: certPem, key: keyPem }, (req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        captured = {
          method: req.method ?? 'GET',
          url: req.url ?? '/',
          headers: req.headers,
          body: Buffer.concat(chunks).toString('utf-8'),
          servername: (req.socket as import('node:tls').TLSSocket).servername,
        };

        if (resolveRequest) resolveRequest(captured);

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      });
    });

    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as { port: number }).port;
      resolve({
        server,
        port,
        getCapture: () => captured,
        waitForRequest: () => requestPromise,
      });
    });
  });
}

test('proxies request to peer endpoint for *.idknet host', async () => {
  const { server, port, waitForRequest } = await createCaptureServer();

  await mockDb.addPeer({
    nickname: 'bob',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: [`http://localhost:${port}`],
    status: 'trusted',
  });

  const app = await buildTestApp('99999999');

  const response = await app.inject({
    method: 'GET',
    url: '/some/path',
    headers: { host: 'abcd1234.idknet' },
  });

  const captured = await waitForRequest();
  await app.close();
  server.close();

  expect(response.statusCode).toBe(200);
  expect(captured.url).toBe('/some/path');
});

test('adds idk-net signing headers when proxying', async () => {
  const { server, port, waitForRequest } = await createCaptureServer();

  await mockDb.addPeer({
    nickname: 'bob',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: [`http://localhost:${port}`],
    status: 'trusted',
  });

  const app = await buildTestApp('99999999');

  await app.inject({
    method: 'GET',
    url: '/test',
    headers: { host: 'abcd1234.idknet' },
  });

  const captured = await waitForRequest();
  await app.close();
  server.close();

  expect(captured.headers['x-idk-signature']).toBe('mock-sig');
  expect(captured.headers['x-idk-publickey']).toBe('mock-key');
});

test('preserves original Host header when proxying', async () => {
  const { server, port, waitForRequest } = await createCaptureServer();

  await mockDb.addPeer({
    nickname: 'bob',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: [`http://localhost:${port}`],
    status: 'trusted',
  });

  const app = await buildTestApp('99999999');

  await app.inject({
    method: 'GET',
    url: '/test',
    headers: { host: 'abcd1234.idknet' },
  });

  const captured = await waitForRequest();
  await app.close();
  server.close();

  expect(captured.headers.host).toBe('abcd1234.idknet');
});

test('returns 502 when peer has no endpoints', async () => {
  await mockDb.addPeer({
    nickname: 'bob',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: [],
    status: 'trusted',
  });

  const app = await buildTestApp('99999999');

  const response = await app.inject({
    method: 'GET',
    url: '/test',
    headers: { host: 'abcd1234.idknet' },
  });

  await app.close();
  expect(response.statusCode).toBe(502);
});

test('returns 502 when peer not found', async () => {
  const app = await buildTestApp('99999999');

  const response = await app.inject({
    method: 'GET',
    url: '/test',
    headers: { host: 'deadbeef.idknet' },
  });

  await app.close();
  expect(response.statusCode).toBe(502);
});

test('does not proxy non-.idknet hosts', async () => {
  const app = await buildTestApp('99999999');

  const response = await app.inject({
    method: 'GET',
    url: '/test',
    headers: { host: 'example.com' },
  });

  await app.close();
  expect(response.statusCode).toBe(404);
});

test('does not proxy own hash domain', async () => {
  const app = await buildTestApp('abcd1234');

  const response = await app.inject({
    method: 'GET',
    url: '/test',
    headers: { host: 'abcd1234.idknet' },
  });

  await app.close();
  expect(response.statusCode).toBe(404);
});

test('outbound proxy uses HTTPS with pinned fingerprint when peer has matching cert', async () => {
  const cert = await generateSelfSignedCert({ commonName: 'peer-pin-test', validityDays: 30 });
  const { server, port, waitForRequest } = await createHttpsCaptureServer(cert.certPem, cert.keyPem);

  await mockDb.addPeer({
    nickname: 'bob',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: [`https://localhost:${port}`],
    tlsFingerprint: computeCertFingerprint(cert.certPem),
    status: 'trusted',
  });

  const app = await buildTestApp('99999999');

  const response = await app.inject({
    method: 'GET',
    url: '/some/path',
    headers: { host: 'abcd1234.idknet' },
  });

  const captured = await waitForRequest();
  await app.close();
  server.close();

  expect(response.statusCode).toBe(200);
  expect(captured.url).toBe('/some/path');
  // The friend's node is asked for by its .idknet name, at its usual address.
  expect(captured.servername).toBe('abcd1234.idknet');
});

test('outbound proxy returns 502 when peer TLS fingerprint does not match', async () => {
  const certA = await generateSelfSignedCert({ commonName: 'cert-a', validityDays: 30 });
  const certB = await generateSelfSignedCert({ commonName: 'cert-b', validityDays: 30 });
  const { server, port } = await createHttpsCaptureServer(certA.certPem, certA.keyPem);

  await mockDb.addPeer({
    nickname: 'bob',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: [`https://localhost:${port}`],
    tlsFingerprint: computeCertFingerprint(certB.certPem),
    status: 'trusted',
  });

  const app = await buildTestApp('99999999');

  const response = await app.inject({
    method: 'GET',
    url: '/test',
    headers: { host: 'abcd1234.idknet' },
  });

  await app.close();
  server.close();

  expect(response.statusCode).toBe(502);
});

test('outbound proxy preserves binary response bodies byte-for-byte', async () => {
  // Bytes that are NOT valid UTF-8 (PNG magic + lone continuation/lead bytes).
  // A utf-8 decode+re-encode round-trip would collapse each to U+FFFD, changing
  // the bytes and length — this asserts the proxy forwards raw bytes instead.
  const binary = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0xfe, 0x00, 0x01, 0x80, 0xc0]);

  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
    res.end(binary);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as { port: number }).port;

  await mockDb.addPeer({
    nickname: 'bob',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: [`http://localhost:${port}`],
    status: 'trusted',
  });

  const app = await buildTestApp('99999999');

  const response = await app.inject({
    method: 'GET',
    url: '/image.png',
    headers: { host: 'abcd1234.idknet' },
  });

  await app.close();
  server.close();

  expect(response.statusCode).toBe(200);
  expect(Buffer.from(response.rawPayload).equals(binary)).toBe(true);
});

test('outbound proxy falls back to plain HTTP for v2 peers without fingerprint', async () => {
  const { server, port, waitForRequest } = await createCaptureServer();

  await mockDb.addPeer({
    nickname: 'bob',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: [`http://localhost:${port}`],
    tlsFingerprint: null,
    status: 'trusted',
  });

  const app = await buildTestApp('99999999');

  const response = await app.inject({
    method: 'GET',
    url: '/some/path',
    headers: { host: 'abcd1234.idknet' },
  });

  const captured = await waitForRequest();
  await app.close();
  server.close();

  expect(response.statusCode).toBe(200);
  expect(captured.url).toBe('/some/path');
});

test('proxyToPeer gives up quickly on a peer that never connects', async () => {
  const { proxyToPeer } = _test;
  const started = Date.now();

  // 10.255.255.1 is not routed: the connect hangs, or the OS refuses it at once.
  await expect(
    proxyToPeer({
      targetUrl: new URL('http://10.255.255.1:9/'),
      method: 'GET',
      headers: {},
      body: null,
      connectTimeoutMs: 100,
      onPinFailure: () => {},
    }),
  ).rejects.toThrow(/did not connect|EHOSTUNREACH|ENETUNREACH|ECONNREFUSED/);

  expect(Date.now() - started).toBeLessThan(2_000);
});

test('proxyToPeer waits past the connect limit for a slow peer that did connect', async () => {
  const { proxyToPeer } = _test;
  const server = http.createServer((_req, res) => {
    setTimeout(() => res.end('late'), 300);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };

  try {
    const response = await proxyToPeer({
      targetUrl: new URL(`http://127.0.0.1:${port}/`),
      method: 'GET',
      headers: {},
      body: null,
      connectTimeoutMs: 100,
      onPinFailure: () => {},
    });

    expect(response.body.toString()).toBe('late');
  } finally {
    server.close();
  }
});
