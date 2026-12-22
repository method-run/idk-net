import type { FastifyBaseLogger, FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { hashDomainOf } from './hash-domain.js';
import type { DeliveryFailure, Message, MessengerDb } from './types.js';

// Cookie name matching the gateway's session cookie.
const SESSION_COOKIE = 'idk_session';

// Hash domains are 8 hex characters (first 8 of SHA-256 of the public key).
const HASH_DOMAIN_PATTERN = /^[0-9a-f]{8}$/;

// Message ids are UUIDs, made by the sender's database.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The longest message, in characters. A chat message is short; this leaves room for a long one.
const MAX_MESSAGE_LENGTH = 4000;

// The largest request body, in bytes. A message of MAX_MESSAGE_LENGTH characters fits,
// with 4 bytes for each character and room for the JSON around it.
const MAX_BODY_BYTES = 20_000;

// A conversation shows at most this many of the newest messages.
const CONVERSATION_LIMIT = 500;

// A conversation keeps at most this many messages. A new message past it deletes the oldest,
// so a friend can not fill your disk.
const MAX_MESSAGES_PER_CONVERSATION = 5000;

// Each friend's node may deliver this many messages a minute. More gets 429.
const INBOX_MESSAGES_PER_MINUTE = 30;
const RATE_WINDOW_MS = 60_000;

// Clean the rate counts when more friends than this have one.
const RATE_MAX_ENTRIES = 10_000;

// Calls to a friend go to the gateway (DNS resolves .idknet to it), which signs them
// and sends them to the friend's node.
const GATEWAY_PORT = 8080;

// The gateway gives up on a friend's node after 5 s to connect and 30 s in all. A friend's
// messenger answers at once, so 15 s is enough, and you learn soon that a message did not
// go. A slow node can still store a message after this; Retry then sends the same id.
const DELIVERY_TIMEOUT_MS = 15_000;

// The gateway's plain HTTP port on the Docker network. Its /internal/* routes give the
// friends list and the node's name to services here, on the road and at home alike.
const DEFAULT_GATEWAY_URL = 'http://gateway:8080';

// The gateway's address on the node's Docker network, as compose sets it. Only a call
// from this address may carry x-peer-* headers.
const DEFAULT_GATEWAY_IP = '10.10.0.10';

// The gateway answers its internal routes at once; a slow answer means it is stuck.
const GATEWAY_CALL_TIMEOUT_MS = 5_000;

// The gateway sets this header on its own 403 for a friend you blocked.
const GATEWAY_REFUSED_HEADER = 'x-idk-refused';

// The code on the 404 for a send to a node that is not in your friend list. The page shows
// "no longer your friend" only for this code.
const NOT_A_FRIEND_CODE = 'not-a-friend';

interface AuthenticatedRequest {
  user?: { username: string };
  peer?: { publicKey: string };
}

type AuthRequest = FastifyRequest & AuthenticatedRequest;

/**
 * Remove the IPv4-in-IPv6 prefix, so `::ffff:10.10.0.10` matches `10.10.0.10`.
 *
 * @complexity O(1)
 */
function _plainAddress(address: string): string {
  return address.startsWith('::ffff:') ? address.slice('::ffff:'.length) : address;
}

/**
 * Auth hook: accept the gateway's verified friend header or the owner's session cookie.
 * Only the gateway sets x-peer-* headers, after it checks a friend's node signatures. A
 * call from any other address has its x-peer-* headers ignored.
 * Runs before every messenger API route.
 *
 * @complexity O(1)
 */
async function authHook(
  app: FastifyInstance,
  gatewayIp: string,
  request: AuthRequest,
  reply: FastifyReply,
): Promise<void> {
  const peerPublicKey = request.headers['x-peer-publickey'];

  if (typeof peerPublicKey === 'string' && peerPublicKey && _plainAddress(request.ip) === gatewayIp) {
    request.peer = { publicKey: peerPublicKey };
    return;
  }

  try {
    const cookie = request.cookies[SESSION_COOKIE];

    if (!cookie) {
      return reply.status(401).send({ error: 'Unauthorized' });
    }

    request.user = app.jwt.verify<{ username: string }>(cookie);
  } catch {
    return reply.status(401).send({ error: 'Unauthorized' });
  }
}

/**
 * Check a message body: a string with text, at most MAX_MESSAGE_LENGTH characters, and no NUL.
 * Returns an error for the caller, or null when the body is good. Postgres can not store a NUL in text.
 * Used by the send route and the receive route.
 *
 * @complexity O(n) where n is body length
 */
function _checkBody(body: unknown): string | null {
  if (typeof body !== 'string' || !body.trim()) return 'Write a message first';

  if (body.length > MAX_MESSAGE_LENGTH) return `A message can have at most ${MAX_MESSAGE_LENGTH} characters`;

  if (body.includes('\u0000')) return 'A message can not contain a NUL character';

  return null;
}

/**
 * Sort a delivery answer into a failure reason, or null for success.
 * Used by _deliver.
 *
 * @complexity O(1)
 */
function _failureForStatus(status: number): DeliveryFailure | null {
  if (status >= 200 && status < 300) return null;

  if (status === 404) return 'no-messenger';

  if (status === 429 || status === 503) return 'busy';

  if (status >= 400 && status < 500) return 'refused';

  return 'unreachable';
}

/**
 * Count one delivery from a friend's node in this minute. Gives the seconds to wait when
 * the friend is over INBOX_MESSAGES_PER_MINUTE, else 0. The counts live in memory.
 * Used by POST /inbox.
 *
 * @complexity O(1) amortized, O(n) when it cleans the counts
 */
function _createInboxLimit(now: () => number = Date.now) {
  const windows = new Map<string, { start: number; count: number }>();

  return function take(friendHashDomain: string): number {
    const time = now();

    if (windows.size > RATE_MAX_ENTRIES) {
      for (const [key, w] of windows) {
        if (time - w.start >= RATE_WINDOW_MS) windows.delete(key);
      }
    }

    let window = windows.get(friendHashDomain);

    if (!window || time - window.start >= RATE_WINDOW_MS) {
      window = { start: time, count: 0 };
      windows.set(friendHashDomain, window);
    }

    if (window.count >= INBOX_MESSAGES_PER_MINUTE) {
      return Math.max(1, Math.ceil((window.start + RATE_WINDOW_MS - time) / 1000));
    }

    window.count++;
    return 0;
  };
}

/**
 * Read JSON from one of the gateway's /internal/* routes, or null when the gateway fails.
 * Lets the messenger show friends and the node's name without the admin door.
 * Used by GET /conversations, GET /node, and the send route.
 *
 * @complexity O(n) where n is response size, plus the round trip
 */
async function _fetchGatewayJson<T>(log: FastifyBaseLogger, gatewayUrl: string, path: string): Promise<T | null> {
  try {
    const response = await fetch(`${gatewayUrl}${path}`, { signal: AbortSignal.timeout(GATEWAY_CALL_TIMEOUT_MS) });

    if (!response.ok) {
      log.warn({ path, status: response.status }, 'gateway call failed');
      return null;
    }

    return (await response.json()) as T;
  } catch (err) {
    log.warn({ path, error: (err as Error).name }, 'gateway call failed');
    return null;
  }
}

/**
 * Send one message to the friend's messenger through the gateway. Null when the friend's node stored it,
 * else the failure reason. The friend's node learns who sent it from the gateway's signature, not from this body.
 * Used by deliverAndRecord.
 *
 * @complexity O(n) where n is body length, plus the round trip
 */
async function _deliver(log: FastifyBaseLogger, friendUrl: string, message: Message): Promise<DeliveryFailure | null> {
  try {
    const response = await fetch(`${friendUrl}/inbox`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: message.id, body: message.body }),
      signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
    });
    // Your own gateway marks its 403 for a friend you blocked, and drops the mark from a friend's answer.
    const blocked = response.status === 403 && response.headers.get(GATEWAY_REFUSED_HEADER) === 'blocked';
    const failure = blocked ? 'blocked' : _failureForStatus(response.status);

    if (failure) log.warn({ friend: message.friendHashDomain, status: response.status, failure }, 'delivery failed');

    return failure;
  } catch (err) {
    log.warn({ friend: message.friendHashDomain, error: (err as Error).name }, 'delivery failed');
    return 'unreachable';
  }
}

