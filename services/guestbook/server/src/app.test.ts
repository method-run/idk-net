import { test, expect } from 'vitest';
import { buildApp } from './app.js';

test('GET / returns 200 with hello message', async () => {
  const app = buildApp();

  const response = await app.inject({
    method: 'GET',
    url: '/',
  });

  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ message: 'Hello from Guestbook' });
});
