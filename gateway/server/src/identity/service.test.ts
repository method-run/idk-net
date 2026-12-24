import { test, expect, beforeEach } from 'vitest';
import { createIdentityService, CaStepError, type IdentityDb, type StoredCa, _test } from './service.js';
import { verifySignature } from '../crypto/verification.js';
import { computeHashDomain } from '../crypto/hash-domain.js';
import { generateCa, signLeaf } from '../tls/custom-ca.js';
import { generateNodeCa } from '../tls/node-ca.js';
import { generateSelfSignedCert } from '../crypto/tls-cert.js';
import { X509Certificate, createPrivateKey } from 'node:crypto';
import { openSignedCard } from '../crypto/contact-card.js';
import { verifyNodeRequest } from '../crypto/verification.js';

const TEST_SECRET = 'test-secret-minimum-32-characters-long!!';

interface StoredIdentity {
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
  mldsaPublicKey?: string | null;
  nodeCaCertPem?: string | null;
  nodeLeafCertPem?: string | null;
  letsencryptWildcardCertPem?: string | null;
  letsencryptWildcardKeyEncrypted?: string | null;
  letsencryptWildcardKeyIv?: string | null;
  letsencryptWildcardNotAfter?: Date | null;
  letsencryptWildcardLastAttemptAt?: Date | null;
  letsencryptWildcardLastError?: string | null;
}

function createMockDb(): IdentityDb & { _stored: any; _ca: any } {
  let stored: StoredIdentity | null = null;
  let currentCa: StoredCa | null = null;
  let nextCa: StoredCa | null = null;
  let previousCa: StoredCa | null = null;
  return {
    get _stored() {
      return stored;
    },
    get _ca() {
      return currentCa;
    },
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
    async updateNickname(nickname: string) {
      if (stored) stored.nickname = nickname;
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
    async recordLetsEncryptError() {},
    async setLetsEncryptWildcardCert(data) {
      if (stored) {
        stored.letsencryptWildcardCertPem = data.certPem;
        stored.letsencryptWildcardKeyEncrypted = data.keyEncrypted;
        stored.letsencryptWildcardKeyIv = data.keyIv;
        stored.letsencryptWildcardNotAfter = data.notAfter;
        stored.letsencryptWildcardLastAttemptAt = data.attemptedAt;
        stored.letsencryptWildcardLastError = null;
      }
    },
    async recordLetsEncryptWildcardError(data) {
      if (stored) {
        stored.letsencryptWildcardLastAttemptAt = data.attemptedAt;
        stored.letsencryptWildcardLastError = data.error;
      }
    },
  };
}

let mockDb: ReturnType<typeof createMockDb>;

beforeEach(() => {
  mockDb = createMockDb();
});

test('ensureIdentity creates identity on first call', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  expect(mockDb._stored).not.toBeNull();
  expect(mockDb._stored.publicKey).toMatch(/^ed25519:/);
  expect(mockDb._stored.privateKeyEncrypted).toBeTruthy();
  expect(mockDb._stored.encryptionIv).toBeTruthy();
});

test('ensureIdentity computes and stores hashDomain', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  const expected = computeHashDomain(mockDb._stored.publicKey);
  expect(mockDb._stored.hashDomain).toBe(expected);
  expect(mockDb._stored.hashDomain).toMatch(/^[0-9a-f]{8}$/);
});

test('ensureIdentity does not overwrite existing identity', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  const firstKey = mockDb._stored.publicKey;
  await service.ensureIdentity();
  expect(mockDb._stored.publicKey).toBe(firstKey);
});

test('getIdentity returns public identity and contact card', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  const identity = await service.getIdentity();
  expect(identity).not.toBeNull();
  expect(identity!.nickname).toBe('my-node');
  expect(identity!.publicKey).toMatch(/^ed25519:/);
  // ensureIdentity makes the post-quantum key, so the card emits as v4.
  expect(identity!.contactCard.version).toBe(4);
  expect(identity!.contactCard.public_key).toBe(identity!.publicKey);
});

test('getIdentity returns null when no identity exists', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  const identity = await service.getIdentity();
  expect(identity).toBeNull();
});

test('updateNickname changes the nickname', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  await service.updateNickname('new-name');
  expect(mockDb._stored.nickname).toBe('new-name');
});

test('signRequest produces a valid signature', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  const body = JSON.stringify({ hello: 'world' });
  const headers = await service.signRequest('POST', '/test', body);
  expect(headers['X-IDK-Signature']).toBeTruthy();
  expect(headers['X-IDK-PublicKey']).toMatch(/^ed25519:/);

  const result = await verifySignature('POST', '/test', body, headers['X-IDK-Signature'], headers['X-IDK-PublicKey']);

  expect(result.valid).toBe(true);
});

