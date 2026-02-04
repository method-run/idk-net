import { test, expect } from 'vitest';
import { ownerCredentials, nodeIdentity, trustedPeers } from './schema.js';

test('ownerCredentials table has expected columns', () => {
  const columns = Object.keys(ownerCredentials);
  expect(columns).toContain('id');
  expect(columns).toContain('username');
  expect(columns).toContain('passwordHash');
  expect(columns).toContain('createdAt');
});

test('nodeIdentity table has expected columns', () => {
  const columns = Object.keys(nodeIdentity);
  expect(columns).toContain('id');
  expect(columns).toContain('nickname');
  expect(columns).toContain('publicKey');
  expect(columns).toContain('privateKeyEncrypted');
  expect(columns).toContain('encryptionIv');
  expect(columns).toContain('createdAt');
});

test('trustedPeers table has expected columns', () => {
  const columns = Object.keys(trustedPeers);
  expect(columns).toContain('id');
  expect(columns).toContain('nickname');
  expect(columns).toContain('publicKey');
  expect(columns).toContain('endpoints');
  expect(columns).toContain('status');
  expect(columns).toContain('notes');
  expect(columns).toContain('addedAt');
  expect(columns).toContain('lastSeen');
});