// Implementation details exposed for unit testing.
export const _test = {
  checkBody: _checkBody,
  failureForStatus: _failureForStatus,
  createInboxLimit: _createInboxLimit,
  MAX_MESSAGE_LENGTH,
  MAX_BODY_BYTES,
  CONVERSATION_LIMIT,
  MAX_MESSAGES_PER_CONVERSATION,
  INBOX_MESSAGES_PER_MINUTE,
};

export interface MessengerRouteOptions {
  /** Send every delivery here instead of the friend's .idknet name. For tests. */
  friendMessengerUrlOverride?: string;
  /** The gateway's address on the Docker network. Tests point it at a stand-in. */
  gatewayUrl?: string;
  /** The only address whose x-peer-* headers count. Defaults to the compose address of the gateway. */
  gatewayIp?: string;
  /** The clock for the inbox rate. For tests. */
  now?: () => number;
}

/**
 * Register the messenger API: the owner's routes and the route a friend's messenger calls.
 * The owner's routes need the owner's session. The receive route needs the gateway's verified friend header.
 * Used by buildApp.
 *
 * @complexity O(1) per route registration
 */
export async function registerMessengerRoutes(
  app: FastifyInstance,
  db: MessengerDb,
  options: MessengerRouteOptions = {},
): Promise<void> {
  const gatewayUrl = options.gatewayUrl ?? DEFAULT_GATEWAY_URL;
  const gatewayIp = options.gatewayIp ?? DEFAULT_GATEWAY_IP;
  const takeInboxSlot = _createInboxLimit(options.now);
  const friendUrl = (hashDomain: string) =>
    options.friendMessengerUrlOverride ?? `http://messenger.${hashDomain}.idknet:${GATEWAY_PORT}`;

  /**
   * Deliver a stored message, then record the result: delivered, or not delivered with the reason.
   * Used by the send route and the retry route.
   *
   * @complexity O(n) where n is body length, plus the round trip
   */
  async function deliverAndRecord(message: Message): Promise<Message> {
    const failure = await _deliver(app.log, friendUrl(message.friendHashDomain), message);
    const updated = await db.setStatus(message.id, failure ? 'not_delivered' : 'delivered', failure);

    return updated ?? message;
  }

  app.addHook('preHandler', async (request, reply) => {
    await authHook(app, gatewayIp, request as AuthRequest, reply);
  });

  // A friend's call carries x-peer-* headers, so a friend never reads your conversations
  // or sends as your node, even with a session cookie.
  const ownerOnly = async (request: FastifyRequest, reply: FastifyReply) => {
    if (!(request as AuthRequest).user) {
      return reply.status(403).send({ error: 'Only the owner can do this' });
    }
  };

  // A form on another site can post text/plain with the owner's cookie, but not JSON.
  const jsonOnly = async (request: FastifyRequest, reply: FastifyReply) => {
    if (!request.headers['content-type']?.startsWith('application/json')) {
      return reply.status(415).send({ error: 'Send JSON' });
    }
  };

  // Only a friend's node, through the gateway, delivers a message.
  const friendOnly = async (request: FastifyRequest, reply: FastifyReply) => {
    if (!(request as AuthRequest).peer) {
      return reply.status(401).send({ error: "Only a friend's node can deliver a message" });
    }
  };

  const validHashDomain = async (request: FastifyRequest, reply: FastifyReply) => {
    const { hashDomain } = request.params as { hashDomain: string };

    if (!HASH_DOMAIN_PATTERN.test(hashDomain)) {
      return reply.status(400).send({ error: 'Invalid hashDomain format' });
    }
  };

  const readFriends = async () => {
    const friends = await _fetchGatewayJson<Array<{ nickname: string; hashDomain: string }>>(
      app.log,
      gatewayUrl,
      '/internal/peers',
    );

    return friends?.filter((f) => typeof f.hashDomain === 'string' && HASH_DOMAIN_PATTERN.test(f.hashDomain)) ?? null;
  };

  app.get('/node', { preHandler: ownerOnly }, async (_request, reply) => {
    const identity = await _fetchGatewayJson<{ nickname: string }>(app.log, gatewayUrl, '/internal/identity');

    if (!identity) {
      return reply.status(502).send({ error: 'Failed to read the node name' });
    }

    return { nickname: identity.nickname };
  });

  app.get('/conversations', { preHandler: ownerOnly }, async (_request, reply) => {
    const friends = await readFriends();

    if (!friends) {
      return reply.status(502).send({ error: 'Failed to read the friends list' });
    }

    const latest = new Map((await db.latestMessages()).map((m) => [m.friendHashDomain, m]));
    const conversations = friends.map(({ nickname, hashDomain }) => ({
      nickname,
      hashDomain,
      lastMessage: latest.get(hashDomain) ?? null,
    }));

    // The newest conversation first, then friends with no messages, by name.
    return conversations.sort((a, b) => {
      const aTime = a.lastMessage?.createdAt.getTime() ?? 0;
      const bTime = b.lastMessage?.createdAt.getTime() ?? 0;

      return bTime - aTime || a.nickname.localeCompare(b.nickname);
    });
  });

  app.get('/conversations/:hashDomain/messages', { preHandler: [ownerOnly, validHashDomain] }, async (request) => {
    const { hashDomain } = request.params as { hashDomain: string };
    // One more than the view shows tells whether older messages exist.
    const messages = await db.listMessages(hashDomain, CONVERSATION_LIMIT + 1);
    const olderHidden = messages.length > CONVERSATION_LIMIT;

    return { messages: olderHidden ? messages.slice(1) : messages, olderHidden };
  });

  app.post(
    '/conversations/:hashDomain/messages',
    { preHandler: [ownerOnly, jsonOnly, validHashDomain], bodyLimit: MAX_BODY_BYTES },
    async (request, reply) => {
      const { hashDomain } = request.params as { hashDomain: string };
      const { body } = (request.body ?? {}) as { body?: unknown };
      const error = _checkBody(body);

      if (error) {
        return reply.status(400).send({ error });
      }

      // The gateway lists only trusted friends, and never your own node.
      const friends = await readFriends();

      if (!friends) {
        return reply.status(502).send({ error: 'Failed to read the friends list' });
      }

      if (!friends.some((f) => f.hashDomain === hashDomain)) {
        return reply.status(404).send({ error: 'This is not one of your friends', code: NOT_A_FRIEND_CODE });
      }

      // Store first, so the message stays, with a Retry button, when the friend is away.
      const message = await db.createSent(hashDomain, body as string);
      await db.trimConversation(hashDomain, MAX_MESSAGES_PER_CONVERSATION);

      return reply.status(201).send(await deliverAndRecord(message));
    },
  );

  app.post(
    '/conversations/:hashDomain/messages/:id/retry',
    { preHandler: [ownerOnly, jsonOnly, validHashDomain] },
    async (request, reply) => {
      const { hashDomain, id } = request.params as { hashDomain: string; id: string };

      if (!UUID_PATTERN.test(id)) {
        return reply.status(404).send({ error: 'No such message' });
      }

      const message = await db.getSent(hashDomain, id);

      if (!message) {
        return reply.status(404).send({ error: 'No such message' });
      }

      if (message.status === 'delivered') return message;

      return deliverAndRecord(message);
    },
  );

  // The route a friend's messenger calls. The sender is the friend that the gateway
  // verified, never a name in the body.
  app.post('/inbox', { preHandler: friendOnly, bodyLimit: MAX_BODY_BYTES }, async (request, reply) => {
    const { publicKey } = (request as AuthRequest).peer!;
    const friendHashDomain = hashDomainOf(publicKey);

    if (!friendHashDomain) {
      return reply.status(400).send({ error: "The friend's public key is not readable" });
    }

    const waitSeconds = takeInboxSlot(friendHashDomain);

    if (waitSeconds > 0) {
      reply.header('Retry-After', String(waitSeconds));
      return reply.status(429).send({ error: 'Too many messages. Try again later.' });
    }

    const { id, body } = (request.body ?? {}) as { id?: unknown; body?: unknown };

    if (typeof id !== 'string' || !UUID_PATTERN.test(id)) {
      return reply.status(400).send({ error: 'A message needs an id' });
    }

    const error = _checkBody(body);

    if (error) {
      return reply.status(400).send({ error });
    }

    await db.createReceived(friendHashDomain, publicKey, id.toLowerCase(), body as string);
    await db.trimConversation(friendHashDomain, MAX_MESSAGES_PER_CONVERSATION);

    return reply.status(201).send({ ok: true });
  });
}
