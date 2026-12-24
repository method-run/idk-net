import { X509Certificate } from 'node:crypto';
import { Agent, request } from 'node:https';
import { connect } from 'node:tls';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { crossSignCa, generateCa, signLeaf } from '../tls/custom-ca.js';
import type { IdentityService } from '../identity/service.js';
import type { TrustStoreDb } from '../db/trust-store-db.js';
import type { Service } from '../db/services-db.js';
import { buildEgressDoor, _test, type EgressCall, type EgressDoor } from './egress-door.js';
import type { CallLimits } from './call-limits.js';
import { limitsWith } from './test-helpers.js';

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
    publicHost: null,
    friendRefusedPaths: null,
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
  limits?: CallLimits;
  /** Runs inside the relay, before it answers. */
  duringRelay?: () => Promise<void>;
  /** The relay reads the body first, as the real one does. */
  relayReadsBody?: boolean;
  requestTimeoutMs?: number;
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
  // Tests set fail to make the friend's status read fail.
  const peerRead = { fail: false };
  const trustStoreDb = {
    getPeerByHashDomain: async (hash: string) => {
      if (peerRead.fail) throw new Error('database gone');

      return friends[hash] ? { hashDomain: hash, status: friends[hash] } : null;
    },
  } as unknown as TrustStoreDb;
  const relay = vi.fn(async (request: FastifyRequest, reply: FastifyReply, _target) => {
    if (setup.relayReadsBody) {
      for await (const _chunk of request.raw) {
        // read it all, as readRelayBody does
      }
    }

    await setup.duringRelay?.();
    return reply.send({ relayed: true });
  });
  const logged: EgressCall[] = [];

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
    limits: setup.limits,
    logCall: (entry) => logged.push(entry),
    requestTimeoutMs: setup.requestTimeoutMs,
  });
  door = started;
  await started.listen(0, '127.0.0.1');
  return { port: started.port(), relay, friends, signFriendLeaf, logged, peerRead };
}

// A call as an app makes it: TLS name and Host are the same, and the app trusts only the CA.
// With an agent, the call goes on the agent's open connection when it has one, as an app's
// keep-alive does. reused tells whether it did.
function call(
  port: number,
  name: string,
  host = name,
  path = '/inbox',
  agent: Agent | false = false,
): Promise<{ status: number; body: string; reused: boolean; retryAfter?: string }> {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port, servername: name, headers: { host }, ca: ca.certPem, path, agent },
      (res) => {
        let body = '';
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            body,
            reused: req.reusedSocket,
            retryAfter: res.headers['retry-after'],
          }),
        );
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

  expect(res).toMatchObject({ status: 200, body: '{"relayed":true}' });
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

test.each([
  ['blocked', 'blocked', 'This friend is blocked'],
  ['invited', 'not-friend', 'This friend has not added you yet'],
  ['invite_failed', 'not-friend', 'This friend has not added you yet'],
])(
  'a friend with status %s gets a certificate and a 403, so the app drops the call',
  async (status, refused, error) => {
    const { port, relay, logged } = await startDoor({ friends: { [FRIEND]: status } });
    const res = await call(port, `social.${FRIEND}.idknet`);

    expect(res).toMatchObject({ status: 403, body: JSON.stringify({ error }) });
    expect(relay).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(logged[0]).toMatchObject({ app: 'social', friend: FRIEND, status: 403, refused }));
  },
);

/** One open connection, kept for the next call, as an app keeps it. */
function keepAlive(): Agent {
  const agent = new Agent({ keepAlive: true, maxSockets: 1 });
  agents.push(agent);
  return agent;
}

const agents: Agent[] = [];

afterEach(() => {
  for (const agent of agents.splice(0)) agent.destroy();
});

