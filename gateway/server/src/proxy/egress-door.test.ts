import { X509Certificate } from 'node:crypto';
import { request } from 'node:https';
import { connect } from 'node:tls';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { crossSignCa, generateCa, signLeaf } from '../tls/custom-ca.js';
import type { IdentityService } from '../identity/service.js';
import type { TrustStoreDb } from '../db/trust-store-db.js';
import type { Service } from '../db/services-db.js';
import { buildEgressDoor, _test, type EgressDoor } from './egress-door.js';

const OWN = 'aaaa1111';
const FRIEND = 'bbbb2222';
const STRANGER = 'cccc3333';
const DAY_MS = 24 * 60 * 60 * 1000;

let ca: { certPem: string; keyPem: string };
let door: EgressDoor | null = null;

beforeAll(async () => {
  ca = await generateCa('test personal CA');
});

afterEach(async () => {
  await door?.close();
  door = null;
});

function app(name: string, overrides: Partial<Service> = {}): Service {
  return {
    id: name,
    name,
    tier: 'managed',
    upstreamUrl: `http://app-${name}:8080`,
    exposure: 'host',
    egress: 'peers',
    app: 'gotosocial',
    partOf: null,
    enabled: true,
    createdAt: new Date(),
    ...overrides,
  };
}

interface DoorSetup {
  apps?: Service[];
  /** What the lookup of app-social gives. The test calls come from 127.0.0.1. */
  appAddresses?: string[];
  lookupFails?: boolean;
  friends?: Record<string, string>;
  overlapPem?: string;
}

async function startDoor(setup: DoorSetup = {}) {
  const friends = setup.friends ?? { [FRIEND]: 'trusted' };
  const signFriendLeaf = vi.fn(async (hash: string) => ({
    ...(await signLeaf({
      caCertPem: ca.certPem,
      caKeyPem: ca.keyPem,
      commonName: hash,
      sans: [`${hash}.idknet`, `*.${hash}.idknet`],
    })),
    caCertPem: ca.certPem,
  }));
  const identityService = {
    getCustomCaCert: async () => ca.certPem,
    getCaOverlap: async () => (setup.overlapPem ? { crossSignedPem: setup.overlapPem } : null),
    signFriendLeaf,
  } as unknown as IdentityService;
  const trustStoreDb = {
    getPeerByHashDomain: async (hash: string) => (friends[hash] ? { hashDomain: hash, status: friends[hash] } : null),
  } as unknown as TrustStoreDb;
  const relay = vi.fn(async (_request, reply, _target) => reply.send({ relayed: true }));

  const started = buildEgressDoor({
    ownHashDomain: OWN,
    identityService,
    trustStoreDb,
    servicesDb: { listEnabled: async () => setup.apps ?? [app('social')] },
    appRange: { address: '127.0.0.0', prefix: 8 },
    lookupApp: async (name) => {
      if (setup.lookupFails) throw new Error('lookup failed');

      return name === 'social' ? (setup.appAddresses ?? ['127.0.0.1']) : [];
    },
    relay,
  });
  door = started;
  await started.listen(0, '127.0.0.1');
  return { port: started.port(), relay, friends, signFriendLeaf };
}

// A call as an app makes it: TLS name and Host are the same, and the app trusts only the CA.
function call(port: number, name: string, host = name, path = '/inbox'): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port, servername: name, headers: { host }, ca: ca.certPem, path, agent: false },
      (res) => {
        let body = '';
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

function certFor(port: number, servername: string, trusted = ca.certPem): Promise<X509Certificate> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: '127.0.0.1', port, servername, ca: trusted }, () => {
      const cert = new X509Certificate(socket.getPeerX509Certificate()!.raw);
      socket.end();
      resolve(cert);
    });
    socket.on('error', reject);
    socket.on('close', () => reject(new Error('closed before TLS')));
  });
}

// A raw request on a TLS connection, for request lines that https.request will not send.
function rawCall(port: number, servername: string, lines: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: '127.0.0.1', port, servername, ca: ca.certPem }, () => socket.write(lines));
    let answer = '';
    socket.on('data', (chunk) => (answer += chunk));
    socket.on('end', () => resolve(answer));
    socket.on('error', reject);
  });
}

test("an app gets a certificate for the friend's names, signed by the node's CA", async () => {
  const { port } = await startDoor();
  const cert = await certFor(port, `social.${FRIEND}.idknet`);

  expect(cert.subjectAltName).toBe(`DNS:${FRIEND}.idknet, DNS:*.${FRIEND}.idknet`);
  expect(cert.verify(new X509Certificate(ca.certPem).publicKey)).toBe(true);
});

test('the door relays a call from an app with egress to friends, to a trusted friend', async () => {
  const { port, relay } = await startDoor();
  const res = await call(port, `social.${FRIEND}.idknet`);

  expect(res).toEqual({ status: 200, body: '{"relayed":true}' });
  expect(relay).toHaveBeenCalledTimes(1);
  expect(relay.mock.calls[0][2]).toEqual({ hashDomain: FRIEND, service: 'social' });
});

test('a Host with a port, a trailing dot, or capitals is the same name', async () => {
  const { port, relay } = await startDoor();

  for (const host of [`social.${FRIEND}.idknet:443`, `social.${FRIEND}.idknet.`, `SOCIAL.${FRIEND}.IDKNET`]) {
    expect((await call(port, `social.${FRIEND}.idknet`, host)).status).toBe(200);
  }

  expect(relay).toHaveBeenCalledTimes(3);
});

