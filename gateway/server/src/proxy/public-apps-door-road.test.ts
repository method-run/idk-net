import { describe, test, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { buildPublicAppsDoor } from './public-apps-door.js';
import { ROAD_SCREEN_META_NAME, _test } from './public-apps-door-road.js';
import {
  createMockEnrollCodesDb,
  createMockServicesDb,
  createMockTrustStoreDb,
  createMockTrustedDevicesDb,
} from '../db/test-helpers.js';
import type { Service } from '../db/services-db.js';
import type { IdentityService } from '../identity/service.js';
import { deviceSigningString } from '../device-crypto/verify.js';

const { withRoadMark } = _test;

const SECRET = 'test-secret-minimum-32-characters-long!!';
const DUCK = 'alice.duckdns.org';
const APP_HOST = `social.${DUCK}`;
const ADMIN_ORIGIN = 'https://alice-admin.duckdns.org';
const P256 = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const SIGN_ALG = { name: 'ECDSA', hash: 'SHA-256' } as const;
const INDEX_HTML =
  '<!doctype html><html lang="en"><head><meta charset="UTF-8"><title>IDK-Net</title></head><body></body></html>';

// The login reply reads the node's name, and the sign-in reads the CA. Nothing else is used.
const identityService = {
  async getIdentity() {
    return null;
  },
  async getCustomCaCert() {
    return null;
  },
} as unknown as IdentityService;

let staticDir: string;
let door: FastifyInstance;
let easyMode: boolean;
let devicesDb: ReturnType<typeof createMockTrustedDevicesDb>;
let privateKey: CryptoKey;
let publicKeyJwk: string;

function service(overrides: Partial<Service>): Service {
  return {
    id: overrides.name ?? 'x',
    name: 'x',
    tier: 'managed',
    upstreamUrl: 'http://127.0.0.1:9',
    exposure: 'host',
    egress: 'none',
    app: null,
    partOf: null,
    publicHost: null,
    friendRefusedPaths: null,
    enabled: true,
    createdAt: new Date(),
    ...overrides,
  };
}

function buildDoor(outsidePort?: number): FastifyInstance {
  return buildPublicAppsDoor({
    logger: false,
    servicesDb: createMockServicesDb([
      service({ name: 'social', publicHost: APP_HOST }),
      service({ name: 'photos', publicHost: `photos.${DUCK}` }),
      service({ name: 'old', publicHost: `old.${DUCK}`, enabled: false }),
      service({ name: 'guestbook', exposure: 'path' }),
      service({ name: 'private', publicHost: null }),
    ]),
    trustedDevicesDb: devicesDb,
    enrollCodesDb: createMockEnrollCodesDb(),
    getPublicAppDomain: async () => (easyMode ? DUCK : null),
    jwtSecret: SECRET,
    outsidePort,
    servernameOf: (req) => req.headers.host?.split(':')[0],
    roadScreen: {
      staticDir,
      identityService,
      trustStoreDb: createMockTrustStoreDb(),
      getAdminOrigin: async () => ADMIN_ORIGIN,
    },
  });
}

/** A request signed by a device key, the way the road screen signs it. */
async function signed(method: string, path: string, body: object | null = null, key = privateKey, jwk = publicKeyJwk) {
  const text = body === null ? null : JSON.stringify(body);
  const ts = Date.now();
  const nonce = randomBytes(16).toString('hex');
  const sig = await webcrypto.subtle.sign(
    SIGN_ALG,
    key,
    Buffer.from(deviceSigningString(method, path, ts, nonce, text)),
  );

  return door.inject({
    method: method as 'GET' | 'POST',
    url: path,
    payload: text ?? undefined,
    headers: {
      host: DUCK,
      ...(text === null ? {} : { 'content-type': 'application/json' }),
      'x-device-signature': Buffer.from(new Uint8Array(sig)).toString('hex'),
      'x-device-public-key': jwk,
      'x-device-timestamp': String(ts),
      'x-device-nonce': nonce,
    },
  });
}

beforeAll(async () => {
  staticDir = await mkdtemp(join(tmpdir(), 'road-screen-'));
  await mkdir(join(staticDir, 'assets'));
  await writeFile(join(staticDir, 'index.html'), INDEX_HTML);
  await writeFile(join(staticDir, 'assets', 'index-abc123.js'), 'console.log("road");');
  await writeFile(join(staticDir, 'sw.js'), 'self.addEventListener("fetch", () => {});');
  await writeFile(join(staticDir, 'manifest.json'), '{"start_url":"/admin/","scope":"/admin/"}');
});

afterAll(async () => {
  await rm(staticDir, { recursive: true, force: true });
});

beforeEach(async () => {
  easyMode = true;
  devicesDb = createMockTrustedDevicesDb();

  const keys = await webcrypto.subtle.generateKey(P256, true, ['sign', 'verify']);
  privateKey = keys.privateKey as unknown as CryptoKey;
  publicKeyJwk = JSON.stringify(await webcrypto.subtle.exportKey('jwk', keys.publicKey));
  await devicesDb.enroll({ nickname: 'phone', publicKeyJwk });
  door = buildDoor();
});

afterEach(async () => {
  await door.close();
});

describe('the road screen at the bare Duck DNS name', () => {
  test('/ goes to the road screen', async () => {
    const res = await door.inject({ url: '/', headers: { host: DUCK } });

    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/admin/');
  });

  test('the page carries the road screen mark, a strict policy, and no caching', async () => {
    const res = await door.inject({ url: '/admin/', headers: { host: DUCK } });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.body).toContain(`<head><meta name="${ROAD_SCREEN_META_NAME}" content="apps-door">`);
    expect(res.headers['content-security-policy']).toContain("script-src 'self';");
    expect(res.headers['content-security-policy']).toContain("connect-src 'self';");
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(res.headers['cache-control']).toBe('no-cache');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
  });

  test.each(['/admin/index.html', '/admin/settings', '/admin/enroll?code=x'])(
    '%s gets the marked page',
    async (url) => {
      const res = await door.inject({ url, headers: { host: DUCK } });

      expect(res.statusCode).toBe(200);
      expect(res.body).toContain(ROAD_SCREEN_META_NAME);
    },
  );

  test('the app files, the manifest, and the service worker are served, so the app installs', async () => {
    const asset = await door.inject({ url: '/admin/assets/index-abc123.js', headers: { host: DUCK } });
    const sw = await door.inject({ url: '/admin/sw.js', headers: { host: DUCK } });
    const manifest = await door.inject({ url: '/admin/manifest.json', headers: { host: DUCK } });

    expect(asset.statusCode).toBe(200);
    expect(asset.headers['content-type']).toContain('javascript');
    expect(asset.headers['cache-control']).toContain('immutable');
    expect(sw.statusCode).toBe(200);
    expect(sw.body).toContain('addEventListener');
    expect(manifest.statusCode).toBe(200);
    expect(manifest.body).toContain('"scope":"/admin/"');
  });

  test('a path out of the folder gets the page, never a file', async () => {
    const res = await door.inject({ url: '/admin/..%2F..%2Fetc%2Fpasswd', headers: { host: DUCK } });

    expect(res.body).toContain(ROAD_SCREEN_META_NAME);
  });
});

