import { test, expect, beforeEach, vi } from 'vitest';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { registerIdentityRoutes, registerIdentityInternalRoutes } from './routes.js';
import { createIdentityService, type IdentityDb, type StoredCa } from './service.js';
import { createMockTrustStoreDb, createMockTrustedDevicesDb } from '../db/test-helpers.js';
import { createNotificationService } from '../notification/service.js';
import type { NotificationDb } from '../db/notification-db.js';

const JWT_SECRET = 'test-secret-minimum-32-characters-long!!';

function createMockDb(): IdentityDb {
  let stored: {
    nickname: string;
    publicKey: string;
    hashDomain: string;
    privateKeyEncrypted: string;
    encryptionIv: string;
    nodeUrl: string | null;
    tlsCertPem: string | null;
    tlsKeyEncrypted: string | null;
    tlsKeyIv: string | null;
    tlsFingerprint: string | null;
    duckdnsHostname: string | null;
    duckdnsTokenEncrypted: string | null;
    duckdnsTokenIv: string | null;
    duckdnsLastCheckedAt: Date | null;
    duckdnsLastSuccessAt: Date | null;
    duckdnsLastError: string | null;
    duckdnsAdminHostname: string | null;
    duckdnsAdminIp: string | null;
    duckdnsAdminLastSuccessAt: Date | null;
    duckdnsAdminLastError: string | null;
    connectivityLastCheckedAt: Date | null;
    connectivityLastDetectedIp: string | null;
    webhookUrlEncrypted: string | null;
    webhookUrlIv: string | null;
    webhookLastFiredAt: Date | null;
    webhookLastError: string | null;
    webhookLastAddress: string | null;
    webhookLastKind: string | null;
    trustMode: 'easy' | 'private';
    letsencryptCertPem: string | null;
    letsencryptKeyEncrypted: string | null;
    letsencryptKeyIv: string | null;
    letsencryptAccountKeyEncrypted: string | null;
    letsencryptAccountKeyIv: string | null;
    letsencryptNotAfter: Date | null;
    letsencryptLastAttemptAt: Date | null;
    letsencryptLastError: string | null;
  } | null = null;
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
        trustMode: 'private',
        letsencryptCertPem: null,
        letsencryptKeyEncrypted: null,
        letsencryptKeyIv: null,
        letsencryptAccountKeyEncrypted: null,
        letsencryptAccountKeyIv: null,
        letsencryptNotAfter: null,
        letsencryptLastAttemptAt: null,
        letsencryptLastError: null,
      };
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
    async updateNickname(nickname: string) {
      if (stored) stored.nickname = nickname;
    },
    async updateNodeUrl(nodeUrl: string) {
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
    async setDuckdnsConfig(data) {
      if (stored) {
        stored.duckdnsHostname = data.hostname;
        stored.duckdnsTokenEncrypted = data.tokenEncrypted;
        stored.duckdnsTokenIv = data.tokenIv;
        stored.duckdnsAdminHostname = data.adminHostname;
        stored.duckdnsAdminIp = null;
        stored.duckdnsAdminLastSuccessAt = null;
        stored.duckdnsAdminLastError = null;
      }
    },
    async clearDuckdnsConfig() {
      if (stored) {
        stored.trustMode = 'private';
        stored.duckdnsHostname = null;
        stored.duckdnsTokenEncrypted = null;
        stored.duckdnsTokenIv = null;
        stored.duckdnsLastCheckedAt = null;
        stored.duckdnsLastSuccessAt = null;
        stored.duckdnsLastError = null;
        stored.duckdnsAdminHostname = null;
        stored.duckdnsAdminIp = null;
        stored.duckdnsAdminLastSuccessAt = null;
        stored.duckdnsAdminLastError = null;
      }
    },
    async recordDuckdnsCheck(data) {
      if (stored) {
        stored.duckdnsLastCheckedAt = data.checkedAt;
        if (data.successAt !== undefined) stored.duckdnsLastSuccessAt = data.successAt;
        stored.duckdnsLastError = data.error ?? null;
      }
    },
    async recordDuckdnsAdminCheck(data) {
      if (stored) {
        if (data.ip !== undefined) stored.duckdnsAdminIp = data.ip;
        if (data.successAt !== undefined) stored.duckdnsAdminLastSuccessAt = data.successAt;
        stored.duckdnsAdminLastError = data.error ?? null;
      }
    },
    async recordConnectivityCheck(data) {
      if (stored) {
        stored.connectivityLastCheckedAt = data.checkedAt;
        if (data.detectedIp !== undefined) stored.connectivityLastDetectedIp = data.detectedIp;
      }
    },
    async setWebhookConfig(data) {
      if (stored) {
        stored.webhookUrlEncrypted = data.urlEncrypted;
        stored.webhookUrlIv = data.urlIv;
      }
    },
    async clearWebhookConfig() {
      if (stored) {
        stored.webhookUrlEncrypted = null;
        stored.webhookUrlIv = null;
        stored.webhookLastFiredAt = null;
        stored.webhookLastError = null;
        stored.webhookLastAddress = null;
        stored.webhookLastKind = null;
      }
    },
    async recordWebhookFire(data) {
      if (!stored) return;

      stored.webhookLastFiredAt = data.firedAt;
      stored.webhookLastError = data.error;

      if (data.error === null && data.address !== undefined && data.kind !== undefined) {
        stored.webhookLastAddress = data.address;
        stored.webhookLastKind = data.kind;
      }
    },
    async setLetsEncryptCert() {},
    async clearLetsEncryptCert() {},
    async recordLetsEncryptError(data) {
      if (stored) {
        stored.letsencryptLastAttemptAt = data.attemptedAt;
        stored.letsencryptLastError = data.error;
      }
    },
    async setLetsEncryptWildcardCert() {},
    async recordLetsEncryptWildcardError() {},
  };
}

