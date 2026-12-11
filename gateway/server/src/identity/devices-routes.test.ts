import { test, expect } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { registerDevicesRoutes } from './devices-routes.js';
import { hashEnrollCode, type EnrollCodesDb } from '../db/enroll-codes-db.js';
import type { TrustedDevicesDb } from '../db/trusted-devices-db.js';
import { createMockEnrollCodesDb, createMockTrustedDevicesDb } from '../db/test-helpers.js';
import { SESSION_COOKIE } from '../constants.js';

const JWT_SECRET = 'test-jwt-secret-at-least-32-characters!!';
const P256_JWK = JSON.stringify({ kty: 'EC', crv: 'P-256', x: 'abc', y: 'def' });

async function buildTestApp(
  trustedDevicesDb: TrustedDevicesDb,
  enrollCodesDb: EnrollCodesDb,
): Promise<FastifyInstance> {
  const app = Fastify();
  await app.register(cookie);
  await app.register(jwt, { secret: JWT_SECRET });
  await registerDevicesRoutes(app, { trustedDevicesDb, enrollCodesDb });
  await app.ready();
  return app;
}

function adminCookie(app: FastifyInstance): string {
  return `${SESSION_COOKIE}=${app.jwt.sign({ username: 'owner' })}`;
}

function deviceCookie(app: FastifyInstance): string {
  return `${SESSION_COOKIE}=${app.jwt.sign({ username: 'owner', scope: 'device' })}`;
}

test('issuing a code requires an admin session', async () => {
  const app = await buildTestApp(createMockTrustedDevicesDb(), createMockEnrollCodesDb());
  const res = await app.inject({ method: 'POST', url: '/identity/enroll-codes' });
  expect(res.statusCode).toBe(401);
  await app.close();
});

test('a device session cannot issue a code', async () => {
  const app = await buildTestApp(createMockTrustedDevicesDb(), createMockEnrollCodesDb());
  const res = await app.inject({
    method: 'POST',
    url: '/identity/enroll-codes',
    headers: { cookie: deviceCookie(app) },
  });
  expect(res.statusCode).toBe(401);
  await app.close();
});

test('you issue a code, and a new phone with no session redeems it and is enrolled', async () => {
  const devicesDb = createMockTrustedDevicesDb();
  const app = await buildTestApp(devicesDb, createMockEnrollCodesDb());

  const issue = await app.inject({
    method: 'POST',
    url: '/identity/enroll-codes',
    headers: { cookie: adminCookie(app) },
  });
  expect(issue.statusCode).toBe(201);
  const { code } = issue.json();
  expect(typeof code).toBe('string');
  expect(code).toHaveLength(12);

  const redeem = await app.inject({
    method: 'POST',
    url: '/identity/enroll',
    payload: { code, nickname: 'my phone', publicKeyJwk: P256_JWK },
  });
  expect(redeem.statusCode).toBe(201);
  expect(devicesDb._devices).toHaveLength(1);
  expect(devicesDb._devices[0].nickname).toBe('my phone');
  await app.close();
});

test('a code works once, and a second redeem is refused', async () => {
  const app = await buildTestApp(createMockTrustedDevicesDb(), createMockEnrollCodesDb());
  const { code } = (
    await app.inject({ method: 'POST', url: '/identity/enroll-codes', headers: { cookie: adminCookie(app) } })
  ).json();

  expect(
    (
      await app.inject({
        method: 'POST',
        url: '/identity/enroll',
        payload: { code, nickname: 'a', publicKeyJwk: P256_JWK },
      })
    ).statusCode,
  ).toBe(201);
  const second = await app.inject({
    method: 'POST',
    url: '/identity/enroll',
    payload: { code, nickname: 'b', publicKeyJwk: JSON.stringify({ kty: 'EC', crv: 'P-256', x: 'zzz', y: 'yyy' }) },
  });
  expect(second.statusCode).toBe(403);
  await app.close();
});

test('an unknown code is refused', async () => {
  const app = await buildTestApp(createMockTrustedDevicesDb(), createMockEnrollCodesDb());
  const res = await app.inject({
    method: 'POST',
    url: '/identity/enroll',
    payload: { code: 'not-a-real-code', nickname: 'a', publicKeyJwk: P256_JWK },
  });
  expect(res.statusCode).toBe(403);
  await app.close();
});

test('a key that is not P-256 is refused before the code is used up', async () => {
  const codesDb = createMockEnrollCodesDb();
  const app = await buildTestApp(createMockTrustedDevicesDb(), codesDb);
  const { code } = (
    await app.inject({ method: 'POST', url: '/identity/enroll-codes', headers: { cookie: adminCookie(app) } })
  ).json();

  const res = await app.inject({
    method: 'POST',
    url: '/identity/enroll',
    payload: { code, nickname: 'a', publicKeyJwk: JSON.stringify({ kty: 'RSA' }) },
  });
  expect(res.statusCode).toBe(400);
  expect(codesDb._codes[0].usedAt).toBeNull();
  await app.close();
});

test('a phone that is already enrolled does not use up the code', async () => {
  const devicesDb = createMockTrustedDevicesDb();
  const codesDb = createMockEnrollCodesDb();
  const app = await buildTestApp(devicesDb, codesDb);
  await devicesDb.enroll({ nickname: 'old', publicKeyJwk: P256_JWK });
  const { code } = (
    await app.inject({ method: 'POST', url: '/identity/enroll-codes', headers: { cookie: adminCookie(app) } })
  ).json();

  const res = await app.inject({
    method: 'POST',
    url: '/identity/enroll',
    payload: { code, nickname: 'again', publicKeyJwk: P256_JWK },
  });
  expect(res.statusCode).toBe(409);
  expect(codesDb._codes[0].usedAt).toBeNull();
  await app.close();
});

test('listing, revoking, and deleting devices needs an admin session, and a device session is refused', async () => {
  const devicesDb = createMockTrustedDevicesDb();
  const app = await buildTestApp(devicesDb, createMockEnrollCodesDb());
  const device = await devicesDb.enroll({ nickname: 'phone', publicKeyJwk: P256_JWK });

  expect(
    (await app.inject({ method: 'GET', url: '/identity/devices', headers: { cookie: deviceCookie(app) } })).statusCode,
  ).toBe(401);

  const list = await app.inject({ method: 'GET', url: '/identity/devices', headers: { cookie: adminCookie(app) } });
  expect(list.statusCode).toBe(200);
  expect(list.json()).toHaveLength(1);
  expect(list.json()[0]).not.toHaveProperty('publicKeyJwk');

  const revoke = await app.inject({
    method: 'POST',
    url: `/identity/devices/${device.id}/revoke`,
    headers: { cookie: adminCookie(app) },
  });
  expect(revoke.statusCode).toBe(200);
  expect(await devicesDb.findActiveByPublicKey(P256_JWK)).toBeNull();

  const remove = await app.inject({
    method: 'DELETE',
    url: `/identity/devices/${device.id}`,
    headers: { cookie: adminCookie(app) },
  });
  expect(remove.statusCode).toBe(200);
  expect(devicesDb._devices).toHaveLength(0);
  await app.close();
});

test('hashEnrollCode is deterministic and differs per code', () => {
  expect(hashEnrollCode('abc')).toBe(hashEnrollCode('abc'));
  expect(hashEnrollCode('abc')).not.toBe(hashEnrollCode('abd'));
  expect(hashEnrollCode('abc')).toMatch(/^[0-9a-f]{64}$/);
});
