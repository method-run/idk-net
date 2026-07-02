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
