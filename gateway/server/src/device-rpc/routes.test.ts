import { describe, test, expect, beforeAll, afterAll, vi } from 'vitest';
import { randomBytes, webcrypto, X509Certificate } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import { buildPeerApp } from '../app.js';
import { inboundCallLimits } from '../proxy/call-limits.js';
import {
  createIdentityService,
  type IdentityDb,
  type IdentityService,
  type PublicIdentity,
} from '../identity/service.js';
import { createMockTrustStoreDb, createMockServicesDb } from '../db/test-helpers.js';
import type { TrustStoreDb } from '../db/trust-store-db.js';
import type { TrustedDevice, TrustedDevicesDb } from '../db/trusted-devices-db.js';
import { deviceSigningString } from '../device-crypto/verify.js';
import { _test as DEVICE_HEADERS, registerCaCheckRoute } from './routes.js';

const { doorUse } = DEVICE_HEADERS;
import { generateMldsaKeyPair } from '../crypto/node-code.js';
import { createTestNode, type TestNode } from '../crypto/test-helpers.js';
import { generateCa, signLeaf } from '../tls/custom-ca.js';
import { pinnedRequest } from '../net/pinned-fetch.js';

// The invite to a friend's node goes out through pinnedRequest. The mock stands in
// for the friend's node, so a test can say whether it answers.
vi.mock('../net/pinned-fetch.js', () => ({
  pinnedRequest: vi.fn(),
}));

// A trusted device away from home signs in with its P-256 key over device RPC,
// then uses the device session to reach a service (the guestbook) through the
// peer door's service proxy: the same proxy friends use, but let in by a device
// session instead of a peer signature.

const JWT_SECRET = 'test-secret-minimum-32-characters-long!!';
const P256 = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const SIGN_ALG = { name: 'ECDSA', hash: 'SHA-256' } as const;

// The login reply carries the node's name and code text, so the stub db answers getIdentity
// with only the fields those need, and has no CA. Nothing else on these paths reads it.
const HOME_MLDSA = generateMldsaKeyPair();
const stubIdentityDb = {
  async getIdentity() {
    return {
      nickname: 'home-node',
      publicKey: `ed25519:${Buffer.alloc(32, 1).toString('base64')}`,
      nodeUrl: 'https://node.example:8443',
      mldsaPublicKey: HOME_MLDSA.publicKey,
      nodeCaCertPem: 'node CA',
    };
  },
  async getCurrentCa() {
    return null;
  },
} as unknown as IdentityDb;

/** A trusted-devices DB holding a single enrolled device. */
function mockTrustedDevicesDb(device: TrustedDevice): TrustedDevicesDb {
  return {
    async list() {
      return [device];
    },
    async findActiveByPublicKey(publicKeyJwk) {
      const match = publicKeyJwk === device.publicKeyJwk && device.status === 'active';
      return match ? device : null;
    },
    async enroll() {
      throw new Error('enroll not used in this test');
    },
    async revoke() {
      return true;
    },
    async remove() {
      return true;
    },
    async recordSeen() {},
    async recordCaConfirmed() {},
    async recordDoorUse() {},
    async isActive(id) {
      return id === device.id && device.status === 'active';
    },
  };
}

async function generateDeviceCredential() {
  const keys = await webcrypto.subtle.generateKey(P256, true, ['sign', 'verify']);
  const jwk = JSON.stringify(await webcrypto.subtle.exportKey('jwk', keys.publicKey));
  // Node's WebCrypto key, typed as the DOM's, which the app code and the helpers here use.
  return { privateKey: keys.privateKey as unknown as CryptoKey, jwk };
}

/** A signed request's signature, and the random id (nonce) inside the signed string. */
interface SignedRequest {
  signature: string;
  nonce: string;
}

/** Sign a device request the way the app does: raw ECDSA P-256, hex-encoded, with a fresh nonce. */
async function signDeviceRequest(
  privateKey: CryptoKey,
  method: string,
  path: string,
  ts: number,
  body: string | null,
): Promise<SignedRequest> {
  const nonce = randomBytes(16).toString('hex');
  const signingString = deviceSigningString(method, path, ts, nonce, body);
  const sig = await webcrypto.subtle.sign(SIGN_ALG, privateKey, Buffer.from(signingString, 'utf-8'));
  return { signature: Buffer.from(new Uint8Array(sig)).toString('hex'), nonce };
}

let upstream: FastifyInstance;
let upstreamUrl: string;

beforeAll(async () => {
  upstream = Fastify();
  upstream.get('/', async () => ({ message: 'Hello from Guestbook' }));
  upstreamUrl = await upstream.listen({ port: 0 });
});

afterAll(async () => {
  await upstream.close();
});

