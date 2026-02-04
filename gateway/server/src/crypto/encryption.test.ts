import { test, expect } from 'vitest';
import { encryptPrivateKey, decryptPrivateKey } from './encryption.js';

const TEST_SECRET = 'test-secret-minimum-32-characters-long!!';

test('encrypt then decrypt round-trips correctly', () => {
  const privateKey = new Uint8Array(64).fill(42);
  const encrypted = encryptPrivateKey(privateKey, TEST_SECRET);

  expect(encrypted).toHaveProperty('encrypted');
  expect(encrypted).toHaveProperty('iv');
  expect(typeof encrypted.encrypted).toBe('string');
  expect(typeof encrypted.iv).toBe('string');

  const decrypted = decryptPrivateKey(encrypted, TEST_SECRET);
  expect(Buffer.from(decrypted)).toEqual(Buffer.from(privateKey));
});

test('encrypting same key twice produces different ciphertext', () => {
  const privateKey = new Uint8Array(64).fill(42);
  const enc1 = encryptPrivateKey(privateKey, TEST_SECRET);
  const enc2 = encryptPrivateKey(privateKey, TEST_SECRET);
  expect(enc1.encrypted).not.toBe(enc2.encrypted);
  expect(enc1.iv).not.toBe(enc2.iv);
});

test('decryption with wrong secret throws', () => {
  const privateKey = new Uint8Array(64).fill(42);
  const encrypted = encryptPrivateKey(privateKey, TEST_SECRET);
  expect(() => decryptPrivateKey(encrypted, 'wrong-secret-that-is-also-long-enough!!')).toThrow();
});
