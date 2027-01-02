import { describe, test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes, webcrypto } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { buildPublicAppsDoor, APP_DOOR_COOKIE, _test } from './public-apps-door.js';
import { doorCookieKey, signDoorCookie } from './door-cookie.js';
import { TRUST_CACHE_MS } from './door-stores.js';
import {
  CALLBACK_PATH,
  CHECK_PATH,
  CODE_PATH,
  CODE_USED_MESSAGE,
  ENROLL_PATH,
  JSQR_PATH,
  TRUST_PATH,
  scriptValue,
} from './public-apps-door-pages.js';
import { createMockEnrollCodesDb, createMockServicesDb, createMockTrustedDevicesDb } from '../db/test-helpers.js';
import { hashEnrollCode } from '../db/enroll-codes-db.js';
import type { Service } from '../db/services-db.js';
import type { TrustedDevice } from '../db/trusted-devices-db.js';
import { deviceSigningString } from '../device-crypto/verify.js';

const { hostOnly, hostMatchesServername, safeNext, isPageVisit } = _test;

const SECRET = 'test-secret-minimum-32-characters-long!!';
const DUCK = 'alice.duckdns.org';
const APP_HOST = `hello.${DUCK}`;
const P256 = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const SIGN_ALG = { name: 'ECDSA', hash: 'SHA-256' } as const;
// The tests run with no TLS, so each request names its TLS name in this header.
const SNI_HEADER = 'x-test-sni';

interface Seen {
  url?: string;
  headers: http.IncomingHttpHeaders;
}

let upstream: http.Server;
let upstreamUrl: string;
let lastSeen: Seen | null;
let door: FastifyInstance;
let doorPort: number;
let easyMode: boolean;
let devicesDb: ReturnType<typeof createMockTrustedDevicesDb>;
let enrollCodesDb: ReturnType<typeof createMockEnrollCodesDb>;
let device: TrustedDevice;
let privateKey: CryptoKey;

function appRow(overrides: Partial<Service> = {}): Service {
  return {
    id: 'hello',
    name: 'hello',
    tier: 'managed',
    upstreamUrl,
    exposure: 'host',
    egress: 'none',
    app: null,
    partOf: null,
    publicHost: APP_HOST,
    friendRefusedPaths: null,
    enabled: true,
    createdAt: new Date(),
    ...overrides,
  };
}

/** Send one request to the door with a chosen Host and TLS name, and read the whole answer. */
function call(
  host: string,
  options: { method?: string; path?: string; headers?: Record<string, string>; body?: string; sni?: string } = {},
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: doorPort,
        method: options.method ?? 'GET',
        path: options.path ?? '/',
        headers: { host, [SNI_HEADER]: options.sni ?? hostOnly(host), ...options.headers },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString() }),
        );
      },
    );
    req.on('error', reject);
    req.end(options.body);
  });
}

/** A signed request for a code, the way the device check page makes it. */
async function askForCode(body: object, key: CryptoKey = privateKey, jwk = device.publicKeyJwk) {
  const text = JSON.stringify(body);
  const ts = Date.now();
  const nonce = randomBytes(16).toString('hex');
  const signed = deviceSigningString('POST', CODE_PATH, ts, nonce, text);
  const sig = await webcrypto.subtle.sign(SIGN_ALG, key, Buffer.from(signed));

  return call(DUCK, {
    method: 'POST',
    path: CODE_PATH,
    body: text,
    headers: {
      'content-type': 'application/json',
      'x-device-signature': Buffer.from(new Uint8Array(sig)).toString('hex'),
      'x-device-public-key': jwk,
      'x-device-timestamp': String(ts),
      'x-device-nonce': nonce,
    },
  });
}

/** Run the whole device check and return the door's cookie for the app name. */
async function signIn(next = '/'): Promise<string> {
  const res = await askForCode({ host: APP_HOST, next });
  const url = new URL(JSON.parse(res.body).url);
  const back = await call(APP_HOST, { path: `${url.pathname}${url.search}` });
  const setCookie = String(back.headers['set-cookie']);

  return setCookie.split(';')[0];
}

beforeAll(async () => {
  upstream = http.createServer((req, res) => {
    lastSeen = { url: req.url, headers: req.headers };
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('hello from the app');
  });
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  upstreamUrl = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((resolve) => upstream.close(resolve));
});

