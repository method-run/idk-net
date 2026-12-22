import { test, expect } from 'vitest';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { ownerCredentials, nodeIdentity, services, trustedPeers } from './schema.js';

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

test('services table keeps a refuse list for friends with each service; null means the default for its kind', () => {
  const column = getTableConfig(services).columns.find((c) => c.name === 'friend_refused_paths');

  expect(column).toBeDefined();
  expect(column!.notNull).toBe(false);
  expect(column!.hasDefault).toBe(false);
});