test.each([
  ['a stranger', `social.${STRANGER}.idknet`, {}],
  ['a blocked friend', `social.${FRIEND}.idknet`, { friends: { [FRIEND]: 'blocked' } }],
  ['your own node', `social.${OWN}.idknet`, {}],
  ["a friend's bare name", `${FRIEND}.idknet`, {}],
  ['a public name', 'example.com', {}],
])('the door shows no certificate for %s, so the connection fails', async (_label, name, setup) => {
  const { port, relay } = await startDoor(setup);

  await expect(call(port, name)).rejects.toThrow();
  expect(relay).not.toHaveBeenCalled();
});

test('a connection with no TLS name gets no certificate', async () => {
  const { port } = await startDoor();

  await expect(
    new Promise((resolve, reject) => {
      const socket = connect({ host: '127.0.0.1', port, ca: ca.certPem, checkServerIdentity: () => undefined }, () =>
        resolve(socket.end()),
      );
      socket.on('error', reject);
    }),
  ).rejects.toThrow();
});

test.each<[string, DoorSetup]>([
  ['an address that is no app', { appAddresses: ['127.0.0.2'] }],
  ['an app with no egress to friends', { apps: [app('social', { egress: 'none' })] }],
  ['an app that is not running', { appAddresses: [] }],
  ['an alias that two containers share', { appAddresses: ['127.0.0.1', '127.0.0.2'] }],
  ["an address outside the apps' range", { appAddresses: ['10.0.0.1'] }],
  ['a lookup that fails', { lookupFails: true }],
])(
  'a caller that is %s is dropped before TLS starts, so it learns nothing about your friends',
  async (_label, setup) => {
    const { port, relay, signFriendLeaf } = await startDoor(setup);

    await expect(certFor(port, `social.${FRIEND}.idknet`)).rejects.toThrow();
    expect(signFriendLeaf).not.toHaveBeenCalled();
    expect(relay).not.toHaveBeenCalled();
  },
);

test('the door refuses a Host that is not the name the connection asked for', async () => {
  const { port, relay } = await startDoor({ friends: { [FRIEND]: 'trusted', [STRANGER]: 'trusted' } });
  const res = await call(port, `social.${FRIEND}.idknet`, `social.${STRANGER}.idknet`);

  expect(res.status).toBe(421);
  expect(relay).not.toHaveBeenCalled();
});

test('the door refuses a full URL or * as the request target', async () => {
  const { port, relay } = await startDoor();
  const name = `social.${FRIEND}.idknet`;

  for (const target of [`https://social.${STRANGER}.idknet/x`, '*']) {
    const answer = await rawCall(port, name, `GET ${target} HTTP/1.1\r\nHost: ${name}\r\nConnection: close\r\n\r\n`);
    expect(answer).toMatch(/^HTTP\/1\.1 400/);
  }

  expect(relay).not.toHaveBeenCalled();
});

test('a friend you block loses the certificate at once, even if the door has signed one', async () => {
  const { port, friends, signFriendLeaf } = await startDoor();
  const name = `social.${FRIEND}.idknet`;

  expect((await call(port, name)).status).toBe(200);
  friends[FRIEND] = 'blocked';
  await expect(call(port, name)).rejects.toThrow();

  friends[FRIEND] = 'trusted';
  expect((await call(port, name)).status).toBe(200);
  expect(signFriendLeaf).toHaveBeenCalledTimes(2);
});

test('handshakes that arrive together sign one certificate', async () => {
  const { port, signFriendLeaf } = await startDoor();
  const name = `social.${FRIEND}.idknet`;

  await Promise.all([certFor(port, name), certFor(port, name), certFor(port, name)]);
  expect(signFriendLeaf).toHaveBeenCalledTimes(1);
});

test("a friend's certificate is signed again when the CA changes or it runs out soon", async () => {
  const { leafIsStale } = _test;
  const leaf = {
    ...(await signLeaf({ caCertPem: ca.certPem, caKeyPem: ca.keyPem, commonName: FRIEND, sans: [`${FRIEND}.idknet`] })),
    caCertPem: ca.certPem,
  };
  const now = Date.now();

  expect(leafIsStale(leaf, ca.certPem, now)).toBe(false);
  expect(leafIsStale(leaf, 'another CA', now)).toBe(true);
  expect(leafIsStale(leaf, ca.certPem, now + 380 * DAY_MS)).toBe(true);
});

test('during the overlap after a CA switch, an app that trusts only the old CA still connects', async () => {
  const oldCa = await generateCa('old personal CA');
  const overlapPem = await crossSignCa({
    newCaCertPem: ca.certPem,
    oldCaCertPem: oldCa.certPem,
    oldCaKeyPem: oldCa.keyPem,
    notAfter: new Date(Date.now() + 30 * DAY_MS),
  });
  const { port } = await startDoor({ overlapPem });

  await expect(certFor(port, `social.${FRIEND}.idknet`, oldCa.certPem)).resolves.toBeDefined();
  await expect(certFor(port, `social.${FRIEND}.idknet`)).resolves.toBeDefined();
});

test('with no overlap, an app that trusts only an old CA can not connect', async () => {
  const oldCa = await generateCa('old personal CA');
  const { port } = await startDoor();

  await expect(certFor(port, `social.${FRIEND}.idknet`, oldCa.certPem)).rejects.toThrow();
});

test('an address wrapped as IPv6 is read as IPv4', () => {
  expect(_test.plainIpv4('::ffff:10.10.100.130')).toBe('10.10.100.130');
  expect(_test.plainIpv4('10.10.100.130')).toBe('10.10.100.130');
});