beforeEach(async () => {
  await door?.close();
  lastSeen = null;
  easyMode = true;
  devicesDb = createMockTrustedDevicesDb();
  enrollCodesDb = createMockEnrollCodesDb();

  const keys = await webcrypto.subtle.generateKey(P256, true, ['sign', 'verify']);
  privateKey = keys.privateKey as unknown as CryptoKey;
  device = await devicesDb.enroll({
    nickname: 'phone',
    publicKeyJwk: JSON.stringify(await webcrypto.subtle.exportKey('jwk', keys.publicKey)),
  });

  door = buildPublicAppsDoor({
    logger: false,
    servicesDb: createMockServicesDb([
      appRow(),
      appRow({ id: 'off', name: 'off', publicHost: `off.${DUCK}`, enabled: false }),
    ]),
    trustedDevicesDb: devicesDb,
    enrollCodesDb,
    getPublicAppDomain: async () => (easyMode ? DUCK : null),
    jwtSecret: SECRET,
    servernameOf: (req) => req.headers[SNI_HEADER] as string | undefined,
  });
  await door.listen({ port: 0, host: '127.0.0.1' });
  doorPort = (door.server.address() as AddressInfo).port;
});

describe('which names the door answers', () => {
  test.each([
    ['a name that is not stored', `other.${DUCK}`],
    ['a stored name of an app that is off', `off.${DUCK}`],
    ['the bare Duck DNS name', DUCK],
    ['the admin name', `alice-admin.duckdns.org`],
    ['an .idknet name', 'hello.abcd1234.idknet'],
    ['an IP address', '203.0.113.5'],
  ])('%s gets 404 and never reaches an app', async (_label, host) => {
    const res = await call(host, { headers: { accept: 'text/html' } });

    expect(res.status).toBe(404);
    expect(lastSeen).toBeNull();
  });

  test('in the private mode, an app name gets 404', async () => {
    easyMode = false;

    const res = await call(APP_HOST, { headers: { accept: 'text/html' } });

    expect(res.status).toBe(404);
    expect(lastSeen).toBeNull();
  });

  test('a Host that is not the TLS name is refused', async () => {
    const res = await call(APP_HOST, { sni: `other.${DUCK}`, headers: { cookie: await signIn() } });

    expect(res.status).toBe(421);
    expect(lastSeen).toBeNull();
  });

  test('a request with no TLS name is refused', async () => {
    const res = await call(APP_HOST, { sni: '' });

    expect(res.status).toBe(421);
  });

  test.each(['/admin/', '/auth/login', '/identity/devices', '/services', '/device-rpc/login'])(
    'the admin route %s is not on this door',
    async (path) => {
      expect((await call(DUCK, { path })).status).toBe(404);
      expect((await call(`localhost`, { path })).status).toBe(404);
    },
  );
});

describe('a request with no cookie', () => {
  test('a page visit goes to the device check at the bare Duck DNS name', async () => {
    const res = await call(APP_HOST, { path: '/home?tab=1', headers: { 'sec-fetch-mode': 'navigate' } });

    expect(res.status).toBe(302);

    const location = new URL(String(res.headers.location));

    expect(location.origin).toBe(`https://${DUCK}`);
    expect(location.pathname).toBe(CHECK_PATH);
    expect(location.searchParams.get('host')).toBe(APP_HOST);
    expect(location.searchParams.get('next')).toBe('/home?tab=1');
    expect(lastSeen).toBeNull();
  });

  test("a script's call gets 401", async () => {
    const res = await call(APP_HOST, { path: '/api/v1/timelines/home', headers: { accept: 'application/json' } });

    expect(res.status).toBe(401);
    expect(lastSeen).toBeNull();
  });

  test('a POST gets 401, also when it asks for HTML', async () => {
    const res = await call(APP_HOST, { method: 'POST', headers: { accept: 'text/html' } });

    expect(res.status).toBe(401);
  });
});

describe('the device check page', () => {
  test('is served at the bare Duck DNS name, with a script nonce', async () => {
    const res = await call(DUCK, { path: `${CHECK_PATH}?host=${APP_HOST}` });

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.headers['content-security-policy']).toMatch(/script-src 'self' 'nonce-[^']+'/);
    expect(res.body).toContain(CODE_PATH);
    // With no key, the page goes to the trust page first.
    expect(res.body).toContain(TRUST_PATH);
  });

  test('is not served at an app name or in the private mode', async () => {
    expect((await call(APP_HOST, { path: CHECK_PATH })).status).toBe(404);

    easyMode = false;

    expect((await call(DUCK, { path: CHECK_PATH })).status).toBe(404);
  });
});

