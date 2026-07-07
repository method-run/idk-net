import { test, expect } from 'vitest';
import { resolveJwtSecret, _test } from './secrets.js';

const strong = 'a'.repeat(_test.MIN_SECRET_LENGTH);
const prod = { NODE_ENV: 'production' } as NodeJS.ProcessEnv;

test('accepts a strong secret in production', () => {
  expect(resolveJwtSecret(strong, prod)).toBe(strong);
});

test('throws in production on missing / known-default / too-short', () => {
  expect(() => resolveJwtSecret(undefined, prod)).toThrow(/missing/i);
  for (const d of _test.KNOWN_DEFAULTS) {
    expect(() => resolveJwtSecret(d, prod)).toThrow();
  }
  expect(() => resolveJwtSecret('a'.repeat(_test.MIN_SECRET_LENGTH - 1), prod)).toThrow(/32/);
});

test('dev tolerates a missing/weak secret with a fixed value', () => {
  expect(resolveJwtSecret(undefined, { IDK_DEV: '1' } as NodeJS.ProcessEnv)).toContain('dev-insecure');
  expect(resolveJwtSecret('short', { NODE_ENV: 'test' } as NodeJS.ProcessEnv)).toBe('short');
});

test('the error points at openssl rand -hex 32', () => {
  expect(() => resolveJwtSecret(undefined, prod)).toThrow(/openssl rand/);
});

test('rejects the JWT defaults the gateway also ships (drift guard)', () => {
  // These are the values usable as the SHARED IDK_JWT_SECRET; the guestbook verifies
  // the same owner cookies, so it must reject them too — see
  // gateway/server/src/secrets.ts KNOWN_DEFAULTS. If a gateway JWT default is added
  // without mirroring it here, this test should be extended (and will catch removals).
  for (const shared of [
    'change-me-in-production-minimum-32-chars',
    'change-me-in-production-minimum-32-chars!!',
    'change-me-to-something-random-and-long',
  ]) {
    expect(_test.KNOWN_DEFAULTS.has(shared)).toBe(true);
    expect(() => resolveJwtSecret(shared, prod)).toThrow();
  }
});