test('signRequest throws when no identity exists', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await expect(service.signRequest('GET', '/', null)).rejects.toThrow('No identity exists');
});

test('identity service uses dedicated encryption secret when provided', async () => {
  const encryptionSecret = 'dedicated-encryption-secret-for-testing!!';
  const jwtSecret = 'different-jwt-secret-for-testing!!';

  const dedicatedDb = createMockDb();
  const service = createIdentityService({ db: dedicatedDb, encryptionSecret, nodeUrl: 'http://localhost:8080' });
  await service.ensureIdentity();

  // Create a second service with the WRONG encryption secret
  const wrongService = createIdentityService({
    db: dedicatedDb,
    encryptionSecret: jwtSecret,
    nodeUrl: 'http://localhost:8080',
  });
  await expect(wrongService.signRequest('GET', '/test', null)).rejects.toThrow();
});

test('getIdentity includes nodeUrl in contact card endpoints', async () => {
  const service = createIdentityService({
    db: mockDb,
    encryptionSecret: TEST_SECRET,
    nodeUrl: 'http://example.com:8080',
  });

  await service.ensureIdentity();
  const identity = await service.getIdentity();
  expect(identity!.contactCard.endpoints).toEqual(['http://example.com:8080']);
});

test('ensureIdentity populates TLS cert on a new identity', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  expect(mockDb._stored.tlsCertPem).toMatch(/^-----BEGIN CERTIFICATE-----/);
  expect(mockDb._stored.tlsKeyEncrypted).toBeTruthy();
  expect(mockDb._stored.tlsKeyIv).toBeTruthy();
  expect(mockDb._stored.tlsFingerprint).toMatch(/^[0-9a-f]{64}$/);
});

test('ensureIdentity is idempotent — does not regenerate cert when one exists', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  const firstFingerprint = mockDb._stored.tlsFingerprint;
  await service.ensureIdentity();
  expect(mockDb._stored.tlsFingerprint).toBe(firstFingerprint);
});

test('ensureIdentity backfills TLS cert when identity exists without one', async () => {
  // Simulate a pre-Phase-2 identity row by hand: Ed25519 keys present, TLS fields null.
  await mockDb.createIdentity({
    nickname: 'pre-existing',
    publicKey: 'ed25519:dGVzdA==',
    hashDomain: 'deadbeef',
    privateKeyEncrypted: 'placeholder',
    encryptionIv: 'placeholder',
  });
  expect(mockDb._stored.tlsCertPem).toBeFalsy();

  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();

  expect(mockDb._stored.tlsCertPem).toMatch(/^-----BEGIN CERTIFICATE-----/);
  expect(mockDb._stored.tlsFingerprint).toMatch(/^[0-9a-f]{64}$/);
});

test('getTlsCert returns null when no identity exists', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  expect(await service.getTlsCert()).toBeNull();
});

test('getTlsCert returns cert PEM, decrypted key PEM, and fingerprint after ensureIdentity', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  const tls = await service.getTlsCert();
  expect(tls).not.toBeNull();
  expect(tls!.certPem).toMatch(/^-----BEGIN CERTIFICATE-----/);
  expect(tls!.keyPem).toMatch(/^-----BEGIN PRIVATE KEY-----/);
  expect(tls!.fingerprint).toBe(mockDb._stored.tlsFingerprint);
});

test('getTlsCert throws when encryption secret is wrong', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  const wrongService = createIdentityService({ db: mockDb, encryptionSecret: 'wrong-secret-also-32-chars-or-more!!' });
  await expect(wrongService.getTlsCert()).rejects.toThrow();
});

test('ensureServingCert with no CA keeps the self-signed fallback', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  await service.ensureServingCert(); // no CA yet → no-op

  const cert = new X509Certificate((await service.getTlsCert())!.certPem);
  expect(cert.issuer).toBe(cert.subject); // still self-signed
});

test('ensureServingCert swaps the self-signed cert for a CA-signed leaf covering localhost', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  await service.ensureCustomCa();
  await service.ensureServingCert();

  const cert = new X509Certificate((await service.getTlsCert())!.certPem);
  const ca = new X509Certificate((await service.getCustomCaCert())!);
  expect(cert.verify(ca.publicKey)).toBe(true); // leaf is signed by the personal CA
  expect(cert.issuer).toBe(ca.subject); // and chains to it by name
  expect(cert.subjectAltName ?? '').toContain('localhost');
});