describe('the code', () => {
  test('a signed request gets a code, and the code sets the cookie and goes to next', async () => {
    const res = await askForCode({ host: APP_HOST, next: '/home' });

    expect(res.status).toBe(200);

    const url = new URL(JSON.parse(res.body).url);

    expect(url.origin).toBe(`https://${APP_HOST}`);
    expect(url.pathname).toBe(CALLBACK_PATH);

    const back = await call(APP_HOST, { path: `${url.pathname}${url.search}` });

    expect(back.status).toBe(302);
    expect(back.headers.location).toBe('/home');

    const setCookie = String(back.headers['set-cookie']);

    expect(setCookie).toMatch(new RegExp(`^${APP_DOOR_COOKIE}=`));
    expect(setCookie).toContain('Path=/');
    expect(setCookie).toContain('Secure');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).not.toContain('Domain=');
  });

  test('an unsigned request, or one from an unknown key, gets 401', async () => {
    const unsigned = await call(DUCK, {
      method: 'POST',
      path: CODE_PATH,
      body: JSON.stringify({ host: APP_HOST }),
      headers: { 'content-type': 'application/json' },
    });

    expect(unsigned.status).toBe(401);

    const stranger = await webcrypto.subtle.generateKey(P256, true, ['sign', 'verify']);
    const strangerJwk = JSON.stringify(await webcrypto.subtle.exportKey('jwk', stranger.publicKey));

    expect(
      (await askForCode({ host: APP_HOST }, stranger.privateKey as unknown as CryptoKey, strangerJwk)).status,
    ).toBe(401);
  });

  test.each([`other.${DUCK}`, `off.${DUCK}`, DUCK, 'evil.example', `HELLO.${DUCK}`, 42])(
    'a code for %s is refused',
    async (host) => {
      expect((await askForCode({ host })).status).toBe(400);
    },
  );

  test('a code is not asked for at an app name', async () => {
    const res = await call(APP_HOST, {
      method: 'POST',
      path: CODE_PATH,
      body: '{}',
      headers: { 'content-type': 'application/json' },
    });

    expect(res.status).toBe(404);
  });

  test('a code works once', async () => {
    const url = new URL(JSON.parse((await askForCode({ host: APP_HOST })).body).url);
    const path = `${url.pathname}${url.search}`;

    expect((await call(APP_HOST, { path })).status).toBe(302);

    const again = await call(APP_HOST, { path });

    expect(again.status).toBe(403);
    expect(again.headers['set-cookie']).toBeUndefined();
  });

  test('a made-up code is refused', async () => {
    expect((await call(APP_HOST, { path: `${CALLBACK_PATH}?code=nope` })).status).toBe(403);
  });

  test('a code for one app does not work on another app', async () => {
    const other = buildPublicAppsDoor({
      logger: false,
      servicesDb: createMockServicesDb([appRow(), appRow({ id: 'two', name: 'two', publicHost: `two.${DUCK}` })]),
      trustedDevicesDb: devicesDb,
      enrollCodesDb: createMockEnrollCodesDb(),
      getPublicAppDomain: async () => DUCK,
      jwtSecret: SECRET,
      servernameOf: (req) => req.headers.host,
    });
    const code = new URL(JSON.parse((await askForCode({ host: APP_HOST })).body).url).searchParams.get('code');
    const res = await other.inject({ url: `${CALLBACK_PATH}?code=${code}`, headers: { host: `two.${DUCK}` } });

    expect(res.statusCode).toBe(403);
    await other.close();
  });

  test('a code of a device revoked after it was given is refused', async () => {
    const url = new URL(JSON.parse((await askForCode({ host: APP_HOST })).body).url);
    await devicesDb.revoke(device.id);

    const res = await call(APP_HOST, { path: `${url.pathname}${url.search}` });

    // A plain page, not the device check again, which would loop.
    expect(res.status).toBe(403);
    expect(res.body).toContain('This device is not trusted any more.');
    expect(res.headers.location).toBeUndefined();
  });

  test('an unsafe next goes to /', async () => {
    const url = new URL(JSON.parse((await askForCode({ host: APP_HOST, next: '//evil.example/' })).body).url);

    expect(url.searchParams.get('next')).toBe('/');

    // A next changed on the way back is checked again.
    url.searchParams.set('next', 'https://evil.example/');
    const back = await call(APP_HOST, { path: `${url.pathname}${url.search}` });

    expect(back.headers.location).toBe('/');
  });
});

