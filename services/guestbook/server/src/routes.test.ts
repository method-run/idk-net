import { test, expect, beforeEach } from 'vitest';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { registerEntryRoutes, _test, type GuestbookDb } from './routes.js';

const JWT_SECRET = 'test-secret-minimum-32-characters-long!!';

function createMockDb(): GuestbookDb & {
  _entries: Array<{
    id: string;
    author: string;
    body: string;
    source: string;
    peerPublicKey: string | null;
    createdAt: Date;
  }>;
} {
  const entries: Array<{
    id: string;
    author: string;
    body: string;
    source: string;
    peerPublicKey: string | null;
    createdAt: Date;
  }> = [];
  return {
    _entries: entries,
    async getAllEntries() {
      return [...entries].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    },
    async createEntry(author: string, body: string, source: string, peerPublicKey: string | null) {
      const entry = {
        id: crypto.randomUUID(),
        author,
        body,
        source,
        peerPublicKey,
        createdAt: new Date(),
      };
      entries.push(entry);
      return entry;
    },
  };
}

async function buildTestApp(db: GuestbookDb, peerGuestbookUrlOverride?: string, gatewayUrl?: string) {
  const app = Fastify();
  await app.register(cookie);
  await app.register(jwt, { secret: JWT_SECRET });
  await app.register(async (app) => {
    await registerEntryRoutes(app, db, peerGuestbookUrlOverride, gatewayUrl);
  });
  await app.ready();
  return app;
}

const PEER_HEADERS = { 'x-peer-publickey': 'ed25519:FRIEND', 'x-peer-nickname': 'friend' };

/**
 * Start a stand-in for the gateway's internal routes on a free port.
 *
 * @complexity O(1)
 */
async function startFakeGateway() {
  const gateway = Fastify();
  gateway.get('/internal/peers', async () => [
    { nickname: 'December-B', hashDomain: 'abcd1234', status: 'trusted', extra: 'not passed on' },
  ]);
  gateway.get('/internal/identity', async () => ({ nickname: 'November-A' }));
  await gateway.listen({ port: 0, host: '127.0.0.1' });
  const { port } = gateway.server.address() as { port: number };

  return { gateway, url: `http://127.0.0.1:${port}` };
}

let mockDb: ReturnType<typeof createMockDb>;

beforeEach(() => {
  mockDb = createMockDb();
  _test.resetRateLimits();
});

test('GET /entries without auth returns 401', async () => {
  const app = await buildTestApp(mockDb);

  const response = await app.inject({
    method: 'GET',
    url: '/entries',
  });

  await app.close();
  expect(response.statusCode).toBe(401);
});

test('GET /entries with valid JWT returns entries', async () => {
  const app = await buildTestApp(mockDb);
  const token = app.jwt.sign({ username: 'alice' });

  await mockDb.createEntry('alice', 'Hello world', 'local', null);
  await mockDb.createEntry('bob', 'Hi there', 'local', null);

  const response = await app.inject({
    method: 'GET',
    url: '/entries',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  const body = response.json();
  expect(body).toHaveLength(2);
  expect(body[0]).toHaveProperty('author');
  expect(body[0]).toHaveProperty('body');
  expect(body[0]).toHaveProperty('source');
  expect(body[0]).toHaveProperty('createdAt');
});

test('POST /entries without auth returns 401', async () => {
  const app = await buildTestApp(mockDb);

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    payload: { body: 'Hello' },
  });

  await app.close();
  expect(response.statusCode).toBe(401);
});

test('POST /entries with valid JWT creates entry', async () => {
  const app = await buildTestApp(mockDb);
  const token = app.jwt.sign({ username: 'alice' });

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    cookies: { idk_session: token },
    payload: { body: 'My first entry' },
  });

  await app.close();
  expect(response.statusCode).toBe(201);
  const entry = response.json();
  expect(entry.author).toBe('alice');
  expect(entry.body).toBe('My first entry');
  expect(entry.source).toBe('local');
});

test('POST /entries with empty body returns 400', async () => {
  const app = await buildTestApp(mockDb);
  const token = app.jwt.sign({ username: 'alice' });

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    cookies: { idk_session: token },
    payload: { body: '' },
  });

  await app.close();
  expect(response.statusCode).toBe(400);
});

