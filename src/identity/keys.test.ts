import { describe, it, expect } from 'vitest';
import {
  generateKeyPair,
  generateKeyPairFromSeed,
  formatPublicKey,
  parsePublicKey,
} from './keys';

describe('Key Generation', () => {
  describe('generateKeyPair', () => {
    it('generates valid key pair', async () => {
      const keyPair = await generateKeyPair();

      expect(keyPair.publicKey).toBeInstanceOf(Uint8Array);
      expect(keyPair.privateKey).toBeInstanceOf(Uint8Array);
      expect(keyPair.publicKey.length).toBe(32);
      expect(keyPair.privateKey.length).toBe(64);
    });

    it('generates unique keys each time', async () => {
      const kp1 = await generateKeyPair();
      const kp2 = await generateKeyPair();

      expect(kp1.publicKey).not.toEqual(kp2.publicKey);
    });
  });

  describe('generateKeyPairFromSeed', () => {
    it('generates same keys for same seed', async () => {
      const seed = new Uint8Array(32).fill(42);

      const kp1 = await generateKeyPairFromSeed(seed);
      const kp2 = await generateKeyPairFromSeed(seed);

      expect(kp1.publicKey).toEqual(kp2.publicKey);
      expect(kp1.privateKey).toEqual(kp2.privateKey);
    });

    it('generates different keys for different seeds', async () => {
      const seed1 = new Uint8Array(32).fill(1);
      const seed2 = new Uint8Array(32).fill(2);

      const kp1 = await generateKeyPairFromSeed(seed1);
      const kp2 = await generateKeyPairFromSeed(seed2);

      expect(kp1.publicKey).not.toEqual(kp2.publicKey);
    });

    it('requires 32-byte seed', async () => {
      const shortSeed = new Uint8Array(16);
      await expect(generateKeyPairFromSeed(shortSeed)).rejects.toThrow('32 bytes');
    });
  });

  describe('formatPublicKey', () => {
    it('formats as ed25519:base64', async () => {
      const kp = await generateKeyPair();
      const formatted = formatPublicKey(kp.publicKey);

      expect(formatted).toMatch(/^ed25519:[A-Za-z0-9+/=]+$/);
    });

    it('produces consistent output', async () => {
      const seed = new Uint8Array(32).fill(99);
      const kp = await generateKeyPairFromSeed(seed);

      const formatted1 = formatPublicKey(kp.publicKey);
      const formatted2 = formatPublicKey(kp.publicKey);

      expect(formatted1).toBe(formatted2);
    });
  });

  describe('parsePublicKey', () => {
    it('round-trips with formatPublicKey', async () => {
      const kp = await generateKeyPair();
      const formatted = formatPublicKey(kp.publicKey);
      const parsed = parsePublicKey(formatted);

      expect(parsed).toEqual(kp.publicKey);
    });

    it('throws on invalid prefix', () => {
      expect(() => parsePublicKey('rsa:abc123')).toThrow('ed25519:');
    });

    it('throws on missing prefix', () => {
      expect(() => parsePublicKey('abc123')).toThrow('ed25519:');
    });

    it('throws on invalid base64', () => {
      expect(() => parsePublicKey('ed25519:not-valid-base64!!!')).toThrow('base64');
    });

    it('throws on wrong key length', () => {
      // Valid base64 but wrong length
      const shortKey = Buffer.from('tooshort').toString('base64');
      expect(() => parsePublicKey(`ed25519:${shortKey}`)).toThrow('32 bytes');
    });
  });
});