let mockDb: IdentityDb;
let identityService: ReturnType<typeof createIdentityService>;

beforeEach(async () => {
  mockDb = createMockDb();
  identityService = createIdentityService({ db: mockDb, encryptionSecret: JWT_SECRET });
  await identityService.ensureIdentity();
});

function createMockNotificationDb(): NotificationDb {
  let row: Awaited<ReturnType<NotificationDb['getProvider']>> = null;
  return {
    async getProvider() {
      return row;
    },
    async setProvider(input) {
      row = { ...input, lastSentAt: row?.lastSentAt ?? null, lastSendError: row?.lastSendError ?? null };
    },
    async clearProvider() {
      row = null;
    },
    async recordSend(input) {
      if (!row) return;

      row = { ...row, lastSentAt: input.sentAt ?? row.lastSentAt, lastSendError: input.error };
    },
  };
}

async function buildTestApp(opts?: {
  withNotifications?: boolean;
  sendMail?: (() => Promise<void>) | undefined;
  letsEncrypt?: { triggerNow(): Promise<void> };
  lanIp?: string;
  servingCert?: { refresh(): Promise<void> };
  caOverlap?: { sync(): Promise<void> };
  appsCa?: { write(): Promise<void> };
  trustedDevicesDb?: ReturnType<typeof createMockTrustedDevicesDb>;
  detectPublicIp?: () => Promise<{ ip: string }>;
}) {
  const app = Fastify();
  await app.register(cookie);
  await app.register(jwt, { secret: JWT_SECRET });
  const notificationService = opts?.withNotifications
    ? createNotificationService({
        db: createMockNotificationDb(),
        encryptionSecret: JWT_SECRET,
        transportFactory: () => ({ sendMail: opts.sendMail ?? (async () => undefined) }),
      })
    : undefined;
  await app.register(async (app) => {
    await registerIdentityRoutes(app, identityService, createMockTrustStoreDb(), undefined, notificationService, {
      letsEncrypt: opts?.letsEncrypt,
      lanIp: opts?.lanIp,
      servingCert: opts?.servingCert,
      caOverlap: opts?.caOverlap,
      appsCa: opts?.appsCa,
      trustedDevicesDb: opts?.trustedDevicesDb,
      detectPublicIp: opts?.detectPublicIp,
    });
  });
  await app.ready();
  return app;
}

test('GET /identity without auth returns identity (publicly readable)', async () => {
  const app = await buildTestApp();
  const response = await app.inject({ method: 'GET', url: '/identity' });
  await app.close();
  expect(response.statusCode).toBe(200);
  const body = response.json();
  expect(body.nickname).toBe('my-node');
  expect(body.publicKey).toMatch(/^ed25519:/);
});

test('Other identity routes still require auth (regression guard)', async () => {
  const app = await buildTestApp();

  // Spot-check a write endpoint and a non-/identity GET to make sure the
  // loosening only applies to GET /identity, not the whole plugin.
  const putResp = await app.inject({
    method: 'PUT',
    url: '/identity/nickname',
    payload: { nickname: 'new' },
  });
  expect(putResp.statusCode).toBe(401);

  const duckdnsResp = await app.inject({ method: 'GET', url: '/identity/duckdns' });
  expect(duckdnsResp.statusCode).toBe(401);

  await app.close();
});

test('GET /identity with auth returns identity and contact card', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'GET',
    url: '/identity',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  const body = response.json();
  expect(body.nickname).toBe('my-node');
  expect(body.publicKey).toMatch(/^ed25519:/);
  // ensureIdentity makes the post-quantum key, so the contact card emits as v4.
  expect(body.contactCard.version).toBe(4);
});

test('PUT /identity/nickname without auth returns 401', async () => {
  const app = await buildTestApp();

  const response = await app.inject({
    method: 'PUT',
    url: '/identity/nickname',
    payload: { nickname: 'new-name' },
  });

  await app.close();
  expect(response.statusCode).toBe(401);
});

