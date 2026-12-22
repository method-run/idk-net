import { test, expect, beforeAll, afterAll } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { buildApp } from './app.js';
import type { MessengerDb } from './types.js';

const JWT_SECRET = 'test-secret-minimum-32-characters-long!!';

let staticDir: string;

// Each method fails the way a database can, with text that must never reach the caller.
const failingDb = new Proxy({} as MessengerDb, {
  get: () => async () => {
    throw new Error('relation "messages" does not exist');
  },
});

function build() {
  return buildApp({ jwtSecret: JWT_SECRET, staticDir, messengerDb: failingDb, logger: false });
}

beforeAll(async () => {
  staticDir = await mkdtemp(join(tmpdir(), 'messenger-static-'));
  await writeFile(join(staticDir, 'index.html'), '<h1>Messenger</h1>');
});

afterAll(async () => {
  await rm(staticDir, { recursive: true });
});

test('GET / serves the page with no sign-in, with a content security policy', async () => {
  const app = build();

  const response = await app.inject({ method: 'GET', url: '/' });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.body).toContain('Messenger');
  expect(response.headers['content-security-policy']).toBe("default-src 'self'; frame-ancestors 'none'");
});

test('GET of a page route serves index.html, so a reload on a conversation works', async () => {
  const app = build();

  const response = await app.inject({ method: 'GET', url: '/chat/abcd1234' });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.body).toContain('Messenger');
});

test('the API needs a sign-in', async () => {
  const app = build();

  const response = await app.inject({ method: 'GET', url: '/conversations' });

  await app.close();
  expect(response.statusCode).toBe(401);
  expect(response.headers['content-security-policy']).toBeDefined();
});

test('a database error gives plain text, never the database message', async () => {
  const app = build();
  await app.ready();

  const response = await app.inject({
    method: 'GET',
    url: '/conversations/abcd1234/messages',
    cookies: { idk_session: app.jwt.sign({ username: 'owner' }) },
  });

  await app.close();
  expect(response.statusCode).toBe(500);
  expect(response.json()).toEqual({ error: 'The request failed' });
});

test('a request error keeps its own status, such as bad JSON', async () => {
  const app = build();
  await app.ready();

  const response = await app.inject({
    method: 'POST',
    url: '/conversations/abcd1234/messages',
    headers: { 'content-type': 'application/json' },
    cookies: { idk_session: app.jwt.sign({ username: 'owner' }) },
    payload: '{not json',
  });

  await app.close();
  expect(response.statusCode).toBe(400);
});
