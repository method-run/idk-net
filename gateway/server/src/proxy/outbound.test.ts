import { test, expect, beforeEach, afterEach, vi } from 'vitest';
import Fastify from 'fastify';
import { registerOutboundProxy } from './outbound.js';
import type { IdentityService } from '../identity/service.js';
import { createMockTrustStoreDb } from '../db/test-helpers.js';

let mockDb: ReturnType<typeof createMockTrustStoreDb>;
let mockIdentityService: IdentityService;

beforeEach(() => {
  mockDb = createMockTrustStoreDb();
  mockIdentityService = {
    async ensureIdentity() {},
    async getIdentity() {
      return {
        nickname: 'my-node',
        publicKey: 'ed25519:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=',
        contactCard: {
          version: 2 as const,
          nickname: 'my-node',
          public_key: 'ed25519:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=',
          hash_domain: '00000000',
          endpoints: ['http://localhost:8080'],
        },
      };
    },
    async updateNickname() {},
    async signRequest() {
      return { 'X-IDK-Signature': 'mock-sig', 'X-IDK-PublicKey': 'mock-key' };
    },
  };
});

afterEach(() => {
  vi.restoreAllMocks();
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

test('proxies request to peer endpoint for *.idknet host', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
    new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } }),
  );

  await mockDb.addPeer({
    nickname: 'bob',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://bob-real-endpoint:8080'],
    status: 'trusted',
  });

  const app = await buildTestApp('99999999');

  const response = await app.inject({
    method: 'GET',
    url: '/some/path',
    headers: { host: 'abcd1234.idknet' },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(globalThis.fetch).toHaveBeenCalledTimes(1);

  const [fetchUrl] = vi.mocked(globalThis.fetch).mock.calls[0];
  expect(fetchUrl).toBe('http://bob-real-endpoint:8080/some/path');
});

test('adds idk-net signing headers when proxying', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
    new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }),
  );

  await mockDb.addPeer({
    nickname: 'bob',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://bob:8080'],
    status: 'trusted',
  });

  const app = await buildTestApp('99999999');

  await app.inject({
    method: 'GET',
    url: '/test',
    headers: { host: 'abcd1234.idknet' },
  });

  await app.close();
  const [, fetchOpts] = vi.mocked(globalThis.fetch).mock.calls[0];
  const headers = (fetchOpts as RequestInit).headers as Record<string, string>;
  expect(headers['X-IDK-Signature']).toBe('mock-sig');
  expect(headers['X-IDK-PublicKey']).toBe('mock-key');
});

test('preserves original Host header when proxying', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
    new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }),
  );

  await mockDb.addPeer({
    nickname: 'bob',
    publicKey: 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    hashDomain: 'abcd1234',
    endpoints: ['http://bob:8080'],
    status: 'trusted',
  });

  const app = await buildTestApp('99999999');

  await app.inject({
    method: 'GET',
    url: '/test',
    headers: { host: 'abcd1234.idknet' },
  });

  await app.close();
  const [, fetchOpts] = vi.mocked(globalThis.fetch).mock.calls[0];
  const headers = (fetchOpts as RequestInit).headers as Record<string, string>;
  expect(headers['Host']).toBe('abcd1234.idknet');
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