test('PUT /identity/nickname with auth updates nickname', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'PUT',
    url: '/identity/nickname',
    cookies: { idk_session: token },
    payload: { nickname: 'new-name' },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json().ok).toBe(true);
});

test('PUT /identity/nickname with empty nickname returns 400', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'PUT',
    url: '/identity/nickname',
    cookies: { idk_session: token },
    payload: { nickname: '' },
  });

  await app.close();
  expect(response.statusCode).toBe(400);
});

test('PUT /identity/node-url with auth updates node URL', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'PUT',
    url: '/identity/node-url',
    cookies: { idk_session: token },
    payload: { nodeUrl: 'http://203.0.113.45:8080' },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json().ok).toBe(true);
});

test('PUT /identity/node-url reflects in contact card endpoints', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  await app.inject({
    method: 'PUT',
    url: '/identity/node-url',
    cookies: { idk_session: token },
    payload: { nodeUrl: 'http://203.0.113.45:8080' },
  });

  const response = await app.inject({
    method: 'GET',
    url: '/identity',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.json().contactCard.endpoints).toEqual(['http://203.0.113.45:8080']);
});

test('PUT /identity/node-url rejects invalid URL', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'PUT',
    url: '/identity/node-url',
    cookies: { idk_session: token },
    payload: { nodeUrl: 'not-a-url' },
  });

  await app.close();
  expect(response.statusCode).toBe(400);
});

test('PUT /identity/node-url rejects ftp scheme', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'PUT',
    url: '/identity/node-url',
    cookies: { idk_session: token },
    payload: { nodeUrl: 'ftp://example.com' },
  });

  await app.close();
  expect(response.statusCode).toBe(400);
});

test.each(['https://192.168.4.20:9447', 'https://10.0.0.5:8443', 'https://localhost:8443', 'https://node.local:8443'])(
  'PUT /identity/node-url refuses the home-network address %s, which friends refuse',
  async (nodeUrl) => {
    const app = await buildTestApp();
    const token = app.jwt.sign({ username: 'owner' });

    const response = await app.inject({
      method: 'PUT',
      url: '/identity/node-url',
      cookies: { idk_session: token },
      payload: { nodeUrl },
    });

    await app.close();
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toBe(
      'Friends can not use a home-network address. Use your public IP or a name that points to it.',
    );
  },
);

test('PUT /identity/node-url keeps the old address when it refuses a home-network address', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });
  const before = await app.inject({ method: 'GET', url: '/identity', cookies: { idk_session: token } });

  await app.inject({
    method: 'PUT',
    url: '/identity/node-url',
    cookies: { idk_session: token },
    payload: { nodeUrl: 'https://192.168.4.20:9447' },
  });

  const after = await app.inject({ method: 'GET', url: '/identity', cookies: { idk_session: token } });

  await app.close();
  expect(after.json().contactCard.endpoints).toEqual(before.json().contactCard.endpoints);
});

test('PUT /identity/node-url without auth returns 401', async () => {
  const app = await buildTestApp();

  const response = await app.inject({
    method: 'PUT',
    url: '/identity/node-url',
    payload: { nodeUrl: 'http://203.0.113.45:8080' },
  });

  await app.close();
  expect(response.statusCode).toBe(401);
});

test('GET /identity/duckdns returns null when unconfigured', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });
  const response = await app.inject({
    method: 'GET',
    url: '/identity/duckdns',
    cookies: { idk_session: token },
  });
  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.body).toBe('null');
});

test('PUT /identity/duckdns saves hostname and (encrypted) token', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });
  const response = await app.inject({
    method: 'PUT',
    url: '/identity/duckdns',
    cookies: { idk_session: token },
    payload: { hostname: 'mynode', token: 'abcdef01-2345-6789-abcd-ef0123456789' },
  });
  await app.close();
  expect(response.statusCode).toBe(200);
  const status = response.json();
  expect(status.hostname).toBe('mynode');
  // Token must never appear in the response.
  expect(JSON.stringify(status)).not.toContain('abcdef01');
});

test('PUT /identity/duckdns saves the admin name, and shows it in the status', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });
  const response = await app.inject({
    method: 'PUT',
    url: '/identity/duckdns',
    cookies: { idk_session: token },
    payload: { hostname: 'mynode', adminHostname: ' MyNode-Admin ', token: 'abcdef01-2345-6789-abcd-ef0123456789' },
  });
  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json().admin.hostname).toBe('mynode-admin');
});

test('PUT /identity/duckdns refuses a admin name that is malformed or the same as the hostname', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });
  const put = (adminHostname: string) =>
    app.inject({
      method: 'PUT',
      url: '/identity/duckdns',
      cookies: { idk_session: token },
      payload: { hostname: 'mynode', adminHostname, token: 'abcdef01-2345-6789-abcd-ef0123456789' },
    });

  const malformed = await put('-bad');
  const same = await put('mynode');
  await app.close();

  expect(malformed.statusCode).toBe(400);
  expect(malformed.json().error).toMatch(/admin name/i);
  expect(same.statusCode).toBe(400);
  expect(same.json().error).toMatch(/must differ/);
});

