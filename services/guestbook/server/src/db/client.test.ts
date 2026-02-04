import { test, expect } from 'vitest';
import { createDbClient } from './client.js';

test('createDbClient returns db and close function', () => {
  const client = createDbClient('postgres://localhost:5432/test');
  expect(client).toHaveProperty('db');
  expect(client).toHaveProperty('close');
  expect(typeof client.close).toBe('function');
});
