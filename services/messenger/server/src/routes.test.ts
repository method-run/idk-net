import { test, expect, beforeEach, afterEach } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { registerMessengerRoutes, _test } from './routes.js';
import type { DeliveryFailure, Message, MessengerDb, MessageStatus } from './types.js';

const JWT_SECRET = 'test-secret-minimum-32-characters-long!!';

// The gateway's hash domain for this key is 4bb06f8e (see hash-domain.test.ts).
const FRIEND_KEY = 'ed25519:BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=';
const FRIEND_HASH = '4bb06f8e';
const FRIEND_HEADERS = { 'x-peer-publickey': FRIEND_KEY, 'x-peer-nickname': 'December-B' };
const REMOTE_ID = '11111111-2222-4333-8444-555555555555';
// app.inject calls from this address. The tests name it as the gateway's.
const INJECT_IP = '127.0.0.1';
const JSON_HEADERS = { 'content-type': 'application/json' };

function createMockDb(): MessengerDb & { _messages: Message[] } {
  let messages: Message[] = [];
  const remoteIds = new Map<string, Message>();
  let clock = 0;

  // Each message gets a later time than the one before, so the order is certain.
  const add = (m: Omit<Message, 'id' | 'createdAt' | 'failure'>): Message => {
    const message = {
      ...m,
      failure: null,
      id: crypto.randomUUID(),
      createdAt: new Date(Date.UTC(2026, 11, 21, 12, 0, clock++)),
    };
    messages.push(message);

    return message;
  };

  return {
    get _messages() {
      return messages;
    },
    async listMessages(friendHashDomain, limit) {
      return messages.filter((m) => m.friendHashDomain === friendHashDomain).slice(-limit);
    },
    async latestMessages() {
      const latest = new Map<string, Message>();

      for (const m of messages) latest.set(m.friendHashDomain, m);

      return [...latest.values()];
    },
    async createSent(friendHashDomain, body) {
      return add({ friendHashDomain, direction: 'sent', status: 'not_delivered', body, peerPublicKey: null });
    },
    async getSent(friendHashDomain, id) {
      return (
        messages.find((m) => m.id === id && m.friendHashDomain === friendHashDomain && m.direction === 'sent') ?? null
      );
    },
    async setStatus(id, status: MessageStatus, failure: DeliveryFailure | null) {
      const message = messages.find((m) => m.id === id);

      if (!message) return null;

      message.status = status;
      message.failure = failure;

      return message;
    },
    async createReceived(friendHashDomain, peerPublicKey, remoteId, body) {
      const key = `${friendHashDomain}/${remoteId}`;
      const existing = remoteIds.get(key);

      if (existing) return existing;

      const message = add({ friendHashDomain, direction: 'received', status: 'received', body, peerPublicKey });
      remoteIds.set(key, message);

      return message;
    },
    async trimConversation(friendHashDomain, keep) {
      const mine = messages.filter((m) => m.friendHashDomain === friendHashDomain);
      const drop = new Set(mine.slice(0, Math.max(0, mine.length - keep)));
      messages = messages.filter((m) => !drop.has(m));
    },
  };
}

interface TestAppOptions {
  friendUrl?: string;
  gatewayUrl?: string;
  gatewayIp?: string;
  now?: () => number;
}

async function buildTestApp(db: MessengerDb, options: TestAppOptions = {}) {
  const app = Fastify();
  await app.register(cookie);
  await app.register(jwt, { secret: JWT_SECRET });
  await app.register(async (app) => {
    await registerMessengerRoutes(app, db, {
      friendMessengerUrlOverride: options.friendUrl,
      gatewayUrl: options.gatewayUrl ?? fakeGatewayUrl,
      gatewayIp: options.gatewayIp ?? INJECT_IP,
      now: options.now,
    });
  });
  await app.ready();

  return app;
}

/**
 * Start a stand-in on a free port: the gateway's internal routes, or a friend's messenger.
 *
 * @complexity O(1)
 */
async function listen(server: FastifyInstance) {
  extraServers.push(server);
  await server.listen({ port: 0, host: '127.0.0.1' });
  const { port } = server.server.address() as { port: number };

  return `http://127.0.0.1:${port}`;
}

/**
 * A friend's messenger that answers each delivery with this status, and keeps what it got.
 *
 * @complexity O(1)
 */