test('PUT /identity/duckdns rejects malformed hostname', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });
  const response = await app.inject({
    method: 'PUT',
    url: '/identity/duckdns',
    cookies: { idk_session: token },
    payload: { hostname: '-bad', token: 'abcdef01-2345-6789' },
  });
  await app.close();
  expect(response.statusCode).toBe(400);
  expect(response.json().error).toMatch(/hostname/i);
});

test('PUT /identity/duckdns rejects malformed token', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });
  const response = await app.inject({
    method: 'PUT',
    url: '/identity/duckdns',
    cookies: { idk_session: token },
    payload: { hostname: 'mynode', token: 'not a token' },
  });
  await app.close();
  expect(response.statusCode).toBe(400);
  expect(response.json().error).toContain('Token');
});

test('PUT /identity/duckdns rejects when fields are missing', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });
  const response = await app.inject({
    method: 'PUT',
    url: '/identity/duckdns',
    cookies: { idk_session: token },
    payload: { hostname: 'mynode' },
  });
  await app.close();
  expect(response.statusCode).toBe(400);
});

test('PUT /identity/duckdns with Duck DNS set up and no token keeps the stored token', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });
  const put = (payload: object) =>
    app.inject({ method: 'PUT', url: '/identity/duckdns', cookies: { idk_session: token }, payload });

  await put({ hostname: 'mynode', token: 'abcdef01-2345-6789-abcd-ef0123456789' });
  const response = await put({ hostname: 'mynode', adminHostname: 'mynode-admin' });
  await app.close();

  expect(response.statusCode).toBe(200);
  expect(response.json().admin.hostname).toBe('mynode-admin');
  expect((await identityService.getDuckdnsConfig())?.token).toBe('abcdef01-2345-6789-abcd-ef0123456789');
});

test('saving an address or disconnecting Duck DNS signs the doors a new certificate before the reply', async () => {
  const refresh = vi.fn(async () => {});
  const app = await buildTestApp({ servingCert: { refresh } });
  const token = app.jwt.sign({ username: 'owner' });
  const send = (method: 'PUT' | 'DELETE', url: string, payload?: object) =>
    app.inject({ method, url, cookies: { idk_session: token }, payload });

  // Each reply also closes its connection, so the browser's next call meets the new certificate.
  const saved = await send('PUT', '/identity/node-url', { nodeUrl: 'https://203.0.113.7:8443' });
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(saved.headers.connection).toBe('close');

  const duck = await send('PUT', '/identity/duckdns', {
    hostname: 'mynode',
    token: 'abcdef01-2345-6789-abcd-ef0123456789',
  });
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(duck.headers.connection).toBe('close');

  const gone = await send('DELETE', '/identity/duckdns');
  expect(refresh).toHaveBeenCalledTimes(3);
  expect(gone.headers.connection).toBe('close');
  await app.close();
});

test('DELETE /identity/duckdns clears config and status', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  await app.inject({
    method: 'PUT',
    url: '/identity/duckdns',
    cookies: { idk_session: token },
    payload: { hostname: 'mynode', token: 'abcdef01-2345-6789-abcd-ef0123456789' },
  });

  const deleteResponse = await app.inject({
    method: 'DELETE',
    url: '/identity/duckdns',
    cookies: { idk_session: token },
  });
  expect(deleteResponse.statusCode).toBe(200);

  const statusResponse = await app.inject({
    method: 'GET',
    url: '/identity/duckdns',
    cookies: { idk_session: token },
  });
  await app.close();
  expect(statusResponse.body).toBe('null');
});

test('POST /identity/duckdns/check returns 400 when not configured', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });
  const response = await app.inject({
    method: 'POST',
    url: '/identity/duckdns/check',
    cookies: { idk_session: token },
  });
  await app.close();
  expect(response.statusCode).toBe(400);
});

test('Duck DNS endpoints all require auth', async () => {
  const app = await buildTestApp();
  for (const method of ['GET', 'PUT', 'DELETE'] as const) {
    const response = await app.inject({ method, url: '/identity/duckdns', payload: {} });
    expect(response.statusCode).toBe(401);
  }
  const checkResponse = await app.inject({ method: 'POST', url: '/identity/duckdns/check' });
  expect(checkResponse.statusCode).toBe(401);
  await app.close();
});

test('GET /identity/notifications returns null when no provider configured', async () => {
  const app = await buildTestApp({ withNotifications: true });
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'GET',
    url: '/identity/notifications',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json()).toBeNull();
});

test('GET /identity/notifications returns 503 when service not wired', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'GET',
    url: '/identity/notifications',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(503);
});

test('PUT /identity/notifications validates required fields', async () => {
  const app = await buildTestApp({ withNotifications: true });
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'PUT',
    url: '/identity/notifications',
    cookies: { idk_session: token },
    payload: { smtpHost: 'smtp.example.com' },
  });

  await app.close();
  expect(response.statusCode).toBe(400);
});