function buildApp(
  trustedDevicesDb: TrustedDevicesDb,
  identity: Partial<IdentityService> = {},
  trustStoreDb: TrustStoreDb = createMockTrustStoreDb(),
): FastifyInstance {
  return buildPeerApp({
    logger: false,
    identityService: {
      ...createIdentityService({ db: stubIdentityDb, encryptionSecret: JWT_SECRET }),
      // The stub db holds no node key. The friend's node is a mock, so any headers and card do.
      signRequest: async () => ({}) as Awaited<ReturnType<IdentityService['signRequest']>>,
      getSignedCard: async () => ({ version: 4, payload: '{}', sig_ed25519: 'e', sig_mldsa87: 'm' }),
      ...identity,
    },
    trustStoreDb,
    trustedDevicesDb,
    inboundLimits: inboundCallLimits(),
    ownHashDomain: 'abcd1234',
    servicesDb: createMockServicesDb([
      {
        id: 'svc-1',
        name: 'guestbook',
        tier: 'first-party',
        upstreamUrl,
        exposure: 'path',
        egress: 'none',
        app: null,
        partOf: null,
        publicHost: null,
        friendRefusedPaths: [],
        enabled: true,
        createdAt: new Date(),
      },
      {
        id: 'svc-2',
        name: 'draft',
        tier: 'byo',
        upstreamUrl: 'http://draft:1',
        exposure: 'path',
        egress: 'none',
        app: null,
        partOf: null,
        publicHost: null,
        friendRefusedPaths: null,
        enabled: false,
        createdAt: new Date(),
      },
      {
        id: 'svc-3',
        name: 'social',
        tier: 'byo',
        upstreamUrl: 'http://social:8080',
        exposure: 'host',
        egress: 'peers',
        app: null,
        partOf: null,
        publicHost: null,
        friendRefusedPaths: null,
        enabled: true,
        createdAt: new Date(),
      },
      {
        id: 'svc-4',
        name: 'old-door',
        tier: 'byo',
        upstreamUrl: 'http://old-door:1',
        exposure: 'dedicated-port',
        egress: 'none',
        app: null,
        partOf: null,
        publicHost: null,
        friendRefusedPaths: null,
        enabled: true,
        createdAt: new Date(),
      },
    ]),
    serviceMap: { guestbook: upstreamUrl },
    jwtSecret: JWT_SECRET,
  });
}

function enrolledDevice(jwk: string): TrustedDevice {
  return {
    id: 'dev-1',
    nickname: 'my-phone',
    publicKeyJwk: jwk,
    status: 'active',
    enrolledAt: new Date(),
    lastSeenAt: null,
    lastSeenIp: null,
    caConfirmedFingerprint: null,
    adminDoor: null,
    publicDoor: null,
  };
}

function signedHeaders(signed: SignedRequest, jwk: string, ts: number): Record<string, string> {
  return {
    [DEVICE_HEADERS.DEVICE_SIGNATURE_HEADER]: signed.signature,
    [DEVICE_HEADERS.DEVICE_PUBLIC_KEY_HEADER]: jwk,
    [DEVICE_HEADERS.DEVICE_TIMESTAMP_HEADER]: String(ts),
    [DEVICE_HEADERS.DEVICE_NONCE_HEADER]: signed.nonce,
  };
}

test('a device away from home signs in over device RPC and reaches the guestbook through the peer door', async () => {
  const { privateKey, jwk } = await generateDeviceCredential();
  const devices = mockTrustedDevicesDb(enrolledDevice(jwk));
  const recordDoorUse = vi.spyOn(devices, 'recordDoorUse');
  const app = buildApp(devices);
  await app.ready();

  // 1. Sign in: sign POST /device-rpc/login (no body) with the device key.
  const ts = Date.now();
  const signed = await signDeviceRequest(privateKey, 'POST', '/device-rpc/login', ts, null);
  const login = await app.inject({
    method: 'POST',
    url: '/device-rpc/login',
    headers: signedHeaders(signed, jwk, ts),
  });

  expect(login.statusCode).toBe(200);
  expect(login.json()).toMatchObject({
    ok: true,
    device: { nickname: 'my-phone' },
    node: { nickname: 'home-node', publicAddress: 'https://node.example:8443' },
  });
  // The node's own code text, which the road screen shows as your QR code.
  expect(login.json().node.codeText).toMatch(/^IDK4:[A-Za-z0-9_-]{64};https:\/\/node\.example:8443;home-node$/);

  // The road screen's address on the public door, for the CA panel's list.
  expect(recordDoorUse).toHaveBeenCalledWith('dev-1', 'public', { name: 'localhost', letsEncrypt: false });

  const session = login.cookies.find((c) => c.name === 'idk_session');
  expect(session).toBeTruthy();

  // 2. Use the device session to reach the guestbook through the service proxy.
  const guestbook = await app.inject({
    method: 'GET',
    url: '/guestbook',
    cookies: { idk_session: session!.value },
  });

  await app.close();

  expect(guestbook.statusCode).toBe(200);
  expect(guestbook.json()).toEqual({ message: 'Hello from Guestbook' });
});