async function fakeFriend(status: () => number = () => 201, headers: Record<string, string> = {}) {
  const friend = Fastify();
  const delivered: Array<{ id: string; body: string }> = [];
  friend.post('/inbox', async (request, reply) => {
    const answer = status();

    if (answer < 300) delivered.push(request.body as { id: string; body: string });

    return reply.status(answer).headers(headers).send({});
  });

  return { url: await listen(friend), delivered };
}

let mockDb: ReturnType<typeof createMockDb>;
let app: FastifyInstance;
let fakeGatewayUrl: string;
const extraServers: FastifyInstance[] = [];

beforeEach(async () => {
  mockDb = createMockDb();

  const gateway = Fastify();
  gateway.get('/internal/peers', async () => [
    { nickname: 'Alpha', hashDomain: 'aaaaaaaa', status: 'trusted' },
    { nickname: 'December-B', hashDomain: FRIEND_HASH, status: 'trusted' },
    { nickname: 'Zulu', hashDomain: 'abcd1234', status: 'trusted' },
    { nickname: 'No hash', hashDomain: '', status: 'trusted' },
  ]);
  gateway.get('/internal/identity', async () => ({ nickname: 'November-A' }));
  fakeGatewayUrl = await listen(gateway);
});

afterEach(async () => {
  await app?.close();

  for (const server of extraServers.splice(0)) await server.close();
});

function ownerCookie() {
  return { idk_session: app.jwt.sign({ username: 'owner' }) };
}

function postInbox(payload: unknown, headers: Record<string, string> = FRIEND_HEADERS) {
  return app.inject({ method: 'POST', url: '/inbox', headers, payload: payload as object });
}

function send(body: unknown, hashDomain = FRIEND_HASH) {
  return app.inject({
    method: 'POST',
    url: `/conversations/${hashDomain}/messages`,
    headers: JSON_HEADERS,
    cookies: ownerCookie(),
    payload: { body },
  });
}

// The receive route

test('a friend’s message is stored under the sender that the gateway verified', async () => {
  app = await buildTestApp(mockDb);

  const response = await postInbox({ id: REMOTE_ID, body: 'Hello from December-B' });

  expect(response.statusCode).toBe(201);
  expect(mockDb._messages).toHaveLength(1);
  expect(mockDb._messages[0]).toMatchObject({
    friendHashDomain: FRIEND_HASH,
    direction: 'received',
    status: 'received',
    body: 'Hello from December-B',
    peerPublicKey: FRIEND_KEY,
  });
});

test('a sender named in the body is ignored', async () => {
  app = await buildTestApp(mockDb);

  const response = await postInbox({
    id: REMOTE_ID,
    body: 'Hi',
    from: 'ffffffff',
    friendHashDomain: 'ffffffff',
    peerPublicKey: 'ed25519:SOMEONE-ELSE',
    direction: 'sent',
  });

  expect(response.statusCode).toBe(201);
  expect(mockDb._messages[0]).toMatchObject({
    friendHashDomain: FRIEND_HASH,
    peerPublicKey: FRIEND_KEY,
    direction: 'received',
  });
});

test('a message from a friend with an emoji name is stored: only the key counts', async () => {
  app = await buildTestApp(mockDb);

  const response = await postInbox({ id: REMOTE_ID, body: 'Hi' }, { 'x-peer-publickey': FRIEND_KEY });

  expect(response.statusCode).toBe(201);
  expect(mockDb._messages[0].friendHashDomain).toBe(FRIEND_HASH);
});

test('the receive route refuses a call with no verified headers', async () => {
  app = await buildTestApp(mockDb);

  const response = await postInbox({ id: REMOTE_ID, body: 'Hi' }, {});

  expect(response.statusCode).toBe(401);
  expect(mockDb._messages).toHaveLength(0);
});

test('the receive route refuses the owner, who has a session but no verified friend headers', async () => {
  app = await buildTestApp(mockDb);

  const response = await app.inject({
    method: 'POST',
    url: '/inbox',
    cookies: ownerCookie(),
    payload: { id: REMOTE_ID, body: 'Hi' },
  });

  expect(response.statusCode).toBe(401);
  expect(mockDb._messages).toHaveLength(0);
});