test('PUT /identity/notifications rejects out-of-range port', async () => {
  const app = await buildTestApp({ withNotifications: true });
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'PUT',
    url: '/identity/notifications',
    cookies: { idk_session: token },
    payload: {
      smtpHost: 'smtp.example.com',
      smtpPort: 70000,
      smtpUsername: 'me@example.com',
      smtpPassword: 'pw',
      smtpFrom: 'me@example.com',
      notifyEmailTo: 'admin@example.com',
    },
  });

  await app.close();
  expect(response.statusCode).toBe(400);
  expect(response.json().error).toMatch(/port/i);
});

test('PUT /identity/notifications saves and returns redacted config', async () => {
  const app = await buildTestApp({ withNotifications: true });
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'PUT',
    url: '/identity/notifications',
    cookies: { idk_session: token },
    payload: {
      smtpHost: 'smtp.example.com',
      smtpPort: 587,
      smtpSecure: true,
      smtpUsername: 'me@example.com',
      smtpPassword: 'super-secret',
      smtpFrom: 'me@example.com',
      notifyEmailTo: 'admin@example.com',
    },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  const body = response.json();
  expect(body.smtpHost).toBe('smtp.example.com');
  expect(body.smtpPort).toBe(587);
  expect(body.smtpUsername).toBe('me@example.com');
  // Password never echoed back.
  expect(JSON.stringify(body)).not.toContain('super-secret');
});

test('POST /identity/notifications/test sends via configured transport', async () => {
  const sendMail = vi.fn(async () => undefined);
  const app = await buildTestApp({ withNotifications: true, sendMail });
  const token = app.jwt.sign({ username: 'owner' });

  await app.inject({
    method: 'PUT',
    url: '/identity/notifications',
    cookies: { idk_session: token },
    payload: {
      smtpHost: 'smtp.example.com',
      smtpPort: 587,
      smtpSecure: true,
      smtpUsername: 'me@example.com',
      smtpPassword: 'pw',
      smtpFrom: 'me@example.com',
      notifyEmailTo: 'admin@example.com',
    },
  });

  const response = await app.inject({
    method: 'POST',
    url: '/identity/notifications/test',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json().ok).toBe(true);
  expect(sendMail).toHaveBeenCalledTimes(1);
});

test('POST /identity/notifications/test returns 502 on transport failure', async () => {
  const sendMail = vi.fn(async () => {
    throw new Error('SMTP down');
  });
  const app = await buildTestApp({ withNotifications: true, sendMail });
  const token = app.jwt.sign({ username: 'owner' });

  await app.inject({
    method: 'PUT',
    url: '/identity/notifications',
    cookies: { idk_session: token },
    payload: {
      smtpHost: 'smtp.example.com',
      smtpPort: 587,
      smtpSecure: true,
      smtpUsername: 'me@example.com',
      smtpPassword: 'pw',
      smtpFrom: 'me@example.com',
      notifyEmailTo: 'admin@example.com',
    },
  });

  const response = await app.inject({
    method: 'POST',
    url: '/identity/notifications/test',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(502);
  expect(response.json().ok).toBe(false);
  expect(response.json().error).toBe('SMTP down');
});

test('GET /identity/webhook returns null fields when no URL configured', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'GET',
    url: '/identity/webhook',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json().url).toBeNull();
});

test('PUT /identity/webhook saves and returns state', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'PUT',
    url: '/identity/webhook',
    cookies: { idk_session: token },
    payload: { url: 'https://example.com/hook' },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json().url).toBe('https://example.com/hook');
});

test('PUT /identity/webhook rejects empty URL', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'PUT',
    url: '/identity/webhook',
    cookies: { idk_session: token },
    payload: { url: '   ' },
  });

  await app.close();
  expect(response.statusCode).toBe(400);
});

test('PUT /identity/webhook rejects non-http(s) scheme', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'PUT',
    url: '/identity/webhook',
    cookies: { idk_session: token },
    payload: { url: 'ftp://example.com/hook' },
  });

  await app.close();
  expect(response.statusCode).toBe(400);
  expect(response.json().error).toMatch(/http or https/);
});

test('PUT /identity/webhook rejects malformed URL', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'PUT',
    url: '/identity/webhook',
    cookies: { idk_session: token },
    payload: { url: 'not a url' },
  });

  await app.close();
  expect(response.statusCode).toBe(400);
});

test('DELETE /identity/webhook clears config', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  await app.inject({
    method: 'PUT',
    url: '/identity/webhook',
    cookies: { idk_session: token },
    payload: { url: 'https://example.com/hook' },
  });

  const deleteResponse = await app.inject({
    method: 'DELETE',
    url: '/identity/webhook',
    cookies: { idk_session: token },
  });

  expect(deleteResponse.statusCode).toBe(200);

  const getResponse = await app.inject({
    method: 'GET',
    url: '/identity/webhook',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(getResponse.json().url).toBeNull();
});

test('POST /identity/webhook/test returns 400 when no URL configured', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'POST',
    url: '/identity/webhook/test',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(400);
});

