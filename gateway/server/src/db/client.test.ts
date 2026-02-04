import { test, expect } from 'vitest';
import { createDbClient } from './client.js';

test('createDbClient returns a drizzle database instance', () => {
  // Use a dummy URL; we're testing the factory returns the right shape,
  // not that it connects. Connection is tested in integration/e2e.
  const { db, close } = createDbClient('postgres://localhost:5432/test');
  expect(db).toBeDefined();
  expect(typeof close).toBe('function');
});