test('friend headers from an address that is not the gateway are ignored', async () => {
  app = await buildTestApp(mockDb, { gatewayIp: '10.10.0.10' });

  const response = await postInbox({ id: REMOTE_ID, body: 'Hi' });

  expect(response.statusCode).toBe(401);
  expect(mockDb._messages).toHaveLength(0);
});

test('a second delivery of the same message stores one copy', async () => {
  app = await buildTestApp(mockDb);

  for (let i = 0; i < 2; i++) {
    const response = await postInbox({ id: REMOTE_ID, body: 'Hi' });
    expect(response.statusCode).toBe(201);
  }

  expect(mockDb._messages).toHaveLength(1);
});

test('the receive route refuses a message with no id, no text, too much text, or a NUL', async () => {
  app = await buildTestApp(mockDb);

  const tooLong = 'x'.repeat(_test.MAX_MESSAGE_LENGTH + 1);

  for (const payload of [
    { body: 'Hi' },
    { id: REMOTE_ID, body: '   ' },
    { id: REMOTE_ID, body: tooLong },
    { id: REMOTE_ID, body: 'Hi\u0000there' },
  ]) {
    const response = await postInbox(payload);
    expect(response.statusCode).toBe(400);
  }

  expect(mockDb._messages).toHaveLength(0);
});

test('the receive route refuses a body over the byte limit', async () => {
  app = await buildTestApp(mockDb);

  const response = await postInbox({ id: REMOTE_ID, body: 'x'.repeat(_test.MAX_BODY_BYTES) });

  expect(response.statusCode).toBe(413);
  expect(mockDb._messages).toHaveLength(0);
});

test('a message of the longest length is stored', async () => {
  app = await buildTestApp(mockDb);

  // Each 😀 is 2 characters and 4 bytes, so this is the most bytes a good message can have.
  const response = await postInbox({ id: REMOTE_ID, body: '😀'.repeat(_test.MAX_MESSAGE_LENGTH / 2) });

  expect(response.statusCode).toBe(201);
});

test('a friend may deliver 30 messages a minute; more gets 429 with Retry-After', async () => {
  let time = 1_000_000;
  app = await buildTestApp(mockDb, { now: () => time });

  for (let i = 0; i < _test.INBOX_MESSAGES_PER_MINUTE; i++) {
    const response = await postInbox({ id: crypto.randomUUID(), body: `Message ${i}` });
    expect(response.statusCode).toBe(201);
  }

  time += 20_000;
  const refused = await postInbox({ id: crypto.randomUUID(), body: 'One too many' });

  expect(refused.statusCode).toBe(429);
  expect(refused.headers['retry-after']).toBe('40');
  expect(mockDb._messages).toHaveLength(_test.INBOX_MESSAGES_PER_MINUTE);

  time += 40_000;
  const later = await postInbox({ id: crypto.randomUUID(), body: 'A new minute' });

  expect(later.statusCode).toBe(201);
});

test('a conversation keeps at most 5000 messages: a new one deletes the oldest', async () => {
  app = await buildTestApp(mockDb);

  for (let i = 0; i < _test.MAX_MESSAGES_PER_CONVERSATION; i++) {
    await mockDb.createReceived(FRIEND_HASH, FRIEND_KEY, `id-${i}`, `Old ${i}`);
  }

  await mockDb.createSent('abcd1234', 'Another conversation');

  const response = await postInbox({ id: REMOTE_ID, body: 'Newest' });

  expect(response.statusCode).toBe(201);
  const kept = mockDb._messages.filter((m) => m.friendHashDomain === FRIEND_HASH);
  expect(kept).toHaveLength(_test.MAX_MESSAGES_PER_CONVERSATION);
  expect(kept[0].body).toBe('Old 1');
  expect(kept.at(-1)!.body).toBe('Newest');
  expect(mockDb._messages.some((m) => m.body === 'Another conversation')).toBe(true);
});

// The owner's routes

test.each([
  ['GET', '/conversations'],
  ['GET', '/node'],
  ['GET', `/conversations/${FRIEND_HASH}/messages`],
  ['POST', `/conversations/${FRIEND_HASH}/messages`],
  ['POST', `/conversations/${FRIEND_HASH}/messages/${REMOTE_ID}/retry`],
])('%s %s refuses a call with friend headers, also with an owner cookie', async (method, url) => {
  app = await buildTestApp(mockDb);

  // The messenger's own guard: a friend's node that reaches this route gets 403.
  const response = await app.inject({
    method: method as 'GET' | 'POST',
    url,
    headers: { ...FRIEND_HEADERS, ...JSON_HEADERS },
    cookies: ownerCookie(),
    ...(method === 'POST' ? { payload: { body: 'Hi' } } : {}),
  });

  expect(response.statusCode).toBe(403);
  expect(mockDb._messages).toHaveLength(0);
});

