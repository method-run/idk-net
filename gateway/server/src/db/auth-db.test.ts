import { test, expect } from 'vitest';
import { createAuthDb } from './auth-db.js';

test('createAuthDb returns object with expected methods', () => {
  // Mock drizzle db — just check the shape
  const mockDb = {} as any;
  const authDb = createAuthDb(mockDb);

  expect(typeof authDb.getCredentials).toBe('function');
  expect(typeof authDb.createCredentials).toBe('function');
});