test('ensureServingCert covers the node .idknet apex + wildcard (M1.1), scoped to our hash', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  await service.ensureCustomCa();
  await service.ensureServingCert();

  const hash = mockDb._stored.hashDomain as string;
  const cert = new X509Certificate((await service.getTlsCert())!.certPem);
  const ca = new X509Certificate((await service.getCustomCaCert())!);
  const san = cert.subjectAltName ?? '';

  expect(cert.verify(ca.publicKey)).toBe(true); // still a CA leaf
  expect(san).toContain(`DNS:${hash}.idknet`); // the node/federation identity (apex)
  expect(san).toContain(`DNS:*.${hash}.idknet`); // per-service subdomains
  expect(san).not.toContain('DNS:*.idknet'); // never a bare wildcard — that would claim peers' identities
});

test('ensureServingCert is idempotent — no re-sign when the leaf is already fresh', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  await service.ensureCustomCa();
  await service.ensureServingCert();
  const first = (await service.getTlsCert())!.fingerprint;

  await service.ensureServingCert();
  expect((await service.getTlsCert())!.fingerprint).toBe(first);
});

test('ensureServingCert says whether it signed a new leaf, and follows the LAN address it is given', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  await service.ensureCustomCa();

  expect(await service.ensureServingCert({ lanIp: '192.168.1.20' })).toBe(true);
  expect(await service.ensureServingCert({ lanIp: '192.168.1.20' })).toBe(false);
  expect(await service.ensureServingCert({ lanIp: '192.168.1.21' })).toBe(true);

  const san = new X509Certificate((await service.getTlsCert())!.certPem).subjectAltName ?? '';
  expect(san).toContain('IP Address:192.168.1.21');
  expect(san).not.toContain('IP Address:192.168.1.20');
});

test('ensureServingCert leaves Duck DNS names off the personal-CA leaf, and does not re-sign for them each time', async () => {
  const service = createIdentityService({
    db: mockDb,
    encryptionSecret: TEST_SECRET,
    certExtraSans: ['nas.local', 'example.com'],
  });
  await service.ensureIdentity();
  await service.ensureCustomCa();
  await service.setDuckdnsConfig({ hostname: 'mynode', adminHostname: 'mynode-admin', token: 'abc-123' });

  expect(await service.ensureServingCert()).toBe(true);
  const names = new X509Certificate((await service.getTlsCert())!.certPem).subjectAltName!;

  // The CA's name limit allows only .idknet, localhost, .local, .home.arpa, and IP addresses.
  expect(names).not.toContain('duckdns.org');
  expect(names).not.toContain('example.com');
  expect(names).toContain('DNS:nas.local');
  expect(names).toContain('DNS:localhost');
  expect(names).toContain(`DNS:*.${mockDb._stored.hashDomain}.idknet`);
  expect(await service.ensureServingCert()).toBe(false);
});

test('splitByNameLimit keeps IP addresses and names inside the limit, and lists the rest once', () => {
  expect(
    _test.splitByNameLimit([
      'localhost',
      '127.0.0.1',
      'fd00::1',
      'alice.duckdns.org',
      'abcd1234.idknet',
      '*.abcd1234.idknet',
      'node.home.arpa',
      'alice.duckdns.org',
    ]),
  ).toEqual({
    kept: ['localhost', '127.0.0.1', 'fd00::1', 'abcd1234.idknet', '*.abcd1234.idknet', 'node.home.arpa'],
    dropped: ['alice.duckdns.org'],
  });
});

test('ensureServingCert includes operator-supplied extra SANs (e.g. the host LAN IP)', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET, certExtraSans: ['192.168.1.50'] });
  await service.ensureIdentity();
  await service.ensureCustomCa();
  await service.ensureServingCert();

  const cert = new X509Certificate((await service.getTlsCert())!.certPem);
  expect(cert.subjectAltName ?? '').toContain('192.168.1.50');
});

test('_servingCertIsFresh: the self-signed fallback is not fresh (issuer ≠ CA)', async () => {
  const { certPem } = await generateSelfSignedCert({ commonName: 'node', validityDays: 100 });
  const ca = await generateCa('test CA');
  expect(_test.servingCertIsFresh(certPem, ca.certPem, ['localhost'])).toBe(false);
});

