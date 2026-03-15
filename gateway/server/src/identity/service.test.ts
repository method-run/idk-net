import { test, expect, beforeEach } from 'vitest';
import { createIdentityService, type IdentityDb } from './service.js';
import { verifySignature } from '../crypto/verification.js';
import { computeHashDomain } from '../crypto/hash-domain.js';

const TEST_SECRET = 'test-secret-minimum-32-characters-long!!';

function createMockDb(): IdentityDb & { _stored: any } {
  let stored: { nickname: string; publicKey: string; hashDomain: string; privateKeyEncrypted: string; encryptionIv: string; nodeUrl: string | null } | null = null;
  return {
    get _stored() { return stored; },
    async getIdentity() {
      return stored;
    },
    async createIdentity(data) {
      stored = { ...data, nodeUrl: null };
    },
    async updateNickname(nickname: string) {
      if (stored) stored.nickname = nickname;
    },
    async updateNodeUrl(nodeUrl: string) {
      if (stored) stored.nodeUrl = nodeUrl;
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
  expect(identity!.contactCard.version).toBe(2);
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

  const result = await verifySignature(
    'POST',
    '/test',
    body,
    headers['X-IDK-Signature'],
    headers['X-IDK-PublicKey'],
  );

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
  const wrongService = createIdentityService({ db: dedicatedDb, encryptionSecret: jwtSecret, nodeUrl: 'http://localhost:8080' });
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
