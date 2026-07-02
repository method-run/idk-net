import { test, expect } from 'vitest';
import { resolveSecret, isDevEnvironment, _test } from './secrets.js';

const strong = 'a'.repeat(_test.MIN_SECRET_LENGTH);

test('accepts a strong secret in production', () => {
  expect(resolveSecret('JWT_SECRET', strong, { isDev: false })).toBe(strong);
});

test('trims surrounding whitespace', () => {
  expect(resolveSecret('JWT_SECRET', `  ${strong}  `, { isDev: false })).toBe(strong);
});

test('throws in production when the secret is missing', () => {
  expect(() => resolveSecret('JWT_SECRET', undefined, { isDev: false })).toThrow(/not set/);
  expect(() => resolveSecret('JWT_SECRET', '', { isDev: false })).toThrow(/not set/);
  expect(() => resolveSecret('JWT_SECRET', '   ', { isDev: false })).toThrow(/not set/);
});

test('throws in production for every known default', () => {
  for (const def of _test.KNOWN_DEFAULTS) {
    expect(() => resolveSecret('JWT_SECRET', def, { isDev: false })).toThrow(/well-known default/);
  }
});

test('throws in production when the secret is too short', () => {
  const short = 'a'.repeat(_test.MIN_SECRET_LENGTH - 1);
  expect(() => resolveSecret('JWT_SECRET', short, { isDev: false })).toThrow(/at least/);
});

test('accepts a strong secret exactly at the minimum length', () => {
  expect(resolveSecret('JWT_SECRET', strong, { isDev: false })).toBe(strong);
});

test('dev mode tolerates a missing secret with a fixed dev value', () => {
  const resolved = resolveSecret('JWT_SECRET', undefined, { isDev: true });
  expect(resolved).toContain('dev-insecure');
  expect(resolved).toContain('JWT_SECRET');
});

test('dev mode tolerates a known default and a short secret', () => {
  expect(resolveSecret('JWT_SECRET', 'change-me-in-production-minimum-32-chars', { isDev: true })).toBeTruthy();
  expect(resolveSecret('JWT_SECRET', 'short', { isDev: true })).toBe('short');
});

test('the error message points at openssl rand -hex 32', () => {
  expect(() => resolveSecret('JWT_SECRET', undefined, { isDev: false })).toThrow(/openssl rand/);
});

test('isDevEnvironment reads IDK_DEV and NODE_ENV', () => {
  expect(isDevEnvironment({ IDK_DEV: '1' })).toBe(true);
  expect(isDevEnvironment({ NODE_ENV: 'development' })).toBe(true);
  expect(isDevEnvironment({ NODE_ENV: 'test' })).toBe(true);
  expect(isDevEnvironment({ NODE_ENV: 'production' })).toBe(false);
  expect(isDevEnvironment({})).toBe(false);
});
