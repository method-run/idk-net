import { test, expect } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { registerAuthRoutes } from './routes.js';
import { createLoginLimiter, MAX_LOGIN_FAILURES, LOGIN_WINDOW_MS } from './login-limiter.js';

const JWT_SECRET = 'test-secret-minimum-32-characters-long!!';

function buildTestApp() {
  const app = Fastify();
  app.register(cookie);
  app.register(jwt, { secret: JWT_SECRET });
  return app;
}

// Mock db layer: in-memory credential store
function createMockDb() {
  let stored: { username: string; passwordHash: string } | null = null;
  return {
    getCredentials: async () => stored,
    createCredentials: async (username: string, passwordHash: string) => {
      stored = { username, passwordHash };
    },
    updatePassword: async (passwordHash: string) => {
      if (stored) stored.passwordHash = passwordHash;
    },
    _reset: () => {
      stored = null;
    },
  };
}

const mockIdentityService = { updateNickname: async () => {} } as any;

test('GET /auth/status returns setup:false when no credentials exist', async () => {
  const app = buildTestApp();
  const mockDb = createMockDb();
  await registerAuthRoutes(app, mockDb, mockIdentityService);
  await app.ready();

  const response = await app.inject({ method: 'GET', url: '/auth/status' });

  await app.close();

  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ setup: false, loggedIn: false, scope: null });
});

test('POST /auth/setup creates credentials on first boot', async () => {
  const app = buildTestApp();
  const mockDb = createMockDb();
  await registerAuthRoutes(app, mockDb, mockIdentityService);
  await app.ready();

  const response = await app.inject({
    method: 'POST',
    url: '/auth/setup',
    payload: { password: 'my-secure-password' },
  });

  await app.close();

  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ ok: true });

  const creds = await mockDb.getCredentials();
  expect(creds).not.toBeNull();
  expect(creds!.username).toBe('owner');
});

test('POST /auth/setup rejects a password shorter than 8 characters', async () => {
  const app = buildTestApp();
  const mockDb = createMockDb();
  await registerAuthRoutes(app, mockDb, mockIdentityService);
  await app.ready();

  const response = await app.inject({
    method: 'POST',
    url: '/auth/setup',
    payload: { password: 'short' },
  });

  await app.close();

  expect(response.statusCode).toBe(400);
  expect(await mockDb.getCredentials()).toBeNull();
});

test('POST /auth/setup returns 409 if already set up', async () => {
  const app = buildTestApp();
  const mockDb = createMockDb();
  await mockDb.createCredentials('owner', 'existing-hash');
  await registerAuthRoutes(app, mockDb, mockIdentityService);
  await app.ready();

  const response = await app.inject({
    method: 'POST',
    url: '/auth/setup',
    payload: { password: 'another-password' },
  });

  await app.close();

  expect(response.statusCode).toBe(409);
});

test('POST /auth/login returns cookie on valid credentials', async () => {
  const app = buildTestApp();
  const mockDb = createMockDb();
  await registerAuthRoutes(app, mockDb, mockIdentityService);
  await app.ready();

  // Setup first
  await app.inject({
    method: 'POST',
    url: '/auth/setup',
    payload: { password: 'my-password' },
  });

  // Login
  const response = await app.inject({
    method: 'POST',
    url: '/auth/login',
    payload: { password: 'my-password' },
  });

  await app.close();

  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ ok: true });

  const setCookie = response.headers['set-cookie'];
  expect(setCookie).toBeDefined();
  expect(String(setCookie)).toContain('idk_session');
});

test('POST /auth/login returns 401 on wrong password', async () => {
  const app = buildTestApp();
  const mockDb = createMockDb();
  await registerAuthRoutes(app, mockDb, mockIdentityService);
  await app.ready();

  await app.inject({
    method: 'POST',
    url: '/auth/setup',
    payload: { password: 'my-password' },
  });

  const response = await app.inject({
    method: 'POST',
    url: '/auth/login',
    payload: { password: 'wrong-password' },
  });

  await app.close();

  expect(response.statusCode).toBe(401);
});

test('POST /auth/login returns 401 when not set up', async () => {
  const app = buildTestApp();
  const mockDb = createMockDb();
  await registerAuthRoutes(app, mockDb, mockIdentityService);
  await app.ready();

  const response = await app.inject({
    method: 'POST',
    url: '/auth/login',
    payload: { password: 'any-password' },
  });

  await app.close();

  expect(response.statusCode).toBe(401);
});

test('POST /auth/logout clears the session cookie', async () => {
  const app = buildTestApp();
  const mockDb = createMockDb();
  await registerAuthRoutes(app, mockDb, mockIdentityService);
  await app.ready();

  const response = await app.inject({
    method: 'POST',
    url: '/auth/logout',
  });

  await app.close();

  expect(response.statusCode).toBe(200);

  const setCookie = String(response.headers['set-cookie']);
  expect(setCookie).toContain('idk_session');
  // Cookie should be cleared (empty value or max-age=0)
  expect(setCookie).toMatch(/Max-Age=0|idk_session=;|idk_session=""/);
});

