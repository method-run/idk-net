import { test, expect } from 'vitest';
import { hashPassword, verifyPassword } from './password.js';

test('hashPassword returns a string that is not the original password', async () => {
  const hash = await hashPassword('test-password');
  expect(typeof hash).toBe('string');
  expect(hash).not.toBe('test-password');
  expect(hash.length).toBeGreaterThan(0);
});

test('verifyPassword returns true for correct password', async () => {
  const hash = await hashPassword('correct-password');
  const result = await verifyPassword('correct-password', hash);
  expect(result).toBe(true);
});

test('verifyPassword returns false for wrong password', async () => {
  const hash = await hashPassword('correct-password');
  const result = await verifyPassword('wrong-password', hash);
  expect(result).toBe(false);
});
