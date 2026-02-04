import { test, expect, beforeEach } from 'vitest';
import { createIdentityService, type IdentityDb } from './service.js';

const TEST_SECRET = 'test-secret-minimum-32-characters-long!!';

function createMockDb(): IdentityDb & { _stored: any } {
  let stored: { nickname: string; publicKey: string; privateKeyEncrypted: string; encryptionIv: string } | null = null;
  return {
    get _stored() { return stored; },
    async getIdentity() {
      return stored;
    },
    async createIdentity(data) {
      stored = { ...data };
    },
    async updateNickname(nickname: string) {
      if (stored) stored.nickname = nickname;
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
  expect(identity!.contactCard.version).toBe(1);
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
