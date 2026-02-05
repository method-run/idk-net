// gateway/server/src/crypto/hash.test.ts
import { test, expect } from 'vitest';
import { hashBody } from './hash.js';

test('hashBody returns SHA-256 hex hash of string', () => {
  const result = hashBody('hello');
  // SHA-256 of "hello" is well-known
  expect(result).toBe('2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
});

test('hashBody treats null as empty string', () => {
  const result = hashBody(null);
  // SHA-256 of empty string
  expect(result).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
});

test('hashBody treats empty string same as null', () => {
  expect(hashBody('')).toBe(hashBody(null));
});
