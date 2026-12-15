import { test, expect } from 'vitest';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { registerServicesAdminRoutes, _test } from './routes.js';
import { createMockServicesDb } from '../db/test-helpers.js';
import { SESSION_COOKIE } from '../constants.js';
import type { Service } from '../db/services-db.js';

const JWT_SECRET = 'test-secret-minimum-32-characters-long!!';

function guestbook(): Service {
  return {
    id: 'svc-1',
    name: 'guestbook',
    tier: 'first-party',
    upstreamUrl: 'http://localhost:3001',
    exposure: 'path',
    egress: 'none',
    enabled: true,
    createdAt: new Date(),
  };
}

async function buildTestApp(seed: Service[] = []) {
  const app = Fastify();
  await app.register(cookie);
  await app.register(jwt, { secret: JWT_SECRET });
  const servicesDb = createMockServicesDb(seed);
  await app.register(async (app) => {
    await registerServicesAdminRoutes(app, servicesDb);
  });
  await app.ready();
  return { app, servicesDb };
}

function authCookie(app: Awaited<ReturnType<typeof buildTestApp>>['app']) {
  return { [SESSION_COOKIE]: app.jwt.sign({ username: 'owner' }) };
}

test('GET /services without a session returns 401', async () => {
  const { app } = await buildTestApp([guestbook()]);
  const res = await app.inject({ method: 'GET', url: '/services' });
  await app.close();
  expect(res.statusCode).toBe(401);
});

test('GET /services with a session lists the registry (including disabled)', async () => {
  const disabled = { ...guestbook(), id: 'svc-2', name: 'draft', enabled: false };
  const { app } = await buildTestApp([guestbook(), disabled]);
  const res = await app.inject({ method: 'GET', url: '/services', cookies: authCookie(app) });
  await app.close();
  expect(res.statusCode).toBe(200);
  expect(
    res
      .json()
      .map((s: Service) => s.name)
      .sort(),
  ).toEqual(['draft', 'guestbook']);
});

test('POST /services creates a service (201) and defaults exposure/egress', async () => {
  const { app, servicesDb } = await buildTestApp();
  const res = await app.inject({
    method: 'POST',
    url: '/services',
    cookies: authCookie(app),
    payload: { name: 'photos', tier: 'byo', upstreamUrl: 'http://photos:8080' },
  });
  await app.close();
  expect(res.statusCode).toBe(201);
  const body = res.json();
  expect(body.name).toBe('photos');
  expect(body.exposure).toBe('path');
  expect(body.egress).toBe('none');
  expect(body.enabled).toBe(true);
  expect(servicesDb._services).toHaveLength(1);
});

test('POST /services rejects a duplicate name with 409', async () => {
  const { app } = await buildTestApp([guestbook()]);
  const res = await app.inject({
    method: 'POST',
    url: '/services',
    cookies: authCookie(app),
    payload: { name: 'guestbook', tier: 'byo', upstreamUrl: 'http://x:1' },
  });
  await app.close();
  expect(res.statusCode).toBe(409);
});

test('POST /services rejects a reserved name (it would shadow a gateway route)', async () => {
  const { app } = await buildTestApp();
  const res = await app.inject({
    method: 'POST',
    url: '/services',
    cookies: authCookie(app),
    payload: { name: 'peers', tier: 'byo', upstreamUrl: 'http://x:1' },
  });
  await app.close();
  expect(res.statusCode).toBe(400);
  expect(res.json().error).toMatch(/reserved/);
});

test('POST /services rejects an unsafe name, a bad URL, and an unknown tier', async () => {
  const { app } = await buildTestApp();
  const cookies = authCookie(app);
  const badName = await app.inject({
    method: 'POST',
    url: '/services',
    cookies,
    payload: { name: 'Bad Name', tier: 'byo', upstreamUrl: 'http://x:1' },
  });
  const badUrl = await app.inject({
    method: 'POST',
    url: '/services',
    cookies,
    payload: { name: 'ok', tier: 'byo', upstreamUrl: 'ftp://x' },
  });
  const badTier = await app.inject({
    method: 'POST',
    url: '/services',
    cookies,
    payload: { name: 'ok', tier: 'nonsense', upstreamUrl: 'http://x:1' },
  });
  await app.close();
  expect(badName.statusCode).toBe(400);
  expect(badUrl.statusCode).toBe(400);
  expect(badTier.statusCode).toBe(400);
});

test('PUT /services/:name disables a service', async () => {
  const { app, servicesDb } = await buildTestApp([guestbook()]);
  const res = await app.inject({
    method: 'PUT',
    url: '/services/guestbook',
    cookies: authCookie(app),
    payload: { enabled: false },
  });
  await app.close();
  expect(res.statusCode).toBe(200);
  expect(res.json().enabled).toBe(false);
  expect(servicesDb._services[0].enabled).toBe(false);
});

test('PUT /services/:name updates the upstream URL and rejects a bad one', async () => {
  const { app } = await buildTestApp([guestbook()]);
  const cookies = authCookie(app);
  const ok = await app.inject({
    method: 'PUT',
    url: '/services/guestbook',
    cookies,
    payload: { upstreamUrl: 'http://new:9000' },
  });
  const bad = await app.inject({
    method: 'PUT',
    url: '/services/guestbook',
    cookies,
    payload: { upstreamUrl: 'not-a-url' },
  });
  await app.close();
  expect(ok.statusCode).toBe(200);
  expect(ok.json().upstreamUrl).toBe('http://new:9000');
  expect(bad.statusCode).toBe(400);
});

test('PUT /services/:name with no updatable fields is a 400', async () => {
  const { app } = await buildTestApp([guestbook()]);
  const res = await app.inject({ method: 'PUT', url: '/services/guestbook', cookies: authCookie(app), payload: {} });
  await app.close();
  expect(res.statusCode).toBe(400);
});

test('PUT /services/:name on an unknown service is a 404', async () => {
  const { app } = await buildTestApp();
  const res = await app.inject({
    method: 'PUT',
    url: '/services/ghost',
    cookies: authCookie(app),
    payload: { enabled: false },
  });
  await app.close();
  expect(res.statusCode).toBe(404);
});

test('DELETE /services/:name removes it, and 404s when absent', async () => {
  const { app, servicesDb } = await buildTestApp([guestbook()]);
  const cookies = authCookie(app);
  const ok = await app.inject({ method: 'DELETE', url: '/services/guestbook', cookies });
  const gone = await app.inject({ method: 'DELETE', url: '/services/guestbook', cookies });
  await app.close();
  expect(ok.statusCode).toBe(200);
  expect(gone.statusCode).toBe(404);
  expect(servicesDb._services).toHaveLength(0);
});

test('the name check accepts safe names and refuses reserved and malformed ones', () => {
  expect(_test.NAME_PATTERN.test('gotosocial')).toBe(true);
  expect(_test.NAME_PATTERN.test('my-app-2')).toBe(true);
  expect(_test.NAME_PATTERN.test('2fast')).toBe(false); // It must start with a letter.
  expect(_test.NAME_PATTERN.test('has/slash')).toBe(false);
  expect(_test.RESERVED_NAMES.has('device-rpc')).toBe(true);
  // node.<hash>.idknet is the name for calls between nodes.
  expect(_test.RESERVED_NAMES.has('node')).toBe(true);
});