test('Webhook endpoints require auth', async () => {
  const app = await buildTestApp();
  for (const method of ['GET', 'PUT', 'DELETE'] as const) {
    const response = await app.inject({ method, url: '/identity/webhook', payload: {} });
    expect(response.statusCode).toBe(401);
  }
  const testResponse = await app.inject({ method: 'POST', url: '/identity/webhook/test' });
  expect(testResponse.statusCode).toBe(401);
  await app.close();
});

test('Notification endpoints require auth', async () => {
  const app = await buildTestApp({ withNotifications: true });
  for (const method of ['GET', 'PUT', 'DELETE'] as const) {
    const response = await app.inject({ method, url: '/identity/notifications', payload: {} });
    expect(response.statusCode).toBe(401);
  }
  const testResponse = await app.inject({ method: 'POST', url: '/identity/notifications/test' });
  expect(testResponse.statusCode).toBe(401);
  await app.close();
});

test('GET /identity/letsencrypt requires auth', async () => {
  const app = await buildTestApp();
  const response = await app.inject({ method: 'GET', url: '/identity/letsencrypt' });
  await app.close();
  expect(response.statusCode).toBe(401);
});

test('GET /identity/letsencrypt gives the trust mode, the LAN IP, and the certificate status', async () => {
  const app = await buildTestApp({ lanIp: '192.168.1.20' });
  const token = app.jwt.sign({ username: 'owner' });
  const response = await app.inject({
    method: 'GET',
    url: '/identity/letsencrypt',
    cookies: { idk_session: token },
  });
  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({
    trustMode: 'private',
    lanIp: '192.168.1.20',
    publicAppsPort: 443,
    hasCert: false,
    names: [],
    notAfter: null,
    lastAttemptAt: null,
    lastError: null,
    devicesWithoutCa: [],
    devicesOnDuckdns: [],
    wildcard: null,
  });
});

test('GET /identity/letsencrypt reports the last error', async () => {
  await identityService.recordLetsEncryptError('Duck DNS refused the TXT record');
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });
  const response = await app.inject({
    method: 'GET',
    url: '/identity/letsencrypt',
    cookies: { idk_session: token },
  });
  await app.close();
  expect(response.statusCode).toBe(200);
  const body = response.json();
  expect(body.hasCert).toBe(false);
  expect(body.lastError).toBe('Duck DNS refused the TXT record');
  expect(typeof body.lastAttemptAt).toBe('string');
});

test('GET /identity/letsencrypt lists the devices without the personal CA, in the easy mode only', async () => {
  await identityService.ensureCustomCa();
  const trustedDevicesDb = createMockTrustedDevicesDb();
  await trustedDevicesDb.enroll({ nickname: 'tablet', publicKeyJwk: '{"k":"tablet"}' });
  const app = await buildTestApp({ trustedDevicesDb });
  const token = app.jwt.sign({ username: 'owner' });
  const get = async () =>
    (await app.inject({ method: 'GET', url: '/identity/letsencrypt', cookies: { idk_session: token } })).json();

  expect((await get()).devicesWithoutCa).toEqual([]);

  await identityService.setDuckdnsConfig({ hostname: 'mynode', token: 'abc-123' });
  await identityService.setTrustMode('easy');
  expect((await get()).devicesWithoutCa).toEqual(['tablet']);

  await app.close();
});

test('GET /identity/letsencrypt lists the devices whose road screen signs in at a Duck DNS name, in either mode', async () => {
  const trustedDevicesDb = createMockTrustedDevicesDb();
  const phone = await trustedDevicesDb.enroll({ nickname: 'phone', publicKeyJwk: '{"k":"phone"}' });
  const tablet = await trustedDevicesDb.enroll({ nickname: 'tablet', publicKeyJwk: '{"k":"tablet"}' });
  await trustedDevicesDb.enroll({ nickname: 'laptop', publicKeyJwk: '{"k":"laptop"}' });
  await trustedDevicesDb.recordDoorUse(phone.id, 'public', { name: 'mynode.duckdns.org', letsEncrypt: true });
  await trustedDevicesDb.recordDoorUse(tablet.id, 'public', { name: '203.0.113.5', letsEncrypt: false });
  const app = await buildTestApp({ trustedDevicesDb });
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({ method: 'GET', url: '/identity/letsencrypt', cookies: { idk_session: token } });

  await app.close();
  expect(response.json().devicesOnDuckdns).toEqual(['phone']);
});