test('GET /entries returns entries in descending order', async () => {
  const app = await buildTestApp(mockDb);
  const token = app.jwt.sign({ username: 'alice' });

  await mockDb.createEntry('alice', 'First', 'local', null);
  await new Promise((resolve) => setTimeout(resolve, 10));
  await mockDb.createEntry('bob', 'Second', 'local', null);

  const response = await app.inject({
    method: 'GET',
    url: '/entries',
    cookies: { idk_session: token },
  });

  await app.close();
  const body = response.json();
  expect(body[0].body).toBe('Second');
  expect(body[1].body).toBe('First');
});

// Peer header-based authentication tests (gateway-forwarded identity)

test('POST /entries with peer headers creates peer entry', async () => {
  const app = await buildTestApp(mockDb);

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    headers: {
      'x-peer-publickey': 'ed25519:dGVzdC1wdWJsaWMta2V5LWJhc2U2NA==',
      'x-peer-nickname': 'alice-node',
    },
    payload: { body: 'Hello from peer!' },
  });

  await app.close();
  expect(response.statusCode).toBe(201);
  const entry = response.json();
  expect(entry.author).toBe('alice-node');
  expect(entry.source).toBe('peer');
  expect(entry.peerPublicKey).toBe('ed25519:dGVzdC1wdWJsaWMta2V5LWJhc2U2NA==');
});

// The gateway percent-encodes the friend's name, because a header value must be ASCII.
test.each([
  ['an encoded name with an emoji and a space', encodeURIComponent('December 🎄 B'), 'December 🎄 B'],
  ['a plain name', 'alice-node', 'alice-node'],
  ['a name that is not valid percent-encoding, kept as it came', 'bad%E0%A4%A', 'bad%E0%A4%A'],
])('POST /entries with peer headers decodes %s', async (_case, header, author) => {
  const app = await buildTestApp(mockDb);

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    headers: { 'x-peer-publickey': 'ed25519:dGVzdC1wdWJsaWMta2V5LWJhc2U2NA==', 'x-peer-nickname': header },
    payload: { body: 'Hello from peer!' },
  });

  await app.close();
  expect(response.statusCode).toBe(201);
  expect(response.json().author).toBe(author);
});

test('GET /entries with peer headers returns entries', async () => {
  const app = await buildTestApp(mockDb);

  await mockDb.createEntry('bob', 'Hello world', 'local', null);

  const response = await app.inject({
    method: 'GET',
    url: '/entries',
    headers: {
      'x-peer-publickey': 'ed25519:dGVzdC1wdWJsaWMta2V5LWJhc2U2NA==',
      'x-peer-nickname': 'alice-node',
    },
  });

  await app.close();
  expect(response.statusCode).toBe(200);
  const entries = response.json();
  expect(entries).toHaveLength(1);
});

test('peer headers take precedence over JWT cookie', async () => {
  const app = await buildTestApp(mockDb);
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    cookies: { idk_session: token },
    headers: {
      'x-peer-publickey': 'ed25519:dGVzdC1wdWJsaWMta2V5LWJhc2U2NA==',
      'x-peer-nickname': 'alice-node',
    },
    payload: { body: 'Priority test' },
  });

  await app.close();
  expect(response.statusCode).toBe(201);
  const entry = response.json();
  expect(entry.author).toBe('alice-node');
  expect(entry.source).toBe('peer');
});

test('POST /entries with targetDomain forwards to peer guestbook', async () => {
  // Create a fake peer guestbook
  const peerGuestbook = Fastify();
  peerGuestbook.post('/entries', async (request) => {
    const { body } = request.body as { body: string };
    return {
      id: 'peer-entry-1',
      author: 'remote-author',
      body,
      source: 'peer',
      peerPublicKey: 'ed25519:someone',
      createdAt: new Date().toISOString(),
    };
  });
  await peerGuestbook.listen({ port: 0 });
  const peerPort = (peerGuestbook.server.address() as any).port;

  const app = await buildTestApp(mockDb, `http://localhost:${peerPort}`);
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    cookies: { idk_session: token },
    payload: { body: 'Hello peer!', targetDomain: 'abcd1234' },
  });

  await app.close();
  await peerGuestbook.close();

  expect(response.statusCode).toBe(200);
  const result = response.json();
  expect(result.body).toBe('Hello peer!');
  // Should NOT have created a local entry
  expect(mockDb._entries).toHaveLength(0);
});

