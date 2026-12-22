import { test, expect } from 'vitest';
import { computeHashDomain } from './hash-domain.js';

test('computeHashDomain returns 8 hex chars', () => {
  const result = computeHashDomain('ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=');
  expect(result).toMatch(/^[0-9a-f]{8}$/);
});

test('computeHashDomain is deterministic', () => {
  const key = 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
  expect(computeHashDomain(key)).toBe(computeHashDomain(key));
});

test('computeHashDomain produces different hashes for different keys', () => {
  const a = computeHashDomain('ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=');
  const b = computeHashDomain('ed25519:AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=');
  expect(a).not.toBe(b);
});

// The messenger finds a friend's hash domain from the key with its own copy of this
// function (services/messenger/server/src/hash-domain.ts). Its test pins the same pair.
test('computeHashDomain gives the value the messenger pins', () => {
  expect(computeHashDomain('ed25519:BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=')).toBe('4bb06f8e');
});