describe('where the road screen is not', () => {
  test.each([
    ['another name', `other.${DUCK}`],
    ['the admin name', 'alice-admin.duckdns.org'],
    ['an IP address', '203.0.113.5'],
  ])('%s gets 404', async (_label, host) => {
    expect((await door.inject({ url: '/admin/', headers: { host } })).statusCode).toBe(404);
    expect((await door.inject({ url: '/', headers: { host } })).statusCode).toBe(404);
  });

  test('in the private mode, the bare name gets 404', async () => {
    easyMode = false;

    expect((await door.inject({ url: '/admin/', headers: { host: DUCK } })).statusCode).toBe(404);
    expect((await door.inject({ url: '/admin/sw.js', headers: { host: DUCK } })).statusCode).toBe(404);
    expect((await signed('POST', '/device-rpc/login')).statusCode).toBe(404);
  });

  test("at an app's name, the path goes to the app's device check, not the road screen", async () => {
    const res = await door.inject({ url: '/admin/', headers: { host: APP_HOST, 'sec-fetch-mode': 'navigate' } });

    expect(res.statusCode).toBe(302);
    expect(String(res.headers.location)).toContain('/.idk-door/check');
  });
});

describe('the admin API is not on this door', () => {
  test.each([
    ['GET', '/auth/status'],
    ['POST', '/auth/login'],
    ['POST', '/auth/setup'],
    ['GET', '/identity'],
    ['GET', '/identity/devices'],
    ['POST', '/identity/enroll-codes'],
    ['GET', '/identity/letsencrypt'],
    ['GET', '/services'],
    ['GET', '/peers'],
    ['GET', '/device-rpc/services'],
    ['GET', '/device-rpc/ca'],
    ['POST', '/device-rpc/open-link'],
    ['GET', '/device-rpc/open?link=x'],
    ['POST', '/device-rpc/logout'],
    ['POST', '/device-rpc/ca-check'],
  ])('%s %s gets 404 or 401, never an answer', async (method, url) => {
    const res = await door.inject({ method: method as 'GET' | 'POST', url, headers: { host: DUCK } });

    expect([401, 404]).toContain(res.statusCode);
  });

  test.each(['/%64evice-rpc/peers', '/%64evice-rpc/apps', '/device-rpc/%61pps', '/device-rpc/apps?x=1'])(
    'an encoded or odd path %s still needs a signature',
    async (url) => {
      expect((await door.inject({ url, headers: { host: DUCK } })).statusCode).toBe(401);
    },
  );

  test('a signed call to a friends-door route gets 404', async () => {
    expect((await signed('GET', '/device-rpc/services')).statusCode).toBe(404);
    expect((await signed('GET', '/device-rpc/ca')).statusCode).toBe(404);
  });
});