test('POST /entries with targetDomain returns 502 when peer is unreachable', async () => {
  const app = await buildTestApp(mockDb, 'http://localhost:1');
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    cookies: { idk_session: token },
    payload: { body: 'Hello peer!', targetDomain: 'abcd1234' },
  });

  await app.close();

  expect(response.statusCode).toBe(502);
  expect(response.json().error).toBe('Failed to reach peer guestbook');
  expect(mockDb._entries).toHaveLength(0);
});

test('POST /entries with invalid targetDomain format returns 400', async () => {
  const app = await buildTestApp(mockDb);
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    cookies: { idk_session: token },
    payload: { body: 'Hello', targetDomain: '../evil' },
  });

  await app.close();

  expect(response.statusCode).toBe(400);
  expect(response.json().error).toBe('Invalid targetDomain format');
});

test('POST /entries without targetDomain creates local entry', async () => {
  const app = await buildTestApp(mockDb);
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    cookies: { idk_session: token },
    payload: { body: 'Local entry' },
  });

  await app.close();

  expect(response.statusCode).toBe(201);
  expect(mockDb._entries).toHaveLength(1);
  expect(mockDb._entries[0].body).toBe('Local entry');
});

// Peer entry viewing tests

test('GET /entries/peer/:hashDomain fetches from peer guestbook', async () => {
  const peerGuestbook = Fastify();
  peerGuestbook.get('/entries', async () => {
    return [{ id: '1', author: 'peer-user', body: 'Hello', source: 'local', createdAt: new Date().toISOString() }];
  });
  await peerGuestbook.listen({ port: 0 });
  const peerPort = (peerGuestbook.server.address() as any).port;

  const app = await buildTestApp(mockDb, `http://localhost:${peerPort}`);
  const token = app.jwt.sign({ username: 'viewer' });

  const response = await app.inject({
    method: 'GET',
    url: '/entries/peer/abcd1234',
    cookies: { idk_session: token },
  });

  await app.close();
  await peerGuestbook.close();

  expect(response.statusCode).toBe(200);
  const entries = response.json();
  expect(entries).toHaveLength(1);
  expect(entries[0].author).toBe('peer-user');
});

