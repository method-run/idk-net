import { test, expect } from 'vitest';
import { createIdentityDb } from './identity-db.js';

test('createIdentityDb returns object with expected methods', () => {
  const fakeDb = {} as any;
  const identityDb = createIdentityDb(fakeDb);
  expect(typeof identityDb.getIdentity).toBe('function');
  expect(typeof identityDb.createIdentity).toBe('function');
  expect(typeof identityDb.updateNickname).toBe('function');
});
