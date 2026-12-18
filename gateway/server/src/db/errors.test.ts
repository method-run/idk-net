import { test, expect } from 'vitest';
import { isUniqueViolation } from './errors.js';

test("reads Postgres's unique-violation code, also when Drizzle wraps the error", () => {
  expect(isUniqueViolation({ code: '23505' })).toBe(true);
  expect(isUniqueViolation({ cause: { code: '23505' } })).toBe(true);
  expect(isUniqueViolation({ code: '23503' })).toBe(false);
  expect(isUniqueViolation(null)).toBe(false);
});

test('with a constraint name, tells only for that constraint', () => {
  const err = { cause: { code: '23505', constraint_name: 'trusted_peers_hash_domain_unique' } };

  expect(isUniqueViolation(err, 'trusted_peers_hash_domain_unique')).toBe(true);
  expect(isUniqueViolation(err, 'trusted_peers_public_key_unique')).toBe(false);
});
