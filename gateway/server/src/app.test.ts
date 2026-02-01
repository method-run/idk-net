import { test, expect, beforeAll, afterAll } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Fastify, { type FastifyInstance } from 'fastify';
import { buildApp } from './app.js';

let upstream: FastifyInstance;
let upstreamUrl: string;
let sharedStaticDir: string;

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

test('GET /guestbook proxies to guestbook service', async () => {
  const app = buildApp({
    guestbookUrl: upstreamUrl,
    staticDir: sharedStaticDir,
  });

  const response = await app.inject({
    method: 'GET',
    url: '/guestbook',
  });

  await app.close();

  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ message: 'Hello from Guestbook' });
});

test('GET / serves static index.html', async () => {
  const staticDir = await mkdtemp(join(tmpdir(), 'gateway-static-'));
  await writeFile(join(staticDir, 'index.html'), '<h1>IDK-Net</h1>');

  const app = buildApp({
    guestbookUrl: upstreamUrl,
    staticDir,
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