test('_servingCertIsFresh: a CA-leaf with exactly the desired SANs is fresh, in any order or IPv6 form', async () => {
  const ca = await generateCa('test CA');
  const leaf = await signLeaf({
    caCertPem: ca.certPem,
    caKeyPem: ca.keyPem,
    commonName: 'node',
    sans: ['localhost', '127.0.0.1', '10.0.0.5', 'fd00::1'],
  });
  expect(
    _test.servingCertIsFresh(leaf.certPem, ca.certPem, ['fd00:0:0:0:0:0:0:1', '10.0.0.5', '127.0.0.1', 'LOCALHOST']),
  ).toBe(true);
});

test('_servingCertIsFresh: a CA-leaf with a SAN the node no longer has is not fresh (drops the old name)', async () => {
  const ca = await generateCa('test CA');
  const leaf = await signLeaf({
    caCertPem: ca.certPem,
    caKeyPem: ca.keyPem,
    commonName: 'node',
    sans: ['localhost', 'alice.duckdns.org'],
  });
  expect(_test.servingCertIsFresh(leaf.certPem, ca.certPem, ['localhost'])).toBe(false);
});

test('_servingCertIsFresh: one address is not taken for a longer one that starts with it', async () => {
  const ca = await generateCa('test CA');
  const leaf = await signLeaf({
    caCertPem: ca.certPem,
    caKeyPem: ca.keyPem,
    commonName: 'node',
    sans: ['192.168.1.20'],
  });
  expect(_test.servingCertIsFresh(leaf.certPem, ca.certPem, ['192.168.1.2'])).toBe(false);
});

test('_servingCertIsFresh: a CA-leaf missing a desired SAN is not fresh (triggers re-sign)', async () => {
  const ca = await generateCa('test CA');
  const leaf = await signLeaf({ caCertPem: ca.certPem, caKeyPem: ca.keyPem, commonName: 'node', sans: ['localhost'] });
  expect(_test.servingCertIsFresh(leaf.certPem, ca.certPem, ['localhost', '203.0.113.9'])).toBe(false);
});

test('_servingCertIsFresh: unparseable input is not fresh', () => {
  expect(_test.servingCertIsFresh('garbage', 'garbage', ['x'])).toBe(false);
});

test('getCustomCaCert is null before a CA is generated', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  expect(await service.getCustomCaCert()).toBeNull();
});

test('ensureCustomCa generates + persists a personal CA named after the .idknet name (key encrypted at rest), idempotently', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();

  await service.ensureCustomCa();
  const caCert = await service.getCustomCaCert();
  expect(caCert).toContain('BEGIN CERTIFICATE');
  const { hash_domain: hashDomain } = (await service.getIdentity())!.contactCard;
  expect(new X509Certificate(caCert!).subject).toMatch(
    new RegExp(`^CN=${hashDomain}\\.idknet personal CA \\d{4} [0-9a-f]{4}\\nO=idk-net$`),
  );
  // The private key is stored encrypted, never as plaintext PEM.
  expect(mockDb._ca.keyEncrypted).toBeTruthy();
  expect(mockDb._ca.keyEncrypted).not.toContain('BEGIN');
  expect(mockDb._ca.keyIv).toBeTruthy();

  // Idempotent: a second call does not mint a new CA.
  await service.ensureCustomCa();
  expect(await service.getCustomCaCert()).toBe(caCert);
});

test('ensureIdentity makes the post-quantum key and node CA once, and getIdentity gives a v4 card and code text', async () => {
  const service = createIdentityService({
    db: mockDb,
    encryptionSecret: TEST_SECRET,
    nodeUrl: 'https://203.0.113.4:8443',
  });
  await service.ensureIdentity();
  const first = mockDb._stored.mldsaPublicKey;

  await service.ensureIdentity();
  const identity = await service.getIdentity();

  expect(mockDb._stored.mldsaPublicKey).toBe(first);
  expect(identity!.contactCard).toMatchObject({
    version: 4,
    mldsa_public_key: first,
    node_ca: mockDb._stored.nodeCaCertPem,
  });
  expect(identity!.codeText).toBe(`IDK4:${identity!.nodeCode};https://203.0.113.4:8443;my-node`);
});

test('getSignedCard opens with the node code, and signRequest signs with both keys', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  await service.ensureCustomCa();
  const identity = await service.getIdentity();
  const opened = await openSignedCard(await service.getSignedCard(), identity!.nodeCode);
  const headers = await service.signRequest('POST', '/x', 'b');
  const check = await verifyNodeRequest(
    'POST',
    '/x',
    'b',
    { signature: headers['X-IDK-Signature'], pqSignature: headers['X-IDK-Signature-PQ'] },
    { ed25519PublicKey: identity!.publicKey, mldsaPublicKey: identity!.contactCard.mldsa_public_key },
  );

  expect(opened.ok).toBe(true);
  expect(check.valid).toBe(true);
});