test('a friend you block gets a 403 on a new connection, and an unblock needs no new signing', async () => {
  const { port, friends, relay, signFriendLeaf } = await startDoor();
  const name = `social.${FRIEND}.idknet`;

  expect((await call(port, name)).status).toBe(200);
  friends[FRIEND] = 'blocked';
  expect((await call(port, name)).status).toBe(403);

  friends[FRIEND] = 'trusted';
  expect((await call(port, name)).status).toBe(200);
  expect(relay).toHaveBeenCalledTimes(2);
  expect(signFriendLeaf).toHaveBeenCalledTimes(1);
});

test("a friend you block while an app's connection is open gets 403 blocked on the next request", async () => {
  const { port, friends, relay, logged } = await startDoor();
  const name = `social.${FRIEND}.idknet`;
  const agent = keepAlive();

  expect((await call(port, name, name, '/inbox', agent)).status).toBe(200);
  friends[FRIEND] = 'blocked';
  const res = await call(port, name, name, '/inbox', agent);

  expect(res).toMatchObject({ status: 403, reused: true });
  expect(relay).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => expect(logged[1]).toMatchObject({ status: 403, refused: 'blocked' }));
});

test("a friend you remove while an app's connection is open gets 403 not-friend on the next request", async () => {
  const { port, friends, relay, logged } = await startDoor();
  const name = `social.${FRIEND}.idknet`;
  const agent = keepAlive();

  expect((await call(port, name, name, '/inbox', agent)).status).toBe(200);
  delete friends[FRIEND];
  const res = await call(port, name, name, '/inbox', agent);

  expect(res).toMatchObject({ status: 403, reused: true, body: '{"error":"This node is not in your friend list"}' });
  expect(relay).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => expect(logged[1]).toMatchObject({ status: 403, refused: 'not-friend' }));
});

test('a friend you remove loses the certificate at once, so a new connection fails', async () => {
  const { port, friends, signFriendLeaf } = await startDoor();
  const name = `social.${FRIEND}.idknet`;

  expect((await call(port, name)).status).toBe(200);
  delete friends[FRIEND];
  await expect(call(port, name)).rejects.toThrow();

  friends[FRIEND] = 'trusted';
  expect((await call(port, name)).status).toBe(200);
  expect(signFriendLeaf).toHaveBeenCalledTimes(2);
});

test("when the door can not read the friend's status, the app gets 503 with Retry-After, and nothing is relayed", async () => {
  const { port, relay, logged, peerRead } = await startDoor();
  const name = `social.${FRIEND}.idknet`;
  const agent = keepAlive();

  expect((await call(port, name, name, '/inbox', agent)).status).toBe(200);
  peerRead.fail = true;
  const res = await call(port, name, name, '/inbox', agent);

  expect(res).toMatchObject({ status: 503, reused: true, retryAfter: '1' });
  expect(relay).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => expect(logged[1]).toMatchObject({ status: 503, refused: 'status-check' }));
});