test('GET /device-rpc/services gives a path app its path on this door, an app with its own name its address, and other apps neither', async () => {
  const { privateKey, jwk } = await generateDeviceCredential();
  const app = buildApp(mockTrustedDevicesDb(enrolledDevice(jwk)));
  await app.ready();

  const ts = Date.now();
  const signed = await signDeviceRequest(privateKey, 'GET', '/device-rpc/services', ts, null);
  const res = await app.inject({
    method: 'GET',
    url: '/device-rpc/services',
    headers: signedHeaders(signed, jwk, ts),
  });

  await app.close();

  expect(res.statusCode).toBe(200);
  expect(res.json()).toEqual({
    services: [
      { name: 'guestbook', path: '/guestbook/', address: null },
      { name: 'social', path: null, address: 'https://social.abcd1234.idknet/' },
      { name: 'old-door', path: null, address: null },
    ],
  });
});

test('GET /device-rpc/ca gives a trusted device the current CA, the new CA, and the end of the overlap', async () => {
  const { privateKey, jwk } = await generateDeviceCredential();
  const endsAt = new Date('2027-01-12T00:00:00Z');
  const app = buildApp(mockTrustedDevicesDb(enrolledDevice(jwk)), {
    getCustomCaCert: async () => 'CURRENT PEM',
    getNextCaCert: async () => null,
    getCaOverlap: async () => ({ endsAt, latestEnd: endsAt, crossSignedPem: 'COPY', remindedAt: null }),
    getIdentity: async () =>
      ({ nickname: 'alice', contactCard: { hash_domain: 'abcd1234' } }) as unknown as PublicIdentity,
  });
  await app.ready();

  const ts = Date.now();
  const signed = await signDeviceRequest(privateKey, 'GET', '/device-rpc/ca', ts, null);
  const res = await app.inject({ method: 'GET', url: '/device-rpc/ca', headers: signedHeaders(signed, jwk, ts) });
  const unsigned = await app.inject({ method: 'GET', url: '/device-rpc/ca' });

  await app.close();

  expect(res.statusCode).toBe(200);
  expect(res.json()).toEqual({
    current: 'CURRENT PEM',
    next: null,
    overlapEndsAt: endsAt.toISOString(),
    fileName: 'idk-net-abcd1234-alice-ca.crt',
  });
  expect(unsigned.statusCode).toBe(401);
});

// The CA test lives on the admin door. A bare app with only that route stands in for it.
async function buildCaCheckApp(devices: TrustedDevicesDb, caCertPem: string): Promise<FastifyInstance> {
  const app = Fastify();
  await registerCaCheckRoute(app, {
    trustedDevicesDb: devices,
    identityService: { getCustomCaCert: async () => caCertPem } as unknown as IdentityService,
  });
  await app.ready();
  return app;
}

test('POST /device-rpc/ca-check on the admin door records the current CA for the signing device', async () => {
  const { privateKey, jwk } = await generateDeviceCredential();
  const devices = mockTrustedDevicesDb(enrolledDevice(jwk));
  const recordCaConfirmed = vi.spyOn(devices, 'recordCaConfirmed');
  const recordDoorUse = vi.spyOn(devices, 'recordDoorUse');
  const ca = await generateCa('alice personal CA');
  const app = await buildCaCheckApp(devices, ca.certPem);

  const ts = Date.now();
  const signed = await signDeviceRequest(privateKey, 'POST', '/device-rpc/ca-check', ts, null);
  const res = await app.inject({
    method: 'POST',
    url: '/device-rpc/ca-check',
    headers: { ...signedHeaders(signed, jwk, ts), origin: 'https://evil.example' },
  });

  await app.close();

  expect(res.statusCode).toBe(200);
  expect(recordCaConfirmed).toHaveBeenCalledWith('dev-1', new X509Certificate(ca.certPem).fingerprint256);
  expect(recordDoorUse).toHaveBeenCalledWith('dev-1', 'admin', { name: 'localhost', letsEncrypt: false });
  // No CORS: a page at another address can not read the answer.
  expect(res.headers['access-control-allow-origin']).toBeUndefined();
});