describe('a request with the cookie', () => {
  test('reaches the app, with the door cookie removed and the app cookies kept', async () => {
    const cookie = await signIn();
    const res = await call(APP_HOST, { path: '/feed', headers: { cookie: `app_session=abc; ${cookie}; theme=dark` } });

    expect(res.status).toBe(200);
    expect(res.body).toBe('hello from the app');
    expect(lastSeen?.url).toBe('/feed');
    expect(lastSeen?.headers.cookie).toBe('app_session=abc; theme=dark');
    expect(lastSeen?.headers.host).toBe(APP_HOST);
  });

  test('with only the door cookie, the app gets no Cookie header', async () => {
    await call(APP_HOST, { headers: { cookie: await signIn() } });

    expect(lastSeen?.headers.cookie).toBeUndefined();
  });

  test('does not work on another app name', async () => {
    const other = buildPublicAppsDoor({
      logger: false,
      servicesDb: createMockServicesDb([appRow({ publicHost: `two.${DUCK}` })]),
      trustedDevicesDb: devicesDb,
      enrollCodesDb: createMockEnrollCodesDb(),
      getPublicAppDomain: async () => DUCK,
      jwtSecret: SECRET,
      servernameOf: (req) => req.headers.host,
    });
    const res = await other.inject({ url: '/', headers: { host: `two.${DUCK}`, cookie: await signIn() } });

    expect(res.statusCode).toBe(401);
    await other.close();
  });

  test('from a revoked device is refused within the check time', async () => {
    const cookie = await signIn();

    expect((await call(APP_HOST, { headers: { cookie } })).status).toBe(200);

    await devicesDb.revoke(device.id);
    await new Promise((resolve) => setTimeout(resolve, TRUST_CACHE_MS + 100));
    lastSeen = null;

    expect((await call(APP_HOST, { headers: { cookie, accept: 'application/json' } })).status).toBe(401);
    expect(lastSeen).toBeNull();
  }, 15_000);

  test('a node session cookie or a forged cookie does not let you in', async () => {
    const forged = `${APP_DOOR_COOKIE}=${signDoorCookie(doorCookieKey('another-secret-of-at-least-32-chars!!'), {
      deviceId: device.id,
      host: APP_HOST,
      expiresAt: Date.now() + 60_000,
    })}`;

    expect((await call(APP_HOST, { headers: { cookie: forged } })).status).toBe(401);
  });
});

describe('the parts', () => {
  test('hostOnly drops the port, the trailing dot, and the case', () => {
    expect(hostOnly('Hello.Alice.DuckDNS.org.:443')).toBe('hello.alice.duckdns.org');
    expect(hostOnly('[::1]:8446')).toBe('[::1]');
    expect(hostOnly(undefined)).toBe('');
  });

  test('hostMatchesServername needs a TLS name', () => {
    expect(hostMatchesServername(`${APP_HOST}:443`, APP_HOST)).toBe(true);
    expect(hostMatchesServername(APP_HOST, `other.${DUCK}`)).toBe(false);
    expect(hostMatchesServername(APP_HOST, undefined)).toBe(false);
    expect(hostMatchesServername(undefined, APP_HOST)).toBe(false);
  });

  test.each([
    ['/', '/'],
    ['/a/b?c=1#d', '/a/b?c=1#d'],
    ['//evil.example', '/'],
    ['/\\evil.example', '/'],
    ['https://evil.example/', '/'],
    ['evil', '/'],
    ['/a\r\nset-cookie: x', '/'],
    [`/${'a'.repeat(3000)}`, '/'],
    ['/.idk-door/callback?code=x', '/'],
    [undefined, '/'],
    [42, '/'],
  ])('safeNext(%#) is %j', (next, expected) => {
    expect(safeNext(next)).toBe(expected);
  });

  test('isPageVisit tells a page visit from a call', () => {
    const req = (method: string, headers: Record<string, string>) => ({ method, headers }) as http.IncomingMessage;

    expect(isPageVisit(req('GET', { 'sec-fetch-mode': 'navigate' }))).toBe(true);
    expect(isPageVisit(req('GET', { 'sec-fetch-mode': 'cors', accept: 'text/html' }))).toBe(false);
    expect(isPageVisit(req('GET', { accept: 'text/html,*/*' }))).toBe(true);
    expect(isPageVisit(req('GET', { accept: 'application/json' }))).toBe(false);
    expect(isPageVisit(req('POST', { 'sec-fetch-mode': 'navigate' }))).toBe(false);
  });
});

