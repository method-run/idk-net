import { test, expect } from 'vitest';
import { hashDomainOf } from './hash-domain.js';

// computeHashDomain in gateway/server/src/crypto/hash-domain.ts gives 4bb06f8e for this key.
// The gateway's test pins the same pair, so the two can not drift apart.
const KEY = 'ed25519:BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=';

test('gives the same hash domain as the gateway', () => {
  expect(hashDomainOf(KEY)).toBe('4bb06f8e');
});

test('gives null for a key that is not an ed25519 key of 32 bytes', () => {
  expect(hashDomainOf('rsa:BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=')).toBeNull();
  expect(hashDomainOf('ed25519:BwcH')).toBeNull();
  expect(hashDomainOf('ed25519:not base64!')).toBeNull();
});