test('getNodeTls gives the node leaf for node.<hash>.idknet', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  const tls = await service.getNodeTls();

  expect(tls!.servername).toBe(`node.${mockDb._stored.hashDomain}.idknet`);
  expect(new X509Certificate(tls!.certPem).subjectAltName).toBe(`DNS:node.${mockDb._stored.hashDomain}.idknet`);
  expect(tls!.certPem).toBe(mockDb._stored.nodeLeafCertPem);
  expect(tls!.keyPem).toContain('PRIVATE KEY');
});

test('ensureIdentity gives a leaf for an old name a new leaf for node.<hash>.idknet, under the same node CA', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  const caCert = mockDb._stored.nodeCaCertPem!;
  const mldsaKey = mockDb._stored.mldsaPublicKey;

  // A node made when the leaf was for the bare `<hash>.idknet`.
  mockDb._stored.nodeLeafCertPem = generateNodeCa(`${mockDb._stored.hashDomain}.idknet`, 'x').leaf.certPem;

  await service.ensureIdentity();
  const leaf = new X509Certificate(mockDb._stored.nodeLeafCertPem!);

  expect(leaf.subjectAltName).toBe(`DNS:node.${mockDb._stored.hashDomain}.idknet`);
  expect(leaf.checkIssued(new X509Certificate(caCert))).toBe(true);
  expect(mockDb._stored.nodeCaCertPem).toBe(caCert);
  expect(mockDb._stored.mldsaPublicKey).toBe(mldsaKey);

  // A second boot keeps the leaf.
  const renamed = mockDb._stored.nodeLeafCertPem;
  await service.ensureIdentity();
  expect(mockDb._stored.nodeLeafCertPem).toBe(renamed);
});

test('setDuckdnsConfig encrypts the token at rest and getDuckdnsConfig roundtrips it', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();

  await service.setDuckdnsConfig({ hostname: 'mynode', token: 'super-secret-token-123' });

  // Token must not be stored in plaintext.
  expect(mockDb._stored.duckdnsTokenEncrypted).not.toContain('super-secret-token-123');
  expect(mockDb._stored.duckdnsTokenEncrypted).toBeTruthy();
  expect(mockDb._stored.duckdnsTokenIv).toBeTruthy();
  expect(mockDb._stored.duckdnsHostname).toBe('mynode');

  // Round-trip recovers the original.
  const config = await service.getDuckdnsConfig();
  expect(config).toEqual({ hostname: 'mynode', adminHostname: null, token: 'super-secret-token-123' });
});

test('the admin name is stored with Duck DNS, shows its LAN address after an update, and goes with a disconnect', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();

  await service.setDuckdnsConfig({ hostname: 'mynode', adminHostname: 'mynode-admin', token: 'abc-123' });
  expect((await service.getDuckdnsConfig())?.adminHostname).toBe('mynode-admin');
  expect((await service.getDuckdnsStatus())?.admin).toEqual({
    hostname: 'mynode-admin',
    ip: null,
    lastSuccessAt: null,
    lastError: null,
  });

  await service.recordDuckdnsAdminCheck({ success: false, error: 'KO' });
  expect((await service.getDuckdnsStatus())?.admin?.lastError).toBe('KO');

  await service.recordDuckdnsAdminCheck({ success: true, ip: '192.168.1.20' });
  const admin = (await service.getDuckdnsStatus())?.admin;
  expect(admin?.ip).toBe('192.168.1.20');
  expect(admin?.lastError).toBeNull();
  expect(admin?.lastSuccessAt).toBeInstanceOf(Date);

  await service.clearDuckdnsConfig();
  expect(await service.getDuckdnsStatus()).toBeNull();
  expect(mockDb._stored.duckdnsAdminHostname).toBeNull();
});

test('getDuckdnsConfig returns null when no config is stored', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  expect(await service.getDuckdnsConfig()).toBeNull();
});

test('clearDuckdnsConfig wipes all DuckDNS fields including status', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  await service.setDuckdnsConfig({ hostname: 'mynode', token: 'tok' });
  await service.recordDuckdnsCheck({ success: false, error: 'old error' });

  await service.clearDuckdnsConfig();

  expect(await service.getDuckdnsConfig()).toBeNull();
  expect(await service.getDuckdnsStatus()).toBeNull();
  expect(mockDb._stored.duckdnsLastError).toBeNull();
});