describe('the trust page', () => {
  async function newJwk(): Promise<string> {
    const keys = await webcrypto.subtle.generateKey(P256, true, ['sign', 'verify']);
    return JSON.stringify(await webcrypto.subtle.exportKey('jwk', keys.publicKey));
  }

  async function makeCode(code: string, expiresAt = new Date(Date.now() + 60_000)) {
    await enrollCodesDb.create({ codeHash: hashEnrollCode(code), expiresAt });
  }

  function redeem(body: object, host = DUCK) {
    return call(host, {
      method: 'POST',
      path: ENROLL_PATH,
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
    });
  }

  test('is served at the bare Duck DNS name with a strict policy, and takes the device check as next', async () => {
    const next = `${CHECK_PATH}?host=${APP_HOST}&next=%2F`;
    const res = await call(DUCK, { path: `${TRUST_PATH}?next=${encodeURIComponent(next)}` });

    expect(res.status).toBe(200);
    expect(res.headers['content-security-policy']).toMatch(/default-src 'none'; script-src 'self' 'nonce-[^']+'/);
    expect(res.headers['content-security-policy']).toContain("connect-src 'self'");
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.body).toContain(`const NEXT = ${scriptValue(next)};`);
    expect(res.body).toContain('<noscript>');
    expect(res.body).toContain('Scan the code');
  });

  test.each([
    '/admin/x',
    'https://evil.example/',
    '//evil.example',
    `/${CHECK_PATH}`,
    `${CHECK_PATH}?next=</script><meta http-equiv=refresh content=0;url=https://evil.example>`,
  ])('a next of %s is dropped', async (next) => {
    const res = await call(DUCK, { path: `${TRUST_PATH}?next=${encodeURIComponent(next)}` });

    expect(res.body).toContain('const NEXT = null;');
    expect(res.body).not.toContain('evil.example');
  });

  test('keeps the road screen as next', async () => {
    const res = await call(DUCK, { path: `${TRUST_PATH}?next=${encodeURIComponent('/admin/')}` });

    expect(res.body).toContain(`const NEXT = ${scriptValue('/admin/')};`);
  });

  test('a script break-out in next never reaches the page', async () => {
    const res = await call(DUCK, {
      path: `${TRUST_PATH}?next=${encodeURIComponent(`${CHECK_PATH}?a=</script><script>alert(1)</script>`)}`,
    });

    expect(res.body.match(/<\/script>/g)).toHaveLength(1);
  });

  test('is not served at an app name or in the private mode', async () => {
    expect((await call(APP_HOST, { path: TRUST_PATH })).status).toBe(404);
    expect((await redeem({}, APP_HOST)).status).toBe(404);

    easyMode = false;

    expect((await call(DUCK, { path: TRUST_PATH })).status).toBe(404);
    expect((await redeem({})).status).toBe(404);
  });

  test('a good code trusts the device, once', async () => {
    await makeCode('good-code');
    const jwk = await newJwk();
    const res = await redeem({ code: 'good-code', nickname: 'phone 2', publicKeyJwk: jwk });

    expect(res.status).toBe(201);
    expect(await devicesDb.findActiveByPublicKey(jwk)).not.toBeNull();

    const again = await redeem({ code: 'good-code', nickname: 'phone 3', publicKeyJwk: await newJwk() });

    expect(again.status).toBe(403);
    expect(JSON.parse(again.body).message).toBe(CODE_USED_MESSAGE);
  });

  test('an expired or unknown code says it was used or ran out', async () => {
    await makeCode('old-code', new Date(Date.now() - 1000));

    for (const code of ['old-code', 'no-such-code']) {
      const res = await redeem({ code, nickname: 'phone', publicKeyJwk: await newJwk() });

      expect(res.status).toBe(403);
      expect(JSON.parse(res.body).message).toBe(CODE_USED_MESSAGE);
    }
  });

  test('making a code is not on this door', async () => {
    expect((await call(DUCK, { method: 'POST', path: '/identity/enroll-codes' })).status).toBe(404);
    expect((await redeem({}, DUCK)).status).toBe(400);
    expect(
      (
        await call(DUCK, {
          method: 'POST',
          path: '/identity/enroll',
          body: '{}',
          headers: { 'content-type': 'application/json' },
        })
      ).status,
    ).toBe(404);
  });
});

