import { test, expect } from 'vitest';
import { _test } from './services-db.js';

const { isUniqueViolation } = _test;

test("reads Postgres's unique-violation code, also when Drizzle wraps the error", () => {
  expect(isUniqueViolation({ code: '23505' })).toBe(true);
  expect(isUniqueViolation({ cause: { code: '23505' } })).toBe(true);
  expect(isUniqueViolation({ code: '23503' })).toBe(false);
  expect(isUniqueViolation(null)).toBe(false);
});
