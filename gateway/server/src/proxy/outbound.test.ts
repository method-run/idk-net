import { test, expect, beforeEach } from 'vitest';
import Fastify from 'fastify';
import http from 'node:http';
import https from 'node:https';
import { registerOutboundProxy, _test } from './outbound.js';
import type { IdentityService } from '../identity/service.js';
import { createMockTrustStoreDb } from '../db/test-helpers.js';
import { generateNodeCa } from '../tls/node-ca.js';
import { DOOR_TLS_OPTIONS } from '../tls/policy.js';

let mockDb: ReturnType<typeof createMockTrustStoreDb>;
let mockIdentityService: IdentityService;

beforeEach(() => {
  mockDb = createMockTrustStoreDb();
  mockIdentityService = {
    async ensureIdentity() {},
    async ensureCustomCa() {},
    async signFriendLeaf() {
      return null;
    },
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
          version: 4 as const,
          nickname: 'my-node',
          public_key: 'ed25519:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=',
          mldsa_public_key: 'mldsa87:mock',
          hash_domain: '00000000',
          endpoints: ['http://localhost:8080'],
          node_ca: 'node CA',
        },
        nodeCode: 'n'.repeat(64),
        codeText: `IDK4:${'n'.repeat(64)};http://localhost:8080;my-node`,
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
      return {
        hasCert: false,
        names: [],
        notAfter: null,
        lastAttemptAt: null,
        lastError: null,
        wildcard: { names: [], notAfter: null, lastAttemptAt: null, lastError: null },
      };
    },
    async saveLetsEncryptCert() {},
    async getLetsEncryptWildcardCert() {
      return null;
    },
    async saveLetsEncryptWildcardCert() {},
    async recordLetsEncryptWildcardError() {},
    async getPublicAppDomain() {
      return null;
    },
    async getEasyModeConfig() {
      return null;
    },
    async clearLetsEncryptCert() {},
    async recordLetsEncryptError() {},
    async updateNickname() {},
    async updateNodeUrl() {},
    async signRequest() {
      return { 'X-IDK-Signature': 'mock-sig', 'X-IDK-PublicKey': 'mock-key', 'X-IDK-Signature-PQ': 'mock-pq' };
    },
    async getSignedCard() {
      throw new Error('not used');
    },
    async getNodeTls() {
      return null;
    },
  };
});

const DOCKER_NETWORK = '10.10.0.0/24';