test('PUT /identity/trust-mode refuses the easy mode without a Duck DNS name', async () => {
  const triggerNow = vi.fn(async () => {});
  const app = await buildTestApp({ letsEncrypt: { triggerNow } });
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'PUT',
    url: '/identity/trust-mode',
    cookies: { idk_session: token },
    payload: { mode: 'easy' },
  });

  await app.close();
  expect(response.statusCode).toBe(400);
  expect(response.json().error).toMatch(/Duck DNS/);
  expect(triggerNow).not.toHaveBeenCalled();
});

test('PUT /identity/trust-mode switches modes and applies the change at once, with no restart', async () => {
  await identityService.setDuckdnsConfig({ hostname: 'mynode', token: 'abc-123' });
  const triggerNow = vi.fn(async () => {});
  const app = await buildTestApp({ letsEncrypt: { triggerNow } });
  const token = app.jwt.sign({ username: 'owner' });
  const put = (mode: string) =>
    app.inject({ method: 'PUT', url: '/identity/trust-mode', cookies: { idk_session: token }, payload: { mode } });

  const easy = await put('easy');
  expect(easy.statusCode).toBe(200);
  expect(await identityService.getTrustMode()).toBe('easy');

  const priv = await put('private');
  expect(priv.statusCode).toBe(200);
  expect(await identityService.getTrustMode()).toBe('private');

  const bad = await put('loud');
  expect(bad.statusCode).toBe(400);

  await app.close();
  expect(triggerNow).toHaveBeenCalledTimes(2);
});

test('disconnecting Duck DNS goes back to the private mode and applies it at once', async () => {
  await identityService.setDuckdnsConfig({ hostname: 'mynode', token: 'abc-123' });
  await identityService.setTrustMode('easy');
  const triggerNow = vi.fn(async () => {});
  const app = await buildTestApp({ letsEncrypt: { triggerNow } });
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({ method: 'DELETE', url: '/identity/duckdns', cookies: { idk_session: token } });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(await identityService.getTrustMode()).toBe('private');
  expect(triggerNow).toHaveBeenCalledTimes(1);
});

/**
 * Build an app with only the internal identity route, as the peer listener mounts it.
 *
 * @complexity O(1)
 */
async function buildInternalTestApp() {
  const app = Fastify();
  await registerIdentityInternalRoutes(app, identityService, ['10.10.0.0/24']);
  await app.ready();
  return app;
}

test('GET /internal/identity gives only the node name to a Docker-network caller', async () => {
  const app = await buildInternalTestApp();
  const nickname = (await identityService.getIdentity())?.nickname;

  const response = await app.inject({ method: 'GET', url: '/internal/identity', remoteAddress: '10.10.0.30' });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ nickname });
});

test('GET /internal/identity refuses a caller from outside', async () => {
  const app = await buildInternalTestApp();

  const response = await app.inject({ method: 'GET', url: '/internal/identity', remoteAddress: '203.0.113.50' });

  await app.close();
  expect(response.statusCode).toBe(403);
});

test('GET /identity/ca gives the CA key type, dates, and warnings to the owner', async () => {
  await identityService.ensureCustomCa();
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({ method: 'GET', url: '/identity/ca', cookies: { idk_session: token } });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json()).toMatchObject({ keyType: 'P-384', warnings: [] });
  expect(Date.parse(response.json().notAfter)).toBeGreaterThan(Date.now());
});

test('the owner prepares a new CA, anyone on the LAN can download it, and the owner can cancel it', async () => {
  await identityService.ensureCustomCa();
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });
  const owner = (method: 'GET' | 'POST' | 'DELETE', url: string) =>
    app.inject({ method, url, cookies: { idk_session: token } });

  expect((await owner('GET', '/identity/ca/next')).body).toBe('null');
  expect((await app.inject({ method: 'GET', url: '/identity/ca-cert/next' })).statusCode).toBe(404);

  const prepared = await owner('POST', '/identity/ca/next');
  expect(prepared.statusCode).toBe(200);
  expect(prepared.json()).toMatchObject({ keyType: 'P-384' });

  // Public, like the current CA, so a phone can fetch it with no login.
  const download = await app.inject({ method: 'GET', url: '/identity/ca-cert/next' });
  expect(download.statusCode).toBe(200);
  expect(download.headers['content-disposition']).toMatch(/filename="idk-net-[^"]*-ca-new\.crt"/);
  expect(download.body).toContain('BEGIN CERTIFICATE');
  expect(download.body).not.toBe((await app.inject({ method: 'GET', url: '/identity/ca-cert' })).body);

  expect((await owner('DELETE', '/identity/ca/next')).statusCode).toBe(200);
  expect((await owner('GET', '/identity/ca/next')).body).toBe('null');
  await app.close();
});