test('the CA test refuses an unsigned request and a removed device', async () => {
  const { privateKey, jwk } = await generateDeviceCredential();
  const removed = { ...enrolledDevice(jwk), status: 'revoked' as const };
  const devices = mockTrustedDevicesDb(removed);
  const recordCaConfirmed = vi.spyOn(devices, 'recordCaConfirmed');
  const app = await buildCaCheckApp(devices, (await generateCa('alice personal CA')).certPem);

  const ts = Date.now();
  const signed = await signDeviceRequest(privateKey, 'POST', '/device-rpc/ca-check', ts, null);
  const fromRemoved = await app.inject({
    method: 'POST',
    url: '/device-rpc/ca-check',
    headers: signedHeaders(signed, jwk, ts),
  });
  const unsigned = await app.inject({ method: 'POST', url: '/device-rpc/ca-check' });

  await app.close();

  expect(fromRemoved.statusCode).toBe(401);
  expect(unsigned.statusCode).toBe(401);
  expect(recordCaConfirmed).not.toHaveBeenCalled();
});

test('after you remove a device, its session no longer reaches your services', async () => {
  const { privateKey, jwk } = await generateDeviceCredential();
  const device = enrolledDevice(jwk);
  const app = buildApp(mockTrustedDevicesDb(device));
  await app.ready();

  const ts = Date.now();
  const signed = await signDeviceRequest(privateKey, 'POST', '/device-rpc/login', ts, null);
  const login = await app.inject({
    method: 'POST',
    url: '/device-rpc/login',
    headers: signedHeaders(signed, jwk, ts),
  });
  const session = login.cookies.find((c) => c.name === 'idk_session')!.value;

  const before = await app.inject({ method: 'GET', url: '/guestbook', cookies: { idk_session: session } });
  device.status = 'revoked';
  const after = await app.inject({ method: 'GET', url: '/guestbook', cookies: { idk_session: session } });

  await app.close();

  expect(before.statusCode).toBe(200);
  // The proxy sends a refused session to the start page, as it does with no session.
  expect(after.statusCode).toBe(302);
});

test('an action without a signature is refused', async () => {
  const { jwk } = await generateDeviceCredential();
  const app = buildApp(mockTrustedDevicesDb(enrolledDevice(jwk)));
  await app.ready();

  const res = await app.inject({ method: 'GET', url: '/device-rpc/services' });

  await app.close();

  expect(res.statusCode).toBe(401);
});

// The order of the P-256 group. For a valid signature (r, s), (r, n - s) is valid too.
const P256_ORDER = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');

/** Turn a raw r||s signature into the second valid signature for the same request. */
function flipS(signatureHex: string): string {
  const s = BigInt(`0x${signatureHex.slice(64)}`);
  return signatureHex.slice(0, 64) + (P256_ORDER - s).toString(16).padStart(64, '0');
}

describe('replay guard', () => {
  async function servicesRequest() {
    const { privateKey, jwk } = await generateDeviceCredential();
    const app = buildApp(mockTrustedDevicesDb(enrolledDevice(jwk)));
    await app.ready();
    const ts = Date.now();
    const signed = await signDeviceRequest(privateKey, 'GET', '/device-rpc/services', ts, null);
    const send = (headers: Record<string, string>) =>
      app.inject({ method: 'GET', url: '/device-rpc/services', headers });
    return { app, signed, jwk, ts, send };
  }

  test('the same signed request works once', async () => {
    const { app, signed, jwk, ts, send } = await servicesRequest();
    const first = await send(signedHeaders(signed, jwk, ts));
    const again = await send(signedHeaders(signed, jwk, ts));

    await app.close();

    expect(first.statusCode).toBe(200);
    expect(again.statusCode).toBe(401);
    expect(again.json()).toEqual({ error: 'replayed request' });
  });

  test('a second valid signature for the same request is refused too', async () => {
    const { app, signed, jwk, ts, send } = await servicesRequest();
    await send(signedHeaders(signed, jwk, ts));
    const flipped = await send(signedHeaders({ ...signed, signature: flipS(signed.signature) }, jwk, ts));

    await app.close();

    // The flipped signature checks out, so only the nonce stops it.
    expect(flipped.json()).toEqual({ error: 'replayed request' });
  });

  test('a replayed sign-in gets no session', async () => {
    const { privateKey, jwk } = await generateDeviceCredential();
    const app = buildApp(mockTrustedDevicesDb(enrolledDevice(jwk)));
    await app.ready();
    const ts = Date.now();
    const signed = await signDeviceRequest(privateKey, 'POST', '/device-rpc/login', ts, null);
    const login = () =>
      app.inject({ method: 'POST', url: '/device-rpc/login', headers: signedHeaders(signed, jwk, ts) });
    const first = await login();
    const again = await login();

    await app.close();

    expect(first.statusCode).toBe(200);
    expect(again.statusCode).toBe(401);
    expect(again.headers['set-cookie']).toBeUndefined();
  });

  test('a request without a nonce, or with a malformed one, is refused', async () => {
    const { app, signed, jwk, ts, send } = await servicesRequest();
    const headers = signedHeaders(signed, jwk, ts);
    const { [DEVICE_HEADERS.DEVICE_NONCE_HEADER]: _nonce, ...withoutNonce } = headers;
    const missing = await send(withoutNonce);
    const malformed = await send({ ...headers, [DEVICE_HEADERS.DEVICE_NONCE_HEADER]: 'not-a-nonce' });
    const good = await send(headers);

    await app.close();

    expect(missing.statusCode).toBe(401);
    expect(malformed.json()).toEqual({ error: 'bad nonce' });
    // Refused requests do not use up the nonce.
    expect(good.statusCode).toBe(200);
  });

  test('the preflight allows the nonce header', async () => {
    const { jwk } = await generateDeviceCredential();
    const app = buildApp(mockTrustedDevicesDb(enrolledDevice(jwk)));
    await app.ready();
    const preflight = await app.inject({
      method: 'OPTIONS',
      url: '/device-rpc/services',
      headers: { origin: 'https://pwa.example', 'access-control-request-method': 'GET' },
    });

    await app.close();

    expect(String(preflight.headers['access-control-allow-headers'])).toContain('x-device-nonce');
  });
});