test('recordDuckdnsCheck (success) updates last_success_at and clears last_error', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  await service.setDuckdnsConfig({ hostname: 'mynode', token: 'tok' });

  await service.recordDuckdnsCheck({ success: false, error: 'KO from server' });
  expect(mockDb._stored.duckdnsLastError).toBe('KO from server');

  await service.recordDuckdnsCheck({ success: true });
  expect(mockDb._stored.duckdnsLastError).toBeNull();
  expect(mockDb._stored.duckdnsLastSuccessAt).toBeInstanceOf(Date);
});

test('getDuckdnsConfig throws when encryption secret is wrong', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  await service.setDuckdnsConfig({ hostname: 'mynode', token: 'secret-token' });

  const wrongService = createIdentityService({
    db: mockDb,
    encryptionSecret: 'wrong-secret-also-32-chars-or-more!!',
  });
  await expect(wrongService.getDuckdnsConfig()).rejects.toThrow();
});

test('setDuckdnsConfig clears any previously-saved manual nodeUrl', async () => {
  const service = createIdentityService({
    db: mockDb,
    encryptionSecret: TEST_SECRET,
    nodeUrl: 'https://localhost:8443',
    httpsPort: 8443,
  });
  await service.ensureIdentity();

  // Admin saved a manual Public Endpoint at some earlier point.
  await service.updateNodeUrl('https://example.com:8443');
  expect((await service.getIdentity())!.contactCard.endpoints[0]).toBe('https://example.com:8443');

  // Configure Duck DNS — the manual nodeUrl should clear, contact card should
  // start advertising the Duck DNS-derived URL.
  await service.setDuckdnsConfig({ hostname: 'mynode', token: 'tok' });
  expect(mockDb._stored.nodeUrl).toBeNull();

  const identity = await service.getIdentity();
  expect(identity!.contactCard.endpoints[0]).toBe('https://mynode.duckdns.org:8443');
});

test('manual nodeUrl saved after Duck DNS still overrides the Duck DNS-derived URL', async () => {
  const service = createIdentityService({
    db: mockDb,
    encryptionSecret: TEST_SECRET,
    nodeUrl: 'https://localhost:8443',
    httpsPort: 8443,
  });
  await service.ensureIdentity();
  await service.setDuckdnsConfig({ hostname: 'mynode', token: 'tok' });

  // Now admin overrides with a custom URL (e.g., reverse-proxied via Caddy).
  await service.updateNodeUrl('https://gateway.custom-domain.example:8443');

  const identity = await service.getIdentity();
  expect(identity!.contactCard.endpoints[0]).toBe('https://gateway.custom-domain.example:8443');
});

// --- The CA panel: key type, dates, and warnings ---

test('a new node gets a P-384 CA, and getCaInfo reports it with no warnings', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  await service.ensureCustomCa();

  const info = await service.getCaInfo();

  expect(info?.keyType).toBe('P-384');
  expect(info?.warnings).toEqual([]);
  expect(info!.notAfter.getTime()).toBeGreaterThan(Date.now());
});

test('prepareNextCa makes a P-384 CA with its own name, keeps the current CA and the card, and makes only one', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  await service.ensureCustomCa();
  const currentPem = await service.getCustomCaCert();
  const cardBefore = (await service.getIdentity())!.contactCard;

  const info = await service.prepareNextCa();
  const nextPem = await service.getNextCaCert();

  expect(info.keyType).toBe('P-384');
  expect(nextPem).not.toBeNull();
  expect(new X509Certificate(nextPem!).subject).not.toBe(new X509Certificate(currentPem!).subject);
  expect(await service.getCustomCaCert()).toBe(currentPem);
  expect((await service.getIdentity())!.contactCard).toEqual(cardBefore);
  // A second call returns the same CA.
  await service.prepareNextCa();
  expect(await service.getNextCaCert()).toBe(nextPem);
});

test('cancelNextCa deletes the next CA and keeps the current one', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  await service.ensureCustomCa();
  const currentPem = await service.getCustomCaCert();
  await service.prepareNextCa();

  await service.cancelNextCa();

  expect(await service.getNextCaInfo()).toBeNull();
  expect(await service.getNextCaCert()).toBeNull();
  expect(await service.getCustomCaCert()).toBe(currentPem);
});

async function serviceWithNextCa() {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  await service.ensureCustomCa();
  const oldPem = (await service.getCustomCaCert())!;
  await service.prepareNextCa();
  const newPem = (await service.getNextCaCert())!;
  return { service, oldPem, newPem };
}

