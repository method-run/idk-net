import { test, expect, beforeAll, afterAll, beforeEach, describe } from 'vitest';
import http from 'node:http';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import Fastify, { type FastifyInstance } from 'fastify';
import { registerOwnerHostRouting, _test } from './owner-host.js';
import { createMockServicesDb } from '../db/test-helpers.js';
import type { Service, ServicesDb } from '../db/services-db.js';

const { ownerRequestHeaders, withoutSessionCookie, isOriginForm } = _test;

const OWN_HASH = 'abcd1234';
const DUCK = 'alice.duckdns.org';

interface Seen {
  method?: string;
  url?: string;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

let app: FastifyInstance;
let appUrl: URL;
let gateway: FastifyInstance;
let gatewayPort: number;
let lastSeen: Seen;
// How many times the routing looked up a public name in the table.
let publicHostReads = 0;

function service(name: string, upstreamUrl: string, overrides: Partial<Service> = {}): Service {
  return {
    id: name,
    name,
    tier: 'managed',
    upstreamUrl,
    exposure: 'host',
    egress: 'none',
    app: 'gotosocial',
    partOf: null,
    publicHost: null,
    friendRefusedPaths: null,
    enabled: true,
    createdAt: new Date(),
    ...overrides,
  };
}

/** The services table, counting the lookups of a public name. */
function countingPublicHostReads(db: ServicesDb): ServicesDb {
  return {
    ...db,
    getByName: (name) => db.getByName(name),
    getByPublicHost: (host) => {
      publicHostReads++;
      return db.getByPublicHost(host);
    },
  };
}

/** Send one request to the gateway with a chosen Host, and read the whole answer. */
function request(
  host: string,
  options: { method?: string; path?: string; headers?: Record<string, string>; body?: Buffer } = {},
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: gatewayPort,
        method: options.method ?? 'GET',
        path: options.path ?? '/',
        headers: { host, ...options.headers },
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

beforeAll(async () => {
  // The app: records what it got, sets its own cookie, and echoes websocket bytes.
  app = Fastify({ bodyLimit: 64 * 1024 * 1024 });
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));
  app.all('/*', async (request, reply) => {
    lastSeen = {
      method: request.method,
      url: request.url,
      headers: request.headers,
      body: (request.body as Buffer | undefined) ?? Buffer.alloc(0),
    };
    reply.header('set-cookie', 'app_session=xyz; Path=/');
    return reply.send(`app:${request.url}`);
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  app.server.on('upgrade', (_req, socket: net.Socket) => {
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
    socket.on('data', (d) => socket.write(Buffer.concat([Buffer.from('echo:'), d])));
    socket.on('end', () => socket.end());
  });
  appUrl = new URL(`http://127.0.0.1:${(app.server.address() as AddressInfo).port}`);

  gateway = Fastify();
  registerOwnerHostRouting(gateway, {
    ownHashDomain: OWN_HASH,
    servicesDb: countingPublicHostReads(
      createMockServicesDb([
        service('social', appUrl.origin, { publicHost: `social.${DUCK}` }),
        // Added under an earlier Duck DNS name: it keeps that name.
        service('photos', appUrl.origin, { publicHost: 'photos.oldname.duckdns.org' }),
        // Added before the easy mode: only its .idknet name.
        service('video', appUrl.origin),
        service('off', appUrl.origin, { enabled: false, publicHost: `off.${DUCK}` }),
        service('guestbook', appUrl.origin, { exposure: 'path', app: null, publicHost: `guestbook.${DUCK}` }),
      ]),
    ),
  });
  gateway.get('/*', async () => 'admin app');
  await gateway.listen({ port: 0, host: '127.0.0.1' });
  gatewayPort = (gateway.server.address() as AddressInfo).port;
});

afterAll(async () => {
  await gateway.close();
  await app.close();
});

test('sends your own host service to the app, and keeps the Host and the path', async () => {
  const res = await request(`social.${OWN_HASH}.idknet`, { path: '/api/v1/timelines/home?limit=5' });

  expect(res.status).toBe(200);
  expect(res.body).toBe('app:/api/v1/timelines/home?limit=5');
  expect(lastSeen.headers.host).toBe(`social.${OWN_HASH}.idknet`);
  expect(lastSeen.headers['x-forwarded-proto']).toBe('https');
  expect(lastSeen.headers['x-forwarded-host']).toBe(`social.${OWN_HASH}.idknet`);
  expect(res.headers['set-cookie']).toEqual(['app_session=xyz; Path=/']);
});

test("passes the app's cookies, and removes only the node's session cookie", async () => {
  await request(`social.${OWN_HASH}.idknet`, { headers: { cookie: 'idk_session=secret; app_session=xyz' } });

  expect(lastSeen.headers.cookie).toBe('app_session=xyz');
});

test('streams a body larger than the relay cap to the app, byte for byte', async () => {
  const body = Buffer.alloc(3 * 1024 * 1024, 0xab);
  const res = await request(`social.${OWN_HASH}.idknet`, {
    method: 'POST',
    path: '/api/v2/media',
    headers: { 'content-type': 'application/octet-stream' },
    body,
  });

  expect(res.status).toBe(200);
  expect(lastSeen.body.equals(body)).toBe(true);
});

test('sends every other name to the admin app', async () => {
  for (const host of [
    'localhost:8444',
    `${OWN_HASH}.idknet`,
    `social.deadbeef.idknet`,
    `ghost.${OWN_HASH}.idknet`,
    `off.${OWN_HASH}.idknet`,
    `guestbook.${OWN_HASH}.idknet`,
  ]) {
    const res = await request(host, { path: '/admin/' });

    expect(res.body, host).toBe('admin app');
  }
});

describe("an app's stored public name", () => {
  beforeEach(() => {
    publicHostReads = 0;
  });

  test('routes to the app with the same rules as the .idknet name: Host kept, session cookie removed', async () => {
    const res = await request(`social.${DUCK}`, {
      path: '/api/v1/timelines/home',
      headers: { cookie: 'idk_session=secret; app_session=xyz', 'x-peer-node': 'forged' },
    });

    expect(res.status).toBe(200);
    expect(res.body).toBe('app:/api/v1/timelines/home');
    expect(lastSeen.headers.host).toBe(`social.${DUCK}`);
    expect(lastSeen.headers['x-forwarded-host']).toBe(`social.${DUCK}`);
    expect(lastSeen.headers.cookie).toBe('app_session=xyz');
    expect(lastSeen.headers['x-peer-node']).toBeUndefined();
  });

  test('reads any case, a port, and a trailing dot', async () => {
    const res = await request('SOCIAL.ALICE.duckdns.org.:443');

    expect(res.body).toBe('app:/');
  });

  test('an app keeps the name it got, after a new Duck DNS name or a mode change', async () => {
    const res = await request('photos.oldname.duckdns.org');

    expect(res.body).toBe('app:/');
  });

  test('sends the Duck DNS name, other names, names no app has, and apps that are off or not by name to the admin app', async () => {
    for (const host of [
      DUCK,
      'alice-admin.duckdns.org',
      `a.social.${DUCK}`,
      'social.bob.duckdns.org',
      `video.${DUCK}`,
      `off.${DUCK}`,
      `guestbook.${DUCK}`,
    ]) {
      const res = await request(host, { path: '/admin/' });

      expect(res.body, host).toBe('admin app');
    }
  });

  test('looks up only a Host that could be a public name', async () => {
    await request('localhost:8444', { path: '/admin/' });
    await request('192.168.4.35:8444', { path: '/admin/' });
    await request(`social.${OWN_HASH}.idknet`);

    expect(publicHostReads).toBe(0);
  });

  test('refuses a request target that is not a path', async () => {
    const res = await request(`social.${DUCK}`, { path: 'http://other.example/' });

    expect(res.status).toBe(400);
  });

  test('passes a websocket upgrade through', async () => {
    const reply = await new Promise<string>((resolve, reject) => {
      const socket = net.connect(gatewayPort, '127.0.0.1', () => {
        socket.write(
          `GET /api/v1/streaming HTTP/1.1\r\nHost: social.${DUCK}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n`,
        );
      });
      let got = '';
      socket.on('data', (d) => {
        got += d.toString();

        if (got.includes('\r\n\r\n') && !got.includes('echo:')) socket.write('ping');
        if (got.includes('echo:ping')) {
          socket.destroy();
          resolve(got);
        }
      });
      socket.on('error', reject);
    });

    expect(reply.startsWith('HTTP/1.1 101')).toBe(true);
  });
});

test('a failed lookup of a public name goes to the admin app, with no 500, and logs once', async () => {
  const broken = Fastify();
  const errors: unknown[] = [];
  broken.log.error = ((obj: unknown) => errors.push(obj)) as typeof broken.log.error;
  registerOwnerHostRouting(broken, {
    ownHashDomain: OWN_HASH,
    servicesDb: {
      getByName: async () => null,
      getByPublicHost: async () => {
        throw new Error('the database is down');
      },
    },
  });
  broken.get('/*', async () => 'admin app');
  await broken.listen({ port: 0, host: '127.0.0.1' });
  const port = (broken.server.address() as AddressInfo).port;
  const get = () =>
    new Promise<{ status: number; body: string }>((resolve, reject) => {
      http
        .get({ host: '127.0.0.1', port, headers: { host: `social.${DUCK}` } }, (r) => {
          let body = '';
          r.on('data', (c) => (body += c));
          r.on('end', () => resolve({ status: r.statusCode ?? 0, body }));
        })
        .on('error', reject);
    });

  const first = await get();
  await get();
  await broken.close();

  expect(first).toEqual({ status: 200, body: 'admin app' });
  expect(errors).toHaveLength(1);
});

test('answers 502 with a short message when the app is not running', async () => {
  const stopped = Fastify();
  registerOwnerHostRouting(stopped, {
    ownHashDomain: OWN_HASH,
    servicesDb: createMockServicesDb([service('social', 'http://127.0.0.1:1')]),
  });
  await stopped.listen({ port: 0, host: '127.0.0.1' });
  const port = (stopped.server.address() as AddressInfo).port;

  const res = await new Promise<{ status: number; body: string }>((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port, headers: { host: `social.${OWN_HASH}.idknet` } }, (r) => {
        let body = '';
        r.on('data', (c) => (body += c));
        r.on('end', () => resolve({ status: r.statusCode ?? 0, body }));
      })
      .on('error', reject);
  });
  await stopped.close();

  expect(res.status).toBe(502);
  expect(res.body).toContain('did not answer');
});