test('POST /device-rpc/logout clears the device session cookie', async () => {
  const { jwk } = await generateDeviceCredential();
  const app = buildApp(mockTrustedDevicesDb(enrolledDevice(jwk)));
  await app.ready();

  const res = await app.inject({ method: 'POST', url: '/device-rpc/logout' });

  await app.close();

  expect(res.statusCode).toBe(200);
  const cleared = res.cookies.find((c) => c.name === 'idk_session');
  expect(cleared).toBeTruthy();
  expect(cleared!.value).toBe('');
  expect(String(res.headers['set-cookie'])).toMatch(/SameSite=None/i);
});

test('a forged or unenrolled device key cannot sign in', async () => {
  // The device DB knows one key; a different key must be refused at sign-in.
  const enrolled = await generateDeviceCredential();
  const attacker = await generateDeviceCredential();
  const app = buildApp(mockTrustedDevicesDb(enrolledDevice(enrolled.jwk)));
  await app.ready();

  const ts = Date.now();
  const signed = await signDeviceRequest(attacker.privateKey, 'POST', '/device-rpc/login', ts, null);
  const login = await app.inject({
    method: 'POST',
    url: '/device-rpc/login',
    headers: signedHeaders(signed, attacker.jwk, ts),
  });

  await app.close();

  expect(login.statusCode).toBe(401);
});

test('the guestbook proxy refuses a request with no session', async () => {
  const { jwk } = await generateDeviceCredential();
  const app = buildApp(mockTrustedDevicesDb(enrolledDevice(jwk)));
  await app.ready();

  const guestbook = await app.inject({ method: 'GET', url: '/guestbook' });

  await app.close();

  // Dual auth falls through to a redirect when there is no peer signature and no session.
  expect(guestbook.statusCode).toBe(302);
});

test('device RPC answers a CORS preflight so the app can call it cross-origin', async () => {
  const { jwk } = await generateDeviceCredential();
  const app = buildApp(mockTrustedDevicesDb(enrolledDevice(jwk)));
  await app.ready();

  const preflight = await app.inject({
    method: 'OPTIONS',
    url: '/device-rpc/login',
    headers: { origin: 'https://pwa.example', 'access-control-request-method': 'POST' },
  });

  await app.close();

  expect(preflight.statusCode).toBe(204);
  expect(preflight.headers['access-control-allow-origin']).toBe('https://pwa.example');
  expect(preflight.headers['access-control-allow-credentials']).toBe('true');
  expect(String(preflight.headers['access-control-allow-headers'])).toContain('x-device-signature');
  expect(String(preflight.headers['access-control-allow-methods'])).toContain('POST');
});

test('device sign-in echoes the Origin, allows credentials, and sets a cross-site cookie', async () => {
  const { privateKey, jwk } = await generateDeviceCredential();
  const app = buildApp(mockTrustedDevicesDb(enrolledDevice(jwk)));
  await app.ready();

  const ts = Date.now();
  const signed = await signDeviceRequest(privateKey, 'POST', '/device-rpc/login', ts, null);
  const login = await app.inject({
    method: 'POST',
    url: '/device-rpc/login',
    headers: { origin: 'https://pwa.example', ...signedHeaders(signed, jwk, ts) },
  });

  await app.close();

  expect(login.statusCode).toBe(200);
  expect(login.headers['access-control-allow-origin']).toBe('https://pwa.example');
  expect(login.headers['access-control-allow-credentials']).toBe('true');
  // The device session cookie must be able to ride cross-site requests.
  const setCookie = String(login.headers['set-cookie']);
  expect(setCookie).toMatch(/SameSite=None/i);
  expect(setCookie).toMatch(/Secure/i);
});

