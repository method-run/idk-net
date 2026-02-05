import { test, expect, beforeEach, afterEach, vi } from 'vitest';
import { createGuestbookDb } from './guestbook-db.js';

test('createGuestbookDb returns object with getAllEntries and createEntry', () => {
  // Shape test only — real DB integration tested via e2e
  const fakeDb = {} as any;
  const guestbookDb = createGuestbookDb(fakeDb);
  expect(typeof guestbookDb.getAllEntries).toBe('function');
  expect(typeof guestbookDb.createEntry).toBe('function');
});

test('createEntry stores peerPublicKey for peer entries', async () => {
  const mockEntry = {
    id: 'test-id',
    author: 'alice-node',
    body: 'Hello',
    source: 'peer',
    peerPublicKey: 'ed25519:abc123',
    createdAt: new Date(),
  };
  const mockDb = {
    insert: vi.fn().mockReturnValue({
      values: vi.fn().mockReturnValue({
        returning: vi.fn().mockResolvedValue([mockEntry]),
      }),
    }),
  };
  const guestbookDb = createGuestbookDb(mockDb as any);

  const entry = await guestbookDb.createEntry('alice-node', 'Hello', 'peer', 'ed25519:abc123');

  expect(entry.peerPublicKey).toBe('ed25519:abc123');
  expect(mockDb.insert).toHaveBeenCalled();
});

test('createEntry stores null peerPublicKey for local entries', async () => {
  const mockEntry = {
    id: 'test-id',
    author: 'alice',
    body: 'Hello',
    source: 'local',
    peerPublicKey: null,
    createdAt: new Date(),
  };
  const mockDb = {
    insert: vi.fn().mockReturnValue({
      values: vi.fn().mockReturnValue({
        returning: vi.fn().mockResolvedValue([mockEntry]),
      }),
    }),
  };
  const guestbookDb = createGuestbookDb(mockDb as any);

  const entry = await guestbookDb.createEntry('alice', 'Hello', 'local', null);

  expect(entry.peerPublicKey).toBeNull();
});