test('switchToNextCa makes the new CA current, leaves the card alone, and signs a 30-day copy with the old CA', async () => {
  const { service, oldPem, newPem } = await serviceWithNextCa();

  const overlap = await service.switchToNextCa();

  expect(await service.getCustomCaCert()).toBe(newPem);
  expect(await service.getNextCaCert()).toBeNull();
  expect((await service.getIdentity())!.contactCard).not.toHaveProperty('tls_ca');
  const copy = new X509Certificate(overlap.crossSignedPem);
  expect(copy.subject).toBe(new X509Certificate(newPem).subject);
  expect(copy.verify(new X509Certificate(oldPem).publicKey)).toBe(true);
  const days = (overlap.endsAt.getTime() - Date.now()) / 86_400_000;
  expect(days).toBeGreaterThan(29.9);
  expect(days).toBeLessThanOrEqual(30);
  expect(await service.getCaOverlap()).toEqual(overlap);
});

test('the switch needs a new CA, and a second switch or a new CA waits for the overlap to end', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  await service.ensureCustomCa();
  await expect(service.switchToNextCa()).rejects.toThrow(CaStepError);

  await service.prepareNextCa();
  await service.switchToNextCa();

  await expect(service.prepareNextCa()).rejects.toThrow(CaStepError);
  await service.endCaOverlap();
  await service.prepareNextCa();
  expect(await service.getNextCaInfo()).not.toBeNull();
});

test('extendCaOverlap adds 30 days with a new copy, and endCaOverlap deletes the old CA', async () => {
  const { service } = await serviceWithNextCa();
  const first = await service.switchToNextCa();

  const extended = await service.extendCaOverlap();

  expect(extended.endsAt.getTime() - first.endsAt.getTime()).toBeGreaterThan(29.9 * 86_400_000);
  expect(extended.crossSignedPem).not.toBe(first.crossSignedPem);
  expect(extended.endsAt.getTime()).toBeLessThanOrEqual(extended.latestEnd.getTime());

  await service.endCaOverlap();

  expect(await service.getCaOverlap()).toBeNull();
  await expect(service.extendCaOverlap()).rejects.toThrow(CaStepError);
});

test('the reminder for the end of the overlap is stored, and an extension clears it for the new end', async () => {
  const { service } = await serviceWithNextCa();
  await service.switchToNextCa();

  expect((await service.getCaOverlap())?.remindedAt).toBeNull();

  await service.markCaOverlapReminded();

  expect((await service.getCaOverlap())?.remindedAt).toBeInstanceOf(Date);

  await service.extendCaOverlap();

  expect((await service.getCaOverlap())?.remindedAt).toBeNull();
});

test('getCaInfo is null before a CA exists', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();

  expect(await service.getCaInfo()).toBeNull();
});

test('a CA with an older key type gets the old-key-type warning', async () => {
  const { describeCaForOwner } = _test;
  // A P-256 certificate stands in for an older CA: only its key type matters here.
  const old = await generateSelfSignedCert({ commonName: 'old CA', validityDays: 3650 });

  expect(describeCaForOwner(old.certPem, new Date()).warnings).toEqual(['old-key-type', 'no-name-limit']);
});

test('a CA with no name limit gets the no-name-limit warning, and a new CA gets none', async () => {
  const { describeCaForOwner } = _test;
  const old = await generateCa('alice personal CA', 'P-384', false);
  const current = await generateCa('alice personal CA');

  expect(describeCaForOwner(old.certPem, new Date()).warnings).toEqual(['no-name-limit']);
  expect(describeCaForOwner(current.certPem, new Date()).warnings).toEqual([]);
});

test('a CA that runs out within a year gets the ends-soon warning', async () => {
  const { describeCaForOwner } = _test;
  const ca = await generateCa('alice personal CA');
  const notAfter = new X509Certificate(ca.certPem).validToDate;
  const now = new Date(notAfter.getTime() - 100 * 86_400_000);

  expect(describeCaForOwner(ca.certPem, now).warnings).toEqual(['ends-soon']);
});

test('an existing node keeps its CA, and its door certificate uses the same key type', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  await service.ensureCustomCa();
  const first = await service.getCustomCaCert();

  await service.ensureCustomCa();
  await service.ensureServingCert();

  expect(await service.getCustomCaCert()).toBe(first);
  const leaf = new X509Certificate((await service.getTlsCert())!.certPem);
  expect(leaf.publicKey.asymmetricKeyDetails?.namedCurve).toBe('secp384r1');
});

// --- Trust mode: easy (Let's Encrypt) or private (personal CA only) ---

test('a node starts in the private trust mode', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();

  expect(await service.getTrustMode()).toBe('private');
});