test("a device can not change the node's public address, because the node keeps its own address", async () => {
  const { privateKey, jwk } = await generateDeviceCredential();
  const app = buildApp(mockTrustedDevicesDb(enrolledDevice(jwk)));
  await app.ready();

  const body = JSON.stringify({ nodeUrl: 'https://attacker.example:8443' });
  const ts = Date.now();
  const signed = await signDeviceRequest(privateKey, 'PUT', '/device-rpc/public-ip', ts, body);
  const res = await app.inject({
    method: 'PUT',
    url: '/device-rpc/public-ip',
    headers: { ...signedHeaders(signed, jwk, ts), 'content-type': 'application/json' },
    payload: body,
  });

  await app.close();

  expect(res.statusCode).toBe(404);
});

let friend: TestNode;

beforeAll(async () => {
  friend = await createTestNode({ nickname: 'friend', endpoints: ['https://friend.example:8443'] });
});

/** Send a signed road invite with the friend's code text, as the phone does. */
async function inviteFromTheRoad(app: FastifyInstance, privateKey: CryptoKey, jwk: string) {
  const body = JSON.stringify({ code: friend.codeText() });
  const ts = Date.now();
  const signed = await signDeviceRequest(privateKey, 'POST', '/device-rpc/peer-invite', ts, body);

  return app.inject({
    method: 'POST',
    url: '/device-rpc/peer-invite',
    headers: { ...signedHeaders(signed, jwk, ts), 'content-type': 'application/json' },
    payload: body,
  });
}

// The friend's door: it gives its card to the card fetch, and answers the invite.
function friendDoor(invite: { status: number; body: string } | Error) {
  vi.mocked(pinnedRequest).mockReset();
  vi.mocked(pinnedRequest).mockImplementation(async (options) => {
    if (options.method === 'GET') return { status: 200, body: JSON.stringify(await friend.signedCard()) };
    if (invite instanceof Error) throw invite;
    return invite;
  });
}

test("an invite from the road fetches the friend's card and contacts their node, as the Peers page does", async () => {
  friendDoor({ status: 202, body: '{"ok":true,"mutual":false}' });
  const { privateKey, jwk } = await generateDeviceCredential();
  const app = buildApp(mockTrustedDevicesDb(enrolledDevice(jwk)));
  await app.ready();

  const res = await inviteFromTheRoad(app, privateKey, jwk);
  await app.close();

  expect(res.statusCode).toBe(201);
  expect(res.json().status).toBe('invited');
  expect(vi.mocked(pinnedRequest).mock.calls.map((c) => String(c[0].url))).toEqual([
    `https://friend.example:8443/peer-rpc/card/${friend.nodeCode}`,
    'https://friend.example:8443/peer-rpc/invite',
  ]);
});

test("an invite from the road that can not reach the friend's node is saved as failed, so you can retry", async () => {
  friendDoor(new Error('Connection refused'));
  const { privateKey, jwk } = await generateDeviceCredential();
  const app = buildApp(mockTrustedDevicesDb(enrolledDevice(jwk)));
  await app.ready();

  const res = await inviteFromTheRoad(app, privateKey, jwk);
  await app.close();

  expect(res.statusCode).toBe(201);
  expect(res.json().status).toBe('invite_failed');
});

// The certificate the door sent decides it: Let's Encrypt when it is not signed by the personal CA.
test("the node tells from the certificate it sent whether the device used Let's Encrypt at that address", async () => {
  const ca = await generateCa('alice personal CA');
  const other = await generateCa("Stand-in for Let's Encrypt");
  const leaf = async (issuer: { certPem: string; keyPem: string }) =>
    new X509Certificate(
      (await signLeaf({ caCertPem: issuer.certPem, caKeyPem: issuer.keyPem, commonName: 'n', sans: ['n.example'] }))
        .certPem,
    );
  const requestWith = (sent: X509Certificate | undefined, hostname: string) =>
    ({ hostname, raw: { socket: { getX509Certificate: () => sent } } }) as never;

  expect(doorUse(requestWith(await leaf(ca), '192.168.1.20'), ca.certPem)).toEqual({
    name: '192.168.1.20',
    letsEncrypt: false,
  });
  expect(doorUse(requestWith(await leaf(other), 'a.duckdns.org'), ca.certPem)).toEqual({
    name: 'a.duckdns.org',
    letsEncrypt: true,
  });
  expect(doorUse(requestWith(undefined, 'localhost'), ca.certPem)).toEqual({ name: 'localhost', letsEncrypt: false });
});

/** Ask for a link that opens a service, signed the way the road screen signs it. */
async function requestOpenLink(app: ReturnType<typeof buildApp>, privateKey: CryptoKey, jwk: string, path: string) {
  const ts = Date.now();
  const body = { path };
  const signed = await signDeviceRequest(privateKey, 'POST', '/device-rpc/open-link', ts, JSON.stringify(body));
  return app.inject({
    method: 'POST',
    url: '/device-rpc/open-link',
    headers: signedHeaders(signed, jwk, ts),
    payload: body,
  });
}

