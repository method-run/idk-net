import { test, expect } from 'vitest';
import { createTrustStoreDb } from './trust-store-db.js';

test('createTrustStoreDb returns object with expected methods', () => {
  const fakeDb = {} as any;
  const trustStoreDb = createTrustStoreDb(fakeDb);
  expect(typeof trustStoreDb.listPeers).toBe('function');
  expect(typeof trustStoreDb.addPeer).toBe('function');
  expect(typeof trustStoreDb.updatePeer).toBe('function');
  expect(typeof trustStoreDb.removePeer).toBe('function');
  expect(typeof trustStoreDb.getPeerById).toBe('function');
  expect(typeof trustStoreDb.getPeerByPublicKey).toBe('function');
  expect(typeof trustStoreDb.getPeerByHashDomain).toBe('function');
});
