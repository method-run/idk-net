import { test, expect, vi, beforeEach } from 'vitest';
import { broadcastContactCard } from './broadcast-card.js';
import { createMockTrustStoreDb } from '../db/test-helpers.js';
import type { IdentityService } from './service.js';
import { pinnedRequest } from '../net/pinned-fetch.js';
import type { FastifyBaseLogger } from 'fastify';

vi.mock('../net/pinned-fetch.js', () => ({
  pinnedRequest: vi.fn(),
}));

const fakeLog = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
  trace: vi.fn(),
  fatal: vi.fn(),
  child: () => fakeLog,
  level: 'info',
  silent: vi.fn(),
} as unknown as FastifyBaseLogger;

let mockTrust: ReturnType<typeof createMockTrustStoreDb>;

function makeIdentityService(): IdentityService {
  return {
    async ensureIdentity() {},
    async getIdentity() {
      return {
        nickname: 'me',
        publicKey: 'ed25519:meeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee=',
        nodeUrl: null,
        contactCard: {
          version: 3 as const,
          nickname: 'me',
          public_key: 'ed25519:meeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee=',
          hash_domain: '00000000',
          endpoints: ['https://mynode.example.com:8443'],
          tls_fingerprint: 'f'.repeat(64),
        },
      };
    },
    async getTlsCert() {
      return null;
    },
    async ensureCustomCa() {},
    async ensureServingCert() {},
    async getCustomCaCert() {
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
      return { hasCert: false, notAfter: null, lastAttemptAt: null, lastError: null };
    },
    async saveLetsEncryptCert() {},
    async clearLetsEncryptCert() {},
    async recordLetsEncryptError() {},
    async updateNickname() {},
    async updateNodeUrl() {},
    async signRequest() {
      return { 'X-IDK-Signature': 'mock-sig', 'X-IDK-PublicKey': 'ed25519:mock' };
    },
  };
}

beforeEach(() => {
  mockTrust = createMockTrustStoreDb();
  vi.mocked(pinnedRequest).mockReset();
});

test('broadcastContactCard sends to every trusted peer and reports counts', async () => {
  await mockTrust.addPeer({
    nickname: 'alice',
    publicKey: 'ed25519:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa=',
    hashDomain: 'abcd1234',
    endpoints: ['https://alice.example.com:8443'],
    tlsFingerprint: 'a'.repeat(64),
    status: 'trusted',
  });
  await mockTrust.addPeer({
    nickname: 'bob',
    publicKey: 'ed25519:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb=',
    hashDomain: 'efef5678',
    endpoints: ['https://bob.example.com:8443'],
    tlsFingerprint: 'b'.repeat(64),
    status: 'trusted',
  });

  vi.mocked(pinnedRequest).mockResolvedValue({ status: 200, body: '{"ok":true}' });

  const result = await broadcastContactCard(makeIdentityService(), mockTrust, fakeLog);

  expect(result).toEqual({ attempted: 2, succeeded: 2, failed: 0 });
  expect(vi.mocked(pinnedRequest)).toHaveBeenCalledTimes(2);

  // Each call should target the per-peer endpoint + the update path.
  const targetUrls = vi.mocked(pinnedRequest).mock.calls.map((c) => c[0].url.toString());
  expect(targetUrls).toEqual(
    expect.arrayContaining([
      expect.stringContaining('https://alice.example.com:8443/peer-rpc/contact-card-update'),
      expect.stringContaining('https://bob.example.com:8443/peer-rpc/contact-card-update'),
    ]),
  );

  // Body should be a JSON-encoded contactCard wrapper.
  const firstBody = vi.mocked(pinnedRequest).mock.calls[0][0].body;
  expect(firstBody).toBeDefined();
  const parsed = JSON.parse(firstBody as string);
  expect(parsed.contactCard.public_key).toBe('ed25519:meeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee=');
});

test('broadcastContactCard counts unreachable peers as failed without aborting', async () => {
  await mockTrust.addPeer({
    nickname: 'alice',
    publicKey: 'ed25519:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa=',
    hashDomain: 'abcd1234',
    endpoints: ['https://alice.example.com:8443'],
    tlsFingerprint: 'a'.repeat(64),
    status: 'trusted',
  });
  await mockTrust.addPeer({
    nickname: 'down',
    publicKey: 'ed25519:dddddddddddddddddddddddddddddddddddddddddddd=',
    hashDomain: 'beefbeef',
    endpoints: ['https://down.example.com:8443'],
    tlsFingerprint: 'd'.repeat(64),
    status: 'trusted',
  });

  vi.mocked(pinnedRequest)
    .mockResolvedValueOnce({ status: 200, body: '{"ok":true}' })
    .mockRejectedValueOnce(new Error('Connection refused'));

  const result = await broadcastContactCard(makeIdentityService(), mockTrust, fakeLog);

  expect(result.attempted).toBe(2);
  expect(result.succeeded).toBe(1);
  expect(result.failed).toBe(1);
});

test('broadcastContactCard skips non-trusted peers (invited, blocked, etc.)', async () => {
  await mockTrust.addPeer({
    nickname: 'pending',
    publicKey: 'ed25519:pendingpendingpendingpendingpendingpendingpe=',
    hashDomain: 'p1pendin',
    endpoints: ['https://pending.example.com:8443'],
    status: 'pending_inbound',
  });
  await mockTrust.addPeer({
    nickname: 'blocked',
    publicKey: 'ed25519:blockedblockedblockedblockedblockedblockedbl=',
    hashDomain: 'b1blocke',
    endpoints: ['https://blocked.example.com:8443'],
    status: 'blocked',
  });

  const result = await broadcastContactCard(makeIdentityService(), mockTrust, fakeLog);

  expect(result).toEqual({ attempted: 0, succeeded: 0, failed: 0 });
  expect(vi.mocked(pinnedRequest)).not.toHaveBeenCalled();
});

test('broadcastContactCard counts a peer with no endpoint as failed', async () => {
  await mockTrust.addPeer({
    nickname: 'incomplete',
    publicKey: 'ed25519:incompleteincompleteincompleteincompleteinco=',
    hashDomain: '11111111',
    endpoints: [],
    status: 'trusted',
  });

  const result = await broadcastContactCard(makeIdentityService(), mockTrust, fakeLog);

  expect(result).toEqual({ attempted: 1, succeeded: 0, failed: 1 });
});

test('broadcastContactCard returns zero counts when no identity exists', async () => {
  const service: IdentityService = {
    ...makeIdentityService(),
    async getIdentity() {
      return null;
    },
  };

  await mockTrust.addPeer({
    nickname: 'alice',
    publicKey: 'ed25519:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa=',
    hashDomain: 'abcd1234',
    endpoints: ['https://alice.example.com:8443'],
    status: 'trusted',
  });

  const result = await broadcastContactCard(service, mockTrust, fakeLog);

  expect(result).toEqual({ attempted: 0, succeeded: 0, failed: 0 });
  expect(vi.mocked(pinnedRequest)).not.toHaveBeenCalled();
});
