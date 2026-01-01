import { describe, it, expect } from 'vitest';
import { encryptPrivateKey, decryptPrivateKey } from './crypto';

describe('Private Key Encryption', () => {
  const testSecret = 'test-server-secret-at-least-32-chars';
  const testPrivateKey = new Uint8Array(64).fill(42);

  describe('encryptPrivateKey', () => {
    it('returns encrypted data and IV', () => {
      const result = encryptPrivateKey(testPrivateKey, testSecret);

      expect(result.encrypted).toBeDefined();
      expect(result.iv).toBeDefined();
      expect(typeof result.encrypted).toBe('string');
      expect(typeof result.iv).toBe('string');
    });

    it('produces different ciphertext each time (random IV)', () => {
      const result1 = encryptPrivateKey(testPrivateKey, testSecret);
      const result2 = encryptPrivateKey(testPrivateKey, testSecret);

      expect(result1.encrypted).not.toBe(result2.encrypted);
      expect(result1.iv).not.toBe(result2.iv);
    });

    it('encrypted data is longer than plaintext (includes auth tag)', () => {
      const result = encryptPrivateKey(testPrivateKey, testSecret);
      const encryptedBytes = Buffer.from(result.encrypted, 'base64');

      // Should be plaintext + 16 byte auth tag
      expect(encryptedBytes.length).toBe(testPrivateKey.length + 16);
    });
  });

  describe('decryptPrivateKey', () => {
    it('round-trips with encryptPrivateKey', () => {
      const encrypted = encryptPrivateKey(testPrivateKey, testSecret);
      const decrypted = decryptPrivateKey(encrypted, testSecret);

      expect(decrypted).toEqual(testPrivateKey);
    });

    it('throws with wrong secret', () => {
      const encrypted = encryptPrivateKey(testPrivateKey, testSecret);

      expect(() => decryptPrivateKey(encrypted, 'wrong-secret')).toThrow();
    });

    it('throws with corrupted ciphertext', () => {
      const encrypted = encryptPrivateKey(testPrivateKey, testSecret);

      // Corrupt the ciphertext
      const corrupted = {
        ...encrypted,
        encrypted: encrypted.encrypted.slice(0, -4) + 'XXXX',
      };

      expect(() => decryptPrivateKey(corrupted, testSecret)).toThrow();
    });

    it('throws with wrong IV', () => {
      const encrypted = encryptPrivateKey(testPrivateKey, testSecret);
      const anotherEncrypted = encryptPrivateKey(testPrivateKey, testSecret);

      // Use IV from a different encryption
      const mismatched = {
        ...encrypted,
        iv: anotherEncrypted.iv,
      };

      expect(() => decryptPrivateKey(mismatched, testSecret)).toThrow();
    });
  });
});
