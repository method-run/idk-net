import { test, expect } from 'vitest';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { registerServicesAdminRoutes, _test, type ServicesSetupContext } from './routes.js';
import { createMockServicesDb } from '../db/test-helpers.js';
import { SESSION_COOKIE } from '../constants.js';
import type { Service } from '../db/services-db.js';
import { GOTOSOCIAL_FRIEND_REFUSED_PATHS } from './friend-access.js';

const JWT_SECRET = 'test-secret-minimum-32-characters-long!!';

function guestbook(): Service {
  return {
    id: 'svc-1',
    name: 'guestbook',
    tier: 'first-party',
    upstreamUrl: 'http://localhost:3001',
    exposure: 'path',
    egress: 'none',
    app: null,
    partOf: null,
    publicHost: null,
    friendRefusedPaths: [],
    enabled: true,
    createdAt: new Date(),
  };
}

async function buildTestApp(seed: Service[] = [], setup?: ServicesSetupContext) {
  const app = Fastify();
  await app.register(cookie);
  await app.register(jwt, { secret: JWT_SECRET });
  const servicesDb = createMockServicesDb(seed);
  await app.register(async (app) => {
    await registerServicesAdminRoutes(app, servicesDb, setup);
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

test('GET /services says whether friends reach each service when it is on, and which paths they can not reach', async () => {
  const social: Service = {
    ...guestbook(),
    id: 'svc-3',
    name: 'social',
    tier: 'managed',
    exposure: 'host',
    egress: 'peers',
    app: 'gotosocial',
    friendRefusedPaths: null,
    enabled: false,
  };
  const web: Service = { ...social, id: 'svc-4', name: 'social-web', egress: 'none', app: 'phanpy', partOf: 'social' };
  const notes: Service = { ...social, id: 'svc-5', name: 'notes', app: null, friendRefusedPaths: ['/Admin/'] };
  const { app } = await buildTestApp([guestbook(), social, web, notes]);
  const res = await app.inject({ method: 'GET', url: '/services', cookies: authCookie(app) });
  await app.close();

  const byName = Object.fromEntries(
    res
      .json()
      .map((s: { name: string; openToFriends: boolean; friendRefusedPaths: string[] }) => [
        s.name,
        [s.openToFriends, s.friendRefusedPaths],
      ]),
  );

  expect(byName).toEqual({
    guestbook: [true, []],
    social: [true, [...GOTOSOCIAL_FRIEND_REFUSED_PATHS]],
    'social-web': [false, [...GOTOSOCIAL_FRIEND_REFUSED_PATHS]],
    notes: [true, ['admin']],
  });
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

const SETUP: ServicesSetupContext = {
  ownHashDomain: 'abcd1234',
  lanIp: '192.168.4.35',
  apps: { network: 'idk-apps', gatewayIp: '10.10.100.10', dnsIp: '10.10.100.2', httpsPort: 443 },
};

test('GET /services/setup-info gives the hash, the home address, and the apps network', async () => {
  const { app } = await buildTestApp([], SETUP);
  const res = await app.inject({ method: 'GET', url: '/services/setup-info', cookies: authCookie(app) });
  await app.close();
  expect(res.json()).toEqual({
    hashDomain: 'abcd1234',
    lanIp: '192.168.4.35',
    appsNetwork: 'idk-apps',
    gatewayIp: '10.10.100.10',
    appsPort: 443,
    publicAppsPort: 443,
  });
});

test('POST /services refuses a host service whose name ends with a hyphen', () => {
  const result = _test.validateNew({ name: 'app-', tier: 'byo', upstreamUrl: 'http://x:1', exposure: 'host' });
  expect(result.ok).toBe(false);
});

test('GET /services/:name/health says whether the service answers, and a service that is off is not up', async () => {
  const upstream = http.createServer((_req, res) => res.end('ok'));
  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
  const port = (upstream.address() as AddressInfo).port;
  const up = { ...guestbook(), name: 'up', upstreamUrl: `http://127.0.0.1:${port}` };
  const down = { ...guestbook(), name: 'down', upstreamUrl: 'http://127.0.0.1:1' };
  const off = { ...up, name: 'off', enabled: false };
  const { app } = await buildTestApp([up, down, off], SETUP);
  const offRes = await app.inject({ method: 'GET', url: '/services/off/health', cookies: authCookie(app) });
  const upRes = await app.inject({ method: 'GET', url: '/services/up/health', cookies: authCookie(app) });
  const downRes = await app.inject({ method: 'GET', url: '/services/down/health', cookies: authCookie(app) });
  const missing = await app.inject({ method: 'GET', url: '/services/ghost/health', cookies: authCookie(app) });
  await app.close();
  upstream.close();
  expect(upRes.json()).toEqual({ up: true });
  expect(downRes.json()).toEqual({ up: false });
  expect(offRes.json()).toEqual({ up: false });
  expect(missing.statusCode).toBe(404);
});

test('PUT /services/:name refuses to reach a name that ends with a hyphen by name', async () => {
  const { app } = await buildTestApp([{ ...guestbook(), name: 'app-' }]);
  const res = await app.inject({
    method: 'PUT',
    url: '/services/app-',
    cookies: authCookie(app),
    payload: { exposure: 'host' },
  });
  await app.close();
  expect(res.statusCode).toBe(400);
});

test('in the easy mode, a host service you add keeps <name>.<duck>.duckdns.org as its public name; a path service gets none', async () => {
  const setup = { lanIp: null, getPublicAppDomain: async () => 'alice.duckdns.org' };
  const { app, servicesDb } = await buildTestApp([], setup);
  const add = (name: string, exposure: string) =>
    app.inject({
      method: 'POST',
      url: '/services',
      cookies: authCookie(app),
      payload: { name, tier: 'byo', upstreamUrl: 'http://app:8080', exposure },
    });

  const social = await add('social', 'host');
  await add('notes', 'path');
  const list = await app.inject({ method: 'GET', url: '/services', cookies: authCookie(app) });
  await app.close();

  expect(social.json().publicHost).toBe('social.alice.duckdns.org');
  expect((await servicesDb.getByName('notes'))?.publicHost).toBeNull();
  // The Services page sees the public name.
  expect(list.json().find((s: Service) => s.name === 'social').publicHost).toBe('social.alice.duckdns.org');
});

test('in the private mode, a host service you add has no public name', async () => {
  const { app } = await buildTestApp([], { lanIp: null, getPublicAppDomain: async () => null });
  const res = await app.inject({
    method: 'POST',
    url: '/services',
    cookies: authCookie(app),
    payload: { name: 'social', tier: 'byo', upstreamUrl: 'http://app:8080', exposure: 'host' },
  });
  await app.close();

  expect(res.json().publicHost).toBeNull();
});

test('a service that becomes reachable by name in the easy mode gets its public name once, and keeps it', async () => {
  let domain: string | null = 'alice.duckdns.org';
  const { app, servicesDb } = await buildTestApp([guestbook()], {
    lanIp: null,
    getPublicAppDomain: async () => domain,
  });
  const put = (exposure: string) =>
    app.inject({ method: 'PUT', url: '/services/guestbook', cookies: authCookie(app), payload: { exposure } });

  await put('host');
  expect((await servicesDb.getByName('guestbook'))?.publicHost).toBe('guestbook.alice.duckdns.org');

  // A new Duck DNS name, or the private mode, does not move it.
  domain = 'newname.duckdns.org';
  await put('path');
  await put('host');
  domain = null;
  await put('host');
  await app.close();

  expect((await servicesDb.getByName('guestbook'))?.publicHost).toBe('guestbook.alice.duckdns.org');
});