test('the owner routes refuse a call with no session', async () => {
  app = await buildTestApp(mockDb);

  const response = await app.inject({ method: 'GET', url: '/conversations' });

  expect(response.statusCode).toBe(401);
});

test('the owner’s POST routes need JSON, so a form on another site can not post', async () => {
  app = await buildTestApp(mockDb);

  const response = await app.inject({
    method: 'POST',
    url: `/conversations/${FRIEND_HASH}/messages`,
    headers: { 'content-type': 'text/plain' },
    cookies: ownerCookie(),
    payload: 'body=Hi',
  });

  expect(response.statusCode).toBe(415);
  expect(mockDb._messages).toHaveLength(0);
});

test('sending stores the message and delivers it to the friend’s messenger, with no sender in the body', async () => {
  const friend = await fakeFriend();
  app = await buildTestApp(mockDb, { friendUrl: friend.url });

  const response = await send('Hi there');

  expect(response.statusCode).toBe(201);
  expect(response.json()).toMatchObject({ direction: 'sent', status: 'delivered', failure: null, body: 'Hi there' });
  expect(friend.delivered).toEqual([{ id: mockDb._messages[0].id, body: 'Hi there' }]);
});

test('sending refuses a hash that is not a friend, such as your own node', async () => {
  const friend = await fakeFriend();
  app = await buildTestApp(mockDb, { friendUrl: friend.url });

  const response = await send('Hi me', 'ffffffff');

  expect(response.statusCode).toBe(404);
  expect(response.json()).toEqual({ error: 'This is not one of your friends', code: 'not-a-friend' });
  expect(mockDb._messages).toHaveLength(0);
  expect(friend.delivered).toHaveLength(0);
});

test('a message to a friend whose node does not answer is not delivered, as unreachable', async () => {
  app = await buildTestApp(mockDb, { friendUrl: 'http://127.0.0.1:1' });

  const response = await send('Are you there?');

  expect(response.statusCode).toBe(201);
  expect(response.json()).toMatchObject({ status: 'not_delivered', failure: 'unreachable', body: 'Are you there?' });
  expect(mockDb._messages).toHaveLength(1);
});

test.each([
  [502, 'unreachable'],
  [500, 'unreachable'],
  [404, 'no-messenger'],
  [401, 'refused'],
  [403, 'refused'],
  [429, 'busy'],
  [503, 'busy'],
])('an answer of %i from the friend’s side is recorded as %s', async (status, failure) => {
  const friend = await fakeFriend(() => status);
  app = await buildTestApp(mockDb, { friendUrl: friend.url });

  const response = await send('Hi');

  expect(response.json()).toMatchObject({ status: 'not_delivered', failure });
});

test("a 403 that your own gateway marks as blocked is recorded as blocked, not as the friend's refusal", async () => {
  const friend = await fakeFriend(() => 403, { 'x-idk-refused': 'blocked' });
  app = await buildTestApp(mockDb, { friendUrl: friend.url });

  const response = await send('Hi');

  expect(response.json()).toMatchObject({ status: 'not_delivered', failure: 'blocked' });
});

test('Retry delivers a message that was not delivered, with the same id, and clears the reason', async () => {
  let up = false;
  const friend = await fakeFriend(() => (up ? 201 : 502));
  app = await buildTestApp(mockDb, { friendUrl: friend.url });

  const { id } = (await send('Hi')).json();

  up = true;
  const retried = await app.inject({
    method: 'POST',
    url: `/conversations/${FRIEND_HASH}/messages/${id}/retry`,
    headers: JSON_HEADERS,
    cookies: ownerCookie(),
    payload: {},
  });

  expect(retried.statusCode).toBe(200);
  expect(retried.json()).toMatchObject({ id, status: 'delivered', failure: null });
  expect(friend.delivered.map((d) => d.id)).toEqual([id]);
  expect(mockDb._messages).toHaveLength(1);
});