test('GET /auth/status returns loggedIn:true with valid cookie', async () => {
  const app = buildTestApp();
  const mockDb = createMockDb();
  await registerAuthRoutes(app, mockDb, mockIdentityService);
  await app.ready();

  // Setup + login
  await app.inject({
    method: 'POST',
    url: '/auth/setup',
    payload: { password: 'my-password' },
  });

  const loginResponse = await app.inject({
    method: 'POST',
    url: '/auth/login',
    payload: { password: 'my-password' },
  });

  const cookies = loginResponse.cookies;
  const sessionCookie = cookies.find((c: { name: string }) => c.name === 'idk_session');
  expect(sessionCookie).toBeDefined();

  const statusResponse = await app.inject({
    method: 'GET',
    url: '/auth/status',
    cookies: { idk_session: sessionCookie!.value },
  });

  await app.close();

  expect(statusResponse.statusCode).toBe(200);
  expect(statusResponse.json()).toEqual({ setup: true, loggedIn: true, scope: 'admin' });
});

test('GET /auth/status reports scope:device for a trusted-device session', async () => {
  const app = buildTestApp();
  const mockDb = createMockDb();
  await registerAuthRoutes(app, mockDb, mockIdentityService);
  await app.ready();

  await app.inject({ method: 'POST', url: '/auth/setup', payload: { password: 'my-password' } });

  // A device sign-in sets a scope:'device' session. The status route reports it,
  // so the app shows the road screen instead of the full dashboard.
  const deviceToken = app.jwt.sign({ username: 'owner', scope: 'device', deviceId: 'dev-1' });

  const statusResponse = await app.inject({
    method: 'GET',
    url: '/auth/status',
    cookies: { idk_session: deviceToken },
  });

  await app.close();

  expect(statusResponse.json()).toEqual({ setup: true, loggedIn: true, scope: 'device' });
});

async function buildLimitedApp(clock: { now: () => number }) {
  const app = buildTestApp();
  const mockDb = createMockDb();
  const loginLimiter = createLoginLimiter({ now: clock.now });
  await registerAuthRoutes(app, mockDb, mockIdentityService, { loginLimiter });
  await app.ready();
  await app.inject({ method: 'POST', url: '/auth/setup', payload: { password: 'my-password' } });
  return app;
}

function fakeClock() {
  let t = 1_000_000;
  return {
    now: () => t,
    advance(ms: number) {
      t += ms;
    },
  };
}

async function failLogin(app: FastifyInstance, times: number) {
  for (let i = 0; i < times; i++) {
    const response = await app.inject({ method: 'POST', url: '/auth/login', payload: { password: 'wrong' } });
    expect(response.statusCode).toBe(401);
  }
}

test('POST /auth/login refuses with 429 after too many wrong passwords', async () => {
  const clock = fakeClock();
  const app = await buildLimitedApp(clock);
  await failLogin(app, MAX_LOGIN_FAILURES);

  // The right password does not help while the address is locked.
  const response = await app.inject({ method: 'POST', url: '/auth/login', payload: { password: 'my-password' } });
  await app.close();

  expect(response.statusCode).toBe(429);
  expect(response.headers['retry-after']).toBe(String(LOGIN_WINDOW_MS / 1000));
  expect(response.json()).toEqual({ error: 'Too many attempts. Try again in 15 minutes.' });
});

test('POST /auth/login says how many minutes remain', async () => {
  const clock = fakeClock();
  const app = await buildLimitedApp(clock);
  await failLogin(app, MAX_LOGIN_FAILURES);
  clock.advance(14 * 60_000 + 1);

  const response = await app.inject({ method: 'POST', url: '/auth/login', payload: { password: 'wrong' } });
  await app.close();

  expect(response.statusCode).toBe(429);
  expect(response.json()).toEqual({ error: 'Too many attempts. Try again in 1 minute.' });
});

test('POST /auth/login works again when the window ends', async () => {
  const clock = fakeClock();
  const app = await buildLimitedApp(clock);
  await failLogin(app, MAX_LOGIN_FAILURES);
  clock.advance(LOGIN_WINDOW_MS);

  const response = await app.inject({ method: 'POST', url: '/auth/login', payload: { password: 'my-password' } });
  await app.close();

  expect(response.statusCode).toBe(200);
});

test('a login that works clears the count of wrong passwords', async () => {
  const clock = fakeClock();
  const app = await buildLimitedApp(clock);
  await failLogin(app, MAX_LOGIN_FAILURES - 1);

  const ok = await app.inject({ method: 'POST', url: '/auth/login', payload: { password: 'my-password' } });
  expect(ok.statusCode).toBe(200);

  await failLogin(app, MAX_LOGIN_FAILURES - 1);
  const stillAllowed = await app.inject({ method: 'POST', url: '/auth/login', payload: { password: 'wrong' } });
  await app.close();

  expect(stillAllowed.statusCode).toBe(401);
});

test('POST /auth/login counts attempts before setup too', async () => {
  const app = buildTestApp();
  const loginLimiter = createLoginLimiter({ maxFailures: 1 });
  await registerAuthRoutes(app, createMockDb(), mockIdentityService, { loginLimiter });
  await app.ready();

  const first = await app.inject({ method: 'POST', url: '/auth/login', payload: { password: 'any' } });
  const second = await app.inject({ method: 'POST', url: '/auth/login', payload: { password: 'any' } });
  await app.close();

  expect(first.statusCode).toBe(401);
  expect(second.statusCode).toBe(429);
});
