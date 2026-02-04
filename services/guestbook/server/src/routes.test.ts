import { test, expect, beforeEach } from 'vitest';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { registerEntryRoutes, type GuestbookDb } from './routes.js';

const JWT_SECRET = 'test-secret-minimum-32-characters-long!!';

function createMockDb(): GuestbookDb & { _entries: Array<{ id: string; author: string; body: string; source: string; createdAt: Date }> } {
  const entries: Array<{ id: string; author: string; body: string; source: string; createdAt: Date }> = [];
  return {
    _entries: entries,
    async getAllEntries() {
      return [...entries].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    },
    async createEntry(author: string, body: string, source: string) {
      const entry = {
        id: crypto.randomUUID(),
        author,
        body,
        source,
        createdAt: new Date(),
      };
      entries.push(entry);
      return entry;
    },
  };
}

async function buildTestApp(db: GuestbookDb) {
  const app = Fastify();
  await app.register(cookie);
  await app.register(jwt, { secret: JWT_SECRET });
  await app.register(async (app) => {
    await registerEntryRoutes(app, db);
  });
  await app.ready();
  return app;
}

let mockDb: ReturnType<typeof createMockDb>;

beforeEach(() => {
  mockDb = createMockDb();
});

test('GET /entries without auth returns 401', async () => {
  const app = await buildTestApp(mockDb);

  const response = await app.inject({
    method: 'GET',
    url: '/entries',
  });

  await app.close();
  expect(response.statusCode).toBe(401);
});

test('GET /entries with valid JWT returns entries', async () => {
  const app = await buildTestApp(mockDb);
  const token = app.jwt.sign({ username: 'alice' });

  await mockDb.createEntry('alice', 'Hello world', 'local');
  await mockDb.createEntry('bob', 'Hi there', 'local');

  const response = await app.inject({
    method: 'GET',
    url: '/entries',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  const body = response.json();
  expect(body).toHaveLength(2);
  expect(body[0]).toHaveProperty('author');
  expect(body[0]).toHaveProperty('body');
  expect(body[0]).toHaveProperty('source');
  expect(body[0]).toHaveProperty('createdAt');
});

test('POST /entries without auth returns 401', async () => {
  const app = await buildTestApp(mockDb);

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    payload: { body: 'Hello' },
  });

  await app.close();
  expect(response.statusCode).toBe(401);
});

test('POST /entries with valid JWT creates entry', async () => {
  const app = await buildTestApp(mockDb);
  const token = app.jwt.sign({ username: 'alice' });

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    cookies: { idk_session: token },
    payload: { body: 'My first entry' },
  });

  await app.close();
  expect(response.statusCode).toBe(201);
  const entry = response.json();
  expect(entry.author).toBe('alice');
  expect(entry.body).toBe('My first entry');
  expect(entry.source).toBe('local');
});

test('POST /entries with empty body returns 400', async () => {
  const app = await buildTestApp(mockDb);
  const token = app.jwt.sign({ username: 'alice' });

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    cookies: { idk_session: token },
    payload: { body: '' },
  });

  await app.close();
  expect(response.statusCode).toBe(400);
});

test('GET /entries returns entries in descending order', async () => {
  const app = await buildTestApp(mockDb);
  const token = app.jwt.sign({ username: 'alice' });

  await mockDb.createEntry('alice', 'First', 'local');
  await new Promise((resolve) => setTimeout(resolve, 10));
  await mockDb.createEntry('bob', 'Second', 'local');

  const response = await app.inject({
    method: 'GET',
    url: '/entries',
    cookies: { idk_session: token },
  });

  await app.close();
  const body = response.json();
  expect(body[0].body).toBe('Second');
  expect(body[1].body).toBe('First');
});