async function buildTestApp(ownHashDomain: string) {
  const app = Fastify();
  await app.register(registerOutboundProxy, {
    trustStoreDb: mockDb,
    identityService: mockIdentityService,
    ownHashDomain,
    allowedInternalCidrs: [DOCKER_NETWORK],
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

test('a caller can not set or override the node signatures, x-peer-*, cookies, or hop-by-hop headers', async () => {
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
    headers: {
      host: 'abcd1234.idknet',
      'x-idk-signature': 'forged-sig',
      'x-idk-publickey': 'forged-key',
      'x-idk-signature-pq': 'forged-pq',
      'x-peer-nickname': 'mallory',
      'x-forwarded-for': '203.0.113.9',
      cookie: 'idk_session=secret',
      connection: 'x-hop',
      'x-hop': 'one hop only',
      signature: 'keyId="k",signature="s"',
    },
  });

  const captured = await waitForRequest();
  await app.close();
  server.close();

  expect(captured.headers['x-idk-signature']).toBe('mock-sig');
  expect(captured.headers['x-idk-publickey']).toBe('mock-key');
  expect(captured.headers['x-idk-signature-pq']).toBe('mock-pq');
  expect(captured.headers['x-peer-nickname']).toBeUndefined();
  expect(captured.headers['x-forwarded-for']).toBeUndefined();
  expect(captured.headers.cookie).toBeUndefined();
  expect(captured.headers['x-hop']).toBeUndefined();
  expect(captured.headers.signature).toBe('keyId="k",signature="s"');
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

test('a container on the Docker network may call a friend through the relay', async () => {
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
    url: '/entries',
    headers: { host: 'guestbook.abcd1234.idknet' },
    remoteAddress: '10.10.0.5',
  });

  const captured = await waitForRequest();
  await app.close();
  server.close();

  expect(response.statusCode).toBe(200);
  expect(captured.url).toBe('/entries');
});

test('a caller from outside the node gets 403, and the relay signs nothing and calls no friend', async () => {
  const { server, port } = await createCaptureServer();
  let calls = 0;

  server.on('request', () => {
    calls += 1;
  });

  await mockDb.addPeer({
    nickname: 'bob',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: [`http://localhost:${port}`],
    status: 'trusted',
  });

  let signed = 0;
  const signRequest = mockIdentityService.signRequest.bind(mockIdentityService);

  mockIdentityService.signRequest = async (...args) => {
    signed += 1;
    return signRequest(...args);
  };

  const app = await buildTestApp('99999999');

  // The internet, and the Docker bridge gateway, where published-port traffic can appear.
  for (const remoteAddress of ['203.0.113.9', '10.10.0.1']) {
    const response = await app.inject({
      method: 'POST',
      url: '/entries',
      headers: { host: 'guestbook.abcd1234.idknet', 'content-type': 'application/json' },
      payload: '{"message":"not from you"}',
      remoteAddress,
    });

    expect(response.statusCode).toBe(403);
  }

  await app.close();
  server.close();
  expect(signed).toBe(0);
  expect(calls).toBe(0);
});

test('a caller from outside gets the same 403 for a stranger, so it can not learn who your friends are', async () => {
  const app = await buildTestApp('99999999');

  const response = await app.inject({
    method: 'GET',
    url: '/test',
    headers: { host: 'deadbeef.idknet' },
    remoteAddress: '203.0.113.9',
  });

  await app.close();
  expect(response.statusCode).toBe(403);
});

test('the relay never calls node.<friend hash>.idknet, the name kept for calls between nodes', async () => {
  await mockDb.addPeer({
    nickname: 'bob',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://localhost:1'],
    status: 'trusted',
  });

  const app = await buildTestApp('99999999');

  const response = await app.inject({
    method: 'GET',
    url: '/peer-rpc/card',
    headers: { host: 'node.abcd1234.idknet' },
    remoteAddress: '10.10.0.5',
  });

  await app.close();
  expect(response.statusCode).toBe(404);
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

test.each([
  ['blocked', 'This friend is blocked'],
  ['invited', 'This friend has not added you yet'],
])('answers 403 for a friend with status %s, so the app drops the call and does not retry', async (status, error) => {
  await mockDb.addPeer({
    nickname: 'bob',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://localhost:1'],
    status: status as 'blocked' | 'invited',
  });

  const app = await buildTestApp('99999999');

  const response = await app.inject({
    method: 'GET',
    url: '/test',
    headers: { host: 'abcd1234.idknet' },
  });

  await app.close();
  expect(response.statusCode).toBe(403);
  expect(response.json()).toEqual({ error });
  expect(response.headers['x-idk-refused']).toBe(status === 'blocked' ? 'blocked' : undefined);
});

test("a friend's node can not set x-idk-refused: only your own gateway says that you blocked a friend", async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(403, { 'Content-Type': 'application/json', 'x-idk-refused': 'blocked' });
    res.end('{}');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };

  await mockDb.addPeer({
    nickname: 'bob',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: [`http://127.0.0.1:${port}`],
    status: 'trusted',
  });

  const app = await buildTestApp('99999999');
  const response = await app.inject({ method: 'GET', url: '/test', headers: { host: 'abcd1234.idknet' } });

  await app.close();
  server.close();
  expect(response.statusCode).toBe(403);
  expect(response.headers['x-idk-refused']).toBeUndefined();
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

test("outbound proxy calls a friend over HTTPS, pinned to the friend's node CA", async () => {
  const node = generateNodeCa('node.abcd1234.idknet', 'bob');
  const { server, port, waitForRequest } = await createHttpsCaptureServer(node.leaf.certPem, node.leaf.keyPem);

  await mockDb.addPeer({
    nickname: 'bob',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: [`https://localhost:${port}`],
    nodeCaCertPem: node.ca.certPem,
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
  expect(captured.servername).toBe('node.abcd1234.idknet');
});

test("outbound proxy returns 502 when the door's leaf does not chain to the friend's node CA", async () => {
  const served = generateNodeCa('node.abcd1234.idknet', 'mallory');
  const pinned = generateNodeCa('node.abcd1234.idknet', 'bob');
  const { server, port } = await createHttpsCaptureServer(served.leaf.certPem, served.leaf.keyPem);

  await mockDb.addPeer({
    nickname: 'bob',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: [`https://localhost:${port}`],
    nodeCaCertPem: pinned.ca.certPem,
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

test('outbound proxy calls a friend at an http:// address with no pin', async () => {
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
    });

    expect(response.body.toString()).toBe('late');
  } finally {
    server.close();
  }
});
