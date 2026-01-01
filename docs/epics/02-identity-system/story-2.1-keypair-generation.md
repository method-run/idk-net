# Story 2.1: Ed25519 Key Pair Generation

**Epic:** 02 - Identity System
**Estimated Effort:** 0.5 days

---

## Description

Implement cryptographic key pair generation using Ed25519. This creates the foundation for node identity - each node has a unique public/private key pair.

---

## Approach: TDD

1. Write test for key generation → Red
2. Implement generator → Green
3. Write test for deterministic generation (with seed) → Red
4. Add seeded generation → Green
5. Write test for key format → verify spec compliance

---

## Interface Requirements

```typescript
// src/identity/keys.ts

export interface KeyPair {
  publicKey: Uint8Array;   // 32 bytes
  privateKey: Uint8Array;  // 64 bytes (includes public key)
}

export interface FormattedKeyPair {
  publicKey: string;       // "ed25519:base64..."
  privateKey: Uint8Array;  // Raw bytes (never stringify)
}

/**
 * Generate a new random Ed25519 key pair.
 */
export function generateKeyPair(): Promise<KeyPair>;

/**
 * Generate a deterministic key pair from a seed.
 * Useful for testing - same seed = same keys.
 */
export function generateKeyPairFromSeed(seed: Uint8Array): Promise<KeyPair>;

/**
 * Format public key for display/storage.
 * Format: "ed25519:" + base64(publicKey)
 */
export function formatPublicKey(publicKey: Uint8Array): string;

/**
 * Parse a formatted public key back to bytes.
 * Throws if format is invalid.
 */
export function parsePublicKey(formatted: string): Uint8Array;
```

---

## Tests (TDD)

```typescript
// src/identity/keys.test.ts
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
  });

  describe('formatPublicKey', () => {
    it('formats as ed25519:base64', async () => {
      const kp = await generateKeyPair();
      const formatted = formatPublicKey(kp.publicKey);

      expect(formatted).toMatch(/^ed25519:[A-Za-z0-9+/=]+$/);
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
      expect(() => parsePublicKey('rsa:abc123')).toThrow();
    });

    it('throws on invalid base64', () => {
      expect(() => parsePublicKey('ed25519:not-valid-base64!!!')).toThrow();
    });
  });
});
```

---

## Implementation Notes

**Library:** Use `@noble/ed25519`
- Pure JavaScript, no native dependencies
- Audited by security professionals
- Works in Node.js and browsers

```typescript
import * as ed from '@noble/ed25519';

export async function generateKeyPair(): Promise<KeyPair> {
  const privateKey = ed.utils.randomPrivateKey();
  const publicKey = await ed.getPublicKeyAsync(privateKey);
  return { publicKey, privateKey };
}
```

---

## Acceptance Criteria

- [ ] `generateKeyPair()` creates valid Ed25519 keys
- [ ] `generateKeyPairFromSeed()` is deterministic
- [ ] Public key format is `ed25519:base64...`
- [ ] `parsePublicKey()` reverses `formatPublicKey()`
- [ ] Invalid formats throw descriptive errors
- [ ] Private key is never logged or stringified