test("a 403 for a blocked friend does not use up the app's minute", async () => {
  const { port, friends } = await startDoor({
    friends: { [FRIEND]: 'blocked' },
    limits: limitsWith({ callsPerMinute: 1, now: () => 0 }),
  });
  const name = `social.${FRIEND}.idknet`;

  expect((await call(port, name)).status).toBe(403);
  friends[FRIEND] = 'trusted';
  expect((await call(port, name)).status).toBe(200);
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

test('an app that sends too many calls in a minute gets 429, with the seconds to wait', async () => {
  const { port, relay, logged } = await startDoor({ limits: limitsWith({ callsPerMinute: 2, now: () => 0 }) });
  const name = `social.${FRIEND}.idknet`;

  expect((await call(port, name)).status).toBe(200);
  expect((await call(port, name)).status).toBe(200);

  const answer = await rawCall(port, name, `GET /inbox HTTP/1.1\r\nHost: ${name}\r\nConnection: close\r\n\r\n`);
  expect(answer).toMatch(/^HTTP\/1\.1 429/);
  expect(answer).toMatch(/retry-after: 60\r\n/i);
  expect(relay).toHaveBeenCalledTimes(2);
  await vi.waitFor(() => expect(logged[2]).toMatchObject({ app: 'social', status: 429, refused: 'rate' }));
});

test('too many calls to one friend at once get 503 with Retry-After, and do not use up the minute', async () => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const { port, relay, logged } = await startDoor({
    limits: limitsWith({ friendCallsAtOnce: 1, callsPerMinute: 2 }),
    duringRelay: () => held,
  });
  const name = `social.${FRIEND}.idknet`;
  const first = call(port, name);

  await vi.waitFor(() => expect(relay).toHaveBeenCalledTimes(1));
  const busy = await rawCall(port, name, `GET /inbox HTTP/1.1\r\nHost: ${name}\r\nConnection: close\r\n\r\n`);
  expect(busy).toMatch(/^HTTP\/1\.1 503/);
  expect(busy).toMatch(/retry-after: 1\r\n/i);
  await vi.waitFor(() => expect(logged.some((l) => l.refused === 'busy')).toBe(true));

  release();
  expect((await first).status).toBe(200);
  // The busy call did not count: the second of two calls in the minute still goes.
  expect((await call(port, name)).status).toBe(200);
});

test('a relay that fails frees its place, and the error is logged with no query', async () => {
  const limits = limitsWith({ friendCallsAtOnce: 1 });
  const { port, relay } = await startDoor({ limits });
  relay.mockRejectedValueOnce(new Error('friend went away'));
  const name = `social.${FRIEND}.idknet`;

  expect((await call(port, name)).status).toBe(500);
  expect((await call(port, name)).status).toBe(200);
});

test('an app that sends its body too slowly is cut off, and frees its place', async () => {
  const { port, relay } = await startDoor({
    limits: limitsWith({ friendCallsAtOnce: 1 }),
    requestTimeoutMs: 300,
    relayReadsBody: true,
  });
  const name = `social.${FRIEND}.idknet`;

  // Promise 10 bytes and send 2: the door waits for the rest, then gives up.
  const stalled = rawCall(port, name, `POST /inbox HTTP/1.1\r\nHost: ${name}\r\nContent-Length: 10\r\n\r\nab`);
  await vi.waitFor(() => expect(relay).toHaveBeenCalledTimes(1));
  expect(await stalled).toBe('');

  expect((await call(port, name)).status).toBe(200);
});

test('the door logs one line for each call: the app, the friend, the method, the path with no query, and the status', async () => {
  const { port, logged } = await startDoor({ friends: { [FRIEND]: 'trusted', [STRANGER]: 'trusted' } });

  await call(port, `social.${FRIEND}.idknet`, undefined, '/users/bao/inbox?token=secret');
  await call(port, `social.${FRIEND}.idknet`, `social.${STRANGER}.idknet`);

  await vi.waitFor(() => expect(logged).toHaveLength(2));
  expect(logged[0]).toEqual({
    app: 'social',
    friend: FRIEND,
    method: 'GET',
    path: '/users/bao/inbox',
    status: 200,
    ms: expect.any(Number),
  });
  expect(logged[1]).toMatchObject({ app: null, friend: FRIEND, status: 421, refused: 'name' });
  expect(JSON.stringify(logged)).not.toContain('secret');
});

test('a call that the app hangs up on still gets a line, marked aborted', async () => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const { port, relay, logged } = await startDoor({ duringRelay: () => held });
  const name = `social.${FRIEND}.idknet`;
  const socket = connect({ host: '127.0.0.1', port, servername: name, ca: ca.certPem }, () =>
    socket.write(`GET /inbox HTTP/1.1\r\nHost: ${name}\r\n\r\n`),
  );
  socket.on('error', () => undefined);

  await vi.waitFor(() => expect(relay).toHaveBeenCalledTimes(1));
  socket.destroy();

  await vi.waitFor(() => expect(logged[0]).toMatchObject({ app: 'social', status: null, aborted: true }));
  release();
});