test('the owner switches to the new CA, then extends and ends the overlap; the doors follow each step', async () => {
  await identityService.ensureCustomCa();
  const refresh = vi.fn(async () => {});
  const sync = vi.fn(async () => {});
  const app = await buildTestApp({ servingCert: { refresh }, caOverlap: { sync } });
  const token = app.jwt.sign({ username: 'owner' });
  const owner = (method: 'GET' | 'POST' | 'DELETE', url: string) =>
    app.inject({ method, url, cookies: { idk_session: token } });

  expect((await owner('POST', '/identity/ca/switch')).statusCode).toBe(409);
  await owner('POST', '/identity/ca/next');

  const switched = await owner('POST', '/identity/ca/switch');
  expect(switched.statusCode).toBe(200);
  expect(Object.keys(switched.json()).sort()).toEqual(['endsAt', 'latestEnd']);
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(sync).toHaveBeenCalledTimes(1);
  expect(switched.headers.connection).toBe('close');
  expect((await owner('GET', '/identity/ca/overlap')).json().endsAt).toBe(switched.json().endsAt);

  const extended = await owner('POST', '/identity/ca/overlap/extend');
  expect(Date.parse(extended.json().endsAt)).toBeGreaterThan(Date.parse(switched.json().endsAt));
  expect(sync).toHaveBeenCalledTimes(2);

  expect((await owner('DELETE', '/identity/ca/overlap')).statusCode).toBe(200);
  expect(sync).toHaveBeenCalledTimes(3);
  expect((await owner('GET', '/identity/ca/overlap')).body).toBe('null');
  await app.close();
});

test('switching CAs and changing the overlap need a sign-in', async () => {
  const app = await buildTestApp();

  expect((await app.inject({ method: 'POST', url: '/identity/ca/switch' })).statusCode).toBe(401);
  expect((await app.inject({ method: 'GET', url: '/identity/ca/overlap' })).statusCode).toBe(401);
  expect((await app.inject({ method: 'GET', url: '/identity/ca/overlap/status' })).statusCode).toBe(401);
  expect((await app.inject({ method: 'POST', url: '/identity/ca/overlap/extend' })).statusCode).toBe(401);
  expect((await app.inject({ method: 'DELETE', url: '/identity/ca/overlap' })).statusCode).toBe(401);
  await app.close();
});

test('preparing or cancelling a new CA needs a sign-in', async () => {
  const app = await buildTestApp();

  expect((await app.inject({ method: 'GET', url: '/identity/ca/next' })).statusCode).toBe(401);
  expect((await app.inject({ method: 'POST', url: '/identity/ca/next' })).statusCode).toBe(401);
  expect((await app.inject({ method: 'DELETE', url: '/identity/ca/next' })).statusCode).toBe(401);
  await app.close();
});

test('GET /identity/ca needs a sign-in, and says when there is no CA', async () => {
  const app = await buildTestApp();
  const token = app.jwt.sign({ username: 'owner' });

  const noAuth = await app.inject({ method: 'GET', url: '/identity/ca' });
  const noCa = await app.inject({ method: 'GET', url: '/identity/ca', cookies: { idk_session: token } });

  await app.close();
  expect(noAuth.statusCode).toBe(401);
  expect(noCa.statusCode).toBe(404);
});

test('POST /identity/public-ip/detect answers with the address that your node finds for itself', async () => {
  const app = await buildTestApp({ detectPublicIp: async () => ({ ip: '203.0.113.7' }) });
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'POST',
    url: '/identity/public-ip/detect',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ ip: '203.0.113.7' });
});

test('POST /identity/public-ip/detect says so when your node can not find its address', async () => {
  const app = await buildTestApp({
    detectPublicIp: async () => {
      throw new Error('No public-IP provider returned a valid IPv4 address');
    },
  });
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'POST',
    url: '/identity/public-ip/detect',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(502);
  expect(response.json()).toEqual({ error: 'Your node could not find its public address' });
});

test('POST /identity/public-ip/detect needs a password session', async () => {
  const app = await buildTestApp({ detectPublicIp: async () => ({ ip: '203.0.113.7' }) });

  const response = await app.inject({ method: 'POST', url: '/identity/public-ip/detect' });

  await app.close();
  expect(response.statusCode).toBe(401);
});

test("the apps' copy of the CA follows each step, after the step: prepare, cancel, prepare, and switch", async () => {
  await identityService.ensureCustomCa();
  // What the database holds when each write runs: is there a next CA?
  const seen: boolean[] = [];
  const write = vi.fn(async () => {
    seen.push((await identityService.getNextCaCert()) !== null);
  });
  const app = await buildTestApp({ appsCa: { write } });
  const token = app.jwt.sign({ username: 'owner' });
  const owner = (method: 'POST' | 'DELETE', url: string) =>
    app.inject({ method, url, cookies: { idk_session: token } });

  expect((await owner('POST', '/identity/ca/switch')).statusCode).toBe(409);
  expect(write).not.toHaveBeenCalled();

  await owner('POST', '/identity/ca/next');
  await owner('DELETE', '/identity/ca/next');
  await owner('POST', '/identity/ca/next');
  expect((await owner('POST', '/identity/ca/switch')).statusCode).toBe(200);

  expect(seen).toEqual([true, false, true, false]);
  await app.close();
});
