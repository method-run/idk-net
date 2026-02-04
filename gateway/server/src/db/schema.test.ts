import { test, expect } from 'vitest';
import { ownerCredentials } from './schema.js';

test('ownerCredentials table has expected columns', () => {
  const columns = Object.keys(ownerCredentials);
  expect(columns).toContain('id');
  expect(columns).toContain('username');
  expect(columns).toContain('passwordHash');
  expect(columns).toContain('createdAt');
});