test('the road screen opens a service with a one-visit link, which sets the session as the door’s own cookie', async () => {
  const { privateKey, jwk } = await generateDeviceCredential();
  const app = buildApp(mockTrustedDevicesDb(enrolledDevice(jwk)));
  await app.ready();

  const issued = await requestOpenLink(app, privateKey, jwk, '/guestbook/');
  const { url } = issued.json() as { url: string };
  const visit = await app.inject({ method: 'GET', url });
  const session = visit.cookies.find((c) => c.name === 'idk_session');
  const guestbook = await app.inject({ method: 'GET', url: '/guestbook', cookies: { idk_session: session!.value } });
  const again = await app.inject({ method: 'GET', url });

  await app.close();

  expect(issued.statusCode).toBe(200);
  expect(url).toMatch(/^\/device-rpc\/open\?link=[\w-]{43}$/);
  expect(visit.statusCode).toBe(302);
  expect(visit.headers.location).toBe('/guestbook/');
  expect(guestbook.statusCode).toBe(200);
  // The link works once.
  expect(again.statusCode).toBe(410);
  expect(again.cookies.find((c) => c.name === 'idk_session')).toBeUndefined();
});

test('a link only opens an enabled service on this door, so it can not send you to another site', async () => {
  const { privateKey, jwk } = await generateDeviceCredential();
  const app = buildApp(mockTrustedDevicesDb(enrolledDevice(jwk)));
  await app.ready();

  const results = [];

  // '/social/' is an app with its own name: it has no path on this door.
  for (const path of ['https://evil.example/', '//evil.example/', '/admin/', '/draft/', '/social/']) {
    results.push((await requestOpenLink(app, privateKey, jwk, path)).statusCode);
  }

  const unsigned = await app.inject({ method: 'POST', url: '/device-rpc/open-link', payload: { path: '/guestbook/' } });

  await app.close();

  expect(results).toEqual([400, 400, 400, 400, 400]);
  expect(unsigned.statusCode).toBe(401);
});

test('a link runs out after a minute, and stops working when you remove the device', async () => {
  const { privateKey, jwk } = await generateDeviceCredential();
  const device = enrolledDevice(jwk);
  const app = buildApp(mockTrustedDevicesDb(device));
  await app.ready();

  const late = (await requestOpenLink(app, privateKey, jwk, '/guestbook/')).json().url as string;
  const removed = (await requestOpenLink(app, privateKey, jwk, '/guestbook/')).json().url as string;

  const now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 61_000);
  const lateVisit = await app.inject({ method: 'GET', url: late });
  clock.mockRestore();

  device.status = 'revoked';
  const removedVisit = await app.inject({ method: 'GET', url: removed });

  await app.close();

  expect(lateVisit.statusCode).toBe(410);
  expect(removedVisit.statusCode).toBe(410);
  expect(removedVisit.body).toContain('This link ran out');
});

test('the public door’s start page tells a visitor with no session to open the service from the app', async () => {
  const app = buildApp(mockTrustedDevicesDb(enrolledDevice('{}')));
  await app.ready();

  const refused = await app.inject({ method: 'GET', url: '/guestbook/' });
  const start = await app.inject({ method: 'GET', url: '/' });

  await app.close();

  expect(refused.headers.location).toBe('/');
  expect(start.statusCode).toBe(200);
  expect(start.body).toContain("open your node's app, and tap Open next to the service");
});

/** Send a signed road request with no body, as the phone does. */
async function signedRoadRequest(
  app: FastifyInstance,
  privateKey: CryptoKey,
  jwk: string,
  method: 'GET' | 'POST',
  url: string,
) {
  const ts = Date.now();
  const signed = await signDeviceRequest(privateKey, method, url, ts, null);
  return app.inject({ method, url, headers: signedHeaders(signed, jwk, ts) });
}

const FRIEND_KEY = 'ed25519:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';

test('GET /device-rpc/peers lists your friends and invites for the road, without blocked friends or keys', async () => {
  const trustStore = createMockTrustStoreDb();
  await trustStore.addPeer({
    nickname: 'bob',
    hashDomain: null,
    publicKey: FRIEND_KEY,
    endpoints: ['https://bob.example:8443'],
  });
  await trustStore.addPeer({
    nickname: 'carol',
    hashDomain: null,
    publicKey: 'ed25519:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=',
    endpoints: ['https://carol.example:8443'],
    status: 'invite_failed',
  });
  await trustStore.addPeer({
    nickname: 'mallory',
    hashDomain: null,
    publicKey: 'ed25519:CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC=',
    endpoints: ['https://mallory.example:8443'],
    status: 'blocked',
  });
  const { privateKey, jwk } = await generateDeviceCredential();
  const app = buildApp(mockTrustedDevicesDb(enrolledDevice(jwk)), {}, trustStore);
  await app.ready();

  const res = await signedRoadRequest(app, privateKey, jwk, 'GET', '/device-rpc/peers');
  await app.close();

  expect(res.statusCode).toBe(200);
  const peers = res.json().peers as { nickname: string }[];
  expect(peers.map((p) => p.nickname).sort()).toEqual(['bob', 'carol']);
  expect(Object.keys(peers[0]).sort()).toEqual(['cardUpToDate', 'id', 'nextAttemptAt', 'nickname', 'status']);
});