test('Retry answers 404 for a message that is not yours in this conversation', async () => {
  app = await buildTestApp(mockDb, { friendUrl: 'http://127.0.0.1:1' });
  const received = await mockDb.createReceived(FRIEND_HASH, FRIEND_KEY, REMOTE_ID, 'Hi');

  for (const url of [
    `/conversations/${FRIEND_HASH}/messages/${received.id}/retry`,
    `/conversations/${FRIEND_HASH}/messages/not-a-uuid/retry`,
  ]) {
    const response = await app.inject({
      method: 'POST',
      url,
      headers: JSON_HEADERS,
      cookies: ownerCookie(),
      payload: {},
    });
    expect(response.statusCode).toBe(404);
  }
});

test('sending refuses an empty message, a message that is too long, and a NUL', async () => {
  app = await buildTestApp(mockDb, { friendUrl: 'http://127.0.0.1:1' });

  for (const body of ['', '  \n ', 'x'.repeat(_test.MAX_MESSAGE_LENGTH + 1), 'a\u0000b']) {
    const response = await send(body);
    expect(response.statusCode).toBe(400);
  }

  expect(mockDb._messages).toHaveLength(0);
});

test('the owner routes refuse a hash domain that is not 8 hex characters', async () => {
  app = await buildTestApp(mockDb);

  const response = await app.inject({
    method: 'GET',
    url: '/conversations/..%2Fevil/messages',
    cookies: ownerCookie(),
  });

  expect(response.statusCode).toBe(400);
});

test('a conversation lists its messages oldest first, so the newest is last', async () => {
  app = await buildTestApp(mockDb);
  await mockDb.createSent(FRIEND_HASH, 'First');
  await mockDb.createReceived(FRIEND_HASH, FRIEND_KEY, REMOTE_ID, 'Second');
  await mockDb.createSent('abcd1234', 'Another friend');

  const response = await app.inject({
    method: 'GET',
    url: `/conversations/${FRIEND_HASH}/messages`,
    cookies: ownerCookie(),
  });

  expect(response.json().messages.map((m: Message) => m.body)).toEqual(['First', 'Second']);
  expect(response.json().olderHidden).toBe(false);
});

test('a conversation shows the newest 500 messages, and says when older ones are hidden', async () => {
  app = await buildTestApp(mockDb);

  for (let i = 0; i <= _test.CONVERSATION_LIMIT; i++) await mockDb.createSent(FRIEND_HASH, `Message ${i}`);

  const response = await app.inject({
    method: 'GET',
    url: `/conversations/${FRIEND_HASH}/messages`,
    cookies: ownerCookie(),
  });

  const { messages, olderHidden } = response.json();
  expect(olderHidden).toBe(true);
  expect(messages).toHaveLength(_test.CONVERSATION_LIMIT);
  expect(messages[0].body).toBe('Message 1');
});

test('the conversation list has each friend with a hash, with the newest conversation first', async () => {
  app = await buildTestApp(mockDb);
  await mockDb.createSent('abcd1234', 'Old');
  await mockDb.createReceived(FRIEND_HASH, FRIEND_KEY, REMOTE_ID, 'New');

  const response = await app.inject({ method: 'GET', url: '/conversations', cookies: ownerCookie() });

  expect(response.statusCode).toBe(200);
  const list = response.json();
  expect(list.map((c: { nickname: string }) => c.nickname)).toEqual(['December-B', 'Zulu', 'Alpha']);
  expect(list[0].lastMessage.body).toBe('New');
  expect(list[2].lastMessage).toBeNull();
});

test('the conversation list answers 502 when the gateway does not answer', async () => {
  app = await buildTestApp(mockDb, { gatewayUrl: 'http://127.0.0.1:1' });

  const response = await app.inject({ method: 'GET', url: '/conversations', cookies: ownerCookie() });

  expect(response.statusCode).toBe(502);
});

test('GET /node gives the node’s name from the gateway', async () => {
  app = await buildTestApp(mockDb);

  const response = await app.inject({ method: 'GET', url: '/node', cookies: ownerCookie() });

  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ nickname: 'November-A' });
});

test('GET /node answers 502 when the gateway does not answer', async () => {
  app = await buildTestApp(mockDb, { gatewayUrl: 'http://127.0.0.1:1' });

  const response = await app.inject({ method: 'GET', url: '/node', cookies: ownerCookie() });

  expect(response.statusCode).toBe(502);
});
