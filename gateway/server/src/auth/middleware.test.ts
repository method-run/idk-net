import { test, expect } from 'vitest';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { requireSession, createSessionMiddleware } from './middleware.js';
// No trusted devices: these tests use password sessions.
const NO_DEVICES = { isActive: async () => false };
const JWT_SECRET = 'test-secret-minimum-32-characters-long!!';

// --- Existing createAuthMiddleware tests ---

test('unauthenticated request to protected route returns 302 to /', async () => {
  const app = Fastify();
  app.register(cookie);
  app.register(jwt, { secret: JWT_SECRET });

  // Register a hook that creates middleware after plugins are loaded
  app.after(() => {
    const middleware = requireSession(app);

    app.get('/protected', { onRequest: middleware }, async () => {
      return { data: 'secret' };
    });
  });

  await app.ready();

  const response = await app.inject({
    method: 'GET',
    url: '/protected',
  });

  await app.close();

  expect(response.statusCode).toBe(302);
  expect(response.headers.location).toBe('/');
});

test('authenticated request passes through middleware', async () => {
  const app = Fastify();
  app.register(cookie);
  app.register(jwt, { secret: JWT_SECRET });

  app.after(() => {
    const middleware = requireSession(app);

    app.get('/protected', { onRequest: middleware }, async () => {
      return { data: 'secret' };
    });
  });

  await app.ready();

  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'GET',
    url: '/protected',
    cookies: { idk_session: token },
  });

  await app.close();

  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ data: 'secret' });
});

test('request with expired token returns 302 to /', async () => {
  const app = Fastify();
  app.register(cookie);
  app.register(jwt, { secret: JWT_SECRET });

  app.after(() => {
    const middleware = requireSession(app);

    app.get('/protected', { onRequest: middleware }, async () => {
      return { data: 'secret' };
    });
  });

  await app.ready();

  const token = app.jwt.sign({ username: 'owner' }, { expiresIn: '1s' });

  // Wait for token to expire
  await new Promise((resolve) => setTimeout(resolve, 1500));

  const response = await app.inject({
    method: 'GET',
    url: '/protected',
    cookies: { idk_session: token },
  });

  await app.close();

  expect(response.statusCode).toBe(302);
  expect(response.headers.location).toBe('/');
});

// --- createSessionMiddleware tests ---

test('session middleware: your session passes', async () => {
  const app = Fastify();
  app.register(cookie);
  app.register(jwt, { secret: JWT_SECRET });

  app.after(() => {
    const middleware = createSessionMiddleware(app, NO_DEVICES);

    app.get('/protected', { preHandler: middleware }, async () => {
      return { data: 'secret' };
    });
  });

  await app.ready();

  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'GET',
    url: '/protected',
    cookies: { idk_session: token },
  });

  await app.close();

  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ data: 'secret' });
});

test('session middleware: no session redirects to /', async () => {
  const app = Fastify();
  app.register(cookie);
  app.register(jwt, { secret: JWT_SECRET });

  app.after(() => {
    const middleware = createSessionMiddleware(app, NO_DEVICES);

    app.get('/protected', { preHandler: middleware }, async () => {
      return { data: 'secret' };
    });
  });

  await app.ready();

  const response = await app.inject({
    method: 'GET',
    url: '/protected',
  });

  await app.close();

  expect(response.statusCode).toBe(302);
  expect(response.headers.location).toBe('/');
});
