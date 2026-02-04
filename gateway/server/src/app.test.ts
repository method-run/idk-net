import { test, expect, beforeAll, afterAll } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Fastify, { type FastifyInstance } from 'fastify';
import { buildApp } from './app.js';

const JWT_SECRET = 'test-secret-minimum-32-characters-long!!';

let upstream: FastifyInstance;
let upstreamUrl: string;
let sharedStaticDir: string;

function createMockDb() {
  let stored: { username: string; passwordHash: string } | null = null;
  return {
    getCredentials: async () => stored,
    createCredentials: async (username: string, passwordHash: string) => {
      stored = { username, passwordHash };
    },
    _reset: () => { stored = null; },
  };
}

beforeAll(async () => {
  upstream = Fastify();
  upstream.get('/', async () => ({ message: 'Hello from Guestbook' }));
  upstreamUrl = await upstream.listen({ port: 0 });
  sharedStaticDir = await mkdtemp(join(tmpdir(), 'gateway-static-'));
});

afterAll(async () => {
  await upstream.close();
  await rm(sharedStaticDir, { recursive: true });
});

test('GET /guestbook without auth returns 302 to /login', async () => {
  const app = buildApp({
    guestbookUrl: upstreamUrl,
    staticDir: sharedStaticDir,
    jwtSecret: JWT_SECRET,
    authDb: createMockDb(),
  });

  const response = await app.inject({
    method: 'GET',
    url: '/guestbook',
  });

  await app.close();

  expect(response.statusCode).toBe(302);
  expect(response.headers.location).toBe('/login');
});

test('GET /guestbook with valid session proxies to guestbook service', async () => {
  const app = buildApp({
    guestbookUrl: upstreamUrl,
    staticDir: sharedStaticDir,
    jwtSecret: JWT_SECRET,
    authDb: createMockDb(),
  });

  await app.ready();

  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'GET',
    url: '/guestbook',
    cookies: { idk_session: token },
  });

  await app.close();

  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ message: 'Hello from Guestbook' });
});

test('GET / serves static index.html without auth', async () => {
  const staticDir = await mkdtemp(join(tmpdir(), 'gateway-static-'));
  await writeFile(join(staticDir, 'index.html'), '<h1>IDK-Net</h1>');

  const app = buildApp({
    guestbookUrl: upstreamUrl,
    staticDir,
    jwtSecret: JWT_SECRET,
    authDb: createMockDb(),
  });

  const response = await app.inject({
    method: 'GET',
    url: '/',
  });

  await app.close();
  await rm(staticDir, { recursive: true });

  expect(response.statusCode).toBe(200);
  expect(response.body).toContain('IDK-Net');
});

test('GET /auth/status is accessible without auth', async () => {
  const app = buildApp({
    guestbookUrl: upstreamUrl,
    staticDir: sharedStaticDir,
    jwtSecret: JWT_SECRET,
    authDb: createMockDb(),
  });

  const response = await app.inject({
    method: 'GET',
    url: '/auth/status',
  });

  await app.close();

  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ setup: false, loggedIn: false });
});