test('GET /entries/peer/:hashDomain returns 502 when peer unreachable', async () => {
  const app = await buildTestApp(mockDb, 'http://localhost:1');
  const token = app.jwt.sign({ username: 'viewer' });

  const response = await app.inject({
    method: 'GET',
    url: '/entries/peer/abcd1234',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(502);
  expect(response.json().error).toBe('Failed to reach peer guestbook');
});

test('GET /entries/peer/:hashDomain with invalid hash returns 400', async () => {
  const app = await buildTestApp(mockDb);
  const token = app.jwt.sign({ username: 'viewer' });

  const response = await app.inject({
    method: 'GET',
    url: '/entries/peer/INVALID!',
    cookies: { idk_session: token },
  });

  await app.close();
  expect(response.statusCode).toBe(400);
});

test('GET /entries/peer/:hashDomain without auth returns 401', async () => {
  const app = await buildTestApp(mockDb);

  const response = await app.inject({
    method: 'GET',
    url: '/entries/peer/abcd1234',
  });

  await app.close();
  expect(response.statusCode).toBe(401);
});

// Rate limiting tests

test('POST /entries rate limits at 1 per 2 seconds per author', async () => {
  _test.resetRateLimits();
  const app = await buildTestApp(mockDb);
  const token = app.jwt.sign({ username: 'rate-limit-alice' });

  const first = await app.inject({
    method: 'POST',
    url: '/entries',
    cookies: { idk_session: token },
    payload: { body: 'First' },
  });
  expect(first.statusCode).toBe(201);

  const second = await app.inject({
    method: 'POST',
    url: '/entries',
    cookies: { idk_session: token },
    payload: { body: 'Second' },
  });
  expect(second.statusCode).toBe(429);
  expect(second.json().error).toBe('Too many requests');

  await app.close();
});

test('POST /entries rate limits peers by public key', async () => {
  _test.resetRateLimits();
  const app = await buildTestApp(mockDb);

  const first = await app.inject({
    method: 'POST',
    url: '/entries',
    headers: {
      'x-peer-publickey': 'ed25519:rate-limit-test-key',
      'x-peer-nickname': 'rate-limit-node',
    },
    payload: { body: 'First' },
  });
  expect(first.statusCode).toBe(201);

  const second = await app.inject({
    method: 'POST',
    url: '/entries',
    headers: {
      'x-peer-publickey': 'ed25519:rate-limit-test-key',
      'x-peer-nickname': 'rate-limit-node',
    },
    payload: { body: 'Second' },
  });
  expect(second.statusCode).toBe(429);

  await app.close();
});

test('POST /entries allows different authors simultaneously', async () => {
  _test.resetRateLimits();
  const app = await buildTestApp(mockDb);
  const token1 = app.jwt.sign({ username: 'rate-limit-alice2' });
  const token2 = app.jwt.sign({ username: 'rate-limit-bob' });

  const first = await app.inject({
    method: 'POST',
    url: '/entries',
    cookies: { idk_session: token1 },
    payload: { body: 'Alice post' },
  });
  expect(first.statusCode).toBe(201);

  const second = await app.inject({
    method: 'POST',
    url: '/entries',
    cookies: { idk_session: token2 },
    payload: { body: 'Bob post' },
  });
  expect(second.statusCode).toBe(201);

  await app.close();
});

// Friends and the node name, read through the gateway's internal routes

test('GET /friends gives the owner the friends list', async () => {
  const { gateway, url } = await startFakeGateway();
  const app = await buildTestApp(mockDb, undefined, url);
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({ method: 'GET', url: '/friends', cookies: { idk_session: token } });

  await app.close();
  await gateway.close();
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual([{ nickname: 'December-B', hashDomain: 'abcd1234' }]);
});

test('GET /friends refuses a friend', async () => {
  const { gateway, url } = await startFakeGateway();
  const app = await buildTestApp(mockDb, undefined, url);

  const response = await app.inject({ method: 'GET', url: '/friends', headers: PEER_HEADERS });

  await app.close();
  await gateway.close();
  expect(response.statusCode).toBe(403);
});

test('GET /friends returns 502 when the gateway does not answer', async () => {
  const app = await buildTestApp(mockDb, undefined, 'http://127.0.0.1:1');
  const token = app.jwt.sign({ username: 'owner' });

  const response = await app.inject({ method: 'GET', url: '/friends', cookies: { idk_session: token } });

  await app.close();
  expect(response.statusCode).toBe(502);
});

test('GET /node gives the owner the node name', async () => {
  const { gateway, url } = await startFakeGateway();
  const app = await buildTestApp(mockDb, undefined, url);
  const token = app.jwt.sign({ username: 'owner', scope: 'device' });

  const response = await app.inject({ method: 'GET', url: '/node', cookies: { idk_session: token } });

  await app.close();
  await gateway.close();
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ nickname: 'November-A' });
});

test('a friend cannot read another friend guestbook through this node', async () => {
  const app = await buildTestApp(mockDb, 'http://127.0.0.1:1');

  const response = await app.inject({ method: 'GET', url: '/entries/peer/abcd1234', headers: PEER_HEADERS });

  await app.close();
  expect(response.statusCode).toBe(403);
});

test('a friend cannot post to another friend guestbook through this node', async () => {
  const app = await buildTestApp(mockDb, 'http://127.0.0.1:1');

  const response = await app.inject({
    method: 'POST',
    url: '/entries',
    headers: PEER_HEADERS,
    payload: { body: 'hi', targetDomain: 'abcd1234' },
  });

  await app.close();
  expect(response.statusCode).toBe(403);
  expect(mockDb._entries).toHaveLength(0);
});