test('passes a websocket upgrade through to the app, in both directions', async () => {
  const reply = await new Promise<string>((resolve, reject) => {
    const socket = net.connect(gatewayPort, '127.0.0.1', () => {
      socket.write(
        `GET /api/v1/streaming HTTP/1.1\r\nHost: social.${OWN_HASH}.idknet\r\n` +
          'Upgrade: websocket\r\nConnection: Upgrade\r\n\r\n',
      );
    });
    let got = '';
    socket.on('data', (d) => {
      got += d.toString();

      if (got.includes('\r\n\r\n') && !got.includes('echo:')) socket.write('ping');
      if (got.includes('echo:ping')) {
        socket.destroy();
        resolve(got);
      }
    });
    socket.on('error', reject);
  });

  expect(reply.startsWith('HTTP/1.1 101')).toBe(true);
  expect(reply).toContain('echo:ping');
});

test('refuses a websocket upgrade for any other name', async () => {
  const closed = await new Promise<boolean>((resolve) => {
    const socket = net.connect(gatewayPort, '127.0.0.1', () => {
      socket.write('GET / HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
    });
    socket.on('close', () => resolve(true));
    socket.on('error', () => undefined);
  });

  expect(closed).toBe(true);
});

test("removes a caller's forwarding claims and node-to-node headers", () => {
  const req = {
    headers: {
      host: `social.${OWN_HASH}.idknet`,
      'x-forwarded-for': '6.6.6.6',
      'x-forwarded-proto': 'http',
      forwarded: 'for=6.6.6.6',
      'x-real-ip': '6.6.6.6',
      'x-forwarded-port': '80',
      'x-forwarded-ssl': 'off',
      'true-client-ip': '6.6.6.6',
      'x-client-ip': '6.6.6.6',
      'cf-connecting-ip': '6.6.6.6',
      'x-peer-publickey': 'forged',
      'x-idk-signature': 'forged',
      accept: 'application/json',
    },
    socket: { remoteAddress: '192.168.4.20' },
  } as unknown as http.IncomingMessage;

  expect(ownerRequestHeaders(req)).toEqual({
    host: `social.${OWN_HASH}.idknet`,
    accept: 'application/json',
    'x-forwarded-for': '192.168.4.20',
    'x-forwarded-proto': 'https',
    'x-forwarded-host': `social.${OWN_HASH}.idknet`,
  });
});

test('keeps the cookie header empty when the session was the only cookie', () => {
  expect(withoutSessionCookie('idk_session=secret')).toBeUndefined();
  expect(withoutSessionCookie(undefined)).toBeUndefined();
  expect(withoutSessionCookie('a=1; idk_session=s; b=2')).toBe('a=1; b=2');
});

test('a request target that is not a path gets 400, and never reaches the app', async () => {
  lastSeen = { headers: {}, body: Buffer.alloc(0) };
  const res = await request(`social.${OWN_HASH}.idknet`, { path: 'http://other.example/steal' });

  expect(res.status).toBe(400);
  expect(lastSeen.url).toBeUndefined();
  expect(isOriginForm('/api/v1?x=1')).toBe(true);
  expect(isOriginForm('http://other/')).toBe(false);
  expect(isOriginForm('other:443')).toBe(false);
  expect(isOriginForm(undefined)).toBe(false);
});

test('a client that resets its socket during the service lookup does not stop the gateway', async () => {
  let releaseLookup: () => void = () => undefined;
  const slow = Fastify();
  registerOwnerHostRouting(slow, {
    ownHashDomain: OWN_HASH,
    servicesDb: {
      getByName: async (name) => {
        await new Promise<void>((r) => (releaseLookup = r));
        return service(name, appUrl.origin);
      },
      getByPublicHost: async () => null,
    },
  });
  await slow.listen({ port: 0, host: '127.0.0.1' });
  const port = (slow.server.address() as AddressInfo).port;
  const uncaught: unknown[] = [];
  const onUncaught = (err: unknown) => uncaught.push(err);
  process.on('uncaughtException', onUncaught);

  const socket = net.connect(port, '127.0.0.1');
  await new Promise<void>((r) => socket.on('connect', () => r()));
  socket.write(
    `GET /api/v1/streaming HTTP/1.1\r\nHost: social.${OWN_HASH}.idknet\r\n` +
      'Upgrade: websocket\r\nConnection: Upgrade\r\n\r\n',
  );
  await new Promise((r) => setTimeout(r, 50));
  socket.resetAndDestroy();
  await new Promise((r) => setTimeout(r, 50));
  releaseLookup();
  await new Promise((r) => setTimeout(r, 50));

  process.off('uncaughtException', onUncaught);
  await slow.close();

  expect(uncaught).toEqual([]);
});
