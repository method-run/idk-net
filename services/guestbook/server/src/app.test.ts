import { test, expect, beforeAll, afterAll } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { buildApp } from './app.js';
import type { GuestbookDb } from './routes.js';

const JWT_SECRET = 'test-secret-minimum-32-characters-long!!';

let staticDir: string;

function createMockDb(): GuestbookDb {
  const entries: Array<{
    id: string;
    author: string;
    body: string;
    source: string;
    peerPublicKey: string | null;
    createdAt: Date;
  }> = [];
  return {
    async getAllEntries() {
      return [...entries].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    },
    async createEntry(author: string, body: string, source: string, peerPublicKey: string | null) {
      const entry = { id: crypto.randomUUID(), author, body, source, peerPublicKey, createdAt: new Date() };
      entries.push(entry);
      return entry;
    },
  };
}

beforeAll(async () => {
  staticDir = await mkdtemp(join(tmpdir(), 'guestbook-static-'));
  await writeFile(join(staticDir, 'index.html'), '<h1>Guestbook</h1>');
});

afterAll(async () => {
  await rm(staticDir, { recursive: true });
});

test('GET / serves static index.html without auth', async () => {
  const app = buildApp({
    jwtSecret: JWT_SECRET,
    staticDir,
    guestbookDb: createMockDb(),
  });

  const response = await app.inject({ method: 'GET', url: '/' });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.body).toContain('Guestbook');
});

test('GET /entries without auth returns 401', async () => {
  const app = buildApp({
    jwtSecret: JWT_SECRET,
    staticDir,
    guestbookDb: createMockDb(),
  });

  const response = await app.inject({ method: 'GET', url: '/entries' });

  await app.close();
  expect(response.statusCode).toBe(401);
});

test('GET /unknown-path serves index.html (SPA fallback)', async () => {
  const app = buildApp({
    jwtSecret: JWT_SECRET,
    staticDir,
    guestbookDb: createMockDb(),
  });

  const response = await app.inject({ method: 'GET', url: '/some/client/route' });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.body).toContain('Guestbook');
});

test('POST /entries with valid JWT creates entry', async () => {
  const app = buildApp({
    jwtSecret: JWT_SECRET,
    staticDir,
    guestbookDb: createMockDb(),
  });

  await app.ready();
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    cookies: { idk_session: token },
    payload: { body: 'Test entry' },
  });

  await app.close();
  expect(response.statusCode).toBe(201);
  expect(response.json().author).toBe('owner');
});