test('POST /device-rpc/peers/:id/retry sends a failed invite again, as the Peers page does', async () => {
  vi.mocked(pinnedRequest).mockReset();
  vi.mocked(pinnedRequest).mockResolvedValue({ status: 200, body: '{"ok":true,"mutual":true}' });
  const trustStore = createMockTrustStoreDb();
  const peer = await trustStore.addPeer({
    nickname: 'carol',
    publicKey: FRIEND_KEY,
    hashDomain: 'abcd5678',
    endpoints: ['https://carol.example:8443'],
    nodeCaCertPem: 'node CA',
    status: 'invite_failed',
  });
  const { privateKey, jwk } = await generateDeviceCredential();
  const app = buildApp(mockTrustedDevicesDb(enrolledDevice(jwk)), {}, trustStore);
  await app.ready();

  const res = await signedRoadRequest(app, privateKey, jwk, 'POST', `/device-rpc/peers/${peer.id}/retry`);
  await app.close();

  expect(res.statusCode).toBe(200);
  expect(res.json()).toEqual({ ok: true, status: 'trusted' });
});

test('POST /device-rpc/peers/:id/retry refuses a friend who is not waiting, and an unsigned request', async () => {
  const trustStore = createMockTrustStoreDb();
  const peer = await trustStore.addPeer({
    nickname: 'bob',
    hashDomain: null,
    publicKey: FRIEND_KEY,
    endpoints: ['https://bob.example:8443'],
  });
  const { privateKey, jwk } = await generateDeviceCredential();
  const app = buildApp(mockTrustedDevicesDb(enrolledDevice(jwk)), {}, trustStore);
  await app.ready();

  const signed = await signedRoadRequest(app, privateKey, jwk, 'POST', `/device-rpc/peers/${peer.id}/retry`);
  const unsigned = await app.inject({ method: 'POST', url: `/device-rpc/peers/${peer.id}/retry` });
  await app.close();

  expect(signed.statusCode).toBe(400);
  expect(unsigned.statusCode).toBe(401);
});

test('POST /device-rpc/peers/:id/send-card sends your card to a friend now, and refuses one who is not trusted', async () => {
  vi.mocked(pinnedRequest).mockReset();
  vi.mocked(pinnedRequest).mockResolvedValue({ status: 200, body: '{"ok":true}' });
  const trustStore = createMockTrustStoreDb();
  const bob = await trustStore.addPeer({
    nickname: 'bob',
    hashDomain: 'abcd5678',
    publicKey: FRIEND_KEY,
    endpoints: ['https://bob.example:8443'],
    nodeCaCertPem: 'node CA',
  });
  const carol = await trustStore.addPeer({
    nickname: 'carol',
    hashDomain: null,
    publicKey: 'ed25519:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=',
    endpoints: ['https://carol.example:8443'],
    status: 'invited',
  });
  const { privateKey, jwk } = await generateDeviceCredential();
  const app = buildApp(mockTrustedDevicesDb(enrolledDevice(jwk)), {}, trustStore);
  await app.ready();

  const sent = await signedRoadRequest(app, privateKey, jwk, 'POST', `/device-rpc/peers/${bob.id}/send-card`);
  const refused = await signedRoadRequest(app, privateKey, jwk, 'POST', `/device-rpc/peers/${carol.id}/send-card`);
  await app.close();

  expect(vi.mocked(pinnedRequest)).toHaveBeenCalled();
  expect([200, 502]).toContain(sent.statusCode);
  expect(sent.json()).toHaveProperty('cardUpToDate');
  expect(refused.statusCode).toBe(400);
});

test('a road route with an encoded path still needs a signature', async () => {
  const { jwk } = await generateDeviceCredential();
  const app = buildApp(mockTrustedDevicesDb(enrolledDevice(jwk)), {
    getIdentity: async () =>
      ({ nickname: 'alice', contactCard: { hash_domain: 'abcd1234' } }) as unknown as PublicIdentity,
  });
  await app.ready();

  const paths = ['/%64evice-rpc/peers', '/device-rpc/%70eers', '/%64evice-rpc/ca', '/device-rpc/peers?x=1'];
  const answers = await Promise.all(paths.map((url) => app.inject({ method: 'GET', url })));

  await app.close();

  for (const res of answers) expect(res.statusCode).toBe(401);
});