test('the easy trust mode needs a Duck DNS name', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();

  await expect(service.setTrustMode('easy')).rejects.toThrow(/Duck DNS/);
  expect(await service.getTrustMode()).toBe('private');

  await service.setDuckdnsConfig({ hostname: 'mynode', token: 'abc-123' });
  await service.setTrustMode('easy');

  expect(await service.getTrustMode()).toBe('easy');
});

test('disconnecting Duck DNS puts the node back in the private trust mode', async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  await service.setDuckdnsConfig({ hostname: 'mynode', token: 'abc-123' });
  await service.setTrustMode('easy');

  await service.clearDuckdnsConfig();

  expect(await service.getTrustMode()).toBe('private');
});

test("the Let's Encrypt status lists the names the stored certificate covers", async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  const ca = await generateCa('test');
  const leaf = await signLeaf({
    caCertPem: ca.certPem,
    caKeyPem: ca.keyPem,
    commonName: 'mynode.duckdns.org',
    sans: ['mynode.duckdns.org', 'mynode-admin.duckdns.org', '192.168.1.20'],
  });

  // The mock database does not store certificates, so put one in place.
  mockDb._stored!.letsencryptCertPem = leaf.certPem;

  expect((await service.getLetsEncryptStatus()).names).toEqual(['mynode.duckdns.org', 'mynode-admin.duckdns.org']);
});

test("the wildcard for the apps' public names is stored with its key encrypted, and Settings sees its names and error", async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();
  const ca = await generateCa('test');
  const wildcard = await signLeaf({
    caCertPem: ca.certPem,
    caKeyPem: ca.keyPem,
    commonName: '*.mynode.duckdns.org',
    sans: ['*.mynode.duckdns.org'],
  });
  const notAfter = new Date(Date.now() + 60 * 86_400_000);

  expect(await service.getLetsEncryptWildcardCert()).toBeNull();

  await service.recordLetsEncryptWildcardError('Duck DNS said no');
  // Settings shows the wildcard only in the easy mode.
  expect((await service.getLetsEncryptStatus()).wildcard).toBeNull();
  await service.setDuckdnsConfig({ hostname: 'mynode', token: 'abc-123' });
  await service.setTrustMode('easy');
  expect((await service.getLetsEncryptStatus()).wildcard?.lastError).toBe('Duck DNS said no');

  await service.saveLetsEncryptWildcardCert({ certPem: wildcard.certPem, keyPem: wildcard.keyPem, notAfter });

  expect(mockDb._stored!.letsencryptWildcardKeyEncrypted).not.toContain('PRIVATE KEY');
  expect(await service.getLetsEncryptWildcardCert()).toEqual({
    certPem: wildcard.certPem,
    keyPem: wildcard.keyPem,
    notAfter,
  });
  expect((await service.getLetsEncryptStatus()).wildcard).toMatchObject({
    names: ['*.mynode.duckdns.org'],
    notAfter,
    lastError: null,
  });
});

test("one rule for the easy mode: the apps' public names go under the Duck DNS name in the easy mode only", async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();

  expect(await service.getPublicAppDomain()).toBeNull();

  await service.setDuckdnsConfig({ hostname: 'MyNode', token: 'abc-123' });
  expect(await service.getPublicAppDomain()).toBeNull();

  await service.setTrustMode('easy');
  expect(await service.getPublicAppDomain()).toBe('mynode.duckdns.org');
  expect((await service.getEasyModeConfig())?.token).toBe('abc-123');

  await service.setTrustMode('private');
  expect(await service.getPublicAppDomain()).toBeNull();
  expect(await service.getEasyModeConfig()).toBeNull();

  await service.setTrustMode('easy');
  await service.clearDuckdnsConfig();
  expect(await service.getPublicAppDomain()).toBeNull();
});

test("signFriendLeaf signs a certificate for exactly the friend's names, with the current CA", async () => {
  const service = createIdentityService({ db: mockDb, encryptionSecret: TEST_SECRET });
  await service.ensureIdentity();

  expect(await service.signFriendLeaf('bbbb2222')).toBeNull(); // no CA yet

  await service.ensureCustomCa();
  const leaf = (await service.signFriendLeaf('bbbb2222'))!;
  const cert = new X509Certificate(leaf.certPem);
  const caPem = (await service.getCustomCaCert())!;

  expect(cert.subjectAltName).toBe('DNS:bbbb2222.idknet, DNS:*.bbbb2222.idknet');
  expect(cert.verify(new X509Certificate(caPem).publicKey)).toBe(true);
  expect(leaf.caCertPem).toBe(caPem);
  expect(cert.checkPrivateKey(createPrivateKey(leaf.keyPem))).toBe(true);
});