describe('device RPC on this door', () => {
  test.each([
    ['POST', '/device-rpc/login'],
    ['GET', '/device-rpc/apps'],
    ['GET', '/device-rpc/peers'],
    ['POST', '/device-rpc/peer-invite'],
    ['POST', '/device-rpc/peers/p1/retry'],
    ['POST', '/device-rpc/peers/p1/send-card'],
  ])('%s %s needs a signature', async (method, url) => {
    const res = await door.inject({ method: method as 'GET' | 'POST', url, headers: { host: DUCK } });

    expect(res.statusCode).toBe(401);
  });

  test('a key the node does not know is refused', async () => {
    const other = await webcrypto.subtle.generateKey(P256, true, ['sign', 'verify']);
    const otherJwk = JSON.stringify(await webcrypto.subtle.exportKey('jwk', other.publicKey));
    const res = await signed('GET', '/device-rpc/apps', null, other.privateKey as unknown as CryptoKey, otherJwk);

    expect(res.statusCode).toBe(401);
  });

  test('a signed sign-in works, sets no cookie, and sends no CORS headers', async () => {
    const res = await signed('POST', '/device-rpc/login');

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, device: { nickname: 'phone' } });
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  test('a preflight from another site gets no CORS answer', async () => {
    const res = await door.inject({
      method: 'OPTIONS',
      url: '/device-rpc/apps',
      headers: { host: DUCK, origin: 'https://evil.example' },
    });

    expect(res.statusCode).toBe(404);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  test('a signed call at an app name goes to the app, not to device RPC', async () => {
    const res = await door.inject({ method: 'POST', url: '/device-rpc/login', headers: { host: APP_HOST } });

    expect(res.statusCode).toBe(401);
    expect(res.body).toContain('Open this app in your browser first');
  });
});

describe('your apps', () => {
  test('lists the enabled apps that have a public name, and the admin page', async () => {
    const res = await signed('GET', '/device-rpc/apps');

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      apps: [
        { name: 'social', url: `https://${APP_HOST}/` },
        { name: 'photos', url: `https://photos.${DUCK}/` },
      ],
      adminPage: `${ADMIN_ORIGIN}/admin/`,
    });
  });

  test("an app's link keeps the router's outside port", async () => {
    await door.close();
    door = buildDoor(8446);

    const res = await signed('GET', '/device-rpc/apps');

    expect(res.json().apps[0].url).toBe(`https://${APP_HOST}:8446/`);
  });
});

describe('the parts', () => {
  test('the mark goes at the start of the head', () => {
    expect(withRoadMark('<html><HEAD lang="x"><title>t</title></HEAD></html>')).toBe(
      `<html><HEAD lang="x"><meta name="${ROAD_SCREEN_META_NAME}" content="apps-door"><title>t</title></HEAD></html>`,
    );
  });

  test("the mark's name matches the app", () => {
    const client = readFileSync(new URL('../../../client/src/lib/road-only.ts', import.meta.url), 'utf8');

    expect(client).toContain(`'${ROAD_SCREEN_META_NAME}'`);
  });
});