describe('refusals of a signed request for a code', () => {
  test('an unknown key names its reason, so the page goes to the trust page', async () => {
    const stranger = await webcrypto.subtle.generateKey(P256, true, ['sign', 'verify']);
    const jwk = JSON.stringify(await webcrypto.subtle.exportKey('jwk', stranger.publicKey));
    const res = await askForCode({ host: APP_HOST }, stranger.privateKey as unknown as CryptoKey, jwk);

    expect(res.status).toBe(401);
    expect(JSON.parse(res.body).reason).toBe('unknown-device');
  });

  test('a wrong clock names its reason', async () => {
    const res = await call(DUCK, {
      method: 'POST',
      path: CODE_PATH,
      body: '{}',
      headers: {
        'content-type': 'application/json',
        'x-device-signature': 'ab',
        'x-device-public-key': device.publicKeyJwk,
        'x-device-timestamp': String(Date.now() - 60 * 60 * 1000),
        'x-device-nonce': randomBytes(16).toString('hex'),
      },
    });

    expect(JSON.parse(res.body).reason).toBe('bad-time');
  });
});

describe('the trust page in plain words', () => {
  test('a refused name or key gets plain words, not a server error', async () => {
    const res = await call(DUCK, {
      method: 'POST',
      path: ENROLL_PATH,
      body: JSON.stringify({ code: 'x', nickname: '', publicKeyJwk: '{}' }),
      headers: { 'content-type': 'application/json' },
    });

    expect(res.status).toBe(400);
    expect(JSON.parse(res.body)).toEqual({
      reason: 'bad-nickname',
      message: expect.stringMatching(/^Give this device a name/),
    });
  });
});

describe('jsQR for the scanner', () => {
  let withJsqr: FastifyInstance;

  beforeEach(() => {
    withJsqr = buildPublicAppsDoor({
      logger: false,
      servicesDb: createMockServicesDb([appRow()]),
      trustedDevicesDb: devicesDb,
      enrollCodesDb,
      getPublicAppDomain: async () => (easyMode ? DUCK : null),
      jwtSecret: SECRET,
      servernameOf: (req) => req.headers.host,
      jsqrFile: new URL('../../../client/node_modules/jsqr/dist/jsQR.js', import.meta.url).pathname,
    });
  });

  test('is served at the bare Duck DNS name only', async () => {
    const res = await withJsqr.inject({ url: JSQR_PATH, headers: { host: DUCK } });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/javascript');
    expect(res.body).toContain('jsQR');
    expect((await withJsqr.inject({ url: JSQR_PATH, headers: { host: APP_HOST } })).statusCode).toBe(404);

    easyMode = false;

    expect((await withJsqr.inject({ url: JSQR_PATH, headers: { host: DUCK } })).statusCode).toBe(404);
    await withJsqr.close();
  });

  test('with no file, the door answers 404', async () => {
    expect((await call(DUCK, { path: JSQR_PATH })).status).toBe(404);
    await withJsqr.close();
  });
});

describe('when the router opens another outside port', () => {
  test('a link names the port only when it is not 443', () => {
    expect(_test.doorOrigin(DUCK, 443)).toBe(`https://${DUCK}`);
    expect(_test.doorOrigin(DUCK, 8446)).toBe(`https://${DUCK}:8446`);
  });

  test('the device check and the way back to the app keep the outside port', async () => {
    const withPort = buildPublicAppsDoor({
      logger: false,
      servicesDb: createMockServicesDb([appRow()]),
      trustedDevicesDb: devicesDb,
      enrollCodesDb: createMockEnrollCodesDb(),
      getPublicAppDomain: async () => DUCK,
      jwtSecret: SECRET,
      outsidePort: 8446,
      servernameOf: (req) => req.headers.host?.split(':')[0],
    });
    const visit = await withPort.inject({
      url: '/home',
      headers: { host: APP_HOST, 'sec-fetch-mode': 'navigate' },
    });

    expect(new URL(String(visit.headers.location)).origin).toBe(`https://${DUCK}:8446`);
    await withPort.close();
  });
});
